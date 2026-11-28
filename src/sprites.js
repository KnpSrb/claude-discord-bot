/**
 * Пиксельный Клод: спрайты рисуются кодом и кодируются в PNG при запуске.
 * Сетка 26×24, масштаб ×16 → 416×384 px (для аватарки — 512×512 на фоне).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePNG } from './png.js';
import { encodeGIF } from './gif.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SPRITE_DIR = path.join(ROOT, 'assets', 'sprites');
export const AVATAR_PATH = path.join(ROOT, 'assets', 'avatar.png');
export const AVATAR_VERSION = 3;

const C = {
  outline: '#2b1610', body: '#d97757', light: '#eb9b7d', shade: '#b5583b',
  eye: '#1c1310', white: '#ffffff', blush: '#f2a29a',
  tear: '#5cbcf5', tearL: '#c4ecff', red: '#e5484d', redD: '#8e1f24',
  yellow: '#ffd34d', yellowD: '#7a5a10', zz: '#d6e8ff', zzD: '#35507a',
  black: '#121218', glint: '#7a7a9e', purple: '#a77bff', green: '#5ed38a', blue: '#62a8ff', gray: '#c9c3bd',
};

const W = 26, H = 24;

class Canvas {
  constructor(w = W, h = H) { this.w = w; this.h = h; this.px = new Array(w * h).fill(null); }
  set(x, y, c) { if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.px[y * this.w + x] = c; }
  get(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.px[y * this.w + x] : null; }
  rect(x, y, w, h, c) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c); }
  pattern(x, y, rows, map) {
    rows.forEach((row, j) => [...row].forEach((ch, i) => { if (map[ch]) this.set(x + i, y + j, map[ch]); }));
  }
  outline(color) {
    const add = [];
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      if (this.get(x, y)) continue;
      if (this.get(x - 1, y) || this.get(x + 1, y) || this.get(x, y - 1) || this.get(x, y + 1)) add.push([x, y]);
    }
    for (const [x, y] of add) this.set(x, y, color);
  }
  draw(other) { other.px.forEach((c, i) => { if (c) this.px[i] = c; }); }
}

function prop(c, x, y, rows, map, outline) {
  const p = new Canvas();
  p.pattern(x, y, rows, map);
  if (outline) p.outline(outline);
  c.draw(p);
}

/* ---------- тело ---------- */
function body(c, arms = 'side') {
  c.rect(6, 7, 14, 10, C.body);
  const L = (x, y, w, h) => c.rect(x, y, w, h, C.body);
  if (arms === 'side') { L(4, 11, 2, 3); L(20, 11, 2, 3); }
  if (arms === 'down') { L(4, 13, 2, 3); L(20, 13, 2, 3); }
  if (arms === 'up') { L(4, 9, 2, 2); L(3, 7, 2, 2); L(20, 9, 2, 2); L(21, 7, 2, 2); }
  if (arms === 'wave') { L(4, 11, 2, 3); L(20, 9, 2, 2); L(21, 7, 2, 2); }
  // свет и тень
  c.rect(7, 7, 12, 1, C.light);
  c.rect(6, 8, 1, 8, C.light);
  c.rect(6, 16, 14, 1, C.shade);
  c.rect(19, 8, 1, 9, C.shade);
  c.outline(C.outline);
  // тонкие ножки без обводки (иначе слипаются)
  for (const x of [7, 9, 16, 18]) { c.rect(x, 17, 1, 2, C.shade); c.set(x, 19, C.outline); }
}

const E = { e: C.eye };
const eyes = (c, y = 10, h = 2) => { c.rect(9, y, 1, h, C.eye); c.rect(16, y, 1, h, C.eye); };
const blush = (c) => { c.rect(7, 12, 2, 1, C.blush); c.rect(17, 12, 2, 1, C.blush); };
const smile = (c) => c.pattern(11, 13, ['e..e', '.ee.'], E);
const happyEyes = (c) => { c.pattern(8, 10, ['.e.', 'e.e'], E); c.pattern(15, 10, ['.e.', 'e.e'], E); };

const HEART5 = ['rr.rr', 'rrrrr', 'rrrrr', '.rrr.', '..r..'];
const HEART3 = ['r.r', 'rrr', '.r.'];
const SPARK = ['.y.', 'ywy', '.y.'];
const sparkle = (c, x, y) => prop(c, x, y, SPARK, { y: C.yellow, w: C.white });

const SPRITES = {
  neutral: { ru: 'спокойный', draw(c) { body(c); eyes(c); } },

  happy: { ru: 'весёлый', draw(c) { body(c); happyEyes(c); blush(c); smile(c); } },

  excited: {
    ru: 'в восторге',
    draw(c) {
      body(c, 'up');
      c.rect(8, 9, 2, 2, C.eye); c.rect(16, 9, 2, 2, C.eye);
      c.set(8, 9, C.white); c.set(16, 9, C.white);
      c.pattern(11, 12, ['eeee', 'erre', '.ee.'], { e: C.eye, r: C.red });
      blush(c);
      sparkle(c, 0, 2); sparkle(c, 23, 1); sparkle(c, 1, 16); sparkle(c, 23, 15);
    },
  },

  love: {
    ru: 'влюблённый',
    draw(c) {
      body(c);
      c.pattern(8, 9, HEART3, { r: C.red }); c.pattern(15, 9, HEART3, { r: C.red });
      blush(c); smile(c);
      prop(c, 20, 1, HEART5, { r: C.red }, C.redD);
      prop(c, 2, 3, HEART3, { r: C.red }, C.redD);
    },
  },

  cool: {
    ru: 'крутой',
    draw(c) {
      body(c);
      c.rect(7, 10, 12, 1, C.black);
      c.rect(7, 11, 4, 1, C.black); c.rect(15, 11, 4, 1, C.black);
      c.rect(8, 12, 2, 1, C.black); c.rect(16, 12, 2, 1, C.black);
      c.set(8, 11, C.glint); c.set(16, 11, C.glint);
      c.pattern(12, 13, ['..e', 'ee.'], E);
    },
  },

  thinking: {
    ru: 'задумчивый',
    draw(c) {
      body(c);
      c.rect(10, 9, 1, 2, C.eye); c.rect(17, 9, 1, 2, C.eye);
      c.rect(12, 14, 2, 1, C.eye);
      prop(c, 20, 0, ['.qqq.', 'q...q', '...q.', '..q..', '.....', '..q..'], { q: C.yellow }, C.yellowD);
    },
  },

  sleepy: {
    ru: 'сонный',
    draw(c) {
      body(c, 'down');
      c.rect(8, 11, 3, 1, C.eye); c.rect(15, 11, 3, 1, C.eye);
      c.rect(12, 14, 2, 1, C.eye);
      prop(c, 21, 0, ['zzzz', '..z.', '.z..', 'zzzz'], { z: C.blue });
      prop(c, 17, 3, ['zzz', '.z.', 'zzz'], { z: C.blue });
    },
  },

  sad: {
    ru: 'грустный',
    draw(c) {
      body(c, 'down');
      eyes(c);
      c.set(8, 9, C.eye); c.set(9, 8, C.eye); c.set(17, 9, C.eye); c.set(16, 8, C.eye);
      c.rect(9, 12, 1, 2, C.tear); c.set(9, 14, C.tearL);
      c.pattern(11, 13, ['.ee.', 'e..e'], E);
    },
  },

  angry: {
    ru: 'злой',
    draw(c) {
      body(c);
      eyes(c);
      c.pattern(8, 8, ['ee.', '..e'], E); c.pattern(15, 8, ['.ee', 'e..'], E);
      c.pattern(10, 13, ['eeeeee', 'ewwwwe', 'eeeeee'], { e: C.eye, w: C.white });
      prop(c, 20, 0, ['.r.r.', 'rr.rr', '.....', 'rr.rr', '.r.r.'], { r: C.red }, C.redD);
    },
  },

  shocked: {
    ru: 'в шоке',
    draw(c) {
      body(c, 'up');
      eyes(c, 9, 3);
      c.rect(12, 13, 2, 2, C.eye);
      prop(c, 22, 0, ['yy', 'yy', 'yy', '..', 'yy'], { y: C.yellow }, C.yellowD);
      prop(c, 1, 3, ['.b.', 'bbb', 'bbl', '.b.'], { b: C.tear, l: C.tearL });
    },
  },

  party: {
    ru: 'праздник',
    draw(c) {
      body(c, 'up');
      happyEyes(c); blush(c); smile(c);
      prop(c, 10, 0, ['..ww..', '..pp..', '..yy..', '.pppp.', '.yyyy.', 'pppppp'], { w: C.white, p: C.purple, y: C.yellow }, C.outline);
      const conf = [[1, 1, C.blue], [4, 3, C.green], [2, 6, C.yellow], [22, 3, C.purple], [24, 6, C.red], [19, 1, C.green],
        [0, 12, C.red], [24, 11, C.blue], [2, 20, C.purple], [23, 19, C.yellow], [6, 2, C.red]];
      for (const [x, y, col] of conf) c.set(x, y, col);
    },
  },

  bored: {
    ru: 'скучающий',
    draw(c) {
      body(c, 'down');
      c.rect(8, 10, 3, 1, C.eye); c.set(9, 11, C.eye);
      c.rect(15, 10, 3, 1, C.eye); c.set(16, 11, C.eye);
      c.rect(12, 14, 3, 1, C.eye);
      prop(c, 19, 3, ['g.g.g'], { g: C.gray });
    },
  },
};

/* ---------- гардероб: аксессуары поверх любой эмоции ---------- */
// рисуется только там, где пусто, или поверх тела — контур не налезает на Клода
function wear(c, x, y, rows, map, outline) {
  const p = new Canvas(c.w, c.h);
  p.pattern(x, y, rows, map);
  const own = p.px.map(Boolean);
  if (outline) p.outline(outline);
  p.px.forEach((col, i) => { if (col && (own[i] || !c.px[i])) c.px[i] = col; });
}

export const ACCESSORIES = {
  santa: { slot: 'head', ru: 'Новогодняя шапка', emoji: '🎅', draw: (c) => wear(c, 6, 0, [
    '..........ww..', '........rrww..', '......rrrr....', '....rrrrrrr...', '..rrrrrrrrrr..', 'wwwwwwwwwwwwww', 'wwwwwwwwwwwwww',
  ], { r: '#d93a3a', w: '#f4f4f4' }, '#4a1414') },
  pumpkin: { slot: 'head', ru: 'Тыква', emoji: '🎃', draw: (c) => wear(c, 7, 0, [
    '.....gg.....', '..oooggooo..', '.ooOooooOoo.', 'ooOooooooOoo', 'ooOooooooOoo', '.ooOooooOoo.',
  ], { o: '#ff8c1a', O: '#c45f00', g: '#3f8f4a' }, '#4a2a08') },
  hearts: { slot: 'head', ru: 'Ободок с сердечками', emoji: '💘', draw: (c) => wear(c, 5, 0, [
    '.pp.pp....pp.pp.', 'ppppppp..ppppppp', '.ppppp....ppppp.', '..ppp......ppp..', '...p........p...', '...r........r...', 'rrrrrrrrrrrrrrrr',
  ], { p: '#ff7eb6', r: '#e5484d' }, '#5a1a35') },
  crown: { slot: 'head', ru: 'Корона', emoji: '👑', draw: (c) => wear(c, 8, 2, [
    'y...yy...y', 'yy.yyyy.yy', 'yyyyyyyyyy', 'ybyyryyyby', 'yyyyyyyyyy',
  ], { y: C.yellow, r: C.red, b: C.blue }, C.yellowD) },
  tophat: { slot: 'head', ru: 'Цилиндр', emoji: '🎩', draw: (c) => wear(c, 8, 1, [
    '..kkkkkk..', '..kkkkkk..', '..kkkkkk..', '..kkkkkk..', '..rrrrrr..', 'kkkkkkkkkk',
  ], { k: '#1d1d24', r: '#d93a3a' }, '#5a5a70') },
  bow: { slot: 'head', ru: 'Бантик', emoji: '🎀', draw: (c) => wear(c, 15, 4, [
    'pp.pp', 'ppkpp', 'pp.pp',
  ], { p: '#ff7eb6', k: '#c2407f' }, '#5a1a35') },
  headphones: { slot: 'head', ru: 'Наушники', emoji: '🎧', draw: (c) => wear(c, 3, 3, [
    '.....bbbbbbbbbb.....', '...bb..........bb...', '..b..............b..', '..b..............b..',
    'ccc..............ccc', 'ccc..............ccc', 'ccc..............ccc', '.c................c.',
  ], { b: '#3b3b48', c: '#62a8ff' }, '#16161d') },
  glasses: { slot: 'face', ru: 'Очки', emoji: '👓', draw: (c) => wear(c, 7, 9, [
    '.kkk....kkk.', 'k...kkkk...k', 'k...k..k...k', '.kkk....kkk.',
  ], { k: '#1d1d24' }) },
  scarf: { slot: 'neck', ru: 'Шарф', emoji: '🧣', draw: (c) => wear(c, 6, 15, [
    'rwrwrwrwrwrwrw', 'rrrrrrrrrrrrrr', '....rw........', '....wr........',
  ], { r: '#d93a3a', w: '#f4f4f4' }, '#4a1414') },
};

let OUTFIT = { head: null, face: null, neck: null, snow: false };
export const getOutfit = () => ({ ...OUTFIT });

function dress(c, name) {
  const { head, face, neck } = OUTFIT;
  if (neck && ACCESSORIES[neck]) ACCESSORIES[neck].draw(c);
  if (face && ACCESSORIES[face] && name !== 'cool') ACCESSORIES[face].draw(c);
  if (head && ACCESSORIES[head] && name !== 'party') ACCESSORIES[head].draw(c);
}

// снежинки на фоне (только в пустых клетках, чтобы не закрывать Клода)
const FLAKES = Array.from({ length: 16 }, (_, i) => ({ x: (i * 7 + 3) % 30, y0: (i * 11) % 28, v: 1 + (i % 2), i }));
// частицы на фоне: снег (Новый год), летучие мыши и искры (Хэллоуин), сердечки (14 февраля)
const PARTICLE_COLORS = { snow: ['#ffffff', '#ffffff', '#bfe3ff'], bats: ['#3b2a4a', '#3b2a4a', '#ff9f43'], hearts: ['#ff7eb6', '#e5484d', '#ffb3d1'] };
function snow(c, frame) {
  const pal = PARTICLE_COLORS[OUTFIT.snow] || PARTICLE_COLORS.snow;
  for (const f0 of FLAKES) {
    const f = { ...f0, c: pal[f0.i % 3] };
    // снег падает вниз, мыши и сердечки — летят вверх
    const dir = OUTFIT.snow === 'snow' || OUTFIT.snow === true ? 1 : -1;
    const y = (((f.y0 + dir * frame * f.v) % c.h) + c.h) % c.h, x = (f.x + ((frame + f.y0) % 3 === 0 ? 1 : 0)) % c.w;
    if (!c.get(x, y)) c.set(x, y, f.c);
  }
}

/** Сменить наряд и перерисовать все картинки (true — если что-то изменилось) */
export function setOutfit(o, { regen = true } = {}) {
  const next = { head: o.head || null, face: o.face || null, neck: o.neck || null, snow: o.snow === true ? 'snow' : o.snow || false };
  if (JSON.stringify(next) === JSON.stringify(OUTFIT)) return false;
  OUTFIT = next;
  if (regen) generateSprites();
  return true;
}

export const SPRITE_NAMES = Object.keys(SPRITES);
export const SPRITE_INFO = Object.fromEntries(Object.entries(SPRITES).map(([k, v]) => [k, v.ru]));
export const spritePath = (name) => path.join(SPRITE_DIR, `${SPRITES[name] ? name : 'neutral'}.png`);

function toPNG(canvas, scale, { bg = null, size = null } = {}) {
  const outW = size || canvas.w * scale, outH = size || canvas.h * scale;
  const offX = Math.floor((outW - canvas.w * scale) / 2), offY = Math.floor((outH - canvas.h * scale) / 2);
  const buf = new Uint8Array(outW * outH * 4);
  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  if (bg) {
    const [r, g, b] = hex(bg);
    for (let i = 0; i < outW * outH; i++) buf.set([r, g, b, 255], i * 4);
  }
  for (let y = 0; y < canvas.h; y++) for (let x = 0; x < canvas.w; x++) {
    const col = canvas.get(x, y);
    if (!col) continue;
    const [r, g, b] = hex(col);
    for (let j = 0; j < scale; j++) for (let i = 0; i < scale; i++) {
      const px = offX + x * scale + i, py = offY + y * scale + j;
      if (px < 0 || py < 0 || px >= outW || py >= outH) continue;
      buf.set([r, g, b, 255], (py * outW + px) * 4);
    }
  }
  return encodePNG(outW, outH, buf);
}

/** Холст спрайта (для мемов и т.п.) */
export function spriteCanvas(name, { bare = false } = {}) {
  const c = new Canvas();
  (SPRITES[name] || SPRITES.neutral).draw(c);
  if (!bare) dress(c, name);
  return c;
}

export function renderSprite(name, scale = 16) {
  const c = spriteCanvas(name);
  if (OUTFIT.snow) snow(c, 0);
  return toPNG(c, scale);
}

/* ---------- анимация ----------
 * Каждая эмоция — 12 кадров: смещения всего спрайта (прыжки, тряска, покачивание)
 * + моргание (глаза на кадр заменяются линией).
 */
const Z = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const BOUNCE = [0, -1, -2, -2, -1, 0, 0, -1, -2, -2, -1, 0];
const ANIM = {
  neutral:  { dy: Z, blink: [9] },
  happy:    { dy: BOUNCE, blink: [5] },
  excited:  { dy: [0, -2, -3, -2, 0, 0, -2, -3, -2, 0, 0, 0], blink: [] },
  love:     { dx: [0, 0, 1, 1, 1, 0, 0, 0, -1, -1, -1, 0], blink: [], props: true },
  cool:     { dy: [0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0], blink: [] },
  thinking: { dx: [0, 0, 0, 1, 1, 1, 1, 1, 0, 0, 0, 0], blink: [10] },
  sleepy:   { dy: [0, 0, 0, 1, 1, 1, 1, 1, 1, 0, 0, 0], blink: [], props: true },
  sad:      { dy: [0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0], blink: [7] },
  angry:    { dx: [1, -1, 1, -1, 0, 0, 1, -1, 1, -1, 0, 0], blink: [] },
  shocked:  { dy: [0, -1, 0, -1, 0, 0, 0, -1, 0, -1, 0, 0], dx: [1, -1, 1, -1, 0, 0, 1, -1, 1, -1, 0, 0], blink: [] },
  party:    { dy: BOUNCE, blink: [] },
  bored:    { dx: [0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0], blink: [3, 4] },
};

function blinkFace(c) {
  for (const [x0, x1] of [[8, 10], [15, 17]]) {
    for (let y = 9; y <= 12; y++) for (let x = x0; x <= x1; x++) {
      if (c.get(x, y) === C.eye || c.get(x, y) === C.white) c.set(x, y, C.body);
    }
    c.rect(x0, 11, 3, 1, C.eye);
  }
}

function animFrames(name) {
  const spec = ANIM[name] || ANIM.neutral;
  const frames = [];
  for (let i = 0; i < 12; i++) {
    const base = new Canvas();
    (SPRITES[name] || SPRITES.neutral).draw(base);
    if (spec.blink.includes(i)) blinkFace(base);
    dress(base, name);
    // большое поле, чтобы прыжки и тряска не обрезались
    const f = new Canvas(W + 4, H + 4);
    const dx = (spec.dx || Z)[i], dy = (spec.dy || Z)[i];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const col = base.get(x, y);
      if (col) f.set(x + 2 + dx, y + 3 + dy, col);
    }
    if (OUTFIT.snow) snow(f, i);
    frames.push(f);
  }
  return frames;
}

export function renderAnimated(name, scale = 12) {
  const frames = animFrames(name);
  const palette = [[0, 0, 0]];
  const index = new Map();
  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const w = frames[0].w * scale, h = frames[0].h * scale;
  const data = frames.map((f) => {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
      const col = f.get(x, y);
      if (!col) continue;
      if (!index.has(col)) { index.set(col, palette.length); palette.push(hex(col)); }
      const idx = index.get(col);
      for (let j = 0; j < scale; j++) out.fill(idx, (y * scale + j) * w + x * scale, (y * scale + j) * w + x * scale + scale);
    }
    return out;
  });
  return encodeGIF(w, h, data, palette, 11);
}

export const spriteGifPath = (name) => path.join(SPRITE_DIR, `${SPRITES[name] ? name : 'neutral'}.gif`);

/* ---------- аватарка и баннер профиля ---------- */
export const BANNER_PATH = path.join(ROOT, 'assets', 'banner.png');
export const BRAND_ORANGE = '#d87756';

// Классический Клод: блок 12×8, глаза 1×2, лапки 2×2, четыре ножки (сетка 16×10)
function avatarCanvas() {
  const c = new Canvas(16, 10);
  const o = BRAND_ORANGE, k = '#09090b';
  c.rect(2, 0, 12, 8, o);           // тело
  c.rect(0, 4, 2, 2, o);            // левая лапка
  c.rect(14, 4, 2, 2, o);           // правая лапка
  for (const x of [3, 5, 10, 12]) c.rect(x, 8, 1, 2, o); // ножки
  c.rect(4, 2, 1, 2, k);            // глаза
  c.rect(11, 2, 1, 2, k);
  return c;
}

export function generateSprites() {
  fs.mkdirSync(SPRITE_DIR, { recursive: true });
  for (const name of SPRITE_NAMES) {
    fs.writeFileSync(path.join(SPRITE_DIR, `${name}.png`), renderSprite(name));
    fs.writeFileSync(spriteGifPath(name), renderAnimated(name));
  }
  fs.writeFileSync(AVATAR_PATH, toPNG(avatarCanvas(), 22, { bg: '#090909', size: 512 }));
  fs.writeFileSync(BANNER_PATH, solidPNG(680, 240, BRAND_ORANGE));
  return SPRITE_NAMES.length;
}

function solidPNG(w, h, hex) {
  const buf = new Uint8Array(w * h * 4);
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  for (let i = 0; i < w * h; i++) buf.set([...rgb, 255], i * 4);
  return encodePNG(w, h, buf);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`Сгенерировано спрайтов: ${generateSprites()} → ${SPRITE_DIR}`);
}

/** Картинка «как это будет выглядеть» — не меняя текущий наряд */
export function renderPreview(name, patch, scale = 10) {
  const saved = OUTFIT;
  OUTFIT = { ...OUTFIT, ...patch, snow: false };
  try { return renderSprite(name, scale); } finally { OUTFIT = saved; }
}
