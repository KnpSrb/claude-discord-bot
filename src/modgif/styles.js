/**
 * Стили (оформление) гифок: фон, земля, рамка, цвета текста + анимированные украшения.
 * paint(r) рисуется один раз и кэшируется, anim(r, f) — поверх фона в каждом кадре (под героями).
 */
import { WD, HT, GY, C, rng, disc, ellipse, poly, line, dome } from './core.js';

const bands = (r, cols, y0 = 0, y1 = GY) => { const h = (y1 - y0) / cols.length; cols.forEach((c, i) => r.rect(0, Math.round(y0 + i * h), WD, Math.ceil(h) + 1, c)); };
const ground = (r, lineC, fill) => { if (fill) r.rect(0, GY, WD, HT - GY, fill); r.rect(3, GY, WD - 6, 3, lineC); };
const dots = (seed, n, x0 = 6, x1 = WD - 6, y0 = 36, y1 = GY - 4) => { const R = rng(seed); return Array.from({ length: n }, () => [Math.round(x0 + R() * (x1 - x0)), Math.round(y0 + R() * (y1 - y0)), R()]); };
const STARS = dots(11, 70, 4, WD - 4, 4, GY - 4);
const FLAKES = dots(21, 46, 4, WD - 4, 0, HT);
const DROPS = dots(31, 64, 0, WD, 0, GY);
const FLIES = dots(41, 12, 10, WD - 10, 50, GY - 10);
const SPARKS = dots(51, 10, 10, WD - 10, 40, GY - 10);
const BUBBLES = dots(61, 14, 10, WD - 10, 40, GY);
const SPRINKLES = dots(71, 70);
const CLOUDS = [[40, 52, 1], [190, 70, 0.8], [300, 46, 0.9]];

/** Перспективная сетка пола (неон, вейпорвейв) */
function grid(r, fill, lineC, horizon = GY) {
  r.rect(0, horizon, WD, HT - horizon, fill);
  for (let i = 0; i < 7; i++) r.rect(0, horizon + 3 + i * i * 2 + i * 4, WD, 1, lineC);
  for (let i = -8; i <= 8; i++) line(r, WD / 2 + i * 14, horizon, WD / 2 + i * 56, HT, 1, lineC);
}
const fluffy = (r, cx, cy, s, c1, c2) => {
  const D = (x, y, R, c) => disc(r, Math.round(cx + x * s), Math.round(cy + y * s), Math.max(2, Math.round(R * s)), c);
  D(-12, 4, 9, c2); D(12, 4, 9, c2); D(0, 5, 10, c2); D(-10, 1, 9, c1); D(10, 1, 9, c1); D(0, -4, 11, c1);
};

export const STYLES = [
  { id: 'classic', name: 'Классика', bg: '#1e1f22', frame: '#d97757', title: ['#ffd34d', '#ffffff'], sub: '#ffd34d', shadow: '#000000',
    paint: (r) => ground(r, '#3a3c42') },

  { id: 'neon', name: 'Неон', bg: '#0b0618', frame: ['#00e5ff', '#ff2bd6'], frame2: ['#ff2bd6', '#00e5ff'], title: ['#00e5ff', '#ff2bd6'], sub: '#fff35c', shadow: '#3a0a5a',
    paint: (r) => { grid(r, '#12082a', '#7a1f8a'); r.rect(3, GY, WD - 6, 2, '#00e5ff'); } },

  { id: 'crt', name: 'Ретро-монитор', bg: '#03140a', frame: '#1f8f4a', title: ['#39ff7a', '#a8ffbf'], sub: '#39ff7a', shadow: '#000000',
    paint: (r) => { for (let y = 0; y < HT; y += 3) r.rect(0, y, WD, 1, '#062414'); r.rect(3, GY, WD - 6, 2, '#1f8f4a'); },
    anim: (r, f) => r.rect(3, (f * 22) % HT, WD - 6, 4, '#0b3a1d') },

  { id: 'sunset', name: 'Закат', bg: '#2b1055', frame: '#f7b55a', title: ['#ffe08a', '#ffffff'], sub: '#ffe08a', shadow: '#2b1055',
    paint: (r) => {
      bands(r, ['#2b1055', '#4a1561', '#7a1f6b', '#b3305f', '#e0565a', '#f28c55', '#f7b55a']);
      disc(r, 164, GY, 34, '#ffe08a');
      for (const y of [GY - 6, GY - 12, GY - 17]) r.rect(128, y, 72, 2, '#f28c55');
      ground(r, '#f7b55a', '#1a0b2e');
    } },

  { id: 'space', name: 'Космос', bg: '#070b1f', frame: '#62a8ff', title: ['#ffffff', '#9fb4ff'], sub: '#9fb4ff', shadow: '#000000',
    paint: (r) => {
      for (const [x, y, t] of STARS) r.rect(x, y, t > 0.8 ? 2 : 1, t > 0.8 ? 2 : 1, t > 0.5 ? '#ffffff' : '#9fb4ff');
      ground(r, '#6b6f7a', '#3a3d4a');
      for (const [x, w] of [[40, 16], [130, 10], [230, 20], [290, 8]]) ellipse(r, x, GY + 14, w, 4, '#2b2d38');
    },
    anim: (r, f) => STARS.forEach(([x, y], i) => { if ((i + f) % 5 === 0) { r.rect(x - 1, y, 3, 1, '#ffffff'); r.rect(x, y - 1, 1, 3, '#ffffff'); } }) },

  { id: 'matrix', name: 'Матрица', bg: '#000000', frame: '#22c55e', title: ['#22c55e', '#b6ffcf'], sub: '#22c55e', shadow: '#000000',
    paint: (r) => r.rect(3, GY, WD - 6, 2, '#0f5f1f'),
    anim: (r, f) => {
      const R = rng(5);
      for (let i = 0; i < 15; i++) {
        const x = 8 + i * 21, sp = 1 + Math.floor(R() * 3), o = Math.floor(R() * 200);
        const head = ((o + f * sp * 14) % (GY + 40)) - 20;
        for (let t = 0; t < 7; t++) { const y = head - t * 7; if (y > 2 && y < GY - 4) r.rect(x, y, 4, 5, t === 0 ? '#b6ffcf' : t < 3 ? '#22c55e' : '#0f5f1f'); }
      }
    } },

  { id: 'comic', name: 'Комикс', bg: '#ffd94d', frame: '#121218', frame2: '#121218', title: ['#ffffff', '#e5484d'], sub: '#121218', subShadow: '#ffffff', shadow: '#121218',
    paint: (r) => {
      for (let y = 6; y < GY; y += 10) for (let x = (y / 10) % 2 ? 6 : 11; x < WD; x += 10) r.rect(x, y, 2, 2, '#f2b705');
      const pts = []; for (let i = 0; i < 24; i++) { const a = (i * Math.PI) / 12, R = i % 2 ? 54 : 78; pts.push([246 + Math.cos(a) * R, 104 + Math.sin(a) * R * 0.8]); }
      poly(r, pts, '#ffffff');
      r.rect(3, GY, WD - 6, 4, '#121218'); r.rect(0, GY + 4, WD, HT - GY - 4, '#ffe680');
    } },

  { id: 'paper', name: 'Тетрадь', bg: '#fbf3dc', frame: '#8a6d3b', title: ['#1f3a93', '#e5484d'], sub: '#1f3a93', subShadow: '#d8cfb4', shadow: '#d8cfb4',
    paint: (r) => {
      for (let y = 40; y < HT; y += 12) r.rect(0, y, WD, 1, '#bcd4ef');
      r.rect(26, 0, 2, HT, '#f2a3a3');
      for (const y of [60, 120, 180]) disc(r, 13, y, 5, '#e8dcc0');
      r.rect(3, GY, WD - 6, 2, '#8a6d3b');
    } },

  { id: 'vapor', name: 'Вейпорвейв', bg: '#ff71ce', frame: '#fffb96', title: ['#fffb96', '#ffffff'], sub: '#fffb96', shadow: '#7a2bd0',
    paint: (r) => {
      bands(r, ['#ff71ce', '#e46fe0', '#b967ff', '#8f6bff', '#6a7dff', '#01cdfe']);
      disc(r, 164, 120, 38, '#fffb96'); dome(r, 164, 120, 38, ['#fffb96']);
      for (const [y, h] of [[126, 3], [134, 4], [143, 5], [153, 6]]) r.rect(120, y, 90, h, '#6a7dff');
      grid(r, '#2d0b4e', '#01cdfe'); r.rect(3, GY, WD - 6, 2, '#fffb96');
    } },

  { id: 'winter', name: 'Зима', bg: '#a9c9ef', frame: '#ffffff', frame2: '#a9c9ef', title: ['#ffffff', '#1f4e79'], sub: '#1f4e79', subShadow: '#ffffff', shadow: '#0b2440',
    paint: (r) => { bands(r, ['#a9c9ef', '#bcd6f3', '#cfe3f7']); ground(r, '#c9d9ee', '#f4f8ff'); for (const x of [30, 120, 260]) ellipse(r, x, GY, 22, 6, '#ffffff'); },
    anim: (r, f) => FLAKES.forEach(([x, y, t], i) => { const yy = (y + f * (4 + t * 6)) % HT, xx = x + Math.round(Math.sin((f + i) * 0.8) * 3); r.rect(xx, yy, 2, 2, t > 0.5 ? '#ffffff' : '#e1ecfb'); }) },

  { id: 'ocean', name: 'Океан', bg: '#062a4a', frame: '#4fc3f7', title: ['#bde9ff', '#ffffff'], sub: '#bde9ff', shadow: '#021a30',
    paint: (r) => {
      bands(r, ['#062a4a', '#0a355c', '#0d406f', '#104b82', '#135796']);
      ground(r, '#a8894f', '#c2a36b');
      for (let i = 0; i < 4; i++) { const x = 296 + i * 4; line(r, x, GY, x + (i % 2 ? 4 : -4), GY - 40 - i * 6, 2, '#2f8a55'); }
      for (let i = 0; i < 3; i++) { const x = 18 + i * 5; line(r, x, GY, x + (i % 2 ? -3 : 3), GY - 30 - i * 5, 2, '#2f8a55'); }
    },
    anim: (r, f) => BUBBLES.forEach(([x, y, t]) => { const yy = GY - ((GY - y + f * (5 + t * 5)) % (GY - 36)); const R = 2 + Math.round(t * 3); disc(r, x, yy, R, '#8fd3ff', 1); disc(r, x, yy, Math.max(1, R - 1), '#135796', 1); }) },

  { id: 'lava', name: 'Лава', bg: '#140303', frame: ['#ff6a00', '#ff3b1f'], title: ['#ffd34d', '#ff6a00'], sub: '#ffd34d', shadow: '#3a0000',
    paint: (r) => { bands(r, ['#140303', '#220606', '#330909', '#470d0a']); ground(r, '#ff6a00', '#2b0b05'); for (let x = 10; x < WD; x += 26) ellipse(r, x, GY + 10, 8, 2, '#ff6a00'); },
    anim: (r, f) => {
      for (const x0 of [6, 22, 286, 302]) {
        const h = 18 + ((x0 + f * 7) % 3) * 8;
        poly(r, [[x0 - 7, GY], [x0 + 7, GY], [x0 + (f % 2 ? 2 : -2), GY - h]], '#ff6a00');
        poly(r, [[x0 - 4, GY], [x0 + 4, GY], [x0, GY - h * 0.6]], '#ffd34d');
      }
    } },

  { id: 'disco', name: 'Диско', bg: '#120a24', frame: (f) => ['#ff2bd6', '#00e5ff', '#fff35c', '#5ed38a'][f % 4], title: (f) => ['#ff2bd6', '#00e5ff', '#fff35c', '#5ed38a'][(f + 1) % 4], sub: '#fff35c', shadow: '#000000',
    paint: (r) => { disc(r, 26, 44, 10, '#c4c8cf'); for (let i = -8; i <= 8; i += 4) r.rect(16, 44 + i, 20, 1, '#ffffff'); r.rect(25, 3, 2, 31, '#5c6068'); },
    anim: (r, f) => {
      const P = ['#ff2bd6', '#00e5ff', '#fff35c', '#5ed38a', '#ff8a3d', '#a77bff'];
      poly(r, f % 2 ? [[26, 50], [120, GY], [70, GY]] : [[26, 50], [300, GY], [240, GY]], '#24163f');
      // светящийся пол — одна полоса плиток, ниже тёмное (там подпись)
      for (let i = 0; i < 16; i++) r.rect(i * 20, GY + 3, 19, 16, (i + f) % 3 === 0 ? '#2a1a4a' : P[(i + f) % 6]);
      r.rect(3, GY, WD - 6, 3, '#ffffff');
    } },

  { id: 'forest', name: 'Ночной лес', bg: '#07140c', frame: '#2f5a35', title: ['#d4ff6a', '#ffffff'], sub: '#d4ff6a', shadow: '#000000',
    paint: (r) => {
      bands(r, ['#07140c', '#0b1d13', '#0f2618', '#133020']);
      for (const x of [10, 30, 296, 312]) poly(r, [[x - 16, GY], [x + 16, GY], [x, GY - 70]], '#06100a');
      ground(r, '#2f5a35', '#1c3320');
      for (let x = 12; x < WD; x += 22) { r.rect(x, GY - 4, 2, 4, '#2f5a35'); r.rect(x + 3, GY - 6, 2, 6, '#2f5a35'); }
    },
    anim: (r, f) => FLIES.forEach(([x, y], i) => { if ((i + f) % 4 < 2) { r.rect(x, y, 2, 2, '#d4ff6a'); r.rect(x - 1, y + 1, 4, 1, '#5a7a2a'); } }) },

  { id: 'rain', name: 'Гроза', bg: '#141b28', frame: (f) => (f === 6 ? '#ffffff' : '#3a4a66'), title: ['#cfe0ff', '#ffffff'], sub: '#cfe0ff', shadow: '#000000',
    paint: (r) => { bands(r, ['#141b28', '#18202f', '#1c2537']); ground(r, '#3a4a66', '#141a24'); for (const x of [60, 180, 270]) ellipse(r, x, GY + 12, 20, 3, '#22304a'); },
    anim: (r, f) => {
      DROPS.forEach(([x, y]) => { const xx = (x + f * 4) % WD, yy = (y + f * 18) % GY; line(r, xx, yy, xx - 3, yy + 7, 1, '#5b6f91'); });
      if (f === 6 || f === 7) { const p = [[262, 4], [252, 30], [266, 34], [250, 62]]; for (let i = 0; i < 3; i++) line(r, ...p[i], ...p[i + 1], f === 6 ? 4 : 2, '#fff3b0'); }
    } },

  { id: 'gold', name: 'Золото', bg: '#0d0b08', frame: '#d4af37', frame2: '#8a6d1d', title: ['#ffd700', '#fff3b0'], sub: '#ffd700', shadow: '#3a2a00',
    paint: (r) => { for (let x = -HT; x < WD; x += 10) line(r, x, 0, x + HT, HT, 1, '#17130c'); r.rect(3, GY, WD - 6, 2, '#d4af37'); },
    anim: (r, f) => SPARKS.forEach(([x, y], i) => { if ((i + f) % 3 === 0) { r.rect(x - 3, y, 7, 1, '#fff3b0'); r.rect(x, y - 3, 1, 7, '#fff3b0'); r.rect(x - 1, y - 1, 3, 3, '#ffd700'); } }) },

  { id: 'sky', name: 'Ясный день', bg: '#3d8fe6', frame: '#ffffff', title: ['#ffffff', '#fff3b0'], sub: '#ffffff', subShadow: '#1b5e20', shadow: '#1d4e89',
    paint: (r) => { bands(r, ['#3d8fe6', '#57a0ec', '#71b1f1', '#8cc2f6']); disc(r, 22, 44, 10, '#ffe066'); ground(r, '#2e7d32', '#4caf50'); for (let x = 8; x < WD; x += 14) r.rect(x, GY + 4, 2, 3, '#66bb6a'); },
    anim: (r, f) => CLOUDS.forEach(([x, y, s]) => fluffy(r, ((x + f * 4) % (WD + 60)) - 30, y, s, '#ffffff', '#e6f2ff')) },

  { id: 'candy', name: 'Конфетный', bg: '#ffd6e8', frame: '#ff7eb6', frame2: '#ffffff', title: ['#ff3e9a', '#7a2bd0'], sub: '#7a2bd0', subShadow: '#ffffff', shadow: '#ffffff',
    paint: (r) => {
      const P = ['#ff7eb6', '#7ed6ff', '#ffe066', '#a77bff', '#5ed38a'];
      SPRINKLES.forEach(([x, y, t], i) => r.rect(x, y, t > 0.5 ? 4 : 2, t > 0.5 ? 2 : 4, P[i % P.length]));
      ground(r, '#ff7eb6', '#ffb3d1');
    } },

  { id: 'police', name: 'Полиция', bg: '#0b1020', frame: (f) => (f % 2 ? '#3b82f6' : '#e5484d'), title: ['#ff6b6b', '#6ba6ff'], sub: '#ffffff', shadow: '#000000',
    paint: (r) => ground(r, '#2a3040'),
    anim: (r, f) => {
      const red = f % 2 === 0;
      r.rect(3, 3, WD / 2 - 3, 6, red ? '#5a1420' : '#0b1020'); r.rect(WD / 2, 3, WD / 2 - 3, 6, red ? '#0b1020' : '#14285a');
      disc(r, 20, 46, 7, red ? '#ff3b3b' : '#5a1a1d'); disc(r, 300, 46, 7, red ? '#1d2f6b' : '#3b82f6');
    } },

  { id: 'court', name: 'Зал суда', bg: '#4a2c17', frame: '#c99a5b', frame2: '#7a4f26', title: ['#f5deb3', '#ffd34d'], sub: '#f5deb3', shadow: '#1a0e06',
    paint: (r) => { for (let x = 12; x < WD; x += 24) r.rect(x, 0, 2, GY, '#3e2412'); r.rect(0, 120, WD, GY - 120, '#5a3820'); r.rect(0, 118, WD, 3, '#7a4f26'); ground(r, '#c99a5b', '#2b180c'); } },

  { id: 'arcade', name: 'Аркада', bg: '#000000', frame: '#ff2bd6', title: (f) => (f % 2 ? '#fff35c' : '#ff2bd6'), sub: '#00e5ff', shadow: '#3a0a5a',
    paint: (r) => { r.rect(3, GY, WD - 6, 2, '#3a3c42'); for (let x = 8; x < WD; x += 8) r.rect(x, GY + 10, 4, 4, '#1b1c20'); },
    anim: (r, f) => {
      const P = ['#ff2bd6', '#fff35c', '#00e5ff'];
      for (let x = 8, i = 0; x < WD - 8; x += 12, i++) { r.rect(x, 6, 4, 4, P[(i + f) % 3]); r.rect(x, HT - 10, 4, 4, P[(i + f + 1) % 3]); }
      for (let y = 18, i = 0; y < HT - 14; y += 12, i++) { r.rect(6, y, 4, 4, P[(i + f) % 3]); r.rect(WD - 10, y, 4, 4, P[(i + f + 2) % 3]); }
    } },

  { id: 'blueprint', name: 'Чертёж', bg: '#0f3b78', frame: '#ffffff', title: ['#ffffff', '#bfe1ff'], sub: '#bfe1ff', shadow: '#06224a',
    paint: (r) => { for (let x = 0; x < WD; x += 16) r.rect(x, 0, 1, HT, x % 64 ? '#1d4f94' : '#2d63b0'); for (let y = 0; y < HT; y += 16) r.rect(0, y, WD, 1, y % 64 ? '#1d4f94' : '#2d63b0'); r.rect(3, GY, WD - 6, 2, '#ffffff'); } },

  { id: 'halloween', name: 'Хэллоуин', bg: '#140a1f', frame: '#ff8a3d', title: ['#ff8a3d', '#ffd34d'], sub: '#ff8a3d', shadow: '#000000',
    paint: (r) => {
      bands(r, ['#140a1f', '#1f0f2e', '#2b143d']); disc(r, 36, 60, 16, '#fff3c4'); disc(r, 42, 56, 14, '#2b143d');
      ground(r, '#ff8a3d', '#1a1026');
      ellipse(r, 300, GY - 8, 10, 8, '#ff8a3d'); r.rect(299, GY - 19, 3, 5, '#2f8a55'); r.rect(296, GY - 10, 2, 2, '#1a1026'); r.rect(303, GY - 10, 2, 2, '#1a1026');
    },
    anim: (r, f) => {
      for (const [x0, y0, sp] of [[20, 44, 9], [200, 40, 7], [120, 58, 11]]) {
        const x = (x0 + f * sp) % WD, y = y0 + (f % 2) * 2, up = f % 2 === 0;
        r.rect(x - 2, y, 5, 3, '#000000');
        r.rect(x - 8, y + (up ? -3 : 1), 6, 2, '#000000'); r.rect(x + 3, y + (up ? -3 : 1), 6, 2, '#000000');
      }
    } },

  { id: 'newyear', name: 'Новый год', bg: '#0b1b2e', frame: '#e5484d', frame2: '#5ed38a', title: ['#ffffff', '#ffd34d'], sub: '#ffffff', shadow: '#000000',
    paint: (r) => {
      for (let x = 6; x < WD - 6; x += 2) { const y = 38 + Math.round(Math.abs(Math.sin(((x - 6) / (WD - 12)) * Math.PI * 2)) * 10); r.rect(x, y, 2, 1, '#2e3b2e'); }
      r.rect(0, GY, WD, 16, '#eef5ff'); for (const x of [40, 150, 270]) ellipse(r, x, GY + 2, 20, 5, '#ffffff'); r.rect(3, GY, WD - 6, 2, '#c9d9ee'); // сугроб, ниже тёмное — там подпись
    },
    anim: (r, f) => {
      const P = ['#e5484d', '#ffd34d', '#5ed38a', '#62a8ff'];
      for (let x = 14, i = 0; x < WD - 10; x += 16, i++) { const y = 38 + Math.round(Math.abs(Math.sin(((x - 6) / (WD - 12)) * Math.PI * 2)) * 10); r.rect(x - 2, y + 1, 4, 5, P[(i + f) % 4]); }
      FLAKES.slice(0, 22).forEach(([x, y, t]) => { const yy = 50 + ((y + f * (3 + t * 4)) % (GY - 50)); r.rect(x, yy, 2, 2, '#ffffff'); });
    } },
];
export const styleById = (id) => STYLES.find((s) => s.id === id);
void C;
