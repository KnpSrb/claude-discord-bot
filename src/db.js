import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'claude.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  channel_id TEXT, channel_name TEXT, guild_id TEXT,
  author_id TEXT, author_name TEXT,
  content TEXT,
  is_bot INTEGER DEFAULT 0,
  reply_to TEXT,
  created_at INTEGER,
  sentiment REAL DEFAULT 0,
  image TEXT,
  mood TEXT
);
CREATE INDEX IF NOT EXISTS idx_msg_channel ON messages(channel_id, created_at);
CREATE INDEX IF NOT EXISTS idx_msg_author  ON messages(author_id, created_at);
CREATE INDEX IF NOT EXISTS idx_msg_reply   ON messages(reply_to);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT, display_name TEXT, avatar_url TEXT,
  first_seen INTEGER, last_seen INTEGER,
  msg_count INTEGER DEFAULT 0,
  bot_replies INTEGER DEFAULT 0,
  affinity REAL DEFAULT 0,
  sentiment_avg REAL DEFAULT 0,
  summary TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  since_extract INTEGER DEFAULT 0,
  ignored INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS facts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT, fact TEXT,
  weight REAL DEFAULT 1,
  created_at INTEGER, updated_at INTEGER,
  source TEXT DEFAULT 'auto'
);
CREATE INDEX IF NOT EXISTS idx_facts_user ON facts(user_id);

CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS mood_log (
  ts INTEGER, valence REAL, energy REAL, irritation REAL, sociability REAL,
  label TEXT, reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_mood_ts ON mood_log(ts);

CREATE TABLE IF NOT EXISTS affinity_log (user_id TEXT, ts INTEGER, affinity REAL);
CREATE INDEX IF NOT EXISTS idx_aff_user ON affinity_log(user_id, ts);
`);

const kvGet = db.prepare('SELECT value FROM kv WHERE key = ?');
const kvSet = db.prepare('INSERT INTO kv(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');

export const kv = {
  get(key, def = null) {
    const row = kvGet.get(key);
    if (!row) return def;
    try { return JSON.parse(row.value); } catch { return def; }
  },
  set(key, value) { kvSet.run(key, JSON.stringify(value)); },
  del(key) { db.prepare('DELETE FROM kv WHERE key = ?').run(key); },
};

/* ---------- сообщения ---------- */
const insertMsg = db.prepare(`INSERT OR IGNORE INTO messages
  (id, channel_id, channel_name, guild_id, author_id, author_name, content, is_bot, reply_to, created_at, sentiment, image, mood)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);

export function saveMessage(m) {
  const r = insertMsg.run(
    m.id, m.channelId ?? null, m.channelName ?? null, m.guildId ?? null,
    m.authorId, m.authorName ?? '', m.content ?? '', m.isBot ? 1 : 0,
    m.replyTo ?? null, m.createdAt ?? Date.now(), m.sentiment ?? 0,
    m.image ?? null, m.mood ?? null,
  );
  return r.changes > 0;
}

export const getMessage = (id) => db.prepare('SELECT * FROM messages WHERE id = ?').get(id);

export function channelWindow(channelId, beforeTs, limit) {
  return db.prepare(`SELECT * FROM messages WHERE channel_id = ? AND created_at < ?
    ORDER BY created_at DESC LIMIT ?`).all(channelId, beforeTs, limit).reverse();
}

export function userMessages(userId, limit, beforeTs = Number.MAX_SAFE_INTEGER) {
  return db.prepare(`SELECT * FROM messages WHERE author_id = ? AND created_at < ?
    ORDER BY created_at DESC LIMIT ?`).all(userId, beforeTs, limit).reverse();
}

export const totalUserMessages = () =>
  db.prepare('SELECT COUNT(*) AS n FROM messages WHERE is_bot = 0').get().n;

/* ---------- пользователи ---------- */
export const getUser = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);

export function upsertUser(u, countMessage = true, ts = Date.now()) {
  const existing = getUser(u.id);
  if (!existing) {
    db.prepare(`INSERT INTO users (id, username, display_name, avatar_url, first_seen, last_seen, msg_count, since_extract)
      VALUES (?,?,?,?,?,?,?,?)`).run(u.id, u.username ?? '', u.displayName ?? u.username ?? '', u.avatarUrl ?? null,
      ts, ts, countMessage ? 1 : 0, countMessage ? 1 : 0);
  } else {
    db.prepare(`UPDATE users SET username = ?, display_name = ?, avatar_url = COALESCE(?, avatar_url),
      first_seen = MIN(first_seen, ?), last_seen = MAX(last_seen, ?),
      msg_count = msg_count + ?, since_extract = since_extract + ? WHERE id = ?`)
      .run(u.username ?? existing.username, u.displayName ?? existing.display_name, u.avatarUrl ?? null,
        ts, ts, countMessage ? 1 : 0, countMessage ? 1 : 0, u.id);
  }
  return getUser(u.id);
}

export function updateUser(id, fields) {
  const allowed = ['summary', 'notes', 'affinity', 'ignored', 'since_extract', 'sentiment_avg', 'bot_replies'];
  for (const [k, v] of Object.entries(fields)) {
    if (!allowed.includes(k)) continue;
    db.prepare(`UPDATE users SET ${k} = ? WHERE id = ?`).run(v, id);
  }
  return getUser(id);
}

export const allUsers = () => db.prepare('SELECT * FROM users ORDER BY msg_count DESC').all();

/* ---------- факты ---------- */
export const userFacts = (userId) =>
  db.prepare('SELECT * FROM facts WHERE user_id = ? ORDER BY weight DESC, updated_at DESC').all(userId);

export function addFact(userId, fact, source = 'auto', weight = 1) {
  const now = Date.now();
  return db.prepare('INSERT INTO facts (user_id, fact, weight, created_at, updated_at, source) VALUES (?,?,?,?,?,?)')
    .run(userId, fact, weight, now, now, source).lastInsertRowid;
}
export function updateFact(id, fields) {
  if (fields.fact !== undefined) db.prepare('UPDATE facts SET fact = ?, updated_at = ? WHERE id = ?').run(fields.fact, Date.now(), id);
  if (fields.weight !== undefined) db.prepare('UPDATE facts SET weight = ?, updated_at = ? WHERE id = ?').run(fields.weight, Date.now(), id);
}
export const deleteFact = (id) => db.prepare('DELETE FROM facts WHERE id = ?').run(id);
export const clearFacts = (userId) => db.prepare('DELETE FROM facts WHERE user_id = ?').run(userId);

export function logAffinity(userId, value) {
  db.prepare('INSERT INTO affinity_log (user_id, ts, affinity) VALUES (?,?,?)').run(userId, Date.now(), value);
}
