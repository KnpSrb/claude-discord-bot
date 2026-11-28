/**
 * Праздничные гифки событий (тот же движок, что у гифок модерации):
 *  welcome  — новичок на сервере (5 вариантов)
 *  levelup  — новый уровень, o.level (5)
 *  duel     — победа в дуэли (4)
 *  verdict  — приговор суда, o.guilty (4)
 *  birthday — день рождения (5)
 */
import { C, GY, GX, GTOP, claude, guy, pat, line, disc, ring, ellipse, poly, star, twinkle, txt, bob, shake, lerp, rng, bubble, HEART, FLAT, FLAT_MAP } from './core.js';

const NOTE = ['...nn', '...n.', '...n.', '.nnn.', 'nnnn.', '.nn..'];
const PAL = [C.red, C.yellow, C.green, C.blue, C.pink, C.purple, '#ff9f43'];
const smooth = (f, n) => (f === n - 1 ? 60 : 9);

/* ---------- общие детали ---------- */
function confetti(r, f, seed = 1, { x0 = 168, x1 = 312, y0 = 34, y1 = 164, n = 22 } = {}) {
  const R = rng(seed);
  for (let i = 0; i < n; i++) {
    const x = x0 + R() * (x1 - x0), sp = 5 + R() * 6, ph = R() * 200, col = PAL[Math.floor(R() * PAL.length)];
    const y = y0 + ((f * sp + ph) % (y1 - y0));
    const w = (f + i) % 2 ? 4 : 2;
    r.rect(Math.round(x + Math.sin((f + i) * 0.9) * 3), Math.round(y), w, 6 - w, col);
  }
}
function balloon(r, cx, cy, col, letter = null) {
  line(r, cx, cy + 17, cx + 3, cy + 46, 1, C.grayL);
  ellipse(r, cx, cy, 15, 18, C.ink); ellipse(r, cx, cy, 13, 16, col);
  r.rect(cx - 8, cy - 11, 4, 6, C.white);
  r.rect(cx - 2, cy + 16, 5, 3, col);
  if (letter) txt(r, letter, cx + 1, cy - 6, 2, C.white, C.ink);
}
function firework(r, cx, cy, t, col) {
  if (t < 0 || t > 6) return;
  if (t < 2) { r.rect(cx - 1, cy + 44 - t * 22, 3, 8, C.yellow); return; }
  const rad = (t - 1) * 8;
  for (let a = 0; a < 12; a++) {
    const ang = (a * Math.PI) / 6, x = Math.round(cx + Math.cos(ang) * rad), y = Math.round(cy + Math.sin(ang) * rad), s = t > 4 ? 3 : 4;
    r.rect(x - 1, y - 1, s, s, t > 4 ? C.white : col);
    if (t >= 3) r.rect(Math.round(cx + Math.cos(ang + 0.26) * rad * 0.55) - 1, Math.round(cy + Math.sin(ang + 0.26) * rad * 0.55) - 1, 3, 3, t > 4 ? col : C.yellow);
  }
  if (t === 2) disc(r, cx, cy, 4, C.white);
}
const CROWN = ['y..y..y', 'yy.y.yy', 'yyyyyyy', 'yryyyry', 'yyyyyyy'];
const crown = (r, x, y, k = 4) => pat(r, CROWN, { y: C.yellow, r: C.red }, x, y, k, C.ink);
const TROPHY = ['yyyyyyyyy', 'yyyyyyyyy', 'y.yyyyy.y', 'y.yyyyy.y', '.yyyyyyy.', '..yyyyy..', '...yyy...', '....y....', '....y....', '..yyyyy..', '.bbbbbbb.'];
const ARROW = ['....g....', '...ggg...', '..ggggg..', '.ggggggg.', 'ggggggggg', '...ggg...', '...ggg...', '...ggg...', '...ggg...'];
const PIPS = { 1: [[1, 1]], 2: [[0, 0], [2, 2]], 3: [[0, 0], [1, 1], [2, 2]], 4: [[0, 0], [2, 0], [0, 2], [2, 2]], 5: [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]], 6: [[0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2]] };
function die(r, x, y, n, s = 32) {
  r.rect(x + 2, y + 2, s, s, C.ink); r.rect(x, y, s, s, C.white); r.frame(x, y, s, s, 2, C.ink);
  for (const [i, j] of PIPS[n]) r.rect(Math.round(x + ((i + 0.5) * s) / 3) - 2, Math.round(y + ((j + 0.5) * s) / 3) - 2, 5, 5, C.ink);
}
function cake(r, x, y, f, candles = 3) {
  r.rect(x - 16, y + 50, 92, 4, C.grayL);
  r.rect(x - 8, y + 24, 76, 26, '#f3c6a5'); r.rect(x - 8, y + 24, 76, 6, C.pink); r.frame(x - 8, y + 24, 76, 26, 2, C.ink);
  r.rect(x, y, 60, 24, '#f3c6a5'); r.rect(x, y, 60, 7, C.white); r.frame(x, y, 60, 24, 2, C.ink);
  for (let i = 0; i < 5; i++) r.rect(x + 5 + i * 11, y + 7, 4, 3 + (i % 2) * 4, C.white);
  for (let i = 0; i < 6; i++) r.rect(x - 4 + i * 12, y + 36, 4, 4, [C.red, C.blue, C.green][i % 3]);
  for (let i = 0; i < candles; i++) {
    const cx = x + 10 + i * Math.floor(40 / Math.max(1, candles - 1));
    r.rect(cx, y - 14, 5, 14, [C.blue, C.green, C.purple, C.red, C.yellow][i % 5]); r.rect(cx, y - 14, 5, 3, C.white);
    const fl = (f + i) % 2;
    r.rect(cx, y - 23 + fl, 5, 8, C.flame); r.rect(cx + 1, y - 20 + fl, 3, 4, C.flameL);
  }
}
function giftBox(r, x, y, lidUp, col = C.red) {
  r.rect(x, y, 54, 40, col); r.rect(x + 23, y, 8, 40, C.yellow); r.frame(x, y, 54, 40, 2, C.ink);
  const ly = y - 12 - lidUp, lx = x - 4;
  r.rect(lx, ly, 62, 12, col); r.rect(lx + 27, ly, 8, 12, C.yellow); r.frame(lx, ly, 62, 12, 2, C.ink);
  r.rect(lx + 16, ly - 8, 10, 8, C.yellow); r.rect(lx + 36, ly - 8, 10, 8, C.yellow); r.frame(lx + 16, ly - 8, 30, 8, 2, C.ink);
}
const partyHat = (r, cx, top, col = C.purple) => { poly(r, [[cx, top], [cx - 12, top + 26], [cx + 12, top + 26]], C.ink); poly(r, [[cx, top + 3], [cx - 9, top + 24], [cx + 9, top + 24]], col); r.rect(cx - 2, top - 4, 5, 5, C.yellow); r.rect(cx - 6, top + 16, 12, 3, C.yellow); };
const bars = (r, x0, x1, top, bottom) => { for (let x = x0; x <= x1; x += 14) { r.rect(x, top, 5, bottom - top, C.metalD); r.rect(x + 1, top, 2, bottom - top, C.metalL); } r.rect(x0 - 4, top, x1 - x0 + 13, 6, C.metalD); };

/* ============================ 👋 НОВИЧОК ============================ */
export const WELCOME = [
  { id: 'wave', name: 'Машет из двери', mood: 'happy', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood, { dy: bob(f) });
      r.rect(246, 76, 58, GY - 76, C.ink); r.rect(250, 80, 50, GY - 80, '#2b2238');
      const open = Math.min(1, f / 4), w = Math.round(50 * (1 - open * 0.8));
      r.rect(250, 80, w, GY - 80, C.wood); r.frame(250, 80, w, GY - 80, 2, C.woodD); if (w > 14) r.rect(250 + w - 8, 120, 4, 4, C.yellow);
      if (f >= 3) guy(r, Math.max(GX - 10, 262 - (f - 3) * 6), GTOP, { pose: 'stand' });
      bubble(r, 160, 40, 96, 34); txt(r, 'ПРИВЕТ!', 208, 50, 2, C.ink);
      if (f >= 5) confetti(r, f, 3, { x0: 172, x1: 246 });
    } },
  { id: 'cannons', name: 'Конфетти-пушки', mood: 'excited', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood, { dy: bob(f, 4) });
      guy(r, GX, GTOP, { pose: f % 6 < 3 ? 'stand' : 'scared' });
      poly(r, [[176, 160], [190, 132], [200, 138], [188, 164]], C.ink); poly(r, [[179, 158], [191, 136], [197, 140], [186, 161]], C.red);
      poly(r, [[306, 160], [292, 132], [282, 138], [294, 164]], C.ink); poly(r, [[303, 158], [291, 136], [285, 140], [296, 161]], C.blue);
      if (f % 4 === 0) { star(r, 194, 128, 2); star(r, 288, 128, 2); }
      confetti(r, f, 7, { n: 30 });
    } },
  { id: 'carpet', name: 'Красная дорожка', mood: 'cool', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood);
      poly(r, [[150, GY], [312, GY], [312, GY - 14], [190, GY - 14]], C.redD); poly(r, [[156, GY - 2], [312, GY - 2], [312, GY - 12], [192, GY - 12]], C.red);
      for (const x of [184, 300]) { r.rect(x, GY - 44, 5, 44, C.yellowD); disc(r, x + 2, GY - 46, 4, C.yellow); }
      line(r, 189, GY - 38, 300, GY - 38, 2, C.redD);
      guy(r, Math.max(GX - 30, 292 - f * 8), GTOP - 12, { pose: 'stand' });
      for (let i = 0; i < 4; i++) twinkle(r, 180 + i * 34, 44 + (i % 2) * 18, f + i);
    } },
  { id: 'balloons', name: 'Шарики', mood: 'excited', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood, { dy: bob(f) });
      guy(r, GX, GTOP, { pose: 'stand' });
      [[190, C.red], [222, C.yellow], [258, C.blue], [292, C.pink]].forEach(([x, col], i) => balloon(r, x + Math.round(Math.sin((f + i * 3) * 0.5) * 3), 70 - ((f * 3 + i * 9) % 26), col));
    } },
  { id: 'sign', name: 'Табличка «Привет»', mood: 'happy', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood, { dy: bob(f) });
      const y = 52 + bob(f, 4);
      r.rect(240, y + 44, 6, GY - y - 44, C.woodD);
      r.rect(184, y, 120, 46, C.wood); r.frame(184, y, 120, 46, 3, C.woodD); txt(r, 'ПРИВЕТ!', 244, y + 12, 3, C.white, C.woodD);
      for (let i = 0; i < 3; i++) { const t = (f + i * 4) % 12; pat(r, HEART, { r: C.pink }, 190 + i * 40, 150 - t * 8, 2, null); }
    } },
];

/* ============================ ⬆️ НОВЫЙ УРОВЕНЬ ============================ */
const lvl = (c) => String(c.o.level ?? '?');
export const LEVELUP = [
  { id: 'arrow', name: 'Стрелка вверх', mood: 'excited', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood, { dy: bob(f) });
      const y = Math.max(40, 150 - f * 14);
      pat(r, ARROW, { g: C.green }, 214, y, 7, C.ink);
      txt(r, lvl(c), 246, y + 34, 3, C.white, C.greenD);
      for (let i = 0; i < 3; i++) r.rect(226 + i * 18, y + 66 + (f % 2) * 4, 4, 12, C.greenD);
      if (f >= 7) { star(r, 196, 50, 3); star(r, 296, 70, 3); }
    } },
  { id: 'burst', name: 'Вспышка с цифрой', mood: 'party', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood, { dy: bob(f) });
      for (let a = 0; a < 12; a++) { const ang = (a * Math.PI) / 6 + f * 0.12, R1 = 26, R2 = 58 + (a % 2) * 10; line(r, 244 + Math.cos(ang) * R1, 100 + Math.sin(ang) * R1, 244 + Math.cos(ang) * R2, 100 + Math.sin(ang) * R2, 3, a % 2 ? C.yellow : C.flame); }
      disc(r, 244, 100, 26, C.ink); disc(r, 244, 100, 23, C.yellow);
      const s = lvl(c); txt(r, s, 244, s.length > 2 ? 92 : 88, s.length > 2 ? 2 : 3, C.ink);
      txt(r, 'LVL', 244, 50 - (f % 2), 2, C.white, C.ink);
    } },
  { id: 'stairs', name: 'Лестница', mood: 'happy', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood);
      for (let i = 0; i < 5; i++) { r.rect(176 + i * 26, GY - 16 - i * 16, 140 - i * 26, 16 + i * 16, C.grayD); r.rect(176 + i * 26, GY - 16 - i * 16, 26, 3, C.grayL); }
      const step = Math.min(4, Math.floor(f / 2));
      guy(r, 172 + step * 26, GY - 16 - step * 16 - 50 - (f % 2 ? 4 : 0), { pose: 'stand' });
      r.rect(286, 52, 26, 28, C.yellow); r.frame(286, 52, 26, 28, 2, C.ink); txt(r, lvl(c), 299, 58, lvl(c).length > 2 ? 1 : 2, C.ink);
      if (step === 4) { star(r, 280, 46, 3); twinkle(r, 306, 40, f); }
    } },
  { id: 'bar', name: 'Шкала опыта', mood: 'excited', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood, { dy: bob(f) });
      const p = Math.min(1, f / 7);
      r.rect(176, 104, 132, 22, C.ink); r.rect(179, 107, Math.round(126 * p), 16, p >= 1 && f % 2 ? C.yellow : C.green);
      txt(r, 'XP', 186, 84, 2, C.white, C.ink); txt(r, `${Math.round(p * 100)}%`, 290, 84, 2, C.white, C.ink, 'right');
      if (f >= 8) { txt(r, `УРОВЕНЬ ${lvl(c)}`, 242, 50 - (f % 2) * 2, 2, C.yellow, C.ink); star(r, 186, 140, 3); star(r, 298, 140, 3); }
    } },
  { id: 'rocket', name: 'Ракета с цифрой', mood: 'cool', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood);
      const y = 130 - f * 8;
      for (let i = 1; i <= 3; i++) disc(r, 244 + shake(f + i, 2), y + 52 + i * 10, 7 - i, i % 2 ? C.smoke : C.smokeD);
      poly(r, [[244, y - 14], [228, y + 6], [260, y + 6]], C.red);
      r.rect(228, y + 6, 32, 40, C.white); r.frame(228, y + 6, 32, 40, 2, C.ink);
      poly(r, [[228, y + 30], [216, y + 48], [228, y + 46]], C.red); poly(r, [[260, y + 30], [272, y + 48], [260, y + 46]], C.red);
      r.rect(236, y + 46, 16, 6, C.flame);
      txt(r, lvl(c), 244, y + 18, lvl(c).length > 2 ? 1 : 2, C.ink);
    } },
];

/* ============================ ⚔️ ПОБЕДА В ДУЭЛИ ============================ */
export const DUEL = [
  { id: 'dice', name: 'Кубики', mood: 'cool', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood, { dy: bob(f) });
      const rolling = f < 6;
      die(r, 186 + (rolling ? shake(f, 4) : 0), 56 + (rolling ? shake(f + 2, 4) : 0), rolling ? (f % 6) + 1 : 6);
      die(r, 260 + (rolling ? shake(f + 3, 4) : 0), 56 + (rolling ? shake(f + 1, 4) : 0), rolling ? ((f + 3) % 6) + 1 : 2);
      guy(r, GX, GTOP + 6, { pose: 'stand' });
      if (!rolling) { crown(r, GX + 4, GTOP - 18 + bob(f, 2), 4); twinkle(r, GX - 10, GTOP, f); txt(r, '6:2', 239, 66, 2, C.yellow, C.ink); }
    } },
  { id: 'swords', name: 'Скрещённые мечи', mood: 'shocked', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood, { k: 4, x: 8, y: 60 });
      const hit = f >= 3 && f <= 6;
      guy(r, 180, GTOP, { pose: 'stand' });
      if (f < 7) guy(r, 262, GTOP, { pose: 'stand' }); else pat(r, FLAT, FLAT_MAP, 254, GY - 16, 4, C.ink);
      if (f < 7) { line(r, 214, 130, hit ? 240 : 226, hit ? 96 : 92, 3, C.metalL); line(r, 262, 130, hit ? 236 : 250, hit ? 96 : 92, 3, C.metalL); }
      else line(r, 214, 130, 222, 70, 3, C.metalL);
      if (hit && f % 2) star(r, 238, 94, 3);
      if (f >= 7) crown(r, 184, GTOP - 22, 4);
    } },
  { id: 'trophy', name: 'Кубок', mood: 'party', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood, { dy: bob(f) });
      guy(r, GX, GTOP, { pose: 'stand' });
      const y = Math.min(GTOP - 72, 30 + f * 8);
      pat(r, TROPHY, { y: C.yellow, b: C.woodD }, GX - 4, y, 5, C.ink);
      if (f >= 6) { twinkle(r, GX - 16, y + 10, f); twinkle(r, GX + 50, y + 24, f + 2); confetti(r, f, 11, { n: 14 }); }
    } },
  { id: 'podium', name: 'Пьедестал', mood: 'excited', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood, { k: 5, x: 4, y: 60 });
      r.rect(206, GY - 44, 50, 44, C.yellow); r.frame(206, GY - 44, 50, 44, 2, C.ink); txt(r, '1', 231, GY - 34, 3, C.ink);
      r.rect(258, GY - 26, 46, 26, C.grayL); r.frame(258, GY - 26, 46, 26, 2, C.ink); txt(r, '2', 281, GY - 20, 2, C.ink);
      guy(r, 214, GY - 44 - 50 - (f % 4 < 2 ? 6 : 0), { pose: 'stand' });
      guy(r, 266, GY - 26 - 50, { pose: 'sad' });
      crown(r, 218, GY - 118 - (f % 4 < 2 ? 6 : 0), 4);
      confetti(r, f, 13, { x0: 180, n: 16 });
    } },
];

/* ============================ ⚖️ ПРИГОВОР ============================ */
const guilty = (c) => c.o.guilty !== false;
export const VERDICT = [
  { id: 'gavel', name: 'Молоток судьи', delay: smooth,
    draw(r, f, c) {
      claude(r, guilty(c) ? 'angry' : 'happy', { x: 176, y: 34, k: 5 });
      r.rect(176, 108, 136, GY - 108, C.woodD); r.rect(180, 112, 128, GY - 116, C.wood); r.rect(176, 108, 136, 4, '#c08a55');
      r.rect(214, 124, 56, 18, '#d4af37'); txt(r, 'СУД', 242, 128, 2, C.ink);
      if ([2, 5, 8].includes(f)) { r.rect(276, 86, 26, 14, '#5a3519'); line(r, 289, 86, 302, 62, 4, C.wood); star(r, 290, 100, 3); txt(r, 'БАМ!', 246, 56, 2, C.yellow, C.ink); }
      else { r.rect(262, 58, 26, 14, '#5a3519'); line(r, 275, 72, 296, 92, 4, C.wood); }
      if (guilty(c)) guy(r, 40, GTOP, { pose: f >= 8 ? 'sad' : 'scared' });
      else { guy(r, 40, GTOP - (f >= 8 && f % 2 ? 10 : 0), { pose: 'stand' }); if (f >= 8) { twinkle(r, 30, GTOP, f); twinkle(r, 84, GTOP + 10, f + 1); } }
    } },
  { id: 'scales', name: 'Весы правосудия', delay: smooth,
    draw(r, f, c) {
      claude(r, 'thinking', { dy: bob(f) });
      const cx = 244, top = 50;
      const tilt = guilty(c) ? (f < 6 ? Math.sin(f * 1.4) * 0.8 : 1) : (f < 6 ? Math.sin(f * 1.4) * 0.8 : 0);
      r.rect(cx - 2, top, 5, 104, C.yellowD); r.rect(cx - 24, top + 102, 53, 8, C.yellowD); disc(r, cx, top, 5, C.yellow);
      const dy = Math.round(tilt * 16);
      line(r, cx - 46, top + 6 - dy, cx + 46, top + 6 + dy, 3, C.yellow);
      for (const [x, d] of [[cx - 46, -dy], [cx + 46, dy]]) { line(r, x, top + 6 + d, x - 12, top + 34 + d, 1, C.yellowD); line(r, x, top + 6 + d, x + 12, top + 34 + d, 1, C.yellowD); r.rect(x - 16, top + 34 + d, 32, 5, C.yellow); }
      if (f >= 6) txt(r, guilty(c) ? 'ВИНОВЕН' : 'НЕВИНОВЕН', cx, 162 - 12, 2, guilty(c) ? C.red : C.green, C.ink);
    } },
  { id: 'stamp', name: 'Печать', delay: smooth,
    draw(r, f, c) {
      claude(r, guilty(c) ? 'angry' : 'happy');
      r.rect(184, 60, 120, 96, C.white); r.frame(184, 60, 120, 96, 2, C.grayL);
      for (let i = 0; i < 6; i++) r.rect(194, 70 + i * 12, i === 5 ? 60 : 100, 3, C.grayL);
      const col = guilty(c) ? C.red : C.greenD;
      if (f < 5) { const y = 20 + f * 14; r.rect(226, y, 36, 14, C.woodD); r.rect(240, y - 22, 8, 22, C.wood); disc(r, 244, y - 24, 7, C.wood); }
      else { r.frame(192, 90, 104, 30, 3, col); txt(r, guilty(c) ? 'ВИНОВЕН' : 'ОПРАВДАН', 244, 98, 2, col); if (f === 5) { star(r, 196, 86, 2); star(r, 292, 124, 2); } }
    } },
  { id: 'bars', name: 'Решётка', delay: smooth,
    draw(r, f, c) {
      claude(r, guilty(c) ? 'cool' : 'happy');
      if (guilty(c)) {
        guy(r, GX, GTOP, { pose: f >= 6 ? 'sad' : 'scared' });
        const top = Math.min(54, -100 + f * 32);
        bars(r, 196, 290, top, Math.min(GY, top + 110));
      } else {
        const top = Math.max(-120, 54 - f * 22);
        bars(r, 196, 290, top, top + 110);
        guy(r, GX, GTOP - (f >= 5 && f % 2 ? 12 : 0), { pose: 'stand' });
        if (f >= 5) { twinkle(r, GX - 14, GTOP, f); twinkle(r, GX + 44, GTOP + 12, f + 1); }
      }
    } },
];

/* ============================ 🎂 ДЕНЬ РОЖДЕНИЯ ============================ */
export const BIRTHDAY = [
  { id: 'cake', name: 'Торт со свечами', mood: 'party', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood, { dy: bob(f) });
      cake(r, 212, 98, f, 3);
      confetti(r, f, 17, { y1: 96, n: 16 });
    } },
  { id: 'balloons', name: 'Шарики «С ДР»', mood: 'happy', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood, { dy: bob(f) });
      ['С', 'Д', 'Р', '!'].forEach((ch, i) => balloon(r, 188 + i * 36 + Math.round(Math.sin((f + i * 2) * 0.6) * 3), 76 - ((f * 2 + i * 7) % 18), PAL[i], ch));
    } },
  { id: 'gift', name: 'Подарок', mood: 'excited', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood, { dy: bob(f) });
      const open = f >= 5 ? Math.min(30, (f - 4) * 10) : 0;
      giftBox(r, 216, 120, open, C.purple);
      if (f >= 5) for (let i = 0; i < 6; i++) { const t = f - 5, ang = -Math.PI / 2 + (i - 2.5) * 0.45; star(r, 243 + Math.cos(ang) * t * 12, 104 + Math.sin(ang) * t * 12, 2, PAL[i % PAL.length]); }
      if (f >= 5) twinkle(r, 300, 60, f);
    } },
  { id: 'fireworks', name: 'Салют', mood: 'party', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood, { dy: bob(f) });
      firework(r, 210, 70, f, C.red); firework(r, 270, 56, f - 3, C.blue); firework(r, 240, 96, f - 6, C.yellow); firework(r, 296, 90, f - 5, C.green);
    } },
  { id: 'hat', name: 'Колпак и дудка', mood: 'party', delay: smooth,
    draw(r, f, c) {
      claude(r, c.mood, { dy: bob(f) });
      guy(r, GX, GTOP, { pose: 'stand' });
      partyHat(r, GX + 17, GTOP - 26 + bob(f, 2));
      const len = f % 4 < 2 ? 36 : 12;
      r.rect(146, 112, len, 6, C.pink); r.rect(146 + len, 110, 6, 10, C.yellow);
      for (let i = 0; i < 3; i++) { const t = (f + i * 4) % 12; pat(r, NOTE, { n: PAL[i] }, 190 + i * 14, 92 - t * 5, 2, C.ink); }
      confetti(r, f, 19, { x0: 230, n: 12 });
    } },
];
