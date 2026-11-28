/**
 * События и планы людей: «в субботу играем в Create», «копит на ПК».
 * Достаются из сообщений модулем памяти; Клод потом сам спрашивает, как прошло.
 */
import { db } from './db.js';

db.exec(`CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, text TEXT, due_at INTEGER, followup TEXT,
  asked INTEGER DEFAULT 0, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_events_user ON events(user_id);`);

function similar(a, b) {
  const t = (s) => new Set((s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).map((w) => w.slice(0, 6)));
  const A = t(a), B = t(b);
  if (!A.size || !B.size) return 0;
  let i = 0;
  for (const x of A) if (B.has(x)) i++;
  return i / (A.size + B.size - i);
}

export const userEvents = (userId) => db.prepare('SELECT * FROM events WHERE user_id = ? ORDER BY COALESCE(due_at, created_at) DESC').all(userId);
export const openEvents = (userId) => db.prepare('SELECT * FROM events WHERE user_id = ? AND asked = 0 AND created_at > ? ORDER BY created_at DESC LIMIT 10')
  .all(userId, Date.now() - 45 * 864e5);
export const deleteEvent = (id) => db.prepare('DELETE FROM events WHERE id = ?').run(id);
export const markEventAsked = (id) => db.prepare('UPDATE events SET asked = 1 WHERE id = ?').run(id);

export function addEvent(userId, e) {
  const text = e.text.trim().slice(0, 200);
  if (text.length < 4) return false;
  if (openEvents(userId).some((o) => similar(o.text, text) >= 0.5)) return false;
  let due = null;
  if (typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date)) due = new Date(`${e.date}T18:00:00`).getTime() || null;
  db.prepare('INSERT INTO events (user_id, text, due_at, followup, created_at) VALUES (?,?,?,?,?)')
    .run(userId, text, due, typeof e.followup === 'string' ? e.followup.slice(0, 200) : null, Date.now());
  return true;
}

/** О каких событиях пора спросить: срок прошёл (до 7 дней назад) или без срока, но давно (5–30 дней) */
export function dueEvents(limit = 5) {
  const now = Date.now();
  return db.prepare(`SELECT e.*, u.display_name FROM events e JOIN users u ON u.id = e.user_id
    WHERE e.asked = 0 AND u.ignored = 0 AND (
      (e.due_at IS NOT NULL AND e.due_at <= ? AND e.due_at > ?) OR
      (e.due_at IS NULL AND e.created_at < ? AND e.created_at > ?))
    ORDER BY COALESCE(e.due_at, e.created_at) DESC LIMIT ?`).all(now, now - 7 * 864e5, now - 5 * 864e5, now - 30 * 864e5, limit);
}

/** Для промпта ответа: планы собеседника */
export function eventsPrompt(userId) {
  const ev = openEvents(userId).slice(0, 5);
  if (!ev.length) return '';
  const now = Date.now();
  return '\nЕго планы и события (если срок уже наступил — можешь естественно спросить, как прошло):\n' + ev.map((e) => {
    const when = e.due_at ? new Date(e.due_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) + (e.due_at < now ? ' — уже прошло' : '') : 'без даты';
    return `- ${e.text} (${when})`;
  }).join('\n');
}
