// Резервные копии: локально и сжатая в облако
// Запуск: npm test (на копии базы, без ИИ)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import os from 'node:os';
const S = await import(new URL('../src/settings.js', import.meta.url).href);
const B = await import(new URL('../src/backup.js', import.meta.url).href);
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };
const od = B.cloudDir();
ok(!(process.env.OneDrive || process.env.OneDriveConsumer) || /OneDrive/i.test(od || ''), `по умолчанию облако = OneDrive, если он есть (${od || 'нет'})`);
const loc = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-')), cl = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-'));
S.updateSettings({ backup: { ...S.getSettings().backup, dir: loc, cloud: cl, cloudKeep: 2 } });
const r = B.runBackup('тест');
ok(fs.existsSync(r.file) && r.cloud && fs.existsSync(r.cloud), 'обе копии на месте');
const raw = zlib.gunzipSync(fs.readFileSync(r.cloud));
ok(raw.equals(fs.readFileSync(r.file)), `сжатая копия распаковывается в ту же базу (${(raw.length / 1048576).toFixed(1)} → ${(fs.statSync(r.cloud).size / 1048576).toFixed(1)} МБ)`);
ok(raw.subarray(0, 15).toString() === 'SQLite format 3', 'это база SQLite');
// старые облачные копии чистятся
for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(cl, `claude-2000-01-0${i + 1}-00-00.db.gz`), 'x');
for (let i = 0; i < 3; i++) fs.utimesSync(path.join(cl, `claude-2000-01-0${i + 1}-00-00.db.gz`), new Date(2000, 0, i + 1), new Date(2000, 0, i + 1));
B.runBackup('тест 2');
ok(B.listCloud().length === 2, `в облаке остаётся cloudKeep=2 копии (${B.listCloud().length})`);
S.updateSettings({ backup: { ...S.getSettings().backup, cloud: '-' } });
ok(B.cloudDir() === null, '«-» выключает облако');
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
