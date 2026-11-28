// ⚖️ 32 сценария суда без ИИ: материалы дела (чат, войс, флуд, сообщения Клода), статья по тексту
// Запуск: npm test. Полный прогон с судьёй-нейросетью: node --env-file=.env scripts/court-scenarios.mjs <папка> 2 (на копии базы)
import { execFileSync } from 'node:child_process';
import os from 'node:os';
const script = new URL('../scripts/court-scenarios.mjs', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
let out = '';
try { out = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', script, os.tmpdir(), '--no-ai'], { env: process.env, encoding: 'utf8', maxBuffer: 1e7 }); }
catch (e) { out = String(e.stdout || '') + String(e.stderr || ''); }
for (const l of out.split('\n')) {
  if (l.startsWith('📂✓')) console.log('✓ ' + l.slice(3).trim());
  else if (l.startsWith('📂✗')) console.log('✗ ' + l.slice(3).trim());
  else if (/ИТОГ/.test(l)) console.log(l);
}
process.exit(/ИТОГ: OK/.test(out) ? 0 : 1);
