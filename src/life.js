/**
 * 💼 Жизнь в экономике Клода:
 *  /job — профессии со сменами-мини-заданиями и рангами; зарплата на карту (+10% по зарплатному проекту)
 *  /biz — бизнесы с пассивным доходом, улучшениями и случайными событиями (пожар, налоговая, коты, вирусное видео)
 *  /estate — недвижимость: жить самому (бонус к кэшбэку), сдавать жильцам Клода или игроку, заложить банку
 *  /insure — страховки: от пиратов, суда, ликвидаций на бирже, пожаров, порчи жилья
 *  /tax — еженедельный налог на богатство (по понедельникам), декларация даёт скидку
 *  /request — запрос денег с кнопкой «Оплатить»; в /bank — автоплатёж по кредитам и выписка картинкой
 */
import {
  EmbedBuilder, MessageFlags, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  SlashCommandBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { db, kv, getUser } from './db.js';
import { wallet, addCoins, spend, COIN, debtBlock } from './economy.js';
import { toPurse, fromPurse } from './purse.js';
import { getLevel } from './levels.js';
import { info, warn } from './logger.js';
import { local } from './time.js';
import { Raster } from './pixel.js';
import { giveAllowed, giveRefund } from './sentinel.js';
import { accountOf, isFrozen, repay, payFromDeposit, forceLoan, tickHooks, viewRows, viewExtras, lossHooks, bumpScore, scoreOf } from './bank.js';
import { grantTokens } from './exchange.js';
import { repayCard, cbBonus, activeCards } from './cards.js';

db.exec(`CREATE TABLE IF NOT EXISTS job (user_id TEXT PRIMARY KEY, job TEXT, shifts INTEGER DEFAULT 0, earned INTEGER DEFAULT 0, last INTEGER DEFAULT 0, changed INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS biz (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, type TEXT, lvl INTEGER DEFAULT 1, acc REAL DEFAULT 0, last INTEGER, closed_until INTEGER DEFAULT 0, invested INTEGER DEFAULT 0, earned INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS estate (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, type TEXT, mode TEXT DEFAULT 'live', tenant TEXT, rent INTEGER DEFAULT 0, pledged INTEGER DEFAULT 0, pledge_ts INTEGER DEFAULT 0, last_rent INTEGER DEFAULT 0, bought INTEGER);
CREATE TABLE IF NOT EXISTS ins (user_id TEXT, kind TEXT, until INTEGER, paid INTEGER DEFAULT 0, PRIMARY KEY (user_id, kind));`);

const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const eph = (it, content) => (it.deferred || it.replied ? it.followUp({ content, flags: MessageFlags.Ephemeral }) : it.reply({ content, flags: MessageFlags.Ephemeral }));
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const mint = (uid, n, reason) => addCoins(uid, Math.floor(n), reason);
let BOT = null;
const dm = async (uid, payload) => { try { if (BOT?.dm) await BOT.dm(uid, typeof payload === 'string' ? { content: payload } : payload); } catch (e) { warn(`Жизнь → ЛС: ${e.message}`); } };
/** Снять с кошелька, а не хватит — со вклада (налоги, аренда). Возвращает сколько удалось */
function takeAll(uid, n, reason) {
  const w = Math.min(n, wallet(uid).coins);
  if (w) addCoins(uid, -w, reason);
  let rest = n - w;
  if (rest > 0) {
    const d = Math.min(rest, accountOf(uid).deposit || 0);
    if (d) db.prepare('UPDATE bank SET deposit = deposit - ? WHERE user_id = ?').run(d, uid);
    rest -= d;
  }
  return n - rest;
}

/* ================================ 🛡️ страховки ================================ */
export const POLICIES = {
  raid: { name: 'От пиратов', emoji: '🏴‍☠️', price: 15, about: 'Возвращает 100% унесённого пиратами со вклада в «Чёрной метке»' },
  court: { name: 'Судебная', emoji: '⚖️', price: 40, about: 'Покрывает 50% взыскания по суду (до 500)' },
  crypto: { name: 'Крипто', emoji: '💱', price: 30, about: 'Возвращает 40% маржи при ликвидации позиции на бирже' },
  biz: { name: 'Бизнес', emoji: '🔥', price: 25, about: 'Пожар и налоговая в бизнесе — убыток возмещается' },
  estate: { name: 'Имущество', emoji: '🏠', price: 20, about: 'Порча жилья жильцами — ремонт за счёт страховой' },
};
export const insured = (uid, kind) => (db.prepare('SELECT until FROM ins WHERE user_id = ? AND kind = ?').get(uid, kind)?.until || 0) > Date.now();
function buyPolicy(uid, kind) {
  const P = POLICIES[kind];
  if (!P) return 'Нет такой страховки';
  const b = debtBlock(uid); if (b) return b;
  if (!spend(uid, P.price, `банк: страховка ${P.name}`)) return `Полис стоит ${P.price} ${COIN}, у тебя ${wallet(uid).coins}`;
  toPurse(P.price, 'страховка', `полис: ${P.name}`, uid);
  const cur = db.prepare('SELECT until FROM ins WHERE user_id = ? AND kind = ?').get(uid, kind)?.until || 0;
  const until = Math.max(cur, Date.now()) + 7 * 864e5;
  db.prepare('INSERT INTO ins (user_id, kind, until, paid) VALUES (?,?,?,?) ON CONFLICT(user_id, kind) DO UPDATE SET until = excluded.until, paid = paid + excluded.paid').run(uid, kind, until, P.price);
  const wk = `ins:score:${uid}:${Math.floor(Date.now() / 6048e5)}`;
  if (!kv.get(wk)) { kv.set(wk, 1); bumpScore(uid, 5, 'застрахован(а) — банк ценит осторожность'); }
  return `🛡️ Полис **${P.emoji} ${P.name}** действует до <t:${Math.floor(until / 1000)}:f>. ${P.about}.`;
}
/** Страховой случай: выплата из кошелька Клода. Возвращает выплату */
export function insClaim(uid, kind, amount, why) {
  if (!insured(uid, kind) || amount <= 0) return 0;
  let pay = Math.floor(amount);
  if (!fromPurse(pay, 'страховка', `выплата: ${why}`.slice(0, 120), uid)) return 0;
  addCoins(uid, pay, `страховка: ${why}`);
  info(`🛡️ Страховая выплата ${pay} → ${nameOf(uid)} (${why})`);
  dm(uid, `🛡️ **Страховой случай** (${POLICIES[kind].emoji} ${POLICIES[kind].name}): ${why}. Выплачено **${pay}** ${COIN} на кошелёк.`);
  return pay;
}
lossHooks.push((uid, kind, n) => {
  if (kind === 'raid') insClaim(uid, 'raid', n, 'набег пиратов на вклад');
  if (kind === 'court') insClaim(uid, 'court', Math.min(500, n * 0.5), 'судебное взыскание');
});
function insView(uid) {
  const e = new EmbedBuilder().setColor(0x4c8bf5).setTitle('🛡️ Страховая компания «Клод-Гарант»')
    .setDescription(Object.entries(POLICIES).map(([k, p]) => {
      const u = db.prepare('SELECT until FROM ins WHERE user_id = ? AND kind = ?').get(uid, k)?.until || 0;
      return `${p.emoji} **${p.name}** — ${p.price} ${COIN}/нед. ${u > Date.now() ? `✅ до <t:${Math.floor(u / 1000)}:R>` : ''}\n_${p.about}_`;
    }).join('\n\n'))
    .setFooter({ text: 'Первая покупка полиса за неделю: +5 к кредитному рейтингу' });
  return { embeds: [e], flags: MessageFlags.Ephemeral, components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('life:ins').setPlaceholder('Купить / продлить полис на 7 дней')
    .addOptions(Object.entries(POLICIES).map(([k, p]) => ({ label: `${p.name} — ${p.price}`, value: k, emoji: p.emoji, description: p.about.slice(0, 100) }))))] };
}

/* ================================ 💼 профессии ================================ */
export const JOBS = {
  courier: { name: 'Курьер', emoji: '🛵', lvl: 0, pay: [5, 8] },
  barista: { name: 'Бариста', emoji: '☕', lvl: 1, pay: [6, 9] },
  cook: { name: 'Повар', emoji: '👨‍🍳', lvl: 3, pay: [7, 10] },
  hacker: { name: 'Хакер', emoji: '💻', lvl: 5, pay: [9, 13] },
  lawyer: { name: 'Юрист', emoji: '⚖️', lvl: 8, pay: [10, 14] },
  banker: { name: 'Банкир', emoji: '🏦', lvl: 12, pay: [11, 15] },
};
const RANKS = [[0, 'Стажёр'], [5, 'Младший'], [15, 'Специалист'], [30, 'Старший'], [60, 'Ведущий'], [100, 'Легенда']];
const rankOf = (shifts) => { let i = 0; RANKS.forEach(([n], k) => { if (shifts >= n) i = k; }); return i; };
const SHIFT_MS = 3 * 3.6e6, SHIFTS_PER_DAY = 3;
const shiftsToday = (uid) => kv.get(`job:day:${uid}:${local().key}`) || 0;
const RECIPES = [['Борщ', 'свёкла', ['ананас', 'шоколад', 'мармелад']], ['Оливье', 'горошек', ['клубника', 'карамель', 'зефир']], ['Пицца', 'тесто', ['лёд', 'мармелад', 'мюсли']],
  ['Сырники', 'творог', ['кетчуп', 'рыба', 'горчица']], ['Пельмени', 'фарш', ['банан', 'варенье', 'попкорн']], ['Блины', 'мука', ['шпроты', 'перец чили', 'хрен']], ['Шаурма', 'лаваш', ['мюсли', 'безе', 'халва']]];
const DRINKS = [['Капучино', 'эспрессо + молочная пена'], ['Американо', 'эспрессо + горячая вода'], ['Латте', 'эспрессо + много молока'], ['Раф', 'эспрессо + сливки + ваниль'], ['Мокко', 'эспрессо + шоколад + молоко']];
function task(job) {
  if (job === 'courier') {
    const d = shuffle([rnd(1, 3), rnd(4, 6), rnd(7, 9), rnd(10, 13)]);
    const ways = ['через парк', 'по проспекту', 'дворами', 'по набережной'];
    return { q: `📦 Заказ на ул. ${pick(['Пиксельная', 'Клодова', 'Монетная', 'Кошачья'])}, ${rnd(1, 99)}. Какой маршрут **самый короткий**?`, opts: d.map((x, i) => `${ways[i]} — ${x} км`), ok: d.indexOf(Math.min(...d)) };
  }
  if (job === 'barista') {
    const [n, r] = pick(DRINKS), wrong = shuffle(DRINKS.filter((x) => x[0] !== n)).slice(0, 3).map((x) => x[1]);
    const opts = shuffle([r, ...wrong]);
    return { q: `☕ Клиент заказал **${n}**. Что в нём?`, opts, ok: opts.indexOf(r) };
  }
  if (job === 'cook') {
    const [n, r, w] = pick(RECIPES), opts = shuffle([r, ...w]);
    return { q: `🍳 Готовим **${n}**. Какой ингредиент нужен?`, opts, ok: opts.indexOf(r) };
  }
  if (job === 'hacker') {
    const L = 'ABCDEFGHKMNPRSTXZ', start = pick([...L]), len = rnd(5, 8);
    const mk = (s, l) => s + Array.from({ length: l - 1 }, () => pick([...L, ...'23456789'])).join('');
    const right = mk(start, len);
    const wrong = [mk(start, len + 1), mk(pick([...L].filter((c) => c !== start)), len), mk(start, len - 1)];
    const opts = shuffle([right, ...wrong]);
    return { q: `💻 Перехватили хеш пароля: начинается на **${start}**, длина **${len}**. Какой пароль подходит?`, opts: opts.map((x) => `\`${x}\``), ok: opts.indexOf(right) };
  }
  const num = (q, v) => { const set = new Set([v]); while (set.size < 4) set.add(Math.max(1, v + rnd(-Math.max(3, Math.ceil(v * 0.3)), Math.max(3, Math.ceil(v * 0.3))))); const opts = shuffle([...set]); return { q, opts: opts.map(String), ok: opts.indexOf(v) }; };
  if (job === 'lawyer') {
    const c = rnd(5, 40) * 10, p = pick([10, 15, 20, 25, 30]);
    return num(`⚖️ Клиент выиграл иск на **${c}** ${COIN}. Твой гонорар — **${p}%**. Сколько получишь?`, Math.round((c * p) / 100));
  }
  const d = rnd(2, 9) * 100, r = pick([1, 2, 3]), n = pick([2, 3]);
  return num(`🏦 Вклад **${d}** ${COIN} под **${r}%** в день, сложный процент, **${n}** дня. Сколько будет на счёте (округли вниз)?`, Math.floor(d * (1 + r / 100) ** n));
}
const jobRow = (uid) => db.prepare('SELECT * FROM job WHERE user_id = ?').get(uid);
function jobView(uid) {
  const j = jobRow(uid), lvl = getLevel(uid).level;
  const e = new EmbedBuilder().setColor(0xf5a524).setTitle('💼 Биржа труда Клода');
  if (j?.job) {
    const J = JOBS[j.job], rk = rankOf(j.shifts), next = RANKS[rk + 1];
    const tired = shiftsToday(uid) >= SHIFTS_PER_DAY, ready = !tired && Date.now() - j.last >= SHIFT_MS;
    e.setDescription(`${J.emoji} **${J.name}** · ранг **${RANKS[rk][1]}** (×${(1 + rk * 0.1).toFixed(2)} к зарплате)\nСмен: **${j.shifts}**${next ? ` · до «${next[1]}» ещё ${next[0] - j.shifts}` : ''} · заработано **${j.earned}** ${COIN}\n\n${ready ? `🟢 Можно выходить на смену! (сегодня ${shiftsToday(uid)}/${SHIFTS_PER_DAY})` : tired ? `😴 Сегодня отработано ${SHIFTS_PER_DAY}/${SHIFTS_PER_DAY} — до завтра` : `⏳ Следующая смена <t:${Math.floor((j.last + SHIFT_MS) / 1000)}:R>`}\n${activeCards(uid).length ? '💳 Зарплатный проект: +10% к зарплате за то, что она приходит на карту' : '💡 Заведи карту в /bank — зарплатный проект даёт +10%'}`);
  } else e.setDescription('Ты пока безработный 🙂 Выбери профессию ниже. Смена — раз в 3 часа, до 3 в день: короткое задание, за правильный ответ — полная зарплата.');
  const rows = [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('life:jobset').setPlaceholder(j?.job ? 'Сменить профессию (раз в сутки)' : 'Выбрать профессию')
    .addOptions(Object.entries(JOBS).map(([k, J]) => ({ label: `${J.name} — ${J.pay[0]}–${J.pay[1]} за смену`, value: k, emoji: J.emoji, description: lvl >= J.lvl ? 'доступно' : `с ${J.lvl} уровня` }))))];
  if (j?.job) rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('life:shift').setLabel('Выйти на смену').setEmoji('🕘').setStyle(ButtonStyle.Success).setDisabled(Date.now() - j.last < SHIFT_MS || shiftsToday(uid) >= SHIFTS_PER_DAY)));
  return { embeds: [e], components: rows, flags: MessageFlags.Ephemeral };
}
function setJob(uid, k) {
  const J = JOBS[k], j = jobRow(uid);
  if (!J) return 'Нет такой профессии';
  if (getLevel(uid).level < J.lvl) return `${J.emoji} ${J.name} — с ${J.lvl} уровня`;
  if (j?.job === k) return 'Ты уже тут работаешь 🙂';
  if (j?.changed && Date.now() - j.changed < 864e5) return `Менять работу можно раз в сутки — <t:${Math.floor((j.changed + 864e5) / 1000)}:R>`;
  db.prepare('INSERT INTO job (user_id, job, changed) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET job = excluded.job, shifts = 0, changed = excluded.changed').run(uid, k, Date.now());
  return `${J.emoji} Добро пожаловать на работу: **${J.name}**! Ранг сброшен до «Стажёр».`;
}
function startShift(uid) {
  const j = jobRow(uid);
  if (!j?.job) return { content: 'Сначала выбери профессию', flags: MessageFlags.Ephemeral };
  if (Date.now() - j.last < SHIFT_MS) return { content: `⏳ Смена <t:${Math.floor((j.last + SHIFT_MS) / 1000)}:R>`, flags: MessageFlags.Ephemeral };
  if (shiftsToday(uid) >= SHIFTS_PER_DAY) return { content: `😴 На сегодня хватит — ${SHIFTS_PER_DAY} смены в день максимум. Приходи завтра!`, flags: MessageFlags.Ephemeral };
  const t = task(j.job);
  kv.set(`job:task:${uid}`, { ok: t.ok, ts: Date.now(), job: j.job });
  return { content: `${JOBS[j.job].emoji} **Смена началась!** У тебя 60 секунд.\n${t.q}`, flags: MessageFlags.Ephemeral,
    components: [new ActionRowBuilder().addComponents(t.opts.map((o, i) => new ButtonBuilder().setCustomId(`life:ans:${i}`).setLabel(String(o).replace(/`/g, '').slice(0, 78)).setStyle(ButtonStyle.Secondary)))] };
}
function answer(uid, i) {
  const t = kv.get(`job:task:${uid}`), j = jobRow(uid);
  if (!t || !j?.job) return 'Смена уже закончилась';
  kv.set(`job:task:${uid}`, null);
  kv.set(`job:day:${uid}:${local().key}`, shiftsToday(uid) + 1);
  const J = JOBS[t.job], rk = rankOf(j.shifts);
  const late = Date.now() - t.ts > 60e3, right = !late && i === t.ok;
  let pay = rnd(...J.pay) * (1 + rk * 0.1) * (right ? 1 : 0.3);
  const card = activeCards(uid).length > 0;
  if (card) pay *= 1.1;
  pay = Math.max(1, Math.round(pay));
  mint(uid, pay, `зарплата: ${J.name}`);
  db.prepare('UPDATE job SET shifts = shifts + ?, earned = earned + ?, last = ? WHERE user_id = ?').run(right ? 1 : 0, pay, Date.now(), uid);
  const nr = rankOf(j.shifts + (right ? 1 : 0));
  const up = nr > rk ? `\n🎉 **Повышение!** Теперь ты **${RANKS[nr][1]}** — зарплата ×${(1 + nr * 0.1).toFixed(2)}` : '';
  return right ? `✅ Отличная работа! Зарплата **${pay}** ${COIN}${card ? ' (на карту, +10%)' : ''}.${up}`
    : `${late ? '⌛ Опоздал(а) с ответом' : '❌ Ошибочка'} — начальник недоволен. Выплатили только **${pay}** ${COIN}, смена не засчитана в стаж.`;
}

/* ================================ 🏪 бизнесы ================================ */
export const BIZ = {
  stall: { name: 'Ларёк с шаурмой', emoji: '🌯', cost: 500, perH: 1 },
  coffee: { name: 'Кофейня', emoji: '☕', cost: 1500, perH: 3 },
  catcafe: { name: 'Котокафе', emoji: '🐈', cost: 2500, perH: 5 },
  farm: { name: 'Майнинг-ферма', emoji: '⛏️', cost: 3000, perH: 6, coin: 'CLC' },
};
const BIZ_MAX_LVL = 5, BIZ_CAP_H = 12;
const bizMul = (lvl) => 1 + (lvl - 1) * 0.5;
const upCost = (b) => Math.round(BIZ[b.type].cost * b.lvl * 0.6);
const myBiz = (uid) => db.prepare('SELECT * FROM biz WHERE user_id = ? ORDER BY id').all(uid);
function bizAccrue(b) {
  const now = Date.now(), from = Math.max(b.last, Math.min(now, b.closed_until || 0));
  const h = Math.max(0, now - from) / 3.6e6;
  const cap = BIZ[b.type].perH * bizMul(b.lvl) * BIZ_CAP_H;
  const acc = Math.min(cap, b.acc + h * BIZ[b.type].perH * bizMul(b.lvl));
  db.prepare('UPDATE biz SET acc = ?, last = ? WHERE id = ?').run(acc, now, b.id);
  return { ...b, acc, last: now, cap };
}
function buyBiz(uid, type) {
  const B = BIZ[type];
  if (!B) return 'Нет такого бизнеса';
  const blk = debtBlock(uid); if (blk) return blk;
  if (myBiz(uid).some((b) => b.type === type)) return `У тебя уже есть ${B.name.toLowerCase()}`;
  if (myBiz(uid).length >= 3) return 'Больше трёх бизнесов не потянешь 😅';
  if (!spend(uid, B.cost, `бизнес: покупка через банк (${B.name})`)) return `${B.emoji} ${B.name} стоит **${B.cost}** ${COIN}, у тебя ${wallet(uid).coins}`;
  toPurse(B.cost, 'бизнесы', `продал бизнес: ${B.name}`, uid);
  db.prepare('INSERT INTO biz (user_id, type, last, invested) VALUES (?,?,?,?)').run(uid, type, Date.now(), B.cost);
  info(`🏪 ${nameOf(uid)} купил(а) ${B.name}`);
  return `${B.emoji} Поздравляю, ты владелец: **${B.name}**! Доход ~${B.perH} ${COIN}/ч${B.coin ? ` (в ${B.coin})` : ''}. Не забывай собирать выручку — касса вмещает ${BIZ_CAP_H} ч.`;
}
function collectBiz(uid) {
  let coins = 0, crypto = 0;
  for (const b0 of myBiz(uid)) {
    const b = bizAccrue(b0), n = Math.floor(b.acc);
    if (n < 1) continue;
    db.prepare('UPDATE biz SET acc = acc - ?, earned = earned + ? WHERE id = ?').run(n, n, b.id);
    if (BIZ[b.type].coin) { grantTokens(uid, BIZ[b.type].coin, n, 'намайнено фермой'); crypto += n; } else { mint(uid, n, `бизнес: выручка (${BIZ[b.type].name})`); coins += n; }
  }
  if (!coins && !crypto) return 'Касса пуста — бизнесы ещё не заработали';
  return `💰 Собрал(а) выручку: **${coins}** ${COIN}${crypto ? ` + намайнено на **${crypto}** ${COIN} в Клодкоинах ⛏️` : ''}`;
}
function upgradeBiz(uid, id) {
  const b = db.prepare('SELECT * FROM biz WHERE id = ? AND user_id = ?').get(id, uid);
  if (!b) return 'Бизнес не найден';
  if (b.lvl >= BIZ_MAX_LVL) return 'Это уже максимальный уровень 🏆';
  const c = upCost(b);
  if (!spend(uid, c, `бизнес: улучшение через банк (${BIZ[b.type].name})`)) return `Улучшение стоит **${c}** ${COIN}, у тебя ${wallet(uid).coins}`;
  toPurse(c, 'бизнесы', 'улучшение бизнеса', uid);
  bizAccrue(b);
  db.prepare('UPDATE biz SET lvl = lvl + 1, invested = invested + ? WHERE id = ?').run(c, id);
  return `⬆️ ${BIZ[b.type].emoji} ${BIZ[b.type].name} — уровень **${b.lvl + 1}**! Доход ×${bizMul(b.lvl + 1)}`;
}
function sellBiz(uid, id) {
  const b = db.prepare('SELECT * FROM biz WHERE id = ? AND user_id = ?').get(id, uid);
  if (!b) return 'Бизнес не найден';
  if (db.prepare("SELECT 1 FROM auc WHERE done = 0 AND kind = 'biz' AND item = ?").get(String(id))) return '🔨 Бизнес выставлен на аукцион';
  collectBiz(uid);
  const back = Math.floor(b.invested * 0.5);
  db.prepare('DELETE FROM biz WHERE id = ?').run(id);
  if (back > 0 && fromPurse(back, 'бизнесы', `выкупил бизнес: ${BIZ[b.type].name}`, uid)) mint(uid, back, `бизнес: продажа (${BIZ[b.type].name})`);
  return `🤝 ${BIZ[b.type].name} продан(а) за **${back}** ${COIN} (половина вложенного). Выручка собрана.`;
}
const BIZ_EVENTS = [
  { id: 'fire', w: 2, run: (b) => {
    const lost = Math.floor(b.acc), until = Date.now() + 6 * 3.6e6;
    db.prepare('UPDATE biz SET acc = 0, closed_until = ? WHERE id = ?').run(until, b.id);
    const comp = insClaim(b.user_id, 'biz', lost + BIZ[b.type].perH * bizMul(b.lvl) * 6, `пожар в бизнесе «${BIZ[b.type].name}»`);
    return `🔥 **Пожар!** ${BIZ[b.type].emoji} «${BIZ[b.type].name}» закрыт на ремонт на 6 ч, сгорела касса (${lost} ${COIN}).${comp ? ' Страховка всё возместила 🛡️' : ' Страховки не было 😬 (/insure)'}`;
  } },
  { id: 'tax', w: 2, run: (b) => {
    const fine = Math.floor(b.acc * 0.3);
    if (fine < 1) return null;
    db.prepare('UPDATE biz SET acc = acc - ? WHERE id = ?').run(fine, b.id);
    toPurse(fine, 'налоги', 'налоговая проверка бизнеса', b.user_id);
    const comp = insClaim(b.user_id, 'biz', fine, 'штраф налоговой в бизнесе');
    return `🧾 **Налоговая проверка** в «${BIZ[b.type].name}»: нашли «неточности», штраф ${fine} ${COIN} из кассы.${comp ? ' Страховая вернула 🛡️' : ''}`;
  } },
  { id: 'cats', w: 2, run: (b) => {
    if (b.type === 'catcafe') { db.prepare('UPDATE biz SET acc = acc * 1.5 WHERE id = ?').run(b.id); return '🐈🐈🐈 **Нашествие котов** на котокафе! Посетители в восторге — касса **+50%**'; }
    const lost = Math.floor(b.acc * 0.25);
    db.prepare('UPDATE biz SET acc = acc - ? WHERE id = ?').run(lost, b.id);
    return `🐈 **Нашествие котов** в «${BIZ[b.type].name}»! Съели запасы и разогнали клиентов — касса −${lost} ${COIN}`;
  } },
  { id: 'viral', w: 1, run: (b) => { db.prepare('UPDATE biz SET acc = MIN(acc * 2 + 20, ?) WHERE id = ?').run(BIZ[b.type].perH * bizMul(b.lvl) * BIZ_CAP_H * 1.5, b.id); return `📱 **Вирусное видео!** Блогер снял ролик про «${BIZ[b.type].name}» — очередь до угла, касса **×2**`; } },
];
function bizView(uid) {
  const bs = myBiz(uid).map(bizAccrue);
  const e = new EmbedBuilder().setColor(0xe8833a).setTitle('🏪 Мои бизнесы')
    .setDescription(bs.length ? bs.map((b) => {
      const B = BIZ[b.type], closed = b.closed_until > Date.now();
      return `${B.emoji} **${B.name}** · ур. ${b.lvl}/${BIZ_MAX_LVL} · ${Math.round(B.perH * bizMul(b.lvl))} ${COIN}/ч${B.coin ? ` в ${B.coin}` : ''}\n${closed ? `🔥 закрыт на ремонт до <t:${Math.floor(b.closed_until / 1000)}:t>` : `касса: **${Math.floor(b.acc)}** / ${Math.floor(b.cap)}`} · всего заработал ${b.earned}`;
    }).join('\n\n') : 'Пока ни одного бизнеса. Купи первый — деньги будут капать, даже когда ты спишь 😴')
    .addFields({ name: '🛒 Можно купить', value: Object.values(BIZ).map((B) => `${B.emoji} ${B.name} — **${B.cost}** ${COIN} · ${B.perH}/ч`).join('\n') })
    .setFooter({ text: 'Случаются пожары, налоговые проверки, нашествия котов и вирусные видео. Страховка — /insure' });
  const rows = [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('life:collect').setLabel('Собрать выручку').setEmoji('💰').setStyle(ButtonStyle.Success).setDisabled(!bs.length),
    new ButtonBuilder().setCustomId('life:biz').setLabel('Обновить').setEmoji('🔄').setStyle(ButtonStyle.Secondary))];
  const free = Object.entries(BIZ).filter(([k]) => !bs.some((b) => b.type === k));
  if (free.length && bs.length < 3) rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('life:bizbuy').setPlaceholder('🛒 Купить бизнес')
    .addOptions(free.map(([k, B]) => ({ label: `${B.name} — ${B.cost}`, value: k, emoji: B.emoji })))));
  if (bs.length) {
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('life:bizup').setPlaceholder('⬆️ Улучшить')
      .addOptions(bs.map((b) => ({ label: `${BIZ[b.type].name} → ур. ${Math.min(BIZ_MAX_LVL, b.lvl + 1)}`, value: String(b.id), emoji: BIZ[b.type].emoji, description: b.lvl >= BIZ_MAX_LVL ? 'максимум' : `${upCost(b)} монет` })))));
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('life:bizsell').setPlaceholder('🤝 Продать (50% вложенного)')
      .addOptions(bs.map((b) => ({ label: `${BIZ[b.type].name} — ${Math.floor(b.invested * 0.5)}`, value: String(b.id), emoji: BIZ[b.type].emoji })))));
  }
  return { embeds: [e], components: rows, flags: MessageFlags.Ephemeral };
}

/* ================================ 🏠 недвижимость ================================ */
export const ESTATE = {
  room: { name: 'Комната в общаге', emoji: '🛏️', price: 800, rent: 4, cb: 0.005 },
  flat: { name: 'Квартира', emoji: '🏢', price: 2500, rent: 12, cb: 0.01 },
  house: { name: 'Дом у озера', emoji: '🏡', price: 6000, rent: 30, cb: 0.02 },
  castle: { name: 'Замок', emoji: '🏰', price: 20000, rent: 100, cb: 0.03 },
  island: { name: 'Частный остров', emoji: '🏝️', price: 30000, rent: 150, cb: 0.04, auction: true },
};
const myEstate = (uid) => db.prepare('SELECT * FROM estate WHERE user_id = ? ORDER BY id').all(uid);
const MODE_RU = { live: '🛋️ живу сам(а)', npc: '🧳 сдаю жильцам Клода', player: '🔑 сдаю игроку' };
cbBonus.push((uid) => {
  const own = myEstate(uid).filter((e) => e.mode === 'live').map((e) => ESTATE[e.type].cb);
  const rented = db.prepare("SELECT type FROM estate WHERE tenant = ? AND mode = 'player'").all(uid).map((e) => ESTATE[e.type].cb);
  return Math.max(0, ...own, ...rented);
});
export function grantEstate(uid, type) {
  db.prepare('INSERT INTO estate (user_id, type, bought, last_rent) VALUES (?,?,?,?)').run(uid, type, Date.now(), Date.now());
}
function buyEstate(uid, type) {
  const E = ESTATE[type];
  if (!E) return 'Нет такого объекта';
  if (E.auction) return `${E.emoji} ${E.name} продаётся только на аукционе — /auction`;
  const blk = debtBlock(uid); if (blk) return blk;
  if (myEstate(uid).length >= 4) return 'Больше четырёх объектов — это уже девелопер, а не человек 😅';
  if (!spend(uid, E.price, `недвижимость: сделка через банк (${E.name})`)) return `${E.emoji} ${E.name} стоит **${E.price}** ${COIN}, у тебя ${wallet(uid).coins}`;
  toPurse(E.price, 'недвижимость', `продал: ${E.name}`, uid);
  grantEstate(uid, type);
  info(`🏠 ${nameOf(uid)} купил(а) ${E.name}`);
  return `🔑 Ключи твои! ${E.emoji} **${E.name}**. Живи сам (кэшбэк +${E.cb * 100}%) или сдавай — до ${E.rent} ${COIN}/день.`;
}
function estateItem(uid, id) { return db.prepare('SELECT * FROM estate WHERE id = ? AND user_id = ?').get(id, uid); }
function setMode(uid, id, mode, tenant = null, rent = 0) {
  const e = estateItem(uid, id);
  if (!e) return 'Объект не найден';
  if (e.mode === 'auction') return '🔨 Объект выставлен на аукцион';
  if (mode === 'player') {
    if (!tenant || tenant === uid) return 'Кому сдаём?';
    if (rent < 1 || rent > ESTATE[e.type].rent * 2) return `Аренда — от 1 до ${ESTATE[e.type].rent * 2} ${COIN} в день`;
  }
  db.prepare('UPDATE estate SET mode = ?, tenant = ?, rent = ?, last_rent = ? WHERE id = ?').run(mode, tenant, rent, Date.now(), id);
  if (mode === 'player') dm(tenant, `🔑 **${nameOf(uid)}** сдаёт тебе ${ESTATE[e.type].emoji} **${ESTATE[e.type].name}** за **${rent}** ${COIN}/день. Пока живёшь — кэшбэк по картам +${ESTATE[e.type].cb * 100}%. Аренда списывается раз в сутки; съехать — /estate.`);
  return `${ESTATE[e.type].emoji} ${ESTATE[e.type].name}: теперь ${MODE_RU[mode]}${mode === 'player' ? ` — **${nameOf(tenant)}**, ${rent} ${COIN}/день` : mode === 'npc' ? ` (~${Math.round(ESTATE[e.type].rent * 0.7)} ${COIN}/день, жильцы бывают разные)` : ''}`;
}
function pledge(uid, id) {
  const e = estateItem(uid, id);
  if (!e) return 'Объект не найден';
  if (e.mode === 'auction') return '🔨 Объект выставлен на аукцион';
  if (e.pledged) return 'Уже в залоге';
  const a = accountOf(uid);
  if (a.loan) return 'Сначала закрой текущий кредит';
  if (isFrozen(uid)) return '🧊 Счета заморожены';
  const n = Math.floor(ESTATE[e.type].price * 0.5);
  const r = forceLoan(uid, n, `ипотека под залог: ${ESTATE[e.type].name}`);
  if (!r) return 'Банк отказал';
  mint(uid, n, 'банк: кредит под залог');
  db.prepare('UPDATE estate SET pledged = 1, pledge_ts = ? WHERE id = ?').run(Date.now(), id);
  return `🏦 Банк выдал **${n}** ${COIN} под залог ${ESTATE[e.type].emoji} ${ESTATE[e.type].name}. Вернуть **${r.total}** до <t:${Math.floor(r.due / 1000)}:f>. Просрочишь больше чем на сутки — банк заберёт объект.`;
}
function moveOut(uid) {
  const rows = db.prepare("SELECT * FROM estate WHERE tenant = ? AND mode = 'player'").all(uid);
  if (!rows.length) return 'Ты ни у кого не снимаешь жильё';
  for (const e of rows) { db.prepare("UPDATE estate SET mode = 'live', tenant = NULL, rent = 0 WHERE id = ?").run(e.id); dm(e.user_id, `🧳 ${nameOf(uid)} съехал(а) из ${ESTATE[e.type].emoji} ${ESTATE[e.type].name}. Объект снова твой.`); }
  return '🧳 Съехал(а). Ключи отдал(а) хозяевам.';
}
function estateView(uid) {
  const es = myEstate(uid), renting = db.prepare("SELECT * FROM estate WHERE tenant = ? AND mode = 'player'").all(uid);
  const e = new EmbedBuilder().setColor(0x52a36b).setTitle('🏠 Недвижимость')
    .setDescription((es.length ? es.map((x) => `${ESTATE[x.type].emoji} **${ESTATE[x.type].name}** · ${MODE_RU[x.mode]}${x.mode === 'player' ? ` (${nameOf(x.tenant)}, ${x.rent}/день)` : ''}${x.pledged ? ' · 🏦 в залоге' : ''}`).join('\n') : 'Своего жилья нет.')
      + (renting.length ? `\n\n🔑 Снимаю: ${renting.map((x) => `${ESTATE[x.type].emoji} ${ESTATE[x.type].name} у ${nameOf(x.user_id)} за ${x.rent}/день`).join(', ')}` : ''))
    .addFields({ name: '🏘️ Рынок жилья', value: Object.values(ESTATE).map((E) => `${E.emoji} ${E.name} — **${E.price}** ${COIN}${E.auction ? ' (только аукцион)' : ''} · аренда до ${E.rent}/день · кэшбэк +${E.cb * 100}%`).join('\n') })
    .setFooter({ text: 'Живёшь сам — бонус к кэшбэку (лучший объект). Залог — кредит на 50% стоимости.' });
  const rows = [];
  const buyable = Object.entries(ESTATE).filter(([, E]) => !E.auction);
  rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('life:estbuy').setPlaceholder('🛒 Купить').addOptions(buyable.map(([k, E]) => ({ label: `${E.name} — ${E.price}`, value: k, emoji: E.emoji })))));
  if (es.length) {
    const opts = [];
    for (const x of es) {
      const E = ESTATE[x.type];
      opts.push({ label: `${E.name}: жить самому`, value: `live:${x.id}`, emoji: '🛋️' }, { label: `${E.name}: сдавать жильцам Клода`, value: `npc:${x.id}`, emoji: '🧳' }, { label: `${E.name}: сдать игроку…`, value: `player:${x.id}`, emoji: '🔑' });
      if (!x.pledged) opts.push({ label: `${E.name}: заложить банку (${Math.floor(E.price * 0.5)})`, value: `pledge:${x.id}`, emoji: '🏦' });
    }
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('life:estact').setPlaceholder('⚙️ Что сделать с объектом').addOptions(opts.slice(0, 25))));
  }
  if (renting.length) rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('life:moveout').setLabel('Съехать').setEmoji('🧳').setStyle(ButtonStyle.Danger)));
  return { embeds: [e], components: rows, flags: MessageFlags.Ephemeral };
}
async function estateTick() {
  const now = Date.now();
  for (const e of db.prepare("SELECT * FROM estate WHERE mode != 'live' AND last_rent < ?").all(now - 864e5)) {
    const E = ESTATE[e.type];
    db.prepare('UPDATE estate SET last_rent = ? WHERE id = ?').run(now, e.id);
    if (e.mode === 'npc') {
      if (Math.random() < 0.08) {
        const repair = Math.round(E.rent * 1.5);
        const taken = takeAll(e.user_id, repair, 'недвижимость: ремонт');
        toPurse(taken, 'недвижимость', 'ремонт после жильцов', e.user_id);
        const comp = insClaim(e.user_id, 'estate', taken, `жильцы испортили ${E.name}`);
        dm(e.user_id, `🧳💥 Жильцы в ${E.emoji} **${E.name}** устроили вечеринку и всё разнесли. Ремонт: **${taken}** ${COIN}.${comp ? ' Страховка покрыла 🛡️' : ''}`);
      } else mint(e.user_id, Math.round(E.rent * (0.55 + Math.random() * 0.3)), `аренда: ${E.name}`);
    } else if (e.mode === 'player' && e.tenant) {
      const paid = takeAll(e.tenant, e.rent, `аренда жилья у ${nameOf(e.user_id)}`);
      if (paid > 0) mint(e.user_id, paid, `аренда от ${nameOf(e.tenant)}`);
      if (paid < e.rent) {
        db.prepare("UPDATE estate SET mode = 'live', tenant = NULL, rent = 0 WHERE id = ?").run(e.id);
        dm(e.tenant, `🚪 Нечем платить за ${E.emoji} ${E.name} — тебя выселили.`);
        dm(e.user_id, `🚪 ${nameOf(e.tenant)} не смог(ла) заплатить аренду за ${E.name} (внес(ла) ${paid}) — выселен(а).`);
      }
    }
  }
  // залог: долг закрыт — снимаем; просрочка дольше суток — банк забирает объект
  for (const e of db.prepare('SELECT * FROM estate WHERE pledged = 1').all()) {
    const a = accountOf(e.user_id), E = ESTATE[e.type];
    if (!a.loan) { db.prepare('UPDATE estate SET pledged = 0 WHERE id = ?').run(e.id); dm(e.user_id, `🏦 Кредит погашен — залог с ${E.emoji} ${E.name} снят. Объект полностью твой.`); continue; }
    if (a.loan_due && now - a.loan_due > 864e5) {
      const cover = Math.floor(E.price * 0.6);
      const left = Math.max(0, a.loan - cover);
      db.prepare('UPDATE bank SET loan = ?, loan_base = MIN(COALESCE(loan_base, 0), ?), loan_due = CASE WHEN ? = 0 THEN 0 ELSE loan_due END WHERE user_id = ?').run(left, left, left, e.user_id);
      db.prepare('DELETE FROM estate WHERE id = ?').run(e.id);
      bumpScore(e.user_id, -60, `банк изъял залог: ${E.name}`);
      info(`🏦 Изъят залог ${E.name} у ${nameOf(e.user_id)}, долг ${a.loan} → ${left}`);
      dm(e.user_id, `🏦⚖️ Кредит просрочен больше суток — банк **изъял** ${E.emoji} **${E.name}** и продал его в счёт долга (зачтено ${cover} ${COIN}).${left ? ` Осталось вернуть: ${left}` : ' Долг закрыт.'}`);
    }
  }
}

/* ================================ 🧾 налоги ================================ */
const TAX_FREE = 1000;
const wealthOf = (uid) => wallet(uid).coins + (accountOf(uid).deposit || 0);
function taxFor(w) { return Math.floor(Math.max(0, Math.min(w, 5000) - TAX_FREE) * 0.02 + Math.max(0, w - 5000) * 0.04); }
const weekKey = (ts = Date.now()) => Math.floor((ts + 3 * 864e5) / 6048e5); // недели с понедельника
const filed = (uid) => kv.get(`tax:filed:${uid}`) === weekKey();
function taxView(uid) {
  const w = wealthOf(uid), t = taxFor(w), f = filed(uid);
  const e = new EmbedBuilder().setColor(0x9b7bd4).setTitle('🧾 Налоговая служба ЦБ Клода')
    .setDescription(`Налог на богатство списывается **по понедельникам в 12:00**.\nСтавки: до ${TAX_FREE} — 0%, ${TAX_FREE}–5000 — 2%, сверх 5000 — 4%. Считается кошелёк + вклад.\n\nТвоё богатство: **${w}** ${COIN} → налог сейчас ≈ **${f ? Math.floor(t * 0.7) : t}** ${COIN}\n${f ? '✅ Декларация на эту неделю подана: скидка 30%' : w > TAX_FREE ? '📝 Подай декларацию — скидка 30% и +5 к рейтингу. Без неё возможна выездная проверка (+50%).' : 'Ты ниже порога — налог не платишь 🙂'}`);
  return { embeds: [e], flags: MessageFlags.Ephemeral, components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('life:file').setLabel('Подать декларацию').setEmoji('📝').setStyle(ButtonStyle.Primary).setDisabled(f || w <= TAX_FREE))] };
}
function fileTax(uid) {
  if (filed(uid)) return 'Уже подано ✅';
  if (wealthOf(uid) <= TAX_FREE) return 'Ты ниже порога — декларация не нужна';
  kv.set(`tax:filed:${uid}`, weekKey());
  kv.set(`stat:filed:${uid}`, (kv.get(`stat:filed:${uid}`) || 0) + 1);
  bumpScore(uid, 5, 'подал(а) налоговую декларацию');
  return `📝 Декларация принята. В понедельник налог будет на 30% меньше. Честность — лучшая политика 🙂`;
}
async function taxTick(say) {
  const t = local();
  if (t.wd !== 1 || t.h < 12) return;
  const wk = weekKey();
  if (kv.get('tax:done') === wk) return;
  kv.set('tax:done', wk);
  const rows = db.prepare("SELECT w.user_id FROM wallet w JOIN users u ON u.id = w.user_id WHERE u.ignored = 0 AND u.id NOT LIKE 'panel-%'").all();
  let total = 0; const payers = [];
  for (const { user_id: uid } of rows) {
    let tax = taxFor(wealthOf(uid));
    if (!tax) continue;
    let note = '';
    if (kv.get(`tax:filed:${uid}`) === wk) { tax = Math.floor(tax * 0.7); note = ' (декларация: −30%)'; } else if (Math.random() < 0.2) { tax = Math.floor(tax * 1.5); note = ' (выездная проверка: +50%)'; }
    const paid = takeAll(uid, tax, 'налог на богатство');
    if (!paid) continue;
    toPurse(paid, 'налоги', 'налог на богатство', uid);
    total += paid; payers.push([uid, paid]);
    dm(uid, `🧾 Списан налог на богатство: **${paid}** ${COIN}${note}. Спасибо, что платишь налоги — на них Клод покупает себе печеньки 🍪`);
  }
  info(`🧾 Налоги: собрано ${total} с ${payers.length}`);
  if (total) await say(`🧾 **Налоговый понедельник!** ЦБ Клода собрал **${total}** ${COIN} налога на богатство с ${payers.length} чел. Больше всех заплатили: ${payers.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([u, n]) => `**${nameOf(u)}** (${n})`).join(', ')}. Подавайте декларации — /tax 📝`);
}

/* ================================ 🔁 автоплатёж ================================ */
const autopayOn = (uid) => !!kv.get(`autopay:${uid}`);
function toggleAutopay(uid) {
  const list = new Set(kv.get('autopay:list') || []);
  if (autopayOn(uid)) { kv.set(`autopay:${uid}`, null); list.delete(uid); } else { kv.set(`autopay:${uid}`, 1); list.add(uid); }
  kv.set('autopay:list', [...list]);
  return autopayOn(uid) ? '🔁 Автоплатёж **включён**: за 3 часа до срока кредит гасится с кошелька, потом со вклада. Кредитка — за 6 ч до конца льготного периода.' : '🔁 Автоплатёж выключен.';
}
async function autopayTick() {
  const now = Date.now();
  for (const uid of kv.get('autopay:list') || []) {
    const a = accountOf(uid);
    if (a.loan && a.loan_due && a.loan_due - now < 3 * 3.6e6) {
      const before = a.loan;
      if (wallet(uid).coins > 0) repay(uid);
      if (accountOf(uid).loan && a.deposit > 0) payFromDeposit(uid, { quiet: true });
      const after = accountOf(uid).loan;
      if (after < before) dm(uid, `🔁 **Автоплатёж:** по кредиту списано **${before - after}** ${COIN}. ${after ? `Осталось: ${after} — пополни кошелёк!` : 'Кредит закрыт ✅'}`);
    }
    const cc = activeCards(uid).find((c) => c.type === 'credit');
    if (cc?.debt && cc.grace_until && cc.grace_until - now < 6 * 3.6e6 && wallet(uid).coins > 0) {
      const msg = repayCard(uid);
      dm(uid, `🔁 **Автоплатёж по кредитке:** ${msg.replace(/^✅ /, '')}`);
    }
  }
}

/* ================================ 📊 выписка ================================ */
const CAT_RE = [
  ['Работа', /^зарплата/i, '#f5a524'], ['Бизнес', /^бизнес|намайн/i, '#e8833a'], ['Аренда', /^аренда/i, '#52a36b'], ['Недвижимость', /^недвиж/i, '#3f8f5c'],
  ['Магазин', /^магазин|печенька|цвет ника|прожарка|кейс|лавк|рынок/i, '#7b61ff'], ['Казино', /казино|слоты|лотер|покер|пари|ставк|блэк|рулет|краш/i, '#e5484d'],
  ['Страховка', /страхов/i, '#2f6fb0'], ['Банк', /^банк|кредитк|кредит/i, '#4c8bf5'], ['Переводы', /перевод|запрос денег/i, '#22b8cf'], ['Налоги', /налог/i, '#9b7bd4'], ['Биржа', /биржа|крипт|фьюч|акци/i, '#5ed38a'],
  ['Кэшбэк', /кэшбэк/i, '#ffd34d'], ['Чат', /^сообщения|^daily/i, '#8aa2b8'], ['Суд', /суд|штраф/i, '#b85450'],
];
const catOf = (reason) => CAT_RE.find(([, re]) => re.test(reason || '')) || ['Прочее', null, '#6f655b'];
export function statementPng(uid, days = 30) {
  const since = Date.now() - days * 864e5;
  const rows = db.prepare('SELECT delta, reason, ts FROM coin_log WHERE user_id = ? AND ts >= ?').all(uid, since);
  const out = {}, inn = {}, daily = new Array(days).fill(0);
  let sIn = 0, sOut = 0;
  for (const r of rows) {
    const [c, , col] = catOf(r.reason);
    if (r.delta < 0) { (out[c] ||= { n: 0, col }).n += -r.delta; sOut += -r.delta; } else { (inn[c] ||= { n: 0, col }).n += r.delta; sIn += r.delta; }
    const d = Math.min(days - 1, Math.floor((r.ts - since) / 864e5)); daily[d] += r.delta;
  }
  const W = 640, H = 420, R = new Raster(W, H, '#14100c');
  R.text('ВЫПИСКА ПО СЧЁТУ', 12, 10, { k: 2, color: '#ffd34d' });
  R.text(`${(getUser(uid)?.display_name || '').toUpperCase().slice(0, 24)} · ${days} ДН`, W - 12, 14, { k: 1, color: '#a89b8c', align: 'right' });
  R.text(`ПРИХОД +${sIn}`, 12, 34, { k: 2, color: '#5ed38a' });
  R.text(`РАСХОД -${sOut}`, W / 2 + 6, 34, { k: 2, color: '#e5484d' });
  const bars = (data, x, y, w, title) => {
    R.text(title, x, y, { k: 1, color: '#a89b8c' });
    const list = Object.entries(data).sort((a, b) => b[1].n - a[1].n).slice(0, 7), max = Math.max(1, ...list.map(([, v]) => v.n));
    list.forEach(([k, v], i) => {
      const yy = y + 14 + i * 22;
      R.text(k.toUpperCase(), x, yy + 4, { k: 1, color: '#f3ebe1' });
      const bw = Math.max(2, Math.round(((w - 150) * v.n) / max));
      R.rect(x + 96, yy, bw, 14, v.col);
      R.text(String(v.n), x + 100 + bw, yy + 4, { k: 1, color: '#f3ebe1' });
    });
    if (!list.length) R.text('ПУСТО', x, y + 18, { k: 1, color: '#6f655b' });
  };
  bars(inn, 12, 60, W / 2 - 18, 'ОТКУДА ДЕНЬГИ');
  bars(out, W / 2 + 6, 60, W / 2 - 18, 'КУДА УШЛИ');
  // дневной баланс
  const gx = 12, gy = 240, gw = W - 24, gh = 160, mid = gy + gh / 2;
  R.rect(gx, gy, gw, gh, '#1f1914'); R.rect(gx, mid, gw, 1, '#3a3027');
  R.text('ПО ДНЯМ (+/-)', gx + 6, gy + 6, { k: 1, color: '#a89b8c' });
  const mx = Math.max(1, ...daily.map(Math.abs)), bw = Math.floor(gw / days);
  daily.forEach((v, i) => { const h = Math.round(((gh / 2 - 14) * Math.abs(v)) / mx); R.rect(gx + i * bw + 1, v >= 0 ? mid - h : mid + 1, Math.max(1, bw - 2), h, v >= 0 ? '#5ed38a' : '#e5484d'); });
  return R.png();
}

/* ================================ 💸 запрос денег ================================ */
function requestMsg(r, id) {
  const state = r.state === 'paid' ? '✅ Оплачено' : r.state === 'no' ? '❌ Отклонено' : r.state === 'exp' ? '⌛ Истёк' : null;
  return {
    content: `💸 <@${r.to}>, **${nameOf(r.from)}** просит **${r.n}** ${COIN}${r.note ? ` — «${r.note}»` : ''}${state ? `\n${state}` : `\n_Комиссия 1% — с плательщика. Запрос действует сутки._`}`,
    allowedMentions: { users: state ? [] : [r.to] },
    components: state ? [] : [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`life:rq:pay:${id}`).setLabel(`Оплатить ${r.n}`).setEmoji('💸').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`life:rq:no:${id}`).setLabel('Отклонить').setStyle(ButtonStyle.Secondary))],
  };
}
function payRequest(uid, id) {
  const r = kv.get(`rq:${id}`);
  if (!r || r.state) return { err: 'Запрос уже закрыт' };
  if (r.to !== uid) return { err: 'Это не твой счёт 🙂' };
  if (Date.now() - r.ts > 864e5) { r.state = 'exp'; kv.set(`rq:${id}`, r); return { r }; }
  const blk = debtBlock(uid); if (blk) return { err: blk };
  const fee = Math.max(1, Math.ceil(r.n * 0.01));
  if (wallet(uid).coins < r.n + fee) return { err: `Нужно ${r.n + fee} ${COIN} (с комиссией), у тебя ${wallet(uid).coins}` };
  const lim = giveAllowed(uid, r.n);
  if (!lim.ok) return { err: `Дневной лимит переводов: осталось ${lim.left} ${COIN}` };
  addCoins(uid, -(r.n + fee), `перевод: запрос денег от ${nameOf(r.from)}`);
  addCoins(r.from, r.n, `перевод: оплата запроса от ${nameOf(uid)}`);
  toPurse(fee, 'переводы', 'комиссия за запрос денег', uid);
  r.state = 'paid'; kv.set(`rq:${id}`, r);
  dm(r.from, `💸 **${nameOf(uid)}** оплатил(а) твой запрос: **+${r.n}** ${COIN}${r.note ? ` («${r.note}»)` : ''}`);
  return { r };
}

/* ================================ команды и кнопки ================================ */
export const lifeCommands = [
  new SlashCommandBuilder().setName('job').setDescription('💼 Работа: профессии, смены, ранги и зарплата'),
  new SlashCommandBuilder().setName('biz').setDescription('🏪 Свой бизнес: пассивный доход, улучшения, события'),
  new SlashCommandBuilder().setName('estate').setDescription('🏠 Недвижимость: купить, жить, сдавать, заложить'),
  new SlashCommandBuilder().setName('insure').setDescription('🛡️ Страховки: от пиратов, суда, ликвидаций, пожаров'),
  new SlashCommandBuilder().setName('tax').setDescription('🧾 Налог на богатство и декларация'),
  new SlashCommandBuilder().setName('request').setDescription('💸 Попросить денег — человеку придёт кнопка «Оплатить»')
    .addUserOption((o) => o.setName('кто').setDescription('У кого просишь').setRequired(true))
    .addIntegerOption((o) => o.setName('сумма').setDescription('Сколько монет').setRequired(true).setMinValue(1).setMaxValue(2000))
    .addStringOption((o) => o.setName('за_что').setDescription('Комментарий').setRequired(false).setMaxLength(60)),
].map((c) => c.toJSON());

export async function onLifeCommand(it) {
  const uid = it.user.id;
  switch (it.commandName) {
    case 'job': await it.reply(jobView(uid)); return true;
    case 'biz': await it.reply(bizView(uid)); return true;
    case 'estate': await it.reply(estateView(uid)); return true;
    case 'insure': await it.reply(insView(uid)); return true;
    case 'tax': await it.reply(taxView(uid)); return true;
    case 'request': {
      const to = it.options.getUser('кто'), n = it.options.getInteger('сумма');
      if (to.bot || to.id === uid) { await eph(it, 'Просить можно только у другого человека 🙂'); return true; }
      const note = (it.options.getString('за_что') || '').replace(/https?:\/\/\S+/g, '').replace(/@/g, '').trim();
      const id = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
      const r = { from: uid, to: to.id, n, note, ts: Date.now() };
      kv.set(`rq:${id}`, r);
      await it.reply(requestMsg(r, id));
      return true;
    }
    default: return false;
  }
}

viewRows.push((uid) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId('life:autopay').setLabel(`Автоплатёж: ${autopayOn(uid) ? 'вкл' : 'выкл'}`).setEmoji('🔁').setStyle(autopayOn(uid) ? ButtonStyle.Success : ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId('life:stmt').setLabel('Выписка').setEmoji('🧾').setStyle(ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId('life:insv').setLabel('Страховки').setEmoji('🛡️').setStyle(ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId('life:taxv').setLabel('Налоги').setEmoji('🧾').setStyle(ButtonStyle.Secondary),
));
viewExtras.push((uid) => {
  const bs = myBiz(uid), es = myEstate(uid), j = jobRow(uid);
  if (!bs.length && !es.length && !j?.job) return null;
  return { name: '💼 Имущество и работа', value: [j?.job && `${JOBS[j.job].emoji} ${JOBS[j.job].name}, ${RANKS[rankOf(j.shifts)][1]}`, bs.length && `🏪 ${bs.map((b) => BIZ[b.type].emoji).join('')}`, es.length && `🏠 ${es.map((e) => ESTATE[e.type].emoji).join('')}`].filter(Boolean).join(' · '), inline: false };
});

export async function onLifeComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('life:')) return false;
  const uid = it.user.id;
  const [, act, a2, a3] = id.split(':');
  const v = it.values?.[0];
  if (act === 'jobset') { const m = setJob(uid, v); await it.update(jobView(uid)); await eph(it, m); }
  else if (act === 'shift') await it.reply(startShift(uid));
  else if (act === 'ans') await it.update({ content: answer(uid, Number(a2)), components: [] });
  else if (act === 'biz') await it.update(bizView(uid));
  else if (act === 'collect') { const m = collectBiz(uid); await it.update(bizView(uid)); await eph(it, m); }
  else if (act === 'bizbuy') { const m = buyBiz(uid, v); await it.update(bizView(uid)); await eph(it, m); }
  else if (act === 'bizup') { const m = upgradeBiz(uid, Number(v)); await it.update(bizView(uid)); await eph(it, m); }
  else if (act === 'bizsell') { const m = sellBiz(uid, Number(v)); await it.update(bizView(uid)); await eph(it, m); }
  else if (act === 'estbuy') { const m = buyEstate(uid, v); await it.update(estateView(uid)); await eph(it, m); }
  else if (act === 'estact') {
    const [mode, eid] = v.split(':');
    if (mode === 'player') {
      await it.showModal(new ModalBuilder().setCustomId(`life:rentm:${eid}`).setTitle('🔑 Сдать игроку').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('who').setLabel('ID или @упоминание жильца').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(40)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('rent').setLabel('Аренда в день').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(5))));
      return true;
    }
    const m = mode === 'pledge' ? pledge(uid, Number(eid)) : setMode(uid, Number(eid), mode);
    await it.update(estateView(uid)); await eph(it, m);
  } else if (act === 'rentm') {
    const who = String(it.fields.getTextInputValue('who')).replace(/\D/g, ''), rent = parseInt(String(it.fields.getTextInputValue('rent')).replace(/\D/g, ''), 10) || 0;
    await eph(it, getUser(who) ? setMode(uid, Number(a2), 'player', who, rent) : 'Не знаю такого человека — вставь его ID (ПКМ по нику → Копировать ID) или @упоминание');
  } else if (act === 'moveout') { const m = moveOut(uid); await it.update(estateView(uid)); await eph(it, m); }
  else if (act === 'ins') { const m = buyPolicy(uid, v); await it.update(insView(uid)); await eph(it, m); }
  else if (act === 'insv') await it.reply(insView(uid));
  else if (act === 'taxv') await it.reply(taxView(uid));
  else if (act === 'file') { const m = fileTax(uid); await it.update(taxView(uid)); await eph(it, m); }
  else if (act === 'autopay') await eph(it, toggleAutopay(uid));
  else if (act === 'stmt') await it.reply({ content: '🧾 Выписка за 30 дней', files: [new AttachmentBuilder(statementPng(uid), { name: 'statement.png' })], flags: MessageFlags.Ephemeral });
  else if (act === 'rq') {
    if (a2 === 'no') {
      const r = kv.get(`rq:${a3}`);
      if (!r || r.state) await eph(it, 'Запрос уже закрыт');
      else if (r.to !== uid && r.from !== uid) await eph(it, 'Это не твой запрос 🙂');
      else { r.state = 'no'; kv.set(`rq:${a3}`, r); await it.update(requestMsg(r, a3)); }
    } else {
      const res = payRequest(uid, a3);
      if (res.err) await eph(it, res.err); else await it.update(requestMsg(res.r, a3));
    }
  } else return false;
  return true;
}

/* ================================ тик ================================ */
tickHooks.push(async (bot, say) => {
  BOT = bot;
  await autopayTick();
  await estateTick();
  await taxTick(say);
  // события в бизнесах: у каждого в среднем раз в ~2 дня
  for (const b0 of db.prepare('SELECT * FROM biz').all()) {
    if (Math.random() > 1 / 2880) continue;
    const b = bizAccrue(b0);
    const tot = BIZ_EVENTS.reduce((s, e) => s + e.w, 0);
    let x = Math.random() * tot, ev = BIZ_EVENTS[0];
    for (const e of BIZ_EVENTS) { if ((x -= e.w) < 0) { ev = e; break; } }
    const msg = ev.run(b);
    if (msg) await dm(b.user_id, msg);
  }
});

export function lifePrompt(uid) {
  if (!uid) return '';
  const j = jobRow(uid), bs = myBiz(uid), es = myEstate(uid);
  const parts = [];
  if (j?.job) parts.push(`работает: ${JOBS[j.job].name} (${RANKS[rankOf(j.shifts)][1]}, ${j.shifts} смен)`);
  if (bs.length) parts.push(`бизнесы: ${bs.map((b) => `${BIZ[b.type].name} ур.${b.lvl}`).join(', ')}`);
  if (es.length) parts.push(`недвижимость: ${es.map((e) => ESTATE[e.type].name + (e.pledged ? ' (в залоге)' : '')).join(', ')}`);
  const pol = Object.keys(POLICIES).filter((k) => insured(uid, k));
  if (pol.length) parts.push(`страховки: ${pol.map((k) => POLICIES[k].name).join(', ')}`);
  return parts.length ? ` Жизнь собеседника: ${parts.join('; ')}. Есть /job, /biz, /estate, /insure, /tax, /request, /stock, /auction.` : ' В экономике есть работа (/job), бизнесы (/biz), недвижимость (/estate), страховки (/insure), налоги (/tax), запрос денег (/request), акции игроков (/stock), аукцион (/auction).';
}
export const __t = { task, taxFor, bizAccrue, estateTick, autopayTick, taxTick, statementPng, payRequest, answer, startShift, buyBiz, collectBiz, BIZ_EVENTS, pledge, setMode, buyEstate, buyPolicy };
