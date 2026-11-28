/**
 * Пиксельный растр для карточек (Wrapped, открытки, цитаты, рисунки):
 * прямоугольники, пиксельный шрифт 5×7 из мемов, спрайты Клода → PNG.
 */
import { encodePNG } from './png.js';
import { glyph } from './meme.js';
import { encodeGIF } from './gif.js';

const cache = new Map();
export function rgb(c) {
  if (Array.isArray(c)) return c;
  if (cache.has(c)) return cache.get(c);
  const v = [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  cache.set(c, v);
  return v;
}

/** Привести текст к тому, что умеет шрифт */
export function normText(s = '') {
  return String(s).toUpperCase()
    .replace(/[—–−]/g, '-').replace(/[«»“”„]/g, '"').replace(/[‘’]/g, "'").replace(/…/g, '...').replace(/№/g, '#').replace(/·/g, '-')
    .replace(/<a?:\w+:\d+>/g, '').replace(/[^\p{L}\p{N}\s.,!?\-:()"'+=/%*#<>_]/gu, '')
    .replace(/[^\s.,!?\-:()"'+=/%*#<>_0-9A-ZА-ЯЁ]/g, '?').replace(/\s+/g, ' ').trim();
}

export class Raster {
  constructor(w, h, bg) {
    this.w = w; this.h = h; this.buf = new Uint8Array(w * h * 4); this.maxY = 0;
    if (bg) this.rect(0, 0, w, h, bg);
  }
  put(x, y, c) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const [r, g, b] = rgb(c);
    this.buf.set([r, g, b, 255], (y * this.w + x) * 4);
  }
  rect(x, y, w, h, c) {
    const [r, g, b] = rgb(c);
    const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.w, Math.floor(x + w)), y1 = Math.min(this.h, Math.floor(y + h));
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) this.buf.set([r, g, b, 255], (j * this.w + i) * 4);
    if (y1 > this.maxY) this.maxY = y1;
  }
  frame(x, y, w, h, t, c) { this.rect(x, y, w, t, c); this.rect(x, y + h - t, w, t, c); this.rect(x, y, t, h, c); this.rect(x + w - t, y, t, h, c); }
  static textWidth(str, k = 3) { const n = normText(str).length; return n ? n * 6 * k - k : 0; }
  /** Текст одной строкой. align: left | center | right (x — левый край / центр / правый край) */
  text(str, x, y, { k = 3, color = '#ffffff', shadow = null, align = 'left' } = {}) {
    const s = normText(str);
    const width = s.length ? s.length * 6 * k - k : 0;
    const x0 = align === 'center' ? Math.round(x - width / 2) : align === 'right' ? x - width : x;
    const passes = shadow ? [[shadow, Math.max(1, Math.round(k / 2))], [color, 0]] : [[color, 0]];
    for (const [col, off] of passes) {
      [...s].forEach((ch, ci) => glyph(ch).forEach((row, j) => [...row].forEach((p, i) => {
        if (p === '#') this.rect(x0 + ci * 6 * k + i * k + off, y + j * k + off, k, k, col);
      })));
    }
    return width;
  }
  /** Разбить текст на строки по ширине */
  static wrap(str, k, maxWidth, maxLines = 99) {
    const per = Math.max(1, Math.floor((maxWidth + k) / (6 * k)));
    const words = normText(str).split(' ').filter(Boolean);
    const lines = [];
    let cur = '';
    for (let w of words) {
      while (w.length > per) { if (cur) { lines.push(cur); cur = ''; } lines.push(w.slice(0, per)); w = w.slice(per); }
      if (!cur) cur = w; else if (cur.length + 1 + w.length <= per) cur += ' ' + w; else { lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = lines[maxLines - 1].slice(0, per - 3) + '...'; }
    return lines;
  }
  /** Абзац; возвращает y после последней строки */
  para(str, x, y, { k = 2, maxWidth, maxLines = 99, lineGap = 3, ...opt } = {}) {
    const lines = Raster.wrap(str, k, maxWidth, maxLines);
    lines.forEach((l, i) => this.text(l, x, y + i * (7 + lineGap) * k, { k, ...opt }));
    return y + lines.length * (7 + lineGap) * k;
  }
  /** Нарисовать холст спрайта (объект с w, h, get(x,y)) */
  sprite(canvas, x, y, k) {
    for (let j = 0; j < canvas.h; j++) for (let i = 0; i < canvas.w; i++) {
      const c = canvas.get(i, j);
      if (c) this.rect(x + i * k, y + j * k, k, k, c);
    }
  }
  png(cropH) {
    const h = Math.min(this.h, cropH || this.h);
    return encodePNG(this.w, h, this.buf.subarray(0, this.w * h * 4));
  }
}

/** Кадры-растры → GIF. Цвета собираются в общую палитру (до 255), индекс 0 не используется (прозрачный). */
export function rastersToGif(rasters, delays, { loop = false } = {}) {
  const { w, h } = rasters[0];
  const palette = [[0, 0, 0]];
  const index = new Map();
  const frames = rasters.map((r) => {
    const out = new Uint8Array(w * h);
    const b = r.buf;
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      const key = (b[p] << 16) | (b[p + 1] << 8) | b[p + 2];
      let idx = index.get(key);
      if (idx === undefined) {
        if (palette.length >= 256) { idx = 1; } else { idx = palette.length; index.set(key, idx); palette.push([b[p], b[p + 1], b[p + 2]]); }
      }
      out[i] = idx;
    }
    return out;
  });
  return encodeGIF(w, h, frames, palette, delays, { loop });
}

/** Скопировать растр (для покадровой анимации) */
export function cloneRaster(r) {
  const c = new Raster(r.w, r.h);
  c.buf.set(r.buf);
  return c;
}
