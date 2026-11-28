/**
 * 📈 Фондовый рынок Клода:
 *  /stock — акции игроков. Игрок выходит на IPO (300 монет), и в него можно «вложиться».
 *   Базовая цена растёт от его активности в чате и уровня (пересчёт раз в час, плавно), спрос двигает цену:
 *   цена = база × (1 + 0.002 × акций_в_обращении), покупка/продажа — по интегралу (без арбитража на круге).
 *   Эмитент получает 2% с каждой сделки по своей бумаге, Клод — 1%. Свои акции покупать нельзя (инсайд).
 *  /futures — фьючерсы на крипту: лонг и шорт с плечом 2/5/10. Убыток ≥ 90% маржи — ликвидация.
 */
import { EmbedBuilder, MessageFlags, ActionRowBuilder, ButtonBuilder, ButtonStyle, SlashCommandBuilder } from 'discord.js';
import { db, kv, getUser } from './db.js';
import { wallet, addCoins, spend, COIN, debtBlock } from './economy.js';
import { toPurse, fromPurse } from './purse.js';
import { getLevel } from './levels.js';
import { info, warn } from './logger.js';
import { tickHooks } from './bank.js';
import { COINS, price, fmtP } from './exchange.js';
import { insClaim } from './life.js';

db.exec(`CREATE TABLE IF NOT EXISTS st_list (uid TEXT PRIMARY KEY, ticker TEXT UNIQUE, base REAL, listed INTEGER, fees INTEGER DEFAULT 0, upd INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS st_hold (user_id TEXT, issuer TEXT, qty REAL, cost REAL, PRIMARY KEY (user_id, issuer));
CREATE TABLE IF NOT EXISTS st_px (issuer TEXT, ts INTEGER, p REAL);
CREATE TABLE IF NOT EXISTS fut (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, coin TEXT, dir INTEGER, lev INTEGER, margin INTEGER, p0 REAL, ts INTEGER);`);

const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const eph = (it, content) => it.reply({ content, flags: MessageFlags.Ephemeral });
let BOT = null;
const dm = async (uid, content) => { try { if (BOT?.dm) await BOT.dm(uid, { content }); } catch (e) { warn(`Биржа → ЛС: ${e.message}`); } };
const sgn = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;

/* ============================ 📈 акции игроков ============================ */
const IPO_COST = 300, K = 0.002, ISSUER_FEE = 0.02, HOUSE_FEE = 0.01;
const TR = { а: 'A', б: 'B', в: 'V', г: 'G', д: 'D', е: 'E', ё: 'E', ж: 'Z', з: 'Z', и: 'I', й: 'Y', к: 'K', л: 'L', м: 'M', н: 'N', о: 'O', п: 'P', р: 'R', с: 'S', т: 'T', у: 'U', ф: 'F', х: 'H', ц: 'C', ч: 'C', ш: 'S', щ: 'S', ы: 'Y', э: 'E', ю: 'U', я: 'Y' };
function makeTicker(uid) {
  const raw = [...(nameOf(uid) || 'X').toLowerCase()].map((c) => TR[c] || (/[a-z0-9]/.test(c) ? c.toUpperCase() : '')).join('') || 'PLR';
  let t = raw.slice(0, 4).padEnd(3, 'X');
  for (let i = 2; db.prepare('SELECT 1 FROM st_list WHERE ticker = ?').get(t); i++) t = raw.slice(0, 3) + i;
  return t;
}
/** «Фундаментал»: активность за 7 дней и уровень */
function fundamental(uid) {
  const m = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE author_id = ? AND is_bot = 0 AND created_at >= ?').get(uid, Date.now() - 7 * 864e5).n;
  return 3 + Math.min(400, m) * 0.25 + getLevel(uid).level * 0.6;
}
const listing = (uid) => db.prepare('SELECT * FROM st_list WHERE uid = ?').get(uid);
const float = (issuer) => db.prepare('SELECT COALESCE(SUM(qty), 0) AS q FROM st_hold WHERE issuer = ?').get(issuer).q;
const sPrice = (issuer) => { const l = listing(issuer); return l ? l.base * (1 + K * float(issuer)) : 0; };
/** Стоимость q акций при обращении S: ∫ base(1 + K s) ds */
const area = (base, S, q) => base * (q + (K / 2) * ((S + q) ** 2 - S ** 2));
function qtyFor(base, S, coins) { // решаем base(q + K/2((S+q)²−S²)) = coins
  const a = (K / 2) * base, b = base * (1 + K * S), c = -coins;
  return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
}
const hold = (uid, iss) => db.prepare('SELECT * FROM st_hold WHERE user_id = ? AND issuer = ?').get(uid, iss) || { qty: 0, cost: 0 };
const setHold = (uid, iss, qty, cost) => (qty > 1e-9
  ? db.prepare('INSERT INTO st_hold (user_id, issuer, qty, cost) VALUES (?,?,?,?) ON CONFLICT(user_id, issuer) DO UPDATE SET qty = excluded.qty, cost = excluded.cost').run(uid, iss, qty, cost)
  : db.prepare('DELETE FROM st_hold WHERE user_id = ? AND issuer = ?').run(uid, iss));
const findIssuer = (u) => listing(u) || db.prepare('SELECT * FROM st_list WHERE ticker = ?').get(String(u).toUpperCase());

export function ipo(uid) {
  if (listing(uid)) return `Ты уже на бирже: **$${listing(uid).ticker}**`;
  const b = debtBlock(uid); if (b) return b;
  if (getLevel(uid).level < 2) return 'IPO — со 2 уровня';
  if (!spend(uid, IPO_COST, 'биржа: IPO')) return `Выход на биржу стоит ${IPO_COST} ${COIN}, у тебя ${wallet(uid).coins}`;
  toPurse(IPO_COST, 'биржа', 'IPO', uid);
  const t = makeTicker(uid), base = fundamental(uid);
  db.prepare('INSERT INTO st_list (uid, ticker, base, listed, upd) VALUES (?,?,?,?,?)').run(uid, t, base, Date.now(), Date.now());
  db.prepare('INSERT INTO st_px (issuer, ts, p) VALUES (?,?,?)').run(uid, Date.now(), base);
  info(`📈 IPO: ${nameOf(uid)} → $${t}`);
  return `🔔 **IPO!** Ты на бирже под тикером **$${t}**, стартовая цена **${base.toFixed(2)}** ${COIN}. Чем активнее ты в чате — тем дороже акции. С каждой сделки по $${t} тебе капает 2%.`;
}
export function buyStock(uid, who, coins) {
  const l = findIssuer(who);
  if (!l) return 'Этот человек ещё не вышел на IPO';
  if (l.uid === uid) return '🚫 Покупать свои акции нельзя — это инсайд 🕵️';
  const b = debtBlock(uid); if (b) return b;
  if (coins < 5) return 'Минимум 5 монет';
  if (!spend(uid, coins, `биржа: акции $${l.ticker}`)) return `Не хватает: у тебя ${wallet(uid).coins} ${COIN}`;
  const fi = Math.max(1, Math.floor(coins * ISSUER_FEE)), fh = Math.max(1, Math.ceil(coins * HOUSE_FEE));
  const net = coins - fi - fh, S = float(l.uid), q = qtyFor(l.base, S, net);
  addCoins(l.uid, fi, `биржа: комиссия эмитента $${l.ticker}`);
  toPurse(fh, 'биржа', `акции $${l.ticker}`, uid);
  db.prepare('UPDATE st_list SET fees = fees + ? WHERE uid = ?').run(fi, l.uid);
  const h = hold(uid, l.uid); setHold(uid, l.uid, h.qty + q, h.cost + coins);
  return `🟢 Куплено **${q.toFixed(2)}** акций **$${l.ticker}** (${nameOf(l.uid)}) на ${coins} ${COIN}. Цена теперь **${sPrice(l.uid).toFixed(2)}**`;
}
export function sellStock(uid, who, coins = 0) {
  const l = findIssuer(who);
  if (!l) return 'Нет такой бумаги';
  const h = hold(uid, l.uid);
  if (h.qty <= 1e-9) return `У тебя нет акций $${l.ticker}`;
  const S = float(l.uid);
  let q = h.qty;
  if (coins > 0) { // сколько продать, чтобы получить coins «на руки» (≈, с учётом комиссий)
    const gross = coins / (1 - ISSUER_FEE - HOUSE_FEE);
    let lo = 0, hi = h.qty;
    for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (area(l.base, S - m, m) < gross) lo = m; else hi = m; }
    q = hi;
  }
  const gross = area(l.base, S - q, q);
  const fi = Math.floor(gross * ISSUER_FEE), fh = Math.ceil(gross * HOUSE_FEE), net = Math.max(0, Math.floor(gross - fi - fh));
  setHold(uid, l.uid, h.qty - q, h.cost * (1 - q / h.qty));
  if (fi) { addCoins(l.uid, fi, `биржа: комиссия эмитента $${l.ticker}`); db.prepare('UPDATE st_list SET fees = fees + ? WHERE uid = ?').run(fi, l.uid); }
  addCoins(uid, net, `биржа: продажа $${l.ticker}`);
  toPurse(fh, 'биржа', `акции $${l.ticker}`, uid);
  return `🔴 Продано **${q.toFixed(2)}** $${l.ticker} → **${net}** ${COIN}. Цена теперь **${sPrice(l.uid).toFixed(2)}**`;
}
const BARS = '▁▂▃▄▅▆▇█';
function spark(iss) {
  const ps = db.prepare('SELECT p FROM st_px WHERE issuer = ? AND ts >= ? ORDER BY ts').all(iss, Date.now() - 3 * 864e5).map((r) => r.p);
  ps.push(sPrice(iss));
  const lo = Math.min(...ps), hi = Math.max(...ps);
  return ps.slice(-16).map((p) => BARS[hi - lo < 1e-9 ? 3 : Math.round(((p - lo) / (hi - lo)) * 7)]).join('');
}
function ch24(iss) {
  const r = db.prepare('SELECT p FROM st_px WHERE issuer = ? AND ts <= ? ORDER BY ts DESC LIMIT 1').get(iss, Date.now() - 864e5)
    || db.prepare('SELECT p FROM st_px WHERE issuer = ? ORDER BY ts LIMIT 1').get(iss);
  return r ? sPrice(iss) / r.p - 1 : 0;
}
function marketView() {
  const ls = db.prepare('SELECT * FROM st_list').all().map((l) => ({ ...l, p: sPrice(l.uid) })).sort((a, b) => b.p - a.p);
  const e = new EmbedBuilder().setColor(0x2fa36b).setTitle('📈 Фондовая биржа Клода — акции игроков')
    .setDescription(ls.length ? ls.slice(0, 20).map((l, i) => `${i + 1}. **$${l.ticker}** ${nameOf(l.uid)} — **${l.p.toFixed(2)}** ${COIN} ${ch24(l.uid) >= 0 ? '🟢' : '🔴'} ${sgn(ch24(l.uid))} \`${spark(l.uid)}\``).join('\n')
      : 'Пока никто не вышел на IPO. Будь первым: `/stock ipo` 🔔')
    .setFooter({ text: 'Цена = активность в чате × спрос. Эмитенту 2% с каждой сделки. /stock купить @кто сумма' });
  return { embeds: [e] };
}
function portfolio(uid) {
  const hs = db.prepare('SELECT * FROM st_hold WHERE user_id = ?').all(uid);
  const l = listing(uid);
  let total = 0, cost = 0;
  const lines = hs.map((h) => {
    const L = listing(h.issuer), S = float(h.issuer), v = area(L.base, S - h.qty, h.qty) * (1 - ISSUER_FEE - HOUSE_FEE);
    total += v; cost += h.cost;
    return `**$${L.ticker}** ${nameOf(h.issuer)} · ${h.qty.toFixed(2)} шт. ≈ **${Math.floor(v)}** ${COIN} (${sgn(v / h.cost - 1)})`;
  });
  const futs = db.prepare('SELECT * FROM fut WHERE user_id = ?').all(uid);
  const e = new EmbedBuilder().setColor(0x2fa36b).setTitle('💼 Мой портфель')
    .setDescription((lines.join('\n') || 'Акций нет.') + (hs.length ? `\n\nИтого ≈ **${Math.floor(total)}** ${COIN} · ${sgn(total / Math.max(1, cost) - 1)}` : ''))
    .addFields(
      ...(l ? [{ name: `🔔 Мой тикер $${l.ticker}`, value: `Цена **${sPrice(uid).toFixed(2)}** · в обращении ${float(uid).toFixed(1)} шт. · заработано на комиссиях **${l.fees}** ${COIN}`, inline: false }] : []),
      ...(futs.length ? [{ name: '📉📈 Фьючерсы', value: futs.map(futLine).join('\n'), inline: false }] : []),
    );
  return { embeds: [e], flags: MessageFlags.Ephemeral };
}
/** Раз в час: база плавно тянется к «фундаменталу», пишем историю цены */
function stocksHourly() {
  for (const l of db.prepare('SELECT * FROM st_list WHERE upd < ?').all(Date.now() - 3.6e6)) {
    const base = l.base * 0.85 + fundamental(l.uid) * 0.15;
    db.prepare('UPDATE st_list SET base = ?, upd = ? WHERE uid = ?').run(base, Date.now(), l.uid);
    db.prepare('INSERT INTO st_px (issuer, ts, p) VALUES (?,?,?)').run(l.uid, Date.now(), sPrice(l.uid));
  }
  db.prepare('DELETE FROM st_px WHERE ts < ?').run(Date.now() - 14 * 864e5);
}

/* ============================ 📉📈 фьючерсы ============================ */
const LEVS = [2, 5, 10], FUT_FEE = 0.005, LIQ = 0.9;
const pnl = (f) => Math.round(f.margin * f.lev * (price(f.coin) / f.p0 - 1) * f.dir);
const liqPrice = (f) => f.p0 * (1 - (LIQ / f.lev) * f.dir);
function futLine(f) {
  const p = pnl(f);
  return `#${f.id} ${f.dir > 0 ? '📈 ЛОНГ' : '📉 ШОРТ'} **${f.coin}** ×${f.lev} · маржа ${f.margin} · вход ${fmtP(f.p0)} → ${fmtP(price(f.coin))} · **${p >= 0 ? '+' : ''}${p}** ${COIN} · ликвидация ${fmtP(liqPrice(f))}`;
}
export function openFut(uid, coin, dir, lev, margin) {
  if (!COINS[coin]) return 'Нет такой монеты';
  if (!LEVS.includes(lev)) return 'Плечо: 2, 5 или 10';
  const b = debtBlock(uid); if (b) return b;
  if (margin < 10 || margin > 1000) return 'Маржа — от 10 до 1000 монет';
  if (db.prepare('SELECT COUNT(*) AS n FROM fut WHERE user_id = ?').get(uid).n >= 3) return 'Не больше трёх открытых позиций';
  const fee = Math.max(1, Math.ceil(margin * lev * FUT_FEE));
  if (!spend(uid, margin + fee, `биржа: фьючерс ${coin}`)) return `Нужно ${margin + fee} ${COIN} (маржа + комиссия ${fee}), у тебя ${wallet(uid).coins}`;
  toPurse(fee, 'биржа', `фьючерс ${coin}: комиссия`, uid);
  toPurse(margin, 'биржа', `фьючерс ${coin}: маржа`, uid);
  const id = db.prepare('INSERT INTO fut (user_id, coin, dir, lev, margin, p0, ts) VALUES (?,?,?,?,?,?,?)').run(uid, coin, dir, lev, margin, price(coin), Date.now()).lastInsertRowid;
  const f = db.prepare('SELECT * FROM fut WHERE id = ?').get(id);
  return `${dir > 0 ? '📈 Лонг' : '📉 Шорт'} открыт: **${coin}** ×${lev}, маржа ${margin}, вход ${fmtP(f.p0)}. Ликвидация при ${fmtP(liqPrice(f))}. Комиссия ${fee}.`;
}
export function closeFut(uid, id) {
  const f = db.prepare('SELECT * FROM fut WHERE id = ? AND user_id = ?').get(id, uid);
  if (!f) return 'Позиция не найдена';
  const p = pnl(f), back = Math.max(0, f.margin + p);
  db.prepare('DELETE FROM fut WHERE id = ?').run(id);
  if (back > 0) { if (!fromPurse(back, 'биржа', `фьючерс ${f.coin}: закрытие`, uid)) warn('Фьючерс: в кошельке Клода не хватило, начисляю'); addCoins(uid, back, `биржа: фьючерс ${f.coin} закрыт`); }
  return `✅ Позиция #${id} закрыта: ${p >= 0 ? '+' : ''}${p} ${COIN}, на кошелёк **${back}** ${COIN}`;
}
async function futTick() {
  for (const f of db.prepare('SELECT * FROM fut').all()) {
    if (pnl(f) > -LIQ * f.margin) continue;
    db.prepare('DELETE FROM fut WHERE id = ?').run(f.id);
    kv.set(`stat:liq:${f.user_id}`, (kv.get(`stat:liq:${f.user_id}`) || 0) + 1);
    info(`💥 Ликвидация ${nameOf(f.user_id)}: ${f.coin} ×${f.lev}, маржа ${f.margin}`);
    const comp = insClaim(f.user_id, 'crypto', Math.floor(f.margin * 0.4), `ликвидация фьючерса ${f.coin}`);
    await dm(f.user_id, `💥 **Ликвидация!** ${f.dir > 0 ? 'Лонг' : 'Шорт'} ${f.coin} ×${f.lev} — цена дошла до ${fmtP(price(f.coin))}, маржа **${f.margin}** ${COIN} сгорела.${comp ? ` Крипто-страховка вернула ${comp} 🛡️` : ''}`);
  }
}

/* ============================ команды ============================ */
const coinChoices = Object.keys(COINS).map((id) => ({ name: `${id} — ${COINS[id].name}`, value: id }));
export const stockCommands = [
  new SlashCommandBuilder().setName('stock').setDescription('📈 Акции игроков: вложись в друга, выйди на IPO')
    .addSubcommand((s) => s.setName('рынок').setDescription('Котировки всех игроков'))
    .addSubcommand((s) => s.setName('портфель').setDescription('Мои акции, мой тикер и фьючерсы'))
    .addSubcommand((s) => s.setName('ipo').setDescription(`Выйти на биржу (${IPO_COST} монет): тебе 2% с каждой сделки`))
    .addSubcommand((s) => s.setName('купить').setDescription('Купить акции игрока')
      .addUserOption((o) => o.setName('кто').setDescription('Чьи акции').setRequired(true))
      .addIntegerOption((o) => o.setName('сумма').setDescription('На сколько монет').setRequired(true).setMinValue(5).setMaxValue(5000)))
    .addSubcommand((s) => s.setName('продать').setDescription('Продать акции игрока')
      .addUserOption((o) => o.setName('кто').setDescription('Чьи акции').setRequired(true))
      .addIntegerOption((o) => o.setName('сумма').setDescription('Сколько монет получить (пусто — всё)').setRequired(false).setMinValue(1))),
].map((c) => c.toJSON());

/** Фьючерсы живут внутри /crypto как группа «фьючерсы» (features.js добавляет её к /crypto) */
const futuresBuilder = new SlashCommandBuilder().setName('futures').setDescription('📉📈 Фьючерсы на крипту: лонг/шорт с плечом')
    .addSubcommand((s) => s.setName('открыть').setDescription('Открыть позицию')
      .addStringOption((o) => o.setName('монета').setDescription('Монета').setRequired(true).addChoices(...coinChoices))
      .addStringOption((o) => o.setName('направление').setDescription('Рост или падение').setRequired(true).addChoices({ name: '📈 Лонг (на рост)', value: 'long' }, { name: '📉 Шорт (на падение)', value: 'short' }))
      .addIntegerOption((o) => o.setName('плечо').setDescription('Плечо').setRequired(true).addChoices(...LEVS.map((l) => ({ name: `×${l}`, value: l }))))
      .addIntegerOption((o) => o.setName('маржа').setDescription('Сколько монет залога').setRequired(true).setMinValue(10).setMaxValue(1000)))
    .addSubcommand((s) => s.setName('позиции').setDescription('Мои позиции и закрытие'));
export const futuresGroupJson = { type: 2, name: 'фьючерсы', description: '📉📈 Фьючерсы: лонг и шорт с плечом', options: futuresBuilder.toJSON().options };

function futView(uid) {
  const fs = db.prepare('SELECT * FROM fut WHERE user_id = ?').all(uid);
  return { flags: MessageFlags.Ephemeral, content: fs.length ? `📉📈 **Твои позиции**\n${fs.map(futLine).join('\n')}` : 'Открытых позиций нет. `/crypto фьючерсы открыть`',
    components: fs.length ? [new ActionRowBuilder().addComponents(fs.map((f) => new ButtonBuilder().setCustomId(`fut:close:${f.id}`).setLabel(`Закрыть #${f.id}`).setStyle(ButtonStyle.Danger)))] : [] };
}
export async function onStockCommand(it) {
  const uid = it.user.id;
  if (it.commandName === 'stock') {
    const sub = it.options.getSubcommand(false);
    if (sub === 'портфель') await it.reply(portfolio(uid));
    else if (sub === 'ipo') await eph(it, ipo(uid));
    else if (sub === 'купить') await eph(it, buyStock(uid, it.options.getUser('кто').id, it.options.getInteger('сумма')));
    else if (sub === 'продать') await eph(it, sellStock(uid, it.options.getUser('кто').id, it.options.getInteger('сумма') || 0));
    else await it.reply(marketView());
    return true;
  }
  if (it.commandName === 'futures' || (it.commandName === 'crypto' && it.options.getSubcommandGroup(false) === 'фьючерсы')) {
    if (it.options.getSubcommand(false) === 'открыть') await eph(it, openFut(uid, it.options.getString('монета'), it.options.getString('направление') === 'short' ? -1 : 1, it.options.getInteger('плечо'), it.options.getInteger('маржа')));
    else await it.reply(futView(uid));
    return true;
  }
  return false;
}
export async function onStockComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('fut:')) return false;
  const m = closeFut(it.user.id, Number(id.split(':')[2]));
  await it.update(futView(it.user.id));
  await it.followUp({ content: m, flags: MessageFlags.Ephemeral });
  return true;
}
tickHooks.push(async (bot) => { BOT = bot; await futTick(); if (Date.now() - (kv.get('st:hourly') || 0) > 6e5) { kv.set('st:hourly', Date.now()); stocksHourly(); } });

export function stocksPrompt(uid) {
  const l = uid && listing(uid);
  const top = db.prepare('SELECT * FROM st_list').all().map((x) => ({ ...x, p: sPrice(x.uid) })).sort((a, b) => b.p - a.p).slice(0, 3);
  return (top.length ? ` Фондовая биржа (акции игроков): ${top.map((x) => `$${x.ticker} ${nameOf(x.uid)} ${x.p.toFixed(1)}`).join(', ')}.` : '') + (l ? ` У собеседника свой тикер $${l.ticker}.` : '');
}
export const __t = { area, qtyFor, sPrice, float, pnl, liqPrice, futTick, stocksHourly, fundamental };
