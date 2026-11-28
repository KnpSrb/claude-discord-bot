/** «Бан» — 11 вариантов анимации */
import { C, GY, WD, GX, GTOP, GUY, GUY_MAP, FLAT, FLAT_MAP, HAMMER, HAMMER_MAP, claude, guy, pat, patXY, line, disc, ellipse, ellipseRing, poly, star, smoke, cloud, iris, txt, lerp } from './core.js';

const BAN = (r, x = 250, y = 48, k = 5) => txt(r, 'БАН!', x, y, k, C.red, C.redD);
const slow = (f, n) => (f === n - 1 ? 100 : f < 3 ? 9 : 11);
const ANVIL = ['aaaaaaaaaaaaaa', 'aaaaaaaaaaaaaa', '....aaaaaaaa..', '.....aaaaaa...', '.....aaaaaa...', '....aaaaaaaa..', '...aaaaaaaaaa.', '...aaaaaaaaaa.'];
const CHAR = { h: '#2a2a2e', e: C.white, b: '#1c1c20', o: C.white };

export const BAN_SCENES = [
  { id: 'hammer', name: 'Молоток', delay: slow,
    draw(r, f) {
      const gx = 210, hx = gx + 17 - 24, sh = f === 3 ? 4 : f === 4 ? -3 : 0;
      claude(r, 'angry', { dx: sh });
      if (f < 3) { guy(r, gx + sh, GTOP); pat(r, HAMMER, HAMMER_MAP, hx, [34, 58, 82][f], 4, C.ink); return; }
      const lift = f >= 6 ? 16 : 0;
      pat(r, FLAT, FLAT_MAP, gx - 9 + sh, GY - 16, 4, C.ink);
      pat(r, HAMMER, HAMMER_MAP, hx + sh, GY - 64 - lift, 4, C.ink);
      if (f < 6) { star(r, gx - 34, GY - 40, 4); star(r, gx + 46, GY - 44, 4); } else star(r, f % 2 ? gx - 6 : gx + 34, GY - 30, 2);
      if (f % 2 === 1 || f >= 9) BAN(r, 248, 46);
    } },

  { id: 'court', name: 'Суд', delay: slow,
    draw(r, f) {
      claude(r, 'angry', { x: 176, y: 34, k: 5 });
      r.rect(176, 108, 136, GY - 108, C.woodD); r.rect(180, 112, 128, GY - 116, C.wood); r.rect(176, 108, 136, 4, '#c08a55');
      r.rect(214, 124, 56, 18, '#d4af37'); txt(r, 'СУД', 242, 128, 2, C.ink);
      r.rect(278, 100, 26, 8, '#5a3519');
      if ([2, 5, 8].includes(f)) { r.rect(276, 86, 26, 14, '#5a3519'); line(r, 289, 86, 302, 62, 4, C.wood); star(r, 290, 100, 3); txt(r, 'БАМ!', 246, 56, 2, C.yellow, C.ink); }
      else { r.rect(262, 58, 26, 14, '#5a3519'); line(r, 275, 72, 296, 92, 4, C.wood); }
      guy(r, 40, GTOP, { pose: f >= 8 ? 'sad' : 'scared' });
      if (f >= 9) BAN(r, 92, 52);
    } },

  { id: 'cage', name: 'Клетка', delay: slow,
    draw(r, f) {
      claude(r, 'angry');
      guy(r, GX, GTOP, { pose: f >= 5 ? 'sad' : 'scared' });
      const x0 = 196, w = 72, h = 78, y0 = [-60, -10, 40, 86, 80, 86][Math.min(f, 5)];
      r.rect(x0, y0, w, 6, C.metalD); r.rect(x0, y0, w, 2, C.metal);
      for (let i = 0; i <= 6; i++) { r.rect(x0 + 2 + i * 11, y0 + 6, 4, h - 6, C.metal); r.rect(x0 + 2 + i * 11, y0 + 6, 1, h - 6, C.metalL); }
      r.rect(x0, y0 + h - 4, w, 4, C.metalD);
      if (f === 3) { smoke(r, x0 - 6, GY - 4, 0.8); smoke(r, x0 + w + 6, GY - 4, 0.8); }
      if (f >= 5) { r.rect(x0 + 14, y0 + 48, 44, 18, C.red); r.rect(x0 + 14, y0 + 48, 44, 2, '#ff8a8a'); txt(r, 'БАН', x0 + 36, y0 + 51, 2, C.white); }
    } },

  { id: 'lightning', name: 'Молния', delay: (f, n) => (f === n - 1 ? 100 : f === 3 ? 14 : 10),
    draw(r, f) {
      claude(r, 'angry');
      cloud(r, 244, 50, Math.min(1, 0.5 + f * 0.25));
      if (f === 3 || f === 4) {
        const p = [[244, 62], [234, 80], [248, 84], [230, 104], [244, 106], [232, GTOP + 6]];
        for (let i = 0; i < p.length - 1; i++) { line(r, ...p[i], ...p[i + 1], 6, C.yellow); line(r, ...p[i], ...p[i + 1], 2, C.white); }
        star(r, 232, GTOP + 8, 4);
      }
      if (f < 3) guy(r, GX, GTOP, { pose: 'scared' });
      else if (f < 7) guy(r, GX, GTOP, { map: CHAR });
      if (f >= 6) { ellipse(r, GX + 17, GY - 5, 22, 7, '#2a2a2e'); ellipse(r, GX + 17, GY - 9, 13, 5, '#3a3a40'); }
      if (f >= 4) smoke(r, GX + 17 + (f % 2) * 4, GTOP - 12 - (f - 4) * 6, 0.7);
      if (f >= 7 && f % 2) BAN(r, 250, 72);
    } },

  { id: 'stamp', name: 'Печать', delay: slow,
    draw(r, f) {
      claude(r, 'angry');
      const sx = 206, sw = 64, ys = [16, 48, 80, 104, 104, 104, 60][f] ?? 28;
      if (f < 3) guy(r, GX + 4, GTOP, { pose: 'scared' });
      if (f >= 6) { r.frame(sx, GY - 42, sw, 36, 4, C.red); txt(r, 'БАН', sx + sw / 2, GY - 35, 3, C.red); }
      r.rect(sx, ys + 40, sw, 14, '#5a1a1d'); r.rect(sx + 2, ys + 52, sw - 4, 6, C.red);
      r.rect(sx + sw / 2 - 5, ys + 18, 10, 22, C.woodD); disc(r, sx + sw / 2, ys + 14, 12, C.wood); disc(r, sx + sw / 2 - 3, ys + 10, 4, '#d9a066');
      if (f === 3) { star(r, sx - 8, GY - 10, 3); star(r, sx + sw + 8, GY - 10, 3); }
    } },

  { id: 'anvil', name: 'Наковальня', delay: slow,
    draw(r, f) {
      claude(r, 'angry');
      const k = 4, ax = 202, ay = [-36, 4, 52, 120][Math.min(f, 3)];
      if (f < 3) { guy(r, GX, GTOP, { pose: 'scared' }); for (let i = 0; i < 3; i++) r.rect(ax + 14 + i * 12, ay - 24, 2, 16, C.grayL); }
      else pat(r, FLAT, FLAT_MAP, GX - 9, GY - 16, 4, C.ink);
      pat(r, ANVIL, { a: '#3d4048' }, ax, ay, k, C.ink); r.rect(ax, ay, 14 * k, 3, '#6b6f7a');
      if (f === 3 || f === 4) { smoke(r, ax - 8, GY - 4, 0.8); smoke(r, ax + 64, GY - 4, 0.8); }
      if (f >= 5) for (let i = 0; i < 3; i++) { const a = f * 0.9 + i * 2.1; star(r, ax + 28 + Math.cos(a) * 26, ay - 10 + Math.sin(a) * 6, 1); }
      if (f >= 6) BAN(r, 252, 52);
    } },

  { id: 'blackhole', name: 'Чёрная дыра', delay: slow,
    draw(r, f) {
      claude(r, 'angry');
      const cx = 248, cy = 104, sc = [0.3, 0.7, 1, 1, 1, 1, 1, 1, 1, 0.6, 0.25, 0.05][f];
      const cols = ['#ff8a3d', '#a77bff', '#ffd34d', '#5b3aa8'];
      for (let i = 0; i < 4; i++) { const R = Math.round((42 - i * 6) * sc); if (R > 1) ellipse(r, cx, cy, R, Math.round(R * 0.45), cols[(i + f) % 4]); }
      const Rb = Math.round(16 * sc); if (Rb > 1) { disc(r, cx, cy, Rb + 2, C.white); disc(r, cx, cy, Rb, '#000000'); }
      if (f < 3) guy(r, 172, GTOP, { pose: 'scared' });
      else if (f < 9) { const p = (f - 2) / 6; patXY(r, GUY.scared, GUY_MAP, lerp(172, cx - 8, p), lerp(GTOP, cy - 8, p), 5 + p * 5, Math.max(1, 5 - p * 4), C.ink); }
      if (f >= 10) star(r, cx, cy, 2);
      if (f >= 9) BAN(r, 248, 44, 4);
    } },

  { id: 'redcard', name: 'Красная карточка', delay: (f, n) => (f === n - 1 ? 100 : 10),
    draw(r, f) {
      claude(r, 'angry');
      const up = f >= 1, cy = up ? 52 : 80;
      line(r, 136, 112, 152, up ? 88 : 104, 6, C.body);
      r.rect(144, cy, 26, 36, C.white); r.rect(146, cy + 2, 22, 32, f % 2 ? C.red : '#ff5a5f');
      if (f >= 1 && f <= 4) txt(r, 'ФЬЮТЬ!', 222, 50, 2, C.white, C.ink);
      guy(r, Math.min(330, 196 + f * 11), GTOP, { pose: 'sad' });
      if (f >= 5) txt(r, 'УДАЛЕНИЕ!', 236, 74, 2, C.red, C.ink);
    } },

  { id: 'gameover', name: 'Game over', delay: (f, n) => (f === n - 1 ? 120 : f < 4 ? 12 : 10),
    draw(r, f) {
      if (f < 7) { claude(r, 'angry'); guy(r, GX, GTOP, { pose: f >= 4 ? 'scared' : 'stand' }); if (f >= 4) iris(r, GX + 17, GTOP + 25, [70, 36, 14][f - 4]); return; }
      r.rect(3, 3, WD - 6, 230, '#000000');
      txt(r, 'ИГРА ОКОНЧЕНА', 160, 84, 3, C.red, '#3a0000');
      if (f % 2) txt(r, 'ПРОДОЛЖИТЬ? НЕТ', 160, 126, 2, C.white);
    } },

  { id: 'laser', name: 'Лазер из глаз', delay: slow,
    draw(r, f) {
      claude(r, 'cool');
      const tx = GX + 17, ty = GTOP + 18;
      if (f >= 2 && f <= 5) for (const [ex, ey] of [[65, 113], [113, 113]]) { line(r, ex, ey, tx, ty, 4, f % 2 ? '#ff3b3b' : '#ff6b6b'); line(r, ex, ey, tx, ty, 1, '#ffd0d0'); }
      if (f < 3) guy(r, GX, GTOP, { pose: f === 2 ? 'scared' : 'stand' });
      else if (f < 5) guy(r, GX, GTOP, { map: { h: C.white, e: C.red, b: C.white, o: C.red } });
      if (f >= 4) ellipse(r, tx, GY - 3, 14, 4, '#2a2a2e');
      if (f >= 5 && f <= 8) smoke(r, tx, ty + (5 - f) * 4, 1.2 - (f - 5) * 0.2);
      if (f === 2 || f === 3) txt(r, 'ПЬЮ!', 196, 52, 2, C.yellow, C.ink);
      if (f >= 7) BAN(r, 252, 52);
    } },

  { id: 'shockwave', name: 'Ударная волна', delay: slow,
    draw(r, f) {
      claude(r, 'angry', { dx: f === 3 ? 4 : f === 4 ? -3 : 0 });
      const hx = 202;
      if (f < 3) { guy(r, GX, GTOP, { pose: 'scared' }); pat(r, HAMMER, HAMMER_MAP, hx, [-30, 2, 34][f], 5, C.ink); return; }
      pat(r, FLAT, FLAT_MAP, GX - 9, GY - 16, 4, C.ink);
      pat(r, HAMMER, HAMMER_MAP, hx, GY - 76, 5, C.ink);
      if (f <= 8) { const R = (f - 2) * 18; ellipseRing(r, GX + 17, GY, R, Math.round(R / 3), 3, f % 2 ? C.white : C.yellow); }
      if (f <= 7) for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI, d = (f - 2) * 12; r.rect(GX + 17 + Math.cos(a) * d, GY - 6 - Math.sin(a) * d * 0.7, 3, 3, C.grayL); }
      if (f >= 6) BAN(r, 262, 46);
    } },
];
