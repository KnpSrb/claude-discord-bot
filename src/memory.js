/**
 * Память бота.
 *  - Контекст ответа = окно последних сообщений канала (все участники)
 *    + личная история собеседника по всему чату (то, что не попало в окно)
 *    + его доля и место среди всех сообщений чата
 *    + факты о нём, отранжированные по релевантности к текущему сообщению
 *    + краткие профили людей, которых упомянули в сообщении.
 *  - Ранжирование фактов: пересечение основ слов (нормировано на длину факта)
 *    + вес факта (log) + свежесть (экспоненциальное затухание, τ = 45 дней).
 *  - Извлечение фактов: раз в N сообщений человека ИИ получает его последние
 *    реплики и старые факты и возвращает JSON {summary, facts}; новые факты
 *    сливаются со старыми через коэффициент Жаккара (дубликаты усиливают вес),
 *    лишние вытесняются по score = weight × свежесть.
 */
import {
  db, kv, getUser, userFacts, addFact, updateFact, deleteFact, updateUser,
  channelWindow, userMessages, totalUserMessages, allUsers, logAffinity,
} from './db.js';
import { getSettings } from './settings.js';
import { chat } from './ai.js';
import { toneLabel } from './sentiment.js';
import { addEvent, openEvents } from './events.js';
import { stats } from './stats.js';
import { info, warn } from './logger.js';

export const STOP = new Set(`и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по только ее мне было вот
от меня еще нет о из ему теперь когда даже ну вдруг ли если уже или ни быть был него до вас нибудь опять уж вам ведь там
потом себя ничего ей может они тут где есть надо ней для мы тебя их чем была сам чтоб без будто чего раз тоже себе под будет
ж тогда кто этот того потому этого какой совсем ним здесь этом один почти мой тем чтобы нее сейчас были куда зачем всех
никогда можно при наконец два об другой хоть после над больше тот через эти нас про всего них какая много разве три эту моя
впрочем хорошо свою этой перед иногда лучше чуть том нельзя такой им более всегда конечно всю между это the an is are to of
and in it you that this for on with be was любит`.split(/\s+/));

export function stems(text = '') {
  return new Set(
    (text.toLowerCase().replace(/ё/g, 'е').match(/[\p{L}\p{N}]+/gu) || [])
      .filter((t) => t.length > 2 && !STOP.has(t))
      .map((t) => (t.length > 6 ? t.slice(0, 6) : t)),
  );
}

export function jaccard(a, b) {
  const A = a instanceof Set ? a : stems(a), B = b instanceof Set ? b : stems(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

export function rankFacts(facts, query, limit) {
  const q = stems(query);
  const now = Date.now();
  return facts
    .map((f) => {
      const fs = stems(f.fact);
      let overlap = 0;
      for (const x of fs) if (q.has(x)) overlap++;
      const ageDays = (now - (f.updated_at || f.created_at)) / 864e5;
      const score = overlap / Math.sqrt(fs.size || 1) + 0.15 * Math.log1p(f.weight) + 0.25 * Math.exp(-ageDays / 45);
      return { ...f, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function relationLabel(user) {
  if (!user) return 'незнакомец';
  if (user.msg_count < 5) return 'новенький';
  const a = user.affinity;
  if (a < -0.5) return 'враг';
  if (a < -0.15) return 'недолюбливаешь';
  if (a < 0.15) return 'знакомый';
  if (a < 0.45) return 'приятель';
  if (a < 0.75) return 'друг';
  return 'лучший друг';
}

/** Отношение к человеку: EMA по тональности + рост от знакомства */
export function updateAffinity(userId, sent, toBot) {
  const u = getUser(userId);
  if (!u) return 0;
  let a = u.affinity;
  const w = toBot ? 1 : 0.3;
  a += 0.08 * w * sent.score * (1 - Math.abs(a));
  if (sent.insult && toBot) a -= 0.1;
  a += 0.004 * (1 - a); // привыкание: чем больше общаемся, тем теплее
  a = Math.max(-1, Math.min(1, a));
  const avg = u.sentiment_avg * 0.95 + sent.score * 0.05;
  updateUser(userId, { affinity: a, sentiment_avg: avg });
  if (Math.abs(a - u.affinity) > 0.02 || Math.random() < 0.05) logAffinity(userId, a);
  return a;
}

const fmtTime = (ts, tz) => new Date(ts).toLocaleString('ru-RU', {
  timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});
const clip = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);

/** Люди, которых упомянули в сообщении (по @ или по имени) */
function mentionedUsers(text, mentionIds, selfId, botId) {
  const found = new Map();
  for (const id of mentionIds || []) {
    if (id !== selfId && id !== botId) { const u = getUser(id); if (u) found.set(id, u); }
  }
  const low = text.toLowerCase();
  for (const u of allUsers()) {
    if (found.size >= 3) break;
    if (u.id === selfId || u.id === botId || found.has(u.id)) continue;
    const names = [u.display_name, u.username].filter((n) => n && n.length >= 3).map((n) => n.toLowerCase());
    if (names.some((n) => low.includes(n))) found.set(u.id, u);
  }
  return [...found.values()].slice(0, 3);
}

/**
 * Собрать сообщения для модели.
 * target — сообщение, на которое отвечаем; batch — все сообщения автора, склеенные дебаунсом.
 */
export function buildPrompt({ target, batch, botId, systemExtra = '', moodText }) {
  const s = getSettings();
  const tz = s.personality.timezone;
  const mem = s.memory;
  const firstTs = Math.min(...batch.map((b) => b.createdAt));
  const batchIds = new Set(batch.map((b) => b.id));

  const window = channelWindow(target.channelId, firstTs, mem.contextMessages).filter((m) => !batchIds.has(m.id));
  const windowIds = new Set(window.map((m) => m.id));

  const user = getUser(target.authorId);
  const total = totalUserMessages() || 1;
  const allText = batch.map((b) => b.content).join('\n');

  // личная история вне окна — с ответами бота на неё
  const ownHistory = userMessages(target.authorId, mem.userHistory + window.length, firstTs)
    .filter((m) => !windowIds.has(m.id))
    .slice(-mem.userHistory);
  const botAnswers = ownHistory.length
    ? db.prepare(`SELECT reply_to, content FROM messages WHERE is_bot = 1 AND reply_to IN (${ownHistory.map(() => '?').join(',')})`)
      .all(...ownHistory.map((m) => m.id))
    : [];
  const answerMap = new Map(botAnswers.map((a) => [a.reply_to, a.content]));

  const facts = rankFacts(userFacts(target.authorId), allText, mem.factsInPrompt);
  const others = mentionedUsers(allText, target.mentions, target.authorId, botId);

  const lines = [];
  lines.push(s.persona.trim());
  lines.push(`\nТвоё имя: ${s.botName}. Сейчас ${new Date().toLocaleString('ru-RU', { timeZone: tz, weekday: 'long', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'long' })}. ${target.channelName ? `Канал: #${target.channelName}.` : 'Личные сообщения.'}`);
  lines.push('\n' + moodText);

  const name = target.authorName;
  lines.push(`\n## Собеседник: ${name}`);
  if (user) {
    const share = ((user.msg_count / total) * 100).toFixed(1);
    lines.push(`Отношение к нему: ${relationLabel(user)} (${user.affinity.toFixed(2)} по шкале −1…1). Тон его сообщений в целом: ${toneLabel(user.sentiment_avg)}.`);
    lines.push(`Написал ${user.msg_count} сообщений — ${share}% от всех ${total} сообщений чата; в чате с ${new Date(user.first_seen).toLocaleDateString('ru-RU')}.`);
    if (user.summary) lines.push(`Кратко о нём: ${user.summary}`);
    if (user.notes) lines.push(`Заметка владельца бота: ${user.notes}`);
  }
  if (facts.length) lines.push('Что ты о нём помнишь:\n' + facts.map((f) => `- ${f.fact}`).join('\n'));
  if (ownHistory.length) {
    lines.push(`Его более ранние сообщения в чате (по всем каналам, вне текущего окна):`);
    for (const m of ownHistory) {
      lines.push(`- [${fmtTime(m.created_at, tz)}${m.channel_name ? ' #' + m.channel_name : ''}] ${clip(m.content, 200)}`
        + (answerMap.has(m.id) ? `\n  ↳ ты ответил: ${clip(answerMap.get(m.id), 120)}` : ''));
    }
  }

  for (const o of others) {
    const of = rankFacts(userFacts(o.id), allText, 3);
    lines.push(`\n## Упомянут: ${o.display_name || o.username} — ${relationLabel(o)}${o.summary ? '. ' + o.summary : ''}`
      + (of.length ? '\n' + of.map((f) => `- ${f.fact}`).join('\n') : ''));
  }

  lines.push(`\n## Метки (необязательно, ставь в самом конце ответа, они будут вырезаны из текста)
[[img:ИМЯ]] — прикрепить свою пиксельную картинку. ИМЯ: happy, excited, love, cool, neutral, thinking, sleepy, sad, angry, shocked, party, bored. Используй редко, когда картинка правда усиливает реакцию.
[[remember:факт]] — запомнить надолго важный факт о собеседнике (имя, город, учёба, большое увлечение — например «учится на программиста»). Только то, что пригодится и через месяц; не записывай, что он сейчас делает, прислал или сказал тебе. Обычно метка не нужна.
[[react:эмодзи]] — поставить реакцию на его сообщение.
[[meme:текст сверху|текст снизу]] — вместо картинки нарисовать мем с собой. Используй охотно, когда в разговоре есть над чем посмеяться (примерно раз в 4–6 ответов), но не в серьёзных и грустных разговорах.
Пиши только текст своей реплики — без префикса «${s.botName}:» и без кавычек.`);
  if (systemExtra) lines.push(systemExtra);

  const messages = [{ role: 'system', content: lines.join('\n') }];

  // окно канала: подряд идущие сообщения людей склеиваем в одно user-сообщение
  let buf = [];
  const flush = () => { if (buf.length) { messages.push({ role: 'user', content: buf.join('\n') }); buf = []; } };
  for (const m of window) {
    if (m.is_bot && m.author_id === botId) {
      flush();
      messages.push({ role: 'assistant', content: m.content || '…' });
    } else {
      buf.push(`${m.author_name}${m.reply_to && isBotMsg(m.reply_to, botId) ? ' (отвечая тебе)' : ''}: ${clip(m.content || '[вложение]', 500)}`);
    }
  }
  flush();
  // если история заканчивается на user — отделим её как контекст
  const tail = batch.map((b) => `${b.authorName}${b.replyToBot ? ' (отвечая тебе)' : ''}: ${clip(b.content || '[вложение]', 1200)}`).join('\n');
  const last = messages[messages.length - 1];
  const finalText = `${tail}\n\n(Ответь собеседнику по имени ${name} на ${batch.length > 1 ? 'эти сообщения' : 'это сообщение'}, учитывая разговор выше.)`;
  if (last.role === 'user') last.content += '\n' + finalText;
  else messages.push({ role: 'user', content: finalText });

  return { messages, facts, others };
}

const botMsgCache = new Map();
function isBotMsg(id, botId) {
  if (botMsgCache.has(id)) return botMsgCache.get(id);
  const r = db.prepare('SELECT author_id FROM messages WHERE id = ?').get(id);
  const v = !!r && r.author_id === botId;
  botMsgCache.set(id, v);
  if (botMsgCache.size > 5000) botMsgCache.clear();
  return v;
}

/* ---------------- факты ---------------- */

/**
 * Забывание. У каждого авто-факта есть «сила» = вес × e^(−возраст / τ), где τ = 20 дней × вес:
 * мелочь (вес 0.6) живёт около недели, обычный факт (1) — около трёх недель,
 * важный (1.6) — полтора месяца, а то, что всплывает снова и снова (вес растёт до 5), — месяцами.
 * Каждое подтверждение обнуляет возраст. Факты, записанные владельцем вручную, не забываются.
 */
const FORGET_AT = 0.35;
const IMPORTANCE = { 1: 0.6, 2: 1, 3: 1.6 };
export const factStrength = (f, now = Date.now()) => {
  const age = (now - (f.updated_at || f.created_at)) / 864e5;
  return f.weight * Math.exp(-age / (20 * Math.max(f.weight, 0.3)));
};
const permanent = (f) => f.source === 'manual';

/** Похожесть двух фактов: Жаккар или «один почти целиком внутри другого» */
function similarity(A, B) {
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  const j = inter / (A.size + B.size - inter);
  const small = Math.min(A.size, B.size);
  return small >= 3 ? Math.max(j, (inter / small) * 0.8) : j;
}

export function mergeFact(userId, text, source = 'auto', importance = 2) {
  text = text.trim().replace(/^[-•*]\s*/, '').slice(0, 200);
  if (text.length < 3) return null;
  const existing = userFacts(userId);
  const ts = stems(text);
  let best = null, bestSim = 0;
  for (const f of existing) {
    const sim = similarity(ts, stems(f.fact));
    if (sim > bestSim) { bestSim = sim; best = f; }
  }
  if (best && bestSim >= 0.5) {
    // повторилось — значит, правда важно: вес растёт, возраст обнуляется
    updateFact(best.id, { fact: text.length >= best.fact.length && !permanent(best) ? text : best.fact, weight: Math.min(best.weight + 0.4, 5) });
    return best.id;
  }
  const w = source === 'manual' ? 2 : IMPORTANCE[importance] ?? 1;
  const id = addFact(userId, text, source, w);
  stats.inc('factsLearned');
  evict(userId);
  return id;
}

/** Подтвердить старый факт: он снова всплыл в разговоре */
function confirmFact(f) {
  if (!f || permanent(f)) return;
  updateFact(f.id, { weight: Math.min(f.weight + 0.3, 5) });
}

function evict(userId) {
  const max = getSettings().memory.maxFactsPerUser;
  const facts = userFacts(userId);
  if (facts.length <= max) return;
  const now = Date.now();
  facts
    .filter((f) => !permanent(f))
    .map((f) => ({ id: f.id, s: factStrength(f, now) }))
    .sort((a, b) => a.s - b.s)
    .slice(0, facts.length - max)
    .forEach((f) => deleteFact(f.id));
}

/** Стереть выцветшие факты (у всех или у одного человека). Возвращает, сколько забыто */
export function forgetStale(userId = null) {
  const now = Date.now();
  const rows = userId ? userFacts(userId) : db.prepare("SELECT * FROM facts WHERE source != 'manual'").all();
  let n = 0;
  for (const f of rows) {
    if (permanent(f) || factStrength(f, now) >= FORGET_AT) continue;
    deleteFact(f.id); n++;
  }
  return n;
}

const extracting = new Set();

export function maybeExtract(userId, force = false) {
  const u = getUser(userId);
  if (!u || extracting.has(userId)) return;
  if (!force && u.since_extract < getSettings().memory.extractEvery) return;
  extracting.add(userId);
  updateUser(userId, { since_extract: 0 });
  return extractFacts(u, userMessages(userId, 40)).finally(() => extracting.delete(userId));
}

/**
 * Прогнать через ИИ всю историю человека: сообщения режутся на куски по ~7000 символов;
 * если кусков больше maxChunks — берутся равномерно по всей истории (включая самый свежий).
 * Каждый кусок уточняет описание и добавляет факты (слияние через Жаккара).
 */
export async function extractFromHistory(userId, maxChunks = 3) {
  const msgs = db.prepare("SELECT * FROM messages WHERE author_id = ? AND content != '' ORDER BY created_at").all(userId);
  if (msgs.length < 3) return { chunks: 0, ok: 0 };
  const chunks = [];
  let cur = [], len = 0;
  for (const m of msgs) {
    const l = Math.min(m.content.length, 300);
    if (len + l > 7000 && cur.length) { chunks.push(cur); cur = []; len = 0; }
    cur.push(m); len += l;
  }
  if (cur.length) chunks.push(cur);
  let picked = chunks;
  if (chunks.length > maxChunks) {
    const idx = new Set(Array.from({ length: maxChunks }, (_, i) => Math.round((i * (chunks.length - 1)) / (maxChunks - 1 || 1))));
    picked = [...idx].sort((a, b) => a - b).map((i) => chunks[i]);
  }
  extracting.add(userId);
  try {
    let ok = 0;
    for (const c of picked) if (await extractFacts(getUser(userId), c)) ok++;
    updateUser(userId, { since_extract: 0 });
    return { chunks: picked.length, ok };
  } finally { extracting.delete(userId); }
}

export function chunkCount(userId, maxChunks = 3) {
  const r = db.prepare("SELECT COUNT(*) AS n, SUM(MIN(LENGTH(content), 300)) AS len FROM messages WHERE author_id = ? AND content != ''").get(userId);
  if (!r.n || r.n < 3) return 0;
  return Math.min(maxChunks, Math.max(1, Math.ceil((r.len || 0) / 7000)));
}

async function extractFacts(u, msgs) {
  if (!u || msgs.length < 3) return false;
  const facts = userFacts(u.id);
  const name = u.display_name || u.username;
  const prompt = [
    { role: 'system', content: `Ты — модуль долговременной памяти чат-бота. Память маленькая, поэтому записывай только то, что пригодится в разговоре и через месяц.
ЗАПИСЫВАЙ: имя и прозвища, город, учёба/работа, крупные увлечения и любимые игры, вкусы, долгие цели, близкие друзья и устойчивые отношения, черты характера, внутренние шутки, которые повторяются.
НЕ ЗАПИСЫВАЙ: что он прислал или скинул (ссылку, лог, видео, скрин), разовые проблемы и вопросы, что делает прямо сейчас («делает уроки», «ждёт ответа»), одну фразу или комплимент боту, что он «обращается к Клоду», как пишет (опечатки, капс, «???»), технические мелочи (порты, версии), оскорбительное, догадки («вероятно…»), то, чего нет в сообщениях.
Лучше не записать ничего, чем записать ерунду: обычно новых фактов 0–2. Каждый факт — короткая фраза в третьем лице без имени. importance: 3 — важно надолго (имя, город, учёба, главное увлечение), 2 — заметный интерес или черта, 1 — второстепенное.
Ещё ты чистишь старые факты (у них номера #N): в "drop" перечисли номера тех, что мелкие по правилам выше, устарели, противоречат новым сообщениям или повторяют другой факт; в "confirm" — номера тех, что эти сообщения подтверждают снова. Факты с пометкой (владелец) не трогай.
Отдельно выдели СОБЫТИЯ и ПЛАНЫ с датой или сроком: «в субботу собирается играть в Create», «копит на новый ПК», «в пятницу контрольная». Дату переведи в формат ГГГГ-ММ-ДД относительно даты сообщения (если срока нет — null). followup — короткий вопрос, который стоит задать потом («ну что, накопил на ПК?»).
Отвечай строго JSON: {"summary": "1–2 предложения о человеке", "facts": [{"text": "...", "importance": 1}], "drop": [N], "confirm": [N], "events": [{"text": "...", "date": "ГГГГ-ММ-ДД или null", "followup": "..."}]} (до 3 фактов и до 4 событий; только новые или уточнённые).` },
    { role: 'user', content: `Пользователь: ${name}\nТекущее описание: ${u.summary || '—'}\nУже известные факты:\n${facts.map((f) => `#${f.id} ${f.fact}${permanent(f) ? ' (владелец)' : ''}`).join('\n') || '—'}\nСегодня: ${new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.\nУже известные планы:\n${openEvents(u.id).map((e) => '- ' + e.text).join('\n') || '—'}\n\nЕго сообщения (${new Date(msgs[0].created_at).toLocaleDateString('ru-RU')} — ${new Date(msgs[msgs.length - 1].created_at).toLocaleDateString('ru-RU')}):\n${msgs.map((m) => `- [${new Date(m.created_at).toLocaleDateString('ru-RU', { weekday: 'short', day: '2-digit', month: '2-digit' })}] ${clip(m.content, 300)}`).join('\n')}` },
  ];
  try {
    const res = await chat(prompt, { temperature: 0.2, maxTokens: 1500, json: true, timeoutMs: 90000 });
    const json = parseJson(res.text);
    if (!json) throw new Error(`не JSON (${res.model}, ${res.text.length} симв., конец: «${res.text.slice(-60).replace(/\s+/g, ' ')}»)`);
    if (typeof json.summary === 'string' && json.summary.trim()) updateUser(u.id, { summary: json.summary.trim().slice(0, 400) });
    const { dropped, confirmed } = applyCleanup(u.id, facts, json);
    let n = 0;
    for (const f of (Array.isArray(json.facts) ? json.facts : []).slice(0, 3)) {
      const text = typeof f === 'string' ? f : f?.text;
      const imp = Math.round(Number(f?.importance)) || 2;
      if (typeof text === 'string' && mergeFact(u.id, text, 'auto', Math.max(1, Math.min(3, imp)))) n++;
    }
    let ne = 0;
    for (const e of (Array.isArray(json.events) ? json.events : []).slice(0, 4)) if (e && typeof e.text === 'string' && addEvent(u.id, e)) ne++;
    info(`Память обновлена: ${name} (+${n} фактов${dropped ? `, −${dropped} мусора` : ''}${confirmed ? `, ✓${confirmed}` : ''}${ne ? `, +${ne} событий` : ''})`);
    return true;
  } catch (e) {
    warn(`Не удалось обновить память о ${name}: ${e.message}`);
    return false;
  }
}

/** Применить "drop"/"confirm" от ИИ. Трогает только номера из переданного списка и никогда — ручные факты */
function applyCleanup(userId, facts, json, maxDrop = 12) {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const ids = (a) => (Array.isArray(a) ? a : []).map((x) => Number(String(x).replace(/^#/, ''))).filter((x) => byId.has(x));
  let dropped = 0, confirmed = 0;
  for (const id of ids(json.drop).slice(0, maxDrop)) {
    if (permanent(byId.get(id))) continue;
    deleteFact(id); byId.delete(id); dropped++;
  }
  for (const id of ids(json.confirm)) { if (byId.has(id) && !permanent(byId.get(id))) { confirmFact(byId.get(id)); confirmed++; } }
  return { dropped, confirmed };
}

/**
 * Уборка памяти о человеке без новых сообщений: ИИ смотрит на все факты и вычёркивает мусор и дубли.
 * Нужна, чтобы разобрать то, что накопилось при старых, слишком щедрых правилах.
 */
export async function tidyFacts(userId) {
  const u = getUser(userId);
  const facts = userFacts(userId);
  if (!u || facts.filter((f) => !permanent(f)).length < 4) return { dropped: 0 };
  const name = u.display_name || u.username;
  const prompt = [
    { role: 'system', content: `Ты чистишь долговременную память чат-бота о человеке. Оставить надо только то, что пригодится в разговоре и через месяц: имя и прозвища, город, учёба/работа, крупные увлечения и любимые игры, вкусы, долгие цели, близкие друзья, черты характера, повторяющиеся шутки.
Вычеркни (drop): что он когда-то прислал (ссылку, лог, видео, скрин), разовые проблемы и вопросы, что он делал в какой-то момент, одну фразу или комплимент боту, что он «обращается к Клоду», как он пишет (опечатки, сленговое слово, «???»), технические мелочи, догадки («вероятно…»), а также повторы — из похожих фактов оставь один, самый полный. Факты с пометкой (владелец) не трогай.
Отвечай строго JSON: {"drop": [номера]}` },
    { role: 'user', content: `Человек: ${name}\nФакты:\n${facts.map((f) => `#${f.id} ${f.fact}${permanent(f) ? ' (владелец)' : ''}`).join('\n')}` },
  ];
  const res = await chat(prompt, { temperature: 0.1, maxTokens: 600, json: true, timeoutMs: 90000 });
  const json = parseJson(res.text);
  if (!json) throw new Error('не JSON: ' + res.text.slice(0, 80));
  // не даём стереть больше двух третей за раз — на случай, если модель переусердствует
  const { dropped } = applyCleanup(userId, facts, json, Math.ceil(facts.length * 2 / 3));
  info(`Уборка памяти: ${name} — забыл ${dropped} из ${facts.length}`);
  return { dropped };
}

/** Раз в ~10 минут: стереть выцветшее; разовая уборка накопленного мусора (по одному человеку за тик) */
let tidyBusy = false;
export async function memoryTick() {
  const last = Number(kv.get('mem:forgetAt') || 0);
  if (Date.now() - last > 6 * 3600e3) {
    kv.set('mem:forgetAt', Date.now());
    const n = forgetStale();
    if (n) info(`🧹 Память: забыл ${n} выцветших фактов`);
  }
  if (tidyBusy) return;
  const done = new Set(kv.get('mem:tidy:v1') || []);
  const next = db.prepare("SELECT user_id, COUNT(*) n FROM facts WHERE source != 'manual' GROUP BY user_id HAVING n >= 4 ORDER BY n DESC").all()
    .find((r) => !done.has(r.user_id));
  if (!next) return;
  tidyBusy = true;
  try {
    await tidyFacts(next.user_id);
    done.add(next.user_id);
    kv.set('mem:tidy:v1', [...done]);
  } catch (e) { warn(`Уборка памяти: ${e.message}`); } finally { tidyBusy = false; }
}

export function parseJson(text) {
  if (typeof text !== 'string') return null;
  try { return JSON.parse(text); } catch { /* ищем объект внутри */ }
  // модель иногда пишет номера фактов как в подсказке: [ #113 ] — и висячие запятые
  const fix = (s) => s.replace(/#\s*(\d+)/g, '$1').replace(/,\s*([\]}])/g, '$1');
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a >= 0 && b > a) {
    const body = text.slice(a, b + 1);
    try { return JSON.parse(body); } catch { /* */ }
    try { return JSON.parse(fix(body)); } catch { /* */ }
  }
  // ответ оборвался на полуслове: отрезаем недописанное поле и закрываем скобки
  if (a >= 0) {
    const cut = closeTruncated(fix(text.slice(a)));
    if (cut) try { return JSON.parse(cut); } catch { /* */ }
  }
  return null;
}

/** Обрезает JSON до последнего целого элемента и дописывает недостающие скобки */
function closeTruncated(s) {
  const stack = [];
  let inStr = false, esc = false, safe = -1, safeStack = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ']') { stack.pop(); if (!stack.length) return s.slice(0, i + 1); }
    else if (ch === ',') { safe = i; safeStack = [...stack]; }
  }
  if (safe < 0) return null;
  return s.slice(0, safe) + safeStack.reverse().map((c) => (c === '{' ? '}' : ']')).join('');
}
