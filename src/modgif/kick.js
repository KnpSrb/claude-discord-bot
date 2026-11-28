/** «Выкинули из войса» — 12 вариантов анимации */
import { C, GY, WD, GX, GTOP, GUY, GUY_MAP, claude, guy, pat, line, disc, ellipse, poly, dome, star, twinkle, smoke, streaks, txt, clamp, lerp, rng } from './core.js';

const bye = (r, f, from = 9, x = 262, y = 62) => { if (f >= from) txt(r, 'ПОКА!', x, y, 2, C.grayL, C.ink); };
const fast = (f, n) => (f === n - 1 ? 90 : f < 2 ? 14 : 7);

const ROCKET = ['....r....', '...rrr...', '..rrrrr..', '..wwwww..', '.wwwwwww.', '.wwwwwww.', '.wwwwwww.', '.wwwwwww.', '.wwwwwww.',
  '.wwrrrww.', '.wwwwwww.', '.wwwwwww.', 'rwwwwwwwr', 'rrwwwwwrr', 'rr.ggg.rr', 'r..ggg..r'];
const RMAP = { r: C.red, w: '#f4f4f4', g: C.metalD };
const PCOL = ['#2a0a4a', '#5b3aa8', '#a77bff', '#d9c2ff', '#7a4fd0'];

export const KICK = [
  { id: 'boot', name: 'Пинок', delay: fast,
    draw(r, f) {
      const lunge = f === 2 || f === 3 ? 14 : f < 2 ? -4 * f : 0;
      claude(r, 'angry', { dx: lunge });
      if (f < 3) guy(r, 172, GTOP);
      else if (f < 11) { const t = f - 2, x = 172 + t * 22, y = GTOP - t * 16 + t * t; streaks(r, x, y + 10); guy(r, x, y, { rotN: t }); }
      if (f === 3 || f === 4) star(r, 186, GY - 44, 5);
      bye(r, f, 10);
    } },

  { id: 'catapult', name: 'Катапульта', delay: fast,
    draw(r, f) {
      claude(r, 'angry', { dx: f === 1 ? 10 : 0 });
      const px = 236, py = GY - 22;
      r.rect(194, GY - 14, 88, 8, C.woodD); r.rect(194, GY - 14, 88, 2, C.wood);
      line(r, px, GY - 8, px, py, 6, C.woodD);
      for (const wx of [206, 268]) { disc(r, wx, GY - 4, 7, C.ink); disc(r, wx, GY - 4, 4, C.woodD); }
      const ang = ([200, 200, 150, 100][f] ?? 98) * Math.PI / 180, L = 54;
      const ex = px + L * Math.cos(ang), ey = py - L * Math.sin(ang);
      line(r, px, py, ex, ey, 5, C.wood); r.rect(ex - 8, ey - 6, 16, 8, C.woodD); disc(r, px, py, 4, C.metalD);
      if (f < 3) guy(r, ex - 10, ey - 30, { k: 3, pose: f === 2 ? 'scared' : 'stand' });
      else if (f < 10) { const t = f - 2, k = Math.max(1, 4 - Math.floor(t / 2)); guy(r, ex + t * 20, ey - 26 - t * 18 + t * t, { k, rotN: t }); }
      if (f >= 9) twinkle(r, 296, 46, f);
      bye(r, f, 9);
    } },

  { id: 'trapdoor', name: 'Люк в полу', delay: fast,
    draw(r, f) {
      claude(r, 'angry');
      r.rect(148, GY - 12, 14, 12, C.metalD); r.rect(148, GY - 12, 14, 2, C.metal);
      const pulled = f >= 2, lx = pulled ? 170 : 142;
      line(r, 155, GY - 12, lx, GY - 36, 3, C.metal); disc(r, lx, GY - 36, 4, C.red);
      const open = f >= 3 && f <= 9, hx = 204, hw = 60, hd = 30;
      if (open) { r.rect(hx, GY, hw, hd, '#000000'); r.rect(hx - 2, GY, 4, 24, C.woodD); r.rect(hx + hw - 2, GY, 4, 24, C.woodD); }
      if (f < 3) guy(r, GX + 2, GTOP);
      else if (f < 8) guy(r, GX + 2, GTOP + [6, 22, 42, 66, 92][f - 3], { pose: 'scared', clipY: GY + hd });
      if (!open) { r.rect(hx, GY - 2, hw, 5, C.wood); r.rect(hx, GY - 2, hw, 1, C.woodD); r.rect(hx + 4, GY - 1, 6, 3, C.metal); r.rect(hx + hw - 10, GY - 1, 6, 3, C.metal); }
      if (f === 2) txt(r, 'ЩЕЛК', 200, 110, 2, C.white, C.ink);
      if (f >= 4 && f <= 8) txt(r, 'ААА!', 234, 70 + (f - 4) * 4, 2, C.white, C.ink);
      bye(r, f, 10);
    } },

  { id: 'rocket', name: 'Ракета', delay: fast,
    draw(r, f) {
      claude(r, 'angry', { dx: f === 2 ? 8 : 0 });
      const k = 4, w = 9 * k, h = 16 * k, x = 226, t = Math.max(0, f - 3);
      const y = GY - h - (7 * t * t + 6 * t);
      if (f >= 2) for (let i = 1; i <= Math.min(t + 1, 5); i++) { const tt = Math.max(0, t - i); smoke(r, x + w / 2 + (i % 2 ? 10 : -10), Math.min(GY - 6, GY - (7 * tt * tt + 6 * tt) + 6), Math.max(0.5, 1.2 - i * 0.15)); }
      if (f >= 3) { const fl = 14 + (f % 2) * 8; poly(r, [[x + 10, y + h], [x + w - 10, y + h], [x + w / 2, y + h + fl]], C.flame); poly(r, [[x + 14, y + h], [x + w - 14, y + h], [x + w / 2, y + h + fl * 0.6]], C.flameL); }
      else if (f >= 1) star(r, x + w / 2, GY - 4, 2);
      if (y > -h) {
        pat(r, ROCKET, RMAP, x, y, k, C.ink);
        disc(r, x + w / 2, y + 28, 9, C.ink); disc(r, x + w / 2, y + 28, 7, C.glass); disc(r, x + w / 2, y + 29, 4, C.grayL);
        r.rect(x + w / 2 - 3, y + 27, 2, 2, C.ink); r.rect(x + w / 2 + 1, y + 27, 2, 2, C.ink);
      }
      if (f >= 8) twinkle(r, 244, 48, f);
      bye(r, f, 9);
    } },

  { id: 'door', name: 'За дверь', delay: (f, n) => (f === n - 1 ? 90 : f === 7 ? 16 : 8),
    draw(r, f) {
      claude(r, 'angry', { dx: f >= 1 && f <= 3 ? 12 : 0 });
      const x0 = 258, y0 = GY - 80, w = 46, h = 80, closed = f >= 7;
      r.rect(x0 - 4, y0 - 4, w + 8, h + 4, C.woodD);
      r.rect(x0, y0, w, h, closed ? C.wood : '#050507');
      if (closed) { r.rect(x0 + 4, y0 + 6, w - 8, 28, '#c08a55'); r.rect(x0 + 4, y0 + 40, w - 8, 34, '#c08a55'); disc(r, x0 + w - 8, y0 + 44, 3, C.yellow); txt(r, 'ВОН', x0 + w / 2, y0 + 14, 2, C.ink); }
      else r.rect(x0 + w, y0, 8, h, C.wood);
      if (f <= 5) guy(r, [176, 186, 204, 226, 248, 264][f], 0, { pose: f >= 2 ? 'scared' : 'stand', rotN: f >= 4 ? 1 : 0, onGround: true });
      if (f === 7 || f === 8) { txt(r, 'БАМ!', 206, 58, 4, C.red, C.ink); star(r, x0 - 8, y0 + 20, 3); }
      bye(r, f, 9, 204, 110);
    } },

  { id: 'portal', name: 'Портал', delay: (f, n) => (f === n - 1 ? 90 : 9),
    draw(r, f) {
      claude(r, 'angry', { dx: f === 2 || f === 3 ? 6 : 0 });
      const cx = 250, cy = 104, sc = [0.3, 0.6, 1, 1, 1, 1, 1, 1, 1, 1, 0.5, 0.15][f];
      for (let i = 0; i < 5; i++) { const R = Math.round((36 - i * 7) * sc); if (R > 1) ellipse(r, cx, cy, R, Math.round(R * 1.25), PCOL[(i + f) % 5]); }
      if (f < 4) guy(r, 170, GTOP, { pose: 'scared' });
      else if (f < 10) { const t = (f - 3) / 6, k = Math.max(1, Math.round(5 - t * 4)); guy(r, lerp(170, cx - 3, t), lerp(GTOP, cy - 6, t), { k, rotN: f }); }
      if (f >= 10) twinkle(r, cx, cy, f);
      bye(r, f, 10);
    } },

  { id: 'pixels', name: 'Рассыпался на пиксели', delay: (f, n) => (f === n - 1 ? 90 : 8),
    draw(r, f) {
      claude(r, 'angry');
      if (f >= 1 && f <= 3) { line(r, 142, 112, GX, GTOP + 20, 3, C.yellow); star(r, GX, GTOP + 20, 2); }
      if (f < 2) { guy(r, GX, GTOP); return void bye(r, f, 10); }
      const R = rng(77), k = 5, p = clamp((f - 2) / 7, 0, 1.3);
      GUY.stand.forEach((row, j) => [...row].forEach((ch, i) => {
        const col = GUY_MAP[ch]; if (!col) return;
        const th = R(), vx = 1 + R() * 3, vy = -(1 + R() * 3);
        if (p < th) return void r.rect(GX + i * k, GTOP + j * k, k, k, col);
        const d = (p - th) * 40; if (d > 70) return;
        const s = Math.max(1, k - Math.floor(d / 14));
        r.rect(GX + i * k + vx * d, GTOP + j * k + vy * d, s, s, (i + j) % 3 ? col : C.white);
      }));
      bye(r, f, 10);
    } },

  { id: 'cannon', name: 'Пушка', delay: fast,
    draw(r, f) {
      claude(r, 'angry');
      const bx0 = 192, by0 = GY - 26, bx1 = 244, by1 = GY - 66, rec = f === 3 ? -4 : 0;
      line(r, bx0 + rec, by0 - rec, bx1 + rec, by1 - rec, 20, '#2b2d31'); line(r, bx0 + 2 + rec, by0 - 6, bx1 + 2 + rec, by1 - 6, 4, C.grayD);
      disc(r, bx1 + rec, by1 - rec, 11, '#1b1c20');
      disc(r, 200, GY - 12, 13, C.woodD); disc(r, 200, GY - 12, 9, C.wood); line(r, 188, GY - 12, 212, GY - 12, 2, C.woodD); line(r, 200, GY - 24, 200, GY, 2, C.woodD); disc(r, 200, GY - 12, 3, C.metalD);
      if (f < 3) { disc(r, bx1, by1 - 5, 7, C.grayL); r.rect(bx1 - 4, by1 - 7, 2, 2, C.ink); r.rect(bx1 + 2, by1 - 7, 2, 2, C.ink); if (f % 2 === 0) star(r, bx0 - 10, by0 + 8, 2); }
      if (f === 3) { smoke(r, bx1 + 14, by1 - 8, 1.6); star(r, bx1 + 8, by1 - 4, 5); txt(r, 'БУМ!', 270, 48, 4, C.yellow, C.redD); }
      if (f >= 4 && f < 11) { const t = f - 3, x = bx1 + t * 22, y = by1 - 20 - t * 16 + t * t * 1.5; streaks(r, x, y + 8); guy(r, x, y, { rotN: t, k: 4 }); if (t < 3) smoke(r, bx1 + 10, by1 - 6, 1.2 - t * 0.3); }
      bye(r, f, 10);
    } },

  { id: 'bat', name: 'Хоум-ран', delay: fast,
    draw(r, f) {
      claude(r, 'angry');
      const ends = [[112, 66], [108, 64], [150, 60], [192, 100], [186, 140]];
      const [ex, ey] = ends[Math.min(f, 4)];
      line(r, 140, 116, ex, ey, 7, C.woodD); line(r, 140 + (ex - 140) * 0.45, 116 + (ey - 116) * 0.45, ex, ey, 9, C.wood);
      if (f < 3) guy(r, 180, 0, { pose: 'scared', k: 4, onGround: true });
      if (f === 3) { star(r, 190, 112, 5); txt(r, 'БАМ!', 250, 56, 3, C.yellow, C.ink); }
      if (f >= 4) { const t = f - 3, k = Math.max(1, 4 - Math.floor(t / 2)), x = 190 + t * 24, y = 100 - t * 14 + t * t * 0.5; if (x < WD - 16 && y > 36) guy(r, x, y, { k, rotN: t }); else twinkle(r, 298, 42, f); }
      if (f >= 7) txt(r, 'ХОУМ-РАН!', 232, 76, 2, f % 2 ? C.yellow : C.white, C.ink);
    } },

  { id: 'eject', name: 'Катапультирование', delay: fast,
    draw(r, f) {
      claude(r, 'angry', { dx: f === 1 ? 8 : 0 });
      r.rect(172, GY - 22, 40, 22, C.metalD); r.rect(172, GY - 22, 40, 3, C.metal); txt(r, 'EJECT', 192, GY - 13, 1, C.yellow);
      const pressed = f >= 2 && f <= 4;
      ellipse(r, 192, GY - 24 + (pressed ? 3 : 0), 12, 6, pressed ? C.redD : C.red);
      if (!pressed) ellipse(r, 188, GY - 27, 4, 2, '#ff8a8a');
      if (f < 3) guy(r, 250, GTOP);
      else if (f < 7) { const y = GTOP - [0, 30, 74, 130][f - 3]; guy(r, 250, y, { pose: 'scared' }); poly(r, [[254, y + 50], [278, y + 50], [266, y + 66 + (f % 2) * 8]], C.flame); poly(r, [[259, y + 50], [273, y + 50], [266, y + 60]], C.flameL); }
      else {
        const t = f - 7, cx = 236 + t * 10, cy = 46 + t * 9;
        dome(r, cx, cy, 24, [C.red, C.white, C.red, C.white, C.red]);
        line(r, cx - 22, cy, cx - 3, cy + 24, 1, C.grayL); line(r, cx + 22, cy, cx + 3, cy + 24, 1, C.grayL);
        guy(r, cx - 7, cy + 22, { k: 2 });
      }
      if (f >= 8) txt(r, 'ПОКА!', 274, 150, 2, C.grayL, C.ink);
    } },

  { id: 'broom', name: 'Метла', delay: (f, n) => (f === n - 1 ? 90 : 8),
    draw(r, f) {
      claude(r, 'angry', { dx: f % 2 ? 4 : 0 });
      const sx = f % 2 ? 214 : 194;
      line(r, 136, 104, sx, GY - 16, 4, C.wood);
      poly(r, [[sx - 8, GY - 18], [sx + 8, GY - 18], [sx + 16, GY], [sx - 12, GY]], C.yellow);
      for (let i = -8; i <= 12; i += 4) line(r, sx + i * 0.5, GY - 16, sx + i, GY - 1, 1, C.yellowD);
      if (f < 10) { const x = 216 + f * 11; guy(r, x, 0, { rotN: Math.floor(f / 2), onGround: true }); smoke(r, x - 4, GY - 6, 0.5); }
      bye(r, f, 9);
    } },

  { id: 'ufo', name: 'НЛО', delay: (f, n) => (f === n - 1 ? 90 : 9),
    draw(r, f) {
      claude(r, 'shocked');
      const ux = f < 8 ? 244 : 244 + (f - 7) * 30, uy = f < 8 ? 54 + (f % 2) : 54 - (f - 7) * 8;
      if (f >= 1 && f <= 7) poly(r, [[ux - 10, uy + 8], [ux + 10, uy + 8], [ux + 34, GY], [ux - 34, GY]], f % 2 ? '#d7ffb0' : '#c4f29a');
      if (f < 2) guy(r, ux - 17, GTOP);
      else if (f < 8) { const p = (f - 1) / 6, k = Math.max(2, Math.round(5 - p * 3)); guy(r, ux - 3.5 * k, lerp(GTOP, uy, p), { k, pose: 'scared', rotN: f % 4 === 3 ? 1 : 0 }); }
      ellipse(r, ux, uy - 6, 14, 10, C.glass); ellipse(r, ux, uy + 2, 38, 9, C.metal); ellipse(r, ux, uy, 38, 5, C.metalL);
      for (let i = 0; i < 5; i++) disc(r, ux - 28 + i * 14, uy + 4, 2, (i + f) % 2 ? C.yellow : C.green);
      if (f >= 8) for (let i = 0; i < 3; i++) r.rect(ux - 60 - i * 8, uy - 6 + i * 6, 18, 2, C.streak);
      bye(r, f, 9, 200, 110);
    } },
];
