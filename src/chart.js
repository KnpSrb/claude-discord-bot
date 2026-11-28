/**
 * Пиксельный график для ежедневной сводки (PNG без библиотек):
 * сверху — линии настроения за сутки, снизу — столбики сообщений по часам.
 */
import { encodePNG } from './png.js';

const W = 800, H = 380;
const COL = {
  bg: [23, 19, 15], panel: [31, 26, 21], grid: [58, 49, 40], text: [169, 157, 143],
  valence: [217, 119, 87], energy: [98, 168, 255], irritation: [229, 72, 77], sociability: [94, 211, 138], bars: [217, 119, 87],
};

// 3×5 пиксельные цифры и пара символов
const DIGITS = {
  0: ['###', '#.#', '#.#', '#.#', '###'], 1: ['.#.', '##.', '.#.', '.#.', '###'], 2: ['###', '..#', '###', '#..', '###'],
  3: ['###', '..#', '.##', '..#', '###'], 4: ['#.#', '#.#', '###', '..#', '..#'], 5: ['###', '#..', '###', '..#', '###'],
  6: ['###', '#..', '###', '#.#', '###'], 7: ['###', '..#', '.#.', '.#.', '.#.'], 8: ['###', '#.#', '###', '#.#', '###'],
  9: ['###', '#.#', '###', '..#', '###'], ':': ['...', '.#.', '...', '.#.', '...'], '%': ['#.#', '..#', '.#.', '#..', '#.#'],
};

class Img {
  constructor(w, h, bg) { this.w = w; this.h = h; this.d = new Uint8Array(w * h * 4); this.rect(0, 0, w, h, bg); }
  px(x, y, c) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.d.set([c[0], c[1], c[2], 255], (y * this.w + x) * 4);
  }
  rect(x, y, w, h, c) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.px(x + i, y + j, c); }
  line(x0, y0, x1, y1, c, t = 3) {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n, y = y0 + ((y1 - y0) * i) / n;
      this.rect(Math.round(x - t / 2), Math.round(y - t / 2), t, t, c);
    }
  }
  text(x, y, s, c, k = 3) {
    for (const ch of String(s)) {
      const g = DIGITS[ch];
      if (g) g.forEach((row, j) => [...row].forEach((p, i) => { if (p === '#') this.rect(x + i * k, y + j * k, k, k, c); }));
      x += 4 * k;
    }
  }
  png() { return encodePNG(this.w, this.h, this.d); }
}

/**
 * @param mood   строки mood_log [{ts, valence, energy, irritation, sociability}]
 * @param hours  массив 24 чисел — сообщений по часам
 * @param from,to  границы периода (мс)
 * @param hourLabel  (ts) => час по местному времени
 */
export function renderDailyChart({ mood, hours, from, to, hourLabel }) {
  const img = new Img(W, H, COL.bg);
  const L = 50, R = W - 16;
  // --- настроение ---
  const T = 16, B = 230;
  img.rect(L, T, R - L, B - T, COL.panel);
  for (const v of [0, 0.5, 1]) {
    const y = B - v * (B - T);
    img.rect(L, Math.round(y), R - L, 1, COL.grid);
    img.text(4, Math.round(y) - 7, v === 0 ? '0%' : v === 1 ? '100%' : '50%', COL.text, 3);
  }
  const X = (t) => L + ((t - from) / (to - from)) * (R - L);
  const series = [['sociability', (v) => v], ['irritation', (v) => v], ['energy', (v) => v], ['valence', (v) => (v + 1) / 2]];
  for (const [k, norm] of series) {
    let prev = null;
    for (const r of mood) {
      const p = [X(r.ts), B - norm(r[k]) * (B - T)];
      if (prev) img.line(prev[0], prev[1], p[0], p[1], COL[k], 4);
      prev = p;
    }
  }
  // --- сообщения по часам ---
  const T2 = 262, B2 = 340;
  img.rect(L, T2, R - L, B2 - T2, COL.panel);
  const max = Math.max(1, ...hours);
  const bw = (R - L) / 24;
  hours.forEach((n, i) => {
    const h = (n / max) * (B2 - T2 - 6);
    img.rect(Math.round(L + i * bw + 3), Math.round(B2 - h), Math.max(2, Math.round(bw - 6)), Math.round(h), COL.bars);
  });
  for (let i = 0; i < 24; i += 3) img.text(Math.round(L + i * bw + 2), B2 + 12, String(i).padStart(2, '0'), COL.text, 3);
  // подписи времени над графиком настроения
  for (let i = 0; i <= 4; i++) {
    const t = from + ((to - from) * i) / 4;
    img.text(Math.min(Math.round(X(t)) - 20, R - 60), B + 8, hourLabel(t), COL.text, 2);
  }
  // легенда — цветные квадраты
  [COL.valence, COL.energy, COL.irritation, COL.sociability].forEach((c, i) => img.rect(R - 140 + i * 36, 2, 24, 8, c));
  return img.png();
}
