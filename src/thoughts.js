/**
 * «Что Клод думал»: для каждого ответа сохраняем, почему он вообще ответил, какой промпт ушёл в ИИ,
 * какие факты вспомнил, настроение, модель и время. Видно только админу в панели.
 */
import { db } from './db.js';
import { bus } from './logger.js';

db.exec(`CREATE TABLE IF NOT EXISTS thoughts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, channel TEXT, author_id TEXT, author TEXT, reason TEXT,
  input TEXT, output TEXT, image TEXT, react TEXT, mood TEXT, model TEXT, provider TEXT, latency INTEGER,
  tokens INTEGER, facts TEXT, prompt TEXT, extra TEXT)`);

const KEEP = 400;
let n = 0;

const stripImages = (messages) => messages.map((m) => ({
  role: m.role,
  content: Array.isArray(m.content) ? m.content.map((p) => (p.type === 'text' ? p.text : '[картинка]')).join('\n') : String(m.content ?? ''),
}));

export function recordThought({ data, batch, res, reason }) {
  try {
    const meta = res.meta || {};
    const info = db.prepare(`INSERT INTO thoughts (ts, channel, author_id, author, reason, input, output, image, react, mood, model, provider, latency, tokens, facts, prompt, extra)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      Date.now(), data.channelName || (data.isDM ? 'личка' : data.channelId), data.authorId, data.authorName, reason || '',
      batch.map((b) => b.content).join('\n'), res.text || '', res.image || (res.memePng ? 'мем' : ''), res.react || '',
      meta.mood || '', meta.model || '', meta.provider || '', meta.latency || 0, meta.usage?.total_tokens || 0,
      JSON.stringify(meta.factsUsed || []), JSON.stringify(stripImages(meta.prompt || [])),
      JSON.stringify({ sawImages: !!meta.sawImages, moderation: data.moderation || null, batch: batch.length }),
    );
    bus.emit('thought', { id: Number(info.lastInsertRowid) });
    if (++n % 25 === 0) db.prepare('DELETE FROM thoughts WHERE id <= (SELECT MAX(id) FROM thoughts) - ?').run(KEEP);
  } catch { /* журнал не должен ломать ответы */ }
}

export const listThoughts = (limit = 100) => db.prepare(`SELECT id, ts, channel, author, reason, substr(input, 1, 160) AS input,
  substr(output, 1, 160) AS output, image, mood, model, latency FROM thoughts ORDER BY id DESC LIMIT ?`).all(limit);

export function getThought(id) {
  const t = db.prepare('SELECT * FROM thoughts WHERE id = ?').get(id);
  if (!t) return null;
  return { ...t, facts: JSON.parse(t.facts || '[]'), prompt: JSON.parse(t.prompt || '[]'), extra: JSON.parse(t.extra || '{}') };
}

/** Человеческое объяснение, почему Клод ответил */
export function replyReason(data, result, mode) {
  if (data.moderation) return data.moderation === 'warn' ? 'Модерация: человек токсичит — сделать замечание' : 'Модерация: объявить игнор';
  if (data.isDM) return 'Написали в личку';
  if (data.mentionsBot) return 'Его упомянули (@Клод)';
  if (data.replyToBot) return 'Ответили на его сообщение';
  if (result?.toBot) return 'Обратились по имени («Клод…»)';
  if (mode === 'all') return 'Режим «отвечать на всё»';
  return 'Режим «умный»: сам решил влезть в разговор (по настроению и общительности)';
}
