/** Местное время сервера (часовой пояс из настроек личности) */
import { getSettings } from './settings.js';

export const tz = () => getSettings().personality?.timezone || 'Europe/Moscow';

export function tzOffsetMs(at = new Date()) {
  const local = new Date(at.toLocaleString('en-US', { timeZone: tz() }));
  const utc = new Date(at.toLocaleString('en-US', { timeZone: 'UTC' }));
  return local - utc;
}

/** {y, m (1–12), d, h, min, wd (0 — вс), key: 'YYYY-MM-DD'} */
export function local(ts = Date.now()) {
  const t = new Date(ts + tzOffsetMs(new Date(ts)));
  const y = t.getUTCFullYear(), m = t.getUTCMonth() + 1, d = t.getUTCDate();
  return { y, m, d, h: t.getUTCHours(), min: t.getUTCMinutes(), wd: t.getUTCDay(), key: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` };
}

/** Метка времени начала местного дня y-m-d */
export function localDayStart(y, m, d) {
  const guess = Date.UTC(y, m - 1, d);
  return guess - tzOffsetMs(new Date(guess));
}

export const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
export const fmtDate = (ts) => new Date(ts).toLocaleDateString('ru-RU', { timeZone: tz(), day: 'numeric', month: 'long', year: 'numeric' });
export const hash = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
