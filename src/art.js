/**
 * Картинки-карточки и рисование:
 *  - /draw — ИИ рисует пиксель-арт 16×16 (JSON: палитра + сетка), мы превращаем в PNG;
 *  - /quote и «Цитата Клода» (ПКМ по сообщению) — пиксельная карточка-цитата;
 *  - открытка на день рождения.
 */
import { chat } from './ai.js';
import { getSettings } from './settings.js';
import { Raster } from './pixel.js';
import { spriteCanvas } from './sprites.js';
import { fmtDate } from './time.js';
import { warn } from './logger.js';

const BG = '#17130f';

/* ---------- /draw ---------- */
const SIZE = 16;
function normalizeArt(j) {
  const palette = {};
  for (const [k, v] of Object.entries(j.palette || {})) {
    const ch = String(k)[0];
    if (ch && ch !== '.' && /^#?[0-9a-f]{6}$/i.test(String(v))) palette[ch] = String(v).startsWith('#') ? String(v) : `#${v}`;
  }
  let grid = Array.isArray(j.grid) ? j.grid : String(j.grid || '').split('\n');
  grid = grid.map((row) => String(row).replace(/\s/g, '')).filter((r) => r.length).slice(0, SIZE);
  while (grid.length < SIZE) grid.push('');
  grid = grid.map((row) => [...row.padEnd(SIZE, '.')].slice(0, SIZE).map((c) => (palette[c] ? c : '.')).join(''));
  const filled = grid.join('').replace(/\./g, '').length;
  return { title: String(j.title || '').slice(0, 40), palette, grid, filled };
}

export async function drawPixelArt(prompt) {
  const ask = async (extra = '') => {
    const res = await chat([
      { role: 'system', content: `Ты — пиксель-художник. Рисуешь в сетке ${SIZE}×${SIZE}.
Ответь СТРОГО JSON без пояснений:
{"title": "короткое название по-русски", "palette": {"k": "#1a1a1a", "a": "#rrggbb", ...}, "grid": ["${'.'.repeat(SIZE)}", ... ровно ${SIZE} строк по ${SIZE} символов]}
Правила: "." — прозрачный фон; каждый другой символ — ключ из palette (до 8 цветов). Объект крупный, по центру, занимает большую часть сетки; тёмный контур; 2–3 оттенка для объёма и блик. Узнаваемый силуэт важнее деталей.${extra}` },
      { role: 'user', content: `Нарисуй: ${prompt}` },
    ], { json: true, maxTokens: 1800, temperature: 0.7, timeoutMs: 35000, deadlineMs: 70000 });
    const t = res.text;
    return normalizeArt(JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)));
  };
  let art;
  try { art = await ask(); } catch (e) { warn(`/draw: ${e.message}`); }
  if (!art || art.filled < 25) art = await ask(' Прошлая попытка была пустой — обязательно заполни сетку рисунком.');
  if (art.filled < 10) throw new Error('пустой рисунок');
  return art;
}

export function renderArt(art, prompt, author) {
  const k = 22, pad = 24, W = SIZE * k + pad * 2;
  const r = new Raster(W, W + 130, BG);
  // шахматный «холст»
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) r.rect(pad + x * k, pad + y * k, k, k, (x + y) % 2 ? '#221c17' : '#2a231c');
  art.grid.forEach((row, y) => [...row].forEach((c, x) => { if (art.palette[c]) r.rect(pad + x * k, pad + y * k, k, k, art.palette[c]); }));
  r.frame(pad - 4, pad - 4, SIZE * k + 8, SIZE * k + 8, 4, '#d97757');
  let y = pad + SIZE * k + 18;
  r.text(art.title || prompt, pad, y, { k: 3, color: '#f3ebe1' });
  y += 30;
  r.para(`КЛОД НАРИСОВАЛ ДЛЯ ${author}`, pad, y, { k: 2, maxWidth: W - pad * 2 - 80, maxLines: 2, color: '#a99d8f' });
  r.sprite(spriteCanvas('happy'), W - pad - 26 * 3, y - 24, 3);
  return r.png();
}

/* ---------- цитата ---------- */
export function renderQuote({ text, author, ts, mood = 'thinking' }) {
  const W = 640, pad = 32;
  const r = new Raster(W, 900, '#0f0c0a');
  r.rect(0, 0, 10, 900, '#d97757');
  r.text('"', pad, 22, { k: 8, color: '#d97757' });
  const clean = String(text || '').replace(/<a?:\w+:\d+>/g, '').replace(/https?:\/\/\S+/g, '').trim() || '...';
  const k = clean.length > 140 ? 2 : 3;
  let y = r.para(clean, pad + 10, 86, { k, maxWidth: W - pad * 2 - 120, maxLines: k === 3 ? 7 : 12, color: '#f3ebe1', lineGap: 4 });
  y += 18;
  r.rect(pad + 10, y, 40, 4, '#d97757');
  r.text(`- ${author}`, pad + 10, y + 16, { k: 3, color: '#eb9b7d' });
  if (ts) r.text(fmtDate(ts), pad + 10, y + 48, { k: 2, color: '#6f655b' });
  const sy = Math.max(30, y + 70 - 24 * 4);
  r.sprite(spriteCanvas(mood), W - pad - 26 * 4, sy, 4);
  return r.png(Math.max(y + 80, sy + 24 * 4 + 20));
}

/* ---------- открытка на ДР ---------- */
const CAKE = [
  '.....y..y..y.....',
  '.....c..c..c.....',
  '.....c..c..c.....',
  '..ppppppppppppp..',
  '..pwpwpwpwpwpwp..',
  '..ppppppppppppp..',
  '..bbbbbbbbbbbbb..',
  '..brbbbrbbbrbbb..',
  '..bbbbbbbbbbbbb..',
  'ggggggggggggggggg',
];
export function renderBirthday(name, age) {
  const W = 560, H = 420;
  const r = new Raster(W, H, '#1d1530');
  const conf = ['#ff7eb6', '#ffd34d', '#62a8ff', '#5ed38a', '#d97757', '#a77bff'];
  for (let i = 0; i < 90; i++) r.rect((i * 97) % W, (i * 53 + i * i) % H, 6, 6, conf[i % conf.length]);
  r.rect(20, 20, W - 40, 80, '#2b1f45');
  r.frame(20, 20, W - 40, 80, 4, '#ffd34d');
  r.text('С ДНЁМ РОЖДЕНИЯ!', W / 2, 46, { k: 4, color: '#ffd34d', align: 'center', shadow: '#000000' });
  const nk = Raster.textWidth(name, 5) <= W - 60 ? 5 : 3;
  r.text(name, W / 2, 124, { k: nk, color: '#ffffff', align: 'center', shadow: '#000000' });
  if (age) r.text(`${age}!`, W / 2, 124 + nk * 7 + 14, { k: 3, color: '#ff7eb6', align: 'center' });
  r.sprite(spriteCanvas('party'), 50, 210, 7);
  const map = { y: '#ffd34d', c: '#f4f4f4', p: '#ff7eb6', w: '#ffffff', b: '#8e4a33', r: '#e5484d', g: '#c9c3bd' };
  CAKE.forEach((row, y) => [...row].forEach((c, x) => { if (map[c]) r.rect(320 + x * 12, 250 + y * 12, 12, 12, map[c]); }));
  r.text('ОТ КЛОДА И ВСЕГО СЕРВЕРА', W / 2, H - 30, { k: 2, color: '#c9c3bd', align: 'center' });
  return r.png();
}
