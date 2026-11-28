/**
 * Клод сам устраивает опросы.
 * Раз в 10 минут: если в чате оживлённо, а опросов сегодня было мало — с небольшим шансом
 * ИИ смотрит, о чём говорят, и придумывает опрос по теме (или весёлый «вечный» вопрос),
 * голосование кнопками 30 минут, в конце Клод комментирует итог.
 */
import { db, getUser, kv } from './db.js';
import { getSettings } from './settings.js';
import { chat } from './ai.js';
import { getMood } from './mood.js';
import { startPoll } from './games.js';
import { local } from './time.js';
import { aiBudgetLow } from './guardian.js';
import { info, warn } from './logger.js';

const cfg = () => ({ enabled: true, maxPerDay: 2, minGapHours: 5, chance: 0.15, minutes: 30, activeFrom: 12, activeTo: 22, ...(getSettings().autoPoll || {}) });

export async function autoPollTick(bot, { force = false } = {}) {
  const c = cfg();
  if ((!c.enabled && !force) || !bot?.isReady()) return null;
  const now = local();
  if (!force) {
    if (now.h < c.activeFrom || now.h >= c.activeTo || aiBudgetLow()) return null;
    if (((kv.get('autoPollDay') || {})[now.key] || 0) >= c.maxPerDay) return null;
    if (Date.now() - (kv.get('autoPollAt') || 0) < c.minGapHours * 3.6e6) return null;
    if (['sleepy', 'angry', 'sad'].includes(getMood().label)) return null;
    if (Math.random() > c.chance) return null;
  }
  const since = Date.now() - 2 * 3.6e6;
  const busiest = db.prepare(`SELECT channel_id, COUNT(*) AS n, COUNT(DISTINCT author_id) AS people FROM messages WHERE is_bot = 0 AND created_at > ?
    AND channel_id != 'panel-test' AND guild_id IS NOT NULL GROUP BY channel_id ORDER BY n DESC LIMIT 1`).get(since);
  if (!busiest || (!force && (busiest.n < 10 || busiest.people < 2))) return null;
  const recent = db.prepare(`SELECT author_id, author_name, content FROM messages WHERE channel_id = ? AND created_at > ? ORDER BY created_at DESC LIMIT 40`)
    .all(busiest.channel_id, since).reverse().filter((m) => !getUser(m.author_id)?.ignored);
  const done = kv.get('autoPollQuestions') || [];
  let q;
  try {
    const res = await chat([
      { role: 'system', content: `${getSettings().persona}\n\nТы сам решил устроить в чате опрос с кнопками. Посмотри, о чём сейчас говорят, и придумай опрос ПО ТЕМЕ разговора (что выбрать, кто прав, во что играть, какой вариант лучше) — смешной или полезный. Если тема не подходит — придумай весёлый вопрос по интересам этой компании.
Не повторяй прошлые вопросы: ${done.slice(-10).join(' | ') || '—'}.
Ответь строго JSON: {"intro": "твоя короткая фраза-зазывалка, до 100 символов", "question": "вопрос, до 120 символов", "options": ["2–4 варианта, каждый до 40 символов"]}` },
      { role: 'user', content: recent.map((m) => `${m.author_name}: ${(m.content || '').slice(0, 150)}`).join('\n') },
    ], { json: true, maxTokens: 400, temperature: 1, timeoutMs: 20000, deadlineMs: 40000, background: true });
    q = JSON.parse(res.text.slice(res.text.indexOf('{'), res.text.lastIndexOf('}') + 1));
  } catch (e) { warn(`Автоопрос: ${e.message}`); return null; }
  const options = [...new Set((q.options || []).map((o) => String(o).trim()).filter(Boolean))].slice(0, 4);
  if (!q.question || options.length < 2) return null;
  await startPoll((payload) => bot.send(busiest.channel_id, payload), {
    question: q.question, options, minutes: c.minutes, intro: `📊 ${String(q.intro || 'Так, народ, голосуем!').slice(0, 150)}`,
  });
  const day = kv.get('autoPollDay') || {};
  kv.set('autoPollDay', { [now.key]: (day[now.key] || 0) + 1 });
  kv.set('autoPollAt', Date.now());
  kv.set('autoPollQuestions', [...done, q.question].slice(-30));
  info(`📊 Клод сам запустил опрос: ${q.question} (${options.join(' / ')})`);
  return { question: q.question, options };
}
