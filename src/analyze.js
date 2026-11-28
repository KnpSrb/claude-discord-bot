/**
 * «Прогнать весь чат через нейронку»:
 *  1) выкачать всю историю каналов из Discord;
 *  2) пересчитать по истории средний тон каждого человека;
 *  3) для каждого человека отдать ИИ его сообщения (кусками по всей истории)
 *     и собрать описание + факты.
 */
import { db, allUsers, updateUser } from './db.js';
import { extractFromHistory, chunkCount } from './memory.js';
import { importHistory } from './bot.js';
import { recomputeFromHistory } from './levels.js';
import { bus, info, warn } from './logger.js';

let job = { running: false };
const update = (patch) => { job = { ...job, ...patch }; bus.emit('analyze', job); };
export const analyzeStatus = () => job;

function people(minMessages) {
  return allUsers().filter((u) => !u.id.startsWith('panel-') && !u.ignored && u.msg_count >= minMessages);
}

/** Сколько запросов к ИИ займёт анализ */
export function analyzeEstimate({ maxChunks = 3, minMessages = 5 } = {}) {
  const list = people(minMessages);
  return { users: list.length, requests: list.reduce((a, u) => a + chunkCount(u.id, maxChunks), 0) };
}

export function startAnalyze({ fetchHistory = true, maxChunks = 3, minMessages = 5 } = {}) {
  if (job.running) throw new Error('Анализ уже идёт');
  update({ running: true, phase: 'start', startedAt: Date.now(), finishedAt: null, error: null, history: null, done: 0, total: 0, current: '' });
  run({ fetchHistory, maxChunks, minMessages })
    .catch((e) => { warn(`Анализ чата прерван: ${e.message}`); update({ error: e.message }); })
    .finally(() => update({ running: false, phase: 'done', finishedAt: Date.now() }));
  return job;
}

async function run({ fetchHistory, maxChunks, minMessages }) {
  if (fetchHistory) {
    update({ phase: 'history' });
    info('Анализ чата: выкачиваю всю историю каналов…');
    try {
      const h = await importHistory({ onProgress: (p) => update({ history: p, current: `#${p.channel}: ${p.n}` }) });
      update({ history: h });
      info(`Анализ чата: история загружена — просмотрено ${h.seen}, новых ${h.added}`);
    } catch (e) {
      warn(`Историю из Discord загрузить не удалось (${e.message}) — анализирую то, что уже сохранено`);
    }
  }

  update({ phase: 'tone' });
  recomputeFromHistory();
  for (const r of db.prepare('SELECT author_id, AVG(sentiment) AS s FROM messages WHERE is_bot = 0 GROUP BY author_id').all()) {
    updateUser(r.author_id, { sentiment_avg: r.s || 0 });
  }

  const list = people(minMessages);
  update({ phase: 'ai', total: list.length, done: 0 });
  info(`Анализ чата: ИИ читает сообщения ${list.length} человек…`);
  let failedInRow = 0;
  for (const u of list) {
    update({ current: u.display_name || u.username });
    try {
      const r = await extractFromHistory(u.id, maxChunks);
      info(`Анализ: ${u.display_name} — успешно ${r.ok} из ${r.chunks} кусков истории`);
      failedInRow = r.chunks && !r.ok ? failedInRow + 1 : 0;
    } catch (e) { warn(`Анализ: ${u.display_name} — ${e.message}`); failedInRow++; }
    update({ done: job.done + 1 });
    if (failedInRow >= 2) {
      throw new Error('ИИ не отвечает на двух людей подряд — похоже, бесплатный лимит на сегодня исчерпан. Остальных можно прогнать позже.');
    }
  }
  info('Анализ чата завершён ✓');
}
