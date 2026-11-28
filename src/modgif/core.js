/**
 * Движок кастомных гифок модерации: примитивы пиксель-арта поверх pixel.js (Raster) и спрайтов Клода.
 * Кадр 320×240. Клод стоит слева (x=8, y=44, клетка 6px), справа — «сцена» (x≈170…312), земля на y=164,
 * снизу две строки подписи (y=194 и 214), сверху заголовок.
 */
import { Raster } from '../pixel.js';
import { spriteCanvas } from '../sprites.js';

export const WD = 320, HT = 240, GY = 164;
export const C = {
  ink: '#121218', white: '#ffffff', black: '#000000', red: '#e5484d', redD: '#8e1f24', yellow: '#ffd34d', yellowD: '#7a5a10',
  flame: '#ff6a00', flameL: '#ffd34d', gray: '#9aa0a6', grayL: '#c9c3bd', grayD: '#5c6068', wood: '#b07a45', woodD: '#7a4f26',
  metal: '#8d929c', metalL: '#c4c8cf', metalD: '#4a4e57', green: '#5ed38a', greenD: '#2f8a55', blue: '#62a8ff', blueD: '#2a5d9f',
  purple: '#a77bff', purpleD: '#5b3aa8', pink: '#ff7eb6', glass: '#a8e1ff', smoke: '#d8dbe0', smokeD: '#a9aeb6', streak: '#6b6f7a',
  body: '#d97757',
};

/* ---------- случайность (детерминированная — кадры одной гифки согласованы) ---------- */
export function rng(seed) { let s = (seed >>> 0) || 1; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const shake = (f, a = 3) => [1, -1, 1, -1, 0, 0][f % 6] * a;
export const bob = (f, a = 3) => [0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0][f % 12] * a;

/* ---------- узоры ---------- */
export function pat(r, rows, map, x, y, k, outline, clipY = Infinity) {
  const h = rows.length, w = Math.max(...rows.map((s) => s.length));
  const on = (i, j) => j >= 0 && j < h && i >= 0 && i < rows[j].length && !!map[rows[j][i]];
  const put = (px, py, c) => { if (py + k <= clipY) r.rect(px, py, k, k, c); else if (py < clipY) r.rect(px, py, k, clipY - py, c); };
  if (outline) {
    for (let j = -1; j <= h; j++) for (let i = -1; i <= w; i++) {
      if (!on(i, j) && (on(i - 1, j) || on(i + 1, j) || on(i, j - 1) || on(i, j + 1))) put(x + i * k, y + j * k, outline);
    }
  }
  for (let j = 0; j < h; j++) for (let i = 0; i < rows[j].length; i++) { const c = map[rows[j][i]]; if (c) put(x + i * k, y + j * k, c); }
}
/** То же, но с разным масштабом по x и y (растягивание) */
export function patXY(r, rows, map, x, y, kx, ky, outline) {
  const h = rows.length, w = Math.max(...rows.map((s) => s.length));
  const on = (i, j) => j >= 0 && j < h && i >= 0 && i < rows[j].length && !!map[rows[j][i]];
  if (outline) for (let j = -1; j <= h; j++) for (let i = -1; i <= w; i++) {
    if (!on(i, j) && (on(i - 1, j) || on(i + 1, j) || on(i, j - 1) || on(i, j + 1))) r.rect(x + i * kx, y + j * ky, Math.ceil(kx), Math.ceil(ky), outline);
  }
  for (let j = 0; j < h; j++) for (let i = 0; i < rows[j].length; i++) { const c = map[rows[j][i]]; if (c) r.rect(x + i * kx, y + j * ky, Math.ceil(kx), Math.ceil(ky), c); }
}
export const rot = (rows) => {
  const h = rows.length, w = Math.max(...rows.map((s) => s.length)), out = [];
  for (let i = 0; i < w; i++) { let s = ''; for (let j = h - 1; j >= 0; j--) s += rows[j][i] ?? '.'; out.push(s); }
  return out;
};
export const flipH = (rows) => rows.map((s) => [...s].reverse().join(''));

/* ---------- фигуры ---------- */
export function line(r, x0, y0, x1, y1, t, c) {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) || 1;
  for (let s = 0; s <= n; s += 1) r.rect(x0 + ((x1 - x0) * s) / n - t / 2, y0 + ((y1 - y0) * s) / n - t / 2, t, t, c);
}
export function disc(r, cx, cy, R, c, k = 2) {
  for (let j = -R; j <= R; j += k) for (let i = -R; i <= R; i += k) if ((i + k / 2) ** 2 + (j + k / 2) ** 2 <= R * R) r.rect(cx + i, cy + j, k, k, c);
}
/** Кольцо; углы в градусах (0 — вправо, 90 — вверх), по умолчанию целиком */
export function ring(r, cx, cy, R, t, c, k = 2, a0 = 0, a1 = 360) {
  for (let j = -R; j <= R; j += k) for (let i = -R; i <= R; i += k) {
    const x = i + k / 2, y = j + k / 2, d = Math.hypot(x, y);
    if (d > R || d < R - t) continue;
    const a = ((Math.atan2(-y, x) * 180) / Math.PI + 360) % 360;
    if (a0 <= a1 ? a >= a0 && a <= a1 : a >= a0 || a <= a1) r.rect(cx + i, cy + j, k, k, c);
  }
}
export function ellipse(r, cx, cy, rx, ry, c, k = 2) {
  if (rx < 1 || ry < 1) return;
  for (let j = -ry; j <= ry; j += k) for (let i = -rx; i <= rx; i += k) if (((i + k / 2) / rx) ** 2 + ((j + k / 2) / ry) ** 2 <= 1) r.rect(cx + i, cy + j, k, k, c);
}
export function ellipseRing(r, cx, cy, rx, ry, t, c, k = 2) {
  if (rx < 2 || ry < 2) return;
  for (let j = -ry; j <= ry; j += k) for (let i = -rx; i <= rx; i += k) {
    const x = i + k / 2, y = j + k / 2;
    const out = (x / rx) ** 2 + (y / ry) ** 2, inn = (x / Math.max(1, rx - t)) ** 2 + (y / Math.max(1, ry - t)) ** 2;
    if (out <= 1 && inn > 1) r.rect(cx + i, cy + j, k, k, c);
  }
}
/** Купол (верхняя половина круга), цвета — полосами по углу */
export function dome(r, cx, cy, R, colors, k = 2) {
  for (let j = -R; j <= 0; j += k) for (let i = -R; i <= R; i += k) {
    const x = i + k / 2, y = j + k / 2;
    if (x * x + y * y > R * R) continue;
    const a = Math.atan2(Math.max(0, -y), x) / Math.PI; // 0..1 (нижняя строка — ровно на горизонте)
    r.rect(cx + i, cy + j, k, k, colors[Math.max(0, Math.min(colors.length - 1, Math.floor(a * colors.length)))]);
  }
}
/** Заливка многоугольника (сканлайн) */
export function poly(r, pts, c) {
  const ys = pts.map((p) => p[1]), y0 = Math.floor(Math.min(...ys)), y1 = Math.ceil(Math.max(...ys));
  for (let y = y0; y <= y1; y++) {
    const yy = y + 0.5, xs = [];
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
      if ((ay <= yy && by > yy) || (by <= yy && ay > yy)) xs.push(ax + ((yy - ay) / (by - ay)) * (bx - ax));
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) { const a = Math.round(xs[i]), b = Math.round(xs[i + 1]); if (b > a) r.rect(a, y, b - a, 1, c); }
  }
}
export const octagon = (r, cx, cy, R, c) => poly(r, Array.from({ length: 8 }, (_, i) => { const a = ((22.5 + i * 45) * Math.PI) / 180; return [cx + Math.cos(a) * R, cy + Math.sin(a) * R]; }), c);
/** «Затемнение-ирис»: всё вне круга — чёрное */
export function iris(r, cx, cy, R, c = '#000000') {
  for (let y = 3; y < HT - 3; y++) {
    const dy = y - cy;
    if (Math.abs(dy) >= R) { r.rect(3, y, WD - 6, 1, c); continue; }
    const dx = Math.sqrt(R * R - dy * dy);
    r.rect(3, y, Math.max(0, cx - dx - 3), 1, c);
    r.rect(cx + dx, y, Math.max(0, WD - 3 - (cx + dx)), 1, c);
  }
}

/* ---------- текст ---------- */
export function txt(r, s, x, y, k, color, shadow = null, align = 'center') { r.text(s, x, y, { k, color, shadow, align }); }

/* ---------- готовые штуки ---------- */
export const STAR = ['...y...', '.y.y.y.', '..yyy..', 'yyywyyy', '..yyy..', '.y.y.y.', '...y...'];
export function star(r, cx, cy, k = 4, c1 = C.yellow, c2 = C.white) { pat(r, STAR, { y: c1, w: c2 }, cx - 3.5 * k, cy - 3.5 * k, k, null); }
export function twinkle(r, cx, cy, f, c = C.white) {
  const s = f % 2 ? 2 : 3;
  r.rect(cx - 1, cy - s * 2, 2, s * 4, c); r.rect(cx - s * 2, cy - 1, s * 4, 2, c);
}
export function smoke(r, cx, cy, s = 1, c1 = C.smoke, c2 = C.smokeD) {
  if (s <= 0.1) return;
  const D = (x, y, R, c) => disc(r, Math.round(cx + x * s), Math.round(cy + y * s), Math.max(2, Math.round(R * s)), c);
  D(-8, 3, 7, c2); D(7, 2, 8, c2); D(-8, 0, 7, c1); D(7, -1, 8, c1); D(0, -6, 8, c1);
}
export function cloud(r, cx, cy, s = 1, c1 = '#4a4e57', c2 = '#5c6068') {
  const D = (x, y, R, c) => disc(r, Math.round(cx + x * s), Math.round(cy + y * s), Math.max(2, Math.round(R * s)), c);
  D(-14, 4, 11, c1); D(14, 4, 11, c1); D(0, 6, 12, c1); D(-12, 0, 11, c2); D(12, 0, 11, c2); D(0, -6, 14, c2);
}
export function streaks(r, x, y, c = C.streak) { for (let i = 0; i < 3; i++) r.rect(x - 26 - i * 6, y + i * 12, 18 - i * 4, 3, c); }
export function bubble(r, x, y, w, h, c = C.white, ink = C.ink) {
  r.rect(x, y, w, h, ink); r.rect(x + 3, y + 3, w - 6, h - 6, c);
  for (let i = 0; i < 4; i++) r.rect(x - 6 - i * 4, y + h - 16 + i * 4, 10, 4, i === 3 ? ink : c);
}
export const HEART3 = ['r.r', 'rrr', '.r.'];
export const HEART = ['.rr.rr.', 'rrrrrrr', 'rrrrrrr', '.rrrrr.', '..rrr..', '...r...'];
export const HAMMER = [
  '.....hH.....', '.....hH.....', '.....hH.....', '.....hH.....', '.....hH.....', '.....hH.....', '.....hH.....',
  'llllllllllll', 'mmmmmmmmmmmm', 'bbbbbbbbbbbb', 'mmmmmmmmmmmm', 'dddddddddddd',
];
export const HAMMER_MAP = { h: C.wood, H: C.woodD, l: C.metalL, m: C.metal, b: C.metalD, d: C.metalD };

/* ---------- Клод ---------- */
const canv = new Map();
export function resetSprites() { canv.clear(); }
export function claude(r, mood = 'angry', { dx = 0, dy = 0, k = 6, x = 8, y = 44, flip = false } = {}) {
  if (!canv.has(mood)) canv.set(mood, spriteCanvas(mood));
  const c = canv.get(mood);
  for (let j = 0; j < c.h; j++) for (let i = 0; i < c.w; i++) {
    const col = c.get(flip ? c.w - 1 - i : i, j);
    if (col) r.rect(x + dx + i * k, y + dy + j * k, k, k, col);
  }
}
export const HAND = { x: 140, y: 116 }; // правая рука Клода при обычной позиции

/* ---------- человечек-нарушитель ---------- */
export const GUY = {
  stand: ['..hhh..', '.hhhhh.', '.heheh.', '..hhh..', '.bbbbb.', 'b.bbb.b', 'b.bbb.b', '..b.b..', '..b.b..', '.bb.bb.'],
  scared: ['b.hhh.b', 'bhhhhhb', '.heheh.', '..hoh..', '.bbbbb.', '..bbb..', '..bbb..', '..b.b..', '..b.b..', '.bb.bb.'],
  sad: ['.......', '..hhh..', '.hhhhh.', '.hhhhh.', '.heheh.', '.bbbbb.', 'b.bbb.b', '..b.b..', '..b.b..', '.bb.bb.'],
};
export const GUY_MAP = { h: C.grayL, e: C.ink, b: C.gray, o: C.ink };
export const FLAT = ['..hhhhhhhhh..', '.hhxhhhhhxhh.', 'bbbbbbbbbbbbb', '.b..b..b..b..'];
export const FLAT_MAP = { h: C.grayL, x: C.ink, b: C.gray };
export const GX = 214, GTOP = GY - 50; // где обычно стоит человечек (k=5: 35×50)
export function guy(r, x, y, { pose = 'stand', k = 5, map = GUY_MAP, rotN = 0, clipY, outline = C.ink, onGround = false } = {}) {
  let g = GUY[pose] || GUY.stand;
  for (let i = 0; i < ((rotN % 4) + 4) % 4; i++) g = rot(g);
  const yy = onGround ? GY - g.length * k : y;
  pat(r, g, map, x, yy, k, outline, clipY);
}

/* ---------- стиль кадра ---------- */
const bgCache = new Map();
export function styledFrame(S, f) {
  let buf = bgCache.get(S.id);
  if (!buf) {
    const r0 = new Raster(WD, HT, S.bg || '#000000');
    S.paint?.(r0);
    buf = r0.buf.slice();
    bgCache.set(S.id, buf);
  }
  const r = new Raster(WD, HT);
  r.buf.set(buf);
  S.anim?.(r, f);
  return r;
}
const pickCol = (v, f) => (typeof v === 'function' ? v(f) : Array.isArray(v) ? v[f % v.length] : v);
export function finish(r, S, f, title, sub) {
  r.frame(0, 0, WD, HT, 3, pickCol(S.frame, f) || '#d97757');
  if (S.frame2) r.frame(3, 3, WD - 6, HT - 6, 2, pickCol(S.frame2, f));
  if (title) {
    const k = Raster.textWidth(title, 3) <= WD - 16 ? 3 : 2;
    r.text(title, WD / 2, k === 3 ? 11 : 14, { k, color: pickCol(S.title, f), shadow: S.shadow, align: 'center' });
  }
  if (sub) {
    const lines = Array.isArray(sub) ? sub.filter(Boolean).map((x) => Raster.wrap(x, 2, WD - 20, 1)[0]).filter(Boolean) : Raster.wrap(sub, 2, WD - 20, 2);
    lines.slice(0, 2).forEach((l, i) => r.text(l, WD / 2, 194 + i * 20, { k: 2, color: pickCol(S.sub, f), shadow: S.subShadow ?? S.shadow, align: 'center' }));
  }
}
