/**
 * Бумаги из архива: чеки, плиты, схемы. Рисует то, что лежит в улике, — сама улика приходит зашифрованной.
 */
import { Raster } from '../pixel.js';

function line(r, x0, y0, x1, y1, c, t = 1) {
  x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    r.rect(x0 - (t >> 1), y0 - (t >> 1), t, t, c);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}
function disc(r, cx, cy, rad, c) {
  for (let y = -rad; y <= rad; y++) for (let x = -rad; x <= rad; x++) if (x * x + y * y <= rad * rad + rad) r.put(cx + x, cy + y, c);
}
const shade = (hex, d) => '#' + [1, 3, 5].map((i) => Math.max(0, Math.min(255, parseInt(hex.slice(i, i + 2), 16) + d)).toString(16).padStart(2, '0')).join('');

/** Кассовый чек. faint — строка «почти без чернил» */
function receipt({ head = 'ЧЕК', lines = [], faint = '', foot = '' }) {
  const W = 300, PAPER = '#f3efe4', INK = '#3b3630';
  const H = 120 + lines.length * 20 + 70;
  const r = new Raster(W, H, '#2a2420');
  r.rect(10, 0, W - 20, H, PAPER);
  for (let x = 10; x < W - 10; x += 8) { r.rect(x, H - 4, 4, 4, '#2a2420'); r.rect(x + 4, 0, 4, 4, '#2a2420'); }
  r.text(head, W / 2, 18, { k: 2, color: INK, align: 'center' });
  r.text('- - - - - - - - - - - - - -', W / 2, 40, { k: 1, color: INK, align: 'center' });
  let y = 56;
  for (const [a, b] of lines) {
    r.text(a, 22, y, { k: 1, color: INK });
    if (b != null) r.text(String(b), W - 22, y, { k: 1, color: INK, align: 'right' });
    y += 20;
  }
  r.text('- - - - - - - - - - - - - -', W / 2, y, { k: 1, color: INK, align: 'center' });
  if (faint) {
    const k = Raster.textWidth(faint, 2) <= W - 40 ? 2 : 1;
    r.text(faint, W / 2, y + 22, { k, color: shade(PAPER, -5), align: 'center' });
  }
  if (foot) r.text(foot, W / 2, H - 26, { k: 1, color: INK, align: 'center' });
  return r.png();
}

/** Кладбище: плиты с буквой и датой */
function tombs({ items = [], title = '' }) {
  const per = 4, TW = 92, TH = 120, G = 14;
  const rows = Math.ceil(items.length / per);
  const W = per * TW + (per + 1) * G, H = 50 + rows * (TH + G) + 20;
  const r = new Raster(W, H, '#14161f');
  for (let i = 0; i < 40; i++) r.put((i * 97) % W, (i * 53) % 40 + 4, '#c9c3bd');
  r.rect(0, H - 24, W, 24, '#1f2a1c');
  if (title) r.text(title, W / 2, 14, { k: 2, color: '#a99d8f', align: 'center' });
  items.forEach((it, i) => {
    const x = G + (i % per) * (TW + G), y = 46 + Math.floor(i / per) * (TH + G);
    r.rect(x + 8, y, TW - 16, 8, '#6f6a66');
    r.rect(x + 2, y + 6, TW - 4, TH - 6, '#6f6a66');
    r.rect(x + 6, y + 10, TW - 12, TH - 14, '#8a8580');
    r.rect(x, y + TH - 6, TW, 6, '#4a4642');
    r.text('+', x + TW / 2, y + 16, { k: 2, color: '#5a5550', align: 'center' });
    r.text(it.l, x + TW / 2, y + 40, { k: 5, color: '#2a2724', align: 'center' });
    r.text(it.d, x + TW / 2, y + 90, { k: 1, color: '#2a2724', align: 'center' });
  });
  return r.png();
}

/** Схема нитей: узлы с буквами и связи */
function web({ nodes = [], edges = [], title = '' }) {
  const W = 520, H = 400;
  const r = new Raster(W, H, '#101418');
  for (const [a, b] of edges) line(r, nodes[a].x, nodes[a].y, nodes[b].x, nodes[b].y, '#5a6670');
  for (const n of nodes) {
    const big = !!n.tag;
    disc(r, n.x, n.y, big ? 15 : 12, big ? '#e5484d' : '#c9c3bd');
    disc(r, n.x, n.y, big ? 13 : 10, big ? '#3a1416' : '#1f2328');
    r.text(n.l, n.x + 1, n.y - 6, { k: 2, color: big ? '#ffd34d' : '#e8e4df', align: 'center' });
    if (n.tag) r.text(n.tag, n.x, n.y + 19, { k: 1, color: '#ffd34d', align: 'center' });
  }
  if (title) r.text(title, 10, H - 14, { k: 1, color: '#5a6670' });
  return r.png();
}

const KINDS = { receipt, tombs, web };
/** PNG для улики или null */
export function renderNote(img) {
  if (!img || !KINDS[img.type]) return null;
  return KINDS[img.type](img);
}
