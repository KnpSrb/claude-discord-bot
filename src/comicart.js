/**
 * 🎨 Рисунок комикса: пиксельный холст, чиби-персонажи, места действия, вёрстка страницы.
 *  • Всё рисуется на общей пиксельной сетке (1 пиксель = 4 px экрана), текст облачков — поверх, чётким шрифтом.
 *  • Персонаж: голова с причёской и лицом по эмоции (глаза, брови, рот, румянец, слёзы), одежда, руки по позе.
 *    Внешность постоянна для человека (по id): причёска, кожа, глаза, одежда; цвет одежды — в тон аватарке.
 *  • Аватарка — значок на табличке с именем.
 */
import { Raster, rastersToGif, cloneRaster } from './pixel.js';
import { spriteCanvas } from './sprites.js';
import { hash } from './time.js';

/* ============================ пиксельный холст ============================ */
const BAYER = [0.125, 0.625, 0.875, 0.375]; // 2×2: пороги дизеринга
export class Pix {
  constructor(w, h) { this.w = w; this.h = h; this.px = new Array(w * h).fill(null); }
  set(x, y, c) { x = Math.round(x); y = Math.round(y); if (c && x >= 0 && y >= 0 && x < this.w && y < this.h) this.px[y * this.w + x] = c; }
  get(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.px[y * this.w + x] : null; }
  rect(x, y, w, h, c) {
    const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y)), x1 = Math.min(this.w, Math.round(x + w)), y1 = Math.min(this.h, Math.round(y + h));
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) this.px[j * this.w + i] = c;
  }
  ellipse(cx, cy, rx, ry, c) {
    for (let j = Math.floor(cy - ry); j <= Math.ceil(cy + ry); j++) for (let i = Math.floor(cx - rx); i <= Math.ceil(cx + rx); i++) {
      if (((i - cx) / rx) ** 2 + ((j - cy) / ry) ** 2 <= 1) this.set(i, j, c);
    }
  }
  /** Вертикальный градиент с дизерингом: cols — цвета сверху вниз */
  vgrad(x, y, w, h, cols) {
    x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
    const n = cols.length - 1;
    for (let j = 0; j < h; j++) {
      const f = n ? n * j / Math.max(1, h - 1) : 0, i = Math.min(Math.max(0, n - 1), Math.floor(f)), t = f - i;
      for (let k = 0; k < w; k++) this.set(x + k, y + j, n && t > BAYER[((y + j) & 1) * 2 + ((x + k) & 1)] ? cols[i + 1] : cols[i]);
    }
  }
  /** Шахматная заливка с плотностью density (0…1) */
  dith(x, y, w, h, c, density = 0.5) {
    x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
    for (let j = 0; j < h; j++) for (let k = 0; k < w; k++) if (BAYER[((y + j) & 1) * 2 + ((x + k) & 1)] < density) this.set(x + k, y + j, c);
  }
  line(x0, y0, x1, y1, c) { const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)))); for (let i = 0; i <= n; i++) this.set(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, c); }
  blit(src, x, y, k = 1) { x = Math.round(x); y = Math.round(y); for (let j = 0; j < src.h; j++) for (let i = 0; i < src.w; i++) { const c = src.get(i, j); if (c) this.rect(x + i * k, y + j * k, k, k, c); } }
  pattern(x, y, rows, map) { x = Math.round(x); y = Math.round(y); rows.forEach((row, j) => [...row].forEach((ch, i) => { if (map[ch]) this.set(x + i, y + j, map[ch]); })); }
  /** Контур: пустые клетки рядом с закрашенными → цвет c (заодно закрашивает щели между частями тела) */
  outline(c) {
    const add = [];
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) if (!this.get(x, y) && (this.get(x - 1, y) || this.get(x + 1, y) || this.get(x, y - 1) || this.get(x, y + 1))) add.push(y * this.w + x);
    for (const i of add) this.px[i] = c;
    return this;
  }
}
/** Перемешать биты хеша (финализатор murmur3): иначе черты внешности у похожих id совпадают */
const mix = (h) => { h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return h >>> 0; };
const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/* ============================ внешность ============================ */
export const INK = '#16141c';
const SKINS = [['#f8d6b4', '#e3ae8c'], ['#f1c08f', '#d69a6a'], ['#e3ab78', '#c08657'], ['#c8905e', '#a26d43']];
const HAIRS = [['#2b2b38', '#4d4d68'], ['#5a3a24', '#86603e'], ['#e3b94e', '#f6dc8e'], ['#b8452f', '#e0705a'], ['#2f3f78', '#5470b8'], ['#e58fb5', '#f8bfd8'],
  ['#d8d8e4', '#f6f6fb'], ['#3d8f5f', '#65b886'], ['#6c4fa3', '#9a80cf'], ['#1e1e26', '#3c3c4c']];
const SHIRTS = [['#e0524d', '#b33b3f'], ['#f08a3c', '#c76a2a'], ['#f2c94c', '#c9a033'], ['#4fb36b', '#3a8a52'], ['#3bb3b0', '#2a8784'], ['#4a7fd9', '#3561ad'], ['#8a63d2', '#6a48a8'], ['#e86aa6', '#bd4f85']];
const PANTS = [['#34405e', '#273049'], ['#3b3b46', '#2b2b33'], ['#5a4a3a', '#46392c'], ['#2f5f8a', '#244a6b']];
const SHOES = [['#3a3a3a', '#626262'], ['#ececec', '#ffffff'], ['#b8452f', '#e0705a'], ['#2f3f78', '#5470b8']];
const IRIS = ['#3a6fd8', '#8a5a2c', '#3f9a5a', '#8a4fd0', '#c23b3b', '#2a8784'];
export const STYLES = ['short', 'long', 'spiky', 'twintails', 'cap', 'bun', 'catears', 'bob'];
const OUTFITS = ['tee', 'hoodie', 'sailor', 'jacket'];
const EYE = '#2a2433', MOUTH = '#6b2a2a', TONGUE = '#e86a6a', BLUSH = '#f4a0b5', WHITE = '#ffffff', TEAR = '#8fd3ff';

function hsv(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: mx ? d / mx : 0, v: mx };
}
/** Внешность персонажа: постоянна для id; цвет одежды — ближайший по оттенку к аватарке */
export function lookOf(uid, av = null, overrides = {}) {
  const h = mix(hash(String(uid))), pick = (arr, s) => arr[(h >>> s) % arr.length];
  let shirt = pick(SHIRTS, 3);
  if (av) {
    let sx = 0, sy = 0, n = 0;
    for (let y = 0; y < av.h; y++) for (let x = 0; x < av.w; x++) {
      const c = av.get(x, y); if (!c) continue;
      const v = hsv(c); if (v.s < 0.35 || v.v < 0.35) continue;
      sx += Math.cos(v.h * Math.PI / 180); sy += Math.sin(v.h * Math.PI / 180); n++;
    }
    if (n >= 8) {
      const hue = (Math.atan2(sy, sx) * 180 / Math.PI + 360) % 360, dist = (s) => { const d = Math.abs(hsv(s[0]).h - hue); return Math.min(d, 360 - d); };
      shirt = SHIRTS.reduce((a, s) => (dist(s) < dist(a) ? s : a), SHIRTS[0]);
    }
  }
  return { skin: pick(SKINS, 0), hair: pick(HAIRS, 5), style: pick(STYLES, 9), outfit: pick(OUTFITS, 13), shirt, pants: pick(PANTS, 17), shoes: pick(SHOES, 20), iris: pick(IRIS, 23), accent: SHIRTS[((h >>> 26) + 4) % SHIRTS.length][0], ...overrides };
}

/* ============================ персонаж ============================ */
// Холст 30×38, центр по x — 13.5, ноги на строке 36. Зеркало по x: 27 - x.
const CW = 30, CHH = 38;
const MOUTHS = {
  closed: [[13, 15, MOUTH], [14, 15, MOUTH]],
  smile: [[12, 14, MOUTH], [13, 15, MOUTH], [14, 15, MOUTH], [15, 14, MOUTH]],
  open: [[12, 14, MOUTH], [13, 14, MOUTH], [14, 14, MOUTH], [15, 14, MOUTH], [13, 15, TONGUE], [14, 15, TONGUE]],
  talk: [[13, 14, MOUTH], [14, 14, MOUTH], [13, 15, TONGUE], [14, 15, TONGUE]],
  o: [[13, 14, MOUTH], [14, 14, MOUTH], [13, 15, MOUTH], [14, 15, MOUTH], [13, 16, MOUTH], [14, 16, MOUTH]],
  frown: [[12, 15, MOUTH], [13, 14, MOUTH], [14, 14, MOUTH], [15, 15, MOUTH]],
  wavy: [[12, 15, MOUTH], [13, 14, MOUTH], [14, 15, MOUTH], [15, 14, MOUTH]],
};
export function buildChar(L, { pose = 'idle', emotion = 'neutral', talking = false } = {}) {
  const P = new Pix(CW, CHH);
  const [skin, skinS] = L.skin, [hair, hairL] = L.hair, [sh, shS] = L.shirt, [pa, paS] = L.pants, [so, soL] = L.shoes;
  const st = L.style;
  // за спиной: хвостики и длинные волосы
  if (st === 'twintails') { P.ellipse(3, 16, 2.4, 5.6, hair); P.ellipse(24, 16, 2.4, 5.6, hair); P.rect(2, 13, 1, 5, hairL); P.rect(23, 13, 1, 5, hairL); }
  if (st === 'long') { P.rect(4, 9, 4, 15, hair); P.rect(20, 9, 4, 15, hair); }
  // ноги
  P.rect(9, 29, 4, 5, pa); P.rect(15, 29, 4, 5, paS);
  P.rect(8, 34, 5, 2, so); P.rect(15, 34, 5, 2, so); P.rect(9, 34, 2, 1, soL); P.rect(16, 34, 2, 1, soL);
  // туловище и одежда
  P.rect(8, 19, 12, 9, sh); P.rect(18, 19, 2, 9, shS); P.rect(8, 27, 12, 1, shS);
  if (L.outfit === 'tee') { P.rect(12, 19, 4, 1, skin); P.rect(13, 20, 2, 1, skin); }
  else if (L.outfit === 'hoodie') { P.rect(9, 19, 3, 1, shS); P.rect(16, 19, 3, 1, shS); P.rect(12, 19, 4, 1, skin); P.rect(12, 20, 1, 3, WHITE); P.rect(15, 20, 1, 3, WHITE); P.rect(10, 24, 8, 3, shS); P.rect(10, 24, 8, 1, sh); }
  else if (L.outfit === 'sailor') { P.rect(8, 19, 12, 1, WHITE); P.rect(8, 20, 4, 1, WHITE); P.rect(16, 20, 4, 1, WHITE); P.rect(12, 19, 4, 1, skin); P.rect(13, 20, 2, 1, skin); P.rect(13, 21, 2, 2, '#e84a5f'); P.set(12, 22, '#e84a5f'); P.set(15, 22, '#e84a5f'); }
  else { P.rect(12, 19, 4, 9, '#f2f2f2'); P.rect(13, 19, 2, 1, skin); P.rect(11, 19, 1, 9, shS); P.rect(16, 19, 1, 9, shS); }
  // руки (между рукой и телом — щель, контур превратит её в линию)
  const armL = () => { P.rect(5, 19, 2, 8, sh); P.rect(5, 27, 2, 2, skin); };
  const armR = () => { P.rect(21, 19, 2, 8, shS); P.rect(21, 27, 2, 2, skinS); };
  const upR = () => { P.rect(21, 19, 2, 2, shS); P.rect(22, 17, 2, 2, shS); P.rect(23, 11, 2, 6, shS); P.rect(23, 9, 2, 2, skin); };
  const upL = () => { P.rect(5, 19, 2, 2, sh); P.rect(4, 17, 2, 2, sh); P.rect(3, 11, 2, 6, sh); P.rect(3, 9, 2, 2, skin); };
  const pointR = () => { P.rect(21, 20, 5, 2, shS); P.rect(26, 20, 2, 2, skin); P.set(28, 20, skin); };
  if (pose === 'cheer') { upL(); upR(); } else { armL(); if (pose === 'wave') upR(); else if (pose === 'point') pointR(); else armR(); }
  // шея и голова (тень по правому и нижнему краю)
  P.rect(12, 18, 4, 1, skinS);
  const inHead = (x, y) => ((x - 13.5) / 7.6) ** 2 + ((y - 10.5) / 7.1) ** 2 <= 1;
  for (let y = 3; y <= 18; y++) for (let x = 5; x <= 22; x++) if (inHead(x, y)) P.set(x, y, !inHead(x + 1, y + 1) || !inHead(x + 2, y) ? skinS : skin);
  // волосы
  const inCap = (x, y) => ((x - 13.5) / 8.2) ** 2 + ((y - 9.8) / 7.7) ** 2 <= 1;
  if (st === 'cap') {
    const cap = L.accent, capS = SHIRTS.find((s) => s[0] === cap)?.[1] || INK;
    P.rect(5, 9, 2, 3, hair); P.rect(21, 9, 2, 3, hair);
    for (let y = 1; y <= 8; y++) for (let x = 4; x <= 23; x++) if (inCap(x, y)) P.set(x, y, y === 8 ? capS : cap);
    P.rect(13, 8, 12, 1, capS); P.rect(14, 7, 10, 1, cap); P.rect(10, 4, 2, 2, WHITE);
  } else {
    for (let y = 1; y <= 8; y++) for (let x = 4; x <= 23; x++) if (inCap(x, y)) P.set(x, y, hair);
    const bang = st === 'bob' ? [1] : [1, 0, 1, 1, 0, 1, 1, 0];
    for (let x = 7; x <= 20; x++) if (bang[(x + st.length) % bang.length]) P.set(x, 9, hair);
    P.rect(6, 9, 1, 2, hair); P.rect(21, 9, 1, 2, hair);
    const side = { short: 3, spiky: 2, twintails: 4, bun: 4, catears: 3, bob: 8, long: 6 }[st] ?? 3;
    P.rect(5, 8, 2, side, hair); P.rect(21, 8, 2, side, hair);
    if (st === 'bob') { P.rect(4, 9, 1, 7, hair); P.rect(23, 9, 1, 7, hair); }
    if (st === 'spiky') for (const [sx, tall] of [[7, 0], [10, 1], [13, 1], [16, 1], [19, 0]]) { P.rect(sx - 1, 2, 3, 1, hair); if (tall) P.set(sx, 1, hair); }
    if (st === 'bun') { P.ellipse(13.5, 2.6, 3, 2.2, hair); P.set(12, 1, hairL); }
    if (st === 'catears') {
      for (const [x, y] of [[7, 1], [7, 2], [8, 2], [7, 3], [8, 3], [9, 3], [7, 4], [8, 4], [9, 4], [10, 4]]) { P.set(x, y, hair); P.set(27 - x, y, hair); }
      for (const [x, y] of [[8, 3], [8, 4], [9, 4]]) { P.set(x, y, '#f5a5c0'); P.set(27 - x, y, '#f5a5c0'); }
    }
    if (st === 'twintails') { P.rect(4, 9, 2, 3, hair); P.rect(22, 9, 2, 3, hair); P.rect(3, 9, 2, 1, L.accent); P.rect(23, 9, 2, 1, L.accent); }
    P.rect(9, 4, 3, 1, hairL); P.rect(8, 5, 2, 1, hairL); P.set(17, 4, hairL); P.set(18, 5, hairL);
  }
  // лицо
  const eyeN = (x) => { P.rect(x, 10, 2, 3, EYE); P.set(x, 10, WHITE); P.set(x + 1, 12, L.iris); };
  const mirror = (pts, c) => { for (const [x, y] of pts) { P.set(x, y, c); P.set(27 - x, y, c); } };
  const eyes = {
    neutral: () => { eyeN(9); eyeN(17); },
    happy: () => mirror([[8, 12], [9, 11], [10, 12]], EYE),
    surprised: () => { for (const x of [9, 17]) { P.rect(x, 9, 2, 4, EYE); P.set(x, 9, WHITE); P.set(x, 10, WHITE); P.set(x + 1, 12, L.iris); } },
    angry: () => { P.rect(9, 11, 2, 2, EYE); P.rect(17, 11, 2, 2, EYE); P.set(10, 12, L.iris); P.set(18, 12, L.iris); mirror([[8, 9], [9, 9], [10, 10]], EYE); },
    sad: () => { P.rect(9, 11, 2, 2, EYE); P.rect(17, 11, 2, 2, EYE); P.set(9, 11, WHITE); P.set(17, 11, WHITE); mirror([[8, 10], [9, 9], [10, 9]], EYE); P.rect(9, 13, 1, 3, TEAR); },
    love: () => mirror([[8, 10], [10, 10], [8, 11], [9, 11], [10, 11], [9, 12]], '#e8456b'),
    sweat: () => { P.rect(9, 11, 2, 2, EYE); P.rect(17, 11, 2, 2, EYE); P.set(9, 11, WHITE); P.set(17, 11, WHITE); },
    question: () => { eyeN(9); eyeN(17); for (const [x, y] of [[16, 8], [17, 7], [18, 7], [19, 8]]) P.set(x, y, EYE); },
  };
  (eyes[emotion] || eyes.neutral)();
  const mouth = { happy: 'open', love: 'smile', surprised: 'o', angry: 'frown', sad: 'frown', sweat: 'wavy' }[emotion] || (talking ? 'talk' : 'closed');
  for (const [x, y, c] of MOUTHS[mouth]) P.set(x, y, c);
  if (emotion === 'happy' || emotion === 'love' || emotion === 'surprised') { P.rect(7, 13, 2, 1, BLUSH); P.rect(19, 13, 2, 1, BLUSH); }
  return P.outline(INK);
}

/* ---------- значки эмоций над головой ---------- */
const MARKS = {
  surprised: { rows: ['##', '##', '##', '##', '..', '##'], c: '#ff5a4a' },
  question: { rows: ['.###.', '##.##', '...##', '..##.', '.....', '..##.'], c: '#5a9bff' },
  angry: { rows: ['##.##', '#...#', '.....', '#...#', '##.##'], c: '#ff4a4a' },
  sweat: { rows: ['..#..', '.###.', '#####', '#####', '.###.'], c: TEAR },
  love: { rows: ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'], c: '#ff5a86' },
  happy: { rows: ['..#..', '..#..', '#####', '..#..', '..#..'], c: '#ffd23f' },
  sad: { rows: ['#.#.#', '#.#.#', '#.#.#', '..#..'], c: '#7a86c8' },
};
function markPix(e) {
  const m = MARKS[e]; if (!m) return null;
  const P = new Pix(m.rows[0].length + 2, m.rows.length + 2);
  P.pattern(1, 1, m.rows, { '#': m.c });
  return P.outline(INK);
}

/** Поставить персонажа на холст кадра: cx — центр, foot — линия ног, k — масштаб. Возвращает опорные точки */
function placeChar(S, L, cx, foot, k, opts = {}) {
  const P = buildChar(L, opts), x0 = Math.round(cx - 14 * k), y0 = Math.round(foot - 37 * k);
  S.blit(P, x0, y0, k);
  const m = markPix(opts.emotion);
  if (m) {
    if (opts.emotion === 'sweat') S.blit(m, x0 + 21 * k, y0 + 5 * k, k);
    else S.blit(m, x0 + 22 * k, y0, k);
  }
  return { headX: x0 + 13.5 * k, headTop: y0 + 2 * k, mouthX: x0 + 14 * k, mouthY: y0 + 15 * k, x0, y0 };
}
/** Голова для шапки: верх персонажа без туловища */
export function headPix(L, emotion = 'happy') {
  const P = buildChar(L, { emotion }), H = new Pix(CW, 20);
  for (let y = 0; y < 20; y++) for (let x = 0; x < CW; x++) H.set(x, y, P.get(x, y));
  for (let x = 0; x < CW; x++) if (H.get(x, 19) && H.get(x, 19) !== INK) H.set(x, 19, INK);
  return H;
}

/* ============================ места действия ============================ */
function cloud(S, x, y) { x = Math.round(x); y = Math.round(y); S.rect(x, y + 2, 14, 3, WHITE); S.rect(x + 2, y, 6, 2, WHITE); S.rect(x + 7, y + 1, 5, 1, WHITE); S.rect(x + 1, y + 5, 12, 1, '#dcedf8'); }
const SCENE_DRAW = {
  room(S, R) {
    const { w, h } = S, fy = Math.round(h * 0.72);
    S.vgrad(0, 0, w, fy, ['#f6e7c8', '#efdcb6']);
    for (let x = 1; x < w; x += 5) S.rect(x, 0, 1, fy - 11, '#ead4a9');
    S.rect(0, fy - 11, w, 11, '#c49c6c'); S.rect(0, fy - 11, w, 1, '#e3c79c'); S.rect(0, fy - 1, w, 1, '#8a6440');
    for (let x = 2; x < w; x += 7) S.rect(x, fy - 9, 1, 7, '#b08a5c');
    const left = R() < 0.5, wx = left ? 6 : w - 28, wy = 6;
    S.rect(wx - 1, wy - 1, 24, 20, WHITE); S.vgrad(wx, wy, 22, 18, ['#6fbcef', '#b3e0f7', '#e8f6fd']);
    S.rect(wx + 3, wy + 5, 6, 2, WHITE); S.rect(wx + 4, wy + 4, 3, 1, WHITE); S.rect(wx + 13, wy + 11, 5, 1, WHITE);
    S.rect(wx + 10, wy, 2, 18, WHITE); S.rect(wx, wy + 8, 22, 2, WHITE); S.rect(wx - 1, wy + 19, 24, 2, '#e3d1b0');
    S.rect(wx - 5, wy - 3, 32, 2, '#7a5636');
    for (const cx of [wx - 5, wx + 23]) { S.rect(cx, wy - 1, 4, 24, '#d9605a'); S.rect(cx + 1, wy, 1, 22, '#b9473f'); S.rect(cx + 3, wy, 1, 22, '#ee8f86'); }
    // полка, книги, цветок и стол с монитором — с другой стороны
    const sx = left ? w - 25 : 3, sy = 15;
    let bx = sx + 1;
    for (const c of ['#e0524d', '#4a7fd9', '#f2c94c', '#4fb36b', '#8a63d2']) { const bh = 5 + Math.floor(R() * 3); S.rect(bx, sy - bh, 3, bh, c); S.rect(bx, sy - bh + 1, 3, 1, WHITE); bx += 3; }
    S.rect(bx + 1, sy - 4, 4, 4, '#c96f3c'); S.rect(bx + 2, sy - 8, 2, 4, '#4fa23a'); S.rect(bx + 1, sy - 10, 4, 2, '#5cb84a');
    S.rect(sx - 1, sy, 24, 2, '#7a5636');
    const dy = fy - 3;
    S.rect(sx - 1, dy - 12, 14, 10, '#2a2f3a'); S.rect(sx, dy - 11, 12, 7, '#5fb6ff'); S.rect(sx + 1, dy - 10, 5, 1, '#c8e8ff'); S.rect(sx + 1, dy - 8, 8, 1, '#8fd0ff'); S.rect(sx + 5, dy - 2, 3, 1, '#2a2f3a');
    S.rect(sx - 3, dy - 1, 26, 2, '#7a5636'); S.rect(sx - 2, dy + 1, 2, h - dy, '#5e412a'); S.rect(sx + 20, dy + 1, 2, h - dy, '#5e412a');
    S.vgrad(0, fy, w, h - fy, ['#c08a55', '#a06d3e', '#8c5d33']);
    for (let y = fy + 3, k = 0; y < h; y += 4, k++) { S.rect(0, y, w, 1, '#87582f'); for (let x = (k * 5) % 11; x < w; x += 11) S.rect(x, y - 3, 1, 3, '#87582f'); }
    S.dith(wx, fy + 1, 22, 6, '#e8b97f', 0.5);
  },
  street(S, R) {
    const { w, h } = S, gy = Math.round(h * 0.7);
    S.vgrad(0, 0, w, gy, ['#62b2ea', '#9fd6f5', '#d8f0fb']);
    cloud(S, R() * w, 4 + R() * 5); cloud(S, R() * w, 12 + R() * 6);
    for (let x = -3; x < w;) { const bw = 8 + Math.floor(R() * 8), bh = 16 + Math.floor(R() * 16); S.rect(x, gy - bh - 8, bw, bh + 8, '#a9c1db'); for (let yy = gy - bh - 5; yy < gy - 10; yy += 4) for (let xx = x + 2; xx < x + bw - 2; xx += 3) S.set(xx, yy, '#cad9ea'); x += bw + 1; }
    const cols = [['#e8a46c', '#c98450'], ['#df8c8c', '#bf6c6c'], ['#9db9dc', '#7d99bc'], ['#ecc87e', '#cca85e'], ['#a9d18e', '#89b16e']];
    for (let x = -4; x < w;) {
      const bw = 15 + Math.floor(R() * 9), bh = 22 + Math.floor(R() * 13), [c1, c2] = cols[Math.floor(R() * cols.length)], top = gy - bh;
      S.rect(x, top, bw, bh, c1); S.rect(x + bw - 2, top, 2, bh, c2); S.rect(x - 1, top - 2, bw + 2, 2, '#6b4a3a');
      for (let yy = top + 3; yy < gy - 7; yy += 6) for (let xx = x + 2; xx < x + bw - 4; xx += 5) { S.rect(xx, yy, 3, 4, '#4f6f99'); S.set(xx, yy, '#cfe6f7'); S.rect(xx - 1, yy + 4, 5, 1, WHITE); }
      S.rect(x + Math.floor(bw / 2) - 2, gy - 6, 4, 6, '#6b4a3a'); S.set(x + Math.floor(bw / 2) + 1, gy - 3, '#f2c94c');
      x += bw;
    }
    S.rect(0, gy, w, h - gy, '#cfc8ba'); S.rect(0, gy, w, 1, '#9a9385');
    for (let x = 3; x < w; x += 9) S.rect(x, gy + 1, 1, h - gy - 7, '#bcb5a6');
    for (let y = gy + 5; y < h - 6; y += 5) S.rect(0, y, w, 1, '#bcb5a6');
    S.rect(0, h - 6, w, 2, '#ebe5d9'); S.rect(0, h - 4, w, 4, '#56565f'); for (let x = 2; x < w; x += 10) S.rect(x, h - 2, 5, 1, '#f2f2f2');
    const lx = 6 + Math.floor(R() * (w - 12));
    S.rect(lx, gy - 30, 2, 30, '#3b3f46'); S.rect(lx - 3, gy - 32, 8, 2, '#3b3f46'); S.rect(lx - 2, gy - 30, 6, 2, '#ffe28a');
  },
  nature(S, R) {
    const { w, h } = S, gy = Math.round(h * 0.68);
    S.vgrad(0, 0, w, gy, ['#58aaea', '#96d2f4', '#d6f0fb']);
    const sx = Math.round(w * (0.15 + R() * 0.7)); S.ellipse(sx, 9, 7, 7, '#fff4c2'); S.ellipse(sx, 9, 5, 5, '#ffe066');
    cloud(S, R() * w, 6 + R() * 8);
    for (let i = 0; i < 3; i++) { const mx = Math.round(R() * w), mh = Math.round(14 + R() * 10); for (let y = 0; y < mh; y++) { const half = Math.round(y * 1.3); S.rect(mx - half, gy - 8 - mh + y, half + 1, 1, y < 3 ? WHITE : '#9dbfd9'); S.rect(mx + 1, gy - 8 - mh + y, half, 1, y < 3 ? '#e3eef6' : '#87a9c4'); } }
    S.ellipse(w * 0.2, gy + 6, w * 0.45, 14, '#86cc6e'); S.ellipse(w * 0.85, gy + 8, w * 0.5, 16, '#6fbe5a');
    for (let i = 0; i < 2; i++) { const tx = Math.round(6 + R() * (w - 12)), ty = gy - 3 + Math.round(R() * 3); S.rect(tx - 1, ty - 12, 3, 13, '#7a5230'); S.rect(tx + 1, ty - 12, 1, 13, '#5e3f24'); S.ellipse(tx, ty - 17, 8, 7, '#3f8f3a'); S.ellipse(tx - 2, ty - 19, 5, 4, '#57a84a'); S.dith(tx - 7, ty - 13, 15, 3, '#2f6f2c', 0.5); }
    S.vgrad(0, gy, w, h - gy, ['#7cc65e', '#68b44c', '#5aa443']);
    for (let y = gy + 2; y < h; y++) { const t = (y - gy) / (h - gy), half = 3 + t * 10; S.rect(w * 0.55 - half, y, half * 2, 1, '#e6d29e'); }
    for (let i = 0; i < w * 1.2; i++) S.rect(Math.round(R() * w), gy + 2 + Math.round(R() * (h - gy - 3)), 1, 2, '#4f9a3c');
    for (let i = 0; i < 12; i++) S.set(R() * w, gy + 3 + R() * (h - gy - 4), [WHITE, '#ffe066', '#ff8fb0', '#b48cff'][i % 4]);
  },
  night(S, R) {
    const { w, h } = S, gy = Math.round(h * 0.74);
    S.vgrad(0, 0, w, gy, ['#0d1230', '#1b2257', '#3b2d6b']);
    for (let i = 0; i < w * 0.7; i++) S.set(R() * w, R() * gy * 0.7, i % 7 ? '#c3cbff' : WHITE);
    for (let i = 0; i < 4; i++) S.pattern(R() * w - 1, R() * gy * 0.5 - 1, ['.#.', '###', '.#.'], { '#': WHITE });
    const mx = Math.round(w * (0.2 + R() * 0.6)), my = 12;
    S.ellipse(mx, my, 10, 10, '#262f68'); S.ellipse(mx, my, 7, 7, '#f7f2cf'); S.ellipse(mx + 2, my - 2, 2, 2, '#e3dca8'); S.set(mx - 3, my + 3, '#e3dca8'); S.set(mx - 2, my - 3, '#e3dca8');
    for (let x = -2; x < w;) { const bw = 6 + Math.floor(R() * 7), bh = 12 + Math.floor(R() * 14); S.rect(x, gy - bh - 6, bw, bh + 6, '#1a2050'); S.set(x + 1 + R() * (bw - 2), gy - bh - 3 + R() * bh, '#c9b35a'); x += bw + 1; }
    for (let x = -3; x < w;) {
      const bw = 14 + Math.floor(R() * 8), bh = 18 + Math.floor(R() * 10), top = gy - bh;
      S.rect(x, top, bw, bh, '#10142e'); S.rect(x - 1, top - 1, bw + 2, 1, '#1d2347');
      for (let yy = top + 3; yy < gy - 4; yy += 6) for (let xx = x + 2; xx < x + bw - 3; xx += 5) { const lit = R() < 0.5; S.rect(xx, yy, 3, 3, lit ? '#ffd76a' : '#1d2347'); if (lit) S.rect(xx, yy + 2, 3, 1, '#ffb84d'); }
      x += bw;
    }
    S.rect(0, gy, w, h - gy, '#0b0d1c'); S.rect(0, gy, w, 1, '#252a4a');
    const lx = Math.round(w * (0.15 + R() * 0.7));
    for (let y = gy - 24; y < h; y++) { const t = (y - (gy - 24)) / (h - gy + 24), half = 2 + t * 12; S.dith(lx + 1 - half, y, half * 2, 1, '#3f4672', 0.3); }
    S.rect(lx, gy - 26, 2, 26, '#2a2f45'); S.rect(lx - 3, gy - 28, 8, 2, '#2a2f45'); S.rect(lx - 2, gy - 26, 6, 2, '#fff0b0');
  },
  game(S, R) {
    const { w, h } = S, s = 6;
    S.vgrad(0, 0, w, h, ['#56abe8', '#8ccbf2', '#c6e9fa']);
    S.rect(w - 15, 4, 9, 9, '#fff2a8'); S.rect(w - 14, 5, 7, 7, '#ffe066');
    for (let i = 0; i < 2; i++) { const cx = Math.round(R() * w), cy = Math.round(4 + R() * 10); S.rect(cx, cy, 12, 3, WHITE); S.rect(cx + 3, cy - 2, 6, 2, WHITE); S.rect(cx, cy + 3, 12, 1, '#dcedf8'); }
    // блок с гранями: светлый верх, тёмный правый край, крапинки
    const block = (x, y, top, side, edgeL, edgeD, speck, grass) => {
      S.rect(x, y, s, s, top); S.rect(x, y, s, 1, edgeL); S.rect(x + s - 1, y, 1, s, edgeD);
      if (grass) { S.rect(x, y + 2, s, 1, side); S.set(x + 1, y + 3, side); S.set(x + 4, y + 3, side); }
      else S.set(x + 1 + ((x / s * 3 + y / s * 5) % 4), y + 2 + ((x / s + y / s) % 3), speck);
    };
    // дальние холмы — светлее (дымка), ступеньками
    const farBase = Math.round(h * 0.5), cols = Math.ceil(w / s), farTop = [];
    for (let i = 0; i < cols; i++) farTop.push(farBase - s * Math.max(0, Math.round(Math.sin(i * 0.8 + R() * 0.6) * 1.4 + 0.8)));
    farTop.forEach((top, i) => {
      for (let y = top, k = 0; y < h; y += s, k++) {
        if (k === 0) block(i * s, y, '#86c96a', '#74b75a', '#a5df8c', '#6aa954', null, true);
        else block(i * s, y, '#a98463', null, '#b8946f', '#8f6c4d', '#957252', false);
      }
    });
    // дерево из блоков на дальнем холме
    const ti = 1 + Math.floor(R() * Math.max(1, cols - 4)), ty = farTop[ti + 1] - s, tx = ti * s;
    for (let k = 0; k < 3; k++) { S.rect(tx + s, ty - k * s, s, s, '#6b4a2f'); S.rect(tx + s + 2, ty - k * s + 1, 1, 4, '#5a3d26'); S.rect(tx + 2 * s - 1, ty - k * s, 1, s, '#523621'); }
    for (let k = 0; k < 9; k++) { const bx = tx + (k % 3) * s, by = ty - 5 * s + Math.floor(k / 3) * s; S.rect(bx, by, s, s, k % 2 ? '#3e8e2e' : '#4fa23a'); S.set(bx + 2, by + 2, '#2f7022'); S.set(bx + 4, by + 4, '#62b84a'); S.rect(bx + s - 1, by, 1, s, '#337a26'); }
    // ближняя земля — ровная, на ней стоят герои
    const nearTop = Math.round(h * 0.7);
    for (let i = 0; i < cols; i++) for (let y = nearTop, k = 0; y < h; y += s, k++) {
      if (k === 0) block(i * s, y, '#5dbb3f', '#4a9a31', '#7ed957', '#3f8a2a', null, true);
      else if (k < 3) block(i * s, y, '#8b5a2b', null, '#a06a36', '#5e3b1c', '#6e4520', false);
      else block(i * s, y, '#8a8a8a', null, '#a3a3a3', '#5f5f5f', R() < 0.1 ? '#4fd1d9' : '#5f5f5f', false);
    }
  },
  space(S, R) {
    const { w, h } = S, gy = Math.round(h * 0.76);
    S.vgrad(0, 0, w, h, ['#05050f', '#120c2e', '#2a1446']);
    for (let i = 0; i < 5; i++) { const x = R() * w, y = R() * gy, rx = 8 + R() * 12; S.dith(x - rx, y - rx / 2, rx * 2, rx, i % 2 ? '#3b1f63' : '#1f2f63', 0.3); }
    for (let i = 0; i < w; i++) S.set(R() * w, R() * gy, i % 6 ? '#bfc6ff' : WHITE);
    for (let i = 0; i < 3; i++) S.pattern(R() * w - 1, R() * gy * 0.8 - 1, ['.#.', '###', '.#.'], { '#': '#fff6b0' });
    const px = Math.round(w * (0.3 + R() * 0.4)), py = Math.round(h * 0.3), pr = 11;
    const ring = (front) => { for (let y = py - 4; y <= py + 4; y++) for (let x = px - 19; x <= px + 19; x++) { const a = ((x - px) / 19) ** 2 + ((y - py) / 4) ** 2, b = ((x - px) / 14) ** 2 + ((y - py) / 2.4) ** 2; if (a <= 1 && b > 1 && (y >= py) === front) S.set(x, y, y === py + 3 || y === py - 4 ? '#c9a46a' : '#ecca8e'); } };
    ring(false);
    for (let y = py - pr; y <= py + pr; y++) for (let x = px - pr; x <= px + pr; x++) {
      if ((x - px) ** 2 + (y - py) ** 2 > pr * pr) continue;
      const d = (x - px) * 0.8 + (y - py) * 0.5, band = (y - py + 20) % 6 < 2;
      S.set(x, y, d > pr * 0.45 ? '#9a5528' : d > pr * 0.2 && ((x + y) & 1) ? '#9a5528' : band ? '#eaa76a' : '#d98b4a');
    }
    ring(true);
    S.ellipse(w - 9, 8, 4, 4, '#3f7fd9'); S.set(w - 10, 7, '#4fb36b'); S.rect(w - 8, 9, 2, 1, '#4fb36b'); S.set(w - 11, 6, '#9fc8ff');
    S.vgrad(0, gy, w, h - gy, ['#a3a3b5', '#86869a', '#6e6e82']);
    for (let i = 0; i < 5; i++) { const cx = R() * w, cy = gy + 3 + R() * (h - gy - 6), r = 2 + R() * 3; S.ellipse(cx, cy, r * 1.6, r * 0.7, '#6a6a7e'); S.rect(cx - r, cy - r * 0.7, r * 2, 1, '#bdbdcf'); }
  },
};
export const SCENE_NAMES = Object.keys(SCENE_DRAW);

/* ---------- фоны крупного плана по эмоции ---------- */
function focusLines(S, cx, cy, ink, bg, R) {
  S.rect(0, 0, S.w, S.h, bg);
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2 + R() * 0.05, r0 = 24 + R() * 16;
    S.line(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0, cx + Math.cos(a) * 200, cy + Math.sin(a) * 200, ink);
    if (i % 2) S.line(cx + Math.cos(a + 0.02) * (r0 + 10), cy + Math.sin(a + 0.02) * (r0 + 10), cx + Math.cos(a + 0.02) * 200, cy + Math.sin(a + 0.02) * 200, ink);
  }
}
function sparkleBg(S, love, R) {
  S.vgrad(0, 0, S.w, S.h, love ? ['#ffcfe4', '#ffe9f3', '#fff4e0'] : ['#fff0b8', '#fff8dc', '#e3f4ff']);
  for (let y = 1; y < S.h; y += 3) for (let x = (y % 2) * 2; x < S.w; x += 4) S.set(x, y, love ? '#fbbcd7' : '#f6e19c');
  for (let i = 0; i < 9; i++) S.pattern(R() * S.w - 2, R() * S.h - 2, love && i % 2 ? ['.#.#.', '#####', '.###.', '..#..'] : ['..#..', '..#..', '#####', '..#..', '..#..'], { '#': love && i % 2 ? '#ff7aa3' : WHITE });
}
function gloomBg(S, R) {
  S.vgrad(0, 0, S.w, S.h, ['#1c2342', '#363f6a', '#535d8a']);
  for (let i = 0; i < 46; i++) S.rect(Math.round(R() * S.w), Math.round(R() * S.h), 1, 3 + Math.round(R() * 8), '#7d89bb');
}

/* ============================ страница ============================ */
const G = 4;                                   // 1 пиксель рисунка = 4 px экрана
export const W = 720, M = 14, GAP = 10, HEAD = 104, RH = 330, H = HEAD + RH * 2 + GAP + 46;
const PAGE = '#fbf8f1', PAPER = WHITE, TEXT = '#141414', ORANGE = '#d97757';
const IW = W - 2 * M;
export const BOXES = [
  { x: M, y: HEAD, w: 290, h: RH },
  { x: M + 290 + GAP, y: HEAD, w: IW - 290 - GAP, h: RH },
  { x: M, y: HEAD + RH + GAP, w: IW - 290 - GAP, h: RH },
  { x: M + IW - 290, y: HEAD + RH + GAP, w: 290, h: RH },
];
const fx = (b, lx) => b.x + lx * G, fy = (b, ly) => b.y + ly * G;
function sceneCanvas(b) { return new Pix(Math.ceil(b.w / G), Math.ceil(b.h / G)); }
function blitScene(r, b, S) {
  for (let j = 0; j < S.h; j++) for (let i = 0; i < S.w; i++) {
    const c = S.get(i, j); if (!c) continue;
    const x = b.x + i * G, y = b.y + j * G;
    r.rect(x, y, Math.min(G, b.x + b.w - x), Math.min(G, b.y + b.h - y), c);
  }
}

/* ---------- облачка, подписи, звук ---------- */
function roundRect(r, x, y, w, h, rad, c) {
  r.rect(x + rad, y, w - 2 * rad, h, c); r.rect(x, y + rad, w, h - 2 * rad, c);
  for (const [cx, cy] of [[x + rad, y + rad], [x + w - rad - 1, y + rad], [x + rad, y + h - rad - 1], [x + w - rad - 1, y + h - rad - 1]]) {
    for (let dy = -rad; dy <= rad; dy++) { const dx = Math.floor(Math.sqrt(rad * rad - dy * dy)); r.rect(cx - dx, cy + dy, 2 * dx + 1, 1, c); }
  }
}
/** Облачко с хвостиком к точке (ax, ay) */
function bubble(r, b, text, ax, ay, { top, left, maxW = 300, color = PAPER, k = 2 } = {}) {
  const lines = Raster.wrap(text, k, Math.min(maxW, b.w - 40) - 26, 6);
  const tw = Math.max(...lines.map((l) => Raster.textWidth(l, k))), lh = 10 * k;
  const bw = Math.max(74, tw + 32), bh = lines.length * lh + 20;
  const bx = Math.round(left ?? Math.max(b.x + 8, Math.min(ax - bw / 2, b.x + b.w - bw - 8))), by = Math.round(top ?? b.y + 12);
  const sx = Math.max(bx + 24, Math.min(ax, bx + bw - 24)), sy = by + bh - 6;
  const ex = sx + (ax - sx) * 0.55, ey = sy + Math.min(64, Math.max(18, (ay - sy) * 0.55));
  const tail = (pad, c) => { for (let y = sy; y <= ey + pad; y++) { const t = (y - sy) / Math.max(1, ey - sy), w = Math.max(1, 22 * (1 - t)) + pad * 2; r.rect(Math.round(sx + (ex - sx) * t - w / 2), y, Math.round(w), 1, c); } };
  tail(3, INK);
  roundRect(r, bx - 3, by - 3, bw + 6, bh + 6, 15, INK);
  roundRect(r, bx, by, bw, bh, 13, color);
  tail(0, color);
  lines.forEach((l, i) => r.text(l, bx + Math.round((bw - Raster.textWidth(l, k)) / 2), by + 11 + i * lh, { k, color: TEXT }));
  return by + bh;
}
function captionBox(r, b, text) {
  const lines = Raster.wrap(text, 2, b.w * 0.72, 2), w = Math.max(...lines.map((l) => Raster.textWidth(l, 2))) + 22, h = lines.length * 20 + 14;
  r.rect(b.x, b.y, w + 4, h + 4, INK); r.rect(b.x, b.y, w, h, '#fff1a8'); r.rect(b.x, b.y + h - 3, w, 3, '#f2d36b');
  lines.forEach((l, i) => r.text(l, b.x + 11, b.y + 8 + i * 20, { k: 2, color: TEXT }));
  return b.y + h + 4;
}
function sfx(r, text, xRight, y, k = 5) {
  const chars = [...String(text || '')]; if (!chars.length) return;
  let x = xRight - Raster.textWidth(text, k);
  chars.forEach((ch, i) => {
    const yy = y + (i % 2 ? -k : k);
    if (ch !== ' ') {
      for (const [dx, dy] of [[-3, 0], [3, 0], [0, -3], [0, 3], [3, 3], [4, 4], [-3, -3], [3, -3], [-3, 3]]) r.text(ch, x + dx, yy + dy, { k, color: INK });
      r.text(ch, x, yy, { k, color: '#ffd23f' });
    }
    x += 6 * k;
  });
}
function nameTag(r, b, cx, name, icon) {
  const t = String(name).slice(0, 14), w = Raster.textWidth(t, 2) + (icon ? 36 : 16), y = b.y + b.h - 34;
  const x = Math.round(Math.max(b.x + 6, Math.min(cx - w / 2, b.x + b.w - w - 6)));
  r.rect(x, y, w, 28, INK);
  if (icon) for (let j = 0; j < 12; j++) for (let i = 0; i < 12; i++) r.rect(x + 3 + i * 2, y + 2 + j * 2, 2, 2, icon.get(i, j) || '#3a3a46');
  r.text(t, x + (icon ? 32 : 8), y + 7, { k: 2, color: WHITE });
}
const iconOf = (av) => (av ? { w: 12, h: 12, get: (x, y) => av.get(Math.floor(x * av.w / 12), Math.floor(y * av.h / 12)) } : null);

/* ---------- кадры ---------- */
const POSE = { happy: 'wave', love: 'cheer', surprised: 'cheer', angry: 'point', question: 'point' };
const mentionsClaude = (t) => /клод|claude/i.test(t);
function panelTalk(r, b, s, i, cast, R) {
  const S = sceneCanvas(b), line = s.panels[i], sp = cast.find((c) => c.uid === line.uid);
  SCENE_DRAW[s.scene](S, R);
  const foot = S.h - 2, others = cast.filter((c) => c !== sp).slice(0, i === 0 ? 1 : 2);
  const claudeHere = !others.length && mentionsClaude(line.text);
  const n = others.length + 1 + (claudeHere ? 1 : 0), xs = [...Array(n)].map((_, j) => Math.round((j + 0.5) * S.w / n));
  others.forEach((c, j) => placeChar(S, c.look, xs[j], foot, 1, { emotion: i === 1 && j === 0 ? 'sweat' : 'neutral' }));
  if (claudeHere) S.blit(spriteCanvas('thinking'), xs[0] - 13, foot - 24, 1);
  const a = placeChar(S, sp.look, xs.at(-1), foot, 1, { pose: POSE[line.emotion] || 'idle', emotion: line.emotion, talking: true });
  blitScene(r, b, S);
  nameTag(r, b, fx(b, xs.at(-1)), sp.name, iconOf(sp.av));
  const top = i === 0 && s.caption ? captionBox(r, b, s.caption) + 8 : undefined;
  bubble(r, b, line.text, fx(b, a.headX) - 16, fy(b, a.headTop) + 6, { top, maxW: b.w * 0.82 });
}
function panelClose(r, b, s, cast, R) {
  const S = sceneCanvas(b), line = s.panels[2], sp = cast.find((c) => c.uid === line.uid), e = line.emotion;
  const cx = Math.round(S.w * 0.28), headTop = 27;
  if (e === 'surprised' || e === 'question') focusLines(S, cx, headTop + 16, '#3a3a46', WHITE, R);
  else if (e === 'angry') focusLines(S, cx, headTop + 16, '#d9483b', '#ffe8df', R);
  else if (e === 'happy' || e === 'love') sparkleBg(S, e === 'love', R);
  else if (e === 'sad') gloomBg(S, R);
  else SCENE_DRAW[s.scene](S, R);
  const a = placeChar(S, sp.look, cx, headTop - 4 + 37 * 2, 2, { pose: POSE[e] || 'idle', emotion: e, talking: true });
  blitScene(r, b, S);
  nameTag(r, b, fx(b, cx), sp.name, iconOf(sp.av));
  bubble(r, b, line.text, fx(b, a.headX) + 30, fy(b, a.headTop) + 8, { top: b.y + 12, maxW: b.w - 30 });
  sfx(r, s.sfx, b.x + b.w - 16, b.y + Math.round(b.h * 0.5), Raster.textWidth(s.sfx || '', 5) <= b.w * 0.42 ? 5 : 4);
}
function panelClaude(r, b, s, cast, R) {
  const S = sceneCanvas(b);
  SCENE_DRAW[s.scene](S, R);
  const foot = S.h - 2, who = cast.find((c) => c.uid === s.panels[2].uid) || cast[0];
  placeChar(S, who.look, 15, foot, 1, { emotion: 'sweat' });
  const k = 2, cw = 26 * k, sx = S.w - cw - 1, sy = foot - 24 * k;
  S.blit(spriteCanvas(s.mood), sx, sy, k);
  blitScene(r, b, S);
  nameTag(r, b, fx(b, sx + cw / 2), 'Клод', null);
  bubble(r, b, s.claude, fx(b, sx + cw / 2) - 20, fy(b, sy) + 10, { maxW: b.w - 24, color: '#fff1e6' });
}

/** Не больше 255 цветов на весь GIF: редкие цвета → ближайшие частые */
function reducePalette(frames, max = 255) {
  const cnt = new Map();
  for (const f of frames) for (let i = 0; i < f.buf.length; i += 4) { const k = (f.buf[i] << 16) | (f.buf[i + 1] << 8) | f.buf[i + 2]; cnt.set(k, (cnt.get(k) || 0) + 1); }
  if (cnt.size <= max) return;
  const keep = [...cnt].sort((a, b) => b[1] - a[1]).slice(0, max).map(([k]) => k), keepSet = new Set(keep), map = new Map();
  const near = (k) => { let best = keep[0], bd = Infinity; const r = k >> 16, g = (k >> 8) & 255, bl = k & 255; for (const q of keep) { const d = (r - (q >> 16)) ** 2 + (g - ((q >> 8) & 255)) ** 2 + (bl - (q & 255)) ** 2; if (d < bd) { bd = d; best = q; } } return best; };
  for (const f of frames) for (let i = 0; i < f.buf.length; i += 4) {
    const k = (f.buf[i] << 16) | (f.buf[i + 1] << 8) | f.buf[i + 2]; if (keepSet.has(k)) continue;
    let m = map.get(k); if (m === undefined) { m = near(k); map.set(k, m); }
    f.buf[i] = m >> 16; f.buf[i + 1] = (m >> 8) & 255; f.buf[i + 2] = m & 255;
  }
}

/**
 * Страница комикса → { gif, png }.
 * script: { title, scene, caption, sfx, mood, claude, panels: [{ uid, name, text, emotion, av }] }
 */
export function renderComic(script, { footer = '', series = 1 } = {}) {
  const s = { scene: 'room', caption: '', sfx: '', mood: 'happy', ...script };
  if (!SCENE_DRAW[s.scene]) s.scene = 'room';
  const cast = [];
  for (const l of s.panels) if (!cast.some((c) => c.uid === (l.uid || l.name))) cast.push({ uid: l.uid || l.name, name: l.name, av: l.av || null, look: l.look || lookOf(l.uid || l.name, l.av) });
  for (const l of s.panels) l.uid ||= l.name;
  const R = rng(hash(s.title + s.panels.map((l) => l.text).join()));
  const r = new Raster(W, H, PAGE);
  // шапка: Клод, «представляет», название, головы героев
  r.sprite(spriteCanvas('happy'), M + 2, 16, 3);
  const tx = M + 94, heads = cast.slice(0, 3), headsW = heads.length ? 90 + (heads.length - 1) * 48 : 0;
  const credit = 'НАРИСОВАЛ / КЛОД', tMax = W - M - Math.max(headsW, Raster.textWidth(credit, 2)) - 16 - tx; // название не наезжает на головы и подпись
  r.text(`КЛОД-КОМИКС - СЕРИЯ #${series}`, tx, 14, { k: 2, color: ORANGE });
  let tk = [5, 4, 3].find((k) => Raster.textWidth(s.title, k) <= tMax);
  const tLines = tk ? [s.title] : Raster.wrap(s.title, 3, tMax, 2);
  tk ||= 3;
  tLines.forEach((l, i) => r.text(l, tx, 38 + i * 26, { k: tk, color: INK, shadow: ORANGE }));
  heads.forEach((c, i) => {
    const hp = headPix(c.look, 'happy'), x0 = W - M - 90 - i * 48;
    for (let j = 0; j < hp.h; j++) for (let q = 0; q < hp.w; q++) { const col = hp.get(q, j); if (col) r.rect(x0 + q * 3, 6 + j * 3, 3, 3, col); }
  });
  r.text(credit, W - M, 72, { k: 2, color: '#7a7a7a', align: 'right' });
  r.rect(M, HEAD - 14, IW, 4, INK);
  for (const b of BOXES) { r.rect(b.x, b.y, b.w, b.h, '#ece6d8'); r.text('?', b.x + b.w / 2, b.y + b.h / 2 - 14, { k: 4, color: '#d4ccba', align: 'center' }); r.frame(b.x - 3, b.y - 3, b.w + 6, b.h + 6, 4, INK); }
  r.text(footer, M, H - 30, { k: 2, color: '#7a7a7a' });
  r.text('CLAUDE COMICS', W - M, H - 30, { k: 2, color: ORANGE, align: 'right' });
  const frames = [cloneRaster(r)];
  const draw = [(b) => panelTalk(r, b, s, 0, cast, R), (b) => panelTalk(r, b, s, 1, cast, R), (b) => panelClose(r, b, s, cast, R), (b) => panelClaude(r, b, s, cast, R)];
  draw.forEach((fn, i) => { const b = BOXES[i]; fn(b); r.frame(b.x - 3, b.y - 3, b.w + 6, b.h + 6, 4, INK); frames.push(cloneRaster(r)); });
  reducePalette(frames);
  return { gif: rastersToGif(frames, [60, 180, 180, 220, 1000], { loop: false }), png: frames.at(-1).png() };
}

/** Лист персонажей: все причёски × эмоции (для проверки рисунка) */
export function renderCharSheet(uids, emotions = ['neutral', 'happy', 'surprised', 'angry', 'sad', 'love', 'sweat', 'question']) {
  const k = 3, cw = CW * k + 6, ch = CHH * k + 10, r = new Raster(cw * emotions.length + 20, ch * uids.length + 20, '#f4f1ea');
  uids.forEach((u, row) => emotions.forEach((e, col) => {
    const L = typeof u === 'object' ? u : lookOf(u);
    const P = buildChar(L, { emotion: e, pose: POSE[e] || 'idle', talking: e === 'neutral' });
    for (let j = 0; j < P.h; j++) for (let i = 0; i < P.w; i++) { const c = P.get(i, j); if (c) r.rect(10 + col * cw + i * k, 10 + row * ch + j * k, k, k, c); }
    const m = markPix(e);
    if (m) for (let j = 0; j < m.h; j++) for (let i = 0; i < m.w; i++) { const c = m.get(i, j); if (c) r.rect(10 + col * cw + (e === 'sweat' ? 21 : 22) * k + i * k, 10 + row * ch + (e === 'sweat' ? 5 : 0) * k + j * k, k, k, c); }
  }));
  return r.png();
}
