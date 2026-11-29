/**
 * 📺 Комикс по чату: Клод превращает живую переписку в страницу пиксельного комикса — как в манге.
 *  • Шапка: название серии, номер, «нарисовал / Клод».
 *  • 4 кадра разной ширины: место действия (улица, комната, природа, ночь, игровой мир, космос),
 *    персонажи в полный рост с головой-аватаркой, облачка с хвостиком к говорящему, плашка рассказчика,
 *    эмоции (!, ?, капля пота, злость, сердечко), крупный план с линиями фокуса и звуком, панчлайн Клода.
 *  • Кадры появляются по очереди (GIF), в конце страница остаётся целиком.
 * Команды: /comic — по последним сообщениям; ПКМ по сообщению → «Комикс Клода» — заканчивается этим сообщением.
 * Автопосты: вид «comic». Нейросеть выбирает момент, сокращает реплики, место и эмоции; без неё — последние реплики.
 */
import { AttachmentBuilder, SlashCommandBuilder, ContextMenuCommandBuilder, ApplicationCommandType, MessageFlags } from 'discord.js';
import { db, getUser, kv } from './db.js';
import { getSettings } from './settings.js';
import { chat } from './ai.js';
import { Raster, rastersToGif, cloneRaster } from './pixel.js';
import { spriteCanvas, SPRITE_NAMES } from './sprites.js';
import { decodePNG } from './pngdecode.js';
import { hash, fmtDate } from './time.js';
import { aiCommandLimit } from './guardian.js';
import { info, warn } from './logger.js';

/* ============================ сценарий ============================ */
const SCENES = ['street', 'room', 'nature', 'night', 'game', 'space'];
const EMOTIONS = ['neutral', 'happy', 'surprised', 'angry', 'sad', 'love', 'sweat', 'question'];
const CLAUDE_LINES = [
  'И ЭТО ВСЁ ПОПАДЁТ В ИСТОРИЮ СЕРВЕРА.', 'Я ПРОСТО БОТ, НО ДАЖЕ Я ЭТО ЗАПОМНИЛ.', 'ПРОДОЛЖЕНИЕ СЛЕДУЕТ...',
  'А Я ВСЁ ЭТО ЗАСКРИНИЛ.', 'КАЖДЫЙ ДЕНЬ ОДНО И ТО ЖЕ. ОБОЖАЮ.', 'ЛУЧШИЙ СЕРИАЛ — ЭТОТ ЧАТ.',
];
const CAPTIONS = ['ТЕМ ВРЕМЕНЕМ В ЧАТЕ...', 'ОБЫЧНЫЙ ДЕНЬ НА СЕРВЕРЕ...', 'А НАЧИНАЛОСЬ ВСЁ НЕВИННО...', 'В ЭТО ЖЕ ВРЕМЯ...'];

const nameOf = (uid, fallback) => getUser(uid)?.display_name || fallback || 'кто-то';
const clean = (s) => String(s || '').replace(/<@!?([\w-]+)>/g, (_, u) => '@' + nameOf(u)).replace(/<a?:(\w+):\d+>/g, '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();

/** Последние реплики людей в канале (до момента before) */
export function pickMessages(ch, { before = Date.now(), limit = 40 } = {}) {
  return db.prepare(`SELECT id, author_id, author_name, content, created_at FROM messages WHERE channel_id = ? AND is_bot = 0 AND created_at <= ?
    AND length(content) >= 2 ORDER BY created_at DESC LIMIT ?`).all(ch, before, limit)
    .reverse().map((m) => ({ ...m, text: clean(m.content), name: nameOf(m.author_id, m.author_name) })).filter((m) => m.text.length >= 2);
}

/** Место действия по словам переписки (когда нейросеть молчит) */
export function guessScene(text) {
  const t = String(text).toLowerCase();
  if (/майн|minecraft|роблокс|террари|блок|крафт|катк|дот|кс\b|игр|фортнайт|валорант/.test(t)) return 'game';
  if (/ноч|спать|сплю|сон|поздно|луна|звёзд|звезд/.test(t)) return 'night';
  if (/космос|планет|ракет|марс|галакт/.test(t)) return 'space';
  if (/лес|дач|рыб|природ|гриб|озер|море|поход/.test(t)) return 'nature';
  if (/улиц|школ|магаз|гуля|город|автобус|дорог/.test(t)) return 'street';
  return 'room';
}
/** Эмоция по тексту реплики */
export function guessEmotion(text) {
  const t = String(text);
  if (/люблю|❤|обожаю|мил/i.test(t)) return 'love';
  if (/бесит|блин|ужас|задолбал|капец|злой|аргх/i.test(t)) return 'angry';
  if (/\(\(|грустн|жаль|печаль/i.test(t)) return 'sad';
  if (/ха(ха)+|лол|xd|ору|\)\)/i.test(t)) return 'happy';
  if (/!\?|\?!|что\?!|чего\?|серьёзно|серьезно|офигеть|вау/i.test(t) || /!{2,}/.test(t)) return 'surprised';
  if (/\?/.test(t)) return 'question';
  return 'neutral';
}
const SFX = { surprised: 'БА-ДУМ!', angry: 'ГРРР!', happy: 'ХА-ХА!', love: 'ТУК-ТУК', sad: 'ЭХ...', question: 'А?!', sweat: 'ГУЛП', neutral: '' };

/** Сценарий: 3 реплики + слово Клода, место действия, эмоции, подпись рассказчика, звук */
export async function scriptComic(msgs, { background = false } = {}) {
  if (msgs.length < 3) return null;
  const all = msgs.map((m) => m.text).join(' ');
  try {
    if (process.env.CLAUDE_NO_AI === '1') throw new Error('без ИИ');
    const res = await chat([
      { role: 'system', content: `${getSettings().persona}\n\nТы рисуешь страницу комикса из 4 кадров по переписке друзей. Выбери самый смешной/живой момент — три реплики подряд или почти подряд, лучше от разных людей. Реплики можно сократить до 70 символов, сохранив смысл и слова автора (не выдумывай за людей). Четвёртый кадр — твоя короткая смешная реакция-панчлайн (до 70 символов). Без оскорблений.
Ответь строго JSON: {"title": "название серии, 2–5 слов", "scene": "одно из: ${SCENES.join(', ')} — где это могло бы происходить",
"caption": "подпись рассказчика к первому кадру, до 40 символов (например «Тем временем в чате...»)",
"panels": [{"i": номер сообщения, "text": "реплика", "emotion": "одно из: ${EMOTIONS.join(', ')}"}, ×3],
"sfx": "звук для третьего кадра, 1–2 слова капсом (БАМ!, ШОК!, ХРЯСЬ) или пусто",
"claude": "твой панчлайн", "mood": "одно из: ${SPRITE_NAMES.join(', ')}"}` },
      { role: 'user', content: msgs.map((m, i) => `${i}. ${m.name}: ${m.text.slice(0, 200)}`).join('\n') },
    ], { json: true, maxTokens: 600, temperature: 0.9, timeoutMs: 25000, deadlineMs: 50000, background });
    const t = res.text, j = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
    const panels = (j.panels || []).filter((p) => Number.isInteger(p.i) && msgs[p.i]).slice(0, 3).map((p) => {
      const text = clean(p.text || msgs[p.i].text).slice(0, 90) || msgs[p.i].text.slice(0, 90);
      return { uid: msgs[p.i].author_id, name: msgs[p.i].name, text, emotion: EMOTIONS.includes(p.emotion) ? p.emotion : guessEmotion(text) };
    });
    if (panels.length === 3 && j.claude) {
      return {
        title: clean(j.title).slice(0, 40) || 'Серия из жизни сервера', panels, claude: clean(j.claude).slice(0, 90),
        mood: SPRITE_NAMES.includes(j.mood) ? j.mood : 'happy', scene: SCENES.includes(j.scene) ? j.scene : guessScene(all),
        caption: clean(j.caption).slice(0, 44) || CAPTIONS[0], sfx: clean(j.sfx).slice(0, 12) || SFX[panels[2].emotion], ai: true,
      };
    }
  } catch (e) { if (!/без ИИ/.test(e.message)) warn(`Комикс: нейросеть не помогла (${e.message}) — беру последние реплики`); }
  const last = msgs.slice(-3), h = hash(last.map((m) => m.id).join());
  const panels = last.map((m) => ({ uid: m.author_id, name: m.name, text: m.text.slice(0, 90), emotion: guessEmotion(m.text) }));
  return { title: 'Серия из жизни сервера', panels, claude: CLAUDE_LINES[h % CLAUDE_LINES.length], mood: 'happy', scene: guessScene(all), caption: CAPTIONS[h % CAPTIONS.length], sfx: SFX[panels[2].emotion], ai: false };
}

/* ============================ аватарки ============================ */
const AV = 16;
const avCache = new Map(); // uid -> { at, canvas }
const q4 = (v) => Math.min(255, Math.round(v / 85) * 85); // 4 уровня на канал — пиксельный вид и мало цветов для GIF
const hex = (r, g, b) => '#' + [r, g, b].map((v) => q4(v).toString(16).padStart(2, '0')).join('');

/** Аватарка 16×16 из картинки RGBA (усреднение блоков) */
export function pixelize({ width, height, rgba }) {
  const px = new Array(AV * AV).fill(null);
  for (let y = 0; y < AV; y++) for (let x = 0; x < AV; x++) {
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    const x0 = Math.floor(x * width / AV), x1 = Math.max(x0 + 1, Math.floor((x + 1) * width / AV));
    const y0 = Math.floor(y * height / AV), y1 = Math.max(y0 + 1, Math.floor((y + 1) * height / AV));
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
      const d = (j * width + i) * 4, al = rgba[d + 3] / 255;
      r += rgba[d] * al; g += rgba[d + 1] * al; b += rgba[d + 2] * al; a += al; n++;
    }
    if (a / n > 0.5) px[y * AV + x] = hex(r / a, g / a, b / a);
  }
  return { w: AV, h: AV, get: (x, y) => px[y * AV + x] };
}
/** Запасная аватарка: симметричный пиксельный узор по id */
export function identicon(uid) {
  const h = hash(uid), h2 = hash(uid + '!');
  const col = hex(80 + (h & 127), 80 + ((h >> 7) & 127), 80 + ((h >> 14) & 127)), bg = hex(30 + (h2 & 31), 30 + ((h2 >> 5) & 31), 40 + ((h2 >> 10) & 31));
  const px = new Array(AV * AV).fill(bg);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) {
    if ((hash(uid + y * 4 + x) & 3) === 0) continue;
    for (const xx of [x, 7 - x]) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) px[(y * 2 + dy) * AV + xx * 2 + dx] = col;
  }
  return { w: AV, h: AV, get: (x, y) => px[y * AV + x] };
}
async function avatarOf(client, uid) {
  const c = avCache.get(uid);
  if (c && Date.now() - c.at < 6 * 3.6e6) return c.canvas;
  let canvas = null;
  try {
    const u = await client?.users?.fetch?.(uid);
    const url = u?.displayAvatarURL?.({ extension: 'png', size: 64, forceStatic: true });
    if (url) {
      const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (r.ok) canvas = pixelize(decodePNG(Buffer.from(await r.arrayBuffer())));
    }
  } catch (e) { warn(`Комикс: аватарка ${uid} — ${e.message}`); }
  canvas ||= identicon(uid);
  avCache.set(uid, { at: Date.now(), canvas });
  return canvas;
}
/** Цвет одежды: самый «цветной» частый цвет аватарки, иначе — по id */
const SHIRTS = ['#d94f4f', '#3f7fd9', '#3fae6a', '#e0a030', '#8a5ad9', '#e06aa8', '#30a8b8', '#ff7f2a'];
function shirtOf(av, uid) {
  const n = new Map();
  for (let y = 0; y < AV; y++) for (let x = 0; x < AV; x++) {
    const c = av.get(x, y); if (!c) continue;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    if (Math.max(r, g, b) - Math.min(r, g, b) < 80 || Math.max(r, g, b) < 120) continue; // серое и тёмное — не одежда
    n.set(c, (n.get(c) || 0) + 1);
  }
  const best = [...n].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 6 ? best[0] : SHIRTS[hash(uid) % SHIRTS.length];
}

/* ============================ рисование ============================ */
const W = 720, M = 14, G = 10, HEAD = 104, RH = 330, H = HEAD + RH * 2 + G + 46;
const PAGE = '#fbf8f1', INK = '#111111', PAPER = '#ffffff', TEXT = '#141414', ORANGE = '#d97757', SKIN = '#f1c27d';
const IW = W - 2 * M;
const BOXES = [
  { x: M, y: HEAD, w: 290, h: RH },
  { x: M + 290 + G, y: HEAD, w: IW - 290 - G, h: RH },
  { x: M, y: HEAD + RH + G, w: 412, h: RH },
  { x: M + 412 + G, y: HEAD + RH + G, w: IW - 412 - G, h: RH },
];
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Рисование внутри кадра (всё обрезается по его границам) */
function painter(r, b) {
  const rect = (x, y, w, h, c) => {
    const x0 = Math.max(Math.round(x), b.x), y0 = Math.max(Math.round(y), b.y), x1 = Math.min(Math.round(x + w), b.x + b.w), y1 = Math.min(Math.round(y + h), b.y + b.h);
    if (x1 > x0 && y1 > y0) r.rect(x0, y0, x1 - x0, y1 - y0, c);
  };
  const disc = (cx, cy, rad, c) => { for (let dy = -rad; dy <= rad; dy++) { const dx = Math.floor(Math.sqrt(rad * rad - dy * dy)); rect(cx - dx, cy + dy, 2 * dx + 1, 1, c); } };
  const line = (x0, y0, x1, y1, th, c) => { const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2); for (let i = 0; i <= n; i++) rect(x0 + (x1 - x0) * i / n - th / 2, y0 + (y1 - y0) * i / n - th / 2, th, th, c); };
  const sprite = (cv, x, y, k) => { for (let j = 0; j < cv.h; j++) for (let i = 0; i < cv.w; i++) { const c = cv.get(i, j); if (c) rect(x + i * k, y + j * k, k, k, c); } };
  return { r, b, rect, disc, line, sprite };
}

/* ---------- места действия ---------- */
const SCENE_DRAW = {
  street(p, b, R) {
    p.rect(b.x, b.y, b.w, b.h, '#9fd3f0'); p.rect(b.x, b.y, b.w, b.h * 0.18, '#c4e6f8');
    for (let x = b.x - 10; x < b.x + b.w;) {
      const w = 44 + R() * 46, h = 90 + R() * 110, y = b.y + b.h * 0.78 - h;
      p.rect(x, y, w, h, R() < 0.5 ? '#7c8fb0' : '#8e9cb8');
      for (let wy = y + 12; wy < b.y + b.h * 0.74; wy += 20) for (let wx = x + 8; wx < x + w - 10; wx += 16) p.rect(wx, wy, 8, 10, R() < 0.3 ? '#ffe9a0' : '#dfe9f5');
      x += w + 4;
    }
    p.rect(b.x, b.y + b.h * 0.76, b.w, b.h * 0.24, '#bdb8ad'); p.rect(b.x, b.y + b.h * 0.76, b.w, 4, '#8a847a');
    for (let x = b.x + 20; x < b.x + b.w; x += 46) p.rect(x, b.y + b.h * 0.76, 3, b.h * 0.24, '#a39d92');
    const lx = b.x + 30 + R() * (b.w - 60);
    p.rect(lx, b.y + b.h * 0.3, 6, b.h * 0.47, '#3b3f46'); p.rect(lx - 10, b.y + b.h * 0.3, 26, 8, '#3b3f46'); p.rect(lx - 8, b.y + b.h * 0.3 + 8, 22, 6, '#ffe066');
  },
  room(p, b, R) {
    p.rect(b.x, b.y, b.w, b.h, '#eadcbc');
    for (let x = b.x; x < b.x + b.w; x += 26) p.rect(x, b.y, 8, b.h * 0.78, '#e2d1aa');
    const wx = b.x + 20 + R() * Math.max(10, b.w - 150), wy = b.y + 30;
    p.rect(wx - 6, wy - 6, 112, 96, '#ffffff'); p.rect(wx, wy, 100, 84, '#9fd3f0'); p.rect(wx, wy + 60, 100, 24, '#c4e6f8');
    p.rect(wx + 47, wy, 6, 84, '#ffffff'); p.rect(wx, wy + 39, 100, 6, '#ffffff');
    const px = wx + 140 < b.x + b.w - 60 ? wx + 140 : b.x + 16;
    p.rect(px, b.y + 40, 54, 70, '#2a2f3a'); p.rect(px + 5, b.y + 45, 44, 60, ORANGE); p.rect(px + 15, b.y + 60, 24, 24, '#fbf8f1');
    p.rect(b.x, b.y + b.h * 0.78, b.w, b.h * 0.22, '#a8794e');
    for (let y = b.y + b.h * 0.78 + 14; y < b.y + b.h; y += 16) p.rect(b.x, y, b.w, 3, '#8f633d');
    const dx = R() < 0.5 ? b.x + 10 : b.x + b.w - 150;
    p.rect(dx, b.y + b.h * 0.6, 140, 12, '#6b4a2f'); p.rect(dx + 10, b.y + b.h * 0.6 + 12, 8, b.h * 0.18, '#5a3d26'); p.rect(dx + 122, b.y + b.h * 0.6 + 12, 8, b.h * 0.18, '#5a3d26');
    p.rect(dx + 40, b.y + b.h * 0.6 - 52, 64, 46, '#2a2f3a'); p.rect(dx + 45, b.y + b.h * 0.6 - 47, 54, 34, '#5fb6ff'); p.rect(dx + 66, b.y + b.h * 0.6 - 6, 12, 6, '#2a2f3a');
  },
  nature(p, b, R) {
    p.rect(b.x, b.y, b.w, b.h, '#a8dcf5');
    for (let i = 0; i < 3; i++) { const cx = b.x + R() * b.w, cy = b.y + 30 + R() * 50; for (let k = 0; k < 4; k++) p.disc(cx + k * 16 - 24, cy + (k % 2) * 6, 14, '#ffffff'); }
    p.disc(b.x + b.w * 0.25, b.y + b.h * 1.05, b.h * 0.45, '#78c860'); p.disc(b.x + b.w * 0.8, b.y + b.h * 1.1, b.h * 0.5, '#62b04e');
    for (let i = 0; i < 2; i++) { const tx = b.x + 20 + R() * (b.w - 40); p.rect(tx - 6, b.y + b.h * 0.45, 12, b.h * 0.35, '#7a5230'); p.disc(tx, b.y + b.h * 0.42, 34, '#3f8f3a'); p.disc(tx - 10, b.y + b.h * 0.38, 14, '#55a84c'); }
    p.rect(b.x, b.y + b.h * 0.8, b.w, b.h * 0.2, '#6cb84f');
    for (let i = 0; i < 18; i++) p.rect(b.x + R() * b.w, b.y + b.h * 0.82 + R() * b.h * 0.15, 4, 4, ['#ffffff', '#ffe066', '#ff8fb0'][i % 3]);
  },
  night(p, b, R) {
    p.rect(b.x, b.y, b.w, b.h, '#141a3a'); p.rect(b.x, b.y + b.h * 0.45, b.w, b.h * 0.3, '#1e2752');
    for (let i = 0; i < 50; i++) p.rect(b.x + R() * b.w, b.y + R() * b.h * 0.6, 2 + (i % 3 === 0 ? 2 : 0), 2 + (i % 3 === 0 ? 2 : 0), '#ffffff');
    const mx = b.x + b.w * (0.2 + R() * 0.6); p.disc(mx, b.y + 50, 26, '#f5f0c8'); p.disc(mx + 8, b.y + 44, 6, '#ddd6a5'); p.disc(mx - 9, b.y + 58, 4, '#ddd6a5');
    for (let x = b.x - 10; x < b.x + b.w;) {
      const w = 50 + R() * 40, h = 60 + R() * 70, y = b.y + b.h * 0.8 - h;
      p.rect(x, y, w, h, '#0c0f22'); for (let k = 0; k < 3; k++) p.rect(x + 8 + R() * (w - 20), y + 10 + R() * (h - 24), 8, 10, '#ffd76a');
      x += w + 6;
    }
    p.rect(b.x, b.y + b.h * 0.8, b.w, b.h * 0.2, '#0a0c18');
  },
  game(p, b, R) {
    p.rect(b.x, b.y, b.w, b.h, '#7ec8f5'); p.rect(b.x + b.w - 70, b.y + 20, 36, 36, '#ffe066');
    const s = 24, base = b.y + b.h * 0.72;
    for (let x = b.x, i = 0; x < b.x + b.w; x += s, i++) {
      const top = base - Math.round(Math.sin(i * 0.7 + R()) * 1.2) * s;
      p.rect(x, top, s, s, '#5dbb3f'); p.rect(x, top + s - 6, s, 6, '#4a9a31');
      for (let y = top + s; y < b.y + b.h; y += s) { p.rect(x, y, s, s, y > top + 3 * s ? '#8a8a8a' : '#8b5a2b'); p.rect(x + 4 + (i * 7) % 12, y + 6, 4, 4, y > top + 3 * s ? '#707070' : '#7a4d24'); }
    }
    const tx = b.x + 30 + R() * (b.w - 90);
    for (let k = 0; k < 4; k++) p.rect(tx + s, base - (k + 1) * s - s, s, s, '#6b4a2f');
    for (let k = 0; k < 9; k++) p.rect(tx + (k % 3) * s, base - 6 * s - Math.floor(k / 3) * s, s, s, k % 2 ? '#3e8e2e' : '#4fa23a');
  },
  space(p, b, R) {
    p.rect(b.x, b.y, b.w, b.h, '#0b0b1a');
    for (let i = 0; i < 14; i++) p.disc(b.x + R() * b.w, b.y + R() * b.h, 10 + R() * 18, '#1c1540');
    for (let i = 0; i < 60; i++) p.rect(b.x + R() * b.w, b.y + R() * b.h, 2, 2, i % 5 ? '#ffffff' : '#ffe066');
    const px = b.x + b.w * (0.25 + R() * 0.5), py = b.y + b.h * 0.3;
    p.rect(px - 70, py - 3, 140, 6, '#e0b080'); p.disc(px, py, 40, '#c07a4a'); p.rect(px - 36, py - 10, 72, 6, '#a8653a'); p.rect(px - 70, py + 2, 140, 4, '#e0b080');
    p.rect(b.x, b.y + b.h * 0.82, b.w, b.h * 0.18, '#5a5a6a'); for (let i = 0; i < 6; i++) p.disc(b.x + R() * b.w, b.y + b.h * 0.9, 10, '#4a4a58');
  },
};
function focusLines(p, b, cx, cy) {
  p.rect(b.x, b.y, b.w, b.h, '#ffffff');
  const R = rng(hash(`${cx}:${cy}`));
  for (let i = 0; i < 64; i++) {
    const a = i / 64 * Math.PI * 2 + R() * 0.05, r0 = 120 + R() * 60, r1 = 520;
    p.line(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0, cx + Math.cos(a) * r1, cy + Math.sin(a) * r1, 1 + Math.floor(R() * 3), '#2b2b2b');
  }
}

/* ---------- персонажи ---------- */
/** Человечек в полный рост с головой-аватаркой. u — размер «пикселя» (рост 40u), footY — линия ног */
function drawChar(p, cx, footY, u, c, { pose = 'idle', emotion = 'neutral' } = {}) {
  const top = footY - 40 * u, o = Math.max(2, Math.round(u / 2));
  const parts = [
    [cx - 2 * u, top + 15 * u, 4 * u, 3 * u, SKIN],
    [cx - 6 * u, top + 17 * u, 12 * u, 11 * u, c.shirt],
    [cx - 9 * u, top + 17 * u, 3 * u, 10 * u, c.shirt], [cx - 9 * u, top + 27 * u, 3 * u, 2 * u, SKIN],
    [cx - 5 * u, top + 28 * u, 4 * u, 9 * u, '#2d3a55'], [cx + 1 * u, top + 28 * u, 4 * u, 9 * u, '#2d3a55'],
    [cx - 6 * u, top + 37 * u, 5 * u, 3 * u, '#262626'], [cx + 1 * u, top + 37 * u, 5 * u, 3 * u, '#262626'],
  ];
  if (pose === 'wave') parts.push([cx + 6 * u, top + 6 * u, 3 * u, 12 * u, c.shirt], [cx + 6 * u, top + 4 * u, 3 * u, 2 * u, SKIN]);
  else if (pose === 'point') parts.push([cx + 6 * u, top + 18 * u, 9 * u, 3 * u, c.shirt], [cx + 15 * u, top + 18 * u, 2 * u, 3 * u, SKIN]);
  else parts.push([cx + 6 * u, top + 17 * u, 3 * u, 10 * u, c.shirt], [cx + 6 * u, top + 27 * u, 3 * u, 2 * u, SKIN]);
  for (const [x, y, w, h] of parts) p.rect(x - o, y - o, w + 2 * o, h + 2 * o, INK);
  p.disc(cx, top + 8 * u, Math.round(8.6 * u) + o, INK);
  for (const [x, y, w, h, col] of parts) p.rect(x, y, w, h, col);
  p.rect(cx - 2 * u, top + 17 * u, 4 * u, 2 * u, '#ffffff'); // воротник
  for (let j = 0; j < AV; j++) for (let i = 0; i < AV; i++) {
    if ((i - 7.5) ** 2 + (j - 7.5) ** 2 > 8.4 ** 2) continue;
    p.rect(cx - 8 * u + i * u, top + j * u, u, u, c.av.get(i, j) || SKIN);
  }
  emotionMark(p, cx + 9 * u, top + u, u, emotion);
  return { headX: cx, headY: top + 8 * u, top };
}
function emotionMark(p, x, y, u, e) {
  const k = Math.max(2, Math.round(u * 0.8));
  if (e === 'surprised') { p.rect(x, y - 6 * k, 3 * k, 8 * k, '#e03a3a'); p.rect(x, y + 4 * k, 3 * k, 3 * k, '#e03a3a'); p.rect(x + 5 * k, y - 4 * k, 2 * k, 2 * k, INK); p.rect(x - 4 * k, y - 5 * k, 2 * k, 2 * k, INK); }
  else if (e === 'question') { p.r.text('?', x, y - 6 * k, { k: Math.round(k * 1.4), color: '#3f7fd9', shadow: INK }); }
  else if (e === 'angry') { for (const [dx, dy] of [[0, 0], [5, 0], [0, 5], [5, 5]]) { p.rect(x + dx * k, y + dy * k - 4 * k, 3 * k, k, '#e03a3a'); p.rect(x + dx * k + (dx ? 0 : 2 * k), y + dy * k - 4 * k, k, 3 * k, '#e03a3a'); } }
  else if (e === 'sweat') { p.disc(x + 2 * k, y + 4 * k, 2 * k, '#6fc3ff'); p.rect(x + 2 * k - k / 2, y, k, 3 * k, '#6fc3ff'); }
  else if (e === 'love') { for (const [dx, dy] of [[1, 0], [2, 0], [4, 0], [5, 0], [0, 1], [1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 1], [1, 2], [2, 2], [3, 2], [4, 2], [5, 2], [2, 3], [3, 3], [4, 3], [3, 4]]) p.rect(x + dx * k, y - 4 * k + dy * k, k, k, '#e8456b'); }
  else if (e === 'happy') { for (const [dx, dy] of [[0, 0], [8, -5]]) { p.rect(x + dx * k, y + dy * k - k, k, 3 * k, '#ffc61a'); p.rect(x + dx * k - k, y + dy * k, 3 * k, k, '#ffc61a'); } }
  else if (e === 'sad') { p.rect(x - 20 * k, y + 10 * k, k, 3 * k, '#6fc3ff'); p.rect(x - 20 * k, y + 14 * k, k, 2 * k, '#6fc3ff'); }
}
function nameTag(p, x, y, name) {
  const t = String(name).slice(0, 16), w = Raster.textWidth(t, 2) + 14;
  const bx = Math.max(p.b.x + 6, Math.min(x - w / 2, p.b.x + p.b.w - w - 6));
  p.rect(bx, y, w, 22, INK); p.r.text(t, bx + 7, y + 4, { k: 2, color: '#ffffff' });
}

/* ---------- облачка ---------- */
function roundRect(p, x, y, w, h, rad, c) { p.rect(x + rad, y, w - 2 * rad, h, c); p.rect(x, y + rad, w, h - 2 * rad, c); for (const [cx, cy] of [[x + rad, y + rad], [x + w - rad - 1, y + rad], [x + rad, y + h - rad - 1], [x + w - rad - 1, y + h - rad - 1]]) p.disc(cx, cy, rad, c); }
/** Облачко с хвостиком к точке (ax, ay); возвращает нижнюю границу */
function bubble(p, text, ax, ay, { top, left, maxW = 300, color = PAPER, k = 2 } = {}) {
  const b = p.b, lines = Raster.wrap(text, k, Math.min(maxW, b.w - 40) - 24, 6);
  const tw = Math.max(...lines.map((l) => Raster.textWidth(l, k)));
  const bw = Math.max(70, tw + 30), lh = (7 + 3) * k, bh = lines.length * lh + 18;
  const bx = left ?? Math.max(b.x + 8, Math.min(ax - bw / 2, b.x + b.w - bw - 8)), by = top ?? b.y + 12;
  const sx = Math.max(bx + 24, Math.min(ax, bx + bw - 24)), sy = by + bh - 6;
  const ex = sx + (ax - sx) * 0.6, ey = sy + Math.min(70, Math.max(18, (ay - sy) * 0.6));
  const tailRows = (pad, c) => { for (let y = sy; y <= ey + pad; y++) { const t = (y - sy) / Math.max(1, ey - sy), w = Math.max(1, 20 * (1 - t)) + pad * 2; p.rect(sx + (ex - sx) * t - w / 2, y, w, 1, c); } };
  tailRows(3, INK);
  roundRect(p, bx - 3, by - 3, bw + 6, bh + 6, 14, INK);
  roundRect(p, bx, by, bw, bh, 12, color);
  tailRows(0, color);
  lines.forEach((l, i) => p.r.text(l, bx + (bw - Raster.textWidth(l, k)) / 2, by + 10 + i * lh, { k, color: TEXT }));
  return by + bh;
}
function captionBox(p, text) {
  const b = p.b, lines = Raster.wrap(text, 2, b.w * 0.7, 2), w = Math.max(...lines.map((l) => Raster.textWidth(l, 2))) + 20, h = lines.length * 20 + 12;
  p.rect(b.x, b.y, w + 4, h + 4, INK); p.rect(b.x, b.y, w, h, '#fff3b0');
  lines.forEach((l, i) => p.r.text(l, b.x + 10, b.y + 8 + i * 20, { k: 2, color: TEXT }));
  return b.y + h + 4;
}
function sfxText(p, text, x, y, k = 5) {
  if (!text) return;
  for (const [dx, dy] of [[-3, 0], [3, 0], [0, -3], [0, 3], [3, 3]]) p.r.text(text, x + dx, y + dy, { k, color: INK, align: 'right' });
  p.r.text(text, x, y, { k, color: '#ffd23f', align: 'right' });
}

/* ---------- кадры ---------- */
const poseOf = (e) => (e === 'happy' || e === 'love' ? 'wave' : e === 'surprised' || e === 'angry' || e === 'question' ? 'point' : 'idle');
function panelTalk(r, b, s, i, cast, R) {
  const p = painter(r, b), line = s.panels[i];
  SCENE_DRAW[s.scene](p, b, R);
  const foot = b.y + b.h - 34, others = cast.filter((c) => c.uid !== line.uid).slice(0, i === 0 ? 1 : 2);
  others.forEach((c, j) => drawChar(p, b.x + 50 + j * 70, foot - 6, 3, c, { emotion: i === 1 && j === 0 ? 'sweat' : 'neutral' }));
  const sp = cast.find((c) => c.uid === line.uid);
  const cx = others.length ? b.x + b.w - Math.min(110, b.w * 0.32) : b.x + b.w / 2;
  const h = drawChar(p, cx, foot, 4, sp, { pose: poseOf(line.emotion), emotion: line.emotion });
  nameTag(p, cx, b.y + b.h - 28, sp.name);
  const top = i === 0 && s.caption ? captionBox(p, s.caption) + 8 : undefined;
  bubble(p, line.text, h.headX - 30, h.top - 6, { top, maxW: b.w * 0.8 });
}
function panelClose(r, b, s, cast, R) {
  const p = painter(r, b), line = s.panels[2], sp = cast.find((c) => c.uid === line.uid);
  const cx = b.x + 120;
  if (['surprised', 'angry', 'love', 'question'].includes(line.emotion)) focusLines(p, b, cx, b.y + b.h * 0.55);
  else SCENE_DRAW[s.scene](p, b, R);
  const h = drawChar(p, cx, b.y + 64 + 40 * 7, 7, sp, { pose: poseOf(line.emotion), emotion: line.emotion });
  nameTag(p, cx, b.y + b.h - 28, sp.name);
  const left = h.headX + 9 * 7 + 14;
  bubble(p, line.text, h.headX + 50, h.headY - 10, { left, maxW: b.x + b.w - left - 10, top: b.y + 14 });
  sfxText(p, s.sfx, b.x + b.w - 16, b.y + b.h - 62);
}
function panelClaude(r, b, s, cast, R) {
  const p = painter(r, b);
  SCENE_DRAW[s.scene](p, b, R);
  const foot = b.y + b.h - 30;
  cast.slice(0, 2).forEach((c, j) => drawChar(p, b.x + 40 + j * 56, foot, 3, c, { emotion: 'sweat' }));
  const k = 6, sx = b.x + b.w - 26 * k - 6, sy = foot - 24 * k;
  p.sprite(spriteCanvas(s.mood), sx, sy, k);
  nameTag(p, sx + 13 * k, b.y + b.h - 28, 'Клод');
  bubble(p, s.claude, sx + 8 * k, sy + 4, { maxW: b.w - 30, color: '#fff1e8' });
}

/** Все цвета страницы в палитру GIF (до 255): если не влезли — огрубить */
function fitPalette(frames) {
  const seen = new Set(), last = frames.at(-1).buf;
  for (let i = 0; i < last.length && seen.size <= 255; i += 4) seen.add((last[i] << 16) | (last[i + 1] << 8) | last[i + 2]);
  if (seen.size <= 255) return;
  for (const f of frames) for (let i = 0; i < f.buf.length; i += 4) for (let c = 0; c < 3; c++) f.buf[i + c] = q4(f.buf[i + c]);
}

/** Страница комикса → { gif, png }. script — из scriptComic + у каждой реплики av; footer — подпись снизу */
export function renderComic(script, { footer = '', series = 1 } = {}) {
  const s = { scene: 'room', caption: '', sfx: '', mood: 'happy', ...script };
  if (!SCENE_DRAW[s.scene]) s.scene = 'room';
  const cast = [];
  for (const l of s.panels) if (!cast.some((c) => c.uid === l.uid)) cast.push({ uid: l.uid, name: l.name, av: l.av || identicon(l.uid || l.name), shirt: l.shirt || shirtOf(l.av || identicon(l.uid || l.name), l.uid || l.name) });
  const R = rng(hash(s.title + s.panels.map((l) => l.text).join()));
  const base = new Raster(W, H, PAGE);
  // шапка
  base.sprite(spriteCanvas('happy'), M + 4, 14, 3);
  const tk = Raster.textWidth(s.title, 5) <= W - 140 ? 5 : Raster.textWidth(s.title, 4) <= W - 140 ? 4 : 3;
  base.text(s.title, W / 2 + 30, 22, { k: tk, color: INK, align: 'center', shadow: ORANGE });
  base.text(`СЕРИЯ #${series}`, M, 74, { k: 2, color: ORANGE });
  base.text('НАРИСОВАЛ / КЛОД', W - M, 74, { k: 2, color: '#6b6b6b', align: 'right' });
  base.rect(M, HEAD - 12, IW, 4, INK);
  for (const b of BOXES) { base.rect(b.x, b.y, b.w, b.h, '#ece6d8'); base.text('?', b.x + b.w / 2, b.y + b.h / 2 - 14, { k: 4, color: '#d4ccba', align: 'center' }); base.frame(b.x - 2, b.y - 2, b.w + 4, b.h + 4, 4, INK); }
  base.text(footer, M, H - 30, { k: 2, color: '#6b6b6b' });
  base.text('CLAUDE COMICS', W - M, H - 30, { k: 2, color: ORANGE, align: 'right' });
  const frames = [cloneRaster(base)];
  const draw = [
    (b) => panelTalk(base, b, s, 0, cast, R), (b) => panelTalk(base, b, s, 1, cast, R),
    (b) => panelClose(base, b, s, cast, R), (b) => panelClaude(base, b, s, cast, R),
  ];
  draw.forEach((fn, i) => { const b = BOXES[i]; fn(b); base.frame(b.x - 2, b.y - 2, b.w + 4, b.h + 4, 4, INK); frames.push(cloneRaster(base)); });
  fitPalette(frames);
  return { gif: rastersToGif(frames, [60, 180, 180, 200, 1000], { loop: false }), png: frames.at(-1).png() };
}

/** Собрать комикс по каналу. before — до какого момента брать переписку */
export async function makeComic({ client, ch, channelName = '', before = Date.now(), background = false } = {}) {
  const msgs = pickMessages(ch, { before });
  const s = await scriptComic(msgs, { background });
  if (!s) return null;
  for (const p of s.panels) p.av = await avatarOf(client, p.uid);
  const series = (kv.get('comic:n') || 0) + 1;
  kv.set('comic:n', series);
  const { gif } = renderComic(s, { footer: `${channelName ? '#' + channelName + ' - ' : ''}${fmtDate(before)}`, series });
  info(`📺 Комикс #${series} «${s.title}» (${s.scene})${s.ai ? '' : ' (без ИИ)'}`);
  return { ...s, series, file: new AttachmentBuilder(gif, { name: 'claude-comic.gif' }) };
}

/* ============================ команды ============================ */
export const comicCommands = [
  new SlashCommandBuilder().setName('comic').setDescription('📺 Клод нарисует комикс по последним сообщениям чата').toJSON(),
  new ContextMenuCommandBuilder().setName('Комикс Клода').setType(ApplicationCommandType.Message).toJSON(),
];

export async function onComicCommand(it) {
  const menu = it.isMessageContextMenuCommand?.() && it.commandName === 'Комикс Клода';
  if (!menu && it.commandName !== 'comic') return false;
  const lim = aiCommandLimit({ commandName: 'comic', user: it.user });
  if (lim) { await it.reply({ content: lim, flags: MessageFlags.Ephemeral }); return true; }
  await it.deferReply();
  try {
    const before = menu ? it.targetMessage.createdTimestamp + 1 : Date.now();
    const c = await makeComic({ client: it.client, ch: it.channelId, channelName: it.channel?.name || '', before });
    if (!c) { await it.editReply('📺 Для комикса нужно хотя бы три сообщения в этом канале — поболтайте, и я нарисую 🙂'); return true; }
    await it.editReply({ content: `📺 **${c.title}** · серия #${c.series}`, files: [c.file], allowedMentions: { parse: [] } });
  } catch (e) {
    warn(`Комикс: ${e.message}`);
    await it.editReply('📺 Не получилось нарисовать комикс — попробуй ещё раз чуть позже.').catch(() => {});
  }
  return true;
}
