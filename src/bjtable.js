/**
 * Блэкджек вместе:
 *  👥 Общий стол — /blackjack режим: «Общий стол». До 5 игроков против Клода-дилера на одной картинке.
 *     30 секунд на посадку (кнопка «Сесть» или та же команда в канале), потом 60 секунд на решения:
 *     каждый жмёт «Ещё/Хватит/Удвоить» за свою руку. Ставки настоящие, через takeBet/settle казино.
 *  🏆 Турнир по субботам — в 19:30 анонс, в 20:00 старт, 30 минут на игру. Всем по 1000 фишек и 10 раздач,
 *     начальные карты в каждой раздаче у всех одинаковые (колода с общим зерном) — решает умение.
 *     Призы из кошелька Клода (150 / 75 / 40) и бейдж «Чемпион стола» на карту. Фишки — не монеты.
 * Незавершённые ставки общего стола после перезапуска бота возвращаются (как в краше).
 */
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { kv } from './db.js';
import { takeBet, settle } from './casino.js';
import { addCoins, spend, wallet, COIN } from './economy.js';
import { purse, fromPurse } from './purse.js';
import { getSettings } from './settings.js';
import { local, hash } from './time.js';
import { Raster } from './pixel.js';
import { spriteCanvas } from './sprites.js';
import { BG, GOLD, TEXT, MUTED, WIN, LOSE } from './slots.js';
import { BJ, RANKS_ALL, SUITS_ALL, newShoe, handValue, dealerPlay, bjOutcome, isBJ, drawCard, CW, renderBlackjack } from './games3.js';
import { info, warn } from './logger.js';

const nameOf = (it) => it.member?.displayName || it.user.globalName || it.user.username;
const eph = (content) => ({ content, flags: MessageFlags.Ephemeral });
const short = (s, n = 11) => { s = String(s || '?'); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

/* ============================ 👥 ОБЩИЙ СТОЛ ============================ */
export const TABLE = { maxPlayers: 5, lobbySec: 30, turnSec: 60 };
const tables = new Map(); // channelId → стол
const openKey = 'bjt:open';

function saveOpen() {
  const open = {};
  for (const t of tables.values()) if (t.phase !== 'done') for (const p of t.players) open[p.uid] = (open[p.uid] || 0) + p.bet;
  kv.set(openKey, open);
}
/** После перезапуска: вернуть ставки недоигранных столов */
export function tableRecover() {
  const open = kv.get(openKey) || {};
  for (const [uid, bet] of Object.entries(open)) addCoins(uid, bet, 'казино: возврат (общий стол прерван)');
  if (Object.keys(open).length) info(`Общий стол: возвращено ставок после перезапуска — ${Object.keys(open).length}`);
  kv.set(openKey, {});
}

/** Картинка стола: дилер сверху, игроки строками */
export function renderTable(t, { reveal = false } = {}) {
  const W = 440, ROW = 78, top = 112;
  const H = top + ROW * t.players.length + 12;
  const r = new Raster(W, H, BG);
  r.rect(6, 6, W - 12, H - 12, '#14402c');
  r.frame(6, 6, W - 12, H - 12, 4, '#8e4a33');
  r.sprite(spriteCanvas(t.phase === 'done' ? 'cool' : 'thinking'), 14, 14, 2);
  const dv = handValue(t.dealer).total;
  r.text(`КЛОД${reveal ? ` - ${dv}${dv > 21 ? ' ПЕРЕБОР' : ''}` : ''}`, 72, 18, { k: 2, color: GOLD });
  t.dealer.forEach((c, i) => drawCard(r, !reveal && i === 1 ? null : c, 190 + i * 30, 30));
  r.rect(16, top - 10, W - 32, 2, '#2c6b4c');
  t.players.forEach((p, j) => {
    const y = top + j * ROW;
    const v = handValue(p.hand).total;
    const col = p.result ? (p.result.net > 0 ? WIN : p.result.net < 0 ? LOSE : MUTED) : v > 21 ? LOSE : TEXT;
    r.text(short(p.name).toUpperCase(), 18, y + 4, { k: 2, color: TEXT });
    r.text(`${v}${p.doubled ? ' X2' : ''}`, 18, y + 24, { k: 3, color: col });
    r.text(p.result ? (p.result.net > 0 ? `+${p.result.net}` : `${p.result.net}`) : p.done ? (v > 21 ? 'ПЕРЕБОР' : 'ХВАТИТ') : 'ХОДИТ…', 18, y + 52, { k: 2, color: p.result ? col : p.done ? MUTED : GOLD });
    const gap = p.hand.length > 5 ? 24 : 30;
    p.hand.forEach((c, i) => drawCard(r, c, 190 + i * gap, y));
  });
  return r.png();
}

const tableButtons = (t) => {
  if (t.phase === 'lobby') return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`bjt:join:${t.chId}`).setLabel(`Сесть (ставка ${t.bet})`).setEmoji('🪑').setStyle(ButtonStyle.Success).setDisabled(t.players.length >= TABLE.maxPlayers),
    new ButtonBuilder().setCustomId(`bjt:start:${t.chId}`).setLabel('Раздавать').setEmoji('▶️').setStyle(ButtonStyle.Primary),
  )];
  if (t.phase === 'play') return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`bjt:hit:${t.chId}`).setLabel('Ещё').setEmoji('🃏').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`bjt:stand:${t.chId}`).setLabel('Хватит').setEmoji('✋').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`bjt:double:${t.chId}`).setLabel('Удвоить').setEmoji('💰').setStyle(ButtonStyle.Success),
  )];
  return [];
};

function tableView(t) {
  const lines = [`👥 **Общий стол** · дилер — Клод · игроков ${t.players.length}/${TABLE.maxPlayers}`];
  if (t.phase === 'lobby') {
    lines.push(`Садитесь! Раздача <t:${Math.floor(t.endsAt / 1000)}:R> — или раньше по кнопке «Раздавать».`);
    lines.push(t.players.map((p) => `🪑 ${p.name} — ${p.bet} ${COIN}`).join('\n'));
    lines.push(`-# сесть можно кнопкой или командой \`/blackjack ставка:N режим:Общий стол\` в этом канале`);
    return { content: lines.join('\n'), components: tableButtons(t), allowedMentions: { parse: [] } };
  }
  if (t.phase === 'play') lines.push(`Каждый решает за свою руку: «Ещё», «Хватит» или «Удвоить». Время до <t:${Math.floor(t.endsAt / 1000)}:T>, кто не успел — «Хватит».`);
  else {
    const res = t.players.map((p) => `${p.result.net > 0 ? '🟢' : p.result.net < 0 ? '🔴' : '⚪'} **${p.name}** — ${p.result.text}`);
    lines.push(...res);
    lines.push('-# новая раздача — `/blackjack режим:Общий стол`');
  }
  return { content: lines.join('\n'), files: [new AttachmentBuilder(renderTable(t, { reveal: t.phase === 'done' }), { name: 'table.png' })], components: tableButtons(t), attachments: [], allowedMentions: { parse: [] } };
}

function seat(it, t, bet) {
  if (t.players.some((p) => p.uid === it.user.id)) return 'Ты уже за этим столом 🙂';
  if (t.players.length >= TABLE.maxPlayers) return `За столом уже ${TABLE.maxPlayers} игроков — подожди следующую раздачу`;
  const no = takeBet(it, bet);
  if (no) return no;
  t.players.push({ uid: it.user.id, name: nameOf(it), bet, hand: [], done: false, doubled: false, result: null });
  saveOpen();
  return null;
}

/** /blackjack режим: «Общий стол» */
export async function tableCommand(it, bet) {
  const chId = it.channelId;
  let t = tables.get(chId);
  if (t && t.phase === 'play') return it.reply(eph('За столом уже идёт раздача — дождись следующей 🃏'));
  if (t && t.phase === 'lobby') {
    const no = seat(it, t, bet);
    if (no) return it.reply(eph(no));
    await it.reply(eph(`🪑 Ты за столом со ставкой **${bet}** ${COIN}!`));
    return t.edit?.(tableView(t));
  }
  t = { chId, phase: 'lobby', bet, players: [], dealer: [], shoe: newShoe(), endsAt: Date.now() + TABLE.lobbySec * 1000, msg: null };
  tables.set(chId, t); // до посадки: saveOpen должен увидеть ставку открывшего
  const no = seat(it, t, bet);
  if (no) { tables.delete(chId); return it.reply(eph(no)); }
  const resp = await it.reply({ ...tableView(t), withResponse: true });
  t.msg = resp?.resource?.message || null;
  t.edit = (o) => (t.msg ? t.msg.edit(o).catch((e) => warn(`Общий стол: ${e.message}`)) : null);
  t.timer = setTimeout(() => startTable(t).catch((e) => warn(`Общий стол: ${e.message}`)), TABLE.lobbySec * 1000);
}

export async function startTable(t, it = null) {
  if (t.phase !== 'lobby') return;
  clearTimeout(t.timer);
  t.phase = 'play';
  for (const p of t.players) p.hand = [t.shoe.pop(), t.shoe.pop()];
  t.dealer = [t.shoe.pop(), t.shoe.pop()];
  for (const p of t.players) if (isBJ(p.hand) || isBJ(t.dealer)) p.done = true;
  if (t.players.every((p) => p.done)) return finishTable(t, it);
  t.endsAt = Date.now() + TABLE.turnSec * 1000;
  t.timer = setTimeout(() => finishTable(t).catch((e) => warn(`Общий стол: ${e.message}`)), TABLE.turnSec * 1000);
  return it ? it.update(tableView(t)) : t.edit?.(tableView(t));
}

export async function finishTable(t, it = null) {
  if (t.phase === 'done') return;
  clearTimeout(t.timer);
  t.phase = 'done';
  for (const p of t.players) p.done = true;
  // дилер добирает, только если кто-то ещё в игре (без перебора и не блэкджек)
  if (t.players.some((p) => handValue(p.hand).total <= 21 && !isBJ(p.hand))) dealerPlay(t.dealer, t.shoe);
  for (const p of t.players) {
    const o = bjOutcome(p.hand, t.dealer);
    const win = settle({ user: { id: p.uid } }, 'blackjack', p.bet, Math.floor(p.bet * o.mult), `стол: ${p.hand.join(' ')} vs ${t.dealer.join(' ')}`);
    const net = win - p.bet, v = handValue(p.hand).total;
    const why = { bust: `перебор (${v})`, blackjack: 'блэкджек!', dealerbj: 'у Клода блэкджек', dealerbust: 'у Клода перебор', win: `${v} — победа`, push: `${v} — ничья`, lose: `${v} — проигрыш` }[o.why];
    p.result = { net, text: `${why} · ${net > 0 ? `+${net}` : net} ${COIN}` };
  }
  tables.delete(t.chId);
  saveOpen();
  info(`👥 Общий стол: ${t.players.map((p) => `${p.name} ${p.result.net >= 0 ? '+' : ''}${p.result.net}`).join(', ')}`);
  return it ? it.update(tableView(t)) : t.edit?.(tableView(t));
}

async function onTableButton(it) {
  const [, action, chId] = it.customId.split(':');
  const t = tables.get(chId);
  if (!t || (t.msg && it.message?.id && t.msg.id !== it.message.id)) return it.reply(eph('Эта раздача уже закончилась. Новая — `/blackjack режим:Общий стол`'));
  if (action === 'join') {
    if (t.phase !== 'lobby') return it.reply(eph('Поздно — карты уже розданы'));
    const no = seat(it, t, t.bet);
    if (no) return it.reply(eph(no));
    return it.update(tableView(t));
  }
  const p = t.players.find((x) => x.uid === it.user.id);
  if (!p) return it.reply(eph('Ты не за этим столом. Садись в следующую раздачу 🙂'));
  if (action === 'start') return t.phase === 'lobby' ? startTable(t, it) : it.reply(eph('Уже раздаём'));
  if (t.phase !== 'play') return it.reply(eph('Сейчас не время для хода'));
  if (p.done) return it.reply(eph('Твоя рука уже закончена — ждём остальных'));
  if (action === 'double') {
    if (p.hand.length !== 2) return it.reply(eph('Удвоить можно только на первых двух картах'));
    const no = takeBetExtra(it, p.bet);
    if (no) return it.reply(eph(no));
    p.bet *= 2; p.doubled = true; p.hand.push(t.shoe.pop()); p.done = true;
    saveOpen();
  } else if (action === 'hit') {
    p.hand.push(t.shoe.pop());
    if (handValue(p.hand).total >= 21) p.done = true;
  } else p.done = true;
  if (t.players.every((x) => x.done)) return finishTable(t, it);
  return it.update(tableView(t));
}
/** Удвоение: доплата той же суммы без лишней «игры» в дневном лимите */
function takeBetExtra(it, n) {
  if (!spend(it.user.id, n, 'казино: ставка')) return `Не хватает монет на удвоение (у тебя ${wallet(it.user.id).coins} ${COIN})`;
  return null;
}

/* ============================ 🏆 ТУРНИР ============================ */
export const tourCfg = () => ({ enabled: true, weekday: 6, hour: 20, minutes: 30, hands: 10, chips: 1000, prizes: [150, 75, 40], minPlayers: 2, ...(getSettings().bjTour || {}) });
const TOUR = 'bjtour';
const BETS = [50, 100, 250];
const tour = () => kv.get(TOUR);
const saveTour = (t) => kv.set(TOUR, t);

function rng(seed) {
  let a = hash(seed);
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}
/** Колода с зерном: у всех участников в раздаче № i одинаковые карты */
export function seededShoe(seed) {
  const s = [];
  for (let d = 0; d < BJ.decks; d++) for (const su of SUITS_ALL()) for (const r of RANKS_ALL()) s.push(r + su);
  const rand = rng(seed);
  for (let i = s.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [s[i], s[j]] = [s[j], s[i]]; }
  return s;
}

/** Ближайший старт турнира (мс) от момента ts */
export function nextTourStart(ts = Date.now()) {
  const c = tourCfg();
  for (let k = 0; k < 8; k++) {
    const t = ts + k * 86400e3, L = local(t);
    if (L.wd !== c.weekday) continue;
    const start = t - ((L.h * 60 + L.min) * 60e3) - (new Date(t).getUTCSeconds() * 1e3 + new Date(t).getUTCMilliseconds()) + c.hour * 3600e3;
    if (start > ts - c.minutes * 60e3) return start;
  }
  return null;
}

const standings = (t) => Object.entries(t.players).map(([uid, p]) => ({ uid, ...p }))
  .sort((a, b) => b.chips - a.chips || b.hand - a.hand);
const medal = (i) => ['🥇', '🥈', '🥉'][i] || `${i + 1}.`;

function tourText(t) {
  const c = tourCfg();
  const st = standings(t);
  const head = t.phase === 'signup'
    ? `🏆 **Турнир по блэкджеку** — старт <t:${Math.floor(t.startAt / 1000)}:R>!`
    : t.phase === 'live' ? `🏆 **Турнир по блэкджеку идёт!** Конец <t:${Math.floor(t.endAt / 1000)}:R>.` : '🏆 **Турнир по блэкджеку завершён!**';
  const rules = `У всех **${c.chips} фишек** и **${c.hands} раздач**. Начальные карты в каждой раздаче у всех одинаковые — решает умение. Фишки — не монеты, проиграть свои деньги нельзя.\nПризы из кошелька Клода: 🥇 ${c.prizes[0]} · 🥈 ${c.prizes[1]} · 🥉 ${c.prizes[2]} ${COIN} и бейдж «🏆 Чемпион стола» на карту.`;
  const table = st.length ? st.slice(0, 10).map((p, i) => `${medal(i)} **${p.name}** — ${p.chips} фишек${p.done ? '' : ` (раздача ${Math.min(p.hand + 1, c.hands)}/${c.hands})`}`).join('\n') : 'Пока никто не записался.';
  return [head, t.phase === 'done' ? '' : rules, '', t.phase === 'signup' ? `**Записались (${st.length}):** ${st.map((p) => p.name).join(', ') || '—'}` : table, t.note ? `\n${t.note}` : ''].filter((x) => x !== '').join('\n');
}
const tourButtons = (t) => (t.phase === 'done' ? [] : [new ActionRowBuilder().addComponents(
  t.phase === 'signup'
    ? new ButtonBuilder().setCustomId('bjtour:join').setLabel('Записаться').setEmoji('✍️').setStyle(ButtonStyle.Success)
    : new ButtonBuilder().setCustomId('bjtour:play').setLabel('Играть').setEmoji('🃏').setStyle(ButtonStyle.Success),
)]);
const tourMsg = (t) => ({ content: tourText(t), components: tourButtons(t), allowedMentions: { parse: [] } });

/** Сообщение о старте — сразу с кнопкой «Играть» (анонс к этому времени уже далеко вверху) */
function startMsg(t, ids, again = false) {
  return {
    content: `🏆 **Турнир по блэкджеку ${again ? 'идёт' : 'начался'}!** ${ids.map((u) => `<@${u}>`).join(' ')}\nЖми «🃏 Играть» прямо здесь — турнир идёт до <t:${Math.floor(t.endAt / 1000)}:t> (<t:${Math.floor(t.endAt / 1000)}:R>). Играть можно и без записи.`,
    components: tourButtons(t), allowedMentions: { users: ids },
  };
}

function joinTour(t, uid, name) {
  if (!t.players[uid]) t.players[uid] = { name, chips: tourCfg().chips, hand: 0, cur: null, done: false };
  return t.players[uid];
}

/** Личная игра участника (эфемерное сообщение) */
function playerView(t, uid, last = null) {
  const c = tourCfg(), p = t.players[uid];
  const files = [];
  const lines = [`🏆 **Турнир** · фишек: **${p.chips}** · раздача ${Math.min(p.hand + (p.cur ? 1 : 0), c.hands)}/${c.hands}`];
  if (last) { lines.push(last.text); files.push(new AttachmentBuilder(renderBlackjack(last.g, { reveal: true, result: last.res }), { name: 'tour.png' })); }
  let components = [];
  if (p.done) {
    const place = standings(t).findIndex((x) => x.uid === uid) + 1;
    lines.push(`Ты доиграл(а): **${p.chips}** фишек, сейчас **${place}-е место**. Итоги — в конце турнира, <t:${Math.floor(t.endAt / 1000)}:R>.`);
  } else if (p.cur) {
    if (!last) files.push(new AttachmentBuilder(renderBlackjack(p.cur, {}), { name: 'tour.png' }));
    lines.push(`Ставка **${p.cur.bet}**. Набери ближе к 21, чем Клод.`);
    components = [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('bjtour:hit').setLabel('Ещё').setEmoji('🃏').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('bjtour:stand').setLabel('Хватит').setEmoji('✋').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('bjtour:double').setLabel('Удвоить').setEmoji('💰').setStyle(ButtonStyle.Success).setDisabled(p.cur.player.length !== 2 || p.chips < p.cur.bet),
    )];
  } else {
    lines.push('Сколько ставишь на следующую раздачу?');
    components = [new ActionRowBuilder().addComponents(
      ...BETS.map((b) => new ButtonBuilder().setCustomId(`bjtour:bet:${b}`).setLabel(String(b)).setStyle(ButtonStyle.Primary).setDisabled(p.chips < b)),
      new ButtonBuilder().setCustomId('bjtour:bet:all').setLabel(`Ва-банк (${p.chips})`).setEmoji('🔥').setStyle(ButtonStyle.Danger),
    )];
  }
  return { content: lines.join('\n'), files, components, attachments: [], flags: MessageFlags.Ephemeral };
}

/** Закончить руку: фишки, следующая раздача или финиш */
function resolveHand(t, uid) {
  const c = tourCfg(), p = t.players[uid], g = p.cur;
  if (handValue(g.player).total <= 21 && !isBJ(g.player)) dealerPlay(g.dealer, g.shoe);
  const o = bjOutcome(g.player, g.dealer);
  const back = Math.floor(g.bet * o.mult);
  p.chips += back;
  p.hand++;
  p.cur = null;
  const net = back - g.bet;
  const label = { bust: 'ПЕРЕБОР!', blackjack: 'БЛЭКДЖЕК!', dealerbj: 'У КЛОДА БЛЭКДЖЕК', dealerbust: 'У КЛОДА ПЕРЕБОР', win: 'ПОБЕДА', push: 'НИЧЬЯ', lose: 'КЛОД ВЫИГРАЛ' }[o.why];
  if (p.hand >= c.hands || p.chips < Math.min(...BETS)) p.done = true;
  return { g, res: { win: back, mult: o.mult, label }, text: `${net > 0 ? '🟢' : net < 0 ? '🔴' : '⚪'} ${label.toLowerCase()}: ${net > 0 ? `+${net}` : net} фишек` };
}

/** Вызывается раз в минуту: анонс за 30 мин, старт, обновление таблицы, итоги */
export async function bjTourTick(bot, mainChannel, now = Date.now()) {
  const c = tourCfg();
  // features.js передаёт функцию (как всем тикам), тесты могут передать строку
  const mainChannelId = typeof mainChannel === 'function' ? mainChannel() : mainChannel;
  let t = tour();
  const force = kv.get('bjtour:now');
  if (force) kv.del('bjtour:now');
  if ((!t || t.phase === 'done') && c.enabled !== false && mainChannelId) {
    const start = force ? now + 60e3 : nextTourStart(now);
    const id = local(start).key;
    if (start && (force || (now >= start - 30 * 60e3 && now < start + c.minutes * 60e3)) && t?.id !== id) {
      t = { id: force ? `${id}-${now}` : id, phase: 'signup', startAt: start, endAt: start + c.minutes * 60e3, players: {}, ch: mainChannelId, msgId: null, note: '' };
      saveTour(t);
      const m = await bot.send(mainChannelId, tourMsg(t)).catch((e) => warn(`Турнир: анонс — ${e.message}`));
      if (m?.id) { t.msgId = m.id; saveTour(t); }
      info('🏆 Турнир по блэкджеку: анонс');
      return;
    }
  }
  if (!t || t.phase === 'done') return;
  const editMsg = async () => {
    if (!t.msgId) return;
    try { const ch = await bot.client().channels.fetch(t.ch); const m = await ch.messages.fetch(t.msgId); await m.edit(tourMsg(t)); } catch (e) { warn(`Турнир: правка — ${e.message}`); }
  };
  if (t.phase === 'signup' && now >= t.startAt) {
    t.phase = 'live';
    saveTour(t);
    await editMsg();
    const ids = Object.keys(t.players);
    await bot.send(t.ch, startMsg(t, ids)).catch(() => {});
    info('🏆 Турнир по блэкджеку: старт');
    return;
  }
  // повторить сообщение о старте с кнопкой (kv bjtour:ping)
  if (t.phase === 'live' && kv.get('bjtour:ping')) { kv.del('bjtour:ping'); await bot.send(t.ch, startMsg(t, Object.keys(t.players), true)).catch(() => {}); }
  if (t.phase === 'live') {
    const all = Object.values(t.players);
    if (now >= t.endAt || (all.length && all.every((p) => p.done) && now >= t.startAt + 5 * 60e3)) return finishTour(bot, t);
    await editMsg();
  }
}

export async function finishTour(bot, t) {
  const c = tourCfg();
  // недоигранная рука — ставка возвращается в фишки
  for (const p of Object.values(t.players)) { if (p.cur) { p.chips += p.cur.bet; p.cur = null; } p.done = true; }
  t.phase = 'done';
  const st = standings(t).filter((p) => p.hand > 0);
  const lines = [];
  if (st.length < c.minPlayers) {
    t.note = `Турнир не состоялся: сыграли ${st.length} из минимум ${c.minPlayers}. Следующий — в субботу в ${c.hour}:00.`;
  } else {
    for (let i = 0; i < Math.min(3, st.length); i++) {
      const p = st[i], want = c.prizes[i] || 0;
      const pay = Math.min(want, purse());
      if (pay > 0 && fromPurse(pay, 'турнир по блэкджеку', `${i + 1}-е место`, p.uid)) addCoins(p.uid, pay, `турнир по блэкджеку: ${i + 1}-е место`);
      lines.push(`${medal(i)} **${p.name}** — ${p.chips} фишек${pay ? ` → **+${pay}** ${COIN}` : ''}${pay < want ? ' (в кошельке Клода не хватило на весь приз)' : ''}`);
    }
    kv.set(`stat:bjchamp:${st[0].uid}`, (kv.get(`stat:bjchamp:${st[0].uid}`) || 0) + 1);
    t.note = `**Итоги:**\n${lines.join('\n')}\n\n🏆 **${st[0].name}** — чемпион стола! Бейдж появится на карте. Следующий турнир — в субботу в ${c.hour}:00.`;
  }
  saveTour(t);
  try { const ch = await bot.client().channels.fetch(t.ch); const m = await ch.messages.fetch(t.msgId); await m.edit(tourMsg(t)); } catch (e) { warn(`Турнир: правка — ${e.message}`); }
  if (st.length >= c.minPlayers) await bot.send(t.ch, { content: `🏆 **Турнир по блэкджеку завершён!**\n${lines.join('\n')}\nПоздравляю, **${st[0].name}**! 🎉`, allowedMentions: { parse: [] } }).catch(() => {});
  info(`🏆 Турнир по блэкджеку: итоги — ${st.map((p) => `${p.name} ${p.chips}`).join(', ') || 'никто не играл'}`);
}

/** /blackjack режим: «Турнир» — статус и кнопка */
export async function tourCommand(it) {
  const t = tour(), c = tourCfg();
  if (!t || t.phase === 'done') {
    const next = nextTourStart();
    const last = t?.note ? `\n\n**Прошлый турнир:**\n${t.note}` : '';
    return it.reply(eph(`🏆 **Турнир по блэкджеку** — каждую субботу в ${c.hour}:00, анонс за 30 минут в основном канале.${next ? ` Ближайший: <t:${Math.floor(next / 1000)}:F>.` : ''}\nУ всех ${c.chips} фишек и ${c.hands} раздач, призы 🥇 ${c.prizes[0]} · 🥈 ${c.prizes[1]} · 🥉 ${c.prizes[2]} ${COIN} и бейдж «Чемпион стола».${last}`));
  }
  return it.reply({ ...tourMsg(t), flags: MessageFlags.Ephemeral });
}

async function onTourButton(it) {
  const t = tour();
  const action = it.customId.split(':')[1], arg = it.customId.split(':')[2];
  if (!t || t.phase === 'done') return it.reply(eph('Турнир уже закончился. Следующий — в субботу 🙂'));
  if (action === 'join') {
    const had = !!t.players[it.user.id];
    joinTour(t, it.user.id, nameOf(it)); saveTour(t);
    if (!had) await it.update(tourMsg(t)).catch(() => {});
    return had ? it.reply(eph('Ты уже записан(а) ✍️')) : it.followUp(eph(`✍️ Записал(а)! Старт <t:${Math.floor(t.startAt / 1000)}:R> — я позову.`));
  }
  if (t.phase !== 'live') return it.reply(eph(`Турнир ещё не начался — старт <t:${Math.floor(t.startAt / 1000)}:R>`));
  if (Date.now() >= t.endAt) return it.reply(eph('Время турнира вышло — сейчас подведу итоги'));
  const p = joinTour(t, it.user.id, nameOf(it));
  if (action === 'play') { saveTour(t); return it.reply(playerView(t, it.user.id)); }
  if (p.done) return it.update(playerView(t, it.user.id));
  if (action === 'bet') {
    if (p.cur) return it.update(playerView(t, it.user.id));
    const bet = arg === 'all' ? p.chips : Math.min(Number(arg) || BETS[0], p.chips);
    const shoe = seededShoe(`${t.id}:${p.hand}`);
    p.chips -= bet;
    p.cur = { bet, shoe, player: [shoe.pop(), shoe.pop()], dealer: [shoe.pop(), shoe.pop()], doubled: false };
    if (isBJ(p.cur.player) || isBJ(p.cur.dealer)) { const last = resolveHand(t, it.user.id); saveTour(t); return it.update(playerView(t, it.user.id, last)); }
    saveTour(t);
    return it.update(playerView(t, it.user.id));
  }
  if (!p.cur) return it.update(playerView(t, it.user.id));
  const g = p.cur;
  if (action === 'double') {
    if (g.player.length !== 2 || p.chips < g.bet) return it.reply(eph('Удвоить нельзя'));
    p.chips -= g.bet; g.bet *= 2; g.doubled = true; g.player.push(g.shoe.pop());
    const last = resolveHand(t, it.user.id); saveTour(t);
    return it.update(playerView(t, it.user.id, last));
  }
  if (action === 'hit') {
    g.player.push(g.shoe.pop());
    if (handValue(g.player).total < 21) { saveTour(t); return it.update(playerView(t, it.user.id)); }
  }
  const last = resolveHand(t, it.user.id); saveTour(t);
  return it.update(playerView(t, it.user.id, last));
}

/** /blackjack с режимом «Общий стол» или «Турнир»; обычный режим обрабатывает games3.js */
export async function onBjTableCommand(it) {
  if (it.commandName !== 'blackjack') return false;
  const mode = it.options.getString('режим');
  if (mode === 'table') { await tableCommand(it, it.options.getInteger('ставка') || 10); return true; }
  if (mode === 'tour') { await tourCommand(it); return true; }
  return false;
}

export async function onBjTableComponent(it) {
  const id = it.customId || '';
  if (id.startsWith('bjt:')) await onTableButton(it);
  else if (id.startsWith('bjtour:')) await onTourButton(it);
  else return false;
  return true;
}

export const __t = { tables, tour, saveTour, standings, resolveHand, playerView, renderTable, onTableButton, onTourButton };
