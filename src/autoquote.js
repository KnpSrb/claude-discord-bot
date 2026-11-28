/**
 * Клод сам (редко) увековечивает удачную фразу из чата пиксельной цитатой.
 * Раз в 10 минут: если в канале было оживлённо, а сегодня цитат ещё не было (или мало),
 * с небольшим шансом ИИ выбирает самую смешную/яркую реплику за последние 3 часа.
 */
import { AttachmentBuilder } from 'discord.js';
import { db, getUser, kv } from './db.js';
import { getSettings } from './settings.js';
import { chat } from './ai.js';
import { getMood } from './mood.js';
import { renderQuote } from './art.js';
import { local } from './time.js';
import { addCoins } from './economy.js';
import { info, warn } from './logger.js';
import { aiBudgetLow } from './guardian.js';
import { dndOn } from './sentinel.js';

const cfg = () => ({ enabled: true, maxPerDay: 1, minGapHours: 8, chance: 0.12, ...(getSettings().autoQuote || {}) });

export async function autoQuoteTick(bot, { force = false } = {}) {
  const c = cfg();
  if ((!c.enabled && !force) || !bot?.isReady()) return null;
  if (!force && aiBudgetLow()) return null;
  const now = local();
  if (!force) {
    if (now.h < 11 || now.h >= 23) return null;
    const day = kv.get('autoQuoteDay') || {};
    if ((day[now.key] || 0) >= c.maxPerDay) return null;
    if (Date.now() - (kv.get('autoQuoteAt') || 0) < c.minGapHours * 3.6e6) return null;
    if (Math.random() > c.chance) return null;
  }
  const since = Date.now() - 3 * 3.6e6;
  const busiest = db.prepare(`SELECT channel_id, COUNT(*) AS n FROM messages WHERE is_bot = 0 AND created_at > ? AND channel_id != 'panel-test'
    AND guild_id IS NOT NULL GROUP BY channel_id ORDER BY n DESC LIMIT 1`).get(since);
  if (!busiest || busiest.n < (force ? 3 : c.minMsgs || 10)) return null;
  const used = new Set(kv.get('autoQuoteUsed') || []);
  const cands = db.prepare(`SELECT id, author_id, author_name, content, created_at FROM messages WHERE channel_id = ? AND is_bot = 0 AND created_at > ?
    AND length(content) BETWEEN 15 AND 200 AND content NOT LIKE '%http%' AND content NOT LIKE '%[вложение:%' AND content NOT LIKE '%<@%'
    ORDER BY created_at DESC LIMIT 40`).all(busiest.channel_id, since)
    .filter((m) => !used.has(m.id) && !getUser(m.author_id)?.ignored && !dndOn(m.author_id)).reverse();
  if (cands.length < 3) return null;
  let pick = null, comment = '';
  try {
    const res = await chat([
      { role: 'system', content: `${getSettings().persona}\n\nТы выбираешь из недавних сообщений чата ОДНУ фразу, достойную «увековечивания» в цитатник: самую смешную, меткую, абсурдную или мудрую. Если ничего достойного нет — так и скажи. Ответь строго JSON: {"index": номер или -1, "comment": "твоя короткая подпись к цитате, до 80 символов"}` },
      { role: 'user', content: cands.map((m, i) => `${i}. ${m.author_name}: ${m.content}`).join('\n') },
    ], { json: true, maxTokens: 200, temperature: 0.8, timeoutMs: 20000, deadlineMs: 40000, background: true });
    const j = JSON.parse(res.text.slice(res.text.indexOf('{'), res.text.lastIndexOf('}') + 1));
    if (Number.isInteger(j.index) && cands[j.index]) { pick = cands[j.index]; comment = String(j.comment || '').slice(0, 120); }
  } catch (e) { warn(`Автоцитата: ${e.message}`); return null; }
  if (!pick) return null;
  const name = getUser(pick.author_id)?.display_name || pick.author_name;
  const png = renderQuote({ text: pick.content, author: name, ts: pick.created_at, mood: ['happy', 'excited', 'love', 'cool'].includes(getMood().label) ? getMood().label : 'thinking' });
  const payload = {
    content: `🖼️ ${comment || 'Это надо сохранить для истории.'} _(+15 🪙 автору)_`,
    files: [new AttachmentBuilder(png, { name: 'quote.png' })],
    reply: { messageReference: pick.id, failIfNotExists: false },
    allowedMentions: { parse: [], repliedUser: false },
  };
  await bot.send(busiest.channel_id, payload).catch(() => bot.send(busiest.channel_id, { ...payload, reply: undefined }));
  addCoins(pick.author_id, 15, 'автоцитата');
  const day = kv.get('autoQuoteDay') || {};
  kv.set('autoQuoteDay', { [now.key]: (day[now.key] || 0) + 1 });
  kv.set('autoQuoteAt', Date.now());
  kv.set('autoQuoteUsed', [...used, pick.id].slice(-200));
  info(`🖼️ Клод сам сделал цитату: ${name} — ${pick.content.slice(0, 60)}`);
  return { name, text: pick.content, comment };
}
