/** «Не обзывайся» — 10 вариантов анимации */
import { C, GY, HEART3, claude, pat, line, disc, ring, ellipse, poly, star, cloud, bubble, txt, bob, lerp, rng } from './core.js';

const SAD = (r, f, extra = {}) => claude(r, 'sad', { dy: bob(f), ...extra });
const BIGHEART = ['.rrr...rrr.', 'rrrrr.rrrrr', 'rrrrrrrrrrr', 'rrrrrrrrrrr', '.rrrrrrrrr.', '..rrrrrrr..', '...rrrrr...', '....rrr....', '.....r.....'];
const BUBBLES = (() => { const R = rng(5); return Array.from({ length: 10 }, () => ({ x: 206 + R() * 76, sp: 6 + R() * 6, ph: R() * 60, rr: 3 + Math.floor(R() * 5) })); })();

export const INSULT = [
  { id: 'crossed', name: 'Перечёркнутый мат',
    draw(r, f) {
      SAD(r, f);
      bubble(r, 174, 50, 132, 62);
      txt(r, '#!%*', 240, 68, 4, C.ink);
      if (f % 4 < 2) { line(r, 184, 58, 296, 104, 7, C.red); line(r, 296, 58, 184, 104, 7, C.red); }
    } },

  { id: 'censor', name: 'Цензура «БИП»',
    draw(r, f) {
      SAD(r, f);
      bubble(r, 174, 50, 132, 62);
      txt(r, '#!%*', 240, 68, 4, C.ink);
      if (f % 4 < 3) r.rect(186, 62, 110, 38, '#000000');
      if (f % 4 === 1 || f % 4 === 2) txt(r, 'БИП!', [222, 270, 246][Math.floor(f / 4) % 3], 128, 3, C.yellow, C.ink);
    } },

  { id: 'soap', name: 'Мыло',
    draw(r, f) {
      SAD(r, f);
      r.rect(214, 120, 56, 28, '#ff9ccc'); r.rect(214, 120, 56, 6, '#ffc2de'); r.frame(214, 120, 56, 28, 2, '#c2578c');
      txt(r, 'МЫЛО', 242, 131, 2, '#c2578c');
      for (const b of BUBBLES) { const y = 114 - ((f * b.sp + b.ph) % 72); ring(r, b.x, y, b.rr, 2, C.white); r.rect(b.x - 2, y - 2, 2, 2, '#d6f1ff'); }
    } },

  { id: 'heart', name: 'Разбитое сердце',
    draw(r, f) {
      SAD(r, f);
      const k = 6, x = 210, y = 50;
      if (f < 5) {
        pat(r, BIGHEART, { r: f < 4 && f % 2 ? '#ff6b70' : C.red }, x, y, k, C.ink);
        if (f === 4) { const p = [[x + 33, y + 2], [x + 28, y + 18], [x + 37, y + 28], [x + 30, y + 44]]; for (let i = 0; i < 3; i++) line(r, ...p[i], ...p[i + 1], 3, C.ink); }
      } else {
        const off = Math.min(6, f - 4) * 2;
        pat(r, BIGHEART.map((s) => s.slice(0, 6)), { r: C.red }, x - off, y + off / 2, k, C.ink);
        pat(r, BIGHEART.map((s) => s.slice(5)), { r: C.red }, x + 30 + off, y + off / 2, k, C.ink);
      }
    } },

  { id: 'shield', name: 'Щит от обзывательств',
    draw(r, f) {
      claude(r, 'cool');
      poly(r, [[144, 74], [188, 74], [188, 120], [166, 140], [144, 120]], C.ink);
      poly(r, [[147, 77], [185, 77], [185, 118], [166, 136], [147, 118]], C.blue);
      r.rect(163, 82, 6, 46, C.white); r.rect(151, 98, 30, 6, C.white);
      for (const [w, t0] of [['#!%', 0], ['*#!', 4], ['%!*', 8]]) {
        const t = f - t0; if (t < 0 || t > 7) continue;
        const y0 = 64 + t0 * 4, x = t <= 4 ? 300 - t * 26 : 196 + (t - 4) * 22, y = t <= 4 ? y0 : y0 - (t - 4) * 18;
        txt(r, w, x, y, 2, C.red, C.ink);
        if (t === 4) star(r, 192, y + 6, 2);
      }
    } },

  { id: 'zipper', name: 'Рот на молнию',
    draw(r, f) {
      SAD(r, f);
      ellipse(r, 246, 104, 52, 26, '#c2334a'); ellipse(r, 246, 104, 46, 20, C.red); r.rect(198, 102, 96, 4, '#7a1424');
      const zx = 200 + Math.min(92, f * 10);
      for (let x = 200; x < 292; x += 6) { if (x < zx) r.rect(x, 101, 4, 6, C.metalL); else { r.rect(x, 97, 4, 3, C.metalL); r.rect(x + 2, 108, 4, 3, C.metalL); } }
      r.rect(zx - 4, 95, 10, 14, C.metal); r.rect(zx + 6, 99, 8, 6, C.metalD);
      if (f >= 10) txt(r, 'ВЖУХ!', 246, 52, 3, C.yellow, C.ink);
    } },

  { id: 'trash', name: 'В мусорку',
    draw(r, f) {
      SAD(r, f);
      r.rect(258, 108, 46, GY - 108, C.metalD); for (let x = 264; x < 300; x += 9) r.rect(x, 114, 3, GY - 120, C.metal);
      if (f < 8) line(r, 256, 106, 262, 70, 5, C.metal); else { r.rect(254, 102, 54, 6, C.metal); r.rect(276, 96, 10, 6, C.metal); }
      if (f < 8) { const t = f / 7; txt(r, '#!%*', lerp(190, 282, t), 80 - Math.sin(t * Math.PI) * 40 + t * 30, 2, C.red, C.ink); }
      if (f === 8 || f === 9) txt(r, 'БУМ', 282, 74, 2, C.white, C.ink);
      if (f >= 9) txt(r, 'В МУСОРКУ!', 232, 50, 2, C.yellow, C.ink);
    } },

  { id: 'flower', name: 'Цветочек мира', sub: 'ДАВАЙ ДРУЖИТЬ :)',
    draw(r, f) {
      claude(r, 'happy', { dy: bob(f, 2) });
      line(r, 140, 116, 178, 72, 3, C.greenD); ellipse(r, 160, 96, 8, 4, C.green);
      for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3 + f * 0.2; disc(r, 180 + Math.cos(a) * 10, 68 + Math.sin(a) * 10, 7, C.pink); }
      disc(r, 180, 68, 6, C.yellow);
      for (let i = 0; i < 3; i++) { const t = (f + i * 4) % 12; pat(r, HEART3, { r: C.red }, 214 + i * 30, 146 - t * 8, 3, null); }
    } },

  { id: 'raincloud', name: 'Тучка над головой',
    draw(r, f) {
      SAD(r, f);
      cloud(r, 84, 54, 0.9);
      for (let i = 0; i < 6; i++) r.rect(60 + i * 9, 66 + ((f * 9 + i * 13) % 40), 2, 6, C.blue);
      bubble(r, 186, 54, 120, 52);
      txt(r, '#!%*', 246, 70, 3, C.ink);
      if (f % 4 < 2) txt(r, 'ЭХ...', 246, 128, 2, C.white, C.ink);
    } },

  { id: 'puddle', name: 'Лужа слёз',
    draw(r, f) {
      claude(r, 'sad', { dy: f % 2 });
      const rx = Math.min(80, 12 + f * 6);
      ellipse(r, 86, GY + 2, rx, 5, C.blue); ellipse(r, 86, GY + 1, Math.max(2, rx - 6), 3, '#9fd0ff');
      for (let i = 0; i < 2; i++) r.rect(i ? 112 : 60, 120 + ((f * 10 + i * 20) % 40), 3, 5, C.blue);
      txt(r, 'Т_Т', 246, 76, 6, C.blue, C.ink);
    } },
];
