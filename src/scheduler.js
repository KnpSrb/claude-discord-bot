/**
 * Планировщик:
 *  - ежедневная сводка за вчера (текст от ИИ + топ активных + фраза дня + график);
 *  - Клод сам начинает разговор, когда в чате долго тихо и ему хочется пообщаться.
 */
import { db, kv, saveMessage, userFacts } from './db.js';
import { getSettings } from './settings.js';
import { chat } from './ai.js';
import { getMood, moodPrompt, MOODS } from './mood.js';
import { relationLabel, parseJson } from './memory.js';
import { parseTags } from './brain.js';
import { renderDailyChart } from './chart.js';
import { spriteGifPath } from './sprites.js';
import { info, warn } from './logger.js';
import { stats } from './stats.js';
import { dueEvents, markEventAsked } from './events.js';
import { getLevel, levelOf, ACHIEVEMENTS } from './levels.js';
import { voiceLeaderboard, fmtDur } from './voice.js';
import { backupTick } from './backup.js';
import { aiBudgetLow } from './guardian.js';

let bot = null; // { sendTo, isReady, botId, channelName }
export function attachBot(api) { bot = api; }

const tz = () => getSettings().personality.timezone;
function tzOffsetMs(at = new Date()) {
  const local = new Date(at.toLocaleString('en-US', { timeZone: tz() }));
  const utc = new Date(at.toLocaleString('en-US', { timeZone: 'UTC' }));
  return local - utc;
}
const dayStart = (ts) => { const off = tzOffsetMs(new Date(ts)); return Math.floor((ts + off) / 864e5) * 864e5 - off; };
const localHour = (ts = Date.now()) => new Date(ts + tzOffsetMs(new Date(ts))).getUTCHours();
const fmtDay = (ts) => new Date(ts).toLocaleDateString('ru-RU', { timeZone: tz(), day: 'numeric', month: 'long' });
const hhmm = (ts) => new Date(ts).toLocaleTimeString('ru-RU', { timeZone: tz(), hour: '2-digit', minute: '2-digit' });
const clip = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);

/** Самый активный канал за неделю (или заданный в настройках) */
export function mainChannelId(kind = 'summary') {
  const set = getSettings()[kind]?.channelId;
  if (set) return set;
  return db.prepare(`SELECT channel_id, COUNT(*) AS n FROM messages
    WHERE guild_id IS NOT NULL AND channel_id != 'panel-test' AND created_at > ?
    GROUP BY channel_id ORDER BY n DESC LIMIT 1`).get(Date.now() - 7 * 864e5)?.channel_id || null;
}

/* ================= сводка ================= */
export async function buildSummary({ from, to, title }) {
  const msgs = db.prepare(`SELECT * FROM messages WHERE created_at >= ? AND created_at < ? AND channel_id != 'panel-test' ORDER BY created_at`).all(from, to);
  const human = msgs.filter((m) => !m.is_bot);
  if (human.length < 3) return null;

  const top = db.prepare(`SELECT author_name, author_id, COUNT(*) AS n FROM messages
    WHERE created_at >= ? AND created_at < ? AND is_bot = 0 AND channel_id != 'panel-test'
    GROUP BY author_id ORDER BY n DESC LIMIT 5`).all(from, to);
  const hours = new Array(24).fill(0);
  for (const m of human) hours[localHour(m.created_at)]++;
  const mood = db.prepare('SELECT * FROM mood_log WHERE ts >= ? AND ts < ? ORDER BY ts').all(from, to);
  const labelCount = {};
  for (const r of mood) labelCount[r.label] = (labelCount[r.label] || 0) + 1;
  const mainMood = Object.entries(labelCount).sort((a, b) => b[1] - a[1])[0]?.[0] || getMood().label;

  // выборка сообщений для ИИ — равномерно по дню
  const step = Math.max(1, Math.ceil(msgs.length / 220));
  const sample = msgs.filter((_, i) => i % step === 0).map((m) => `[${hhmm(m.created_at)}] ${m.author_name}: ${clip(m.content || '[вложение]', 160)}`);
  let ai = {};
  try {
    const res = await chat([
      { role: 'system', content: `${getSettings().persona}\n\nТы пишешь ежедневную сводку для своего Discord-сервера друзей. Отвечай строго JSON:
{"summary": "3–5 живых предложений: о чём болтали, главные темы и события, кто что учудил — в твоём стиле, с юмором",
 "quote_author": "ник автора лучшей/самой смешной фразы дня", "quote_text": "сама фраза дословно",
 "mood_line": "одна фраза от тебя о том, как прошёл твой день"}` },
      { role: 'user', content: `Сообщения за ${fmtDay(from)} (выборка):\n${sample.join('\n')}` },
    ], { json: true, maxTokens: 900, temperature: 0.8, timeoutMs: 90000 });
    ai = parseJson(res.text) || {};
  } catch (e) { warn(`Сводка: ИИ не ответил (${e.message}) — отправлю только статистику`); }

  const medals = ['🥇', '🥈', '🥉', '4.', '5.'];
  const chart = renderDailyChart({ mood, hours, from, to, hourLabel: (t) => hhmm(t).replace(/\D/g, '').replace(/^(\d\d)(\d\d)$/, '$1:$2') });
  return {
    title: title || `📰 Что было ${fmtDay(from)}`,
    summary: ai.summary || `За день — ${human.length} сообщений. ИИ сегодня молчит, так что только цифры 🤷`,
    top: top.map((t, i) => `${medals[i]} **${t.author_name}** — ${t.n}`).join('\n'),
    quote: ai.quote_text ? `«${clip(ai.quote_text, 200)}» — ${ai.quote_author || '?'}` : null,
    mood: `${MOODS[mainMood]?.emoji || ''} ${MOODS[mainMood]?.ru || mainMood}${ai.mood_line ? ` — ${ai.mood_line}` : ''}`,
    count: human.length,
    chart,
    gif: spriteGifPath(mainMood),
  };
}

export async function postSummary({ last24h = false, channelId } = {}) {
  if (!bot?.isReady()) throw new Error('Бот не подключён к Discord');
  const ch = channelId || mainChannelId('summary');
  if (!ch) throw new Error('Не найден канал для сводки');
  const now = Date.now();
  const to = last24h ? now : dayStart(now);
  const from = last24h ? now - 864e5 : to - 864e5;
  const s = await buildSummary({ from, to, title: last24h ? '📰 Что было за последние сутки' : undefined });
  if (!s) { info('Сводка: за период слишком мало сообщений — пропускаю'); return false; }
  await bot.sendSummary(ch, s);
  info(`Сводка отправлена в #${bot.channelName(ch)}`);
  return true;
}

/* ================= Клод начинает разговор ================= */
async function maybeProactive() {
  const p = getSettings().proactive;
  if (!p?.enabled || !bot?.isReady() || aiBudgetLow()) return;
  const h = localHour();
  if (h < p.activeFrom || h >= p.activeTo) return;
  const ch = mainChannelId('proactive');
  if (!ch) return;
  const last = db.prepare('SELECT * FROM messages WHERE channel_id = ? ORDER BY created_at DESC LIMIT 1').get(ch);
  if (!last || last.is_bot) return;                          // последним уже писал бот — не навязываемся
  const idleMin = (Date.now() - last.created_at) / 60000;
  if (idleMin < p.idleMinutes) return;
  if (idleMin > 3 * 24 * 60) return;                         // чат мёртв давно — не спамим
  if (Date.now() - (kv.get('proactiveAt') || 0) < p.cooldownHours * 3.6e6) return;
  const mood = getMood();
  if (mood.label === 'sleepy' || mood.label === 'angry') return;
  if (Math.random() > 0.6 + mood.sociability * 0.4) return; // немного случайности

  kv.set('proactiveAt', Date.now());
  // кому написать: активные за 2 недели, с фактами; вес = симпатия + активность
  const people = db.prepare(`SELECT u.*, COUNT(f.id) AS nf FROM users u JOIN facts f ON f.user_id = u.id
    WHERE u.last_seen > ? AND u.ignored = 0 AND u.id NOT LIKE 'panel-%' GROUP BY u.id`).all(Date.now() - 14 * 864e5);
  // сначала — чьи планы уже наступили («ну что, накопил на ПК?»)
  const ev = dueEvents(5).find((e) => people.some((p) => p.id === e.user_id)) || dueEvents(1)[0] || null;
  let target = ev ? db.prepare('SELECT * FROM users WHERE id = ?').get(ev.user_id) : null;
  if (!target && people.length && Math.random() < 0.8) {
    const weights = people.map((u) => Math.max(0.05, 1 + u.affinity) * Math.log2(2 + u.msg_count));
    let r = Math.random() * weights.reduce((a, b) => a + b, 0);
    target = people.find((_, i) => (r -= weights[i]) <= 0) || people[0];
  }
  const recent = db.prepare('SELECT * FROM messages WHERE channel_id = ? ORDER BY created_at DESC LIMIT 12').all(ch).reverse();
  const facts = target ? userFacts(target.id).sort(() => Math.random() - 0.5).slice(0, 3) : [];
  const idleText = idleMin > 120 ? `${Math.round(idleMin / 60)} ч` : `${Math.round(idleMin)} мин`;

  const sys = `${getSettings().persona}\n\n${moodPrompt()}\n\nВ чате тихо уже ${idleText}, и тебе захотелось оживить беседу — ты пишешь ПЕРВЫМ.`
    + (ev && target ? `\nНапиши ${target.display_name} (${relationLabel(target)}) и спроси, как там его план/событие: «${ev.text}»${ev.followup ? ` (например: «${ev.followup}»)` : ''}. Естественно, по-дружески, обратись по имени.`
      : target ? `\nНапиши ${target.display_name} (${relationLabel(target)}). Что ты о нём знаешь:\n${facts.map((f) => '- ' + f.fact).join('\n')}${target.summary ? '\nКратко: ' + target.summary : ''}\nСпроси или пошути про что-то из этого, естественно обратись по имени.`
      : '\nПредложи всем интересную тему, вопрос или движ.')
    + '\nОдно-два коротких предложения. Не объясняй, что заметил тишину, не говори «я бот». Можно метку [[img:ИМЯ]] в конце.';
  try {
    const res = await chat([
      { role: 'system', content: sys },
      { role: 'user', content: `Последние сообщения канала (для контекста):\n${recent.map((m) => `${m.author_name}: ${clip(m.content || '', 150)}`).join('\n')}\n\nТвоё сообщение:` },
    ], { maxTokens: 300, temperature: 1, background: true });
    const { text, tags } = parseTags(res.text);
    const clean = text.trim().replace(/^["«]|["»]$/g, '');
    if (!clean) return;
    const img = tags.img || (Math.random() < 0.5 ? mood.label : null);
    const sent = await bot.sendTo(ch, clean, img);
    saveMessage({ id: sent.id, channelId: ch, channelName: bot.channelName(ch), guildId: sent.guildId, authorId: bot.botId(),
      authorName: getSettings().botName, content: clean, isBot: true, createdAt: Date.now(), image: img, mood: mood.label });
    stats.inc('replies');
    if (ev) markEventAsked(ev.id);
    info(`Клод сам начал разговор в #${bot.channelName(ch)}${target ? ` (с ${target.display_name}${ev ? `, про «${ev.text}»` : ''})` : ''}: ${clean.slice(0, 80)}`);
  } catch (e) { warn(`Не удалось начать разговор: ${e.message}`); }
}

/* ================= тик ================= */
async function tick() {
  try {
    const s = getSettings().summary;
    if (s?.enabled && bot?.isReady() && localHour() >= s.hour) {
      const today = new Date(dayStart(Date.now())).toISOString().slice(0, 10);
      if (kv.get('summaryDay') === null) kv.set('summaryDay', today); // первая сводка — со следующего утра
      if (kv.get('summaryDay') !== today) {
        kv.set('summaryDay', today);
        await postSummary().catch((e) => warn(`Сводка: ${e.message}`));
      }
    }
    const w = getSettings().weekly;
    if (w?.enabled && bot?.isReady() && localWeekday() === w.weekday && localHour() >= w.hour) {
      const week = new Date(dayStart(Date.now())).toISOString().slice(0, 10);
      if (kv.get('weeklyDay') !== week) {
        kv.set('weeklyDay', week);
        await postWeekly().catch((e) => warn(`Итог недели: ${e.message}`));
      }
    }
    backupTick(localHour());
    await maybeProactive();
  } catch (e) { warn(`Планировщик: ${e.message}`); }
}

/* ================= итог недели ================= */
const localWeekday = (ts = Date.now()) => new Date(ts + tzOffsetMs(new Date(ts))).getUTCDay(); // 0 — вс, 5 — пт

export async function buildWeekly() {
  const to = Date.now(), from = to - 7 * 864e5;
  const msgs = db.prepare(`SELECT id, author_id, author_name, content, created_at, channel_id, reply_to, is_bot FROM messages
    WHERE created_at >= ? AND created_at < ? AND channel_id != 'panel-test' ORDER BY channel_id, created_at`).all(from, to);
  const human = msgs.filter((m) => !m.is_bot && !String(m.author_id).startsWith('panel-'));
  if (human.length < 5) return null;

  // XP за неделю по тем же правилам (не чаще раза в 30 с)
  const byUser = {};
  for (const m of [...human].sort((a, b) => a.created_at - b.created_at)) {
    const u = (byUser[m.author_id] ||= { id: m.author_id, name: m.author_name, msgs: 0, xp: 0, last: 0 });
    u.msgs++; u.name = m.author_name;
    if (m.created_at - u.last >= 30000) { u.xp += 15 + Math.min(10, Math.floor((m.content || '').length / 20)); u.last = m.created_at; }
  }
  const users = Object.values(byUser).sort((a, b) => b.xp - a.xp);
  const levelUps = users.map((u) => { const lv = getLevel(u.id); return { ...u, now: lv.level, before: levelOf(Math.max(0, lv.xp - u.xp)) }; })
    .filter((u) => u.now > u.before);
  const ach = db.prepare(`SELECT a.code, a.user_id, u.display_name FROM achievements a JOIN users u ON u.id = a.user_id WHERE a.ts >= ? ORDER BY a.ts`).all(from);
  const achMap = Object.fromEntries(ACHIEVEMENTS.map((a) => [a.code, a]));

  // пара недели: ответы друг другу (+3) и реплики подряд (+1)
  const authorOf = new Map(msgs.map((m) => [m.id, m.author_id]));
  const pairsW = {};
  const add = (a, b, w) => { if (!a || !b || a === b || !byUser[a] || !byUser[b]) return; const k = a < b ? `${a}|${b}` : `${b}|${a}`; pairsW[k] = (pairsW[k] || 0) + w; };
  let prev = null;
  for (const m of msgs) {
    if (m.reply_to) add(m.author_id, authorOf.get(m.reply_to), 3);
    if (prev && prev.channel_id === m.channel_id && m.created_at - prev.created_at < 5 * 60e3) add(prev.author_id, m.author_id, 1);
    prev = m;
  }
  const bestPair = Object.entries(pairsW).sort((a, b) => b[1] - a[1])[0];
  const pair = bestPair ? bestPair[0].split('|').map((id) => byUser[id].name) : null;
  const voiceTop = voiceLeaderboard(7).slice(0, 3);

  let comment = '';
  try {
    const res = await chat([
      { role: 'system', content: `${getSettings().persona}\n\nПодведи итог недели на сервере в 2–3 весёлых предложениях: кто зажигал, что запомнилось. Без оскорблений.` },
      { role: 'user', content: `Сообщений: ${human.length}. Самые активные: ${users.slice(0, 3).map((u) => `${u.name} (${u.msgs})`).join(', ')}. Пара недели: ${pair ? pair.join(' и ') : '—'}. Новые уровни: ${levelUps.map((u) => `${u.name} → ${u.now}`).join(', ') || '—'}.` },
    ], { maxTokens: 300, temperature: 0.9, timeoutMs: 30000, deadlineMs: 60000 });
    comment = res.text.replace(/\[\[[^\]]*\]\]/g, '').trim();
  } catch { /* без комментария */ }

  const medals = ['🥇', '🥈', '🥉'];
  const fields = [
    { name: '⭐ Больше всех прокачались', value: users.slice(0, 5).map((u, i) => `${medals[i] || `${i + 1}.`} **${u.name}** — +${u.xp} XP (${u.msgs} сообщ.)`).join('\n') },
    { name: '⬆️ Новые уровни', value: levelUps.map((u) => `**${u.name}**: ${u.before} → ${u.now}`).join('\n') || 'никто не апнулся 😴', inline: true },
    { name: '🏅 Новые ачивки', value: ach.map((a) => `${achMap[a.code]?.emoji || '🏅'} ${a.display_name} — ${achMap[a.code]?.name || a.code}`).join('\n').slice(0, 1020) || 'пока без новых', inline: true },
  ];
  if (pair) fields.push({ name: '💞 Пара недели', value: `**${pair[0]}** × **${pair[1]}** — больше всех общались друг с другом` });
  if (voiceTop.length) fields.push({ name: '🔊 Жители войса', value: voiceTop.map((v, i) => `${medals[i]} ${v.name} — ${fmtDur(v.ms)}`).join('\n') });
  return { title: '🗓️ Итоги недели', description: `${comment || 'Неделя пролетела!'}\n\nСообщений за неделю: **${human.length}**`, fields, gif: spriteGifPath('party') };
}

export async function postWeekly({ channelId } = {}) {
  if (!bot?.isReady()) throw new Error('Бот не подключён к Discord');
  const ch = channelId || getSettings().weekly?.channelId || mainChannelId('summary');
  if (!ch) throw new Error('Не найден канал');
  const w = await buildWeekly();
  if (!w) { info('Итог недели: слишком мало сообщений — пропускаю'); return false; }
  await bot.sendEmbed(ch, w);
  info(`Итог недели отправлен в #${bot.channelName(ch)}`);
  return true;
}

export function startScheduler() {
  setInterval(tick, 60 * 1000).unref();
  setTimeout(tick, 20 * 1000).unref();
}

