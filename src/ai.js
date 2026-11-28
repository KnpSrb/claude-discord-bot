/**
 * Клиент для OpenAI-совместимых API с цепочкой провайдеров.
 *
 * Порядок: основной провайдер (модель + резервные модели) → резервные провайдеры
 * (Gemini, Groq…) → для OpenRouter автопоиск других бесплатных моделей.
 *
 * Здоровье:
 *  - модель, которая не ответила (таймаут, 429, 5xx, пустой ответ, сеть), «остывает»
 *    30с → 1м → 2м … до 10 минут и пропускается;
 *  - если провайдер сообщил, что кончился ДНЕВНОЙ лимит/квота — остывает весь
 *    провайдер на час, и бот сразу идёт к следующему.
 *  - для картинок (vision) выбираются только модели, которые умеют смотреть.
 */
import { getSettings, keyFor, PROVIDERS } from './settings.js';
import { stats } from './stats.js';
import { warn, info } from './logger.js';
import { kv } from './db.js';

let active = 0;
const waiters = [];
async function acquire() {
  const max = Math.max(1, getSettings().ai.maxConcurrent || 2);
  if (active < max) { active++; return; }
  await new Promise((r) => waiters.push(r));
  active++;
}
function release() {
  active--;
  const next = waiters.shift();
  if (next) next();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const VISION_RE = /gemini|gemma-[34]|vl\b|-vl|vision|llama-4|gpt-4o|pixtral|qwen.*vl|omni/i;
export const isVisionModel = (m) => VISION_RE.test(m);

function headers(provider) {
  const h = { 'Content-Type': 'application/json' };
  const key = keyFor(provider);
  if (key) h.Authorization = `Bearer ${key}`;
  if (provider === 'openrouter') {
    h['HTTP-Referer'] = 'http://localhost';
    h['X-Title'] = 'claude discord bot';
  }
  return h;
}

// Вырезать «мысли» моделей: <think>, <thought>, <thinking>, <reasoning>, <analysis>.
// Незакрытый тег = модель так и не дошла до ответа → пустой ответ (бот возьмёт следующую модель).
const THOUGHT = '(?:think|thought|thinking|reasoning|analysis)';
function cleanText(t = '') {
  let s = t.replace(new RegExp(`<${THOUGHT}>[\\s\\S]*?</${THOUGHT}>`, 'gi'), '');
  s = s.replace(new RegExp(`<${THOUGHT}>[\\s\\S]*$`, 'i'), '');
  s = s.replace(new RegExp(`^[\\s\\S]*</${THOUGHT}>`, 'i'), ''); // ответ после закрывающего тега без открывающего
  return s.trim();
}

// Черновик модели, просочившийся в ответ: строки-пункты вида «*   *Refining», «**Drafting the reply:**», «- Self-correction…»
const LEAK = /^\s*(?:[*•-]\s*)*\**\s*(?:refin|draft|think|analy[sz]|plan(?:ning)?\b|consider|evaluat|revis|self[- ]?correct|final (?:answer|polish|check|response|output)|option \d|constraint|check(?:ing)?\b|review|polish|tone\b|persona\b|brainstorm|response (?:plan|strategy)|output\b|let me|i (?:need|should|will)\b|the user)/i;
export function stripLeak(t = '') {
  const lines = t.split('\n');
  // черновик пишется по-английски: строки с кириллицей не трогаем
  const i = lines.findIndex((l) => LEAK.test(l) && !/[а-яё]/i.test(l));
  if (i < 0) return { text: t, leaked: false };
  return { text: lines.slice(0, i).join('\n').trim(), leaked: true };
}

/** Обрезанный по лимиту текст: оставить до последнего законченного предложения */
function lastSentence(t) {
  const m = t.match(/^[\s\S]*[.!?…)😀-🫶](?=\s|$)/u);
  return m && m[0].length >= t.length * 0.4 ? m[0].trim() : '';
}

/* ---------- здоровье ---------- */
const health = new Map();          // "provider/model" -> {fails, until}
const providerDown = new Map();    // provider -> until
const markFail = (id) => {
  const h = health.get(id) || { fails: 0 };
  h.fails++;
  h.until = Date.now() + Math.min(10 * 60e3, 30e3 * 2 ** (h.fails - 1));
  health.set(id, h);
};
const isCooling = (c) => (health.get(c.id)?.until || 0) > Date.now() || (providerDown.get(c.provider) || 0) > Date.now();

/* ---------- скорость моделей (за последний час) ---------- */
const perf = new Map(); // id -> [{ts, ms, ok}]
function recordPerf(id, ms, ok) {
  const now = Date.now();
  const arr = (perf.get(id) || []).filter((x) => now - x.ts < 3600e3);
  arr.push({ ts: now, ms, ok });
  perf.set(id, arr.slice(-50));
}
/** Чем меньше — тем раньше пробуем. Новые модели — по порядку из настроек. */
function speedScore(c, i) {
  const s = (perf.get(c.id) || []).filter((x) => Date.now() - x.ts < 3600e3);
  if (!s.length) return 15000 + i * 500;
  const ok = s.filter((x) => x.ok);
  const avg = ok.length ? ok.reduce((a, x) => a + x.ms, 0) / ok.length : 60000;
  return avg * (1 + 2 * (1 - ok.length / s.length));
}

/* ---------- счётчик запросов по провайдерам (за сутки) ---------- */
// Примерные бесплатные лимиты в сутки (у Gemini — на каждую модель отдельно)
export const DAILY_LIMITS = { openrouter: 50, gemini: 1000, groq: 1000 };
const today = () => new Date().toISOString().slice(0, 10);
let usage = kv.get('usage', {});
let usageDirty = false;
function countUsage(provider, field, n = 1) {
  const d = today();
  if (!usage[d]) usage = { [d]: {} }; // храним только сегодняшний день
  const u = (usage[d][provider] ||= { requests: 0, ok: 0, errors: 0, tokens: 0, limitHits: 0 });
  u[field] += n;
  usageDirty = true;
}
setInterval(() => { if (usageDirty) { kv.set('usage', usage); usageDirty = false; } }, 10000).unref();

/* ---------- лимиты моделей: запросов в минуту и в сутки ---------- */
// Бесплатный Gemini: у flash-lite — 20 запросов в минуту и 500 в сутки, на каждую модель отдельно.
// Сутки у Google считаются по тихоокеанскому времени. Правила можно поменять в settings.ai.rateLimits.
export const RATE_DEFAULT = [{ match: '^gemini/.*flash-lite', rpm: 20, rpd: 500 }];
const rateRules = () => getSettings().ai?.rateLimits || RATE_DEFAULT;
const rateRule = (id) => rateRules().find((r) => { try { return new RegExp(r.match).test(id); } catch { return false; } });
const pacificDay = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
const minuteLog = new Map(); // id -> [метки времени запросов]
let dayLog = kv.get('aiModelDay', {});
function dayCount(id) { const d = pacificDay(); if (!dayLog[d]) dayLog = { [d]: {} }; return dayLog[d][id] || 0; }
/** Сколько ждать до свободного места (мс); Infinity — сутки выбраны. reserve — доля суток, которую фоновые задачи не трогают */
export function rateWait(id, { reserve = 0 } = {}) {
  const r = rateRule(id);
  if (!r) return 0;
  if (r.rpd && dayCount(id) >= r.rpd * (1 - reserve)) return Infinity;
  if (!r.rpm) return 0;
  const now = Date.now();
  const log = (minuteLog.get(id) || []).filter((t) => t > now - 60e3);
  minuteLog.set(id, log);
  return log.length < r.rpm ? 0 : log[log.length - r.rpm] + 60e3 - now + 50;
}
function rateTake(id, at = Date.now()) {
  if (!rateRule(id)) return;
  minuteLog.set(id, [...(minuteLog.get(id) || []), at]);
  const d = pacificDay(); dayCount(id);
  dayLog[d][id] = (dayLog[d][id] || 0) + 1;
  kv.set('aiModelDay', dayLog);
}
export const __rate = { rateTake, rateRule };
/** Для панели и тестов: сколько потрачено у моделей с лимитами */
export function rateStatus() {
  const now = Date.now(), d = pacificDay();
  return Object.entries(dayLog[d] || {}).map(([id, n]) => {
    const r = rateRule(id) || {};
    return { id, today: n, rpd: r.rpd || null, lastMinute: (minuteLog.get(id) || []).filter((t) => t > now - 60e3).length, rpm: r.rpm || null };
  });
}

export function usageToday() {
  const now = Date.now();
  const u = usage[today()] || {};
  return Object.keys(PROVIDERS).filter((p) => keyFor(p) || u[p]).map((p) => ({
    provider: p, name: PROVIDERS[p].name, ...{ requests: 0, ok: 0, errors: 0, tokens: 0, limitHits: 0, ...u[p] },
    limit: DAILY_LIMITS[p] || null,
    downForMin: (providerDown.get(p) || 0) > now ? Math.ceil((providerDown.get(p) - now) / 60000) : 0,
    models: [...perf].filter(([id]) => id.startsWith(p + '/')).map(([id, arr]) => {
      const ok = arr.filter((x) => x.ok);
      return { model: id.slice(p.length + 1), calls: arr.length, ok: ok.length, avgMs: ok.length ? Math.round(ok.reduce((a, x) => a + x.ms, 0) / ok.length) : null };
    }),
  }));
}

export function modelHealth() {
  const now = Date.now();
  return {
    models: Object.fromEntries([...health].map(([m, h]) => [m, { fails: h.fails, coolingSec: Math.max(0, Math.round((h.until - now) / 1000)) }])),
    providers: Object.fromEntries([...providerDown].filter(([, t]) => t > now).map(([p, t]) => [p, Math.round((t - now) / 60000) + ' мин'])),
  };
}

/* ---------- кандидаты ---------- */
function candidates() {
  const ai = getSettings().ai;
  const out = [];
  const add = (provider, base, models) => {
    base = (base || PROVIDERS[provider]?.baseUrl || '').replace(/\/+$/, '');
    if (!base) return;
    if (provider !== 'ollama' && provider !== 'custom' && !keyFor(provider)) return; // нет ключа — пропускаем
    for (const model of models.filter(Boolean)) {
      const id = `${provider}/${model}`;
      if (!out.some((c) => c.id === id)) out.push({ provider, base, model, id });
    }
  };
  add(ai.provider, ai.baseUrl, [ai.model, ...(ai.fallbackModels || [])]);
  for (const b of ai.backups || []) if (b.enabled !== false && b.provider !== ai.provider) add(b.provider, b.baseUrl, b.models || []);
  return out;
}

let freeCache = { at: 0, list: [] };
async function discoverFreeModels() {
  if (Date.now() - freeCache.at < 3600e3) return freeCache.list;
  try {
    const res = await fetch('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(15000) });
    const data = await res.json();
    freeCache = { at: Date.now(), list: (data.data || []).map((m) => m.id).filter((m) => m.endsWith(':free')) };
  } catch { /* нет списка — нет и запасных */ }
  return freeCache.list;
}

function textOnly(messages) {
  return messages.map((m) => (Array.isArray(m.content)
    ? { ...m, content: m.content.map((p) => (p.type === 'text' ? p.text : '[картинка]')).join('\n') }
    : m));
}

async function callOnce(c, messages, opts) {
  const ai = getSettings().ai;
  const body = { model: c.model, messages, temperature: opts.temperature ?? ai.temperature, max_tokens: opts.maxTokens ?? ai.maxTokens };
  if (opts.json) body.response_format = { type: 'json_object' };
  if (c.provider === 'openrouter') body.reasoning = { effort: 'low', exclude: true };
  if (c.provider === 'gemini' && !/gemma/.test(c.model)) body.reasoning_effort = 'low';
  stats.inc('aiCalls');
  countUsage(c.provider, 'requests');
  const t0 = Date.now();
  let res;
  try {
    res = await fetch(`${c.base}/chat/completions`, {
      method: 'POST', headers: headers(c.provider), body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 35000),
    });
  } catch (e) {
    return { ok: false, err: e.name === 'TimeoutError' ? 'не ответила вовремя' : `сеть: ${e.message}` };
  }
  if (!res.ok) {
    const t = (await res.text().catch(() => '')).slice(0, 400);
    return {
      ok: false, status: res.status, err: `HTTP ${res.status} ${t.slice(0, 160)}`,
      formatErr: res.status === 400 && /response_format|json/i.test(t),
      daily: res.status === 429 && /per[- ]?day|daily|quota|RESOURCE_EXHAUSTED|free-models-per-day|limit exceeded/i.test(t),
    };
  }
  const data = await res.json().catch(() => ({}));
  let text = cleanText(data.choices?.[0]?.message?.content ?? '');
  stats.add('tokensIn', data.usage?.prompt_tokens || 0);
  stats.add('tokensOut', data.usage?.completion_tokens || 0);
  countUsage(c.provider, 'tokens', (data.usage?.prompt_tokens || 0) + (data.usage?.completion_tokens || 0));
  const cut = data.choices?.[0]?.finish_reason === 'length';
  let leaked = false;
  if (!opts.json) ({ text, leaked } = stripLeak(text));
  if (!text) return { ok: false, err: cut ? 'не хватило токенов (ушли на размышления)' : leaked ? 'вместо ответа — черновик' : 'пустой ответ', tooShort: cut || leaked };
  // ответ оборван лимитом токенов (часть ушла на размышления) или в нём хвост черновика — попросить заново с запасом
  if (cut || leaked) {
    if (!opts.lastTry) return { ok: false, err: cut ? 'ответ оборван лимитом токенов' : 'в ответ просочился черновик', tooShort: true };
    if (opts.json) return { ok: false, err: 'JSON оборван лимитом токенов' };
    if (cut) text = lastSentence(text);
    if (!text) return { ok: false, err: 'ответ оборван лимитом токенов' };
  }
  return { ok: true, text, usage: data.usage || {} };
}

/**
 * @param messages  OpenAI-сообщения; content может быть массивом с image_url (vision)
 * @param opts      {temperature, maxTokens, json, timeoutMs, vision}
 */
export async function chat(messages, opts = {}) {
  // в автотестах (npm test) ИИ не зовём: тесты не тратят лимиты и не зависят от сети
  if (process.env.CLAUDE_NO_AI === '1') throw new Error('ИИ выключен (CLAUDE_NO_AI=1)');
  let list = candidates();
  if (!list.length) throw new Error('Не настроен ни один провайдер ИИ с ключом (Настройки → ИИ)');
  const hasImages = messages.some((m) => Array.isArray(m.content));
  let msgs = messages;
  if (hasImages) {
    const vis = list.filter((c) => isVisionModel(c.model));
    if (vis.length) list = [...vis, ...list.filter((c) => !vis.includes(c))];
  }

  await acquire();
  const started = Date.now();
  const errors = [];
  const tried = new Set();
  const left = () => (opts.deadlineMs ? opts.deadlineMs - (Date.now() - started) : Infinity);
  const attempt = async (c) => {
    if ((providerDown.get(c.provider) || 0) > Date.now()) return null;
    if (left() < 3000) throw new Error(`ИИ не успел ответить за ${Math.round(opts.deadlineMs / 1000)}с. ${errors.slice(-3).join(' | ')}`);
    tried.add(c.id);
    // лимит модели: в минуту — подождать, если недолго; за сутки — сразу к следующей модели
    const wait = rateWait(c.id, { reserve: opts.background ? 0.2 : 0 });
    if (wait === Infinity) { errors.push(`${c.id}: суточный лимит${opts.background ? ' (фону оставлен запас для ответов людям)' : ''}`); return null; }
    if (wait > 0) {
      if (wait > Math.min(opts.maxRateWaitMs ?? 20000, left() - 5000)) { errors.push(`${c.id}: лимит в минуту, ждать ${Math.ceil(wait / 1000)}с`); return null; }
      rateTake(c.id, Date.now() + wait);
      await sleep(wait);
    } else rateTake(c.id);
    const tStart = Date.now();
    const m = hasImages && !isVisionModel(c.model) ? textOnly(msgs) : msgs;
    opts = { ...opts, timeoutMs: Math.min(opts.timeoutMs ?? 35000, left()) };
    let r = await callOnce(c, m, opts);
    if (!r.ok && r.formatErr && opts.json) { rateTake(c.id); r = await callOnce(c, m, { ...opts, json: false }); }
    if (!r.ok && r.tooShort) rateTake(c.id);
    if (!r.ok && r.tooShort) r = await callOnce(c, m, { ...opts, lastTry: true, maxTokens: Math.min(4000, (opts.maxTokens ?? getSettings().ai.maxTokens) * 4) });
    recordPerf(c.id, Date.now() - tStart, r.ok);
    countUsage(c.provider, r.ok ? 'ok' : 'errors');
    if (r.daily) countUsage(c.provider, 'limitHits');
    if (r.ok) {
      health.delete(c.id);
      return { text: r.text, model: c.model, provider: c.provider, usage: r.usage, latency: Date.now() - started, sawImages: hasImages && isVisionModel(c.model) };
    }
    stats.inc('aiErrors');
    markFail(c.id);
    errors.push(`${c.id}: ${r.err}`);
    if (r.daily) {
      providerDown.set(c.provider, Date.now() + 3600e3);
      warn(`ИИ: у ${PROVIDERS[c.provider]?.name || c.provider} кончился дневной лимит — переключаюсь на другого провайдера на час`);
    } else if (r.status === 401 || r.status === 403) {
      providerDown.set(c.provider, Date.now() + 30 * 60e3);
      warn(`ИИ: ключ ${c.provider} не подходит (${r.status}) — пропускаю этого провайдера`);
    } else {
      if (r.status === 503) health.get(c.id).until = Date.now() + 2 * 60e3; // перегружена — отдохнёт 2 минуты
      warn(`ИИ: ${c.id} — ${r.err.slice(0, 80)}; пробую следующую`);
    }
    return null;
  };

  try {
    const healthy = list.filter((c) => !isCooling(c));
    if (getSettings().ai.speedRank !== false) {
      const pos = new Map(list.map((c, i) => [c.id, i]));
      healthy.sort((a, b) => speedScore(a, pos.get(a.id)) - speedScore(b, pos.get(b.id)));
    }
    const order = [...healthy, ...list.filter(isCooling)];
    for (const c of order) { const r = await attempt(c); if (r) return r; }
    await sleep(1500);
    for (const c of list) { if (tried.has(c.id) && isCooling(c) && (providerDown.get(c.provider) || 0) > Date.now()) continue; const r = await attempt(c); if (r) return r; }
    if (keyFor('openrouter') && (providerDown.get('openrouter') || 0) < Date.now()) {
      const extra = (await discoverFreeModels())
        .filter((m) => !tried.has(`openrouter/${m}`) && (!hasImages || isVisionModel(m))).slice(0, 4);
      for (const model of extra) {
        const r = await attempt({ provider: 'openrouter', base: PROVIDERS.openrouter.baseUrl, model, id: `openrouter/${model}` });
        if (r) { info(`ИИ: выручила запасная бесплатная модель ${model}`); return r; }
      }
    }
    throw new Error(`Ни одна модель не ответила. ${errors.slice(-3).join(' | ')}`);
  } finally {
    release();
  }
}

export async function listModels(provider) {
  const ai = getSettings().ai;
  provider = provider || ai.provider;
  const base = ((provider === ai.provider ? ai.baseUrl : '') || PROVIDERS[provider]?.baseUrl || '').replace(/\/+$/, '');
  const res = await fetch(`${base}/models`, { headers: headers(provider), signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const list = (data.data || data.models || []).map((m) => (m.id || m.name || '').replace(/^models\//, '')).filter(Boolean);
  return [...new Set(list)].sort();
}
