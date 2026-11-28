/**
 * Казино, часть 2 — игры с решениями игрока:
 *  /blackjack ставка   — 21 против Клода-дилера (картинки карт, кнопки «Ещё», «Хватит», «Удвоить»)
 *  /mines ставка мины  — поле из 24 клеток-кнопок: каждая пустая клетка поднимает множитель, на бомбе всё сгорает
 *  /crash ставка       — ракета на всех: множитель растёт, нужно успеть «Забрать» до взрыва
 * Ставки и выплаты — через общие takeBet/settle казино (лимит игр в день, журнал casino_log, статистика в панели).
 * Состояние блэкджека и мин хранится в kv — игру можно доиграть даже после перезапуска бота.
 */
import crypto from 'node:crypto';
import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, AttachmentBuilder,
} from 'discord.js';
import { kv } from './db.js';
import { takeBet, settle, playsToday, casinoCfg } from './casino.js';
import { wallet, spend, addCoins, COIN } from './economy.js';
import { Raster } from './pixel.js';
import { spriteCanvas } from './sprites.js';
import { BG, PANEL, LINE, GOLD, TEXT, MUTED, WIN, LOSE, resultBanner } from './slots.js';
import { info, warn } from './logger.js';

const rnd = (n) => crypto.randomInt(n);
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const nameOf = (it) => it.member?.displayName || it.user.globalName || it.user.username;
const foot = (uid) => `баланс: **${wallet(uid).coins}** ${COIN} · игр сегодня: ${playsToday(uid)}/${casinoCfg().spinsPerDay}`;
const notYours = (it) => it.reply({ content: 'Это не твоя игра 🙂 Начни свою командой.', flags: MessageFlags.Ephemeral });

/* ============================ БЛЭКДЖЕК ============================ */
// Правила: 2 колоды, дилер добирает до 17 (на мягких 17 стоит), блэкджек платит 3:2, удвоение на первых двух картах.
export const BJ = { decks: 2, bjPays: 1.5 };
export const RANKS_ALL = () => [...RANKS], SUITS_ALL = () => [...SUITS];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['s', 'h', 'd', 'c'];
export function newShoe() {
  const s = [];
  for (let d = 0; d < BJ.decks; d++) for (const su of SUITS) for (const r of RANKS) s.push(r + su);
  return shuffle(s);
}
const rankOf = (c) => c.slice(0, -1);
export function handValue(cards) {
  let total = 0, aces = 0;
  for (const c of cards) {
    const r = rankOf(c);
    if (r === 'A') { aces++; total += 11; } else total += ['J', 'Q', 'K'].includes(r) ? 10 : Number(r);
  }
  while (total > 21 && aces) { total -= 10; aces--; }
  return { total, soft: aces > 0 };
}
export const isBJ = (cards) => cards.length === 2 && handValue(cards).total === 21;
/** Дилер добирает до 17 */
export function dealerPlay(dealer, shoe) {
  while (handValue(dealer).total < 17) dealer.push(shoe.pop());
  return dealer;
}
/** Итог раунда → множитель от ставки (0 — проигрыш, 1 — ничья, 2 — выигрыш, 2.5 — блэкджек) */
export function bjOutcome(player, dealer) {
  const p = handValue(player).total, d = handValue(dealer).total;
  if (p > 21) return { mult: 0, why: 'bust' };
  if (isBJ(player) && !isBJ(dealer)) return { mult: 1 + BJ.bjPays, why: 'blackjack' };
  if (isBJ(dealer) && !isBJ(player)) return { mult: 0, why: 'dealerbj' };
  if (d > 21) return { mult: 2, why: 'dealerbust' };
  if (p > d) return { mult: 2, why: 'win' };
  if (p === d) return { mult: 1, why: 'push' };
  return { mult: 0, why: 'lose' };
}

const BUST_TEASE = [
  'Перебор! Ну кто же берёт карту на {p}? 😏', 'Двадцать один — это не «чем больше, тем лучше» 🙃', 'Ого, {p}! Ты играл в блэкджек или в «у кого больше»? 😄',
  'Карты сказали «хватит», а ты не услышал(а) 🃏', 'Жадность — враг игрока. Но друг казино 😌', 'Перебор. Я даже свою карту не успел открыть 😎',
  '{p} очков… впечатляет, но не в этой игре 🤭', 'Ещё чуть-чуть — и был бы рекорд по перебору 🏆',
];
const LOSE_TEASE = ['Казино всегда побеждает 😌', 'Неплохо, но я лучше 😎', 'Может, в следующий раз 🙂'];
const WIN_TEASE = ['Ладно-ладно, твоя взяла 😤', 'Повезло… в этот раз 🧐', 'Красиво сыграно 👏'];
const pick = (a) => a[rnd(a.length)];

/* ---------- отрисовка карт ---------- */
const SUIT_ART = {
  h: ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'],
  d: ['...#...', '..###..', '.#####.', '#######', '.#####.', '..###..', '...#...'],
  s: ['...#...', '..###..', '.#####.', '#######', '###.###', '...#...', '..###..'],
  c: ['..###..', '..###..', '##.#.##', '#######', '##.#.##', '...#...', '..###..'],
};
const RED = '#d93a3a', INK = '#1d1d24';
function drawSuit(r, suit, x, y, k, color) {
  SUIT_ART[suit].forEach((row, j) => [...row].forEach((p, i) => { if (p === '#') r.rect(x + i * k, y + j * k, k, k, color); }));
}
export const CW = 46, CH = 64;
export function drawCard(r, card, x, y) {
  // тень и скруглённые углы
  r.rect(x + 3, y + 3, CW, CH, '#0b0908');
  r.rect(x + 2, y, CW - 4, CH, '#f6f1ea'); r.rect(x, y + 2, CW, CH - 4, '#f6f1ea');
  if (!card) { // рубашка
    r.rect(x + 4, y + 4, CW - 8, CH - 8, '#d97757');
    for (let j = 0; j < CH - 8; j += 4) for (let i = (j / 4) % 2 ? 2 : 0; i < CW - 8; i += 4) r.rect(x + 4 + i, y + 4 + j, 2, 2, '#b85d40');
    r.sprite(spriteCanvas('neutral', { bare: true }), x + CW / 2 - 13, y + CH / 2 - 13, 1);
    return;
  }
  const suit = card.slice(-1), rank = rankOf(card);
  const col = suit === 'h' || suit === 'd' ? RED : INK;
  r.text(rank, x + 4, y + 4, { k: 2, color: col });
  drawSuit(r, suit, x + 4, y + 21, 1, col);
  drawSuit(r, suit, x + CW - 4 - 21, y + CH - 4 - 21, 3, col);
}
function drawHand(r, cards, y, { hideSecond = false } = {}) {
  const gap = cards.length > 5 ? 30 : 40;
  const w = gap * (cards.length - 1) + CW;
  const x0 = Math.round((r.w - w) / 2);
  cards.forEach((c, i) => drawCard(r, hideSecond && i === 1 ? null : c, x0 + i * gap, y));
}
export function renderBlackjack(g, { reveal = false, result = null } = {}) {
  const W = 380, H = result ? 330 : 280;
  const r = new Raster(W, H, BG);
  r.rect(6, 6, W - 12, H - 12, '#14402c');
  r.frame(6, 6, W - 12, H - 12, 4, '#8e4a33');
  r.sprite(spriteCanvas(result ? (result.mult > 1 ? 'shocked' : result.mult === 1 ? 'neutral' : 'cool') : 'cool'), 14, 12, 2);
  const dv = handValue(g.dealer).total;
  r.text(`КЛОД${reveal ? ` - ${dv}` : ''}`, 76, 20, { k: 2, color: GOLD });
  drawHand(r, g.dealer, 66, { hideSecond: !reveal });
  const pv = handValue(g.player);
  r.text(`ТЫ - ${pv.total}${pv.soft && pv.total < 21 ? ' (МЯГК.)' : ''}`, 18, 146, { k: 2, color: pv.total > 21 ? LOSE : TEXT });
  if (g.doubled) r.text('X2', W - 18, 146, { k: 2, color: GOLD, align: 'right' });
  drawHand(r, g.player, 168);
  if (result) resultBanner(r, 252, { win: result.win, bet: g.bet, label: result.label });
  return r.png();
}

/* ---------- ход игры ---------- */
const bjKey = (uid) => `game:bj:${uid}`;
const bjButtons = (uid, g, done) => (done ? [] : [new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`bj:hit:${uid}`).setLabel('Ещё').setEmoji('🃏').setStyle(ButtonStyle.Primary),
  new ButtonBuilder().setCustomId(`bj:stand:${uid}`).setLabel('Хватит').setEmoji('✋').setStyle(ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId(`bj:double:${uid}`).setLabel(`Удвоить (+${g.bet})`).setEmoji('💰').setStyle(ButtonStyle.Success)
    .setDisabled(g.player.length !== 2 || wallet(uid).coins < g.bet),
)]);
function bjView(it, uid, g, result = null) {
  const done = !!result;
  const png = renderBlackjack(g, { reveal: done, result });
  const lines = [`🃏 **Блэкджек** · ${g.name} · ставка ${g.bet}${g.doubled ? ' (удвоена)' : ''}`];
  if (result) lines.push(result.text);
  else lines.push('Набери ближе к **21**, чем Клод, но не больше. Блэкджек платит 3:2.');
  lines.push(`-# ${foot(uid)}`);
  return { content: lines.join('\n'), files: [new AttachmentBuilder(png, { name: 'blackjack.png' })], components: bjButtons(uid, g, done), allowedMentions: { parse: [] } };
}
function finishBj(uid, g) {
  dealerPlay(g.dealer, g.shoe);
  const o = bjOutcome(g.player, g.dealer);
  const total = g.bet;
  const win = settle({ user: { id: uid } }, 'blackjack', total, Math.floor(total * o.mult), `${g.player.join(' ')} vs ${g.dealer.join(' ')}`);
  kv.del(bjKey(uid));
  const p = handValue(g.player).total, d = handValue(g.dealer).total;
  const texts = {
    bust: `💥 ${pick(BUST_TEASE).replace('{p}', p)} **−${total}** ${COIN}`,
    blackjack: `🌟 **БЛЭКДЖЕК!** ${pick(WIN_TEASE)} **+${win - total}** ${COIN}`,
    dealerbj: `😎 У меня блэкджек. ${pick(LOSE_TEASE)} **−${total}** ${COIN}`,
    dealerbust: `🙀 У меня перебор (${d})! ${pick(WIN_TEASE)} **+${win - total}** ${COIN}`,
    win: `🎉 ${p} против ${d}. ${pick(WIN_TEASE)} **+${win - total}** ${COIN}`,
    push: `🤝 ${p} на ${p} — ничья, ставка вернулась.`,
    lose: `😏 ${d} против твоих ${p}. ${pick(LOSE_TEASE)} **−${total}** ${COIN}`,
  };
  const labels = { bust: 'ПЕРЕБОР!', blackjack: 'БЛЭКДЖЕК!', dealerbj: 'У КЛОДА БЛЭКДЖЕК', dealerbust: 'У КЛОДА ПЕРЕБОР', win: 'ПОБЕДА', push: 'НИЧЬЯ', lose: 'КЛОД ВЫИГРАЛ' };
  return { win, mult: o.mult, text: texts[o.why], label: labels[o.why] };
}

async function blackjack(it) {
  const uid = it.user.id;
  const bet = it.options.getInteger('ставка') || 10;
  const old = kv.get(bjKey(uid));
  if (old) finishBj(uid, old); // старая незаконченная игра доигрывается автоматически («Хватит»)
  const no = takeBet(it, bet);
  if (no) return it.reply({ content: no, flags: MessageFlags.Ephemeral });
  const shoe = newShoe();
  const g = { bet, name: nameOf(it), shoe, player: [shoe.pop(), shoe.pop()], dealer: [shoe.pop(), shoe.pop()], doubled: false };
  if (isBJ(g.player) || isBJ(g.dealer)) {
    const res = finishBj(uid, g);
    return it.reply(bjView(it, uid, g, res));
  }
  kv.set(bjKey(uid), g);
  await it.reply(bjView(it, uid, g));
}

async function onBjButton(it) {
  const [, action, uid] = it.customId.split(':');
  if (it.user.id !== uid) return notYours(it);
  const g = kv.get(bjKey(uid));
  if (!g) return it.reply({ content: 'Эта раздача уже закончилась. Новая — /blackjack', flags: MessageFlags.Ephemeral });
  if (action === 'double') {
    if (g.player.length !== 2) return it.reply({ content: 'Удвоить можно только на первых двух картах', flags: MessageFlags.Ephemeral });
    if (!spend(uid, g.bet, 'казино: ставка')) return it.reply({ content: 'Не хватает монет на удвоение', flags: MessageFlags.Ephemeral });
    g.bet *= 2; g.doubled = true;
    g.player.push(g.shoe.pop());
    return it.update(bjView(it, uid, g, finishBj(uid, g)));
  }
  if (action === 'hit') {
    g.player.push(g.shoe.pop());
    const v = handValue(g.player).total;
    if (v >= 21) return it.update(bjView(it, uid, g, finishBj(uid, g)));
    kv.set(bjKey(uid), g);
    return it.update(bjView(it, uid, g));
  }
  return it.update(bjView(it, uid, g, finishBj(uid, g)));
}

/* ============================ МИНЫ ============================ */
// 24 клетки (5-й ряд — 4 клетки + кнопка «Забрать»). Множитель после k пустых клеток —
// честный шанс выжить, умноженный на 0.95: C(24,k)/C(24-b,k) × 0.95. Отдача 95% при любой стратегии.
// потолок ×250 — иначе с 10 бомбами полное поле давало бы ×1 800 000 и ломало экономику
export const MINES = { cells: 24, edge: 0.95, minBombs: 1, maxBombs: 12, cap: 250 };
export function minesMult(bombs, k) {
  if (k <= 0) return 1;
  let m = MINES.edge;
  for (let i = 0; i < k; i++) m *= (MINES.cells - i) / (MINES.cells - bombs - i);
  return Math.min(MINES.cap, Math.floor(m * 100) / 100);
}
const mnKey = (uid) => `game:mines:${uid}`;
const fmtX = (x) => `×${x.toFixed(2).replace('.', ',')}`;

function minesView(uid, g, { over = null } = {}) {
  const k = g.open.length;
  const now = minesMult(g.bombs, k), next = minesMult(g.bombs, k + 1);
  const rows = [];
  for (let row = 0; row < 5; row++) {
    const ar = new ActionRowBuilder();
    for (let col = 0; col < 5; col++) {
      const i = row * 5 + col;
      if (i === 24) {
        ar.addComponents(new ButtonBuilder().setCustomId(`mn:${uid}:cash`).setLabel(over ? 'Конец' : k ? `${Math.floor(g.bet * now)}` : 'Забрать')
          .setEmoji('💰').setStyle(ButtonStyle.Success).setDisabled(!!over || k === 0));
        continue;
      }
      const opened = g.open.includes(i), bomb = g.mines.includes(i);
      const b = new ButtonBuilder().setCustomId(`mn:${uid}:${i}`);
      if (opened) b.setEmoji('💎').setStyle(ButtonStyle.Success).setDisabled(true);
      else if (over && bomb) b.setEmoji(over.hit === i ? '💥' : '💣').setStyle(over.hit === i ? ButtonStyle.Danger : ButtonStyle.Secondary).setDisabled(true);
      else if (over) b.setEmoji('▫️').setStyle(ButtonStyle.Secondary).setDisabled(true);
      else b.setLabel('​').setStyle(ButtonStyle.Secondary);
      ar.addComponents(b);
    }
    rows.push(ar);
  }
  const head = `💣 **Мины** · ${g.name} · ставка ${g.bet} · бомб: ${g.bombs}`;
  const body = over ? over.text
    : k === 0 ? `Открывай клетки! Первая пустая даст **${fmtX(next)}**. Попадёшь на бомбу — ставка сгорит.`
      : `Открыто: **${k}** · сейчас **${fmtX(now)}** = **${Math.floor(g.bet * now)}** ${COIN} · следующая клетка: **${fmtX(next)}**\nЖми 💰, чтобы забрать, или рискни дальше.`;
  return { content: `${head}\n${body}\n-# ${foot(uid)}`, components: rows, allowedMentions: { parse: [] } };
}

async function mines(it) {
  const uid = it.user.id;
  const bet = it.options.getInteger('ставка') || 10;
  const bombs = it.options.getInteger('бомбы') || 3;
  const old = kv.get(mnKey(uid));
  if (old) { // незаконченная игра: забираем, что было открыто (или возвращаем ставку, если ничего не открыто)
    const k = old.open.length;
    settle({ user: { id: uid } }, 'mines', old.bet, k ? Math.floor(old.bet * minesMult(old.bombs, k)) : old.bet, `auto:${k}`);
    kv.del(mnKey(uid));
  }
  const no = takeBet(it, bet);
  if (no) return it.reply({ content: no, flags: MessageFlags.Ephemeral });
  const cells = shuffle([...Array(MINES.cells).keys()]);
  const g = { bet, bombs, name: nameOf(it), mines: cells.slice(0, bombs), open: [] };
  kv.set(mnKey(uid), g);
  await it.reply(minesView(uid, g));
}

async function onMinesButton(it) {
  const [, uid, what] = it.customId.split(':');
  if (it.user.id !== uid) return notYours(it);
  const g = kv.get(mnKey(uid));
  if (!g) return it.reply({ content: 'Эта игра уже закончилась. Новая — /mines', flags: MessageFlags.Ephemeral });
  if (what === 'cash') {
    const k = g.open.length;
    if (!k) return it.reply({ content: 'Сначала открой хотя бы одну клетку', flags: MessageFlags.Ephemeral });
    const m = minesMult(g.bombs, k);
    const win = settle({ user: { id: uid } }, 'mines', g.bet, Math.floor(g.bet * m), `cash:${k}`);
    kv.del(mnKey(uid));
    return it.update(minesView(uid, g, { over: { text: `💰 Забрал(а) на **${fmtX(m)}** — **+${win - g.bet}** ${COIN}${k >= 6 ? ' Вот это нервы! 😮' : ''}` } }));
  }
  const i = Number(what);
  if (g.open.includes(i)) return it.deferUpdate();
  if (g.mines.includes(i)) {
    settle({ user: { id: uid } }, 'mines', g.bet, 0, `boom:${g.open.length}`);
    kv.del(mnKey(uid));
    const tease = g.open.length ? pick(['Надо было забирать 😏', 'Жадность сгубила 💥', 'Так близко… 🙃']) : pick(['С первой клетки! Это талант 😅', 'Не повезло с самого начала 🙈']);
    return it.update(minesView(uid, g, { over: { hit: i, text: `💥 **БУМ!** ${tease} **−${g.bet}** ${COIN}` } }));
  }
  g.open.push(i);
  if (g.open.length === MINES.cells - g.bombs || minesMult(g.bombs, g.open.length) >= MINES.cap) { // открыл всё или дошёл до потолка — забираем
    const m = minesMult(g.bombs, g.open.length);
    const win = settle({ user: { id: uid } }, 'mines', g.bet, Math.floor(g.bet * m), `all:${g.open.length}`);
    kv.del(mnKey(uid));
    return it.update(minesView(uid, g, { over: { text: `🏆 **${m >= MINES.cap ? 'Максимальный множитель!' : 'Всё поле чистое!'}** ${fmtX(m)} — **+${win - g.bet}** ${COIN}` } }));
  }
  kv.set(mnKey(uid), g);
  return it.update(minesView(uid, g));
}

/* ============================ КРАШ ============================ */
// Точка взрыва: P(дожить до ×x) = (1 − edge) / x — отдача 94% при любой цели. С шансом edge ракета взрывается сразу.
export const CRASH = { edge: 0.06, max: 30, speed: 0.1, lobbySec: 20, tickMs: 2000 };
export function crashPoint() {
  const u = rnd(1_000_000) / 1_000_000;
  const x = (1 - CRASH.edge) / (1 - u);
  return Math.min(CRASH.max, Math.max(1, Math.floor(x * 100) / 100));
}
const multAt = (ms) => Math.floor(Math.exp(CRASH.speed * (ms / 1000)) * 100) / 100;
const timeFor = (mult) => (Math.log(mult) / CRASH.speed) * 1000;

const ROCKET = ['....w....', '...www...', '..wwcww..', '..wcccw..', '..wwcww..', '..wwwww..', '.rwwwwwr.', 'rr.www.rr', '...yoy...', '....y....'];
const ROCKET_COL = { w: '#f3ebe1', c: '#62a8ff', r: '#e5484d', y: '#ffd34d', o: '#ff9f43' };
function renderCrash(round, { mult, crashed }) {
  const W = 360, H = 200, r = new Raster(W, H, BG);
  r.rect(6, 6, W - 12, H - 12, PANEL);
  r.frame(6, 6, W - 12, H - 12, 3, crashed ? LOSE : '#62a8ff');
  const gx = 20, gy = 30, gw = W - 40, gh = H - 50;
  for (let i = 0; i <= 4; i++) r.rect(gx, gy + Math.round((gh * i) / 4), gw, 1, LINE);
  const tNow = timeFor(mult);
  const tMax = Math.max(8000, tNow * 1.15), mMax = Math.max(2, mult * 1.2);
  const px = (t) => gx + Math.round((t / tMax) * gw);
  const py = (m) => gy + gh - Math.round(((m - 1) / (mMax - 1)) * gh);
  let lx = px(0), ly = py(1);
  for (let t = 0; t <= tNow; t += tMax / 120) {
    const x = px(t), y = py(Math.exp(CRASH.speed * (t / 1000)));
    const steps = Math.max(Math.abs(x - lx), Math.abs(y - ly), 1);
    for (let s = 0; s <= steps; s++) r.rect(Math.round(lx + ((x - lx) * s) / steps), Math.round(ly + ((y - ly) * s) / steps), 3, 3, crashed ? LOSE : WIN);
    lx = x; ly = y;
  }
  const tx = px(tNow), ty = py(mult);
  if (crashed) {
    const boom = [[0, 0, '#ffd34d', 10], [-8, -6, '#ff9f43', 7], [7, -8, '#e5484d', 8], [-6, 8, '#e5484d', 6], [9, 5, '#ff9f43', 6]];
    for (const [dx, dy, c, s] of boom) r.rect(tx + dx - s / 2, ty + dy - s / 2, s, s, c);
  } else {
    ROCKET.forEach((row, j) => [...row].forEach((p, i) => { if (ROCKET_COL[p]) r.rect(tx - 12 + i * 3, ty - 26 + j * 3, 3, 3, ROCKET_COL[p]); }));
  }
  const label = `${crashed ? 'БАБАХ ' : ''}X${mult.toFixed(2).replace('.', ',')}`;
  r.text(label, W / 2, 14, { k: 3, color: crashed ? LOSE : mult >= 2 ? GOLD : TEXT, align: 'center', shadow: '#000000' });
  return r.png();
}

const crashRounds = new Map(); // channelId -> round
const crashOpenKey = 'crashOpen'; // { userId: bet } — вернуть ставки, если бот перезапустился посреди раунда

function crashButtons(round) {
  if (round.state === 'lobby') {
    return [new ActionRowBuilder().addComponents(
      ...[10, 25, 50, 100].map((b) => new ButtonBuilder().setCustomId(`cr:join:${b}`).setLabel(`Ставка ${b}`).setEmoji('🎟️').setStyle(ButtonStyle.Primary)),
    )];
  }
  if (round.state === 'fly') {
    return [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('cr:cash').setLabel('ЗАБРАТЬ').setEmoji('💰').setStyle(ButtonStyle.Success),
    )];
  }
  return [];
}
function crashText(round, mult) {
  const ps = [...round.players.values()];
  const list = ps.map((p) => `${p.cashed ? `✅ **${p.name}** — ×${p.at.toFixed(2)} → +${p.win - p.bet}` : round.state === 'done' ? `💥 ${p.name} — −${p.bet}` : `🚀 ${p.name} — ${p.bet}`}`).join('\n') || '_пока никого_';
  const head = round.state === 'lobby'
    ? `🚀 **Краш** — старт через **${Math.max(0, Math.ceil((round.startAt - Date.now()) / 1000))}** с. Жми ставку, чтобы полететь!`
    : round.state === 'fly' ? `🚀 **Краш** — летим! **×${mult.toFixed(2)}** — жми **ЗАБРАТЬ**, пока не взорвалось!`
      : `💥 **Краш** — ракета взорвалась на **×${round.cp.toFixed(2)}**`;
  return `${head}\n${list}`.slice(0, 1990);
}
function saveCrashOpen() {
  const open = {};
  for (const r of crashRounds.values()) for (const [id, p] of r.players) if (!p.cashed && r.state !== 'done') open[id] = (open[id] || 0) + p.bet;
  kv.set(crashOpenKey, open);
}
/** После перезапуска: вернуть ставки из незавершённых раундов */
export function crashRecover() {
  const open = kv.get(crashOpenKey) || {};
  for (const [id, bet] of Object.entries(open)) addCoins(id, bet, 'казино: возврат (краш прерван)');
  if (Object.keys(open).length) info(`Краш: возвращено ставок после перезапуска — ${Object.keys(open).length}`);
  kv.set(crashOpenKey, {});
}

function joinCrash(it, round, bet) {
  if (round.players.has(it.user.id)) return 'Ты уже в этом раунде 🚀';
  const no = takeBet(it, bet);
  if (no) return no;
  round.players.set(it.user.id, { name: nameOf(it), bet, cashed: false });
  saveCrashOpen();
  return null;
}

async function crash(it) {
  const bet = it.options.getInteger('ставка') || 10;
  const chId = it.channelId;
  let round = crashRounds.get(chId);
  if (round && round.state === 'fly') return it.reply({ content: '🚀 Ракета уже летит — дождись следующего раунда', flags: MessageFlags.Ephemeral });
  if (round && round.state === 'lobby') {
    const no = joinCrash(it, round, bet);
    return it.reply({ content: no || `🎟️ Ты в раунде со ставкой **${bet}** ${COIN}! Старт через ${Math.ceil((round.startAt - Date.now()) / 1000)} с.`, flags: MessageFlags.Ephemeral });
  }
  round = { state: 'lobby', players: new Map(), startAt: Date.now() + CRASH.lobbySec * 1000, cp: crashPoint(), msg: null };
  const no = joinCrash(it, round, bet);
  if (no) return it.reply({ content: no, flags: MessageFlags.Ephemeral });
  crashRounds.set(chId, round);
  const resp = await it.reply({ content: crashText(round, 1), components: crashButtons(round), files: [new AttachmentBuilder(renderCrash(round, { mult: 1, crashed: false }), { name: 'crash.png' })], allowedMentions: { parse: [] }, withResponse: true });
  round.msg = resp.resource.message;
  runCrash(chId, round).catch((e) => { warn(`Краш: ${e.message}`); crashRounds.delete(chId); });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function runCrash(chId, round) {
  const edit = (o) => round.msg.edit({ allowedMentions: { parse: [] }, ...o }).catch((e) => warn(`Краш: правка — ${e.message}`));
  while (Date.now() < round.startAt - 1000) {
    await sleep(Math.min(5000, round.startAt - Date.now() - 900));
    await edit({ content: crashText(round, 1), components: crashButtons(round) });
  }
  await sleep(Math.max(0, round.startAt - Date.now()));
  round.state = 'fly';
  round.t0 = Date.now();
  const crashAt = round.t0 + timeFor(round.cp);
  while (Date.now() < crashAt) {
    const mult = multAt(Date.now() - round.t0);
    await edit({ content: crashText(round, mult), components: crashButtons(round), files: [new AttachmentBuilder(renderCrash(round, { mult, crashed: false }), { name: 'crash.png' })], attachments: [] });
    if ([...round.players.values()].every((p) => p.cashed)) { await sleep(Math.max(0, crashAt - Date.now())); break; }
    await sleep(Math.min(CRASH.tickMs, Math.max(0, crashAt - Date.now())));
  }
  round.state = 'done';
  for (const [id, p] of round.players) if (!p.cashed) settle({ user: { id } }, 'crash', p.bet, 0, `boom@${round.cp}`);
  saveCrashOpen();
  crashRounds.delete(chId);
  const best = [...round.players.values()].filter((p) => p.cashed).sort((a, b) => b.at - a.at)[0];
  await edit({
    content: `${crashText(round, round.cp)}${best ? `\n🏆 Лучший вылет — **${best.name}** на ×${best.at.toFixed(2)}` : ''}\n-# новый раунд — /crash`,
    components: [], files: [new AttachmentBuilder(renderCrash(round, { mult: round.cp, crashed: true }), { name: 'crash.png' })], attachments: [],
  });
}

async function onCrashButton(it) {
  const round = crashRounds.get(it.channelId);
  const [, action, amount] = it.customId.split(':');
  if (!round || (round.msg && round.msg.id !== it.message.id)) return it.reply({ content: 'Этот раунд уже закончился. Новый — /crash', flags: MessageFlags.Ephemeral });
  if (action === 'join') {
    if (round.state !== 'lobby') return it.reply({ content: 'Поздно — ракета уже взлетела 🚀', flags: MessageFlags.Ephemeral });
    const no = joinCrash(it, round, Number(amount));
    return it.reply({ content: no || `🎟️ Ты в раунде со ставкой **${amount}** ${COIN}!`, flags: MessageFlags.Ephemeral });
  }
  if (action === 'cash') {
    const p = round.players.get(it.user.id);
    if (!p) return it.reply({ content: 'Ты не в этом раунде', flags: MessageFlags.Ephemeral });
    if (p.cashed) return it.reply({ content: `Ты уже забрал(а) на ×${p.at.toFixed(2)}`, flags: MessageFlags.Ephemeral });
    const now = Date.now();
    const mult = multAt(now - round.t0);
    if (round.state !== 'fly' || mult >= round.cp) return it.reply({ content: '💥 Не успел(а)! Ракета уже взорвалась.', flags: MessageFlags.Ephemeral });
    p.cashed = true; p.at = mult;
    p.win = settle({ user: { id: it.user.id } }, 'crash', p.bet, Math.floor(p.bet * mult), `cash@${mult}/${round.cp}`);
    saveCrashOpen();
    return it.reply({ content: `💰 Забрал(а) на **×${mult.toFixed(2)}** — **+${p.win - p.bet}** ${COIN}`, flags: MessageFlags.Ephemeral });
  }
}

/* ============================ команды ============================ */
const betOpt = (o) => o.setName('ставка').setDescription('Ставка (5–200, по умолчанию 10)').setMinValue(5).setMaxValue(200).setRequired(false);
export const games3Commands = [
  new SlashCommandBuilder().setName('blackjack').setDescription('🃏 Блэкджек против Клода: набери 21').addIntegerOption(betOpt)
    .addStringOption((o) => o.setName('режим').setDescription('Один на один (по умолчанию), общий стол до 5 игроков или субботний турнир').setRequired(false)
      .addChoices({ name: '🃏 Один на один', value: 'solo' }, { name: '👥 Общий стол', value: 'table' }, { name: '🏆 Турнир', value: 'tour' })),
  new SlashCommandBuilder().setName('mines').setDescription('💣 Мины: открывай клетки, множитель растёт — забери, пока не взорвалось').addIntegerOption(betOpt)
    .addIntegerOption((o) => o.setName('бомбы').setDescription(`Сколько бомб на поле (${MINES.minBombs}–${MINES.maxBombs}, по умолчанию 3) — больше бомб, быстрее растёт множитель`).setMinValue(MINES.minBombs).setMaxValue(MINES.maxBombs).setRequired(false)),
  new SlashCommandBuilder().setName('crash').setDescription('🚀 Краш на всех: множитель растёт — успей забрать до взрыва').addIntegerOption(betOpt),
].map((c) => c.toJSON());

export async function onGames3Command(it) {
  const fn = { blackjack, mines, crash }[it.commandName];
  if (!fn) return false;
  await fn(it);
  return true;
}
export async function onGames3Component(it) {
  const id = it.customId || '';
  if (id.startsWith('bj:')) await onBjButton(it);
  else if (id.startsWith('mn:')) await onMinesButton(it);
  else if (id.startsWith('cr:')) await onCrashButton(it);
  else return false;
  return true;
}
