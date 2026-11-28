/** «Так нельзя» (незаконное) — 10 вариантов анимации */
import { C, GY, claude, line, disc, ring, ellipseRing, poly, dome, octagon, txt, shake, clamp, lerp } from './core.js';

const SHOCK = (r, f) => claude(r, 'shocked', { dx: shake(f) });
function tape(r, x, y, w, h, off, label) {
  r.rect(x, y, w, h, C.yellow);
  for (let yy = y; yy < y + h; yy++) for (let s = x - h - 16 + ((off * 4) % 16); s < x + w; s += 16) {
    const a = Math.max(x, s + (y + h - yy)), b = Math.min(x + w, s + (y + h - yy) + 7);
    if (b > a) r.rect(a, yy, b - a, 1, C.ink);
  }
  r.rect(x, y, w, 2, C.ink); r.rect(x, y + h - 2, w, 2, C.ink);
  if (label) { const cx = x + w / 2; r.rect(cx - 42, y + 3, 84, h - 6, C.yellow); txt(r, label, cx, y + (h - 14) / 2, 2, C.ink); }
}

export const ILLEGAL = [
  { id: 'nosign', name: 'Знак 🚫',
    draw(r, f) {
      SHOCK(r, f);
      const on = f % 2 === 0, R = on ? 11 : 10, cx = 240, cy = 104, k = 4;
      for (let j = -R - 1; j <= R + 1; j++) for (let i = -R - 1; i <= R + 1; i++) {
        const d = Math.hypot(i, j);
        if ((d <= R && d >= R - 2.2) || (d < R - 1.5 && Math.abs(i - j) <= 1)) r.rect(cx + i * k, cy + j * k, k, k, C.red);
        else if (d > R && d < R + 1.5) r.rect(cx + i * k, cy + j * k, k, k, C.redD);
      }
    } },

  { id: 'stop', name: 'Знак СТОП',
    draw(r, f) {
      SHOCK(r, f);
      const cx = 246 + (f % 2 ? 2 : -2), cy = 86;
      r.rect(cx - 3, cy + 30, 6, GY - cy - 30, C.metal);
      octagon(r, cx, cy, 44, C.white); octagon(r, cx, cy, 40, C.red);
      txt(r, 'СТОП', cx, cy - 10, 3, C.white);
    } },

  { id: 'police', name: 'Полицейская мигалка',
    draw(r, f) {
      SHOCK(r, f);
      const red = f % 2 === 0;
      if (red) poly(r, [[204, 74], [224, 74], [196, 150], [176, 150]], '#3a0d14'); else poly(r, [[268, 74], [288, 74], [314, 150], [294, 150]], '#0d1a3a');
      r.rect(190, 52, 112, 4, C.metalD); r.rect(190, 56, 112, 18, '#1b1c20');
      disc(r, 214, 64, 12, red ? '#ff3b3b' : '#5a1a1d'); disc(r, 278, 64, 12, red ? '#1d2f6b' : '#3b82f6');
      txt(r, 'ВИУ-ВИУ!', 246, 100, 2, red ? '#ff6b6b' : '#6ba6ff', C.ink);
      txt(r, 'СТОЯТЬ!', 246, 126, 3, C.white, C.ink);
    } },

  { id: 'tape', name: 'Оградительная лента',
    draw(r, f) {
      SHOCK(r, f);
      tape(r, 168, 62, 146, 22, f, 'НЕЛЬЗЯ');
      tape(r, 168, 118, 146, 22, f + 2, 'НЕЛЬЗЯ');
    } },

  { id: 'barrier', name: 'Шлагбаум',
    draw(r, f) {
      SHOCK(r, f);
      const px = 294;
      r.rect(px - 6, 82, 12, GY - 82, C.white); for (let y = 86; y < GY; y += 16) r.rect(px - 6, y, 12, 8, C.red);
      disc(r, px, 76, 6, f % 2 ? C.red : '#5a1a1d');
      const a = ([88, 66, 40, 14, 0][Math.min(f, 4)] * Math.PI) / 180, L = 126;
      for (let i = 0; i < 8; i++) { const t0 = i / 8, t1 = (i + 1) / 8; line(r, px - L * Math.cos(a) * t0, 96 - L * Math.sin(a) * t0, px - L * Math.cos(a) * t1, 96 - L * Math.sin(a) * t1, 8, i % 2 ? C.red : C.white); }
      disc(r, px, 96, 7, C.metalD);
      if (f >= 4) { r.rect(188, 106, 98, 22, C.red); r.frame(188, 106, 98, 22, 2, C.white); txt(r, 'ЗАКРЫТО', 237, 110, 2, C.white); }
    } },

  { id: 'alarm', name: 'Тревожный звонок',
    draw(r, f) {
      SHOCK(r, f);
      const cx = 246 + (f % 2 ? 3 : -3), cy = 100;
      r.rect(cx - 30, cy + 2, 60, 8, C.metalD);
      dome(r, cx, cy + 2, 28, [C.red]); disc(r, cx - 10, cy - 12, 5, '#ff8a8a');
      disc(r, cx + (f % 2 ? -8 : 8), cy + 16, 5, C.metal);
      for (const s of [-1, 1]) for (let i = 1; i <= 2; i++) line(r, cx + s * (34 + i * 8), cy - 18 - i * 4, cx + s * (40 + i * 8), cy - 4, 2, C.yellow);
      txt(r, 'ДЗЫНЬ!', f % 2 ? 216 : 276, 136, 2, C.yellow, C.ink);
    } },

  { id: 'redx', name: 'Красный крест',
    draw(r, f) {
      SHOCK(r, f);
      const A = [[188, 52], [300, 150]], B = [[300, 52], [188, 150]];
      const p1 = clamp(f / 3, 0, 1), p2 = clamp((f - 4) / 3, 0, 1), t = f >= 8 && f % 2 ? 16 : 12;
      for (const [P, p] of [[A, p1], [B, p2]]) if (p > 0) {
        const ex = lerp(P[0][0], P[1][0], p), ey = lerp(P[0][1], P[1][1], p);
        line(r, P[0][0], P[0][1], ex, ey, t + 4, C.redD); line(r, P[0][0], P[0][1], ex, ey, t, C.red);
      }
    } },

  { id: 'bricks', name: 'Кирпичная стена',
    draw(r, f) {
      SHOCK(r, f);
      const rows = Math.min(f + 1, 8);
      for (let i = 0; i < rows; i++) {
        const y = GY - (i + 1) * 12, off = i % 2 ? 12 : 0;
        for (let x = 176 - off; x < 312; x += 24) { const a = Math.max(176, x), b = Math.min(312, x + 22); if (b > a) { r.rect(a, y, b - a, 10, '#b5583b'); r.rect(a, y, b - a, 2, '#d0734f'); } }
        r.rect(176, y + 10, 136, 2, '#7a3a26');
      }
      if (f >= 9) txt(r, 'НЕЛЬЗЯ', 244, 96, 3, C.white, C.ink);
    } },

  { id: 'handcuffs', name: 'Наручники',
    draw(r, f) {
      SHOCK(r, f);
      const closed = f >= 5, dy = f >= 5 && f <= 6 ? (f % 2 ? 2 : -2) : 0;
      for (const cx of [212, 280]) {
        if (closed) ring(r, cx, 104 + dy, 20, 6, C.metal); else ring(r, cx, 104 + dy, 20, 6, C.metal, 2, 80, 20);
        ring(r, cx, 104 + dy, 14, 2, C.metalL, 2, 100, 170);
      }
      for (let i = 0; i < 3; i++) ellipseRing(r, 234 + i * 12, 104 + dy, 6, 4, 2, C.metal);
      if (f === 5 || f === 6) txt(r, 'ЩЕЛК!', 246, 54, 3, C.yellow, C.ink);
    } },

  { id: 'exclaim', name: 'Восклицания',
    draw(r, f) {
      SHOCK(r, f);
      [[184, 52], [298, 58], [196, 132], [292, 138], [174, 92], [306, 100]].forEach(([x, y], i) => { if ((f + i) % 3 !== 0) txt(r, '!', x, y, 3, i % 2 ? C.red : C.yellow, C.ink); });
      txt(r, '!', 244, 64 + (f % 2) * 2, 9, C.red, C.redD);
    } },
];
