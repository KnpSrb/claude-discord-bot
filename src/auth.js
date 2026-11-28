/**
 * Сессии панели и вход по ссылке из Discord.
 *  - Сессии хранятся в базе: переживают перезапуск бота, живут 90 дней и продлеваются
 *    при каждом заходе (не выкидывает, пока человек хоть раз в 90 дней заходит).
 *  - /panel в Discord → бот даёт личную одноразовую ссылку (15 минут) → вход
 *    под своим Discord-аккаунтом. Роль: admin (если id в списке админов) или friend (просмотр).
 */
import crypto from 'node:crypto';
import { db } from './db.js';
import { getSettings } from './settings.js';

db.exec(`
CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY, role TEXT, user_id TEXT, name TEXT, method TEXT,
  created_at INTEGER, last_seen INTEGER, expires_at INTEGER, ip TEXT, ua TEXT);
CREATE TABLE IF NOT EXISTS login_tokens (token TEXT PRIMARY KEY, user_id TEXT, name TEXT, role TEXT, expires_at INTEGER);
`);

const LIFETIME = 90 * 864e5;
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex'); // в базе храним только хеш

export function createSession({ role, userId = null, name = null, method = 'password', ip = '', ua = '' }) {
  const sid = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (sid, role, user_id, name, method, created_at, last_seen, expires_at, ip, ua)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(hash(sid), role, userId, name, method, now, now, now + LIFETIME, ip, ua.slice(0, 200));
  return sid;
}

const lastTouch = new Map();
export function getSession(sid) {
  if (!sid) return null;
  const h = hash(sid);
  const s = db.prepare('SELECT * FROM sessions WHERE sid = ?').get(h);
  if (!s) return null;
  if (s.expires_at < Date.now()) { db.prepare('DELETE FROM sessions WHERE sid = ?').run(h); return null; }
  // продление не чаще раза в 10 минут
  if (Date.now() - (lastTouch.get(h) || 0) > 10 * 60e3) {
    lastTouch.set(h, Date.now());
    db.prepare('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE sid = ?').run(Date.now(), Date.now() + LIFETIME, h);
  }
  // права админа по Discord-id могут поменяться в настройках
  if (s.user_id && (getSettings().panel?.adminIds || []).includes(s.user_id)) s.role = 'admin';
  return s;
}

export const deleteSession = (sid) => sid && db.prepare('DELETE FROM sessions WHERE sid = ?').run(hash(sid));
export const revokeSession = (hashId) => db.prepare('DELETE FROM sessions WHERE sid = ?').run(hashId);
export const listSessions = () => db.prepare('SELECT * FROM sessions WHERE expires_at > ? ORDER BY last_seen DESC').all(Date.now())
  .map((s) => ({ id: s.sid, role: s.role, userId: s.user_id, name: s.name, method: s.method, created: s.created_at, lastSeen: s.last_seen, ua: s.ua }));

export function createLoginToken(userId, name) {
  const token = crypto.randomBytes(24).toString('base64url');
  const admin = (getSettings().panel?.adminIds || []).includes(userId);
  db.prepare('DELETE FROM login_tokens WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO login_tokens (token, user_id, name, role, expires_at) VALUES (?,?,?,?,?)')
    .run(hash(token), userId, name, admin ? 'admin' : 'friend', Date.now() + 15 * 60e3);
  return token;
}

/** Проверить ссылку, не тратя её (страница входа открывается без входа — см. /login в panel/server.js) */
export function peekLoginToken(token) {
  const t = db.prepare('SELECT * FROM login_tokens WHERE token = ?').get(hash(String(token || '')));
  return t && t.expires_at >= Date.now() ? t : null;
}

/** Предпросмотрщики ссылок (Discord, Telegram…) раньше «входили» по одноразовой ссылке вместо человека — убрать их сессии */
export const BOT_UA = /discordbot|telegrambot|twitterbot|facebookexternalhit|slackbot|whatsapp|vkshare|skypeuripreview|googlebot|bingbot|yandexbot|embedly|crawler|spider|preview/i;
export function purgeBotSessions() {
  const rows = db.prepare('SELECT sid, ua FROM sessions').all().filter((s) => BOT_UA.test(s.ua || ''));
  for (const s of rows) db.prepare('DELETE FROM sessions WHERE sid = ?').run(s.sid);
  return rows.length;
}

export function consumeLoginToken(token) {
  const h = hash(String(token || ''));
  const t = db.prepare('SELECT * FROM login_tokens WHERE token = ?').get(h);
  db.prepare('DELETE FROM login_tokens WHERE token = ?').run(h);
  if (!t || t.expires_at < Date.now()) return null;
  return t;
}

export function panelUrl() {
  const u = getSettings().panel?.publicUrl?.trim();
  return (u || `http://localhost:${process.env.PANEL_PORT || 3000}`).replace(/\/+$/, '');
}
