/**
 * 🎰 Игровые автоматы на пиксель-монеты — движок, таблицы выплат и анимированные GIF.
 *
 * Все результаты считаются ДО отрисовки честным генератором (crypto.randomInt), анимация лишь показывает их.
 * Отдача (RTP) каждой игры посчитана точно — см. exactRtp() и scripts/check-casino.mjs.
 *
 *  🍒 «Фрукты»  — частые мелкие выигрыши + общий джекпот (🟧🟧🟧).
 *  💎 «Сокровища» — выигрыши редкие, но крупные (до ×500).
 *  🟧 «Клод»     — символы — эмоции Клода, средний риск.
 *  🎡 Колесо фортуны — 12 секторов от ×0 до ×10.
 *  🪙 Монетка    — орёл/решка, ×1.9.
 */
import crypto from 'node:crypto';
import { Raster, rastersToGif, cloneRaster } from './pixel.js';
import { spriteCanvas } from './sprites.js';

const rnd = (n) => crypto.randomInt(n);           // целое [0, n)
const pickWeighted = (items) => {                 // items: [{w}]
  const total = items.reduce((a, s) => a + s.w, 0);
  let r = rnd(total);
  for (const s of items) { if (r < s.w) return s; r -= s.w; }
  return items[items.length - 1];
};

/* =================== пиксельные символы 12×12 =================== */
const ART = {
  cherry: ['......gg....', '.....gg.....', '....g..g....', '...g....g...', '..g......g..', '.rr.....rr..', 'rrrr...rrrr.', 'rwrr...rwrr.', 'rrrr...rrrr.', '.rr.....rr..'],
  lemon: ['............', '....yyyy....', '..yyyyyyyy..', '.yywyyyyyyy.', 'yywyyyyyyyyy', 'yyyyyyyyyyyy', 'yyyyyyyyyyyy', '.yyyyyyyyyy.', '..yyyyyyyy..', '....yyyy....'],
  grape: ['.....g......', '....gg......', '...pp.pp....', '..plpppppp..', '..pppppppp..', '...pplppp...', '...pppppp...', '....pppp....', '.....pp.....'],
  bell: ['.....yy.....', '....yyyy....', '...yyyyyy...', '...wyyyyy...', '..ywyyyyyy..', '..yyyyyyyy..', '.yyyyyyyyyy.', 'yyyyyyyyyyyy', '.....bb.....'],
  star: ['.....yy.....', '.....yy.....', '....yyyy....', 'yyyyyyyyyyyy', '.yyyywyyyyy.', '..yyyyyyyy..', '..yyyyyyyy..', '.yyyy..yyyy.', '.yyy....yyy.', 'yy........yy'],
  gem: ['..cccccccc..', '.cwcccccwcc.', 'cccccccccccc', '.cccccccccc.', '..cccccccc..', '...cccccc...', '....cccc....', '.....cc.....'],
  claude: ['............', '..oooooooo..', '..okooooko..', '..okooooko..', 'oooooooooooo', 'oooooooooooo', '..oooooooo..', '..oooooooo..', '...o.o.o.o..', '...o.o.o.o..'],
  bar: ['............', '............', '...yyyyyy...', '..yyyyyyyy..', '.ywyyyyyyyy.', 'yyyyyyyyyyyy', 'yyyyyyyyyyyy', 'bbbbbbbbbbbb'],
  crown: ['............', 'y...yy...y..', 'yy.yyyy.yy..', 'yyyyyyyyyy..', 'yryyyyyyry..', 'yyyyyyyyyy..', 'yyyyyyyyyy..'],
  skull: ['...wwwwww...', '..wwwwwwww..', '.wwwwwwwwww.', '.wkkwwwwkkw.', '.wkkwwwwkkw.', '.wwwwkkwwww.', '..wwwwwwww..', '...wkwkwkw..', '...wwwwwww..'],
  seven: ['rrrrrrrrrr..', 'rwrrrrrrrr..', '.......rr...', '......rr....', '.....rr.....', '....rr......', '....rr......', '...rr.......', '...rr.......', '...rr.......'],
};
const COLORS = { g: '#5ed38a', r: '#e5484d', w: '#ffffff', y: '#ffd34d', p: '#a77bff', l: '#d4bfff', b: '#8e4a33', c: '#7fe0ff', o: '#d97757', k: '#1c1310' };

function artCanvas(name, recolor = {}) {
  const rows = ART[name];
  const h = rows.length, w = 12;
  const px = new Array(w * h).fill(null);
  rows.forEach((row, y) => [...row].forEach((ch, x) => { if (ch !== '.') px[y * w + x] = recolor[ch] || COLORS[ch]; }));
  // автоматический тёмный контур
  const out = px.slice();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (px[y * w + x]) continue;
    const n = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => { const X = x + dx, Y = y + dy; return X >= 0 && Y >= 0 && X < w && Y < h && px[Y * w + X]; });
    if (n) out[y * w + x] = '#1c1310';
  }
  return { w, h, get: (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? out[y * w + x] : null) };
}

/* =================== автоматы =================== */
// sym: id, w — вес на барабане, m3 — множитель за три одинаковых, m2 — за две одинаковых, art — картинка
// 💀 череп: отрицательный множитель — два черепа забирают ещё одну ставку сверху, три — ещё три ставки
export const MACHINES = {
  fruits: {
    name: '🍒 Фрукты', color: '#d97757', desc: 'Частые мелкие выигрыши и общий джекпот за 🟧🟧🟧',
    jackpot: true,
    symbols: [
      { id: 'cherry', e: '🍒', w: 30, m3: 5, m2: 1.5 },
      { id: 'lemon', e: '🍋', w: 24, m3: 7, m2: 1.5 },
      { id: 'grape', e: '🍇', w: 18, m3: 12, m2: 1.5 },
      { id: 'bell', e: '🔔', w: 12, m3: 25, m2: 1.5 },
      { id: 'star', e: '⭐', w: 7, m3: 49, m2: 1.5 },
      { id: 'gem', e: '💎', w: 3, m3: 123, m2: 1.5 },
      { id: 'claude', e: '🟧', w: 5, m3: 'JP', m2: 3.7 },
      { id: 'skull', e: '💀', w: 9, m3: -3, m2: -1, bad: true },
    ],
  },
  treasure: {
    name: '💎 Сокровища', color: '#7fe0ff', desc: 'Редкие, но крупные выигрыши — до ×777',
    symbols: [
      { id: 'ruby', art: 'gem', recolor: { c: '#e5484d' }, e: '🔴', w: 30, m3: 8, m2: 0.6 },
      { id: 'emerald', art: 'gem', recolor: { c: '#5ed38a' }, e: '🟢', w: 25, m3: 12, m2: 0.6 },
      { id: 'sapphire', art: 'gem', recolor: { c: '#62a8ff' }, e: '🔵', w: 20, m3: 22, m2: 1.3 },
      { id: 'diamond', art: 'gem', e: '💎', w: 11, m3: 58, m2: 1.9 },
      { id: 'bar', e: '🟨', w: 8, m3: 91, m2: 2.6 },
      { id: 'crown', e: '👑', w: 4, m3: 227, m2: 5.2 },
      { id: 'seven', e: '7️⃣', w: 2, m3: 777, m2: 10.4 },
      { id: 'skull', e: '💀', w: 10, m3: -3, m2: -1, bad: true },
    ],
  },
  claude: {
    name: '🟧 Клод', color: '#eb9b7d', desc: 'Собери три одинаковых настроения Клода',
    symbols: [
      { id: 'happy', sprite: 'happy', e: '😊', w: 26, m3: 9, m2: 1.2 },
      { id: 'cool', sprite: 'cool', e: '😎', w: 22, m3: 12, m2: 1.2 },
      { id: 'sleepy', sprite: 'sleepy', e: '😴', w: 18, m3: 19, m2: 1.2 },
      { id: 'angry', sprite: 'angry', e: '😠', w: 14, m3: 27, m2: 1.2 },
      { id: 'love', sprite: 'love', e: '🥰', w: 10, m3: 56, m2: 1.9 },
      { id: 'shocked', sprite: 'shocked', e: '😱', w: 6, m3: 112, m2: 2.5 },
      { id: 'party', sprite: 'party', e: '🥳', w: 4, m3: 274, m2: 3.7 },
      { id: 'skull', e: '💀', w: 9, m3: -3, m2: -1, bad: true },
    ],
  },
};

/** Выплата за три символа (без учёта ставки): множитель или 'JP' */
export function evaluate(machine, ids) {
  const m = MACHINES[machine];
  const count = {};
  for (const id of ids) count[id] = (count[id] || 0) + 1;
  const [id, n] = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
  const sym = m.symbols.find((s) => s.id === id);
  if (n === 3) return { kind: sym.m3 === 'JP' ? 'jackpot' : sym.m3 < 0 ? 'bomb' : 'three', mult: sym.m3 === 'JP' ? 0 : sym.m3, sym };
  if (n === 2) return { kind: sym.m2 < 0 ? 'bomb' : 'two', mult: sym.m2, sym };
  return { kind: 'none', mult: 0, sym: null };
}

/** Точная теоретическая отдача (перебор всех 7³ комбинаций), без джекпота */
export function exactRtp(machine) {
  const m = MACHINES[machine];
  const W = m.symbols.reduce((a, s) => a + s.w, 0);
  let rtp = 0, pWin = 0, pJackpot = 0, pProfit = 0, pPenalty = 0;
  for (const a of m.symbols) for (const b of m.symbols) for (const c of m.symbols) {
    const p = (a.w / W) * (b.w / W) * (c.w / W);
    const r = evaluate(machine, [a.id, b.id, c.id]);
    if (r.kind === 'jackpot') pJackpot += p;
    rtp += p * r.mult;
    if (r.mult > 0 || r.kind === 'jackpot') pWin += p;
    if (r.mult > 1 || r.kind === 'jackpot') pProfit += p;
    if (r.mult < 0) pPenalty += p;
  }
  return { rtp, pWin, pProfit, pJackpot, pPenalty };
}

export function spinReels(machine) {
  const m = MACHINES[machine];
  return [0, 1, 2].map(() => pickWeighted(m.symbols).id);
}

/* ---------- колесо фортуны ---------- */
// 12 секторов по кругу; у каждого свой вес (шанс)
export const WHEEL = [
  { m: 0, w: 10 }, { m: 1.5, w: 9 }, { m: 0.5, w: 12 }, { m: 2, w: 9 }, { m: -1, w: 6 }, { m: 1, w: 12 },
  { m: 3, w: 4 }, { m: 0.5, w: 12 }, { m: -2, w: 3 }, { m: 1.5, w: 9 }, { m: 10, w: 1 }, { m: 1, w: 12 },
];
export function wheelRtp() {
  const W = WHEEL.reduce((a, s) => a + s.w, 0);
  const p = (fn) => WHEEL.filter(fn).reduce((a, s) => a + s.w / W, 0);
  return { rtp: WHEEL.reduce((a, s) => a + (s.w / W) * s.m, 0), pWin: p((s) => s.m > 0), pProfit: p((s) => s.m > 1), pPenalty: p((s) => s.m < 0) };
}
export function spinWheel() {
  const items = WHEEL.map((s, i) => ({ ...s, i }));
  return pickWeighted(items).i;
}

/* ---------- монетка ---------- */
export const COIN_MULT = 1.95;
/** Шанс, что монета встанет на ребро (из 1000), — тогда штраф: забирается ещё одна ставка */
export const COIN_EDGE = 20;

/** Джекпот «Фруктов»: стартовая сумма и доля каждой ставки, которая идёт в банк */
export const JACKPOT = { seed: 300, share: 0.03 };
export const flipCoin = () => { const x = rnd(1000); return x < COIN_EDGE ? 'edge' : x % 2 ? 'heads' : 'tails'; };
export const coinRtp = () => ({ rtp: ((1000 - COIN_EDGE) / 2000) * COIN_MULT - COIN_EDGE / 1000, pWin: (1000 - COIN_EDGE) / 2000, pProfit: (1000 - COIN_EDGE) / 2000, pPenalty: COIN_EDGE / 1000 });

/* =================== отрисовка =================== */
export const BG = '#17130f', PANEL = '#26201a', LINE = '#3a3128', DARK = '#0f0c0a', GOLD = '#ffd34d', TEXT = '#f3ebe1', MUTED = '#a99d8f', WIN = '#5ed38a', LOSE = '#e5484d';
const symCache = new Map();
function symbolCanvas(machine, id) {
  const key = `${machine}:${id}`;
  if (symCache.has(key)) return symCache.get(key);
  const s = MACHINES[machine].symbols.find((x) => x.id === id);
  const c = s.sprite ? spriteCanvas(s.sprite, { bare: true }) : artCanvas(s.art || s.id, s.recolor);
  const k = s.sprite ? 2 : 5;
  const v = { c, k };
  symCache.set(key, v);
  return v;
}
const CELL = 64;

function drawSymbol(r, machine, id, x, y, dim = false) {
  const { c, k } = symbolCanvas(machine, id);
  const ox = x + Math.floor((CELL - c.w * k) / 2), oy = y + Math.floor((CELL - c.h * k) / 2);
  for (let j = 0; j < c.h; j++) for (let i = 0; i < c.w; i++) {
    const col = c.get(i, j);
    if (!col) continue;
    r.rect(ox + i * k, oy + j * k, k, k, dim ? shade(col) : col);
  }
}
const shadeCache = new Map();
function shade(hex) {
  if (shadeCache.has(hex)) return shadeCache.get(hex);
  const v = '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.45).toString(16).padStart(2, '0')).join('');
  shadeCache.set(hex, v);
  return v;
}

export function resultBanner(r, y, { win, bet, label }) {
  const net = win - bet;
  const penalty = win < 0;
  r.rect(10, y, r.w - 20, 46, net > 0 ? '#1d3b2a' : net === 0 ? '#3a3128' : penalty ? '#5a0f14' : '#3b1d1d');
  r.frame(10, y, r.w - 20, 46, 3, net > 0 ? WIN : net === 0 ? MUTED : penalty ? '#ff2a3a' : LOSE);
  r.text(label, r.w / 2, y + 6, { k: 2, color: TEXT, align: 'center' });
  r.text(net > 0 ? `+${net}` : net === 0 ? '0' : `${net}`, r.w / 2, y + 22, { k: 3, color: net > 0 ? WIN : net === 0 ? MUTED : LOSE, align: 'center' });
}

/**
 * GIF прокрутки трёх барабанов, останавливается на final (три id).
 * Барабаны останавливаются по очереди; на последнем кадре — выигрыш/проигрыш.
 */
export function renderSlotGif(machine, final, { bet, win, label, jackpotValue }, opts = {}) {
  const m = MACHINES[machine];
  const ids = m.symbols.map((s) => s.id);
  const W = 3 * (CELL + 8) + 36, H = 40 + 3 * CELL + 16 + 60;
  const base = new Raster(W, H, BG);
  base.rect(6, 6, W - 12, H - 12, PANEL);
  base.frame(6, 6, W - 12, H - 12, 4, m.color);
  base.text(m.name.replace(/^\S+\s/, ''), W / 2, 14, { k: 2, color: GOLD, align: 'center' });
  if (jackpotValue) base.text(`JP ${jackpotValue}`, W - 16, 14, { k: 1, color: MUTED, align: 'right' });
  const top = 36, left = 18;
  const reelX = (i) => left + i * (CELL + 8);
  // ленты: случайные символы, в конце — [сверху, ИТОГ, снизу]
  const strips = [0, 1, 2].map((i) => {
    const len = 7 + i * 4;
    const s = Array.from({ length: len }, () => ids[rnd(ids.length)]);
    return [...s, ids[rnd(ids.length)], final[i], ids[rnd(ids.length)]];
  });
  const stopAt = strips.map((s) => s.length - 3);
  const frames = [], delays = [];
  const total = Math.max(...stopAt) + 1;
  for (let f = 0; f <= total; f++) {
    const r = cloneRaster(base);
    for (let i = 0; i < 3; i++) {
      const pos = Math.min(f, stopAt[i]);
      const x = reelX(i);
      r.rect(x - 2, top - 2, CELL + 4, 3 * CELL + 4, DARK);
      for (let row = 0; row < 3; row++) {
        const spinning = pos < stopAt[i];
        drawSymbol(r, machine, strips[i][pos + row], x, top + row * CELL, row !== 1 || spinning);
      }
    }
    // линия выплаты
    r.frame(left - 6, top + CELL - 2, 3 * (CELL + 8) + 4, CELL + 4, 2, f === total ? (win > 0 ? WIN : LOSE) : GOLD);
    if (f === total) resultBanner(r, top + 3 * CELL + 10, { win, bet, label });
    frames.push(r);
    delays.push(f === total ? 65000 : f < 3 ? 6 : 8);
  }
  return opts.png ? frames[frames.length - 1].png() : rastersToGif(frames, delays);
}

/** GIF колеса: огонёк бежит по 12 секторам вокруг и замедляется на результате */
export function renderWheelGif(target, { bet, win }, opts = {}) {
  const C = 58, N = 4, pad = 14, W = N * C + pad * 2, H = N * C + pad * 2 + 60;
  // порядок секторов по кругу на сетке 4×4 (по краю)
  const ring = [];
  for (let x = 0; x < N; x++) ring.push([x, 0]);
  for (let y = 1; y < N; y++) ring.push([N - 1, y]);
  for (let x = N - 2; x >= 0; x--) ring.push([x, N - 1]);
  for (let y = N - 2; y >= 1; y--) ring.push([0, y]);
  const colorOf = (mult) => (mult < 0 ? '#5a0f14' : mult === 0 ? '#3b1d1d' : mult < 1 ? '#3a3128' : mult === 1 ? '#2f2820' : mult < 3 ? '#1d3b2a' : mult < 10 ? '#1d2f4a' : '#4a3a10');
  const base = new Raster(W, H, BG);
  ring.forEach(([gx, gy], i) => {
    const x = pad + gx * C, y = pad + gy * C;
    base.rect(x + 2, y + 2, C - 4, C - 4, colorOf(WHEEL[i].m));
    base.frame(x + 2, y + 2, C - 4, C - 4, 2, LINE);
    base.text(`X${WHEEL[i].m}`.replace('.', ','), x + C / 2, y + C / 2 - 7, { k: 2, color: WHEEL[i].m >= 3 ? GOLD : WHEEL[i].m > 1 ? WIN : WHEEL[i].m <= 0 ? LOSE : TEXT, align: 'center' });
  });
  base.sprite(spriteCanvas('excited', { bare: true }), pad + C + Math.floor((2 * C - 26 * 4) / 2), pad + C + 10, 4);
  const start = rnd(12);
  const steps = 24 + ((target - start + 12) % 12);
  const frames = [], delays = [];
  for (let s = 0; s <= steps; s++) {
    const r = cloneRaster(base);
    const idx = (start + s) % 12;
    const [gx, gy] = ring[idx];
    r.frame(pad + gx * C, pad + gy * C, C, C, 4, s === steps ? (win > bet ? WIN : win === bet ? GOLD : LOSE) : GOLD);
    if (s === steps) resultBanner(r, N * C + pad * 2 + 6, { win, bet, label: `КОЛЕСО: X${WHEEL[target].m}`.replace('.', ',') });
    frames.push(r);
    const left = steps - s;
    delays.push(s === steps ? 65000 : left > 12 ? 4 : left > 6 ? 7 : left > 2 ? 12 : 20);
  }
  return opts.png ? frames[frames.length - 1].png() : rastersToGif(frames, delays);
}

/** GIF монетки: крутится и падает на сторону */
export function renderCoinGif(side, { bet, win, choice }, opts = {}) {
  const W = 200, H = 230;
  const frames = [], delays = [];
  const face = (r, cx, cy, rx, which) => {
    const ry = 60;
    for (let y = -ry; y <= ry; y++) {
      const half = Math.round(rx * Math.sqrt(1 - (y * y) / (ry * ry)));
      r.rect(cx - half, cy + y, half * 2 + 1, 1, '#9a7110');
      const inner = Math.max(0, half - 5);
      if (Math.abs(y) <= ry - 5 && inner > 0) r.rect(cx - inner, cy + y, inner * 2 + 1, 1, GOLD);
    }
    if (rx < 30) return;
    if (which === 'heads') {
      const c = artCanvas('claude');
      r.sprite(c, cx - 24, cy - 22, 4);
    } else {
      r.text('1', cx, cy - 24, { k: 7, color: '#9a7110', align: 'center' });
    }
  };
  const seq = [];
  for (let i = 0; i < 14; i++) seq.push(i % 2 ? 'tails' : 'heads');
  seq.push(side === 'edge' ? 'heads' : side);
  seq.forEach((which, i) => {
    const r = new Raster(W, H, BG);
    const last = i === seq.length - 1;
    const lift = last ? 0 : Math.round(30 * Math.sin((i / (seq.length - 1)) * Math.PI));
    const rx = last ? (side === 'edge' ? 6 : 60) : [60, 40, 12, 40][i % 4];
    r.rect(60, 175, 80, 6, '#0f0c0a');
    face(r, W / 2, 100 - lift, rx, rx < 20 ? which : which);
    if (last) resultBanner(r, 178, { win, bet, label: side === 'edge' ? 'НА РЕБРО! ШТРАФ' : `${side === 'heads' ? 'ОРЁЛ' : 'РЕШКА'}${side === choice ? ' - УГАДАЛ!' : ''}` });
    frames.push(r);
    delays.push(last ? 65000 : 5);
  });
  return opts.png ? frames[frames.length - 1].png() : rastersToGif(frames, delays);
}
