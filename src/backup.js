/**
 * Резервные копии базы: раз в день целая копия через VACUUM INTO в отдельную папку
 * (по умолчанию — «backups» рядом с папкой бота). Хранятся последние N копий.
 */
import fs from 'node:fs';
import path from 'node:path';
import { db, DATA_DIR } from './db.js';
import { getSettings } from './settings.js';
import { info, warn } from './logger.js';

export function backupDir() {
  const d = getSettings().backup?.dir?.trim();
  return path.resolve(d || path.join(DATA_DIR, '..', '..', 'backups'));
}

export function listBackups() {
  const dir = backupDir();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /^claude-.*\.db$/.test(f))
    .map((f) => { const st = fs.statSync(path.join(dir, f)); return { name: f, size: st.size, time: st.mtimeMs }; })
    .sort((a, b) => b.time - a.time);
}

export function runBackup(reason = 'по расписанию') {
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  const file = path.join(dir, `claude-${stamp}.db`);
  if (fs.existsSync(file)) fs.unlinkSync(file);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const keep = Math.max(1, getSettings().backup?.keep || 14);
  for (const old of listBackups().slice(keep)) fs.unlinkSync(path.join(dir, old.name));
  const size = (fs.statSync(file).size / 1024 / 1024).toFixed(1);
  info(`Резервная копия базы (${reason}): ${path.basename(file)}, ${size} МБ`);
  return { file, size };
}

/** Вызывается раз в минуту: копия раз в сутки в заданный час (или сразу, если копий давно не было) */
export function backupTick(localHour) {
  const b = getSettings().backup;
  if (!b?.enabled) return;
  const last = listBackups()[0]?.time || 0;
  const age = Date.now() - last;
  if (age > 30 * 3600e3 || (age > 20 * 3600e3 && localHour === b.hour)) {
    try { runBackup(last ? 'по расписанию' : 'первая копия'); } catch (e) { warn(`Резервная копия не удалась: ${e.message}`); }
  }
}
