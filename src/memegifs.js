/**
 * 🎞️ Мем-гифки с Клодом: известные мем-форматы, перерисованные пиксельно и с Клодом в главной роли.
 * Это свои версии форматов («всё нормально», «нет/да», «две кнопки», «мозг растёт», «переубеди меня»,
 * «удивлённый», «стонкс», «ждун»), а не копии чужих картинок.
 * renderMemeGif(id, texts) → Buffer (GIF 320×240); chatMemeGif(channelId) — ИИ подбирает шаблон и подписи по чату.
 */
import { Raster, rastersToGif } from './pixel.js';
import { claude, resetSprites, line, disc, poly, star, bubble, C } from './modgif/core.js';
import { db } from './db.js';
import { chat } from './ai.js';
import { getSettings } from './settings.js';
import { parseJson } from './memory.js';

const W = 320, H = 240;
const wrap = (s, k, w, n) => Raster.wrap(String(s || ''), k, w, n);
/** Классическая мем-подпись: белый текст с чёрной обводкой */
function cap(r, s, x, y, { k = 2, w = W - 16, lines = 2, color = '#ffffff', align = 'center' } = {}) {
  const ls = wrap(s, k, w, lines);
  ls.forEach((l, i) => {
    const yy = y + i * (8 * k + 3);
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [1, -1], [-1, 1]]) r.text(l, x + dx * Math.max(1, k / 2), yy + dy * Math.max(1, k / 2), { k, color: '#000000', align });
    r.text(l, x, yy, { k, color, align });
  });
  return ls.length;
}
/** Чёрный текст в белой табличке (для панелей) */
function plate(r, s, x, y, w, h, { k = 2 } = {}) {
  r.rect(x, y, w, h, '#ffffff'); r.frame(x, y, w, h, 2, '#121218');
  let kk = k, ls = wrap(s, kk, w - 12, Math.max(1, Math.floor((h - 4) / (8 * kk + 3))));
  if (wrap(s, kk, w - 12, 99).length > ls.length && kk > 1) { kk = 1; ls = wrap(s, kk, w - 12, 8); }
  const th = ls.length * (8 * kk + 3) - 3;
  ls.forEach((l, i) => r.text(l, x + w / 2, y + (h - th) / 2 + i * (8 * kk + 3), { k: kk, color: '#121218', align: 'center' }));
}
const flame = (r, x, base, f, i, s = 1) => {
  const h = (18 + ((f * 7 + i * 13) % 14)) * s;
  poly(r, [[x, base], [x + 7 * s, base - h], [x + 14 * s, base]], C.flame);
  poly(r, [[x + 3 * s, base], [x + 7 * s, base - h * 0.6], [x + 11 * s, base]], C.flameL);
};

export const MEME_TEMPLATES = [
  { id: 'fine', name: '🔥 Всё нормально', slots: ['подпись сверху (что происходит)'], fallback: ['КОГДА СЕРВЕР ГОРИТ, А ТЫ ДЕЛАЕШЬ ВИД'],
    hint: 'вокруг всё горит, а Клод спокойно пьёт чай и говорит «всё нормально» — про ситуацию, когда всё плохо, но делаем вид, что ок',
    draw(r, f, t) {
      r.rect(0, 0, W, H, '#7a4a2a'); r.rect(0, 150, W, 90, '#4a2c18');
      r.rect(0, 0, W, 50, '#3b2a24'); for (let i = 0; i < 6; i++) disc(r, 30 + i * 55 + (f % 3) * 3, 38 + (i % 2) * 8, 18, '#55504b');
      for (let i = 0; i < 12; i++) flame(r, i * 27 - 4, 240, f, i, 1.4);
      for (let i = 0; i < 4; i++) flame(r, 262 + (i % 2) * 22, 150 - i * 30, f, i + 5, 1);
      r.rect(70, 150, 130, 10, C.wood); r.rect(80, 160, 8, 40, C.woodD); r.rect(182, 160, 8, 40, C.woodD);
      claude(r, 'happy', { x: 76, y: 66, k: 4 });
      r.rect(176, 132, 16, 18, '#ffffff'); r.rect(192, 136, 5, 8, '#ffffff'); r.rect(178, 134, 12, 4, '#7a4f26');
      if (f % 4 < 2) for (let i = 0; i < 3; i++) r.rect(180 + i * 4, 120 - ((f + i) % 3) * 4, 2, 6, '#dddddd');
      if (f >= 4) { bubble(r, 146, 66, 170, 38); r.text('ВСЁ НОРМАЛЬНО', 231, 78, { k: 2, color: '#121218', align: 'center' }); }
      cap(r, t[0], W / 2, 6);
    } },
  { id: 'drake', name: '🙅 Нет / да', slots: ['что Клод отвергает', 'что Клод выбирает'], fallback: ['ДЕЛАТЬ ДОМАШКУ', 'ЛОВИТЬ РЫБУ С ДВОЙНЫМ КРЮЧКОМ'],
    hint: 'две панели: сверху Клод с отвращением отворачивается от первого варианта, снизу радостно одобряет второй',
    draw(r, f, t) {
      r.rect(0, 0, W, H, '#121218');
      r.rect(0, 0, 130, 119, '#f2c14e'); r.rect(0, 121, 130, 119, '#f2c14e');
      claude(r, 'angry', { x: 6 + (f < 6 ? [0, -3, 3, 0][f % 4] : 0), y: 16, k: 4, flip: true });
      r.rect(96, 56, 24, 10, C.body); r.rect(112, 44, 8, 22, C.body); // ладонь «нет»
      claude(r, f >= 6 ? 'excited' : 'happy', { x: 8, y: 136 + (f >= 6 && f % 2 ? -3 : 0), k: 4 });
      r.rect(100, 190, 22, 8, C.body); r.rect(116, 176, 6, 22, C.body); // палец «да»
      plate(r, t[0], 134, 4, 182, 111);
      plate(r, t[1], 134, 125, 182, 111);
      if (f >= 6) { star(r, 300, 136, 2); star(r, 146, 224, 2); }
      if (f < 6 && f % 2) { line(r, 140, 10, 310, 108, 3, '#e5484d'); line(r, 310, 10, 140, 108, 3, '#e5484d'); }
    } },
  { id: 'buttons', name: '🔴 Две кнопки', slots: ['кнопка 1', 'кнопка 2'], fallback: ['СПАТЬ', 'ЕЩЁ ОДНА КАТКА'],
    hint: 'Клод потеет, не в силах выбрать между двумя кнопками — два одинаково желанных или одинаково плохих варианта',
    draw(r, f, t) {
      r.rect(0, 0, W, H, '#cfd8e3'); r.rect(0, 0, W, 108, '#9aa7b8');
      for (const [i, x] of [[0, 18], [1, 166]]) {
        const on = f % 6 < 3 ? i === 0 : i === 1;
        r.rect(x, 14, 136, 84, '#e6e6e6'); r.frame(x, 14, 136, 84, 2, '#555555');
        disc(r, x + 68, 82, 14, on ? '#ff4040' : '#c02a2a'); disc(r, x + 68, 79, 11, on ? '#ff7070' : '#e04040');
        plate(r, t[i], x + 4, 17, 128, 48);
      }
      const hx = f % 6 < 3 ? 86 : 234;
      r.rect(hx - 4, 98, 10, 22, C.body); r.rect(hx - 8, 116, 18, 12, C.body);
      claude(r, 'shocked', { x: 96, y: 120, k: 4 });
      for (let i = 0; i < 3; i++) { const y = 130 + ((f * 6 + i * 20) % 50); r.rect(108 + i * 40, y, 4, 7, '#62a8ff'); r.rect(109 + i * 40, y - 3, 2, 3, '#62a8ff'); }
    } },
  { id: 'brain', name: '🧠 Мозг растёт', slots: ['уровень 1', 'уровень 2', 'уровень 3', 'уровень 4 (гениальный)'], fallback: ['ПИСАТЬ В ЧАТ', 'ПИСАТЬ КЛОДУ', 'ЖЕНИТЬСЯ НА КЛОДЕ', 'КУПИТЬ КЛОДУ ПЕЧЕНЬКУ'],
    hint: 'четыре ступени: чем ниже, тем «умнее» (на деле абсурднее) идея, мозг Клода светится всё сильнее',
    n: 14,
    draw(r, f, t) {
      r.rect(0, 0, W, H, '#000000');
      const cols = ['#f4b6c2', '#ffd34d', '#9fe3ff', '#ffffff'];
      for (let i = 0; i < 4; i++) {
        if (f < i * 3) break;
        const y = i * 60;
        r.rect(0, y, 190, 58, '#ffffff'); plate(r, t[i], 2, y + 2, 186, 54);
        r.rect(192, y, 128, 58, i === 3 ? '#1a1040' : '#0b0b1a');
        const R = 14 + i * 3, cx = 256, cy = y + 29;
        if (i >= 2) for (let a = 0; a < 12; a++) { const ang = (a * Math.PI) / 6 + f * 0.2; line(r, cx + Math.cos(ang) * (R + 2), cy + Math.sin(ang) * (R + 2), cx + Math.cos(ang) * (R + 8 + i * 3), cy + Math.sin(ang) * (R + 8 + i * 3), 2, cols[i]); }
        disc(r, cx, cy, R, cols[i]); disc(r, cx - R / 3, cy - 2, R / 3, i === 3 ? '#ffffff' : '#e08aa0');
        claude(r, i === 3 ? 'party' : i === 2 ? 'excited' : 'thinking', { x: 196, y: y + 14, k: 1 });
      }
    } },
  { id: 'sign', name: '🪧 Переубеди меня', slots: ['спорное мнение Клода'], fallback: ['ПОКЕР — ЭТО НЕ АЗАРТ, А МАТЕМАТИКА'],
    hint: 'Клод сидит за столиком с табличкой со спорным мнением и предлагает переубедить его',
    draw(r, f, t) {
      r.rect(0, 0, W, 150, '#8fd3ff'); r.rect(0, 150, W, 90, '#5ed38a'); disc(r, 270, 34, 16, '#ffd34d');
      for (let i = 0; i < 3; i++) disc(r, 40 + i * 90 + (f % 12) * 2, 30 + (i % 2) * 14, 12, '#ffffff');
      claude(r, f % 12 === 7 ? 'sleepy' : 'cool', { x: 20, y: 60, k: 4 });
      r.rect(120, 118, 190, 12, '#7a4f26'); r.rect(130, 130, 8, 60, '#5a3519'); r.rect(292, 130, 8, 60, '#5a3519');
      r.rect(126, 126, 190, 100, '#ffffff'); r.frame(126, 126, 190, 100, 2, '#121218');
      plate(r, t[0], 130, 130, 182, 64);
      r.text('ПЕРЕУБЕДИ МЕНЯ', 221, 204, { k: 2, color: '#e5484d', align: 'center' });
      r.rect(160, 102, 14, 16, '#ffffff'); r.rect(162, 104, 10, 4, '#7a4f26');
    } },
  { id: 'surprised', name: '😮 Удивлённый Клод', slots: ['что сделал', 'чего не ожидал'], fallback: ['КЛОД: ВЫКИДЫВАЕТ ЗА БАН-ВОРД', 'Я, КОТОРЫЙ ЕГО СКАЗАЛ:'],
    hint: 'первая строка — очевидная причина, вторая — реакция «как так?!», и Клод в шоке, хотя сам виноват',
    draw(r, f, t) {
      r.rect(0, 0, W, H, '#ffe9a8');
      r.rect(0, 0, W, 84, '#ffffff'); r.rect(0, 84, W, 2, '#121218');
      wrap(t[0], 2, W - 16, 2).forEach((l, i) => r.text(l, 8, 4 + i * 19, { k: 2, color: '#121218' }));
      wrap(t[1], 2, W - 16, 2).forEach((l, i) => r.text(l, 8, 44 + i * 19, { k: 2, color: '#121218' }));
      const k = f < 5 ? 4 : Math.min(6, 4 + (f - 4));
      claude(r, f < 5 ? 'neutral' : 'shocked', { x: Math.round(W / 2 - 13 * k), y: 92 + (f < 5 ? 8 : 0) - (k - 4) * 8, k });
      if (f >= 6) { r.text('!', 30, 110, { k: 5, color: '#e5484d' }); r.text('!', 278, 120, { k: 5, color: '#e5484d' }); }
    } },
  { id: 'stonks', name: '📈 Стонкс', slots: ['подпись сверху', 'большое слово (СТОНКС / НЕ СТОНКС)'], fallback: ['КУПИЛ КЛОДКОИН ПО 100', 'СТОНКС'],
    hint: 'Клод в костюме на фоне графика: удачная (или нелепая) «финансовая» идея; второй слот — «СТОНКС» или «НЕ СТОНКС»',
    draw(r, f, t) {
      const down = /НЕ\s*СТОНКС/i.test(String(t[1] || ''));
      r.rect(0, 0, W, H, '#0b1a3a');
      for (let x = 0; x < W; x += 20) r.rect(x, 0, 1, H, '#163063');
      for (let y = 0; y < H; y += 20) r.rect(0, y, W, 1, '#163063');
      const pts = []; for (let i = 0; i <= 8; i++) pts.push([20 + i * 36, down ? 70 + i * 16 + ((i * 37) % 3) * 10 : 210 - i * 18 - ((i * 37) % 3) * 10]);
      const n = Math.min(8, Math.floor(f * 0.9) + 1);
      for (let i = 0; i < n; i++) line(r, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], 4, down ? '#e5484d' : '#5ed38a');
      const [ex, ey] = pts[n]; poly(r, down ? [[ex - 8, ey - 8], [ex + 10, ey + 6], [ex - 6, ey + 10]] : [[ex - 8, ey + 8], [ex + 10, ey - 6], [ex - 6, ey - 10]], down ? '#e5484d' : '#5ed38a');
      claude(r, down ? 'sad' : 'cool', { x: 10, y: 96, k: 4 });
      r.rect(40, 176, 44, 20, '#1d1d24'); r.rect(58, 176, 8, 18, '#e5484d');
      cap(r, t[0], W / 2, 6, { k: 2 });
      if (f >= 6) cap(r, t[1] || 'СТОНКС', 210, 200, { k: 3, w: 200, lines: 1, color: down ? '#ffb0b0' : '#ffffff' });
    } },
  { id: 'wait', name: '⏳ Ждун', slots: ['чего Клод ждёт'], fallback: ['КОГДА ДРУГ НАПИСАЛ «ЩА, 5 МИНУТ»'],
    hint: 'Клод так долго ждёт, что зарос паутиной: про бесконечное ожидание',
    draw(r, f, t) {
      r.rect(0, 0, W, H, '#2b2a33'); r.rect(0, 180, W, 60, '#3a3842');
      r.rect(60, 160, 200, 10, '#7a4f26'); r.rect(70, 170, 8, 30, '#5a3519'); r.rect(242, 170, 8, 30, '#5a3519');
      claude(r, 'sleepy', { x: 108, y: 78, k: 4 });
      const web = Math.min(5, Math.floor(f / 2) + 1);
      for (let i = 0; i < web; i++) { line(r, 0, 0, 30 + i * 18, 60 - i * 8, 1, '#cfcfcf'); line(r, W, 0, W - 30 - i * 18, 60 - i * 8, 1, '#cfcfcf'); }
      for (let i = 1; i < web; i++) { line(r, 10 * i, 12 * i, 30 + (i - 1) * 18 + 4, 60 - i * 8, 1, '#9f9f9f'); }
      disc(r, 270, 110, 18, '#ffffff'); disc(r, 270, 110, 15, '#121218'); disc(r, 270, 110, 13, '#ffffff');
      const a = (f / 12) * Math.PI * 2; line(r, 270, 110, 270 + Math.cos(a) * 11, 110 + Math.sin(a) * 11, 2, '#e5484d'); line(r, 270, 110, 270 + Math.cos(a / 12) * 7, 110 + Math.sin(a / 12) * 7, 2, '#121218');
      if (f % 4 < 2) r.text('Z', 200, 70 - (f % 4) * 4, { k: 2, color: '#9fe3ff' });
      cap(r, t[0], W / 2, 196, { k: 2 });
      cap(r, 'ЖДУ...', W / 2, 6, { k: 2 });
    } },
];

/** Собрать гифку: id шаблона и подписи (по слотам) */
export function renderMemeGif(id, texts = []) {
  const T = MEME_TEMPLATES.find((x) => x.id === id) || MEME_TEMPLATES[0];
  const t = T.slots.map((_, i) => String(texts[i] ?? T.fallback[i] ?? '').toUpperCase().slice(0, 90));
  resetSprites();
  const n = T.n || 12, frames = [], delays = [];
  for (let f = 0; f < n; f++) { const r = new Raster(W, H, '#000000'); T.draw(r, f, t); frames.push(r); delays.push(f === n - 1 ? 160 : 14); }
  return rastersToGif(frames, delays, { loop: true });
}

/** ИИ выбирает подходящий шаблон и пишет подписи по последним сообщениям канала */
export async function chatMemeGif(channelId, { template = null } = {}) {
  const recent = db.prepare('SELECT author_name, content FROM messages WHERE channel_id = ? AND is_bot = 0 ORDER BY created_at DESC LIMIT 30').all(channelId).reverse();
  const list = template ? MEME_TEMPLATES.filter((x) => x.id === template) : MEME_TEMPLATES;
  try {
    const res = await chat([
      { role: 'system', content: `${getSettings().persona}\n\nСделай смешной мем про то, что происходит в чате. Выбери ОДИН шаблон и заполни его подписи (коротко, до 40 символов каждая, по-русски, без оскорблений и без имён, если человек мог бы обидеться):\n${list.map((x) => `- ${x.id}: ${x.hint}. Подписи: ${x.slots.join('; ')}`).join('\n')}\nОтвет строго JSON: {"template": "id", "texts": ["…", "…"]}` },
      { role: 'user', content: recent.map((m) => `${m.author_name}: ${(m.content || '').slice(0, 150)}`).join('\n') || 'В чате тихо.' },
    ], { json: true, maxTokens: 300, temperature: 1, timeoutMs: 20000, deadlineMs: 40000 });
    const j = parseJson(res.text);
    const T = list.find((x) => x.id === j?.template) || list[0];
    const texts = Array.isArray(j?.texts) ? j.texts.map(String) : [];
    if (texts.filter(Boolean).length < T.slots.length) throw new Error('мало подписей');
    return { id: T.id, texts: texts.slice(0, T.slots.length) };
  } catch {
    const T = list[Math.floor(Math.random() * list.length)];
    return { id: T.id, texts: T.fallback };
  }
}
