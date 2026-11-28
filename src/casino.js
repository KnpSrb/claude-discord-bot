/**
 * 🎰 Казино Клода на пиксель-монеты (только игровая валюта, купить её за деньги нельзя).
 *  /slots машина ставка — три автомата (фрукты с джекпотом, сокровища, Клод), результат — анимированная GIF
 *  /wheel ставка       — колесо фортуны
 *  /coinflip сторона ставка — монетка ×1.9
 *  /lottery            — лотерея, розыгрыш каждый день в 20:00
 *  /economy            — состояние экономики
 * Каждая ставка пишется в casino_log — по нему панель считает реальную отдачу и прибыль/убыток людей.
 */
import { SlashCommandBuilder, EmbedBuilder, MessageFlags, AttachmentBuilder } from 'discord.js';
import { db, getUser, kv } from './db.js';
import { getSettings } from './settings.js';
import { wallet, addCoins, spend, COIN, debtBlock } from './economy.js';
import { bump } from './levels.js';
import { local } from './time.js';
import { spriteGifPath } from './sprites.js';
import {
  MACHINES, evaluate, spinReels, exactRtp, WHEEL, spinWheel, wheelRtp, COIN_MULT, flipCoin, coinRtp,
  renderSlotGif, renderWheelGif, renderCoinGif, JACKPOT,
} from './slots.js';
import { info, warn } from './logger.js';

db.exec(`
CREATE TABLE IF NOT EXISTS lottery (draw TEXT, user_id TEXT, tickets INTEGER, PRIMARY KEY (draw, user_id));
CREATE TABLE IF NOT EXISTS lottery_history (draw TEXT PRIMARY KEY, winner TEXT, prize INTEGER, tickets INTEGER, players INTEGER, pot INTEGER, ts INTEGER);
CREATE TABLE IF NOT EXISTS casino_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, user_id TEXT, game TEXT, bet INTEGER, win INTEGER, result TEXT);
CREATE INDEX IF NOT EXISTS idx_casino_user ON casino_log(user_id);
CREATE INDEX IF NOT EXISTS idx_casino_ts ON casino_log(ts);
CREATE TABLE IF NOT EXISTS econ_snapshot (day TEXT PRIMARY KEY, supply INTEGER, wallets INTEGER, gini REAL, median INTEGER, broke INTEGER, jackpot INTEGER, ts INTEGER);
CREATE INDEX IF NOT EXISTS idx_coinlog_ts ON coin_log(ts);
`);

import { toPurse, purseCfg } from './purse.js';
import { useCharge } from './buffs.js';
import { hooks } from './hooks.js';

export const casinoCfg = () => ({
  slots: true, minBet: 5, maxBet: 200, spinsPerDay: 40,
  lottery: true, ticket: 20, maxTickets: 10, drawHour: 20, bonus: 50,
  ...(getSettings().casino || {}),
});
const nameOf = (id) => getUser(id)?.display_name || 'кто-то';

/* =================== общее для автоматов =================== */
const JACKPOT_SEED = JACKPOT.seed;
// банк хранится дробным (3% от ставки 10 = 0,3 монеты), показывается и выплачивается целым
export const jackpot = () => Math.floor(kv.get('slotsJackpot') ?? JACKPOT_SEED);
const jackpotRaw = () => kv.get('slotsJackpot') ?? JACKPOT_SEED;
export const playsToday = (id) => kv.get(`spins:${id}:${local().key}`) || 0;

/** Внешние проверки перед ставкой (например, просроченный кредит). Функция (userId) → текст отказа или null */
export const betGuards = [];

/** Проверки + списание ставки. Возвращает текст отказа или null */
export function takeBet(it, bet) {
  const c = casinoCfg();
  if (!c.slots) return 'Казино выключено 🙃';
  for (const g of betGuards) { const m = g(it.user.id); if (m) return m; }
  const debt = debtBlock(it.user.id);
  if (debt) return debt;
  if (bet < c.minBet || bet > c.maxBet) return `Ставка от ${c.minBet} до ${c.maxBet} ${COIN}`;
  const used = playsToday(it.user.id);
  if (used >= c.spinsPerDay) return `🎰 На сегодня всё: ${c.spinsPerDay} игр в день. Автоматы отдыхают до завтра — и ты отдохни 🙂`;
  if (!spend(it.user.id, bet, 'казино: ставка')) return `Не хватает: ставка ${bet}, у тебя ${wallet(it.user.id).coins} ${COIN}`;
  kv.set(`spins:${it.user.id}:${local().key}`, used + 1);
  return null;
}

/** Начислить результат. win < 0 — штраф: забираем ещё столько, сколько есть (ниже нуля баланс не уходит). Возвращает фактический win */
export function settle(it, game, bet, win, result) {
  if (win > 0) addCoins(it.user.id, win, `казино: выигрыш (${game})`);
  if (win < 0) {
    const take = Math.min(-win, wallet(it.user.id).coins);
    if (take > 0) addCoins(it.user.id, -take, `казино: штраф (${game})`);
    win = -take;
  }
  // страховка из зелья: возвращает половину проигрыша
  if (bet - win > 0 && useCharge(it.user.id, 'shield')) {
    const back = Math.floor((bet - Math.max(win, 0)) / 2);
    if (back) { addCoins(it.user.id, back, `казино: страховка (${game})`); win += back; result += ` · 🛡️ страховка +${back}`; }
  }
  db.prepare('INSERT INTO casino_log (ts, user_id, game, bet, win, result) VALUES (?,?,?,?,?,?)').run(Date.now(), it.user.id, game, bet, win, result);
  hooks.casinoSettled?.(it.user.id, game, bet, win, it);
  if (bet - win > 0) toPurse((bet - win) * purseCfg().casinoShare, 'казино', game, it.user.id); // доля проигрыша — Клоду
  bump(it.user.id, 'casino_plays');
  if (win > bet) bump(it.user.id, 'casino_wins');
  if (win < 0) bump(it.user.id, 'casino_penalties');
  return win;
}

async function sendGif(it, gif, text) {
  const me = it.member?.displayName || it.user.username;
  await it.editReply({
    content: `${text}\n-# ${me} · баланс: **${wallet(it.user.id).coins}** ${COIN} · игр сегодня: ${playsToday(it.user.id)}/${casinoCfg().spinsPerDay}`,
    files: [new AttachmentBuilder(gif, { name: 'casino.gif' })],
    allowedMentions: { parse: [] },
  });
}

/* =================== /slots =================== */
async function slots(it) {
  const machine = it.options.getString('автомат') || 'fruits';
  const bet = it.options.getInteger('ставка') || 10;
  const m = MACHINES[machine];
  const no = takeBet(it, bet);
  if (no) return it.reply({ content: no, flags: MessageFlags.Ephemeral });
  await it.deferReply();
  if (m.jackpot) kv.set('slotsJackpot', jackpotRaw() + bet * JACKPOT.share);
  const reels = spinReels(machine);
  const r = evaluate(machine, reels);
  let win = 0, label = 'МИМО';
  if (r.kind === 'jackpot') { win = jackpot(); kv.set('slotsJackpot', JACKPOT_SEED); label = 'ДЖЕКПОТ!!!'; }
  else if (r.kind === 'three') { win = Math.round(bet * r.mult); label = `ТРИ В РЯД X${r.mult}`; }
  else if (r.kind === 'two') { win = Math.round(bet * r.mult); label = `ПАРА X${String(r.mult).replace('.', ',')}`; }
  else if (r.kind === 'bomb') { win = Math.round(bet * r.mult); label = r.mult <= -3 ? 'ТРИ ЧЕРЕПА! ШТРАФ' : 'ДВА ЧЕРЕПА! ШТРАФ'; }
  win = settle(it, `slots:${machine}`, bet, win, reels.join(','));
  const gif = renderSlotGif(machine, reels, { bet, win, label, jackpotValue: m.jackpot ? jackpot() : null });
  const emo = reels.map((id) => m.symbols.find((s) => s.id === id).e).join(' ');
  const text = win < 0 ? `💀 ${emo} — **штраф!** Сгорела ставка и ещё ${-win}: всего **−${bet - win}** ${COIN}` : r.kind === 'jackpot' ? `💥 **ДЖЕКПОТ!** ${emo} — **+${win}** ${COIN}` : win > bet ? `🎉 ${emo} — выигрыш **+${win - bet}** ${COIN}` : win === bet ? `😐 ${emo} — при своих` : win > 0 ? `😕 ${emo} — вернулось ${win} из ${bet}` : `💨 ${emo} — мимо, −${bet} ${COIN}`;
  await sendGif(it, gif, `**${m.name}** · ставка ${bet}\n${text}`);
  if (r.kind === 'jackpot') {
    info(`🎰 ДЖЕКПОТ у ${it.user.username}: ${win}`);
    it.channel?.send({ content: `💥🎰 **${it.member?.displayName || it.user.username}** сорвал(а) ДЖЕКПОТ — **${win}** ${COIN}!!!`, allowedMentions: { parse: [] } }).catch(() => {});
  }
}

/* =================== /wheel =================== */
async function wheel(it) {
  const bet = it.options.getInteger('ставка') || 10;
  const no = takeBet(it, bet);
  if (no) return it.reply({ content: no, flags: MessageFlags.Ephemeral });
  await it.deferReply();
  const idx = spinWheel();
  const mult = WHEEL[idx].m;
  const win = settle(it, 'wheel', bet, Math.round(bet * mult), `x${mult}`);
  const gif = renderWheelGif(idx, { bet, win });
  await sendGif(it, gif, `🎡 **Колесо фортуны** · ставка ${bet}\n${mult < 0 ? `💀 ×${mult} — **штраф!** Всего **−${bet - win}** ${COIN}` : mult === 0 ? `💨 ×0 — −${bet} ${COIN}` : win > bet ? `🎉 ×${mult} — выигрыш **+${win - bet}** ${COIN}` : win === bet ? '😐 ×1 — при своих' : `😕 ×${mult} — вернулось ${win}`}`);
}

/* =================== /coinflip =================== */
async function coinflip(it) {
  const choice = it.options.getString('сторона');
  const bet = it.options.getInteger('ставка') || 10;
  const no = takeBet(it, bet);
  if (no) return it.reply({ content: no, flags: MessageFlags.Ephemeral });
  await it.deferReply();
  const side = flipCoin();
  const win = settle(it, 'coinflip', bet, side === 'edge' ? -bet : side === choice ? Math.round(bet * COIN_MULT) : 0, `${choice}->${side}`);
  const gif = renderCoinGif(side, { bet, win, choice });
  await sendGif(it, gif, `🪙 **Монетка** · ставка ${bet} на ${choice === 'heads' ? 'орла' : 'решку'}\n${side === 'edge' ? `😱 Монета встала **на ребро** — штраф! Всего **−${bet - win}** ${COIN}` : win ? `🎉 Угадал(а)! **+${win - bet}** ${COIN}` : `💨 Не угадал(а) — −${bet} ${COIN}`}`);
}

/* =================== лотерея =================== */
function drawKey(ts = Date.now()) {
  const l = local(ts);
  return l.h >= casinoCfg().drawHour ? local(ts + 864e5).key : l.key; // после розыгрыша — в завтрашний тираж
}
const lotteryRows = (key) => db.prepare('SELECT * FROM lottery WHERE draw = ? ORDER BY tickets DESC').all(key);
const pot = (rows) => rows.reduce((a, r) => a + r.tickets, 0) * casinoCfg().ticket + casinoCfg().bonus;
export const currentLottery = () => { const key = drawKey(); const rows = lotteryRows(key); return { key, rows, pot: pot(rows) }; };

async function lottery(it) {
  const c = casinoCfg();
  if (!c.lottery) return it.reply({ content: 'Лотерея выключена 🙃', flags: MessageFlags.Ephemeral });
  const want = it.options.getInteger('билеты') || 0;
  const key = drawKey();
  let rows = lotteryRows(key);
  const mine = rows.find((r) => r.user_id === it.user.id)?.tickets || 0;
  if (want) {
    const n = Math.min(want, c.maxTickets - mine);
    if (n <= 0) return it.reply({ content: `У тебя уже максимум — ${c.maxTickets} билетов на этот тираж`, flags: MessageFlags.Ephemeral });
    if (!spend(it.user.id, n * c.ticket, `лотерея: ${n} бил.`)) return it.reply({ content: `Не хватает: ${n} бил. = ${n * c.ticket} ${COIN}, у тебя ${wallet(it.user.id).coins}`, flags: MessageFlags.Ephemeral });
    db.prepare('INSERT INTO lottery (draw, user_id, tickets) VALUES (?,?,?) ON CONFLICT(draw, user_id) DO UPDATE SET tickets = tickets + excluded.tickets').run(key, it.user.id, n);
    rows = lotteryRows(key);
  }
  const total = rows.reduce((a, r) => a + r.tickets, 0);
  const myNow = rows.find((r) => r.user_id === it.user.id)?.tickets || 0;
  const last = db.prepare('SELECT * FROM lottery_history ORDER BY ts DESC LIMIT 1').get();
  const embed = new EmbedBuilder().setColor(0x5ed38a).setTitle(want ? `🎟️ Куплено билетов: ${myNow - mine}` : '🎟️ Лотерея Клода')
    .setDescription(`Банк: **${pot(rows)}** ${COIN} (победитель забирает **${Math.floor(pot(rows) * 0.9)}**)\nРозыгрыш: **${key === local().key ? 'сегодня' : 'завтра'} в ${c.drawHour}:00** · билет ${c.ticket} ${COIN}, максимум ${c.maxTickets}\n\nТвои билеты: **${myNow}** · шанс: **${total ? Math.round((myNow / total) * 100) : 0}%**`)
    .addFields({ name: `Участники (${rows.length})`, value: rows.map((r) => `• ${nameOf(r.user_id)} — ${r.tickets} 🎟️`).join('\n').slice(0, 1000) || 'пока никого — будь первым: `/lottery билеты:1`' });
  if (last) embed.setFooter({ text: `Прошлый тираж: ${nameOf(last.winner)} выиграл(а) ${last.prize}` });
  await it.reply({ embeds: [embed], allowedMentions: { parse: [] }, ...(want ? {} : { flags: MessageFlags.Ephemeral }) });
}

export async function lotteryTick(bot, mainChannelId) {
  const c = casinoCfg();
  if (!c.lottery || !bot?.isReady()) return;
  const l = local();
  if (l.h < c.drawHour || kv.get('lotteryDone') === l.key) return;
  kv.set('lotteryDone', l.key);
  const rows = lotteryRows(l.key);
  if (!rows.length) return;
  const ch = mainChannelId();
  if (rows.length < 2) {
    for (const r of rows) addCoins(r.user_id, r.tickets * c.ticket, 'лотерея: возврат');
    db.prepare('DELETE FROM lottery WHERE draw = ?').run(l.key);
    if (ch) await bot.send(ch, { content: `🎟️ Лотерея не состоялась — нужно хотя бы 2 участника. ${nameOf(rows[0].user_id)}, билеты вернул.`, allowedMentions: { parse: [] } }).catch(() => {});
    return;
  }
  const total = rows.reduce((a, r) => a + r.tickets, 0);
  let x = Math.random() * total;
  const win = rows.find((r) => (x -= r.tickets) < 0) || rows[0];
  const p = pot(rows);
  const prize = Math.floor(p * 0.9);
  addCoins(win.user_id, prize, 'лотерея: выигрыш');
  bump(win.user_id, 'lottery_wins');
  db.prepare('INSERT OR REPLACE INTO lottery_history (draw, winner, prize, tickets, players, pot, ts) VALUES (?,?,?,?,?,?,?)').run(l.key, win.user_id, prize, total, rows.length, p, Date.now());
  info(`🎟️ Лотерея ${l.key}: ${nameOf(win.user_id)} выиграл ${prize} (${total} билетов, ${rows.length} чел.)`);
  if (ch) {
    await bot.send(ch, {
      content: `<@${win.user_id}>`,
      embeds: [new EmbedBuilder().setColor(0x5ed38a).setTitle('🎟️ Розыгрыш лотереи!')
        .setDescription(`Билетов: **${total}** от **${rows.length}** участников\n\n🏆 Победитель: **${nameOf(win.user_id)}** (${win.tickets} 🎟️, шанс был ${Math.round((win.tickets / total) * 100)}%)\nВыигрыш: **${prize}** ${COIN}\n\nСледующий тираж — завтра в ${c.drawHour}:00 · \`/lottery\``)
        .setThumbnail('attachment://claude-party.gif')],
      files: [new AttachmentBuilder(spriteGifPath('party'), { name: 'claude-party.gif' })],
      allowedMentions: { users: [win.user_id] },
    }).catch((e) => warn(`Лотерея: ${e.message}`));
  }
}

/* =================== статистика экономики =================== */
export function gini(values) {
  const v = [...values].sort((a, b) => a - b), n = v.length, s = v.reduce((a, b) => a + b, 0);
  if (!n || !s) return 0;
  return v.reduce((a, x, i) => a + (2 * (i + 1) - n - 1) * x, 0) / (n * s);
}
export const categoryOf = `CASE
  WHEN reason LIKE 'перевод%' THEN 'переводы' WHEN reason = 'сообщения' THEN 'сообщения' WHEN reason = 'daily' THEN 'daily'
  WHEN reason LIKE 'магазин%' OR reason IN ('печенька','цвет ника') OR reason LIKE 'прожарка%' OR reason LIKE 'возврат: прожарка%' THEN 'магазин'
  WHEN reason LIKE 'казино%' OR reason LIKE 'слоты%' THEN 'казино' WHEN reason LIKE 'лотерея%' THEN 'лотерея'
  WHEN reason IN ('/quiz','/guess','wordle') THEN 'игры' WHEN reason LIKE 'адвент%' THEN 'адвент'
  WHEN reason LIKE 'секретная ачивка%' THEN 'ачивки' WHEN reason IN ('стена славы','автоцитата') THEN 'звёзды и цитаты'
  WHEN reason = 'день рождения' THEN 'дни рождения' WHEN reason LIKE 'рыбалка%' THEN 'рыбалка' WHEN reason LIKE 'рынок%' THEN 'рынок'
  WHEN reason LIKE 'банк%' THEN 'банк' WHEN reason LIKE 'покер%' THEN 'покер' WHEN reason LIKE 'пари%' THEN 'пари' WHEN reason LIKE 'мафия%' THEN 'игры'
  WHEN reason LIKE 'хэллоуин%' OR reason = 'валентинка' THEN 'праздники' ELSE 'прочее' END`;

export function economyStats(days = 7) {
  const since = Date.now() - days * 864e5;
  const w = db.prepare("SELECT w.coins FROM wallet w JOIN users u ON u.id = w.user_id WHERE u.ignored = 0 AND u.id NOT LIKE 'panel-%'").all().map((r) => r.coins);
  const flows = db.prepare(`SELECT ${categoryOf} AS k, SUM(CASE WHEN delta > 0 THEN delta ELSE 0 END) AS inn, SUM(CASE WHEN delta < 0 THEN -delta ELSE 0 END) AS out
    FROM coin_log WHERE ts >= ? GROUP BY k ORDER BY (inn + out) DESC`).all(since);
  const sorted = [...w].sort((a, b) => a - b);
  const supply = w.reduce((a, b) => a + b, 0);
  return {
    supply, wallets: w.length, gini: gini(w), median: sorted[Math.floor(sorted.length / 2)] || 0,
    topShare: w.length ? Math.max(...w) / Math.max(1, supply) : 0, broke: w.filter((x) => x < 30).length, flows, jackpot: jackpot(),
  };
}

/** Теория и практика по каждой игре */
export function casinoStats(days = 3650) {
  const since = Date.now() - days * 864e5;
  const theory = {
    ...Object.fromEntries(Object.keys(MACHINES).map((k) => [`slots:${k}`, { name: MACHINES[k].name, ...exactRtp(k) }])),
    wheel: { name: '🎡 Колесо', ...wheelRtp() },
    coinflip: { name: '🪙 Монетка', ...coinRtp() },
    blackjack: { name: '🃏 Блэкджек', rtp: 0.985, pWin: 0.43, pProfit: 0.43, pPenalty: 0, rtpNote: 'при правильной игре; новички теряют больше' },
    mines: { name: '💣 Мины', rtp: 0.95, pWin: null, pProfit: null, pPenalty: 0, rtpNote: 'при любой стратегии' },
    crash: { name: '🚀 Краш', rtp: 0.94, pWin: null, pProfit: null, pPenalty: 0, rtpNote: 'при любой цели вывода' },
  };
  if (theory['slots:fruits']) theory['slots:fruits'].rtpNote = 'без джекпота; с ним — около +6%';
  const real = db.prepare(`SELECT game, COUNT(*) AS plays, SUM(bet) AS bets, SUM(win) AS wins, MAX(win) AS best, SUM(CASE WHEN win < 0 THEN 1 ELSE 0 END) AS penalties,
      SUM(CASE WHEN win > bet THEN 1 ELSE 0 END) AS profitPlays, COUNT(DISTINCT user_id) AS players
    FROM casino_log WHERE ts >= ? GROUP BY game`).all(since);
  return Object.entries(theory).map(([game, t]) => {
    const r = real.find((x) => x.game === game) || { plays: 0, bets: 0, wins: 0, best: 0, profitPlays: 0, players: 0, penalties: 0 };
    return { game, ...t, ...r, realRtp: r.bets ? r.wins / r.bets : null, house: (r.bets || 0) - (r.wins || 0) };
  });
}

async function economy(it) {
  const s = economyStats(7);
  const bar = (x) => '█'.repeat(Math.round(x * 10)) + '░'.repeat(10 - Math.round(x * 10));
  const net = s.flows.reduce((a, f) => a + f.inn - f.out, 0);
  const embed = new EmbedBuilder().setColor(0xffd34d).setTitle('📈 Экономика сервера')
    .addFields(
      { name: '💰 Всего монет', value: `**${s.supply}** у ${s.wallets} чел.`, inline: true },
      { name: '⚖️ Медиана', value: `**${s.median}** ${COIN}`, inline: true },
      { name: '🎰 Джекпот', value: `**${s.jackpot}** ${COIN}`, inline: true },
      { name: '📊 Неравенство (Джини)', value: `\`${bar(s.gini)}\` ${s.gini.toFixed(2)}\nУ самого богатого — **${Math.round(s.topShare * 100)}%** всех монет` },
      { name: '🪫 На мели (< 30)', value: `**${s.broke}** чел.`, inline: true },
      { name: '🔁 За 7 дней', value: s.flows.map((f) => `${f.k}: ${f.inn ? `+${f.inn}` : ''}${f.inn && f.out ? ' / ' : ''}${f.out ? `−${f.out}` : ''}`).join('\n').slice(0, 1000) || '—' },
      { name: 'Итог потоков', value: `${net >= 0 ? '+' : ''}${net} ${COIN}`, inline: true },
    )
    .setFooter({ text: 'Подробная статистика — на сайте: «Экономика»' });
  await it.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}

/* =================== команды =================== */
const betOpt = (o) => o.setName('ставка').setDescription('Ставка (5–200, по умолчанию 10)').setMinValue(5).setMaxValue(200).setRequired(false);
export const casinoCommands = [
  new SlashCommandBuilder().setName('slots').setDescription('🎰 Игровые автоматы на пиксель-монеты')
    .addStringOption((o) => o.setName('автомат').setDescription('Какой автомат').setRequired(false)
      .addChoices(...Object.entries(MACHINES).map(([k, m]) => ({ name: `${m.name} — ${m.desc}`.slice(0, 100), value: k }))))
    .addIntegerOption(betOpt),
  new SlashCommandBuilder().setName('wheel').setDescription('🎡 Колесо фортуны: от ×−2 (штраф) до ×10').addIntegerOption(betOpt),
  new SlashCommandBuilder().setName('coinflip').setDescription('🪙 Орёл или решка: угадал — ×1.95 (на ребро — штраф)')
    .addStringOption((o) => o.setName('сторона').setDescription('На что ставишь').setRequired(true)
      .addChoices({ name: '🟧 Орёл (Клод)', value: 'heads' }, { name: '1️⃣ Решка', value: 'tails' }))
    .addIntegerOption(betOpt),
  new SlashCommandBuilder().setName('lottery').setDescription('🎟️ Лотерея: розыгрыш каждый день в 20:00')
    .addIntegerOption((o) => o.setName('билеты').setDescription('Сколько билетов купить (пусто — посмотреть банк)').setMinValue(1).setMaxValue(10).setRequired(false)),
  new SlashCommandBuilder().setName('economy').setDescription('📈 Состояние экономики сервера'),
].map((c) => c.toJSON());

export async function onCasinoCommand(it) {
  const fn = { slots, wheel, coinflip, lottery, economy }[it.commandName];
  if (!fn) return false;
  try { await fn(it); } catch (e) {
    warn(`Казино /${it.commandName}: ${e.message}`);
    throw e;
  }
  return true;
}

/** Раз в день (и при запуске) — снимок экономики для графиков в панели */
export function snapshotTick() {
  const day = local().key;
  const s = economyStats(1);
  db.prepare('INSERT OR REPLACE INTO econ_snapshot (day, supply, wallets, gini, median, broke, jackpot, ts) VALUES (?,?,?,?,?,?,?,?)')
    .run(day, s.supply, s.wallets, s.gini, s.median, s.broke, s.jackpot, Date.now());
}
