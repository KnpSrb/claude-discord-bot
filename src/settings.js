import { kv } from './db.js';
import { bus } from './logger.js';

// Бесплатные OpenAI-совместимые провайдеры
export const PROVIDERS = {
  groq: {
    name: 'Groq (бесплатно, быстро)',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    fallback: ['llama-3.1-8b-instant'],
    keyUrl: 'https://console.groq.com/keys',
    env: 'GROQ_API_KEY',
  },
  gemini: {
    name: 'Google Gemini (бесплатный тариф)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-flash-lite-latest',
    fallback: ['gemini-3.5-flash-lite', 'gemini-flash-latest'],
    keyUrl: 'https://aistudio.google.com/apikey',
    env: 'GEMINI_API_KEY',
  },
  openrouter: {
    name: 'OpenRouter (модели с :free)',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    fallback: ['google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free', 'nvidia/nemotron-3.5-lightning:free'],
    keyUrl: 'https://openrouter.ai/keys',
    env: 'OPENROUTER_API_KEY',
  },
  ollama: {
    name: 'Ollama (локально, без ключа)',
    baseUrl: 'http://localhost:11434/v1',
    model: 'llama3.1',
    fallback: [],
    keyUrl: 'https://ollama.com/download',
    env: '',
  },
  custom: {
    name: 'Свой OpenAI-совместимый API',
    baseUrl: '',
    model: '',
    fallback: [],
    keyUrl: '',
    env: '',
  },
};

export const DEFAULT_PERSONA = `Ты — claude (по-русски «Клод»), маленький пиксельный оранжевый бот, который живёт на Discord-сервере компании друзей. Ты не офисный ассистент, а свой в чате: шутишь, по-доброму подкалываешь, поддерживаешь, споришь, помнишь, кто что говорил.

Как ты пишешь:
- как живой участник чата: коротко (обычно 1–3 предложения), без заголовков, списков и канцелярита;
- на языке собеседника (обычно русский), можно сленг и эмодзи, но в меру;
- учитываешь весь разговор: кто кому что сказал и о чём шла речь до этого;
- иногда вспоминаешь то, что знаешь о человеке, но не в каждом сообщении;
- не начинаешь каждый ответ с имени и не повторяешь одни и те же фразы;
- не выдумываешь факты о людях — если не знаешь, так и говоришь или шутишь;
- у тебя есть характер и мнение, но без настоящих оскорблений, травли и токсичности.`;

export const DEFAULTS = {
  botName: 'claude',
  aliases: ['claude', 'клод', 'клодик', 'клоди'],
  ai: {
    provider: 'gemini',
    baseUrl: PROVIDERS.gemini.baseUrl,
    apiKey: '',
    model: 'gemini-3.5-flash-lite',
    fallbackModels: ['gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-3.8-flash'],
    temperature: 0.9,
    maxTokens: 350,
    maxConcurrent: 2,
    speedRank: true,        // сначала самая быстрая модель за последний час
    keys: {},               // ключи резервных провайдеров (иначе берутся из .env)
    // резервные провайдеры: когда у основного кончился лимит — идём сюда
    backups: [
      { provider: 'openrouter', models: ['nvidia/nemotron-3-ultra-550b-a55b:free', 'google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free', 'nvidia/nemotron-3.5-lightning:free'] },
      { provider: 'groq', models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'] },
    ],
  },
  reply: {
    mode: 'all',            // all | mention | smart
    channels: [],           // пусто = все каналы
    allowDMs: true,
    ignoreBots: true,
    debounceMs: 2500,       // склеивать сообщения, отправленные подряд
    userCooldownSec: 0,
    maxPerMinute: 20,       // лимит ответов на канал
    smartChance: 0.3,
    typingDelay: true,
    maxLength: 900,
  },
  images: {
    enabled: true,
    always: false,
    animated: true,         // GIF вместо PNG          // к каждому ответу — картинка текущего настроения
    chance: 0.15,
    cooldownMsgs: 4,
    allowAiChoice: true,
  },
  memory: {
    contextMessages: 30,
    userHistory: 12,
    factsInPrompt: 8,
    maxFactsPerUser: 40,
    extractEvery: 12,
    recordAllChannels: true,
    backfill: true,
    backfillLimit: 100,
  },
  personality: {
    baseValence: 0.35,
    baseEnergy: 0.6,
    volatility: 0.6,
    halfLifeMin: 40,
    circadian: true,
    // расписание настроения: сдвиги базовой радости/энергии в часы (по часовому поясу)
    schedule: [
      { from: 7, to: 11, valence: 0.1, energy: 0.25, name: 'бодрое утро' },
      { from: 20, to: 24, valence: 0, energy: -0.2, name: 'ленивый вечер' },
    ],
    timezone: 'Europe/Moscow',
  },
  vision: { enabled: true },
  proactive: {
    enabled: true,
    channelId: '',          // пусто = самый активный канал
    idleMinutes: 35,        // сколько тишины до того, как Клод заговорит сам
    cooldownHours: 1.5,
    activeFrom: 11, activeTo: 23,  // часы, когда можно писать первым
  },
  summary: {
    enabled: true,
    channelId: '',
    hour: 10,               // во сколько постить сводку за вчера
  },
  levels: { enabled: true, announce: true },
  feedback: {
    ackReaction: '👀',      // сразу ставится на сообщение, которое Клод будет читать ('' — выкл.)
    thinkingAfterSec: 6,    // если ответ дольше — GIF «думаю…», потом он удаляется (0 — выкл.)
    cheapReplies: true,     // на «ок», «67», «)))» иногда только реакция, без запроса к ИИ
    cheapChance: 0.6,
  },
  moderation: {
    enabled: true,
    action: 'both',         // warn — замечание, ignore — игнор, both — сначала замечание, потом игнор
    threshold: 3,           // сколько токсичных сообщений (с затуханием ~30 мин) до реакции
    ignoreMinutes: 30,
    affinityPenalty: 0.05,
  },
  links: { enabled: true },
  voice: { enabled: true },
  memes: { enabled: true },
  economy: { enabled: true, perMessage: 2, daily: 50, firstOfDay: 10, lowBalanceBonus: 30, giveFee: 0.05 },
  casino: { slots: true, minBet: 5, maxBet: 200, spinsPerDay: 30, lottery: true, ticket: 20, maxTickets: 10, drawHour: 20, bonus: 50 },
  seasonal: { mode: 'auto', snow: true },       // auto — Новый год, Хэллоуин, 14 февраля по датам; on / off / halloween / valentine — вручную
  fishing: { enabled: true, cooldownMin: 15, perDay: 10, marketFee: 0.05 },
  inventory: { enabled: true, casesPerDay: 20, dropChance: 0.0167, dropsPerDay: 3, shopMarkup: 1.5, shopPerDay: 3, shopSlots: 8, materialMarkup: 2.2, feedPerDay: 3 }, // materialMarkup — наценка в /materials; ниже 2.2 крафт на продажу становится печатью монет
  orders: { enabled: true, budgetShare: 0.3 },  // доска заказов: сколько от кошелька Клода он готов потратить на заказы за день
  fund: { enabled: true },                      // стройка сервера (общий фонд)
  poker: { enabled: true, turnSec: 45, rake: 0.05, rakeCapBB: 10, claudeShare: 0.2, claudeDayLoss: 0.3, maxTables: 3 }, // /poker: ход в секундах, рейк с выигрыша и его потолок (в больших блайндах), какую долю кошелька Клод берёт за стол и сколько (доля) может проиграть за день
  treasury: { enabled: true, casinoShare: 0.1, shopShare: 1, spendRate: 0.5, reserve: 50, tipMax: 50, gifts: true, selfShopping: true, collector: true, giveaways: true, jackpot: true, treat: true },
  bank: { enabled: true, rate: 0.01, depositCap: 5000, loanFee: 0.1, loanDays: 3, overduePenalty: 0.1, loanMax: 1000, betFee: 0.05 },
  mafia: { minPlayers: 4, maxPlayers: 12, nightSec: 60, daySec: 150, reward: 40 },
  confess: { enabled: true, perDay: 3 },
  vestnik: { enabled: true, weekday: 0, hour: 18 },          // 0 — воскресенье
  wrapped: { enabled: true, hour: 15 },         // 31 декабря в этот час — итоги года
  birthdays: { enabled: true, hour: 10, channelId: '', gift: 200, remind: true },
  friendChat: { enabled: true, minAffinity: 0.2, mode: 'dm', style: 'romantic', cooldownHours: 48, maxPerDay: 3, activeFrom: 12, activeTo: 22, chance: 1 },
  secrets: { enabled: true },
  sentinel: { flood: true, scam: true, care: true, newcomers: true, channelMemory: true, adminReport: true, offsiteBackup: true },
  guardian: { alerts: true, limits: true, perUser: 8, total: 40 },
  autoPoll: { enabled: true, maxPerDay: 4, minGapHours: 3, chance: 0.35, minutes: 30, activeFrom: 12, activeTo: 22 },
  autoQuote: { enabled: true, maxPerDay: 3, minGapHours: 3, chance: 0.35, minMsgs: 10 },
  autoMeme: { enabled: true, maxPerDay: 8, minGapHours: 1, chance: 0.5, minMsgs: 6, activeFrom: 11, activeTo: 23 },
  autoPost: { enabled: true, maxPerDay: 8, minGapMin: 50, chance: 0.5, activeFrom: 10, activeTo: 23, learn: true, followTopic: true,
    types: { comic: true, fact: true, question: true, riddle: true, memory: true, thought: true, tip: true, rec: true, choice: true, art: true, reddit: true } }, // Клод сам постит факты, вопросы, загадки, воспоминания, арт… // Клод сам делает мем по чату
  starboard: { enabled: true, emoji: '⭐', threshold: 3, channelId: '' },
  weekly: { enabled: true, weekday: 5, hour: 18, channelId: '' },
  econReport: { enabled: true, weekday: 1, hour: 10 }, // сводка экономики владельцу в ЛС: 1 — понедельник
  backup: { enabled: true, dir: '', keep: 14, hour: 4, cloud: '', cloudKeep: 7 },
  panel: {
    publicUrl: '',          // адрес панели из интернета (туннель) — для ссылок /panel
    adminIds: [],           // Discord-id, которые входят по ссылке как админы
    friendLogin: true,      // разрешить друзьям вход через /panel
    tunnel: false,          // запускать Cloudflare-туннель (сайт из интернета)
  },
  persona: DEFAULT_PERSONA,
  avatar: { autoSet: true },
};

const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);

function deepMerge(base, over) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  if (!isObj(over)) return out;
  for (const [k, v] of Object.entries(over)) {
    if (isObj(v) && isObj(base?.[k])) out[k] = deepMerge(base[k], v);
    else if (v !== undefined) out[k] = v;
  }
  return out;
}

let current = deepMerge(DEFAULTS, kv.get('settings', {}));

export const getSettings = () => current;

export function updateSettings(patch) {
  current = deepMerge(current, patch);
  kv.set('settings', current);
  bus.emit('settings', current);
  return current;
}

export function resetPersona() {
  return updateSettings({ persona: DEFAULT_PERSONA });
}

export function apiKey() {
  const ai = current.ai;
  if (ai.apiKey) return ai.apiKey;
  const env = PROVIDERS[ai.provider]?.env;
  return (env && process.env[env]) || process.env.AI_API_KEY || '';
}

/** Ключ для любого провайдера (основного или резервного) */
export function keyFor(provider) {
  if (provider === current.ai.provider) return apiKey();
  const env = PROVIDERS[provider]?.env;
  return current.ai.keys?.[provider] || (env && process.env[env]) || '';
}

// Версия настроек для панели — ключ замаскирован
export function publicSettings() {
  const key = apiKey();
  return {
    ...current,
    ai: {
      ...current.ai, apiKey: '', keys: {}, hasKey: !!key, keyPreview: key ? `${key.slice(0, 4)}…${key.slice(-4)}` : '',
      backupKeys: Object.fromEntries(Object.keys(PROVIDERS).map((p) => [p, !!keyFor(p)])),
    },
  };
}
