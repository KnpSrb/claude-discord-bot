/**
 * 🏦 Банк Клода и 🤝 пари.
 *  /bank — вклад под процент в день (с потолком) и кредит с комиссией. Кредиты Клод выдаёт из своего кошелька
 *          (purse.js): выдал — у него минус, вернули — всё (тело и проценты) идёт обратно ему.
 *          Просрочил — 🧊 счета заморожены: казино, кейсы, рынок, переводы, пари и подарки вещей закрыты,
 *          всё, что приходит на кошелёк, уходит в долг, вклад арестован (без процентов), через сутки списывается.
 *          Коллекторская служба шлёт в ЛС зловещие гифки (collector.js), пока долг не вернут.
 *  Банков несколько, у каждого свои приколы (BANKS ниже) — все принадлежат Клоду, кредиты из его кошелька:
 *    🏦 Банк Клода — классика;  🎰 «Фортуна» — ставка по вкладу каждый день новая (−2…+5%), комиссия кредита — барабан;
 *    🏴‍☠️ «Чёрная метка» — 3% в день, но бывают набеги пиратов, кредит без комиссии на 1 день и со злым штрафом;
 *    🦥 «Ленивец» — 0.5%, деньги со вклада несут час, длинные дешёвые кредиты и ленивые коллекторы;
 *    🐱 Котобанк — комиссия кредита зависит от того, как Клод к тебе относится, мур-бонус на вклад;
 *    🏔️ «Пикселен» — банковская тайна (вклад не списать), плата за обслуживание; 🚀 Необанк — карты бесплатно, кэшбэк ×2,
 *    кредиты с плохой историей под 15%; 🛏️ «Под матрасом» — 0%, неприкасаемо, бабушка подкладывает на пирожки.
 *  🏛️ ЦБ Клода раз в 3 дня меняет ключевую ставку (0.5–2% в день) — от неё зависят ставки «обычных» банков.
 *  📊 Кредитный рейтинг 300–850: лимит и комиссия кредитов; растёт за честные возвраты, падает за просрочки и суды.
 *  📅 Срочные вклады на 3/7/14 дней — ставка выше и фиксирована, досрочно — без процентов.
 *  💳 Карты — cards.js, 💱 крипта — exchange.js (взыскание продаёт крипту должника).
 *  Сменить банк — раз в сутки, вклад переезжает с комиссией 5%; с долгом или под арестом нельзя.
 *  ⚖️ Суд (court.js) может взыскать монеты (courtSeize: кошелёк → вклад → принудительный кредит) и
 *  заморозить счета на несколько часов (courtFreeze) — те же блокировки, что при просрочке, но без списаний.
 *  /bet @друг сумма тема — пари: Клод держит обе ставки, победителя подтверждают оба участника.
 */
import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags,
  ModalBuilder, TextInputBuilder, TextInputStyle, StringSelectMenuBuilder,
} from 'discord.js';
import { db, kv, getUser } from './db.js';
import { getSettings } from './settings.js';
import { wallet, addCoins, spend, COIN, debtGuards, debtBlock } from './economy.js';
import { getLevel } from './levels.js';
import { info, warn } from './logger.js';
import { toPurse, fromPurse, purse, purseCfg } from './purse.js';
import { local, tz } from './time.js';
import { freezeLetter, dunLetter, seizeLetter, thawLetter, courtFreezeLetter, courtThawLetter } from './collector.js';
import { liquidate } from './exchange.js';

db.exec(`
CREATE TABLE IF NOT EXISTS bank (user_id TEXT PRIMARY KEY, deposit INTEGER DEFAULT 0, dep_ts INTEGER DEFAULT 0, interest_frac REAL DEFAULT 0,
  loan INTEGER DEFAULT 0, loan_due INTEGER DEFAULT 0, loan_ts INTEGER DEFAULT 0, overdue_noted INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS bets (id INTEGER PRIMARY KEY AUTOINCREMENT, a TEXT, b TEXT, amount INTEGER, topic TEXT, status TEXT,
  vote_a TEXT, vote_b TEXT, winner TEXT, channel_id TEXT, msg_id TEXT, ts INTEGER, done_ts INTEGER);
`);
try { db.exec('ALTER TABLE bank ADD COLUMN loan_base INTEGER'); } catch { /* уже есть */ }
// заморозка счетов: когда началась, сколько писем коллектора отправлено и когда последнее
for (const col of ['frozen_ts', 'dun_n', 'dun_ts']) try { db.exec(`ALTER TABLE bank ADD COLUMN ${col} INTEGER DEFAULT 0`); } catch { /* уже есть */ }
// несколько банков: в каком банке счёт, когда меняли; «Ленивец» несёт снятые деньги; судебный арест счетов
try { db.exec("ALTER TABLE bank ADD COLUMN bank_id TEXT DEFAULT 'claude'"); } catch { /* уже есть */ }
for (const col of ['sw_ts', 'wd_pending', 'wd_at', 'court_until', 'court_case']) try { db.exec(`ALTER TABLE bank ADD COLUMN ${col} INTEGER DEFAULT 0`); } catch { /* уже есть */ }
// кредитный рейтинг 300–850 (бюро кредитных историй Клода)
try { db.exec('ALTER TABLE bank ADD COLUMN score INTEGER DEFAULT 600'); } catch { /* уже есть */ }
// срочные вклады: ставка фиксируется при открытии, досрочно — без процентов
db.exec('CREATE TABLE IF NOT EXISTS bank_term (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, bank_id TEXT, amount INTEGER, rate REAL, days INTEGER, start INTEGER, end INTEGER, closed INTEGER DEFAULT 0)');

export const bankCfg = () => ({
  enabled: true, rate: 0.01, depositCap: 5000, loanFee: 0.1, loanDays: 3, overduePenalty: 0.1, loanBase: 100, loanPerLevel: 25, loanMax: 1000,
  seizeHours: 24, dunEveryHours: 4, dunFrom: 9, dunTo: 23, // арест вклада → списание; письма коллектора (не ночью)
  betFee: 0.05, betMax: 2000,
  ...(getSettings().bank || {}),
});
const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const eph = (it, content) => it.reply({ content, flags: MessageFlags.Ephemeral });
const pct = (x) => `${Math.round(x * 10000) / 100}%`;

/* ============================ банки ============================ */
/** Ставка «Фортуны» на сегодня: от −2% до +5% с шагом 0.5%, одна на всех, новая каждый день */
function fortuneRate() {
  const k = `bank:fortune:${local().key}`;
  let r = kv.get(k);
  if (typeof r !== 'number') { r = (Math.floor(Math.random() * 15) - 4) / 200; kv.set(k, r); }
  return r;
}
/** Котобанк: комиссия по тому, как Клод к тебе относится */
function catFee(uid) {
  const f = getUser(uid)?.affinity ?? 0;
  return f >= 0.6 ? 0 : f >= 0.35 ? 0.05 : f >= 0.15 ? 0.12 : 0.25;
}
export const BANKS = {
  claude: {
    name: 'Банк Клода', emoji: '🏦', color: 0x5ed38a,
    about: 'Классика: ровный процент, честные условия, никаких сюрпризов.',
    terms: {},
  },
  fortune: {
    name: 'Казино-банк «Фортуна»', emoji: '🎰', color: 0xffd34d,
    about: 'Ставка по вкладу каждый день новая — от −2% до +5%. Комиссию по кредиту крутит барабан (0–30%). Кредит в 1.5 раза больше.',
    terms: { rate: fortuneRate, loanFee: () => Math.floor(Math.random() * 7) * 0.05, limitMul: 1.5 },
  },
  pirate: {
    name: 'Пиратский банк «Чёрная метка»', emoji: '🏴‍☠️', color: 0x3a3a3a,
    about: '3% в день, но иногда на банк нападают пираты и уносят 15% вкладов. Кредит без комиссии, но на 1 день: просрочка +50% и вклад отбирают сразу.',
    terms: { rate: 0.03, loanFee: 0, loanDays: 1, overduePenalty: 0.5, seizeHours: 0, raidChance: 0.08, raidCut: 0.15 },
  },
  sloth: {
    name: 'Банк «Ленивец»', emoji: '🦥', color: 0x9b7b56,
    about: '0.5% в день. Снятые деньги ленивец несёт целый час. Кредит на 7 дней под 5%, коллекторы ленивые: пишут раз в 12 ч, вклад списывают через 3 дня.',
    terms: { rate: 0.005, loanFee: 0.05, loanDays: 7, dunEveryHours: 12, seizeHours: 72, wdDelayMs: 3.6e6, limitMul: 0.75 },
  },
  cat: {
    name: 'Котобанк', emoji: '🐱', color: 0xff9ad5, keyLinked: true,
    about: '1.2% в день, а на вклад от 500 кот мурчит ещё +0.3%. Комиссия кредита — как Клод к тебе относится: друзьям 0–5%, незнакомцам до 25%.',
    terms: { rate: 0.012, purrFrom: 500, purr: 0.003, loanFee: catFee },
  },
  swiss: {
    name: 'Швейцарский банк «Пикселен»', emoji: '🏔️', color: 0xd8dde6, keyLinked: true, immune: true,
    about: 'Банковская тайна: вклад не могут списать ни суд, ни коллекторы, ни пираты. 0.8% в день, обслуживание 5 монет в сутки, вход от 1000.',
    terms: { rate: 0.008, loanFee: 0.08, upkeep: 5, minBalance: 1000 },
  },
  neo: {
    name: 'Необанк «Клод.Онлайн»', emoji: '🚀', color: 0x7b61ff, keyLinked: true, cardsFree: true, cashbackMul: 2,
    about: 'Без отделений, всё в приложении. Карты бесплатно и кэшбэк ×2, 1.1% по вкладу. Кредиты даже с плохой историей, но под 15%.',
    terms: { rate: 0.011, loanFee: 0.15, minScore: 300 },
  },
  mattress: {
    name: 'Банк «Под матрасом»', emoji: '🛏️', color: 0xb58b5a, immune: true, noLoans: true, debitOnly: true,
    about: 'Бабушкин матрас: 0% процентов, зато никто не отнимет. Иногда бабушка подкладывает на пирожки. Кредитов и модных карт нет.',
    terms: { rate: 0, grandma: 0.15 },
  },
};
BANKS.claude.keyLinked = true;
BANKS.sloth.keyLinked = true;
const SWITCH_FEE = 0.05, SWITCH_CD = 864e5;
export const bankIdOf = (a) => (BANKS[a?.bank_id] ? a.bank_id : 'claude');
export const bankOfUser = (uid) => BANKS[bankIdOf(db.prepare('SELECT bank_id FROM bank WHERE user_id = ?').get(uid))];

/* ---------- 🏛️ ЦБ Клода: ключевая ставка ---------- */
const KEY_BASE = 0.01;
/** Ключевая ставка (в день): от 0.5% до 2%, по умолчанию 1% */
export const keyRate = () => kv.get('bank:key')?.r ?? KEY_BASE;
const keyMul = () => keyRate() / KEY_BASE;
const KEY_WHY = {
  up: ['в казино слишком много выигрышей — инфляция пиксель-монет', 'Клодкоин перегрет, надо остудить рынок', 'все набрали кредитов — пора притормозить', 'цены на рыбу улетели'],
  down: ['экономика сервера заскучала — нужно оживить кредиты', 'монеты лежат мёртвым грузом — пусть работают', 'у Клода хорошее настроение', 'рынок рыбы рухнул, надо поддержать'],
  hold: ['ситуация стабильная, наблюдаем', 'совет директоров спорил три часа и ничего не решил', 'Клод отвлёкся на мемы'],
};
/** Заседание совета директоров ЦБ раз в 3 дня: ставка ±0.25% или без изменений. Возвращает текст объявления или null */
function keyDecision(now = Date.now()) {
  const k = kv.get('bank:key') || { r: KEY_BASE, next: 0 };
  if (now < (k.next || 0)) return null;
  const first = !k.next;
  k.next = now + 3 * 864e5;
  if (first) { kv.set('bank:key', k); return null; }
  const roll = Math.random(), old = k.r;
  const bias = keyBias.f?.() || { up: 0.35, down: 0.35 };
  const dir = roll < bias.up ? 'up' : roll < bias.up + bias.down ? 'down' : 'hold';
  if (dir === 'up') k.r = Math.min(0.02, k.r + 0.0025);
  if (dir === 'down') k.r = Math.max(0.005, k.r - 0.0025);
  const real = k.r > old ? 'up' : k.r < old ? 'down' : 'hold';
  kv.set('bank:key', k);
  const why = KEY_WHY[real][Math.floor(Math.random() * KEY_WHY[real].length)];
  info(`🏛️ ЦБ Клода: ключевая ставка ${pct(old)} → ${pct(k.r)}`);
  return `🏛️ **ЦБ Клода ${real === 'up' ? 'повысил' : real === 'down' ? 'снизил' : 'сохранил'} ключевую ставку${real === 'hold' ? ` — ${pct(k.r)}` : ` с ${pct(old)} до ${pct(k.r)}`} в день.** Причина: ${why}.\n`
    + `${real === 'up' ? 'Вклады станут доходнее, кредиты — дороже' : real === 'down' ? 'Кредиты дешевеют, вклады — тоже' : 'Ставки банков не меняются'}. Следующее заседание <t:${Math.floor(k.next / 1000)}:R>.`;
}

/** Влияние главы ЦБ: keyBias.f() → { up, down, who } — вероятности на заседании */
export const keyBias = { f: null };
/** Внеочередное решение: dir = 1 / −1, ставка ±0.25% в пределах 0.5–2%. Возвращает { old, r } */
export function keyNudge(dir) {
  const k = kv.get('bank:key') || { r: KEY_BASE, next: Date.now() + 3 * 864e5 };
  const old = k.r;
  k.r = Math.max(0.005, Math.min(0.02, k.r + 0.0025 * dir));
  kv.set('bank:key', k);
  info(`🏛️ Внеочередное решение главы ЦБ: ${pct(old)} → ${pct(k.r)}`);
  return { old, r: k.r };
}
export const pctStr = (x) => pct(x);

/* ---------- 📊 кредитный рейтинг ---------- */
export const scoreOf = (uid) => db.prepare('SELECT score FROM bank WHERE user_id = ?').get(uid)?.score ?? 600;
export function scoreLabel(s) { return s >= 750 ? 'отличный' : s >= 650 ? 'хороший' : s >= 550 ? 'средний' : s >= 450 ? 'плохой' : 'ужасный'; }
/** Изменить рейтинг и записать в кредитную историю */
export function bumpScore(uid, d, why) {
  db.prepare('INSERT OR IGNORE INTO bank (user_id) VALUES (?)').run(uid);
  const s0 = scoreOf(uid), s1 = Math.max(300, Math.min(850, s0 + d));
  db.prepare('UPDATE bank SET score = ? WHERE user_id = ?').run(s1, uid);
  if (s1 > (kv.get(`stat:maxscore:${uid}`) || 0)) kv.set(`stat:maxscore:${uid}`, s1);
  const h = kv.get(`bank:hist:${uid}`) || [];
  h.unshift({ ts: Date.now(), d: s1 - s0, why });
  kv.set(`bank:hist:${uid}`, h.slice(0, 12));
  return s1;
}
/** Множитель лимита и надбавка к комиссии по рейтингу */
const scoreMul = (s) => 0.5 + (s - 300) / 550;
const scoreFee = (s) => (s >= 750 ? -0.03 : s >= 650 ? -0.01 : s >= 550 ? 0 : s >= 450 ? 0.05 : 0.1);

/** Условия банка счёта a: общие настройки + особенности банка + ключевая ставка */
function termsOf(a) {
  const id = bankIdOf(a), B = BANKS[id];
  const t = { ...bankCfg(), ...B.terms, id, bank: B };
  if (B.keyLinked) {
    const m = keyMul();
    if (typeof t.rate === 'number') t.rate *= m;
    if (typeof t.loanFee === 'number') t.loanFee *= m;
    if (t.purr) t.purr *= m;
  }
  return t;
}
export const termsFor = (uid) => termsOf(db.prepare('SELECT * FROM bank WHERE user_id = ?').get(uid));
const rateOf = (t, deposit = 0) => (typeof t.rate === 'function' ? t.rate() : t.rate) + (t.purrFrom && deposit >= t.purrFrom ? t.purr : 0);
const feeOf = (t, uid) => {
  const base = typeof t.loanFee === 'function' ? t.loanFee(uid) : t.loanFee;
  return t.id === 'pirate' ? base : Math.max(0, Math.round((base + scoreFee(scoreOf(uid))) * 1000) / 1000);
};
const feeText = (t, uid) => (t.id === 'fortune' ? `барабан 0–30%${scoreFee(scoreOf(uid)) ? ` ${scoreFee(scoreOf(uid)) > 0 ? '+' : ''}${pct(scoreFee(scoreOf(uid)))} за рейтинг` : ''}` : pct(feeOf(t, uid)));

/* ============================ счёт ============================ */
function acc(uid) {
  db.prepare('INSERT OR IGNORE INTO bank (user_id) VALUES (?)').run(uid);
  return db.prepare('SELECT * FROM bank WHERE user_id = ?').get(uid);
}
/** Начислить проценты за прошедшее время (сложный процент, по часам; дробные остатки копятся). У «Фортуны» бывает и минус */
function accrue(uid) {
  const a = acc(uid);
  if (!a.deposit) return a;
  if (!a.dep_ts) { db.prepare('UPDATE bank SET dep_ts = ? WHERE user_id = ?').run(Date.now(), uid); return acc(uid); }
  const t = termsOf(a);
  const hours = Math.floor((Date.now() - a.dep_ts) / 3.6e6);
  if (hours < 1) return a;
  if (overdue(a) || courtFrozen(a)) { // арестованный вклад: проценты не идут, время ареста не засчитывается
    db.prepare('UPDATE bank SET dep_ts = dep_ts + ? WHERE user_id = ?').run(hours * 3.6e6, uid);
    return acc(uid);
  }
  const base = Math.min(a.deposit, t.depositCap);
  const gain = base * (Math.pow(1 + rateOf(t, a.deposit), hours / 24) - 1) + a.interest_frac;
  const whole = gain >= 0 ? Math.floor(gain) : -Math.min(a.deposit, Math.floor(-gain));
  db.prepare('UPDATE bank SET deposit = deposit + ?, interest_frac = ?, dep_ts = dep_ts + ? WHERE user_id = ?').run(whole, gain >= 0 ? gain - whole : 0, hours * 3.6e6, uid);
  if (whole < 0) toPurse(-whole, 'банк', '«Фортуна»: минус по вкладу', uid);
  return acc(uid);
}
/** Сколько Клод может дать в долг: по уровню (и банку), но не больше, чем есть у него в кошельке сверх запаса */
export const loanLevelLimit = (uid) => {
  const c = termsOf(db.prepare('SELECT bank_id FROM bank WHERE user_id = ?').get(uid));
  if (c.bank.noLoans) return 0;
  const s = scoreOf(uid);
  if (s < (c.minScore ?? 400)) return 0; // бюро кредитных историй: отказ
  return Math.floor(Math.min(c.loanMax, c.loanBase + getLevel(uid).level * c.loanPerLevel) * (c.limitMul || 1) * scoreMul(s));
};
export const loanLimit = (uid) => Math.max(0, Math.min(loanLevelLimit(uid), purse() - purseCfg().reserve));
function overdue(a) { return a.loan > 0 && a.loan_due > 0 && Date.now() > a.loan_due; }
function courtFrozen(a) { return (a?.court_until || 0) > Date.now(); }

// 🧊 должникам с просрочкой счета заморожены; ⚖️ и тем, кого заморозил суд
debtGuards.push((uid) => {
  const a = db.prepare('SELECT * FROM bank WHERE user_id = ?').get(uid);
  if (a && overdue(a)) return `🧊 **Твои счета заморожены** — просроченный кредит: **${a.loan}** ${COIN}. Пока не вернёшь, казино, кейсы, рынок, переводы, пари и подарки закрыты, а всё, что приходит на кошелёк, уходит в счёт долга. /bank → «Вернуть»`;
  if (a && courtFrozen(a)) return `⚖️🧊 **Счета заморожены по решению Суда Клода** (дело №${a.court_case}) до <t:${Math.floor(a.court_until / 1000)}:t>. Казино, кейсы, рынок, переводы, пари и подарки закрыты.`;
  return null;
});

function bankView(uid) {
  const a = accrue(uid);
  const t = termsOf(a), B = t.bank;
  const w = wallet(uid).coins;
  const rate = rateOf(t, a.deposit);
  const perDay = Math.floor(Math.min(a.deposit, t.depositCap) * rate);
  const due = a.loan ? Math.ceil((a.loan_due - Date.now()) / 3.6e6) : 0;
  const frozen = overdue(a), cf = courtFrozen(a);
  const lim = loanLimit(uid);
  const seizeAt = a.frozen_ts ? a.frozen_ts + t.seizeHours * 3.6e6 : 0;
  const embed = new EmbedBuilder().setColor(frozen || cf ? 0x62c6ff : B.color)
    .setTitle(`${frozen || cf ? '🧊' : B.emoji} ${B.name}${frozen ? ' — счета заморожены' : cf ? ' — арест по решению суда' : ''}`)
    .setDescription(`_${B.about}_${cf ? `\n\n⚖️ **Счета заморожены Судом Клода** (дело №${a.court_case}) до <t:${Math.floor(a.court_until / 1000)}:f>: ни положить, ни снять, ни взять кредит.` : ''}`)
    .addFields(
      { name: '💰 Кошелёк', value: `**${w}** ${COIN}${frozen ? '\n🧊 всё приходящее — в счёт долга' : ''}`, inline: true },
      { name: '🐷 Вклад', value: `**${a.deposit}** ${COIN}\n${frozen || cf ? `🧊 арестован, без процентов${frozen && a.deposit && seizeAt ? `\nсписание <t:${Math.floor(seizeAt / 1000)}:R>` : ''}` : `${rate >= 0 ? '+' : ''}${pct(rate)} в день${t.id === 'fortune' ? ' (сегодня)' : ''} (~${perDay}/день)${t.purrFrom && a.deposit >= t.purrFrom ? '\n😽 мур-бонус включён' : ''}${a.deposit > t.depositCap ? `\n_проценты идут только на ${t.depositCap}_` : ''}`}${a.wd_pending ? `\n🦥 несёт тебе **${a.wd_pending}** — <t:${Math.floor(a.wd_at / 1000)}:R>` : ''}`, inline: true },
      { name: '💳 Кредит', value: a.loan ? `**${a.loan}** ${COIN}\n${frozen ? '🔨 **ПРОСРОЧЕН** — коллекторы Клода уже в пути' : `вернуть через ${due} ч`}` : lim > 0 ? `нет · можно взять до **${lim}**` : 'нет · у Клода сейчас нечего дать в долг', inline: true },
    )
    .setFooter({ text: `Все банки — Клода, кредиты из его кошелька (в нём ${purse()} ${COIN}). Комиссия ${feeText(t, uid)}, срок ${t.loanDays} дн. Просрочка: +${pct(t.overduePenalty)}, счета замораживаются, ${t.seizeHours ? `через ${t.seizeHours} ч` : 'сразу'} вклад списывается в долг. Сменить банк — раз в сутки, переезд вклада −${pct(SWITCH_FEE)}.` });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('bank:dep').setLabel('Положить').setEmoji('📥').setStyle(ButtonStyle.Success).setDisabled(!w || frozen || cf),
    frozen
      ? new ButtonBuilder().setCustomId('bank:paydep').setLabel('Погасить со вклада').setEmoji('🐷').setStyle(ButtonStyle.Primary).setDisabled(!a.deposit)
      : new ButtonBuilder().setCustomId('bank:wd').setLabel('Снять').setEmoji('📤').setStyle(ButtonStyle.Primary).setDisabled(!a.deposit || cf),
    new ButtonBuilder().setCustomId('bank:loan').setLabel('Взять кредит').setEmoji('💳').setStyle(ButtonStyle.Secondary).setDisabled(!!a.loan || lim <= 0 || cf),
    new ButtonBuilder().setCustomId('bank:repay').setLabel('Вернуть кредит').setEmoji('✅').setStyle(ButtonStyle.Danger).setDisabled(!a.loan),
  );
  const pick = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('bank:sw').setPlaceholder('🏛️ Сменить банк…')
    .addOptions(Object.entries(BANKS).map(([id, b]) => ({ label: b.name, value: id, emoji: b.emoji, description: b.about.slice(0, 100), default: id === t.id }))));
  const nTerms = activeTerms(uid).length, s = scoreOf(uid);
  embed.addFields(
    { name: '📅 Срочные вклады', value: nTerms ? `${nTerms} шт. · ${activeTerms(uid).reduce((x, v) => x + v.amount, 0)} ${COIN}` : 'нет', inline: true },
    { name: '📊 Кредитный рейтинг', value: `**${s}** · ${scoreLabel(s)}`, inline: true },
    { name: '🏛️ Ключевая ставка ЦБ', value: `${pct(keyRate())} в день${B.keyLinked ? '' : '\n_этот банк живёт по своим правилам_'}`, inline: true },
  );
  for (const f of viewExtras) { try { const x = f(uid); if (x) embed.addFields(x); } catch (e) { warn(`Банк: ${e.message}`); } }
  const more = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('card:open').setLabel('Мои карты').setEmoji('💳').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('bank:terms').setLabel('Срочные вклады').setEmoji('📅').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('bank:score').setLabel('Кредитная история').setEmoji('📊').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('cx:pf').setLabel('Крипта').setEmoji('💱').setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row, pick, more, ...viewRows.map((f) => { try { return f(uid); } catch { return null; } }).filter(Boolean)].slice(0, 5), flags: MessageFlags.Ephemeral };
}

/** Доп. поля в /bank от других модулей (карты): (uid) → { name, value, inline } | null */
export const viewExtras = [];
/** Доп. ряды кнопок в /bank: (uid) → ActionRow | null */
export const viewRows = [];

/** Переехать в другой банк: без долга, ареста и ленивца в пути; раз в сутки; вклад переезжает с комиссией Клоду */
export function switchBank(uid, to) {
  const a = accrue(uid);
  const B = BANKS[to];
  if (!B) return 'Такого банка нет';
  if (bankIdOf(a) === to) return `Ты и так в банке «${B.name}» ${B.emoji}`;
  if (a.loan > 0) return 'С непогашенным кредитом из банка не уходят 🙂 Сначала верни долг.';
  if (courtFrozen(a)) return '⚖️ Счета арестованы судом — переезд запрещён.';
  if (a.wd_pending) return '🦥 Ленивец ещё несёт твои деньги — дождись его.';
  if (Date.now() - (a.sw_ts || 0) < SWITCH_CD) return `Менять банк можно раз в сутки — <t:${Math.floor(((a.sw_ts || 0) + SWITCH_CD) / 1000)}:R>`;
  if (activeTerms(uid).length) return '📅 Сначала дождись окончания срочных вкладов (или закрой их досрочно).';
  for (const g of switchGuards) { const m = g(uid); if (m) return m; }
  const fee = Math.ceil(a.deposit * SWITCH_FEE);
  if (B.terms.minBalance && a.deposit - fee + wallet(uid).coins < B.terms.minBalance) return `${B.emoji} «${B.name}» обслуживает клиентов от **${B.terms.minBalance}** ${COIN} (вклад + кошелёк). У тебя ${a.deposit - fee + wallet(uid).coins}.`;
  db.prepare('UPDATE bank SET bank_id = ?, sw_ts = ?, deposit = deposit - ?, interest_frac = 0, dep_ts = ? WHERE user_id = ?').run(to, Date.now(), fee, Date.now(), uid);
  if (fee) toPurse(fee, 'банк', `переезд вклада в «${B.name}»`, uid);
  const notes = switchHooks.map((h) => h(uid, to)).filter(Boolean);
  info(`Банк: ${nameOf(uid)} перешёл(а) в «${B.name}»${fee ? ` (комиссия ${fee})` : ''}`);
  return `${B.emoji} Добро пожаловать в **${B.name}**!${a.deposit ? ` Вклад переехал: **${a.deposit - fee}** ${COIN}${fee ? ` (комиссия за переезд ${fee})` : ''}.` : ''}${notes.length ? `\n${notes.join('\n')}` : ''}\n_${B.about}_`;
}
/** Проверки перед сменой банка (карты: долг по кредитке) и действия после (закрыть карты старого банка) */
export const switchGuards = [];
export const switchHooks = [];
/** Доп. задачи в ежеминутном тике банка (карты): async (bot, say) */
export const tickHooks = [];
/** Доставка писем коллектора: (uid, ok) — ok=false, если ЛС закрыты / бот заблокирован (код 50007) */
export const dmHooks = [];
/** Потери (для страховки): (uid, kind: 'raid'|'court', amount, bot) */
export const lossHooks = [];
const lossed = (uid, kind, n, bot) => { for (const h of lossHooks) { try { h(uid, kind, n, bot); } catch (e) { warn(`Страховка: ${e.message}`); } } };

/* ============================ 📅 срочные вклады ============================ */
export const TERM_OPTS = { 3: 1.3, 7: 1.6, 14: 2 };
const TERM_MAX_RATE = 0.03, TERM_MIN = 100, TERM_SLOTS = 3;
const activeTerms = (uid) => db.prepare('SELECT * FROM bank_term WHERE user_id = ? AND closed = 0 ORDER BY end').all(uid);
const termPayout = (t) => Math.floor(t.amount * Math.pow(1 + t.rate, t.days));
/** Ставка срочного вклада на days дней в текущем банке (фиксируется при открытии) */
function termRate(uid, days) {
  const t = termsOf(acc(uid));
  return Math.max(0, Math.min(TERM_MAX_RATE, rateOf(t) * (TERM_OPTS[days] || 1)));
}
export function openTerm(uid, days, n) {
  const a = accrue(uid);
  if (!TERM_OPTS[days]) return 'Сроки: 3, 7 или 14 дней';
  if (overdue(a) || courtFrozen(a)) return '🧊 Счета заморожены — срочный вклад не открыть';
  const r = termRate(uid, days);
  if (r <= 0) return `${BANKS[bankIdOf(a)].emoji} В этом банке сейчас срочные вклады без процентов — смысла нет 🙂`;
  if (activeTerms(uid).length >= TERM_SLOTS) return `Не больше ${TERM_SLOTS} срочных вкладов сразу`;
  n = Math.floor(n);
  if (n < TERM_MIN) return `Минимум ${TERM_MIN} ${COIN}`;
  if (!spend(uid, n, 'банк: срочный вклад')) return `Не хватает: у тебя ${wallet(uid).coins} ${COIN}`;
  const now = Date.now();
  db.prepare('INSERT INTO bank_term (user_id, bank_id, amount, rate, days, start, end) VALUES (?,?,?,?,?,?,?)').run(uid, bankIdOf(a), n, r, days, now, now + days * 864e5);
  const pay = termPayout({ amount: n, rate: r, days });
  return `📅 Срочный вклад открыт: **${n}** ${COIN} на ${days} дн. под ${pct(r)} в день. <t:${Math.floor((now + days * 864e5) / 1000)}:f> получишь **${pay}** ${COIN} (+${pay - n}). Закроешь раньше — только тело, без процентов.`;
}
export function closeTerm(uid, id) {
  const t = db.prepare('SELECT * FROM bank_term WHERE id = ? AND user_id = ? AND closed = 0').get(id, uid);
  if (!t) return 'Вклад не найден';
  if (courtFrozen(acc(uid))) return '⚖️🧊 Счета арестованы судом';
  db.prepare('UPDATE bank_term SET closed = 1 WHERE id = ?').run(id);
  addCoins(uid, t.amount, 'банк: срочный вклад закрыт досрочно');
  return `📅 Вклад закрыт досрочно: вернул **${t.amount}** ${COIN}, проценты сгорели 🔥`;
}
/** Изъять срочные вклады (тело, без процентов) на сумму до need — для взыскания. Возвращает изъятое */
function seizeTerms(uid, need) {
  let got = 0;
  for (const t of activeTerms(uid)) {
    if (got >= need) break;
    if (BANKS[t.bank_id]?.immune) continue;
    const take = Math.min(t.amount, need - got);
    if (take >= t.amount) db.prepare('UPDATE bank_term SET closed = 2 WHERE id = ?').run(t.id);
    else db.prepare('UPDATE bank_term SET amount = amount - ? WHERE id = ?').run(take, t.id);
    got += take;
  }
  return got;
}
function termsView(uid) {
  const ts = activeTerms(uid), a = acc(uid), B = BANKS[bankIdOf(a)];
  const e = new EmbedBuilder().setColor(B.color).setTitle(`📅 Срочные вклады · ${B.emoji} ${B.name}`)
    .setDescription(`Ставка фиксируется при открытии и не зависит от ЦБ до конца срока. Досрочно — только тело. До ${TERM_SLOTS} вкладов, от ${TERM_MIN} ${COIN}.\n`
      + `Сейчас в твоём банке: ${Object.keys(TERM_OPTS).map((d) => `**${d} дн.** — ${pct(termRate(uid, d))}/день`).join(' · ')}`)
    .addFields({ name: 'Открытые', value: ts.length ? ts.map((t) => `#${t.id} · **${t.amount}** ${COIN} под ${pct(t.rate)} → **${termPayout(t)}** <t:${Math.floor(t.end / 1000)}:R>${t.bank_id !== bankIdOf(a) ? ` (${BANKS[t.bank_id]?.emoji})` : ''}`).join('\n') : '—' });
  const rows = [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('bank:topen').setPlaceholder('📅 Открыть срочный вклад…')
    .addOptions(Object.keys(TERM_OPTS).map((d) => ({ label: `На ${d} дней — ${pct(termRate(uid, d))} в день`, value: d, emoji: '📅' }))))];
  if (ts.length) {
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('bank:tclose').setPlaceholder('🔥 Закрыть досрочно (без процентов)…')
      .addOptions(ts.map((t) => ({ label: `#${t.id}: ${t.amount} монет до ${new Date(t.end).toLocaleDateString('ru-RU', { timeZone: tz() })}`, value: String(t.id) })))));
  }
  return { embeds: [e], components: rows, flags: MessageFlags.Ephemeral };
}
function scoreView(uid) {
  const s = scoreOf(uid), h = kv.get(`bank:hist:${uid}`) || [];
  const bar = '█'.repeat(Math.round(((s - 300) / 550) * 20)).padEnd(20, '░');
  const e = new EmbedBuilder().setColor(s >= 650 ? 0x5ed38a : s >= 500 ? 0xffd34d : 0xe5484d).setTitle('📊 Бюро кредитных историй Клода')
    .setDescription(`Рейтинг: **${s}** — ${scoreLabel(s)}\n\`300 ${bar} 850\`\n\n`
      + `• лимит кредита ×${scoreMul(s).toFixed(2)} · комиссия ${scoreFee(s) > 0 ? '+' : ''}${pct(scoreFee(s))}\n`
      + `• ниже 400 — кредиты не дают (кроме 🚀 Необанка, там от 300)\n`
      + '• растёт: кредит или кредитка погашены вовремя · падает: просрочка, взыскание по суду')
    .addFields({ name: 'Кредитная история', value: h.length ? h.map((x) => `${x.d >= 0 ? '🟢 +' : '🔴 '}${x.d} · ${x.why} <t:${Math.floor(x.ts / 1000)}:R>`).join('\n').slice(0, 1024) : 'пусто — ты для бюро чистый лист' });
  return { embeds: [e], flags: MessageFlags.Ephemeral };
}

const amountModal = (id, title, label, hint) => new ModalBuilder().setCustomId(id).setTitle(title)
  .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('n').setLabel(label).setPlaceholder(hint).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(7)));
const parseN = (it) => parseInt(String(it.fields.getTextInputValue('n')).replace(/\D/g, ''), 10) || 0;

function deposit(uid, n) {
  const a = accrue(uid);
  if (overdue(a)) return '🧊 Счета заморожены — сначала верни просроченный кредит';
  if (courtFrozen(a)) return `⚖️🧊 Счета арестованы судом до <t:${Math.floor(a.court_until / 1000)}:t>`;
  if (n <= 0) return 'Сколько положить?';
  if (!spend(uid, n, 'банк: вклад')) return `Не хватает: у тебя ${wallet(uid).coins} ${COIN}`;
  db.prepare('UPDATE bank SET deposit = deposit + ?, dep_ts = CASE WHEN deposit = 0 THEN ? ELSE dep_ts END WHERE user_id = ?').run(n, Date.now(), uid);
  return `📥 Положил(а) **${n}** ${COIN}. На вкладе: **${acc(uid).deposit}**`;
}
function withdraw(uid, n) {
  const a = accrue(uid);
  if (overdue(a)) return payFromDeposit(uid); // арестованный вклад снять нельзя — только погасить им долг
  if (courtFrozen(a)) return `⚖️🧊 Счета арестованы судом до <t:${Math.floor(a.court_until / 1000)}:t>`;
  n = Math.min(n || a.deposit, a.deposit);
  if (n <= 0) return 'На вкладе пусто';
  const t = termsOf(a);
  db.prepare('UPDATE bank SET deposit = deposit - ? WHERE user_id = ?').run(n, uid);
  if (t.wdDelayMs) { // 🦥 ленивец несёт деньги не спеша
    const at = Date.now() + t.wdDelayMs;
    db.prepare('UPDATE bank SET wd_pending = wd_pending + ?, wd_at = ? WHERE user_id = ?').run(n, at, uid);
    return `🦥 Ленивец взял **${n}** ${COIN} и медленно-медленно понёс их тебе… Будет <t:${Math.floor(at / 1000)}:R>. На вкладе осталось: **${acc(uid).deposit}**`;
  }
  addCoins(uid, n, 'банк: снятие');
  return `📤 Снял(а) **${n}** ${COIN}. На вкладе осталось: **${acc(uid).deposit}**`;
}
function takeLoan(uid, n) {
  const a = acc(uid), c = termsOf(a);
  if (a.loan) return 'Сначала верни прошлый кредит';
  if (courtFrozen(a)) return `⚖️🧊 Счета арестованы судом — кредит не выдам до <t:${Math.floor(a.court_until / 1000)}:t>`;
  if (c.bank.noLoans) return `${c.bank.emoji} Бабушка денег в долг не даёт: «Ишь чего удумал!» Возьми кредит в другом банке.`;
  if (scoreOf(uid) < (c.minScore ?? 400)) return `📊 Бюро кредитных историй Клода: рейтинг **${scoreOf(uid)}** (${scoreLabel(scoreOf(uid))}) — в кредите отказано. Попробуй 🚀 Необанк или исправь историю.`;
  const lim = loanLimit(uid);
  if (lim <= 0) return `🟧 У Клода в кошельке сейчас ${purse()} ${COIN} — в долг давать нечего. Загляни позже.`;
  if (n <= 0 || n > lim) return `Можно взять от 1 до ${lim} ${COIN}${lim < loanLevelLimit(uid) ? ` (больше у Клода в кошельке сейчас нет)` : ' (лимит растёт с уровнем)'}`;
  if (!fromPurse(n, 'кредиты', `выдал в кредит (${c.bank.name})`, uid)) return `🟧 У Клода не хватает монет в кошельке — попробуй сумму поменьше.`;
  const fee = feeOf(c, uid);
  const owe = n + Math.ceil(n * fee - 1e-9); // без 110.00000000000001 → 111
  db.prepare('UPDATE bank SET loan = ?, loan_base = ?, loan_due = ?, loan_ts = ?, overdue_noted = 0, frozen_ts = 0, dun_n = 0, dun_ts = 0 WHERE user_id = ?').run(owe, n, Date.now() + c.loanDays * 864e5, Date.now(), uid);
  addCoins(uid, n, 'банк: кредит');
  const flavor = {
    fortune: `🎰 Барабан крутится… комиссия **${pct(fee)}**${fee === 0 ? ' — джекпот, бесплатно!' : fee >= 0.25 ? ' — не повезло 😬' : ''}. `,
    pirate: '🏴‍☠️ Без процентов, пират! Но если не вернёшь за сутки — штраф +50% и вклад за борт. ',
    sloth: '🦥 Не торопись… но и не забывай. ',
    cat: `🐱 Кот посмотрел на тебя и назначил комиссию **${pct(fee)}**${fee === 0 ? ' — мур, ты свой' : fee >= 0.25 ? ' — кот тебя не знает' : ''}. `,
  }[c.id] || '';
  return `💳 ${flavor}Выдал **${n}** ${COIN} из своего кошелька. Вернуть **${owe}** за ${c.loanDays} дн. Не вернёшь — счета заморожу, а коллекторы напишут тебе в ЛС 🧊🙂`;
}
/**
 * Принудительный кредит (отказаться нельзя): долг на n монет плюс обычная комиссия, без лимита.
 * Если кредит уже есть — сумма добавляется к нему, срок не продлевается. Монеты человеку не выдаются:
 * ими сразу платится то, на что не хватило (например, штраф). Деньги — из кошелька Клода (сколько в нём есть:
 * отказать в таком кредите нельзя). Возвращает { owe, total, due }.
 */
export function forceLoan(uid, n, why = '') {
  const a = acc(uid), c = termsOf(a);
  n = Math.max(0, Math.floor(n));
  if (!n) return null;
  const lend = Math.min(n, purse());
  if (lend > 0) fromPurse(lend, 'кредиты', `принудительный: ${why}`.slice(0, 120), uid);
  const owe = n + Math.ceil(n * feeOf(c, uid) - 1e-9);
  if (a.loan) db.prepare('UPDATE bank SET loan = loan + ?, loan_base = COALESCE(loan_base, 0) + ? WHERE user_id = ?').run(owe, n, uid);
  else db.prepare('UPDATE bank SET loan = ?, loan_base = ?, loan_due = ?, loan_ts = ?, overdue_noted = 0, frozen_ts = 0, dun_n = 0, dun_ts = 0 WHERE user_id = ?').run(owe, n, Date.now() + c.loanDays * 864e5, Date.now(), uid);
  const b = acc(uid);
  info(`💳 Принудительный кредит ${n} (${why}): ${getUser(uid)?.display_name || uid}, долг ${b.loan}`);
  return { owe, total: b.loan, due: b.loan_due };
}
/**
 * Зачесть платёж pay (монеты уже списаны — с кошелька или вклада) в счёт кредита.
 * Всё идёт в кошелёк Клода: сначала тело кредита (он его и выдавал), сверху — комиссия и штраф (его доход).
 * Возвращает остаток долга.
 */
function settle(uid, pay) {
  const a = acc(uid);
  const base = a.loan_base ?? Math.round(a.loan / (1 + bankCfg().loanFee));
  const principal = Math.min(pay, base);
  db.prepare('UPDATE bank SET loan = loan - ?, loan_base = ? WHERE user_id = ?').run(pay, base - principal, uid);
  toPurse(principal, 'кредиты', 'вернули кредит', uid);
  toPurse(pay - principal, 'банк', 'проценты по кредиту', uid);
  const left = a.loan - pay;
  if (!left) {
    db.prepare('UPDATE bank SET loan_due = 0, overdue_noted = 0 WHERE user_id = ?').run(uid); // frozen_ts снимет bankTick — с письмом «разморожено»
    // +рейтинг за честный возврат — не чаще раза в сутки и только за кредит, который жил хотя бы 6 ч (без накрутки)
    const cdKey = `bank:scorecd:${uid}`;
    if (Date.now() - (a.loan_ts || 0) >= 6 * 3.6e6 && Date.now() - (kv.get(cdKey) || 0) >= 864e5) {
      kv.set(cdKey, Date.now());
      if (a.overdue_noted) bumpScore(uid, 10, 'просроченный кредит всё-таки погашен');
      else bumpScore(uid, 25, 'кредит погашен в срок');
    }
  }
  return left;
}
export function repay(uid, max = Infinity) {
  const a = acc(uid);
  if (!a.loan) return 'Долгов нет 🙂';
  const pay = Math.min(a.loan, wallet(uid).coins, max);
  if (pay <= 0) return `На кошельке пусто — нечем платить${a.deposit > 0 ? '. Можно погасить со вклада: /bank → «Погасить со вклада»' : ''}`;
  addCoins(uid, -pay, 'банк: возврат кредита');
  const left = settle(uid, pay);
  return left ? `✅ Вернул(а) **${pay}** ${COIN}. Осталось: **${left}**` : `✅ Кредит погашен полностью (${pay} ${COIN}). Приятно иметь с тобой дело 🤝`;
}
/** Погасить долг со вклада (сам должник или списание арестованного вклада). Возвращает текст */
export function payFromDeposit(uid, { quiet = false } = {}) {
  const a = acc(uid);
  if (!a.loan) return 'Долгов нет 🙂';
  const pay = Math.min(a.loan, a.deposit);
  if (pay <= 0) return 'На вкладе пусто';
  db.prepare('UPDATE bank SET deposit = deposit - ? WHERE user_id = ?').run(pay, uid);
  const left = settle(uid, pay);
  if (!quiet) info(`Банк: ${nameOf(uid)} погасил(а) со вклада ${pay}, осталось ${left}`);
  return left ? `🐷 Со вклада ушло **${pay}** ${COIN} в счёт долга. Осталось: **${left}**` : `🐷 Со вклада ушло **${pay}** ${COIN} — кредит погашен полностью 🤝`;
}

/* ============================ ⚖️ для суда ============================ */
/**
 * Судебное взыскание amount монет: с кошелька, потом со вклада (даже арестованного), остаток — принудительный кредит.
 * Монеты НЕ зачисляются никому — это делает суд. Возвращает { wallet, deposit, loan } (loan — как у forceLoan или null).
 */
export function courtSeize(uid, amount, why = 'суд') {
  amount = Math.max(0, Math.floor(amount));
  const parts = { wallet: 0, deposit: 0, terms: 0, crypto: 0, loan: null, secret: false };
  if (!amount) return parts;
  parts.wallet = Math.min(amount, wallet(uid).coins);
  if (parts.wallet) addCoins(uid, -parts.wallet, `суд: взыскание (${why})`);
  let rest = amount - parts.wallet;
  if (rest > 0) {
    const a = accrue(uid);
    if (BANKS[bankIdOf(a)].immune) parts.secret = a.deposit > 0; // банковская тайна / матрас: вклад не трогаем
    else {
      parts.deposit = Math.min(rest, a.deposit);
      if (parts.deposit) db.prepare('UPDATE bank SET deposit = deposit - ? WHERE user_id = ?').run(parts.deposit, uid);
      rest -= parts.deposit;
    }
  }
  if (rest > 0) { parts.terms = seizeTerms(uid, rest); rest -= parts.terms; }
  if (rest > 0) { parts.crypto = liquidate(uid, rest, `взыскание: ${why}`).coins; rest -= parts.crypto; }
  if (rest > 0) parts.loan = forceLoan(uid, rest, why);
  bumpScore(uid, -40, `взыскание по суду (${why})`);
  lossed(uid, 'court', amount);
  info(`⚖️ Взыскание ${amount} с ${nameOf(uid)} (${why}): кошелёк ${parts.wallet}, вклад ${parts.deposit}, срочные ${parts.terms}, крипта ${parts.crypto}, кредит ${parts.loan?.owe || 0}`);
  return parts;
}
/**
 * Долг по кредитной карте, просроченный дальше льготного срока, переходит в банк как просроченный кредит:
 * тут же заморозка счетов и коллекторы. Деньги по карте уже выданы из кошелька Клода — комиссия не добавляется.
 */
export function cardDebtToLoan(uid, n, why) {
  const a = acc(uid);
  n = Math.floor(n);
  if (n <= 0) return null;
  const due = Date.now() - 1000;
  if (a.loan > 0) db.prepare('UPDATE bank SET loan = loan + ?, loan_base = COALESCE(loan_base, 0) + ?, loan_due = MIN(loan_due, ?) WHERE user_id = ?').run(n, n, due, uid);
  else db.prepare('UPDATE bank SET loan = ?, loan_base = ?, loan_due = ?, loan_ts = ?, overdue_noted = 0, frozen_ts = 0, dun_n = 0, dun_ts = 0 WHERE user_id = ?').run(n, n, due, Date.now(), uid);
  info(`💳 Долг по кредитке ${nameOf(uid)} (${n}) передан коллекторам: ${why}`);
  return acc(uid);
}
/** Положить на вклад (копилка карт). Возвращает текст: «📥…» — успех */
export const depositTo = (uid, n) => deposit(uid, n);
/** Счёт пользователя (для карт и панели) */
export const accountOf = (uid) => acc(uid);
export const isFrozen = (uid) => { const a = acc(uid); return overdue(a) || courtFrozen(a); };

/** Действующий судебный арест: { case, until } или null */
export function bankFrozenBy(uid) {
  const a = db.prepare('SELECT court_until, court_case FROM bank WHERE user_id = ?').get(uid);
  return a && a.court_until > Date.now() ? { case: a.court_case, until: a.court_until } : null;
}
/** Судебный арест счетов на hours часов (продлевает, если уже арестован). Возвращает момент окончания */
export function courtFreeze(uid, hours, caseId) {
  const a = accrue(uid);
  const until = Math.max(a.court_until || 0, Date.now() + Math.round(hours * 3.6e6));
  db.prepare('UPDATE bank SET court_until = ?, court_case = ? WHERE user_id = ?').run(until, caseId, uid);
  kv.set(`stat:freeze:${uid}`, (kv.get(`stat:freeze:${uid}`) || 0) + 1);
  info(`⚖️ Счета ${nameOf(uid)} заморожены судом (дело №${caseId}) до ${new Date(until).toISOString()}`);
  return until;
}

/** Письмо коллектора в ЛС (молча пропускаем, если ЛС закрыты) */
async function letter(bot, uid, payload) {
  if (!bot?.dm) return false;
  try { await bot.dm(uid, payload); for (const h of dmHooks) h(uid, true); return true; } catch (e) {
    warn(`Коллектор → ${nameOf(uid)}: ${e.message}`);
    if (e.code === 50007) for (const h of dmHooks) { try { h(uid, false); } catch (x) { warn(`Розыск: ${x.message}`); } }
    return false;
  }
}

/**
 * Раз в минуту. Просрочка: штраф один раз, 🧊 заморозка счетов и первое письмо; дальше всё, что приходит на кошелёк,
 * уходит в долг; через seizeHours арестованный вклад списывается; каждые dunEveryHours (днём) — новое зловещее письмо.
 * Долг закрыт — письмо «разморожено».
 */
export async function bankTick(bot, mainChannelId) {
  const now = Date.now();
  const say = async (content) => {
    const ch = mainChannelId?.();
    if (ch && bot?.isReady()) await bot.send(ch, { content, allowedMentions: { parse: [] } }).catch((e) => warn(`Банк: ${e.message}`));
  };
  for (const a0 of db.prepare('SELECT * FROM bank WHERE loan > 0 AND loan_due > 0 AND loan_due < ?').all(now)) {
    const uid = a0.user_id;
    const c = termsOf(a0);
    if (!a0.overdue_noted) {
      const pen = Math.ceil(a0.loan * c.overduePenalty);
      db.prepare('UPDATE bank SET loan = loan + ?, overdue_noted = 1, frozen_ts = ?, dun_n = 0, dun_ts = ? WHERE user_id = ?').run(pen, now, now, uid);
      kv.set(`stat:freeze:${uid}`, (kv.get(`stat:freeze:${uid}`) || 0) + 1);
      info(`Банк: просрочка у ${nameOf(uid)} (${a0.loan + pen}) — счета заморожены`);
      bumpScore(uid, -80, 'просрочка по кредиту');
      await say(`🧊 **Коллекторская служба Клода${c.id === 'claude' ? '' : ` · ${c.bank.emoji} ${c.bank.name}`}.** ${nameOf(uid)}, срок по кредиту вышел — **счета заморожены**. Долг вырос до **${a0.loan + pen}** ${COIN} (+${Math.round(c.overduePenalty * 100)}%). Казино, рынок и переводы закрыты, вклад арестован, всё, что приходит на кошелёк, идёт в счёт долга. Ничего личного — только бизнес 😎`);
      await letter(bot, uid, freezeLetter(acc(uid), { penaltyPct: Math.round(c.overduePenalty * 100), seizeHours: c.seizeHours }));
    }
    if (wallet(uid).coins > 0) repay(uid);
    let a = acc(uid);
    // через seizeHours — взыскание: арестованный вклад (если банк не «неприкасаемый»), срочные вклады, крипта по рынку
    const seizeKey = `bank:seized:${uid}:${a.frozen_ts}`;
    if (a.loan > 0 && a.frozen_ts && now - a.frozen_ts >= c.seizeHours * 3.6e6 && !kv.get(seizeKey)) {
      kv.set(seizeKey, now);
      let pay = 0;
      if (!c.bank.immune && a.deposit > 0) { pay += Math.min(a.loan, a.deposit); payFromDeposit(uid, { quiet: true }); }
      a = acc(uid);
      if (a.loan > 0) { const t = seizeTerms(uid, a.loan); if (t) { settle(uid, t); pay += t; } }
      a = acc(uid);
      if (a.loan > 0) {
        const cr = liquidate(uid, a.loan, 'коллекторы').coins;
        if (cr) { const use = Math.min(cr, a.loan); settle(uid, use); pay += use; if (cr > use) addCoins(uid, cr - use, 'коллекторы: сдача с продажи крипты'); }
      }
      a = acc(uid);
      if (pay) {
        info(`Банк: взыскано у ${nameOf(uid)} (вклад, срочные, крипта): ${pay}, осталось ${a.loan}`);
        await letter(bot, uid, seizeLetter(pay, a.loan));
        db.prepare('UPDATE bank SET dun_ts = ? WHERE user_id = ?').run(now, uid);
        continue;
      }
    }
    // напоминания: раз в dunEveryHours, не ночью
    const h = local().h;
    if (a.loan > 0 && now - (a.dun_ts || 0) >= c.dunEveryHours * 3.6e6 && h >= c.dunFrom && h < c.dunTo) {
      const n = (a.dun_n || 0) + 1;
      db.prepare('UPDATE bank SET dun_n = ?, dun_ts = ? WHERE user_id = ?').run(n, now, uid);
      const l = dunLetter(a, n);
      if (await letter(bot, uid, l)) info(`Коллектор → ${nameOf(uid)}: письмо №${n} (${l.kind}), долг ${a.loan}`);
    }
  }
  // долг закрыт — ☀️ разморозка
  for (const a of db.prepare('SELECT * FROM bank WHERE frozen_ts > 0 AND loan <= 0').all()) {
    db.prepare('UPDATE bank SET frozen_ts = 0, dun_n = 0, dun_ts = 0 WHERE user_id = ?').run(a.user_id);
    info(`Банк: счета ${nameOf(a.user_id)} разморожены`);
    await letter(bot, a.user_id, thawLetter());
  }
  // ⚖️ судебный арест истёк
  for (const a of db.prepare('SELECT * FROM bank WHERE court_until > 0 AND court_until <= ?').all(now)) {
    db.prepare('UPDATE bank SET court_until = 0 WHERE user_id = ?').run(a.user_id);
    info(`Банк: судебный арест ${nameOf(a.user_id)} (дело №${a.court_case}) снят`);
    await letter(bot, a.user_id, courtThawLetter(a.court_case));
  }
  // 🦥 ленивец донёс деньги
  for (const a of db.prepare('SELECT * FROM bank WHERE wd_pending > 0 AND wd_at <= ?').all(now)) {
    if (!db.prepare('UPDATE bank SET wd_pending = 0, wd_at = 0 WHERE user_id = ? AND wd_pending = ?').run(a.user_id, a.wd_pending).changes) continue;
    addCoins(a.user_id, a.wd_pending, 'банк «Ленивец»: снятие');
    await letter(bot, a.user_id, { content: `🦥 …Ленивец… наконец… донёс… **${a.wd_pending}** ${COIN}. Уф. Деньги у тебя на кошельке.` });
  }
  // 🏴‍☠️ набег пиратов: не чаще раза в день, в среднем раз в ~12 дней
  const P = BANKS.pirate.terms, day = local().key;
  if (kv.get('bank:raid') !== day && Math.random() < P.raidChance / 1440) {
    kv.set('bank:raid', day);
    const rows = db.prepare("SELECT user_id, deposit FROM bank WHERE bank_id = 'pirate' AND deposit > 0").all();
    let loot = 0;
    for (const r of rows) {
      const cut = Math.floor(accrue(r.user_id).deposit * P.raidCut);
      if (!cut) continue;
      db.prepare('UPDATE bank SET deposit = deposit - ? WHERE user_id = ?').run(cut, r.user_id);
      loot += cut;
      lossed(r.user_id, 'raid', cut, bot);
      await letter(bot, r.user_id, { content: `🏴‍☠️ **Абордаж!** Пираты взяли на абордаж «Чёрную метку» и унесли **${cut}** ${COIN} с твоего вклада. Йо-хо-хо. Таковы правила пиратского банка 🦜` });
    }
    if (loot) {
      toPurse(loot, 'банк', 'набег на «Чёрную метку»');
      info(`🏴‍☠️ Набег на пиратский банк: унесено ${loot}`);
      await say(`🏴‍☠️ **Абордаж!** На пиратский банк «Чёрная метка» напали пираты и унесли **${loot}** ${COIN} вкладов (${Math.round(P.raidCut * 100)}% у каждого). Говорили же — пиратский банк 🦜`);
    }
  }
  // 🏛️ заседание ЦБ
  const kd = keyDecision(now);
  if (kd) await say(kd);
  // 📅 срочные вклады: срок вышел — тело + проценты на кошелёк
  for (const t of db.prepare('SELECT * FROM bank_term WHERE closed = 0 AND end <= ?').all(now)) {
    if (!db.prepare('UPDATE bank_term SET closed = 1 WHERE id = ? AND closed = 0').run(t.id).changes) continue;
    const pay = termPayout(t);
    addCoins(t.user_id, pay, `банк: срочный вклад #${t.id}`);
    info(`Банк: срочный вклад #${t.id} ${nameOf(t.user_id)} — выплачено ${pay}`);
    await letter(bot, t.user_id, { content: `📅 **Срочный вклад #${t.id} закрыт:** ${t.amount} → **${pay}** ${COIN} (+${pay - t.amount}). Деньги на кошельке. Продлить можно в /bank → «Срочные вклады».` });
  }
  // раз в сутки: 🏔️ обслуживание швейцарского счёта, 🛏️ бабушкины пирожки
  if (kv.get('bank:daily') !== day && local().h >= 10) {
    kv.set('bank:daily', day);
    for (const r of db.prepare("SELECT user_id, deposit FROM bank WHERE bank_id = 'swiss' AND deposit > 0").all()) {
      const fee = Math.min(r.deposit, BANKS.swiss.terms.upkeep);
      db.prepare('UPDATE bank SET deposit = deposit - ? WHERE user_id = ?').run(fee, r.user_id);
      toPurse(fee, 'банк', 'обслуживание швейцарского счёта', r.user_id);
    }
    for (const r of db.prepare("SELECT user_id, deposit FROM bank WHERE bank_id = 'mattress' AND deposit > 0").all()) {
      if (Math.random() >= BANKS.mattress.terms.grandma) continue;
      const n = 5 + Math.floor(Math.random() * 11);
      if (!fromPurse(n, 'подарок', 'бабушка на пирожки', r.user_id)) continue;
      db.prepare('UPDATE bank SET deposit = deposit + ? WHERE user_id = ?').run(n, r.user_id);
      await letter(bot, r.user_id, { content: `🛏️👵 Бабушка заглянула под матрас и подложила **${n}** ${COIN} «на пирожки». Кушай хорошо!` });
    }
  }
  for (const h of tickHooks) await h(bot, say).catch((e) => warn(`Банк: ${e.message}`));
  // пари: непринятые за 1 ч и незакрытые за 7 дн. — возврат
  for (const b of db.prepare("SELECT * FROM bets WHERE (status = 'pending' AND ts < ?) OR (status = 'active' AND ts < ?)").all(Date.now() - 3.6e6, Date.now() - 7 * 864e5)) {
    refundBet(b, b.status === 'pending' ? 'никто не принял' : 'не договорились за неделю');
  }
}

/* ============================ пари ============================ */
const betRow = (id, b) => db.prepare('SELECT * FROM bets WHERE id = ?').get(id) || b;
function refundBet(b, why) {
  if (!db.prepare("UPDATE bets SET status = 'refunded', done_ts = ? WHERE id = ? AND status IN ('pending','active')").run(Date.now(), b.id).changes) return false;
  addCoins(b.a, b.amount, `пари #${b.id}: возврат`);
  if (b.status === 'active') addCoins(b.b, b.amount, `пари #${b.id}: возврат`);
  info(`Пари #${b.id} — возврат (${why})`);
  return true;
}
function betView(b, note = '') {
  const A = nameOf(b.a), B = nameOf(b.b);
  const pot = b.amount * 2, fee = Math.ceil(pot * bankCfg().betFee);
  const status = {
    pending: `⏳ Ждём, примет ли **${B}** (1 час)`,
    active: `🔒 Ставки у Клода: **${pot}** ${COIN}. Когда всё решится — оба нажмите, кто победил.${b.vote_a || b.vote_b ? `\nГолоса: ${A} → ${b.vote_a ? voteName(b, b.vote_a) : '…'} · ${B} → ${b.vote_b ? voteName(b, b.vote_b) : '…'}` : ''}`,
    done: b.winner === 'draw' ? '🤝 Ничья — ставки вернулись' : `🏆 Победил(а) **${nameOf(b.winner)}** — забирает **${pot - fee}** ${COIN} (комиссия Клода ${fee})`,
    refunded: '↩️ Пари отменено (или ничья) — ставки вернулись обоим',
    declined: `🙅 ${B} отказался(-ась)`,
  }[b.status];
  const embed = new EmbedBuilder().setColor(b.status === 'done' ? 0xffd34d : b.status === 'active' ? 0x62a8ff : 0x6f655b)
    .setTitle(`🤝 Пари #${b.id}: ${A} vs ${B}`)
    .setDescription(`**«${b.topic}»**\nСтавка: **${b.amount}** ${COIN} с каждого\n\n${status}${note ? `\n\n${note}` : ''}`);
  const comps = [];
  if (b.status === 'pending') {
    comps.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`bet:accept:${b.id}`).setLabel(`Принять (${b.amount})`).setEmoji('🤝').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`bet:decline:${b.id}`).setLabel('Отказаться').setStyle(ButtonStyle.Secondary),
    ));
  } else if (b.status === 'active') {
    comps.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`bet:vote:${b.id}:a`).setLabel(`Победил(а) ${A}`.slice(0, 80)).setEmoji('🏆').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`bet:vote:${b.id}:b`).setLabel(`Победил(а) ${B}`.slice(0, 80)).setEmoji('🏆').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`bet:vote:${b.id}:draw`).setLabel('Ничья / отмена').setEmoji('🤝').setStyle(ButtonStyle.Secondary),
    ));
  }
  return { embeds: [embed], components: comps, allowedMentions: { parse: [] } };
}
const voteName = (b, v) => (v === 'a' ? nameOf(b.a) : v === 'b' ? nameOf(b.b) : 'ничья');

async function bet(it) {
  const to = it.options.getUser('кому');
  const amount = it.options.getInteger('ставка');
  const topic = it.options.getString('на_что').slice(0, 200);
  const uid = it.user.id;
  if (to.bot || to.id === uid) return eph(it, 'Пари — только с живым человеком 🙂');
  const blocked = debtBlock(uid);
  if (blocked) return eph(it, blocked);
  if (amount > bankCfg().betMax) return eph(it, `Максимум ${bankCfg().betMax} ${COIN}`);
  if (!spend(uid, amount, 'пари: ставка')) return eph(it, `Не хватает: у тебя ${wallet(uid).coins} ${COIN}`);
  const id = db.prepare("INSERT INTO bets (a, b, amount, topic, status, channel_id, ts) VALUES (?,?,?,?, 'pending', ?, ?)").run(uid, to.id, amount, topic, it.channelId, Date.now()).lastInsertRowid;
  const b = betRow(id);
  const resp = await it.reply({ content: `<@${to.id}>, тебя вызывают на пари!`, ...betView(b), allowedMentions: { users: [to.id] }, withResponse: true });
  db.prepare('UPDATE bets SET msg_id = ? WHERE id = ?').run(resp.resource?.message?.id || null, id);
}

async function onBetButton(it) {
  const [, action, idStr, vote] = it.customId.split(':');
  const b = betRow(Number(idStr));
  if (!b) return eph(it, 'Пари не найдено');
  const uid = it.user.id;
  if (action === 'accept' || action === 'decline') {
    if (uid !== b.b) return eph(it, 'Это пари не тебе 🙂');
    if (b.status !== 'pending') return eph(it, 'Уже неактуально');
    if (action === 'decline') {
      if (db.prepare("UPDATE bets SET status = 'declined', done_ts = ? WHERE id = ? AND status = 'pending'").run(Date.now(), b.id).changes) addCoins(b.a, b.amount, `пари #${b.id}: возврат`);
      return it.update({ content: '', ...betView(betRow(b.id)) });
    }
    const blocked = debtBlock(uid);
    if (blocked) return eph(it, blocked);
    if (!spend(uid, b.amount, 'пари: ставка')) return eph(it, `Не хватает: нужно ${b.amount}, у тебя ${wallet(uid).coins} ${COIN}`);
    if (!db.prepare("UPDATE bets SET status = 'active', ts = ? WHERE id = ? AND status = 'pending'").run(Date.now(), b.id).changes) {
      addCoins(uid, b.amount, `пари #${b.id}: возврат`);
      return eph(it, 'Уже неактуально');
    }
    return it.update({ content: '', ...betView(betRow(b.id), '✅ Пари принято! Клод держит ставки 🔒') });
  }
  if (action === 'vote') {
    if (uid !== b.a && uid !== b.b) return eph(it, 'Голосуют только участники пари');
    if (b.status !== 'active') return eph(it, 'Пари уже закрыто');
    db.prepare(`UPDATE bets SET ${uid === b.a ? 'vote_a' : 'vote_b'} = ? WHERE id = ?`).run(vote, b.id);
    const nb = betRow(b.id);
    if (nb.vote_a && nb.vote_b) {
      if (nb.vote_a === nb.vote_b) {
        if (nb.vote_a === 'draw') refundBet(nb, 'ничья');
        else if (db.prepare("UPDATE bets SET status = 'done', winner = ?, done_ts = ? WHERE id = ? AND status = 'active'").run(nb.vote_a === 'a' ? nb.a : nb.b, Date.now(), nb.id).changes) {
          const pot = nb.amount * 2, fee = Math.ceil(pot * bankCfg().betFee);
          addCoins(nb.vote_a === 'a' ? nb.a : nb.b, pot - fee, `пари #${nb.id}: выигрыш`);
          toPurse(fee, 'пари', `#${nb.id}`);
        }
        return it.update({ content: '', ...betView(betRow(nb.id)) });
      }
      return it.update({ content: '', ...betView(nb, '🤨 Голоса не совпадают! Договоритесь и переголосуйте. Если за неделю не решите — верну обоим.') });
    }
    return it.update({ content: '', ...betView(nb) });
  }
}

/* ============================ команды ============================ */
export const bankCommands = [
  new SlashCommandBuilder().setName('bank').setDescription('🏦 Банки Клода: счета, карты, срочные вклады, кредиты — восемь банков со своими приколами'),
  new SlashCommandBuilder().setName('bet').setDescription('🤝 Пари с другом: Клод держит ставки, победителя подтверждаете оба')
    .addUserOption((o) => o.setName('кому').setDescription('С кем спорим').setRequired(true))
    .addIntegerOption((o) => o.setName('ставка').setDescription('Сколько монет ставит каждый').setMinValue(5).setMaxValue(100000).setRequired(true))
    .addStringOption((o) => o.setName('на_что').setDescription('О чём спор, например «кто победит в CS»').setRequired(true).setMaxLength(200)),
].map((c) => c.toJSON());

export async function onBankCommand(it) {
  if (it.commandName === 'bank') {
    if (bankCfg().enabled === false) return eph(it, 'Банк закрыт').then(() => true);
    await it.reply(bankView(it.user.id));
  } else if (it.commandName === 'bet') await bet(it);
  else return false;
  return true;
}

export async function onBankComponent(it) {
  const id = it.customId || '';
  const uid = it.user.id;
  if (id.startsWith('bet:')) { await onBetButton(it); return true; }
  if (!id.startsWith('bank:')) return false;
  const c = termsOf(acc(uid));
  if (id === 'bank:sw' && it.isStringSelectMenu()) {
    const msg = switchBank(uid, it.values[0]);
    await it.update(bankView(uid)).catch(() => {});
    await it.followUp({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  if (id === 'bank:terms') { await it.reply(termsView(uid)); return true; }
  if (id === 'bank:score') { await it.reply(scoreView(uid)); return true; }
  if (id === 'bank:topen' && it.isStringSelectMenu()) {
    const d = Number(it.values[0]);
    await it.showModal(amountModal(`bank:tset:${d}`, `📅 Срочный вклад на ${d} дн.`, `Сколько положить? (от ${TERM_MIN})`, `${pct(termRate(uid, d))} в день, у тебя ${wallet(uid).coins}`));
    return true;
  }
  if (id.startsWith('bank:tset:')) { await eph(it, openTerm(uid, Number(id.split(':')[2]), parseN(it))); return true; }
  if (id === 'bank:tclose' && it.isStringSelectMenu()) { await eph(it, closeTerm(uid, Number(it.values[0]))); return true; }
  if (id === 'bank:dep') await it.showModal(amountModal('bank:depset', '📥 Положить на вклад', 'Сколько монет?', `у тебя ${wallet(uid).coins}`));
  else if (id === 'bank:wd') await it.showModal(amountModal('bank:wdset', '📤 Снять со вклада', 'Сколько монет? (0 — всё)', `на вкладе ${accrue(uid).deposit}`));
  else if (id === 'bank:loan') await it.showModal(amountModal('bank:loanset', '💳 Кредит', `Сколько? (до ${loanLimit(uid)})`, `${c.bank.emoji} комиссия ${feeText(c, uid)}, срок ${c.loanDays} дн.`));
  else if (id === 'bank:repay') await eph(it, repay(uid));
  else if (id === 'bank:paydep') await eph(it, payFromDeposit(uid));
  else if (id === 'bank:open') await it.reply(bankView(uid));
  else if (id === 'bank:depset') await eph(it, deposit(uid, parseN(it)));
  else if (id === 'bank:wdset') await eph(it, withdraw(uid, parseN(it)));
  else if (id === 'bank:loanset') await eph(it, takeLoan(uid, parseN(it)));
  else return false;
  return true;
}

/** Строка в системный промпт: Клод знает, кому он дал в долг из своего кошелька и сколько ему должны */
export function bankPrompt(uid) {
  const c = bankCfg();
  if (c.enabled === false) return '';
  const fmt = (ts) => new Date(ts).toLocaleString('ru-RU', { timeZone: tz(), day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const left = (ts) => { const h = (ts - Date.now()) / 3.6e6; return h >= 1 ? `${Math.floor(h)} ч` : `${Math.max(1, Math.round(h * 60))} мин`; };
  let t = `\nТВОИ БАНКИ (/bank): ты владелец ${Object.keys(BANKS).length} банков — ` + Object.values(BANKS).map((b) => `${b.emoji} ${b.name}`).join(', ')
    + `. У каждого свои приколы (у «Фортуны» ставка скачет каждый день, на пиратский бывают набеги, «Ленивец» медленно несёт деньги, в Котобанке комиссия зависит от твоего отношения, швейцарский и «Под матрасом» неприкасаемы для суда и коллекторов, в Необанке кэшбэк ×2). Есть карты (дебетовая, золотая, Black, кредитная, крипто), срочные вклады, кредитный рейтинг 300–850 и твой ЦБ с ключевой ставкой ${pct(keyRate())} в день. Кредиты во всех выдаёшь из своего кошелька и принимаешь вклады; банк меняют в /bank. Должники с просрочкой — счета заморожены, твои коллекторы пишут им в ЛС. Не отрицай, что даёшь в долг, — это правда.`;
  const a = uid && !String(uid).startsWith('panel-') ? db.prepare('SELECT * FROM bank WHERE user_id = ?').get(uid) : null;
  if (a) t += ` Собеседник обслуживается в банке «${BANKS[bankIdOf(a)].name}»${a.deposit && !BANKS[bankIdOf(a)].immune ? `, на вкладе ${a.deposit}` : ''}, кредитный рейтинг ${a.score ?? 600} (${scoreLabel(a.score ?? 600)}).`;
  if (a && courtFrozen(a)) t += ` Его счета арестованы ТВОИМ СУДОМ (дело №${a.court_case}) до ${fmt(a.court_until)}.`;
  if (a?.loan > 0) {
    const od = overdue(a);
    t += ` СОБЕСЕДНИК ДОЛЖЕН ТЕБЕ ${a.loan} монет по кредиту (взял ${a.loan_base || '?'}), `
      + (od ? `срок вышел ${fmt(a.loan_due)} — ПРОСРОЧКА, его счета заморожены.` : `вернуть до ${fmt(a.loan_due)} (осталось ${left(a.loan_due)}).`)
      + ' Вернуть можно в /bank → «Вернуть» (или «Погасить со вклада»). Можешь напомнить, похвалить за честность или по-доброму поторопить — но не прощай долг и не выдумывай другие суммы.';
  } else if (uid) t += ' Собеседник тебе ничего не должен.';
  const others = db.prepare('SELECT user_id, loan, loan_due FROM bank WHERE loan > 0 AND user_id != ? ORDER BY loan DESC LIMIT 5').all(uid || '');
  if (others.length) t += ' Другие должники: ' + others.map((r) => `${nameOf(r.user_id)} — ${r.loan}${Date.now() > r.loan_due ? ' (просрочка)' : ''}`).join(', ') + '.';
  return t;
}

/** Для панели и /profile */
export const bankOf = (uid) => accrue(uid);
export function bankStats() {
  return {
    deposits: db.prepare('SELECT COALESCE(SUM(deposit),0) AS s, COUNT(CASE WHEN deposit > 0 THEN 1 END) AS n FROM bank').get(),
    loans: db.prepare('SELECT COALESCE(SUM(loan),0) AS s, COUNT(CASE WHEN loan > 0 THEN 1 END) AS n, COUNT(CASE WHEN loan > 0 AND loan_due < ? THEN 1 END) AS overdue FROM bank').get(Date.now()),
    bets: db.prepare("SELECT status, COUNT(*) AS n, COALESCE(SUM(amount),0) AS s FROM bets GROUP BY status").all(),
  };
}
