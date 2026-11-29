#!/usr/bin/env node
/**
 * Автотесты бота: npm test            — все
 *                 npm test banwords   — только файлы, в имени которых есть «banwords»
 *
 * Каждый тест идёт в отдельном процессе на свежей копии базы (data/claude.db),
 * живая база не трогается. ИИ выключен (CLAUDE_NO_AI=1): тесты не тратят лимиты.
 * Тест считается пройденным, если вывел хотя бы одну «✓» и ни одной «✗».
 * Код выхода не учитываем: на Windows Node иногда падает на выходе с
 * «Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)», это безвредно.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TESTS = path.join(ROOT, 'tests');
const DATA = path.join(ROOT, 'data');
const TIMEOUT_MS = 180e3;
const filter = process.argv.slice(2);

const files = fs.readdirSync(TESTS).filter((f) => f.endsWith('.test.mjs'))
  .filter((f) => !filter.length || filter.some((x) => f.includes(x))).sort();
if (!files.length) { console.log('Тестов не найдено'); process.exit(1); }

function freshData() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-test-'));
  // DATA_DIR кладём на два уровня глубже: резервные копии пишутся в DATA_DIR/../../backups
  const data = path.join(dir, 'bot', 'data');
  fs.mkdirSync(data, { recursive: true });
  for (const f of ['claude.db', 'claude.db-wal', 'claude.db-shm']) {
    if (fs.existsSync(path.join(DATA, f))) fs.copyFileSync(path.join(DATA, f), path.join(data, f));
  }
  enableModeration(path.join(data, 'claude.db'));
  return { dir, data };
}

/** На живом сервере модерацию могут выключить — тесты модерации всё равно проверяют её работу (только на копии базы) */
function enableModeration(file) {
  if (!fs.existsSync(file)) return;
  const db = new DatabaseSync(file);
  try {
    const row = db.prepare("SELECT value FROM kv WHERE key = 'settings'").get();
    if (!row) return;
    const st = JSON.parse(row.value);
    const on = (k, patch) => { st[k] = { ...(st[k] || {}), ...patch }; };
    on('moderation', { enabled: true }); on('banwords', { enabled: true, voice: true }); on('chatmod', { enabled: true, illegalEnabled: true });
    on('voice', { moderate: true, illegal: true }); on('sentinel', { flood: true, scam: true });
    db.prepare("UPDATE kv SET value = ? WHERE key = 'settings'").run(JSON.stringify(st));
  } finally { db.close(); }
}

function run(file) {
  return new Promise((resolve) => {
    const { dir, data } = freshData();
    const t0 = Date.now();
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(TESTS, file)], {
      cwd: ROOT, env: { ...process.env, DATA_DIR: data, CLAUDE_NO_AI: '1' }, windowsHide: true,
    });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => { child.kill(); err += `\nтайм-аут ${TIMEOUT_MS / 1000} с`; }, TIMEOUT_MS);
    child.on('close', (code) => {
      clearTimeout(timer);
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* файл базы ещё занят — не страшно */ }
      const lines = out.split(/\r?\n/);
      const pass = lines.filter((l) => l.includes('✓')).length;
      const fail = lines.filter((l) => l.includes('✗'));
      const crashed = /тайм-аут/.test(err) || (code !== 0 && !fail.length && !/Assertion failed/.test(err));
      resolve({ file, pass, fail, crashed, err, ms: Date.now() - t0, ok: (pass > 0 || /всё ок|ИТОГ: OK/i.test(out)) && !fail.length && !crashed });
    });
  });
}

let bad = 0;
const t0 = Date.now();
for (const f of files) {
  const r = await run(f);
  const name = f.replace('.test.mjs', '');
  if (r.ok) console.log(`✓ ${name.padEnd(16)} ${String(r.pass).padStart(3)} проверок, ${(r.ms / 1000).toFixed(1)} с`);
  else {
    bad++;
    console.log(`✗ ${name.padEnd(16)} ${r.fail.length} не прошло${r.crashed ? ', тест упал' : ''}`);
    for (const l of r.fail.slice(0, 10)) console.log('    ' + l.trim());
    if (r.crashed || !r.pass) console.log(r.err.split(/\r?\n/).filter(Boolean).slice(-8).map((l) => '    ' + l).join('\n'));
  }
}
console.log(`\n${bad ? `НЕ ПРОШЛО: ${bad} из ${files.length}` : `Все ${files.length} тестов прошли`} за ${((Date.now() - t0) / 1000).toFixed(0)} с`);
process.exit(bad ? 1 : 0);
