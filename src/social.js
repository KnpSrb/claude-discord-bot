/**
 * Социальная аналитика чата.
 *  - Граф общения: ответ на сообщение = +3, «разговорная пара» (два разных человека
 *    пишут подряд в одном канале с разницей < 5 минут) = +1.
 *  - Облако слов: частоты слов человека без стоп-слов, ссылок и упоминаний.
 *  - Совместимость для /ship: связь в графе + общие интересы (Жаккар по фактам)
 *    + стабильная «судьба» из хеша пары id.
 */
import crypto from 'node:crypto';
import { db, userFacts } from './db.js';
import { STOP, jaccard } from './memory.js';

let cache = { at: 0, data: null };

export function interactionGraph({ botId } = {}) {
  if (cache.data && Date.now() - cache.at < 5 * 60e3) return cache.data;
  const rows = db.prepare('SELECT id, channel_id, author_id, reply_to, created_at, is_bot FROM messages ORDER BY channel_id, created_at').all();
  const authorOf = new Map(rows.map((r) => [r.id, r.author_id]));
  const edges = new Map();
  const add = (a, b, w) => {
    if (!a || !b || a === b) return;
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    edges.set(k, (edges.get(k) || 0) + w);
  };
  let prev = null;
  for (const r of rows) {
    if (r.reply_to && authorOf.has(r.reply_to)) add(r.author_id, authorOf.get(r.reply_to), 3);
    if (prev && prev.channel_id === r.channel_id && r.created_at - prev.created_at < 5 * 60e3) add(prev.author_id, r.author_id, 1);
    prev = r;
  }
  const users = db.prepare("SELECT id, display_name, msg_count, affinity, avatar_url FROM users WHERE id NOT LIKE 'panel-%' AND msg_count > 0").all();
  const known = new Set(users.map((u) => u.id));
  const out = {
    nodes: [
      ...users.map((u) => ({ id: u.id, name: u.display_name, msgs: u.msg_count, affinity: u.affinity, avatar: u.avatar_url })),
      ...(botId ? [{ id: botId, name: 'Клод', msgs: db.prepare('SELECT COUNT(*) AS n FROM messages WHERE author_id = ?').get(botId).n, bot: true, avatar: '/avatar.png' }] : []),
    ],
    edges: [...edges].map(([k, w]) => { const [a, b] = k.split('|'); return { a, b, w }; })
      .filter((e) => (known.has(e.a) || e.a === botId) && (known.has(e.b) || e.b === botId))
      .sort((x, y) => y.w - x.w),
  };
  cache = { at: Date.now(), data: out };
  return out;
}

export function topWords(userId, limit = 40) {
  const rows = userId
    ? db.prepare('SELECT content FROM messages WHERE author_id = ? AND is_bot = 0').all(userId)
    : db.prepare('SELECT content FROM messages WHERE is_bot = 0').all();
  const freq = new Map();
  for (const { content } of rows) {
    const clean = (content || '').toLowerCase().replace(/ё/g, 'е')
      .replace(/https?:\/\/\S+/g, ' ').replace(/\[вложение:[^\]]*\]|\[стикер:[^\]]*\]|@\S+/g, ' ');
    for (const w of clean.match(/[\p{L}]{3,}/gu) || []) {
      if (STOP.has(w) || w.length > 20) continue;
      freq.set(w, (freq.get(w) || 0) + 1);
    }
  }
  return [...freq].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([word, n]) => ({ word, n }));
}

export function shipScore(a, b) {
  const g = interactionGraph();
  const key = a < b ? `${a}|${b}` : `${b}|${a}`;
  const w = g.edges.find((e) => (e.a < e.b ? `${e.a}|${e.b}` : `${e.b}|${e.a}`) === key)?.w || 0;
  const maxW = Math.max(1, ...g.edges.map((e) => e.w));
  const talk = Math.round(30 * Math.sqrt(w / maxW));
  const fa = userFacts(a).map((f) => f.fact).join(' '), fb = userFacts(b).map((f) => f.fact).join(' ');
  const common = Math.round(25 * Math.min(1, jaccard(fa, fb) * 4));
  const fate = parseInt(crypto.createHash('md5').update(key).digest('hex').slice(0, 6), 16) % 46;
  return { score: Math.min(100, fate + talk + common), talk, common, fate, interactions: w };
}
