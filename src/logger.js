import { EventEmitter } from 'node:events';

// Общая шина событий: бот -> веб-панель (SSE)
export const bus = new EventEmitter();
bus.setMaxListeners(200);

const ring = [];

export function log(level, msg, extra) {
  const entry = { ts: Date.now(), level, msg: String(msg) };
  if (extra !== undefined) entry.extra = extra instanceof Error ? extra.message : extra;
  ring.push(entry);
  if (ring.length > 500) ring.shift();
  const time = new Date().toLocaleTimeString('ru-RU');
  const line = `[${time}] ${level.toUpperCase().padEnd(5)} ${msg}`;
  if (level === 'error') console.error(line, extra ?? '');
  else console.log(line, extra !== undefined && typeof extra !== 'object' ? extra : '');
  bus.emit('log', entry);
}

export const info = (m, e) => log('info', m, e);
export const warn = (m, e) => log('warn', m, e);
export const error = (m, e) => log('error', m, e);
export const recentLogs = () => ring.slice(-200);
