/**
 * 🖼️ Автомемы: когда в чате оживлённо, Клод сам рисует мем по последним сообщениям и кидает его в этот канал.
 * Не чаще maxPerDay в день и minGapHours между мемами, только днём; в чате должно быть хотя бы minMsgs сообщений за 2 часа.
 * Если в тексте мема есть бан-ворд — мем не публикуется. Настройки — autoMeme.
 */
import { AttachmentBuilder } from 'discord.js';
import { db, kv } from './db.js';
import { getSettings } from './settings.js';
import { local } from './time.js';
import { chatMemeText } from './games.js';
import { renderMeme } from './meme.js';
import { getMood } from './mood.js';
import { banCheck } from './banwords.js';
import { info, warn } from './logger.js';

const cfg = () => ({ enabled: true, maxPerDay: 4, minGapHours: 2, chance: 0.35, minMsgs: 10, activeFrom: 11, activeTo: 23, ...(getSettings().autoMeme || {}) });
const LINES = ['🖼️ Сделал мем по мотивам чата:', '🖼️ Не удержался:', '🖼️ Чат, это про вас:', '🖼️ Свежий мем от Клода:', '🖼️ Увековечил момент:'];

/** Раз в 10 минут; force — для теста и ручного запуска */
export async function autoMemeTick(bot, { force = false, now = Date.now() } = {}) {
  const c = cfg();
  if ((!c.enabled || getSettings().memes?.enabled === false) && !force) return null;
  if (!bot?.isReady?.()) return null;
  const L = local(now);
  if (!force) {
    if (L.h < c.activeFrom || L.h >= c.activeTo) return null;
    if ((kv.get(`autoMeme:n:${L.key}`) || 0) >= c.maxPerDay) return null;
    if (now - (kv.get('autoMeme:at') || 0) < c.minGapHours * 3.6e6) return null;
    if (Math.random() > c.chance) return null;
  }
  const busiest = db.prepare(`SELECT channel_id, COUNT(*) AS n FROM messages WHERE is_bot = 0 AND created_at > ? AND channel_id != 'panel-test'
    AND guild_id IS NOT NULL GROUP BY channel_id ORDER BY n DESC LIMIT 1`).get(now - 2 * 3.6e6);
  if (!busiest || busiest.n < (force ? 1 : c.minMsgs)) return null;
  const m = await chatMemeText(busiest.channel_id);
  if (!m.top && !m.bottom) return null;
  if (banCheck(`${m.top} ${m.bottom}`)) { warn('Автомем: в тексте бан-ворд — не публикую'); return null; }
  const png = renderMeme({ top: m.top, bottom: m.bottom, mood: m.mood || getMood().label });
  await bot.send(busiest.channel_id, { content: LINES[Math.floor(Math.random() * LINES.length)], files: [new AttachmentBuilder(png, { name: 'claude-meme.png' })], allowedMentions: { parse: [] } });
  kv.set('autoMeme:at', now);
  kv.set(`autoMeme:n:${L.key}`, (kv.get(`autoMeme:n:${L.key}`) || 0) + 1);
  info(`🖼️ Автомем: «${m.top} / ${m.bottom}»`);
  return m;
}
