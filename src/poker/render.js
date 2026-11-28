/**
 * ♠️ Покер: картинки. Стол сверху (сукно, места, карты, ставки, кнопка дилера, банк),
 * личные карты игрока и памятка по комбинациям. Пиксельный стиль, как у блэкджека.
 */
import { Raster, cloneRaster, normText } from '../pixel.js';
import { spriteCanvas } from '../sprites.js';
import { BG, GOLD, TEXT, MUTED, WIN, LOSE } from '../slots.js';
import { isRed, rankLabel, shortName, potTotal, bestFive, parseCards } from './engine.js';

/* ---------- карты ---------- */
const SUIT_ART = [ // ♠ ♥ ♦ ♣
  ['...#...', '..###..', '.#####.', '#######', '###.###', '...#...', '..###..'],
  ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'],
  ['...#...', '..###..', '.#####.', '#######', '.#####.', '..###..', '...#...'],
  ['..###..', '..###..', '##.#.##', '#######', '##.#.##', '...#...', '..###..'],
];
const RED = '#d93a3a', INK = '#1d1d24', FACE = '#f6f1ea', SHADOW = '#0b0908', BACK = '#d97757', BACK2 = '#b85d40';
function drawSuit(r, s, x, y, k, color) {
  SUIT_ART[s].forEach((row, j) => [...row].forEach((p, i) => { if (p === '#') r.rect(x + i * k, y + j * k, k, k, color); }));
}
const SIZES = { L: { w: 46, h: 64 }, S: { w: 30, h: 42 } };
/** Затемнить прямоугольник (карты, которые не вошли в лучшую пятёрку) */
function darken(r, x, y, w, h, f = 0.45) {
  for (let j = Math.max(0, y); j < Math.min(r.h, y + h); j++) {
    for (let i = Math.max(0, x); i < Math.min(r.w, x + w); i++) {
      const p = (j * r.w + i) * 4;
      r.buf[p] = r.buf[p] * f; r.buf[p + 1] = r.buf[p + 1] * f; r.buf[p + 2] = r.buf[p + 2] * f;
    }
  }
}
/** Карта c (число) или рубашка (c = null). size: L — крупная, S — маленькая. hl — подсветить, dim — затемнить */
export function drawCard(r, c, x, y, size = 'L', { hl = false, dim = false } = {}) {
  const { w, h } = SIZES[size];
  if (hl) r.rect(x - 2, y - 2, w + 4, h + 4, GOLD);
  else r.rect(x + 2, y + 2, w, h, SHADOW);
  if (dim) {
    drawCard(r, c, x, y, size);
    darken(r, x, y, w + 2, h + 2);
    return;
  }
  r.rect(x + 2, y, w - 4, h, FACE); r.rect(x, y + 2, w, h - 4, FACE);
  if (c === null || c === undefined) {
    r.rect(x + 3, y + 3, w - 6, h - 6, BACK);
    for (let j = 0; j < h - 6; j += 4) for (let i = (j / 4) % 2 ? 2 : 0; i < w - 6; i += 4) r.rect(x + 3 + i, y + 3 + j, 2, 2, BACK2);
    return;
  }
  const col = isRed(c) ? RED : INK;
  if (size === 'L') {
    r.text(rankLabel(c >> 2), x + 4, y + 4, { k: 2, color: col });
    drawSuit(r, c & 3, x + 4, y + 21, 1, col);
    drawSuit(r, c & 3, x + w - 4 - 21, y + h - 4 - 21, 3, col);
  } else {
    r.text(rankLabel(c >> 2), x + 3, y + 3, { k: 2, color: col });
    drawSuit(r, c & 3, x + w - 3 - 14, y + h - 3 - 14, 2, col);
  }
}
const slot = (r, x, y, size = 'L') => r.frame(x, y, SIZES[size].w, SIZES[size].h, 2, '#185c3b');

/* ---------- примитивы ---------- */
function ellipse(r, cx, cy, rx, ry, col) {
  for (let y = Math.ceil(cy - ry); y <= Math.floor(cy + ry); y++) {
    const dy = (y + 0.5 - cy) / ry;
    if (dy * dy > 1) continue;
    const dx = rx * Math.sqrt(1 - dy * dy);
    r.rect(Math.round(cx - dx), y, Math.round(2 * dx), 1, col);
  }
}
function disc(r, x, y, d, col) {
  for (let j = 0; j < d; j++) {
    const dy = (j + 0.5 - d / 2) / (d / 2);
    const dx = Math.sqrt(Math.max(0, 1 - dy * dy)) * d / 2;
    r.rect(Math.round(x + d / 2 - dx), y + j, Math.round(2 * dx), 1, col);
  }
}
function chip(r, x, y) {
  disc(r, x, y, 14, '#8a6a12');
  disc(r, x + 1, y + 1, 12, '#e8c04a');
  disc(r, x + 4, y + 4, 6, '#fff3c4');
}
function chips(r, x, y, n, align = 'center') {
  const tw = Raster.textWidth(String(n), 2);
  const w = 18 + tw;
  const x0 = align === 'center' ? Math.round(x - w / 2) : align === 'right' ? x - w : x;
  chip(r, x0, y);
  r.text(String(n), x0 + 18, y, { k: 2, color: TEXT, shadow: '#0b2a1a' });
}
const PALETTE = ['#4f7cff', '#c85bd6', '#3fae6a', '#e0884a', '#d6455d', '#2fa7b8', '#8a6bff', '#b8962f'];
const hashId = (s) => { let h = 7; for (const ch of String(s)) h = (h * 31 + ch.codePointAt(0)) >>> 0; return h; };
const fit = (name, n) => { const s = normText(name) || '?'; return s.length > n ? s.slice(0, n - 1) + '.' : s; };

/* ---------- стол ---------- */
const W = 680, H = 430, CX = 340, CY = 215;
export const SEATS = [
  { x: 205, y: 381, side: 'b' },
  { x: 82, y: 215, side: 'l' },
  { x: 205, y: 49, side: 't' },
  { x: 475, y: 49, side: 't' },
  { x: 598, y: 215, side: 'r' },
  { x: 475, y: 381, side: 'b' },
];
let BASE = null;
function base() {
  if (BASE) return BASE;
  const r = new Raster(W, H, BG);
  ellipse(r, CX, CY, 306, 178, '#2a160f');
  ellipse(r, CX, CY, 302, 174, '#5a3324');
  ellipse(r, CX, CY, 294, 166, '#6e3f2b');
  ellipse(r, CX, CY, 286, 158, '#123f29');
  ellipse(r, CX, CY, 282, 154, '#1d6b45');
  ellipse(r, CX, CY, 236, 116, '#22794f');
  ellipse(r, CX, CY, 234, 114, '#1d6b45');
  r.text('ПОКЕР КЛОДА', CX, 268, { k: 2, color: '#1a6040', align: 'center' });
  BASE = r;
  return r;
}

function avatar(r, s, x, y, mood) {
  if (s.kind === 'claude') {
    r.rect(x, y, 34, 34, '#2b1d17');
    r.sprite(spriteCanvas(mood || 'cool'), x + 4, y + 5, 1);
    return;
  }
  r.rect(x, y, 34, 34, PALETTE[hashId(s.id) % PALETTE.length]);
  r.text((normText(s.name) || '?')[0], x + 17, y + 7, { k: 3, color: '#ffffff', align: 'center' });
  if (s.kind === 'bot') r.rect(x + 26, y + 2, 6, 6, '#ffffff'); // значок «бот»
}

/**
 * Картинка стола. opts: { mood — настроение Клода, center — надпись в центре без раздачи }
 */
export function renderTable(T, { mood = 'cool', center = null } = {}) {
  const r = cloneRaster(base());
  const h = T.hand;
  const end = h?.phase === 'end';
  const res = end ? h.result : null;
  // углы
  r.text(h ? `#${h.no}` : '', 10, 8, { k: 2, color: MUTED });
  r.text(T.coins ? `${T.sb}/${T.bb}` : `ФИШКИ ${T.sb}/${T.bb}`, W - 10, 8, { k: 2, color: MUTED, align: 'right' });
  // общие карты и банк
  const bx = CX - 127, by = 184;
  for (let k = 0; k < 5; k++) slot(r, bx + k * 52, by);
  let five = null;
  if (res?.showdown) {
    const main = res.pots[0]?.winners?.[0];
    if (main !== undefined) five = new Set(bestFive([...T.seats[main].cards, ...h.board]).five);
  }
  (h?.board || []).forEach((c, k) => drawCard(r, c, bx + k * 52, by, 'L', { hl: !!five?.has(c), dim: !!five && !five.has(c) }));
  if (h) {
    r.text(`БАНК ${potTotal(T)}`, CX, 160, { k: 2, color: GOLD, align: 'center', shadow: '#0b2a1a' });
    if (!end) r.text({ preflop: 'ПРЕФЛОП', flop: 'ФЛОП', turn: 'ТЁРН', river: 'РИВЕР' }[h.street], CX, 140, { k: 2, color: '#9fd8b6', align: 'center' });
  } else if (center) r.text(center, CX, 160, { k: 2, color: TEXT, align: 'center', shadow: '#0b2a1a' });

  // места
  T.seats.forEach((s, i) => {
    const sp = SEATS[i];
    if (!s) {
      r.rect(sp.x - 75, sp.y - 23, 150, 46, '#2a231c');
      r.rect(sp.x - 73, sp.y - 21, 146, 42, '#14110e');
      r.text('СВОБОДНО', sp.x, sp.y - 6, { k: 2, color: '#4a4036', align: 'center' });
      return;
    }
    const x0 = sp.x - 75, y0 = sp.y - 23;
    const inHand = !!(h && s.inHand);
    const folded = inHand && s.folded;
    const active = !!(h && h.phase === 'bet' && h.toAct === i);
    const gain = res?.net?.[i] || 0;
    const winner = !!res && (gain > 0 || (res.showdown && res.pots.some((p) => p.elig.length > 1 && p.winners?.includes(i))));
    r.rect(x0, y0, 150, 46, winner ? WIN : active ? GOLD : '#3a3128');
    r.rect(x0 + 2, y0 + 2, 146, 42, active ? '#2e2614' : folded ? '#120f0c' : '#1b1612');
    avatar(r, s, x0 + 6, y0 + 6, s.kind === 'claude' ? (active ? 'thinking' : mood) : null);
    r.text(fit(s.name, 8), x0 + 46, y0 + 6, { k: 2, color: folded || s.sitOut ? MUTED : TEXT });
    let line = String(s.stack), col = GOLD;
    if (s.sitOut) { line = 'ОТОШЁЛ'; col = MUTED; }
    else if (inHand && s.allIn && !end) { line = 'ВА-БАНК'; col = LOSE; }
    else if (s.stack === 0 && !inHand) { line = 'БАНКРОТ'; col = MUTED; }
    else if (folded) { line = `${s.stack} ПАС`; col = MUTED; }
    else if (s.leaving) { line = `${s.stack} УХОДИТ`; col = MUTED; }
    r.text(line, x0 + 46, y0 + 26, { k: 2, color: col });

    // карты игрока
    const cx = sp.x - 32, cy = sp.side === 'b' ? sp.y - 73 : sp.y + 29;
    if (inHand && !folded) {
      const open = (end && res.showdown && res.shown.includes(i)) || (h.reveal && !end) || (end && h.reveal);
      const hl = open && res?.showdown && winner ? new Set(bestFive([...s.cards, ...h.board]).five) : null;
      s.cards.forEach((c, k) => drawCard(r, open ? c : null, cx + k * 34, cy, 'S', { hl: !!hl?.has(c), dim: !!hl && !hl.has(c) }));
    }
    // подпись комбинации / выигрыша
    const ly = sp.side === 'b' ? sp.y - 92 : sp.y + 77;
    if (end && inHand && !folded) {
      const label = res.showdown && res.scores[i] !== undefined ? normText(shortName(res.scores[i])) : '';
      const txt = [label, gain > 0 ? `+${gain}` : ''].filter(Boolean).join(' ');
      if (txt) {
        const tw = Raster.textWidth(txt, 2);
        const lx = Math.max(tw / 2 + 6, Math.min(W - tw / 2 - 6, sp.x)); // не вылезать за край картинки
        r.rect(lx - tw / 2 - 5, ly - 3, tw + 10, 20, '#0f0c0a');
        r.text(txt, lx, ly, { k: 2, color: winner ? WIN : TEXT, align: 'center' });
      }
    }
    // ставка на этой улице
    if (h && !end && s.bet > 0) {
      if (sp.side === 'b') chips(r, sp.x, sp.y - 92, s.bet);
      else if (sp.side === 't') chips(r, sp.x, sp.y + 80, s.bet);
      else if (sp.side === 'l') chips(r, sp.x + 82, sp.y - 7, s.bet, 'left');
      else chips(r, sp.x - 82, sp.y - 7, s.bet, 'right');
    }
    // кнопка дилера
    if (h && T.button === i) {
      const [dx, dy] = sp.side === 'b' ? [sp.x + 42, sp.y - 46] : sp.side === 't' ? [sp.x + 42, sp.y + 30] : sp.side === 'l' ? [sp.x + 38, sp.y + 30] : [sp.x - 56, sp.y + 30];
      disc(r, dx, dy, 18, '#c9c3bd');
      disc(r, dx + 1, dy + 1, 16, '#ffffff');
      r.text('D', dx + 9, dy + 2, { k: 2, color: INK, align: 'center' });
    }
  });

  // итог раздачи
  if (res) {
    const lines = [];
    for (const p of res.pots) {
      const amount = p.amount - (p.ret || 0); // неуравненная ставка просто вернулась — это не выигрыш
      if (!p.winners?.length || amount <= 0) continue;
      const names = p.winners.map((w) => fit(T.seats[w]?.name || '?', 10)).join(' И ');
      lines.push(`${names} ${p.winners.length > 1 ? 'ДЕЛЯТ' : 'БЕРЁТ'} ${amount}`);
    }
    lines.slice(0, 2).forEach((t, k) => {
      const tw = Raster.textWidth(t, 2);
      const y = 258 + k * 22;
      r.rect(CX - tw / 2 - 8, y - 4, tw + 16, 22, '#0f0c0a');
      r.frame(CX - tw / 2 - 8, y - 4, tw + 16, 22, 2, GOLD);
      r.text(t, CX, y, { k: 2, color: GOLD, align: 'center' });
    });
  }
  return r.png();
}

/** Личные карты игрока: две свои + стол; лучшая пятёрка подсвечена */
export function renderHand(hole, board, five = null) {
  const r = new Raster(396, 104, BG);
  const hl = five ? new Set(five) : null;
  const opt = (c) => ({ hl: !!hl?.has(c), dim: !!hl && !hl.has(c) });
  r.text('ТВОИ', 12, 8, { k: 2, color: MUTED });
  r.text('СТОЛ', 130, 8, { k: 2, color: MUTED });
  hole.forEach((c, k) => drawCard(r, c, 12 + k * 52, 30, 'L', opt(c)));
  r.rect(118, 30, 2, 64, '#3a3128');
  for (let k = 0; k < 5; k++) {
    const x = 130 + k * 52;
    if (board[k] !== undefined) drawCard(r, board[k], x, 30, 'L', opt(board[k]));
    else r.frame(x, 30, 46, 64, 2, '#3a3128');
  }
  return r.png();
}

/** Памятка: комбинации от сильной к слабой */
let RULES = null;
export function renderRules() {
  if (RULES) return RULES;
  const rows = [
    ['РОЯЛ-ФЛЕШ', 'As Ks Qs Js 10s'], ['СТРИТ-ФЛЕШ', '9h 8h 7h 6h 5h'], ['КАРЕ', 'Qc Qd Qh Qs 7d'], ['ФУЛЛ-ХАУС', 'Ks Kh Kd 4c 4h'],
    ['ФЛЕШ', 'Ad Jd 9d 6d 3d'], ['СТРИТ', '10c 9d 8s 7h 6c'], ['ТРОЙКА', '7s 7h 7d Kc 2s'], ['ДВЕ ПАРЫ', 'Jh Jc 5s 5d Ac'],
    ['ПАРА', '10h 10s Kd 6c 3h'], ['СТАРШАЯ КАРТА', 'Ac Qh 9s 6d 2c'],
  ];
  const r = new Raster(400, 46 + rows.length * 50, BG);
  r.text('КОМБИНАЦИИ: ОТ СИЛЬНОЙ К СЛАБОЙ', 200, 14, { k: 2, color: GOLD, align: 'center' });
  rows.forEach(([name, cards], k) => {
    const y = 40 + k * 50;
    r.text(`${k + 1}.`, 12, y + 14, { k: 2, color: MUTED });
    parseCards(cards).forEach((c, j) => drawCard(r, c, 44 + j * 34, y, 'S'));
    r.text(name, 222, y + 14, { k: 2, color: TEXT });
  });
  RULES = r.png();
  return RULES;
}
