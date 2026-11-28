/**
 * Wrapped — итоги года в стиле Spotify Wrapped: пиксельная карточка для каждого и для сервера.
 * /wrapped в любой момент («пока что за год»), 31 декабря — автоматически в главный канал.
 */
import { SlashCommandBuilder, AttachmentBuilder, EmbedBuilder } from 'discord.js';
import { db, getUser, kv, userFacts } from './db.js';
import { getSettings } from './settings.js';
import { chat } from './ai.js';
import { local, localDayStart, MONTHS_GEN, tz } from './time.js';
import { STOP } from './memory.js';
import { spriteCanvas } from './sprites.js';
import { Raster } from './pixel.js';
import { getLevel, userAchievements } from './levels.js';
import { info, warn } from './logger.js';

const range = (year) => [localDayStart(year, 1, 1), localDayStart(year + 1, 1, 1)];
const hourFmt = () => new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: tz() });
const dayFmt = () => new Intl.DateTimeFormat('en-CA', { timeZone: tz() });

function wordsOf(rows, limit = 5) {
  const freq = new Map();
  for (const { content } of rows) {
    const clean = (content || '').toLowerCase().replace(/ё/g, 'е').replace(/https?:\/\/\S+/g, ' ')
      .replace(/\[вложение:[^\]]*\]|\[стикер:[^\]]*\]|@\S+|<[^>]+>/g, ' ');
    for (const w of clean.match(/[\p{L}]{3,}/gu) || []) {
      if (STOP.has(w) || w.length > 16) continue;
      freq.set(w, (freq.get(w) || 0) + 1);
    }
  }
  return [...freq].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([w, n]) => ({ w, n }));
}

function voiceMs(userId, from, to) {
  try {
    const rows = userId
      ? db.prepare('SELECT start, end FROM voice_sessions WHERE user_id = ? AND start < ? AND (end IS NULL OR end > ?)').all(userId, to, from)
      : db.prepare('SELECT start, end FROM voice_sessions WHERE start < ? AND (end IS NULL OR end > ?)').all(to, from);
    return rows.reduce((a, r) => a + Math.max(0, Math.min(r.end || Date.now(), to) - Math.max(r.start, from)), 0);
  } catch { return 0; }
}

/** Пары общения за год: ответ = 3, реплики подряд = 1 */
function pairsOfYear(from, to) {
  const rows = db.prepare(`SELECT id, channel_id, author_id, reply_to, created_at FROM messages
    WHERE created_at >= ? AND created_at < ? AND is_bot = 0 ORDER BY channel_id, created_at`).all(from, to);
  const authorOf = new Map(rows.map((r) => [r.id, r.author_id]));
  const w = new Map();
  const add = (a, b, n) => { if (!a || !b || a === b) return; const k = a < b ? `${a}|${b}` : `${b}|${a}`; w.set(k, (w.get(k) || 0) + n); };
  let prev = null;
  for (const r of rows) {
    if (r.reply_to && authorOf.has(r.reply_to)) add(r.author_id, authorOf.get(r.reply_to), 3);
    if (prev && prev.channel_id === r.channel_id && r.created_at - prev.created_at < 5 * 60e3) add(prev.author_id, r.author_id, 1);
    prev = r;
  }
  return w;
}

export function wrappedStats(userId, year = local().y) {
  const [from, to] = range(year);
  const rows = db.prepare('SELECT id, content, created_at FROM messages WHERE author_id = ? AND is_bot = 0 AND created_at >= ? AND created_at < ?').all(userId, from, to);
  const u = getUser(userId);
  const hours = new Array(24).fill(0);
  const days = new Map();
  const hf = hourFmt(), df = dayFmt();
  let words = 0;
  for (const r of rows) {
    hours[Number(hf.format(new Date(r.created_at))) % 24]++;
    const k = df.format(new Date(r.created_at));
    days.set(k, (days.get(k) || 0) + 1);
    words += ((r.content || '').match(/[\p{L}\p{N}]+/gu) || []).length;
  }
  const peakHour = hours.indexOf(Math.max(...hours));
  const bestDay = [...days].sort((a, b) => b[1] - a[1])[0] || null;
  const ranks = db.prepare(`SELECT author_id, COUNT(*) AS n FROM messages WHERE is_bot = 0 AND created_at >= ? AND created_at < ?
    AND author_id NOT LIKE 'panel-%' GROUP BY author_id ORDER BY n DESC`).all(from, to);
  const place = ranks.findIndex((r) => r.author_id === userId) + 1;
  const total = ranks.reduce((a, r) => a + r.n, 0) || 1;
  let friend = null;
  for (const [k, n] of pairsOfYear(from, to)) {
    const [a, b] = k.split('|');
    if (a !== userId && b !== userId) continue;
    const other = a === userId ? b : a;
    if (!friend || n > friend.n) friend = { id: other, n };
  }
  const botReplies = db.prepare(`SELECT COUNT(*) AS n FROM messages b JOIN messages m ON m.id = b.reply_to
    WHERE b.is_bot = 1 AND m.author_id = ? AND b.created_at >= ? AND b.created_at < ?`).get(userId, from, to).n;
  return {
    userId, year, name: u?.display_name || 'кто-то',
    msgs: rows.length, words, share: rows.length / total, place, people: ranks.length,
    peakHour, bestDay: bestDay ? { key: bestDay[0], n: bestDay[1] } : null,
    activeDays: days.size, topWords: wordsOf(rows, 5),
    friend: friend ? { name: getUser(friend.id)?.display_name || '?', n: friend.n } : null,
    voiceMs: voiceMs(userId, from, to), botReplies,
    level: getLevel(userId).level, achievements: userAchievements(userId).length,
    affinity: u?.affinity || 0,
    nightShare: rows.length ? (hours.slice(0, 5).reduce((a, b) => a + b, 0)) / rows.length : 0,
    sample: rows.filter((r) => (r.content || '').length >= 15 && (r.content || '').length <= 160 && !/https?:|\[вложение/.test(r.content))
      .sort(() => Math.random() - 0.5).slice(0, 40).map((r) => r.content),
  };
}

/** «Кем ты был» по правилам — если ИИ недоступен */
function ruleTitle(s) {
  if (s.nightShare > 0.3) return { title: 'Ночная сова', mood: 'sleepy' };
  if (s.place === 1) return { title: 'Голос сервера', mood: 'excited' };
  if (s.voiceMs > 50 * 3.6e6) return { title: 'Житель войса', mood: 'cool' };
  if (s.affinity > 0.45) return { title: 'Лучший друг Клода', mood: 'love' };
  if (s.msgs < 50) return { title: 'Тихий гений', mood: 'thinking' };
  return { title: 'Душа компании', mood: 'happy' };
}

async function aiFlavor(s) {
  const key = `wrapped:${s.userId}:${s.year}`;
  const cached = kv.get(key);
  if (cached && Date.now() - cached.at < 6 * 3.6e6) return cached;
  const base = ruleTitle(s);
  let out = { ...base, phrase: s.sample.sort((a, b) => b.length - a.length)[0] || '', comment: '' };
  if (s.msgs >= 10) {
    try {
      const facts = userFacts(s.userId).slice(0, 8).map((f) => f.fact);
      const res = await chat([
        { role: 'system', content: `${getSettings().persona}\n\nТы делаешь «Wrapped» — итоги года для друга с сервера. Ответь строго JSON:
{"title": "кем он был в этом году, 1–3 слова, смешно и по-доброму", "phrase": "самая смешная или характерная его фраза — ТОЧНО одна из списка, без изменений", "comment": "одно тёплое шуточное предложение-итог", "mood": "одно из: happy, excited, love, cool, thinking, sleepy, party, shocked"}` },
        { role: 'user', content: `Имя: ${s.name}\nСообщений: ${s.msgs}, место по активности: ${s.place} из ${s.people}\nЛюбимые слова: ${s.topWords.map((w) => w.w).join(', ') || '—'}\nПик активности: ${s.peakHour}:00\nВойс: ${Math.round(s.voiceMs / 3.6e6)} ч\nЛучший друг: ${s.friend?.name || '—'}\nФакты: ${facts.join('; ') || '—'}\n\nЕго фразы:\n${s.sample.slice(0, 30).map((t, i) => `${i + 1}. ${t}`).join('\n')}` },
      ], { json: true, maxTokens: 500, temperature: 0.9, timeoutMs: 25000, deadlineMs: 50000 });
      const j = JSON.parse(res.text.slice(res.text.indexOf('{'), res.text.lastIndexOf('}') + 1));
      out = {
        title: String(j.title || base.title).slice(0, 40),
        phrase: s.sample.includes(j.phrase) ? j.phrase : out.phrase,
        comment: String(j.comment || '').slice(0, 200),
        mood: ['happy', 'excited', 'love', 'cool', 'thinking', 'sleepy', 'party', 'shocked'].includes(j.mood) ? j.mood : base.mood,
      };
    } catch (e) { warn(`Wrapped (ИИ): ${e.message}`); }
  }
  out.at = Date.now();
  kv.set(key, out);
  return out;
}

/* ---------- отрисовка ---------- */
const PAL = { bg: '#17130f', card: '#26201a', line: '#3a3128', text: '#f3ebe1', muted: '#a99d8f', accent: '#d97757', accent2: '#eb9b7d', gold: '#ffd34d', green: '#5ed38a', blue: '#62a8ff', purple: '#a77bff' };
const fmtH = (ms) => { const h = Math.floor(ms / 3.6e6); return h ? `${h} Ч ${Math.floor((ms % 3.6e6) / 60000)} МИН` : `${Math.floor(ms / 60000)} МИН`; };
const fmtDayKey = (k) => { const [, m, d] = k.split('-').map(Number); return `${d} ${MONTHS_GEN[m - 1]}`; };

function header(r, title, sub) {
  r.rect(0, 0, r.w, 64, PAL.accent);
  for (let x = 0; x < r.w; x += 16) r.rect(x, 60, 8, 4, '#b5583b');
  r.text(title, 18, 14, { k: 3, color: '#1a0f0a' });
  r.text(sub, 18, 40, { k: 2, color: '#3b1d10' });
}

function statBox(r, x, y, w, label, value, color = PAL.text) {
  r.rect(x, y, w, 58, PAL.card);
  r.frame(x, y, w, 58, 2, PAL.line);
  r.text(label, x + 10, y + 10, { k: 2, color: PAL.muted });
  const vk = Raster.textWidth(value, 3) <= w - 20 ? 3 : 2;
  r.text(value, x + 10, y + 30, { k: vk, color });
}

export function renderWrapped(s, f) {
  const W = 520;
  const r = new Raster(W, 1100, PAL.bg);
  header(r, `CLAUDE WRAPPED ${s.year}`, `ИТОГИ ГОДА · ${s.name}`.slice(0, 38));
  // большая цифра + Клод
  let y = 84;
  r.text(String(s.msgs), 20, y, { k: 7, color: PAL.accent2, shadow: '#3b1d10' });
  r.text('СООБЩЕНИЙ', 22, y + 60, { k: 2, color: PAL.muted });
  r.text(`${(s.share * 100).toFixed(1)}% ВСЕГО ЧАТА · #${s.place || '-'} ИЗ ${s.people}`, 22, y + 82, { k: 2, color: PAL.text });
  r.sprite(spriteCanvas(f.mood || 'happy'), W - 26 * 5 - 14, y - 10, 5);
  y += 124;
  // кем ты был
  r.rect(16, y, W - 32, 72, '#3b261d'); r.frame(16, y, W - 32, 72, 3, PAL.accent);
  r.text('КЕМ ТЫ БЫЛ В ЭТОМ ГОДУ', 30, y + 12, { k: 2, color: PAL.accent2 });
  const tk = Raster.textWidth(f.title, 4) <= W - 64 ? 4 : 3;
  r.text(f.title, 30, y + 34, { k: tk, color: PAL.gold, shadow: '#000000' });
  y += 90;
  // сетка цифр
  const cw = (W - 32 - 12) / 2;
  const boxes = [
    ['ЛУЧШИЙ ДРУГ', s.friend?.name || '—', PAL.green],
    ['ВРЕМЯ В ВОЙСЕ', s.voiceMs ? fmtH(s.voiceMs) : '0 МИН', PAL.blue],
    ['ПИК АКТИВНОСТИ', `${String(s.peakHour).padStart(2, '0')}:00`, PAL.text],
    ['ЛУЧШИЙ ДЕНЬ', s.bestDay ? `${fmtDayKey(s.bestDay.key)} (${s.bestDay.n})` : '—', PAL.text],
    ['ДНЕЙ В ЧАТЕ', String(s.activeDays), PAL.text],
    ['СЛОВ НАПИСАНО', String(s.words), PAL.text],
    ['ОТВЕТОВ КЛОДА', String(s.botReplies), PAL.accent2],
    ['УРОВЕНЬ · АЧИВКИ', `${s.level} · ${s.achievements}`, PAL.purple],
  ];
  boxes.forEach(([l, v, c], i) => statBox(r, 16 + (i % 2) * (cw + 12), y + Math.floor(i / 2) * 68, cw, l, v, c));
  y += Math.ceil(boxes.length / 2) * 68 + 8;
  // любимые слова
  if (s.topWords.length) {
    r.text('ЛЮБИМЫЕ СЛОВА', 20, y, { k: 2, color: PAL.muted });
    y += 22;
    const maxN = s.topWords[0].n;
    s.topWords.forEach((w, i) => {
      const bw = Math.max(20, Math.round((W - 200) * (w.n / maxN)));
      r.rect(20, y, bw, 18, [PAL.accent, PAL.accent2, '#c98a4b', '#b5583b', '#8e4a33'][i]);
      r.text(w.w, 26, y + 2, { k: 2, color: '#1a0f0a' });
      r.text(String(w.n), 30 + bw, y + 2, { k: 2, color: PAL.muted });
      y += 24;
    });
    y += 10;
  }
  // фраза года
  if (f.phrase) {
    r.text('ФРАЗА ГОДА', 20, y, { k: 2, color: PAL.muted });
    y += 22;
    r.text('"', 20, y, { k: 4, color: PAL.accent });
    y = r.para(f.phrase, 46, y + 4, { k: 2, maxWidth: W - 70, maxLines: 5, color: PAL.text });
    y += 12;
  }
  if (f.comment) {
    y = r.para(f.comment, 20, y, { k: 2, maxWidth: W - 40, maxLines: 4, color: PAL.accent2 });
    y += 10;
  }
  r.rect(0, y + 6, W, 26, PAL.card);
  r.text(`CLAUDE · ${s.year}`, W / 2, y + 12, { k: 2, color: PAL.muted, align: 'center' });
  return r.png(y + 32);
}

export function serverStats(year = local().y) {
  const [from, to] = range(year);
  const top = db.prepare(`SELECT author_id, MAX(author_name) AS name, COUNT(*) AS n FROM messages WHERE is_bot = 0 AND created_at >= ? AND created_at < ?
    AND author_id NOT LIKE 'panel-%' GROUP BY author_id ORDER BY n DESC`).all(from, to);
  const total = top.reduce((a, r) => a + r.n, 0);
  const rows = db.prepare('SELECT content, created_at FROM messages WHERE is_bot = 0 AND created_at >= ? AND created_at < ?').all(from, to);
  const days = new Map();
  const df = dayFmt();
  for (const r of rows) { const k = df.format(new Date(r.created_at)); days.set(k, (days.get(k) || 0) + 1); }
  const bestDay = [...days].sort((a, b) => b[1] - a[1])[0];
  const pair = [...pairsOfYear(from, to)].sort((a, b) => b[1] - a[1])[0];
  const botMsgs = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE is_bot = 1 AND created_at >= ? AND created_at < ?').get(from, to).n;
  const fav = db.prepare("SELECT display_name, affinity FROM users WHERE id NOT LIKE 'panel-%' AND msg_count > 0 ORDER BY affinity DESC LIMIT 1").get();
  return {
    year, total, people: top.length, top: top.slice(0, 5).map((t) => ({ name: getUser(t.author_id)?.display_name || t.name, n: t.n })),
    topWords: wordsOf(rows, 5), bestDay: bestDay ? { key: bestDay[0], n: bestDay[1] } : null,
    pair: pair ? pair[0].split('|').map((id) => getUser(id)?.display_name || '?') : null,
    voiceMs: voiceMs(null, from, to), botMsgs, fav: fav?.display_name || null, activeDays: days.size,
  };
}

export function renderServerWrapped(s) {
  const W = 520;
  const r = new Raster(W, 1100, PAL.bg);
  header(r, `SERVER WRAPPED ${s.year}`, 'ИТОГИ ГОДА ВСЕГО СЕРВЕРА');
  let y = 84;
  r.text(String(s.total), 20, y, { k: 7, color: PAL.accent2, shadow: '#3b1d10' });
  r.text(`СООБЩЕНИЙ · ${s.people} ЧЕЛОВЕК · ${s.activeDays} ДНЕЙ`, 22, y + 60, { k: 2, color: PAL.muted });
  r.sprite(spriteCanvas('party'), W - 26 * 5 - 14, y - 10, 5);
  y += 100;
  r.text('САМЫЕ АКТИВНЫЕ', 20, y, { k: 2, color: PAL.muted });
  y += 24;
  const medals = [PAL.gold, '#c9d1d9', '#c98a4b', PAL.muted, PAL.muted];
  const maxN = s.top[0]?.n || 1;
  s.top.forEach((t, i) => {
    r.text(`${i + 1}.`, 20, y, { k: 3, color: medals[i] });
    r.text(t.name, 60, y, { k: 3, color: PAL.text });
    r.rect(60, y + 26, Math.round((W - 160) * (t.n / maxN)), 6, medals[i]);
    r.text(String(t.n), W - 20, y, { k: 2, color: PAL.muted, align: 'right' });
    y += 42;
  });
  y += 6;
  const cw = (W - 32 - 12) / 2;
  const boxes = [
    ['ПАРА ГОДА', s.pair ? `${s.pair[0]} + ${s.pair[1]}` : '—', '#ff7eb6'],
    ['ВОЙС ЗА ГОД', fmtH(s.voiceMs), PAL.blue],
    ['ЖАРКИЙ ДЕНЬ', s.bestDay ? `${fmtDayKey(s.bestDay.key)} (${s.bestDay.n})` : '—', PAL.text],
    ['ЛЮБИМЧИК КЛОДА', s.fav || '—', PAL.accent2],
    ['СЛОВО ГОДА', s.topWords[0]?.w || '—', PAL.gold],
    ['КЛОД НАПИСАЛ', `${s.botMsgs} РАЗ`, PAL.purple],
  ];
  const twoLine = boxes.map(([l, v, c]) => [l, v, c]);
  twoLine.forEach(([l, v, c], i) => statBox(r, 16 + (i % 2) * (cw + 12), y + Math.floor(i / 2) * 68, cw, l, v, c));
  y += Math.ceil(boxes.length / 2) * 68 + 8;
  r.rect(0, y + 6, W, 26, PAL.card);
  r.text(`CLAUDE · ${s.year} · С НАСТУПАЮЩИМ!`, W / 2, y + 12, { k: 2, color: PAL.muted, align: 'center' });
  return r.png(y + 32);
}

export async function userWrappedPng(userId, year = local().y) {
  const s = wrappedStats(userId, year);
  const f = await aiFlavor(s);
  return { png: renderWrapped(s, f), stats: s, flavor: f };
}

/* ---------- команда и автопост ---------- */
export const wrappedCommands = [
  new SlashCommandBuilder().setName('wrapped').setDescription('Итоги года: пиксельная карточка в стиле Spotify Wrapped')
    .addUserOption((o) => o.setName('кто').setDescription('Чьи итоги (по умолчанию твои)').setRequired(false))
    .addBooleanOption((o) => o.setName('сервер').setDescription('Итоги всего сервера').setRequired(false)),
].map((c) => c.toJSON());

export async function onWrappedCommand(it) {
  if (it.commandName !== 'wrapped') return false;
  await it.deferReply();
  const { y, m, d } = local();
  const partial = !(m === 12 && d === 31);
  const note = partial ? `_Итоги ${y} года на сегодня — финальные придут 31 декабря_` : '';
  if (it.options.getBoolean('сервер')) {
    const png = renderServerWrapped(serverStats(y));
    await it.editReply({ content: note || undefined, files: [new AttachmentBuilder(png, { name: `server-wrapped-${y}.png` })] });
    return true;
  }
  const u = it.options.getUser('кто') || it.user;
  const { png, stats } = await userWrappedPng(u.id, y);
  if (!stats.msgs) { await it.editReply({ content: 'В этом году тут ещё ни одного сообщения 👀' }); return true; }
  await it.editReply({ content: note || undefined, files: [new AttachmentBuilder(png, { name: `wrapped-${y}.png` })] });
  return true;
}

export async function postWrapped({ channelId, year, bot }) {
  const s = serverStats(year);
  await bot.send(channelId, {
    content: `🎁 **CLAUDE WRAPPED ${year}** 🎁\nГод подходит к концу — вот каким он был для нашего сервера! Ниже — личные итоги для каждого.`,
    files: [new AttachmentBuilder(renderServerWrapped(s), { name: `server-wrapped-${year}.png` })],
  });
  const [from, to] = range(year);
  const people = db.prepare(`SELECT author_id, COUNT(*) AS n FROM messages WHERE is_bot = 0 AND created_at >= ? AND created_at < ?
    AND author_id NOT LIKE 'panel-%' GROUP BY author_id HAVING n >= 20 ORDER BY n DESC LIMIT 15`).all(from, to);
  for (const p of people) {
    if (getUser(p.author_id)?.ignored) continue;
    try {
      const { png, flavor } = await userWrappedPng(p.author_id, year);
      await bot.send(channelId, {
        content: `**${getUser(p.author_id)?.display_name}** — ${flavor.title}${flavor.comment ? `\n> ${flavor.comment}` : ''}`,
        files: [new AttachmentBuilder(png, { name: `wrapped-${year}.png` })],
      });
    } catch (e) { warn(`Wrapped для ${p.author_id}: ${e.message}`); }
  }
  info(`Wrapped ${year} отправлен: сервер + ${people.length} человек`);
}
