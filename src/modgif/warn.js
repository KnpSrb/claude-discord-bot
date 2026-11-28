/** «Почти бан» (счётчик k/max) — 10 вариантов анимации */
import { C, GY, HEART, claude, pat, line, disc, ring, poly, dome, star, txt, shake } from './core.js';

const TRIANGLE = [
  '.......y.......', '......yyy......', '......yyy......', '.....yy#yy.....', '.....yy#yy.....', '....yyy#yyy....', '....yyy#yyy....',
  '...yyyy#yyyy...', '...yyyyyyyyy...', '..yyyyy#yyyyy..', '..yyyyyyyyyyy..', '.yyyyyyyyyyyyy.', 'yyyyyyyyyyyyyyy',
];
const km = (o) => { const max = Math.max(1, o.max ?? 10), k = Math.min(max, Math.max(0, o.k ?? 7)); return { k, max, left: max - k, s: `${k}/${max}` }; };
const me = (r, f, c, extra = {}) => claude(r, c.mood || 'shocked', { dx: shake(f), ...extra });
const blink = (f, a = C.red, b = C.white) => (f % 2 ? b : a);

export const WARN = [
  { id: 'triangle', name: 'Знак и полоска',
    draw(r, f, c) {
      const { k, max, s } = km(c.o), on = f % 2 === 0;
      me(r, f, c);
      pat(r, TRIANGLE, { y: on ? C.yellow : '#e8b730', '#': C.ink }, 212, 42, 4, C.ink);
      txt(r, s, 242, 104, 4, on ? C.red : C.white, C.ink);
      for (let i = 0; i < Math.min(max, 10); i++) r.rect(172 + i * 14, 142, 11, 14, i < k ? (i === k - 1 && !on ? C.white : C.red) : '#3a3c42');
    } },

  { id: 'bomb', name: 'Бомба с фитилём',
    draw(r, f, c) {
      const { k, max, left, s } = km(c.o);
      me(r, f, c);
      const bx = 244, by = 114;
      disc(r, bx, by, 32, C.ink); disc(r, bx, by, 30, '#2b2d31'); disc(r, bx - 11, by - 12, 7, '#5c6068');
      r.rect(bx - 6, by - 38, 12, 8, C.metalD);
      let px = bx, py = by - 38;
      const L = 8 + Math.round((40 * left) / max);
      for (let i = 2; i <= L; i += 2) { const nx = bx + i * 0.9, ny = by - 38 - Math.sin(i / 9) * 8 - i * 0.35; line(r, px, py, nx, ny, 2, '#c9a26b'); px = nx; py = ny; }
      star(r, px, py, f % 2 ? 2 : 3, f % 2 ? C.yellow : C.flame);
      txt(r, s, bx, by - 6, 2, C.white);
      void k;
    } },

  { id: 'gauge', name: 'Стрелка прибора',
    draw(r, f, c) {
      const { k, max, s } = km(c.o);
      me(r, f, c);
      const cx = 244, cy = 128, R = 58;
      ring(r, cx, cy, R, 12, C.green, 2, 120, 180); ring(r, cx, cy, R, 12, C.yellow, 2, 60, 120); ring(r, cx, cy, R, 12, C.red, 2, 0, 60);
      for (let a = 0; a <= 180; a += 18) { const t = (a * Math.PI) / 180; line(r, cx + Math.cos(t) * (R - 16), cy - Math.sin(t) * (R - 16), cx + Math.cos(t) * (R - 20), cy - Math.sin(t) * (R - 20), 2, C.white); }
      const ang = ((180 - (180 * k) / max + (f % 2 ? 4 : -4)) * Math.PI) / 180;
      line(r, cx, cy, cx + Math.cos(ang) * (R - 8), cy - Math.sin(ang) * (R - 8), 3, C.white);
      disc(r, cx, cy, 6, C.metalD);
      txt(r, s, cx, cy + 8, 3, blink(f), C.ink);
    } },

  { id: 'hearts', name: 'Жизни-сердечки',
    draw(r, f, c) {
      const { k, max, s } = km(c.o), n = Math.min(max, 10);
      me(r, f, c);
      for (let i = 0; i < n; i++) {
        const x = 178 + (i % 5) * 27, y = 50 + Math.floor(i / 5) * 28, cur = i === k - 1;
        const lost = i < k - 1 || (cur && f >= 6);
        if (!lost) pat(r, HEART, { r: cur && f % 2 ? '#ff8a8a' : C.red }, x, y, 3, C.ink);
        else {
          const off = cur ? Math.min(3, f - 5) : 2;
          pat(r, HEART.map((row) => row.slice(0, 4)), { r: C.grayD }, x - off, y + off, 3, C.ink);
          pat(r, HEART.map((row) => row.slice(4)), { r: C.grayD }, x + 12 + off, y + off, 3, C.ink);
        }
      }
      txt(r, s, 244, 118, 3, blink(f), C.ink);
    } },

  { id: 'hourglass', name: 'Песочные часы',
    draw(r, f, c) {
      const { k, max, s } = km(c.o);
      me(r, f, c);
      const x0 = 208, y0 = 50, w = 48, h = 100, mid = y0 + h / 2, cx = x0 + w / 2;
      r.rect(x0 - 6, y0 - 6, w + 12, 6, C.woodD); r.rect(x0 - 6, y0 + h, w + 12, 6, C.woodD);
      poly(r, [[x0 - 2, y0], [x0 + w + 2, y0], [cx + 5, mid], [cx - 5, mid]], C.ink); poly(r, [[cx - 5, mid], [cx + 5, mid], [x0 + w + 2, y0 + h], [x0 - 2, y0 + h]], C.ink);
      poly(r, [[x0 + 1, y0 + 1], [x0 + w - 1, y0 + 1], [cx + 3, mid], [cx - 3, mid]], '#cfe8ff'); poly(r, [[cx - 3, mid], [cx + 3, mid], [x0 + w - 1, y0 + h - 1], [x0 + 1, y0 + h - 1]], '#cfe8ff');
      const th = (h / 2 - 6) * ((max - k) / max), bh = (h / 2 - 6) * (k / max);
      if (th > 1) { const yy = mid - 2 - th, hw = (w / 2) * (th / (h / 2)); poly(r, [[cx - hw - 2, yy], [cx + hw + 2, yy], [cx + 2, mid - 2], [cx - 2, mid - 2]], '#e8c170'); }
      if (bh > 1) poly(r, [[x0 + 4, y0 + h - 1], [x0 + w - 4, y0 + h - 1], [cx + 4, y0 + h - 1 - bh], [cx - 4, y0 + h - 1 - bh]], '#e8c170');
      if (k < max) for (let y = mid; y < y0 + h - 2 - bh; y += 4) if ((y / 4 + f) % 2 < 1) r.rect(cx - 1, y, 2, 2, '#e8c170');
      txt(r, s, 290, 94, 2, blink(f), C.ink);
    } },

  { id: 'traffic', name: 'Светофор',
    draw(r, f, c) {
      const { s } = km(c.o);
      me(r, f, c);
      r.rect(206, 44, 36, 100, '#2b2d31'); r.frame(206, 44, 36, 100, 2, C.ink); r.rect(220, 144, 8, GY - 144, '#2b2d31');
      disc(r, 224, 64, 11, f % 2 ? C.red : '#5a1a1d'); disc(r, 224, 94, 11, '#5a4a10'); disc(r, 224, 124, 11, '#123a24');
      if (f % 2) disc(r, 220, 60, 3, '#ff9a9a');
      txt(r, s, 278, 80, 3, blink(f), C.ink);
      txt(r, 'СТОЙ!', 278, 116, 2, C.yellow, C.ink);
    } },

  { id: 'battery', name: 'Батарейка',
    draw(r, f, c) {
      const { max, left, s } = km(c.o), n = Math.min(max, 10);
      me(r, f, c);
      const x0 = 180, y0 = 62, w = 112, h = 46;
      r.rect(x0, y0, w, h, C.white); r.rect(x0 + 3, y0 + 3, w - 6, h - 6, '#1b1c20'); r.rect(x0 + w, y0 + 14, 8, 18, C.white);
      const fill = Math.round((left / max) * n);
      for (let i = 0; i < n; i++) { const full = i < fill, last = i === fill - 1 && f % 2; r.rect(x0 + 7 + i * 10, y0 + 7, 8, h - 14, full ? (last ? '#1b1c20' : fill <= 3 ? C.red : C.green) : '#2b2d31'); }
      txt(r, s, 236, 122, 3, blink(f), C.ink);
    } },

  { id: 'yellowcard', name: 'Жёлтая карточка',
    draw(r, f, c) {
      const { s } = km(c.o);
      me(r, f, c, { dx: 0 });
      line(r, 136, 112, 152, 88, 6, C.body);
      r.rect(144, 50, 26, 36, C.white); r.rect(146, 52, 22, 32, f % 2 ? C.yellow : '#ffe680');
      txt(r, s, 250, 84, 3, blink(f), C.ink);
      if (f % 4 < 2) txt(r, 'ФЬЮТЬ!', 250, 122, 2, C.white, C.ink);
    } },

  { id: 'siren', name: 'Мигалка',
    draw(r, f, c) {
      const { s } = km(c.o);
      me(r, f, c);
      const cx = 244, cy = 118, right = f % 2 === 0;
      poly(r, right ? [[cx, cy - 8], [312, cy - 44], [312, cy + 8]] : [[cx, cy - 8], [176, cy - 44], [176, cy + 8]], '#5a1a1d');
      r.rect(cx - 26, cy + 6, 52, 14, C.metalD); r.rect(cx - 26, cy + 6, 52, 3, C.metal);
      dome(r, cx, cy + 6, 22, [f % 2 ? C.red : '#ff6b6b']); disc(r, cx - 7, cy - 6, 4, '#ffb3b3');
      txt(r, s, cx, 52, 3, blink(f), C.ink);
      txt(r, 'ВИУ-ВИУ', cx, 146, 2, blink(f, '#ff6b6b', '#6ba6ff'), C.ink);
    } },

  { id: 'dynamite', name: 'Динамит с таймером',
    draw(r, f, c) {
      const { left, s } = km(c.o);
      me(r, f, c);
      for (let i = 0; i < 3; i++) { r.rect(206 + i * 18, 76, 16, 76, C.red); r.rect(206 + i * 18, 76, 3, 76, '#ff7a7a'); r.rect(206 + i * 18, 76, 16, 2, C.redD); }
      r.rect(202, 96, 62, 8, '#2b2d31'); r.rect(202, 132, 62, 8, '#2b2d31');
      r.rect(200, 106, 66, 22, C.ink); r.rect(202, 108, 62, 18, '#1a0505');
      txt(r, `00${f % 2 ? ':' : ' '}${String(left).padStart(2, '0')}`, 233, 111, 2, C.red);
      line(r, 214, 76, 226, 60, 2, C.ink); line(r, 250, 76, 236, 60, 2, C.ink);
      star(r, 231, 58, f % 2 ? 2 : 1, C.yellow);
      txt(r, s, 290, 70, 2, blink(f), C.ink);
    } },
];
