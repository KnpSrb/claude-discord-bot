/**
 * 📊 Еженедельная сводка экономики владельцу в ЛС: график (тест экономики) и разбор — какая ситуация,
 * что не так и что улучшить, плюс сравнение с прошлым отчётом.
 * Тест идёт отдельным процессом (scripts/econ/econ-test.mjs, затем econ-chart.py), чтобы бот не подвисал.
 * Когда: настройки econReport { enabled, weekday (0 — вс, 1 — пн), hour }. Вручную: kv econReport:now = true.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AttachmentBuilder, EmbedBuilder } from 'discord.js';
import { kv } from './db.js';
import { getSettings } from './settings.js';
import { local } from './time.js';
import { info, warn } from './logger.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data', 'reports', 'weekly');
export const reportCfg = () => ({ enabled: true, weekday: 1, hour: 10, ...(getSettings().econReport || {}) });
let api = null;
export function attachEconReport(a) { api = a; }

const run = (cmd, args, timeout) => new Promise((resolve, reject) => {
  execFile(cmd, args, { cwd: ROOT, timeout, windowsHide: true, env: { ...process.env, CLAUDE_NO_AI: '1' }, maxBuffer: 8e6 }, (err, stdout, stderr) => {
    // на Windows Node иногда падает на выходе с безвредным «Assertion failed» — смотрим на результат, а не на код
    if (err && !/Assertion failed/.test(String(stderr))) reject(new Error((stderr || err.message).toString().slice(-300))); else resolve(stdout);
  });
});
const pct = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(0)}%`;
const n0 = (x) => Math.round(x).toLocaleString('ru-RU');
const weekKey = (ts = Date.now()) => Math.floor((ts + 3 * 864e5) / 6048e5);

/** Собрать данные и картинку. Возвращает { data, png|null } */
export async function buildReport() {
  fs.mkdirSync(OUT, { recursive: true });
  await run(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/econ/econ-test.mjs', OUT], 240e3);
  const data = JSON.parse(fs.readFileSync(path.join(OUT, 'econ-data.json'), 'utf8'));
  let png = null;
  try {
    const py = getSettings().voice?.python;
    const [cmd, pre] = py ? [py, []] : process.platform === 'win32' ? ['py', ['-3']] : ['python3', []];
    await run(cmd, [...pre, '-I', 'scripts/econ/econ-chart.py', path.join(OUT, 'econ-data.json'), path.join(OUT, 'econ-weekly.png')], 120e3);
    png = fs.readFileSync(path.join(OUT, 'econ-weekly.png'));
  } catch (e) { warn(`Сводка экономики: график не нарисовался (${e.message.slice(0, 120)})`); }
  return { data, png };
}

/** Текст разбора из данных теста (и прошлого отчёта для сравнения) */
export function reportText(d, last = null) {
  const S = d.summary, T = d.tiles;
  const L = [];
  L.push(`**Ситуация.** У игроков **${n0(S.total)}** монет: ${n0(T.supply)} в кошельках и ${n0(T.deposits)} во вкладах. За неделю денег ${pct(S.growth7)}. У Клода в кошельке ${n0(T.purse)}.`);
  L.push(`За неделю монет пришло **${n0(S.wIn)}**, сгорело **${n0(S.wOut)}**${S.wOut ? ` (в ${(S.wIn / S.wOut).toFixed(1)} раза больше)` : ''}. Больше всего приходит из «${S.topSrc || '—'}», уходит в «${S.topSink || '—'}».`);
  const moves = Object.entries(d.crypto).map(([id, c]) => {
    const h = c.hist, a = h.find((x) => x.ts >= d.now - 7 * 864e5)?.p ?? h[0]?.p;
    return { id, name: c.name, ch: a ? c.now / a - 1 : 0 };
  }).sort((a, b) => Math.abs(b.ch) - Math.abs(a.ch)).slice(0, 3);
  if (moves.length) L.push(`Крипта за неделю: ${moves.map((m) => `${m.name} ${pct(m.ch)}`).join(', ')}. Держателей: ${S.holders}.`);
  if (last) {
    const ch = last.total ? S.total / last.total - 1 : 0;
    L.push(`С прошлого отчёта (<t:${Math.floor(last.ts / 1000)}:d>): денег ${pct(ch)}, неравенство ${last.gini.toFixed(2)} → ${T.gini.toFixed(2)}, у Клода ${n0(last.purse)} → ${n0(T.purse)}.`);
  }
  const bad = d.problems.filter((p) => p.level === 'bad'), warnp = d.problems.filter((p) => p.level === 'warn');
  L.push('');
  if (!bad.length && !warnp.length) L.push('✅ **Что не так:** серьёзных проблем нет.');
  else {
    L.push('**Что не так:**');
    for (const p of [...bad, ...warnp]) L.push(`${p.level === 'bad' ? '🔴' : '🟡'} **${p.title}** — ${p.detail}`);
    const fixes = [...new Set([...bad, ...warnp].map((p) => p.fix).filter(Boolean))];
    if (fixes.length) { L.push(''); L.push('**Что улучшить:**'); fixes.forEach((x, i) => L.push(`${i + 1}. ${x[0].toUpperCase()}${x.slice(1)}`)); }
  }
  const failed = d.checks.filter((c) => c.status === 'fail');
  L.push('');
  L.push(`-# Проверок: ${d.checks.length}, ошибок: ${failed.length}${failed.length ? ` (${failed.map((c) => c.name).join('; ')})` : ''}. Следующая сводка — через неделю.`);
  return L.join('\n').slice(0, 4000);
}

/** Собрать и отправить владельцу */
export async function sendReport({ force = false } = {}) {
  if (!api) return null;
  const owner = await api.ownerId?.().catch(() => null);
  if (!owner) { warn('Сводка экономики: не знаю владельца бота'); return null; }
  const { data, png } = await buildReport();
  const last = kv.get('econReport:last');
  const text = reportText(data, last);
  const e = new EmbedBuilder().setColor(data.problems.some((p) => p.level === 'bad') ? 0xe5484d : data.problems.some((p) => p.level === 'warn') ? 0xffd34d : 0x5ed38a)
    .setTitle(`📊 Экономика Клода — неделя до ${new Date(data.now).toLocaleDateString('ru-RU')}`).setDescription(text);
  if (png) e.setImage('attachment://econ-weekly.png');
  await api.dm(owner, { embeds: [e], files: png ? [new AttachmentBuilder(png, { name: 'econ-weekly.png' })] : [] });
  kv.set('econReport:last', { ts: data.now, total: data.summary.total, purse: data.tiles.purse, gini: data.tiles.gini });
  info(`📊 Сводка экономики отправлена владельцу${force ? ' (вручную)' : ''}: проблем ${data.problems.filter((p) => p.level !== 'info').length}`);
  return { data, png: !!png, text };
}

let busy = false;
/** Раз в минуту: в нужный день и час — раз в неделю; или по флагу econReport:now */
export async function econReportTick(now = Date.now()) {
  if (busy) return null;
  const c = reportCfg(), L = local(now);
  const force = !!kv.get('econReport:now');
  const due = c.enabled !== false && L.wd === c.weekday && L.h >= c.hour && kv.get('econReport:week') !== weekKey(now);
  if (!force && !due) return null;
  busy = true;
  try {
    if (force) kv.del('econReport:now'); else kv.set('econReport:week', weekKey(now));
    return await sendReport({ force });
  } catch (e) { warn(`Сводка экономики: ${e.message}`); return null; } finally { busy = false; }
}
