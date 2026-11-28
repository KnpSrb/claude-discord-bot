/**
 * 💳 Банковские карты. Выпускаются в банке, где у тебя счёт (/bank → «Мои карты»), по одной каждого типа.
 *  🎨 12 дизайнов (синтвейв, космос, сакура, матрица, лава, сияние, голограмма, Клод-паттерн…), каталог — картинкой.
 *  🔥 Категория недели: кэшбэк ×3 на одну категорию покупок, меняется по понедельникам.
 *  🐷 Копилка: покупки округляются до 10, сдача уходит на вклад.
 *  Типы: дебетовая (1% кэшбэк), золотая (3%, от 5 уровня), Platinum (4%, от 10, дизайны бесплатно), Black (5%, от 15 уровня, комиссия криптобиржи вдвое ниже),
 *        кредитная (лимит по рейтингу и уровню, льготный период 5 дней, потом 3% в день), крипто-карта (2% кэшбэк в CLC).
 *  Номер карты — настоящий по формату: BIN банка + номер счёта + контрольная цифра Луна; срок — 3 года.
 *  Кэшбэк (MCC): за покупки (магазин, рынок, лавка, заказы…). За казино, ставки, кейсы, переводы, банк, биржу и суд — нет.
 *  Кредитка докидывает нехватку при покупке (economy.creditLines), но не в казино/ставках/переводах/бирже — как в жизни.
 *  Не погасил за льготный период + 3 дня — долг уходит в банк как просроченный кредит: заморозка и коллекторы.
 *  Сменил банк — карты старого банка закрываются (с долгом по кредитке сменить нельзя).
 *  Банки: 🚀 Необанк — выпуск бесплатно и кэшбэк ×2; 🛏️ «Под матрасом» — только дебетовая.
 */
import {
  EmbedBuilder, MessageFlags, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  SlashCommandBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { giveAllowed, giveRefund } from './sentinel.js';
import { db, kv, getUser } from './db.js';
import { wallet, addCoins, spend, COIN, creditLines, spendHooks, debtBlock } from './economy.js';
import { getLevel } from './levels.js';
import { toPurse, fromPurse } from './purse.js';
import { Raster } from './pixel.js';
import { encodeGIF } from './gif.js';
import { tz } from './time.js';
import { spriteCanvas } from './sprites.js';
import { info, warn } from './logger.js';
import { BANKS, bankIdOf, accountOf, isFrozen, scoreOf, bumpScore, cardDebtToLoan, switchGuards, switchHooks, viewExtras, tickHooks, depositTo } from './bank.js';
import { grantTokens, feeMods } from './exchange.js';

db.exec(`CREATE TABLE IF NOT EXISTS cards (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, bank_id TEXT, type TEXT, number TEXT, exp TEXT,
  opened INTEGER, closed INTEGER DEFAULT 0, cb_frac REAL DEFAULT 0, cb_total INTEGER DEFAULT 0, spent INTEGER DEFAULT 0,
  debt INTEGER DEFAULT 0, debt_base INTEGER DEFAULT 0, grace_until INTEGER DEFAULT 0, int_ts INTEGER DEFAULT 0, int_frac REAL DEFAULT 0)`);
try { db.exec("ALTER TABLE cards ADD COLUMN design TEXT DEFAULT 'classic'"); } catch { /* уже есть */ }

export const TYPES = {
  debit: { name: 'Дебетовая', tier: 'CLASSIC', fee: 0, cb: 0.01, lvl: 0, about: 'Кэшбэк 1% на покупки. Бесплатно.' },
  gold: { name: 'Золотая', tier: 'GOLD', fee: 300, cb: 0.03, lvl: 5, about: 'Кэшбэк 3% на покупки. С 5 уровня.' },
  platinum: { name: 'Platinum', tier: 'PLATINUM', fee: 800, cb: 0.04, lvl: 10, freeDesign: true, about: 'Кэшбэк 4%, смена дизайна бесплатно. С 10 уровня.' },
  black: { name: 'Black', tier: 'BLACK', fee: 1500, cb: 0.05, lvl: 15, exMul: 0.5, about: 'Кэшбэк 5%, комиссия криптобиржи вдвое ниже. С 15 уровня.' },
  credit: { name: 'Кредитная', tier: 'CREDIT', fee: 50, cb: 0.01, lvl: 0, credit: true, about: 'Лимит по рейтингу, 5 дней без процентов, потом 3% в день.' },
  crypto: { name: 'Крипто-карта', tier: 'CRYPTO', fee: 200, cb: 0.02, lvl: 3, cbCoin: 'CLC', about: 'Кэшбэк 2% в Клодкоинах (CLC). С 3 уровня.' },
};
const GRACE_MS = 5 * 864e5, LATE_MS = 3 * 864e5, CARD_RATE = 0.03;
const BIN = { claude: '990101', fortune: '990177', pirate: '990666', sloth: '990105', cat: '990109', swiss: '990141', neo: '990191', mattress: '990100' };
/** Категории без кэшбэка; кредитка там тоже не работает (азарт, переводы, банк, биржа, суд) */
const NO_CB = /казино|ставк|пари|кейс|лотер|покер|блэкдж|blackjack|слот|рулет|взнос|бес|банк|кредит|перевод|биржа|суд|штраф|ловушк|долг|выкуп|битва/i;
const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const eph = (it, content) => it.reply({ content, flags: MessageFlags.Ephemeral });

/* ============================ номер карты ============================ */
function luhn(d15) {
  let s = 0;
  for (let i = 0; i < 15; i++) { let x = +d15[14 - i]; if (i % 2 === 0) { x *= 2; if (x > 9) x -= 9; } s += x; }
  return String((10 - (s % 10)) % 10);
}
export const luhnOk = (n) => luhn(n.slice(0, 15)) === n[15];
function newNumber(bankId) {
  for (;;) {
    let n = BIN[bankId] || '990000';
    while (n.length < 15) n += Math.floor(Math.random() * 10);
    n += luhn(n);
    if (!db.prepare('SELECT 1 FROM cards WHERE number = ?').get(n)) return n;
  }
}
const masked = (n) => `${n.slice(0, 4)} ${n.slice(4, 6)}** **** ${n.slice(12)}`;

/* ============================ данные ============================ */
const active = (uid) => db.prepare('SELECT * FROM cards WHERE user_id = ? AND closed = 0 ORDER BY id').all(uid);
const card = (id) => db.prepare('SELECT * FROM cards WHERE id = ?').get(id);
const creditCard = (uid) => db.prepare("SELECT * FROM cards WHERE user_id = ? AND closed = 0 AND type = 'credit'").get(uid);
const cbMul = (bankId) => BANKS[bankId]?.cashbackMul || 1;
/** Кредитный лимит: уровень × рейтинг */
export function creditLimit(uid) {
  const s = scoreOf(uid);
  if (s < 400) return 0;
  return Math.min(1500, Math.floor((100 + getLevel(uid).level * 20) * (0.4 + ((s - 300) / 550) * 1.2)));
}

export function issueCard(uid, type) {
  const T = TYPES[type];
  if (!T) return 'Такой карты нет';
  const a = accountOf(uid), bid = bankIdOf(a), B = BANKS[bid];
  if (isFrozen(uid)) return '🧊 Счета заморожены — новые карты не выпускаем';
  if (B.debitOnly && type !== 'debit') return `${B.emoji} Бабушка не понимает этих ваших модных карт. Только дебетовая.`;
  if (active(uid).some((c) => c.type === type)) return `У тебя уже есть ${T.name.toLowerCase()} карта`;
  if (getLevel(uid).level < T.lvl) return `${T.name} карта — с ${T.lvl} уровня (у тебя ${getLevel(uid).level})`;
  if (T.credit && creditLimit(uid) <= 0) return `📊 Бюро кредитных историй: рейтинг ${scoreOf(uid)} — кредитку не одобрили`;
  const fee = B.cardsFree ? 0 : T.fee;
  if (fee && !spend(uid, fee, `банк: выпуск карты ${T.name}`)) return `Выпуск стоит ${fee} ${COIN}, у тебя ${wallet(uid).coins}`;
  if (fee) toPurse(fee, 'карты', `выпуск: ${T.name}`, uid);
  const d = new Date(); d.setFullYear(d.getFullYear() + 3);
  const exp = `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getFullYear()).slice(2)}`;
  const number = newNumber(bid);
  const id = db.prepare('INSERT INTO cards (user_id, bank_id, type, number, exp, opened) VALUES (?,?,?,?,?,?)').run(uid, bid, type, number, exp, Date.now()).lastInsertRowid;
  info(`💳 ${nameOf(uid)}: выпущена карта ${T.name} (${B.name}) ${masked(number)}`);
  return { id, text: `💳 Готово! **${T.name}** карта ${B.emoji} ${B.name} · \`${masked(number)}\`${fee ? ` · выпуск ${fee} ${COIN}` : ' · бесплатно'}${T.credit ? `\nЛимит: **${creditLimit(uid)}** ${COIN}, 5 дней без процентов.` : ''}` };
}
export function closeCard(uid, id) {
  const c = card(id);
  if (!c || c.user_id !== uid || c.closed) return 'Карта не найдена';
  if (c.debt > 0) return `Сначала погаси долг по карте: ${c.debt} ${COIN}`;
  db.prepare('UPDATE cards SET closed = 1 WHERE id = ?').run(id);
  return `✂️ Карта \`${masked(c.number)}\` закрыта`;
}
/** Погасить кредитку с кошелька */
export function repayCard(uid) {
  const c = creditCard(uid);
  if (!c?.debt) return 'Долга по кредитке нет 🙂';
  const pay = Math.min(c.debt, wallet(uid).coins);
  if (pay <= 0) return 'На кошельке пусто';
  addCoins(uid, -pay, 'кредитка: погашение');
  const principal = Math.min(pay, c.debt_base);
  toPurse(principal, 'кредиты', 'погашение кредитки', uid);
  toPurse(pay - principal, 'банк', 'проценты по кредитке', uid);
  const left = c.debt - pay;
  db.prepare('UPDATE cards SET debt = ?, debt_base = ?, grace_until = CASE WHEN ? = 0 THEN 0 ELSE grace_until END WHERE id = ?').run(left, c.debt_base - principal, left, c.id);
  if (!left && Date.now() <= c.grace_until) {
    const k = `card:scorecd:${uid}`;
    if (Date.now() - (kv.get(k) || 0) >= 864e5) { kv.set(k, Date.now()); bumpScore(uid, 5, 'кредитка погашена в льготный период'); }
  }
  return left ? `✅ Внесено **${pay}** ${COIN}. Долг по кредитке: **${left}**` : `✅ Кредитка погашена полностью (${pay} ${COIN})${Date.now() <= c.grace_until ? ' — без процентов, красавчик 😎' : ''}`;
}

/* ============================ кредитная линия и кэшбэк ============================ */
creditLines.push((uid, short, reason) => {
  if (NO_CB.test(reason || '')) return false; // кредиткой не платят в казино, за переводы и т.п.
  const c = creditCard(uid);
  if (!c || isFrozen(uid)) return false;
  if (c.grace_until && Date.now() > c.grace_until) return false; // льготный период прошёл — карта заблокирована до погашения
  if (c.debt + short > creditLimit(uid)) return false;
  if (!fromPurse(short, 'кредиты', 'кредитная карта', uid)) return false;
  db.prepare('UPDATE cards SET debt = debt + ?, debt_base = debt_base + ?, grace_until = CASE WHEN grace_until = 0 THEN ? ELSE grace_until END, int_ts = CASE WHEN int_ts = 0 THEN ? ELSE int_ts END WHERE id = ?')
    .run(short, short, Date.now() + GRACE_MS, Date.now() + GRACE_MS, c.id);
  addCoins(uid, short, `кредитка: ${reason}`);
  info(`💳 ${nameOf(uid)} доплатил(а) кредиткой ${short} (${reason})`);
  return true;
});
/** Надбавки к кэшбэку (недвижимость и т.п.): (uid) → доля */
export const cbBonus = [];
spendHooks.push((uid, n, reason) => {
  if (NO_CB.test(reason || '')) return;
  const cs = active(uid);
  const extra = cbBonus.reduce((s, f) => { try { return s + (f(uid) || 0); } catch { return s; } }, 0);
  if (!cs.length) return;
  const boost = CATS[weekCat()].re.test(reason || '') ? CAT_MUL : 1;
  const best = cs.map((c) => ({ c, r: Math.min(CB_CAP, TYPES[c.type].cb * cbMul(c.bank_id) * boost + extra) })).sort((a, b) => b.r - a.r)[0];
  const T = TYPES[best.c.type];
  const raw = best.c.cb_frac + n * best.r;
  const whole = Math.floor(raw);
  db.prepare('UPDATE cards SET cb_frac = ?, spent = spent + ? WHERE id = ?').run(raw - whole, n, best.c.id);
  if (whole < 1 || !fromPurse(whole, 'кэшбэк', `${T.name}: ${reason}`.slice(0, 120), uid)) return;
  if (T.cbCoin) grantTokens(uid, T.cbCoin, whole, 'кэшбэк крипто-карты');
  else addCoins(uid, whole, `кэшбэк ${T.name}`);
  db.prepare('UPDATE cards SET cb_total = cb_total + ? WHERE id = ?').run(whole, best.c.id);
});
feeMods.push((uid) => (active(uid).some((c) => c.type === 'black') ? TYPES.black.exMul : 1));
switchGuards.push((uid) => (creditCard(uid)?.debt > 0 ? '💳 Сначала погаси кредитку — с долгом по карте из банка не уходят.' : null));
switchHooks.push((uid) => {
  const cs = active(uid);
  if (!cs.length) return null;
  db.prepare('UPDATE cards SET closed = 1 WHERE user_id = ? AND closed = 0').run(uid);
  return `✂️ Карты старого банка закрыты (${cs.map((c) => TYPES[c.type].name).join(', ')}). Выпусти новые в /bank → «Мои карты».`;
});
viewExtras.push((uid) => {
  const cs = active(uid);
  if (!cs.length) return null;
  const cc = cs.find((c) => c.type === 'credit');
  return { name: '💳 Карты', value: cs.map((c) => TYPES[c.type].name).join(', ') + (cc?.debt ? `\nдолг по кредитке: **${cc.debt}**` : ''), inline: false };
});

/** 🔥 Новая неделя — новая категория повышенного кэшбэка (объявление в общий чат) */
tickHooks.push(async (bot, say) => {
  const wk = weekNo();
  if (kv.get('card:catweek') === wk) return;
  const first = kv.get('card:catweek') === undefined || kv.get('card:catweek') === null;
  kv.set('card:catweek', wk);
  if (first) return;
  const c = CATS[weekCat()];
  await say(`🔥 **Категория недели по картам:** ${c.emoji} **${c.name}** — кэшбэк **×${CAT_MUL}** (до ${CB_CAP * 100}%) до конца недели. Карты — /bank → «Мои карты» 💳`);
});

/** Ежеминутно: проценты после льготного периода, напоминание, передача долга коллекторам */
tickHooks.push(async (bot) => {
  const now = Date.now();
  for (const c of db.prepare("SELECT * FROM cards WHERE closed = 0 AND type = 'credit' AND debt > 0 AND grace_until > 0").all()) {
    // напоминание за сутки до конца льготного периода
    const rk = `card:remind:${c.id}:${c.grace_until}`;
    if (now > c.grace_until - 864e5 && now < c.grace_until && !kv.get(rk)) {
      kv.set(rk, 1);
      bot?.dm?.(c.user_id, { content: `💳 Льготный период по кредитке заканчивается <t:${Math.floor(c.grace_until / 1000)}:R>. Долг **${c.debt}** ${COIN}. Погаси до срока — и без процентов 😉`, components: [cardRow()] }).catch(() => {});
    }
    if (now <= c.grace_until) continue;
    // проценты: 3% в день, по часам
    const hours = Math.floor((now - Math.max(c.int_ts, c.grace_until)) / 3.6e6);
    if (hours >= 1) {
      const gain = c.debt * (Math.pow(1 + CARD_RATE, hours / 24) - 1) + c.int_frac, whole = Math.floor(gain);
      db.prepare('UPDATE cards SET debt = debt + ?, int_frac = ?, int_ts = ? WHERE id = ?').run(whole, gain - whole, Math.max(c.int_ts, c.grace_until) + hours * 3.6e6, c.id);
    }
    // льготный период + 3 дня — коллекторам
    if (now > c.grace_until + LATE_MS) {
      const cc = card(c.id);
      db.prepare('UPDATE cards SET debt = 0, debt_base = 0, grace_until = 0, int_ts = 0, closed = 1 WHERE id = ?').run(c.id);
      cardDebtToLoan(c.user_id, cc.debt, 'кредитка просрочена');
      bumpScore(c.user_id, -60, 'просрочка по кредитной карте');
      bot?.dm?.(c.user_id, { content: `💳🔨 **Кредитка заблокирована и закрыта.** Долг **${cc.debt}** ${COIN} передан в банк как просроченный кредит — счета заморожены, коллекторы скоро напишут.` }).catch(() => {});
    }
  }
});

/* ============================ 🎨 дизайны карт ============================ */
const hsh = (a, b, c = 0) => { let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2246822519); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function shade(hex, d) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.max(0, Math.min(255, v + d)).toString(16).padStart(2, '0');
  return `#${f(n >> 16)}${f((n >> 8) & 255)}${f(n & 255)}`;
}
function mix(a, b, t) {
  const A = parseInt(a.slice(1), 16), B = parseInt(b.slice(1), 16);
  const ch = (s) => Math.round(((A >> s) & 255) * (1 - t) + ((B >> s) & 255) * t).toString(16).padStart(2, '0');
  return `#${ch(16)}${ch(8)}${ch(0)}`;
}
/** Вертикальный градиент полосами по 6 px */
function grad(r, x, y, w, h, top, bot, step = 6) { for (let j = 0; j < h; j += step) r.rect(x, y + j, w, Math.min(step, h - j), mix(top, bot, j / h)); }
function disc(r, cx, cy, rad, col, gaps = 0, phase = 0) {
  rad = Math.max(1, Math.round(rad));
  for (let dy = -rad; dy <= rad; dy++) {
    if (gaps && dy > 0 && (dy + phase) % gaps < 2) continue;
    const dx = Math.floor(Math.sqrt(rad * rad - dy * dy));
    r.rect(cx - dx, cy + dy, dx * 2, 1, col);
  }
}
const W = 428, H = 270, TAU = Math.PI * 2;
/** Короткое имя банка на карте (длинные не влезают рядом с типом карты) */
const CARD_LABEL = { claude: 'БАНК КЛОДА', fortune: 'ФОРТУНА', pirate: 'ЧЕРНАЯ МЕТКА', sloth: 'ЛЕНИВЕЦ', cat: 'КОТОБАНК', swiss: 'PIXELEN SUISSE', neo: 'КЛОД.ОНЛАЙН', mattress: 'ПОД МАТРАСОМ' };
/** Фон «как у банка» — стиль по типу карты */
const CLASSIC = {
  debit: (bank) => ({ bg: bank, bg2: shade(bank, -40), ink: '#ffffff' }),
  gold: () => ({ bg: '#c9a227', bg2: '#8a6d12', ink: '#2a1d02', shine: '#ffe58a' }),
  platinum: () => ({ bg: '#c9ced6', bg2: '#7d8794', ink: '#1d2229', shine: '#eef2f7' }),
  black: () => ({ bg: '#121214', bg2: '#050506', ink: '#d8d8dc', shine: '#2a2a30' }),
  credit: (bank) => ({ bg: shade(bank, -20), bg2: '#7a1d22', ink: '#ffffff', stripe: '#e5484d' }),
  crypto: () => ({ bg: '#1a1033', bg2: '#0b0618', ink: '#b9a8ff', grid: '#3b2a7a' }),
};
/**
 * Каждый дизайн рисует фон в (ox, oy) и возвращает цвет надписей.
 * t ∈ [0, 1) — фаза анимации (для гифки; статичная картинка — t = 0). Все движения зациклены.
 */
export const DESIGNS = {
  classic: { name: 'Классика банка', price: 0, about: 'Цвета твоего банка и типа карты', draw(r, ox, oy, c, t = 0) {
    const B = BANKS[c.bank_id] || BANKS.claude;
    const st = (CLASSIC[c.type] || CLASSIC.debit)(`#${B.color.toString(16).padStart(6, '0')}`);
    grad(r, ox, oy, W, H, st.bg, st.bg2);
    if (st.shine) for (let i = 0; i < 6; i++) r.rect(ox + W - 170 + i * 18, oy + 44, 8, H - 44, st.shine);
    if (st.grid) {
      const s = Math.floor(t * 24);
      for (let x = 0; x < W; x += 24) r.rect(ox + x, oy, 1, H, st.grid);
      for (let y = -24; y < H; y += 24) if (y + s >= 0) r.rect(ox, oy + y + s, W, 1, st.grid);
    }
    if (st.stripe) r.rect(ox, oy + H - 40, W, 6, st.stripe);
    return st.ink;
  } },
  synth: { name: 'Синтвейв', price: 100, about: 'Неоновое солнце и сетка до горизонта', draw(r, ox, oy, c, t = 0) {
    grad(r, ox, oy, W, 150, '#1a0533', '#5a1059');
    disc(r, ox + W / 2, oy + 120, 70, '#ff8a3d', 9, Math.floor(t * 9));
    r.rect(ox, oy + 150, W, H - 150, '#0b0614');
    for (let i = 0; i < 10; i++) { const y = 150 + Math.round((i + t) * (i + t) * 1.6); if (y < H) r.rect(ox, oy + y, W, 2, '#ff2fd6'); }
    for (let i = -10; i <= 10; i++) { const x0 = W / 2 + i * 10, x1 = W / 2 + i * 60; for (let y = 150; y < H; y += 2) r.rect(ox + Math.round(x0 + ((x1 - x0) * (y - 150)) / (H - 150)), oy + y, 2, 2, '#b02aa8'); }
    return '#7df9ff';
  } },
  sunset: { name: 'Пиксельный закат', price: 100, about: 'Тёплый закат и горы', draw(r, ox, oy, c, t = 0) {
    grad(r, ox, oy, W, H, '#ffb347', '#6a2c70', 10);
    disc(r, ox + 300, oy + 150 + Math.round(4 * Math.sin(TAU * t)), 60, '#ffe08a', 8, Math.floor(t * 8));
    for (let i = 0; i < 3; i++) { const bx = Math.round(((hsh(i, 21) * W + t * W * (i + 1)) % (W + 40)) - 20), by = 40 + i * 22; r.rect(ox + bx, oy + by, 6, 2, '#5a2a40'); r.rect(ox + bx + 6, oy + by - 2, 6, 2, '#5a2a40'); }
    for (let x = 0; x < W; x += 2) {
      const m1 = 170 + Math.round(30 * Math.sin(x / 37 + c.id) + 18 * Math.sin(x / 13));
      const m2 = 205 + Math.round(18 * Math.sin(x / 23 + 2));
      r.rect(ox + x, oy + m1, 2, H - m1, '#4a1d52'); r.rect(ox + x, oy + m2, 2, H - m2, '#2a1033');
    }
    return '#fff3e0';
  } },
  space: { name: 'Космос', price: 150, about: 'Звёзды и планета с кольцом', draw(r, ox, oy, c, t = 0) {
    grad(r, ox, oy, W, H, '#070a1f', '#1a1240');
    const tw = Math.floor(t * 6);
    for (let i = 0; i < 90; i++) {
      if (i % 3 === 0 && hsh(i, tw, 4) < 0.5) continue; // мерцание
      const s = hsh(i, c.id, 1) < 0.15 ? 2 : 1;
      r.rect(ox + Math.floor(hsh(i, 1) * W), oy + Math.floor(hsh(i, 2) * H), s, s, hsh(i, 3) < 0.3 ? '#ffe9a8' : '#ffffff');
    }
    if (t > 0.15 && t < 0.55) { // падающая звезда
      const k = (t - 0.15) / 0.4, sx = 40 + k * 220, sy = 30 + k * 60;
      for (let j = 0; j < 8; j++) r.rect(ox + Math.round(sx - j * 5), oy + Math.round(sy - j * 1.4), 3, 2, mix('#ffffff', '#1a1240', j / 8));
    }
    disc(r, ox + 320, oy + 90, 44, '#7b61ff'); disc(r, ox + 306, oy + 78, 20, '#9a86ff');
    for (let a = 0; a < 360; a += 2) {
      const q = (a * Math.PI) / 180, x = 320 + Math.cos(q) * 78, y = 90 + Math.sin(q) * 16;
      if (!(Math.sin(q) < 0 && Math.abs(Math.cos(q) * 78) < 44)) r.rect(ox + Math.round(x), oy + Math.round(y), 3, 2, ((a / 2 + Math.floor(t * 30)) % 15) < 2 ? '#fff1c2' : '#ffcf6e');
    }
    const ma = TAU * t; // луна по орбите
    disc(r, ox + 70 + Math.round(18 * Math.cos(ma)), oy + 200 + Math.round(8 * Math.sin(ma)), 10, '#c9c1b6');
    return '#e6e6ff';
  } },
  sakura: { name: 'Сакура', price: 150, about: 'Ветка сакуры и лепестки', draw(r, ox, oy, c, t = 0) {
    grad(r, ox, oy, W, H, '#ffe3ee', '#ffb3cf');
    for (let x = 200; x < W; x += 2) { const y = 40 + Math.round((x - 200) * 0.35 + 6 * Math.sin(x / 15)); r.rect(ox + x, oy + y, 3, 5, '#5a3426'); }
    for (let i = 0; i < 40; i++) {
      const sp = 1 + Math.floor(hsh(i, 10) * 2); // лепестки падают и качаются
      const y = Math.floor((hsh(i, 8) * H + t * H * sp) % H);
      const x = Math.floor((hsh(i, c.id, 7) * W + 10 * Math.sin(TAU * (t * sp + hsh(i, 11))) + W) % W);
      const col = hsh(i, 9) < 0.5 ? '#ff7fae' : '#ff9fc4';
      r.rect(ox + x, oy + y + 2, 6, 2, col); r.rect(ox + x + 2, oy + y, 2, 6, col);
    }
    return '#5a1f3a';
  } },
  matrix: { name: 'Матрица', price: 150, about: 'Зелёный цифровой дождь', draw(r, ox, oy, c, t = 0) {
    r.rect(ox, oy, W, H, '#000800');
    const rows = 30;
    for (let x = 0; x < W; x += 8) {
      const len = 6 + Math.floor(hsh(x, c.id) * 20), sp = 1 + Math.floor(hsh(x, 6) * 2);
      const start = Math.floor(hsh(x, 5) * rows + t * rows * sp) % rows;
      for (let k = 0; k < len; k++) {
        const y = ((start + k) % rows) * 9;
        if (y > H) continue;
        r.rect(ox + x + 1, oy + y, 4, hsh(x, k + Math.floor(t * 8)) < 0.5 ? 6 : 4, k === len - 1 ? '#c8ffd0' : mix('#003b10', '#2bff5a', k / len));
      }
    }
    return '#5dff7a';
  } },
  lava: { name: 'Лава', price: 150, about: 'Раскалённая лава', draw(r, ox, oy, c, t = 0) {
    grad(r, ox, oy, W, H, '#3a0808', '#1a0303');
    for (let i = 0; i < 14; i++) {
      const x = Math.floor(hsh(i, c.id, 3) * W), y = Math.floor(hsh(i, 4) * H) - Math.round(6 * Math.sin(TAU * (t + hsh(i, 7))));
      const rad = (14 + Math.floor(hsh(i, 5) * 40)) * (1 + 0.14 * Math.sin(TAU * (t + hsh(i, 6))));
      disc(r, ox + x, oy + y, rad, '#b32400'); disc(r, ox + x, oy + y, rad * 0.65, '#ff5a00'); disc(r, ox + x, oy + y, rad * 0.3, '#ffc400');
    }
    r.rect(ox, oy, W, 4, '#1a0303'); r.rect(ox, oy + H - 4, W, 4, '#1a0303');
    return '#fff1d6';
  } },
  aurora: { name: 'Северное сияние', price: 200, about: 'Сияние над тёмным небом', draw(r, ox, oy, c, t = 0) {
    grad(r, ox, oy, W, H, '#03101a', '#062a2a');
    for (let i = 0; i < 50; i++) r.rect(ox + Math.floor(hsh(i, c.id, 11) * W), oy + Math.floor(hsh(i, 12) * H), 1, 1, '#ffffff');
    for (const [base, amp, f, col, col2, dir] of [[70, 24, 41, '#3dffb0', '#1a8a6a', 1], [110, 30, 29, '#7a5cff', '#3d2a8a', -1]]) {
      for (let x = 0; x < W; x += 4) {
        const y = base + Math.round(amp * Math.sin(x / f + c.id + dir * TAU * t) + 10 * Math.sin(x / 11 - TAU * t));
        for (let k = 0; k < 40; k += 4) r.rect(ox + x, oy + y + k, 4, 4, mix(col, col2, k / 40));
      }
    }
    return '#e8fff6';
  } },
  holo: { name: 'Голограмма', price: 300, about: 'Переливается всеми цветами', draw(r, ox, oy, c, t = 0) {
    const pal = ['#ffb3ba', '#ffdfba', '#ffffba', '#baffc9', '#bae1ff', '#d9baff'];
    for (let y = 0; y < H; y += 6) for (let x = 0; x < W; x += 6) {
      const v = (((x + y * 1.3) / 90 + t * pal.length) % pal.length), i = Math.floor(v);
      r.rect(ox + x, oy + y, 6, 6, mix(pal[i], pal[(i + 1) % pal.length], v - i));
    }
    for (let i = 0; i < 5; i++) r.rect(ox + ((40 + i * 90 + Math.round(t * 90)) % W), oy, 10, H, '#ffffff');
    return '#2b2b40';
  } },
  claude: { name: 'Клод-паттерн', price: 250, about: 'Много-много маленьких Клодов', draw(r, ox, oy, c, t = 0) {
    grad(r, ox, oy, W, H, '#e08a62', '#b9573a');
    const sp = spriteCanvas('happy', { bare: true });
    const cw = sp.w * 2 + 24, ch = sp.h * 2 + 14;
    for (let y = -ch, row = 0; y < H; y += ch, row++) for (let x = (row % 2 ? -20 : 10) - cw + Math.round(t * cw * (row % 2 ? 1 : -1)); x < W + cw; x += cw) {
      const hop = Math.round(3 * Math.abs(Math.sin(TAU * (t * 2 + (x + row * 7) / 97))));
      for (let j = 0; j < sp.h; j++) for (let i = 0; i < sp.w; i++) if (sp.get(i, j)) r.rect(ox + x + i * 2, oy + y + j * 2 - hop, 2, 2, '#f0a27e');
    }
    return '#ffffff';
  } },
  royal: { name: 'Королевский', price: 200, only: ['gold', 'platinum', 'black'], about: 'Пурпур и золото. Для Gold, Platinum и Black', draw(r, ox, oy, c, t = 0) {
    grad(r, ox, oy, W, H, '#3a1466', '#1a0533');
    r.frame(ox + 8, oy + 8, W - 16, H - 16, 3, '#ffd34d'); r.frame(ox + 16, oy + 16, W - 32, H - 32, 1, '#b8860b');
    const run = Math.floor(t * 16);
    for (let x = 30, n = 0; x < W - 30; x += 24, n++) { const lit = n % 8 === run % 8; r.rect(ox + x, oy + 6, 6, 6, lit ? '#fff4c2' : '#ffd34d'); r.rect(ox + x, oy + H - 12, 6, 6, lit ? '#fff4c2' : '#ffd34d'); }
    const cx = 250, cy = 70; // корона
    r.rect(ox + cx, oy + cy + 20, 60, 14, '#ffd34d');
    for (const [k, dx] of [0, 24, 48].entries()) { r.rect(ox + cx + dx, oy + cy, 12, 22, '#ffd34d'); r.rect(ox + cx + dx + 3, oy + cy - 6, 6, 6, Math.floor(t * 6) % 3 === k ? '#ff9a9a' : '#e5484d'); }
    return '#ffd34d';
  } },
  carbon: { name: 'Карбон', price: 0, only: ['black'], about: 'Только для Black — бесплатно', draw(r, ox, oy, c, t = 0) {
    for (let y = 0; y < H; y += 4) for (let x = 0; x < W; x += 4) r.rect(ox + x, oy + y, 4, 4, ((x + y) / 4) % 2 ? '#161616' : '#202020');
    r.rect(ox, oy + 60, W, 3, '#e5484d'); r.rect(ox, oy + 66, W, 1, '#e5484d');
    const px = Math.round(t * (W + 80)) - 40; // красный импульс по полосе
    r.rect(ox + px, oy + 59, 40, 5, '#ff8a8a');
    return '#e0e0e0';
  } },
};
const designOf = (c) => (DESIGNS[c.design] && (!DESIGNS[c.design].only || DESIGNS[c.design].only.includes(c.type)) ? c.design : 'classic');
/** Нарисовать карту в растр r с отступом (ox, oy); t — фаза анимации */
function drawCard(r, ox, oy, c, holder, t = 0) {
  const B = BANKS[c.bank_id] || BANKS.claude, T = TYPES[c.type];
  const ink = DESIGNS[designOf(c)].draw(r, ox, oy, c, t);
  for (const [x, y] of [[0, 0], [W - 4, 0], [0, H - 4], [W - 4, H - 4]]) r.rect(ox + x, oy + y, 4, 4, '#000000');
  r.text(CARD_LABEL[c.bank_id] || B.name.replace(/[«»"]/g, ''), ox + 20, oy + 20, { k: 2, color: ink, shadow: '#000000' });
  r.text(T.tier, ox + W - 20, oy + 20, { k: 2, color: ink, align: 'right', shadow: '#000000' });
  r.rect(ox + 36, oy + 86, 56, 42, '#d9b44a'); r.frame(ox + 36, oy + 86, 56, 42, 2, '#8a6d12');
  r.rect(ox + 36, oy + 106, 56, 2, '#8a6d12'); r.rect(ox + 62, oy + 86, 2, 42, '#8a6d12');
  r.text(')))', ox + 108, oy + 96, { k: 3, color: ink, shadow: '#000000' });
  r.text(masked(c.number), ox + W / 2, oy + 156, { k: 3, color: ink, align: 'center', shadow: '#000000' });
  r.text('ДО', ox + 214, oy + 196, { k: 1, color: ink });
  r.text(c.exp, ox + 232, oy + 192, { k: 2, color: ink, shadow: '#000000' });
  r.text(String(holder || '').slice(0, 20), ox + 24, oy + 222, { k: 2, color: ink, shadow: '#000000' });
  const sp = spriteCanvas('happy');
  r.sprite(sp, ox + W - 24 - sp.w * 3, oy + H - 20 - sp.h * 3, 3);
  for (const f of cardDecor) { try { f(r, ox, oy, c, ink); } catch (e) { warn(`Карта: ${e.message}`); } }
}
/** Украшения поверх карты (бейджи): (r, ox, oy, card, ink) */
export const cardDecor = [];
/** Доп. поля в экране карт: (uid) → { name, value } | null */
export const cardsExtras = [];
/** Ключ кэша украшений (чтобы гифка перерисовалась, когда появился бейдж) */
export const decorKey = { f: () => '' };
export function renderCard(c, holder) {
  const r = new Raster(W, H, '#000000');
  drawCard(r, 0, 0, c, holder);
  return r.png();
}

/* ============================ ✨ анимированные карты ============================ */
/** Блик: светлая диагональная полоса проходит по карте (pos — центр полосы по x на верхнем крае) */
function glint(r, pos, width = 26, k = 0.45) {
  const b = r.buf;
  for (let y = 0; y < r.h; y++) {
    const c0 = pos - y * 0.45;
    const x0 = Math.max(0, Math.floor(c0 - width)), x1 = Math.min(r.w, Math.ceil(c0 + width));
    for (let x = x0; x < x1; x++) {
      const d = 1 - Math.abs(x - c0) / width, a = k * d * d, p = (y * r.w + x) * 4;
      b[p] += (255 - b[p]) * a; b[p + 1] += (255 - b[p + 1]) * a; b[p + 2] += (255 - b[p + 2]) * a;
    }
  }
}
/** Кадры → GIF со своей палитрой: самые частые цвета (5 бит на канал), остальные — к ближайшему */
function toGif(rasters, delays) {
  const w = rasters[0].w, h = rasters[0].h;
  const q = (b, p) => ((b[p] >> 3) << 10) | ((b[p + 1] >> 3) << 5) | (b[p + 2] >> 3);
  const hist = new Map();
  for (const r of rasters) for (let p = 0; p < r.buf.length; p += 4) { const k = q(r.buf, p); hist.set(k, (hist.get(k) || 0) + 1); }
  const top = [...hist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 255).map(([k]) => k);
  const rgbOf = (k) => [((k >> 10) & 31) * 8 + 4, ((k >> 5) & 31) * 8 + 4, (k & 31) * 8 + 4];
  const palette = [[0, 0, 0], ...top.map(rgbOf)];
  const idx = new Map(top.map((k, i) => [k, i + 1]));
  const nearest = (k) => {
    let v = idx.get(k);
    if (v !== undefined) return v;
    const [r0, g0, b0] = rgbOf(k);
    let best = 1, bd = Infinity;
    for (let i = 1; i < palette.length; i++) { const [r1, g1, b1] = palette[i]; const d = (r0 - r1) ** 2 * 2 + (g0 - g1) ** 2 * 4 + (b0 - b1) ** 2 * 3; if (d < bd) { bd = d; best = i; } }
    idx.set(k, best);
    return best;
  };
  const frames = rasters.map((r) => { const out = new Uint8Array(w * h); for (let i = 0, p = 0; i < w * h; i++, p += 4) out[i] = nearest(q(r.buf, p)); return out; });
  return encodeGIF(w, h, frames, palette, delays, { loop: true });
}
const gifCache = new Map();
/** Анимированная карта: дизайн живёт + блик пробегает по пластику. ~0.5 МБ */
export function renderCardGif(c, holder, n = 16) {
  const key = `${c.id}:${c.design}:${c.type}:${c.bank_id}:${c.number}:${holder}:${decorKey.f(c)}`;
  if (gifCache.has(key)) return gifCache.get(key);
  const frames = [], delays = [];
  for (let f = 0; f < n; f++) {
    const t = f / n, r = new Raster(W, H, '#000000');
    drawCard(r, 0, 0, c, holder, t);
    if (t < 0.6) glint(r, -60 + (t / 0.6) * (W + 180), 38, 0.55);
    frames.push(r); delays.push(8);
  }
  const g = toGif(frames, delays);
  if (gifCache.size > 40) gifCache.delete(gifCache.keys().next().value);
  gifCache.set(key, g);
  return g;
}
/** Каталог дизайнов: все дизайны на образцах карт, с ценой */
export function renderCatalog(holder = 'ТВОЁ ИМЯ') {
  const ids = Object.keys(DESIGNS), cols = 3, gap = 16, lab = 26;
  const rows = Math.ceil(ids.length / cols);
  const r = new Raster(cols * (W + gap) + gap, rows * (H + lab + gap) + gap + 40, '#14100c');
  r.text('ДИЗАЙНЫ КАРТ КЛОДА', r.w / 2, 14, { k: 3, color: '#ffd34d', align: 'center', shadow: '#000000' });
  ids.forEach((id, i) => {
    const x = gap + (i % cols) * (W + gap), y = 50 + Math.floor(i / cols) * (H + lab + gap);
    const D = DESIGNS[id];
    const type = D.only ? D.only.at(-1) : i % 3 === 0 ? 'gold' : i % 3 === 1 ? 'debit' : 'platinum';
    // каждую карту — в свой растр (узоры обрезаются по краю карты), потом копируем в каталог
    const one = new Raster(W, H, '#000000');
    drawCard(one, 0, 0, { id: i + 1, bank_id: ['claude', 'neo', 'cat', 'swiss'][i % 4], type, design: id, number: `990101${String(1234567890 + i * 1111).slice(0, 9)}0`, exp: '12/29' }, holder);
    for (let j = 0; j < H; j++) r.buf.set(one.buf.subarray(j * W * 4, (j + 1) * W * 4), ((y + lab + j) * r.w + x) * 4);
    r.text(`${D.name} - ${D.price ? `${D.price} МОНЕТ` : 'БЕСПЛАТНО'}`, x + 2, y + 4, { k: 2, color: '#f3ebe1' });
  });
  return r.png();
}
export function setDesign(uid, cardId, design) {
  const D = DESIGNS[design], c = card(cardId);
  if (!D) return 'Такого дизайна нет';
  if (!c || c.user_id !== uid || c.closed) return 'Карта не найдена';
  if (D.only && !D.only.includes(c.type)) return `«${D.name}» — только для карт: ${D.only.map((t) => TYPES[t].name).join(', ')}`;
  if (designOf(c) === design) return 'У этой карты уже такой дизайн 🙂';
  const free = BANKS[c.bank_id]?.cardsFree || TYPES[c.type].freeDesign;
  const price = free ? 0 : D.price;
  if (price && !spend(uid, price, `банк: дизайн карты «${D.name}»`)) return `Дизайн «${D.name}» стоит ${price} ${COIN}, у тебя ${wallet(uid).coins}`;
  if (price) toPurse(price, 'карты', `дизайн «${D.name}»`, uid);
  db.prepare('UPDATE cards SET design = ? WHERE id = ?').run(design, cardId);
  info(`🎨 ${nameOf(uid)}: дизайн «${D.name}» на ${TYPES[c.type].name}`);
  return `🎨 Готово: **${TYPES[c.type].name}** теперь в дизайне **«${D.name}»**${price ? ` (−${price} ${COIN})` : free ? ' — бесплатно' : ''}`;
}

/* ============================ 🔥 категория недели ============================ */
export const CATS = {
  shop: { name: 'Магазин и лавка', emoji: '🛍️', re: /магазин|лавка|цвет ника|печенька/i },
  market: { name: 'Рынок', emoji: '🏪', re: /рынок/i },
  hints: { name: 'Подсказки к тайнам и шифровкам', emoji: '🧩', re: /подсказк/i },
  build: { name: 'Стройка', emoji: '🏗️', re: /стройка/i },
  fun: { name: 'Прожарки и заказы', emoji: '🔥', re: /прожарк|заказ/i },
};
const weekNo = (ts = Date.now()) => Math.floor((ts + 3 * 864e5) / (7 * 864e5)); // недели с понедельника
export function weekCat(ts = Date.now()) {
  const ids = Object.keys(CATS);
  return ids[Math.floor(hsh(weekNo(ts), 77) * ids.length)];
}
const CAT_MUL = 3, CB_CAP = 0.15;

/* ============================ 🐷 копилка ============================ */
const roundupOn = (uid) => !!kv.get(`card:roundup:${uid}`);
export const roundupSaved = (uid) => kv.get(`card:roundupSum:${uid}`) || 0;
spendHooks.push((uid, n, reason) => {
  if (NO_CB.test(reason || '') || !roundupOn(uid) || !active(uid).length || isFrozen(uid)) return;
  const diff = (10 - (n % 10)) % 10;
  if (!diff || wallet(uid).coins < diff) return;
  const res = depositTo(uid, diff);
  if (/^📥/.test(res)) kv.set(`card:roundupSum:${uid}`, roundupSaved(uid) + diff);
});

/* ============================ вид ============================ */
const cardRow = (uid, withRepay) => new ActionRowBuilder().addComponents(
  ...(withRepay ? [new ButtonBuilder().setCustomId('card:repay').setLabel('Погасить кредитку').setEmoji('✅').setStyle(ButtonStyle.Danger)] : []),
  new ButtonBuilder().setCustomId('card:catalog').setLabel('Каталог дизайнов').setEmoji('🖼️').setStyle(ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId('card:roundup').setLabel(`Копилка: ${roundupOn(uid) ? 'вкл' : 'выкл'}`).setEmoji('🐷').setStyle(roundupOn(uid) ? ButtonStyle.Success : ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId('card:open').setLabel('Обновить').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
);
export function cardsView(uid) {
  const cs = active(uid), a = accountOf(uid), bid = bankIdOf(a), B = BANKS[bid];
  const holder = nameOf(uid), cat = CATS[weekCat()];
  const embeds = [], files = [];
  for (const c of cs) {
    const T = TYPES[c.type];
    const e = new EmbedBuilder().setColor(B.color).setTitle(`${T.name} · ${masked(c.number)}`)
      .setDescription(`${T.about}${c.bank_id === 'neo' ? ' **Кэшбэк ×2** (Необанк).' : ''}\n🎨 Дизайн: **${DESIGNS[designOf(c)].name}**`)
      .addFields(
        { name: 'Кэшбэк получено', value: `${c.cb_total}${T.cbCoin ? ` ${COIN} → ${T.cbCoin}` : ` ${COIN}`}`, inline: true },
        { name: 'Покупок по карте', value: `${c.spent} ${COIN}`, inline: true },
      )
      .setImage(`attachment://card-${c.id}.png`);
    if (T.credit) {
      e.addFields({ name: '🔴 Кредит', value: `долг **${c.debt}** / лимит **${creditLimit(uid)}**${c.debt ? `\n${Date.now() <= c.grace_until ? `без процентов до <t:${Math.floor(c.grace_until / 1000)}:f>` : `⚠️ льготный период вышел: ${CARD_RATE * 100}% в день, коллекторам <t:${Math.floor((c.grace_until + LATE_MS) / 1000)}:R>`}` : ''}`, inline: false });
    }
    embeds.push(e);
    files.push(new AttachmentBuilder(renderCard(c, holder), { name: `card-${c.id}.png` }));
  }
  const head = new EmbedBuilder().setColor(B.color).setTitle(`💳 Карты · ${B.emoji} ${B.name}`)
    .setDescription(`${cs.length ? '' : 'Карт пока нет. Выпусти первую — меню ниже.\n\n'}🔥 **Категория недели:** ${cat.emoji} ${cat.name} — кэшбэк **×${CAT_MUL}** (до ${CB_CAP * 100}%).\n`
      + `🐷 **Копилка:** ${roundupOn(uid) ? 'включена' : 'выключена'} — покупки округляются до 10, сдача падает на вклад${roundupSaved(uid) ? ` (уже отложено ${roundupSaved(uid)} ${COIN})` : ''}.`);
  for (const f of cardsExtras) { try { const x = f(uid); if (x) head.addFields(x); } catch (e) { warn(`Карты: ${e.message}`); } }
  embeds.unshift(head);
  const can = Object.entries(TYPES).filter(([t]) => !cs.some((c) => c.type === t) && !(B.debitOnly && t !== 'debit'));
  const rows = [];
  if (can.length) {
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('card:issue').setPlaceholder('➕ Выпустить карту…')
      .addOptions(can.map(([t, T]) => ({ label: `${T.name} — ${B.cardsFree || !T.fee ? 'бесплатно' : `${T.fee} монет`}`, value: t, description: T.about.slice(0, 100), emoji: '💳' })))));
  }
  if (cs.length) {
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('card:design').setPlaceholder('🎨 Сменить дизайн карты…')
      .addOptions(Object.entries(DESIGNS).map(([id, D]) => ({ label: `${D.name} — ${B.cardsFree ? 'бесплатно' : D.price ? `${D.price} монет` : 'бесплатно'}`, value: id, description: D.about.slice(0, 100), emoji: '🎨' })))));
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('card:close').setPlaceholder('✂️ Закрыть карту…')
      .addOptions(cs.map((c) => ({ label: `${TYPES[c.type].name} ${masked(c.number)}`, value: String(c.id) })))));
  }
  rows.push(cardRow(uid, cs.some((c) => c.type === 'credit' && c.debt > 0)));
  if (cs.length) {
    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('card:pay').setLabel('Перевод по номеру карты').setEmoji('💸').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('card:req').setLabel('Реквизиты').setEmoji('📋').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('card:anim').setLabel('Живые карты').setEmoji('✨').setStyle(ButtonStyle.Secondary),
    ));
  }
  return { embeds: embeds.slice(0, 10), files, components: rows.slice(0, 5), flags: MessageFlags.Ephemeral };
}

/* ============================ 💸 перевод по номеру карты ============================ */
db.exec(`CREATE TABLE IF NOT EXISTS card_tx (id INTEGER PRIMARY KEY AUTOINCREMENT, from_uid TEXT, to_uid TEXT, from_card INTEGER, to_card INTEGER,
  amount INTEGER, fee INTEGER, to_debt INTEGER DEFAULT 0, comment TEXT, ts INTEGER)`);
const PAY_SAME = 0.01, PAY_OTHER = 0.03, PAY_MIN = 5, PAY_TTL = 3 * 60e3;
const pending = new Map(); // токен подтверждения → заявка
const digits = (s) => String(s || '').replace(/\D/g, '');
/** «Никита» → «Ник***»: как в банковском приложении получатель виден не полностью */
const maskName = (s) => { const n = [...String(s || 'кто-то')]; return n.length <= 2 ? `${n[0]}*` : `${n.slice(0, Math.min(3, n.length - 1)).join('')}***`; };
const cardByNumber = (num) => db.prepare('SELECT * FROM cards WHERE number = ? AND closed = 0').get(num);
/** С какой карты платим: сначала дебетовые, кредитку — в последнюю очередь */
const payCard = (uid) => active(uid).sort((a, b) => (a.type === 'credit') - (b.type === 'credit'))[0];
const payFee = (from, to, n) => {
  const same = from.bank_id === to.bank_id;
  let r = same ? PAY_SAME : PAY_OTHER;
  if (from.bank_id === 'neo') r /= 2;
  return Math.max(1, Math.ceil(n * r - 1e-9));
};
const cleanComment = (s) => String(s || '').replace(/https?:\/\/\S+/g, '').replace(/[@<>`*_~|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);

/** Проверить перевод и вернуть заявку или текст ошибки */
function preparePay(uid, number, amount, comment) {
  const num = digits(number);
  amount = Math.floor(Number(amount) || 0);
  if (num.length !== 16) return 'Номер карты — 16 цифр';
  if (!luhnOk(num)) return '❌ Номер карты с ошибкой (не сходится контрольная цифра) — проверь, нет ли опечатки';
  const to = cardByNumber(num);
  if (!to) return '❌ Карта не найдена или закрыта';
  if (to.user_id === uid) return 'Это твоя же карта 🙂 Деньги и так у тебя в кошельке';
  const from = payCard(uid);
  if (!from) return '💳 Переводить по номеру можно только со своей карты — выпусти её в /bank → «Мои карты»';
  const blocked = debtBlock(uid);
  if (blocked) return blocked;
  if (amount < PAY_MIN) return `Минимальный перевод — ${PAY_MIN} ${COIN}`;
  const fee = payFee(from, to, amount);
  if (wallet(uid).coins < amount + fee) return `Не хватает: нужно ${amount + fee} ${COIN} (с комиссией ${fee}), у тебя ${wallet(uid).coins}`;
  return { uid, from, to, amount, fee, comment: cleanComment(comment), ts: Date.now() };
}
function confirmView(p) {
  const tok = Math.random().toString(36).slice(2, 10);
  pending.set(tok, p);
  for (const [k, v] of pending) if (Date.now() - v.ts > PAY_TTL) pending.delete(k);
  const B = BANKS[p.to.bank_id], same = p.from.bank_id === p.to.bank_id;
  const e = new EmbedBuilder().setColor(0x62a8ff).setTitle('💸 Проверь перевод')
    .addFields(
      { name: 'Получатель', value: `**${maskName(nameOf(p.to.user_id))}**\n${B.emoji} ${B.name} · ${TYPES[p.to.type].name}\n\`${masked(p.to.number)}\``, inline: true },
      { name: 'С карты', value: `${TYPES[p.from.type].name}\n\`${masked(p.from.number)}\``, inline: true },
      { name: 'Сумма', value: `**${p.amount}** ${COIN} + комиссия **${p.fee}** (${same ? 'внутри банка' : 'в другой банк'})\nспишется **${p.amount + p.fee}** ${COIN}`, inline: false },
    );
  if (p.comment) e.addFields({ name: 'Сообщение получателю', value: `> ${p.comment}` });
  e.setFooter({ text: 'Проверь имя получателя: перевод нельзя отменить. Заявка действует 3 минуты.' });
  return { embeds: [e], components: [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`card:payok:${tok}`).setLabel(`Перевести ${p.amount}`).setEmoji('✅').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`card:payno:${tok}`).setLabel('Отмена').setStyle(ButtonStyle.Secondary),
  )], flags: MessageFlags.Ephemeral };
}
/** Провести перевод (всё перепроверяем — с момента заявки могло измениться). Возвращает { ok, text, tx } */
export function executePay(p) {
  const again = preparePay(p.uid, p.to.number, p.amount, p.comment);
  if (typeof again === 'string') return { ok: false, text: again };
  const { from, to, amount, fee } = again;
  const lim = giveAllowed(p.uid, amount);
  if (!lim.ok) return { ok: false, text: `Дневной лимит переводов — 2000 ${COIN}, сегодня осталось ${lim.left}` };
  if (!spend(p.uid, amount + fee, `перевод по номеру карты ${masked(to.number)}`)) { giveRefund(p.uid, amount); return { ok: false, text: 'Не хватает монет' }; }
  toPurse(fee, 'переводы', `перевод по карте: комиссия`, p.uid);
  // на кредитку — сначала гасим долг по ней, остаток на кошелёк
  let toDebt = 0;
  if (to.type === 'credit' && to.debt > 0) {
    toDebt = Math.min(to.debt, amount);
    const principal = Math.min(toDebt, to.debt_base);
    toPurse(principal, 'кредиты', 'погашение кредитки переводом', to.user_id);
    toPurse(toDebt - principal, 'банк', 'проценты по кредитке', to.user_id);
    const left = to.debt - toDebt;
    db.prepare('UPDATE cards SET debt = ?, debt_base = ?, grace_until = CASE WHEN ? = 0 THEN 0 ELSE grace_until END WHERE id = ?').run(left, to.debt_base - principal, left, to.id);
  }
  if (amount - toDebt > 0) addCoins(to.user_id, amount - toDebt, `перевод по карте от ${nameOf(p.uid)}`);
  const id = db.prepare('INSERT INTO card_tx (from_uid, to_uid, from_card, to_card, amount, fee, to_debt, comment, ts) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(p.uid, to.user_id, from.id, to.id, amount, fee, toDebt, again.comment, Date.now()).lastInsertRowid;
  info(`💸 Перевод по карте #${id}: ${nameOf(p.uid)} → ${nameOf(to.user_id)} ${amount} (комиссия ${fee})`);
  const tx = db.prepare('SELECT * FROM card_tx WHERE id = ?').get(id);
  return { ok: true, tx, from, to, text: `✅ Перевод выполнен: **${amount}** ${COIN} → ${maskName(nameOf(to.user_id))} (\`${masked(to.number)}\`), комиссия ${fee}${toDebt ? `. ${toDebt} ушло в погашение кредитки получателя` : ''}` };
}
/** 🧾 Чек по операции — как в банковском приложении */
export function renderReceipt(tx, from, to) {
  const RW = 360, RH = 470, r = new Raster(RW, RH, '#14100c');
  const px = 14, pw = RW - 28;
  r.rect(px, 10, pw, RH - 26, '#f4efe6');
  for (let x = px; x < px + pw; x += 12) { r.rect(x, RH - 16, 6, 6, '#f4efe6'); r.rect(x + 6, RH - 10, 6, 4, '#14100c'); } // зубчики
  const B = BANKS[from.bank_id] || BANKS.claude;
  r.rect(px, 10, pw, 44, `#${B.color.toString(16).padStart(6, '0')}`);
  r.text(CARD_LABEL[from.bank_id] || 'БАНК', RW / 2, 26, { k: 2, color: '#ffffff', align: 'center', shadow: '#000000' });
  let y = 70;
  const line = (a, b, col = '#2a2420') => { r.text(a, px + 14, y, { k: 1, color: '#7a6f63' }); r.text(b, px + pw - 14, y, { k: 1, color: col, align: 'right' }); y += 22; };
  r.text('ЧЕК ПО ОПЕРАЦИИ', RW / 2, y, { k: 2, color: '#2a2420', align: 'center' }); y += 30;
  line('ОПЕРАЦИЯ', 'ПЕРЕВОД ПО НОМЕРУ КАРТЫ');
  line('ДАТА', new Date(tx.ts).toLocaleString('ru-RU', { timeZone: tz(), day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }));
  line('ОТПРАВИТЕЛЬ', maskName(nameOf(tx.from_uid)));
  line('С КАРТЫ', masked(from.number));
  line('ПОЛУЧАТЕЛЬ', maskName(nameOf(tx.to_uid)));
  line('НА КАРТУ', masked(to.number));
  line('БАНК ПОЛУЧАТЕЛЯ', CARD_LABEL[to.bank_id] || '-');
  if (tx.comment) line('СООБЩЕНИЕ', tx.comment.slice(0, 26));
  y += 4; r.rect(px + 14, y, pw - 28, 1, '#c9bfb2'); y += 12;
  line('СУММА', `${tx.amount} МОНЕТ`);
  line('КОМИССИЯ', `${tx.fee} МОНЕТ`);
  r.text('ИТОГО', px + 14, y + 2, { k: 2, color: '#2a2420' }); r.text(`${tx.amount + tx.fee}`, px + pw - 14, y, { k: 3, color: '#2a2420', align: 'right' }); y += 34;
  r.text(`N ОПЕРАЦИИ ${String(tx.id).padStart(8, '0')}`, RW / 2, y, { k: 1, color: '#7a6f63', align: 'center' }); y += 20;
  const sw = 160, sx = (RW - sw) / 2; // печать «исполнено»
  r.frame(sx, y, sw, 40, 3, '#2f9a5a'); r.frame(sx + 5, y + 5, sw - 10, 30, 1, '#2f9a5a');
  r.text('ИСПОЛНЕНО', RW / 2, y + 13, { k: 2, color: '#2f9a5a', align: 'center' });
  return r.png();
}
/** Реквизиты: полные номера своих карт и последние переводы */
function requisitesView(uid) {
  const cs = active(uid);
  const txs = db.prepare('SELECT * FROM card_tx WHERE from_uid = ? OR to_uid = ? ORDER BY ts DESC LIMIT 6').all(uid, uid);
  const e = new EmbedBuilder().setColor(0x62a8ff).setTitle('📋 Реквизиты карт')
    .setDescription(cs.length ? cs.map((c) => `${TYPES[c.type].name} · ${BANKS[c.bank_id]?.emoji || ''} ${BANKS[c.bank_id]?.name || ''}\n\`\`\`${c.number.replace(/(\d{4})(?=\d)/g, '$1 ')}\`\`\``).join('') + '\nДай номер другу — он переведёт через `/pay` или «💸 Перевод по номеру карты». Номер не секрет, а вот CVV у пиксельных карт нет вообще 😎' : 'Карт нет — выпусти в /bank → «Мои карты»')
    .addFields({ name: 'Последние переводы', value: txs.length ? txs.map((t) => (t.from_uid === uid ? `📤 −${t.amount + t.fee} → ${maskName(nameOf(t.to_uid))}` : `📥 +${t.amount} от ${maskName(nameOf(t.from_uid))}`) + `${t.comment ? ` · «${t.comment}»` : ''} <t:${Math.floor(t.ts / 1000)}:R>`).join('\n') : '—' });
  return { embeds: [e], flags: MessageFlags.Ephemeral };
}
const payModal = () => new ModalBuilder().setCustomId('card:paym').setTitle('💸 Перевод по номеру карты').addComponents(
  new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('num').setLabel('Номер карты получателя').setPlaceholder('9901 0112 3456 7890').setStyle(TextInputStyle.Short).setRequired(true).setMinLength(16).setMaxLength(23)),
  new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('sum').setLabel('Сумма').setPlaceholder(`от ${PAY_MIN} монет`).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(7)),
  new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('msg').setLabel('Сообщение получателю (необязательно)').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(60)),
);
/** Уведомление получателю в ЛС — как пуш от банка */
async function notifyRecipient(client, res) {
  const { tx, to } = res;
  const content = `💳 **Поступление +${tx.amount} ${COIN}** на карту \`${masked(to.number)}\` от **${nameOf(tx.from_uid)}**${tx.comment ? `\n> ${tx.comment}` : ''}${tx.to_debt ? `\n_${tx.to_debt} ${COIN} ушло в погашение долга по кредитке_` : ''}`;
  try { const u = await client.users.fetch(tx.to_uid); await u.send({ content, files: [new AttachmentBuilder(renderReceipt(tx, res.from, to), { name: 'receipt.png' })] }); } catch (e) { warn(`Перевод по карте → ЛС: ${e.message}`); }
}

export const cardCommands = [
  new SlashCommandBuilder().setName('pay').setDescription('💸 Перевод по номеру карты (с твоей карты, комиссия 1% внутри банка, 3% в другой)')
    .addStringOption((o) => o.setName('номер').setDescription('16 цифр карты получателя').setRequired(true).setMinLength(16).setMaxLength(23))
    .addIntegerOption((o) => o.setName('сумма').setDescription('Сколько монет').setRequired(true).setMinValue(PAY_MIN).setMaxValue(2000))
    .addStringOption((o) => o.setName('сообщение').setDescription('Сообщение получателю').setRequired(false).setMaxLength(60)),
].map((c) => c.toJSON());
export async function onCardCommand(it) {
  if (it.commandName !== 'pay') return false;
  const p = preparePay(it.user.id, it.options.getString('номер'), it.options.getInteger('сумма'), it.options.getString('сообщение'));
  await it.reply(typeof p === 'string' ? { content: p, flags: MessageFlags.Ephemeral } : confirmView(p));
  return true;
}

export function cardsPrompt(uid) {
  const cs = uid ? active(uid) : [];
  const cat = CATS[weekCat()];
  const base = ` Категория недели по картам: ${cat.name} (кэшбэк ×${CAT_MUL}).`;
  if (!cs.length) return base;
  const cc = cs.find((c) => c.type === 'credit');
  return `${base} Карты собеседника: ${cs.map((c) => `${TYPES[c.type].name} («${DESIGNS[designOf(c)].name}»)`).join(', ')}${cc?.debt ? ` (долг по кредитке ${cc.debt})` : ''}.`;
}

export async function onCardComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('card:')) return false;
  const uid = it.user.id;
  /** Обновить экран карт и прислать сообщение; gifCard — показать эту карту живой гифкой */
  const refresh = async (msg, gifCard = null) => {
    await it.update(cardsView(uid)).catch(() => {});
    const files = gifCard ? [new AttachmentBuilder(renderCardGif(gifCard, nameOf(uid)), { name: 'card.gif' })] : [];
    await it.followUp({ content: msg, files, flags: MessageFlags.Ephemeral }).catch(() => {});
  };
  if (id === 'card:pay') { await it.showModal(payModal()); return true; }
  if (id === 'card:req') { await it.reply(requisitesView(uid)); return true; }
  if (id === 'card:anim') {
    await it.deferReply({ flags: MessageFlags.Ephemeral });
    const cs = active(uid).slice(0, 6);
    await it.editReply({ content: cs.length ? '✨ Твои карты вживую:' : 'Карт пока нет', files: cs.map((c) => new AttachmentBuilder(renderCardGif(c, nameOf(uid)), { name: `card-${c.id}.gif` })) });
    return true;
  }
  if (id === 'card:paym' && it.isModalSubmit()) {
    const p = preparePay(uid, it.fields.getTextInputValue('num'), digits(it.fields.getTextInputValue('sum')), it.fields.getTextInputValue('msg'));
    await it.reply(typeof p === 'string' ? { content: p, flags: MessageFlags.Ephemeral } : confirmView(p));
    return true;
  }
  if (id.startsWith('card:payno:')) { pending.delete(id.split(':')[2]); await it.update({ content: '❌ Перевод отменён', embeds: [], components: [] }); return true; }
  if (id.startsWith('card:payok:')) {
    const tok = id.split(':')[2], p = pending.get(tok);
    pending.delete(tok);
    if (!p || p.uid !== uid || Date.now() - p.ts > PAY_TTL) { await it.update({ content: '⌛ Заявка устарела — начни перевод заново', embeds: [], components: [] }); return true; }
    const res = executePay(p);
    if (!res.ok) { await it.update({ content: res.text, embeds: [], components: [] }); return true; }
    await it.update({ content: res.text, embeds: [], components: [], files: [new AttachmentBuilder(renderReceipt(res.tx, res.from, res.to), { name: 'receipt.png' })] });
    notifyRecipient(it.client, res);
    return true;
  }
  if (id === 'card:open') await (it.message?.flags?.has?.(MessageFlags.Ephemeral) ? it.update(cardsView(uid)) : it.reply(cardsView(uid)));
  else if (id === 'card:repay') await eph(it, repayCard(uid));
  else if (id === 'card:catalog') await it.reply({ content: '🖼️ Все дизайны карт. Сменить — меню «🎨 Сменить дизайн карты» (в 🚀 Необанке бесплатно).', files: [new AttachmentBuilder(renderCatalog(nameOf(uid)), { name: 'designs.png' })], flags: MessageFlags.Ephemeral });
  else if (id === 'card:roundup') {
    kv.set(`card:roundup:${uid}`, !roundupOn(uid));
    await refresh(roundupOn(uid) ? '🐷 Копилка включена: каждая покупка округляется до 10, сдача — на вклад.' : '🐷 Копилка выключена.');
  } else if (id === 'card:issue' && it.isStringSelectMenu()) {
    const r = issueCard(uid, it.values[0]);
    if (typeof r === 'string') await eph(it, r); else await refresh(`${r.text}\n🎉 Вот она, живьём:`, card(r.id));
  } else if (id === 'card:close' && it.isStringSelectMenu()) await refresh(closeCard(uid, Number(it.values[0])));
  else if (id === 'card:design' && it.isStringSelectMenu()) {
    const d = it.values[0], cs = active(uid).filter((c) => !DESIGNS[d].only || DESIGNS[d].only.includes(c.type));
    if (!cs.length) await eph(it, `«${DESIGNS[d].name}» — только для карт: ${DESIGNS[d].only.map((t) => TYPES[t].name).join(', ')}`);
    else if (cs.length === 1) { const msg = setDesign(uid, cs[0].id, d); await refresh(msg, /^🎨 Готово/.test(msg) ? card(cs[0].id) : null); }
    else {
      await it.reply({ content: `🎨 На какую карту поставить «${DESIGNS[d].name}»?`, flags: MessageFlags.Ephemeral, components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`card:dz:${d}`).setPlaceholder('Выбери карту')
        .addOptions(cs.map((c) => ({ label: `${TYPES[c.type].name} ${masked(c.number)}`, value: String(c.id), description: `сейчас: ${DESIGNS[designOf(c)].name}` }))))] });
    }
  } else if (id.startsWith('card:dz:') && it.isStringSelectMenu()) {
    const cid = Number(it.values[0]), msg = setDesign(uid, cid, id.split(':')[2]);
    await it.update({ content: msg, components: [], files: /^🎨 Готово/.test(msg) ? [new AttachmentBuilder(renderCardGif(card(cid), nameOf(uid)), { name: 'card.gif' })] : [] });
  } else return false;
  return true;
}

export { NO_CB, active as activeCards };
export const __t = { newNumber, masked, active, creditCard, weekCat, drawCard, glint };
