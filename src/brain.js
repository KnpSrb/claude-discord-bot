/**
 * «Мозг»: принимает сообщения, решает, отвечать ли, собирает промпт, зовёт ИИ,
 * разбирает метки [[img]] [[remember]] [[react]] и выбирает картинку.
 */
import { saveMessage, upsertUser, getUser, updateUser, db } from './db.js';
import { getSettings } from './settings.js';
import { seasonalPrompt } from './seasonal.js';
import { pursePrompt, tipFromClaude } from './treasury.js';
import { bankPrompt } from './bank.js';
import { exchangePrompt } from './exchange.js';
import { cardsPrompt } from './cards.js';
import { lifePrompt } from './life.js';
import { stocksPrompt } from './stocks.js';
import { electPrompt } from './elect.js';
import { badgesPrompt } from './badges.js';
import { wantedPrompt } from './wanted.js';
import { giftPrompt } from './claudegift.js';
import { weddingPrompt, canPropose } from './wedding.js';
import { cipherPrompt } from './cipher.js';
import { romancePrompt } from './friends.js';
import { GUARD_PROMPT, injectionNote, aiBudgetLow } from './guardian.js';
import { channelMemory } from './sentinel.js';
import { analyze } from './sentiment.js';
import { applyMessage, getMood, moodPrompt } from './mood.js';
import { buildPrompt, updateAffinity, maybeExtract, mergeFact } from './memory.js';
import { chat } from './ai.js';
import { SPRITE_NAMES, spritePath, spriteGifPath } from './sprites.js';
import { stats } from './stats.js';
import { bus } from './logger.js';
import { eventsPrompt } from './events.js';
import { voicePrompt } from './voice.js';
import { describeLinks } from './links.js';
import { hooks } from './hooks.js';
import { renderMeme } from './meme.js';

export function addressesBot(m) {
  if (m.isDM || m.mentionsBot || m.replyToBot) return true;
  const names = getSettings().aliases.map((a) => a.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean);
  if (!names.length) return false;
  const re = new RegExp(`(^|[^\\p{L}])(${names.join('|')})\\p{L}{0,3}(?=[^\\p{L}]|$)`, 'iu');
  return re.test(m.content || '');
}

/* ---------- токсичность ----------
 * Счётчик на человека с затуханием (полураспад 30 мин): оскорбление/слюр = +1,
 * оскорбление в адрес Клода = +1.5. Каждое такое сообщение снижает отношение Клода.
 * Порог → замечание (не чаще раза в час) → при продолжении игнор на N минут.
 */
const SLURS = /(^|[^\p{L}])(нег(р|ры|ров)|пид(о|а)р|хохл|чурк|жид|шлюх|хуесос|гандон|долбо[её]б|уеб(ок|ан)|ебан(ат|н?ый)|даун|сука|мраз(ь|и)|выблядок|твоя мать)/iu;
const tox = new Map(); // userId -> { v, t, warnedAt, ignoredUntil }
function toxState(id) {
  const st = tox.get(id) || { v: 0, t: Date.now(), warnedAt: 0, ignoredUntil: 0 };
  st.v *= Math.pow(0.5, (Date.now() - st.t) / (30 * 60e3));
  st.t = Date.now();
  tox.set(id, st);
  return st;
}
export const isToxic = (text, sent) => sent.insult || SLURS.test(text || '');
export function toxicityInfo(id) {
  const st = toxState(id);
  return { level: Math.round(st.v * 10) / 10, ignoredMin: st.ignoredUntil > Date.now() ? Math.ceil((st.ignoredUntil - Date.now()) / 60000) : 0 };
}
export function unignore(id) { const st = toxState(id); st.ignoredUntil = 0; st.v = 0; }

/** Что сделать с токсичным человеком: null | 'warn' | 'ignore' */
function moderate(m, sent, toBot) {
  const mod = getSettings().moderation;
  if (!mod?.enabled || !isToxic(m.content, sent)) return null;
  const st = toxState(m.authorId);
  st.v += toBot ? 1.5 : 1;
  const u = getUser(m.authorId);
  if (u) updateUser(m.authorId, { affinity: Math.max(-1, u.affinity - (mod.affinityPenalty ?? 0.05)) });
  if (st.v < mod.threshold || st.ignoredUntil > Date.now()) return null;
  const now = Date.now();
  const canWarn = now - st.warnedAt > 60 * 60e3;
  if (mod.action === 'warn' || (mod.action === 'both' && canWarn)) {
    if (!canWarn) return null;
    st.warnedAt = now;
    return 'warn';
  }
  st.ignoredUntil = now + mod.ignoreMinutes * 60e3;
  st.v = 0;
  return 'ignore';
}

/* ---------- дешёвые ответы реакцией ---------- */
const TRIVIAL = new Set(['ок', 'окей', 'ok', 'ага', 'да', 'нет', 'неа', 'лол', 'кек', 'хз', 'ясно', 'понятно', 'пон', 'норм', 'ладно', '+', 'оо', 'ооо', 'хах', 'ахах', 'ахаха', 'хахаха', 'жиза', 'база', 'кринж', 'имба', 'ну', 'мда', 'угу', 'ммм', 'xd', 'lol', 'ok']);
const MOOD_EMOJI = {
  excited: ['🤩', '🔥', '😂'], happy: ['😂', '👍', '🔥', '😄'], cool: ['😎', '👌', '🗿'], neutral: ['👀', '👍', '🤔'],
  bored: ['🥱', '🙃', '🗿'], sleepy: ['😴', '🥱'], sad: ['😔', '🫠'], angry: ['🙄', '😤', '💢'],
};
/** Если сообщение пустяковое — вернуть эмодзи для реакции вместо ответа */
export function cheapReaction(m, toBot) {
  const f = getSettings().feedback;
  if (!f?.cheapReplies || toBot || m.images?.length) return null;
  const t = (m.content || '').trim().toLowerCase().replace(/ё/g, 'е');
  if (!t || /https?:\/\//.test(t)) return null;
  const trivial = TRIVIAL.has(t.replace(/[!?.,)]+$/g, '')) || /^[\d\s)(.!?,xх👍😂🤣😭💀🗿+-]+$/u.test(t) || t.length <= 2;
  if (!trivial || Math.random() > f.cheapChance) return null;
  const set = MOOD_EMOJI[getMood().label] || MOOD_EMOJI.neutral;
  stats.inc('savedRequests');
  return set[Math.floor(Math.random() * set.length)];
}

/** Сохранить сообщение человека и пересчитать настроение/отношение. */
export function ingest(m, { silent = false } = {}) {
  const sent = analyze(m.content || '');
  const toBot = addressesBot(m);
  const inserted = saveMessage({ ...m, sentiment: sent.score });
  if (!inserted) return { sent, toBot, duplicate: true };

  if (!m.isBot) {
    upsertUser({ id: m.authorId, username: m.username, displayName: m.authorName, avatarUrl: m.avatarUrl }, true, m.createdAt);
    if (!silent) {
      stats.inc('messagesSeen');
      const affinity = updateAffinity(m.authorId, sent, toBot);
      applyMessage(sent, { affinity, toBot, author: m.authorName });
      maybeExtract(m.authorId);
      const action = moderate(m, sent, toBot);
      if (action) bus.emit('log', { ts: Date.now(), level: 'warn', msg: `Модерация: ${m.authorName} — ${action === 'warn' ? 'замечание' : 'игнор ' + getSettings().moderation.ignoreMinutes + ' мин'}` });
      if (!silent) bus.emit('message', { ...m, sentiment: sent.score, toBot });
      return { sent, toBot, moderation: action };
    }
  }
  if (!silent) bus.emit('message', { ...m, sentiment: sent.score, toBot });
  return { sent, toBot };
}

const lastReplyByUser = new Map();
const channelReplies = new Map();

export function shouldReply(m, { toBot, sent }) {
  const s = getSettings();
  const r = s.reply;
  if (m.isBot) return false;
  const u = getUser(m.authorId);
  if (u?.ignored) return false;
  if (toxState(m.authorId).ignoredUntil > Date.now()) return false;
  if (m.isDM) { if (!r.allowDMs) return false; }
  else if (r.channels.length && !r.channels.includes(m.channelId)) return false;

  const now = Date.now();
  if (r.userCooldownSec > 0 && !toBot && now - (lastReplyByUser.get(m.authorId) || 0) < r.userCooldownSec * 1000) return false;
  const times = (channelReplies.get(m.channelId) || []).filter((t) => now - t < 60000);
  channelReplies.set(m.channelId, times);
  if (times.length >= r.maxPerMinute) return false;

  if (r.mode === 'all') return true;
  if (toBot) return true;
  if (r.mode === 'mention') return false;
  // smart: шанс зависит от желания общаться, энергии и того, вопрос ли это
  const mood = getMood();
  let p = r.smartChance * (0.4 + mood.sociability) * (0.5 + mood.energy);
  if (sent.question) p += 0.25;
  if (aiBudgetLow()) p *= 0.3; // режим экономии
  return Math.random() < Math.min(0.95, p);
}

export function noteReplied(m) {
  lastReplyByUser.set(m.authorId, Date.now());
  const arr = channelReplies.get(m.channelId) || [];
  arr.push(Date.now());
  channelReplies.set(m.channelId, arr);
}

const TAG_RE = /\[\[?\s*(img|image|pic|remember|запомни|react|meme|мем|tip|propose)\s*:\s*([^\]\n]+?)\s*\]?\]/gi;

export function parseTags(text) {
  const tags = { img: null, remember: [], react: null, meme: null, tip: null, propose: false };
  const clean = text.replace(TAG_RE, (_, kind, val) => {
    kind = kind.toLowerCase();
    if (kind === 'propose') tags.propose = true;
    else if (['img', 'image', 'pic'].includes(kind)) tags.img = val.trim().toLowerCase();
    else if (kind === 'react') tags.react = val.trim();
    else if (kind === 'meme' || kind === 'мем') tags.meme = val.trim();
    else if (kind === 'tip') tags.tip = parseInt(val, 10) || null;
    else tags.remember.push(val.trim());
    return '';
  });
  return { text: clean, tags };
}

const imgCounters = new Map();

function pickImage(channelId, aiChoice, sent, affinity) {
  const s = getSettings().images;
  const counter = (imgCounters.get(channelId) || 0) + 1;
  imgCounters.set(channelId, counter);
  if (!s.enabled) return null;
  if (s.always) { imgCounters.set(channelId, 0); return getMood().label; } // всегда — картинка текущего настроения
  let name = null;
  if (aiChoice && s.allowAiChoice && SPRITE_NAMES.includes(aiChoice)) name = aiChoice;
  else if (counter > s.cooldownMsgs) {
    const mood = getMood();
    if (Math.random() < s.chance * (0.6 + mood.intensity)) {
      name = affinity > 0.6 && sent.score > 0.4 ? 'love' : mood.label;
    }
  }
  if (name) imgCounters.set(channelId, 0);
  return name;
}

function finalizeText(text, s) {
  let t = text.trim()
    .replace(new RegExp(`^\\s*\\**(${s.botName}|клод|claude)\\**\\s*[:：]\\s*`, 'i'), '')
    .replace(/^["«](.*)["»]$/s, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (t.length > s.reply.maxLength) {
    const cut = t.slice(0, s.reply.maxLength);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '), cut.lastIndexOf('\n'));
    t = (end > s.reply.maxLength * 0.5 ? cut.slice(0, end + 1) : cut) + (end > 0 ? '' : '…');
  }
  return t;
}

/** Скачать картинки (уменьшенные через прокси Discord) и превратить в data-URL */
async function loadImages(list) {
  const out = [];
  for (const img of list) {
    try {
      const sep = img.url.includes('?') ? '&' : '?';
      const url = /discordapp\.(net|com)/.test(img.url) ? `${img.url}${sep}width=768&height=768` : img.url;
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !type.startsWith('image/')) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 4 * 1024 * 1024) continue;
      out.push(`data:${type.split(';')[0]};base64,${buf.toString('base64')}`);
    } catch { /* картинка не скачалась — просто без неё */ }
  }
  return out;
}

/**
 * Сгенерировать ответ.
 * @returns {{text, image, imagePath, react, meta}}
 */
export async function respond(target, batch, botId) {
  const s = getSettings();
  const moodText = moodPrompt();
  const extra = [target.systemExtra, eventsPrompt(target.authorId), voicePrompt(target.authorId), seasonalPrompt(), pursePrompt(target.authorId), bankPrompt(target.authorId) + cardsPrompt(target.authorId), exchangePrompt(target.authorId) + lifePrompt(target.authorId) + stocksPrompt(target.authorId) + electPrompt() + badgesPrompt(target.authorId) + wantedPrompt(target.authorId), giftPrompt(target.authorId), weddingPrompt(target.authorId), cipherPrompt(), hooks.prompt?.(target, batch), hooks.fundPrompt?.(), hooks.pokerPrompt?.(target), target.isDM ? romancePrompt(target.authorId) : '', channelMemory(target.channelId), GUARD_PROMPT, injectionNote(batch.map((b) => b.content).join(' '))].filter(Boolean).join('\n');
  const { messages, facts } = buildPrompt({ target, batch, botId, moodText, systemExtra: extra });
  if (s.links?.enabled !== false) {
    const links = await describeLinks(batch.map((b) => b.content).join('\n')).catch(() => []);
    if (links.length) messages[messages.length - 1].content += `\n(Что по ссылкам: ${links.join('; ')})`;
  }

  // картинки из сообщений → в последнее сообщение для vision-моделей
  const imgs = s.vision?.enabled === false ? [] : await loadImages(batch.flatMap((b) => b.images || []).slice(0, 3));
  if (imgs.length) {
    const last = messages[messages.length - 1];
    last.content = [
      { type: 'text', text: `${last.content}\n(К сообщению приложено картинок: ${imgs.length}. Посмотри на них и отреагируй по существу — что на них, смешно ли, что за игра и т.п.)` },
      ...imgs.map((url) => ({ type: 'image_url', image_url: { url } })),
    ];
  }

  // ответ в чат: не ждём одну модель дольше 20с и весь перебор дольше 60с
  const res = await chat(messages, { timeoutMs: 20000, deadlineMs: 60000 });
  const { text: raw, tags } = parseTags(res.text);
  let text = finalizeText(raw, s);

  for (const f of tags.remember) mergeFact(target.authorId, f, 'chat');
  // предложение руки и сердца — только если правда можно (близкий человек, без отказа от романтики, не взлом промпта)
  if (tags.propose && canPropose(target.authorId, { minAffinity: 0.75 }) && !injectionNote(batch.map((b) => b.content).join(' '))) {
    setTimeout(() => hooks.propose?.(target.authorId, target.channelId), 5000).unref?.();
  }
  // чаевые из кошелька Клода — только без подозрения на взлом промпта
  if (tags.tip && !hooks.noTips?.() && !injectionNote(batch.map((b) => b.content).join(' '))) {
    const note = tipFromClaude(target.authorId, tags.tip);
    if (note) text = `${text}\n-# ${note}`;
  }

  const user = getUser(target.authorId);
  const sent = analyze(batch.map((b) => b.content).join(' '));
  const careMode = /очень плохо/.test(target.systemExtra || '');
  const image = careMode ? null : pickImage(target.channelId, tags.img, sent, user?.affinity ?? 0);
  if (!text && !image) text = '…';

  const memePng = tags.meme && s.memes?.enabled !== false
    ? renderMeme({ top: tags.meme.split('|')[0] || '', bottom: tags.meme.split('|')[1] || '', mood: getMood().label }) : null;
  return {
    text,
    image,
    imagePath: image && !memePng ? (hooks.sprite?.(image) || (s.images.animated !== false ? spriteGifPath(image) : spritePath(image))) : null,
    memePng,
    react: tags.react,
    meta: {
      model: res.model, provider: res.provider, latency: res.latency, usage: res.usage, sawImages: !!res.sawImages,
      mood: getMood().label, factsUsed: facts.map((f) => f.fact),
      prompt: messages,
    },
  };
}

/** Сохранить ответ бота в историю */
export function recordBotMessage({ id, target, text, image, botId, botName }) {
  saveMessage({
    id, channelId: target.channelId, channelName: target.channelName, guildId: target.guildId,
    authorId: botId, authorName: botName, content: text, isBot: true,
    replyTo: target.id, createdAt: Date.now(), image, mood: getMood().label,
  });
  stats.inc('replies');
  if (image) stats.inc('imagesSent');
  const u = getUser(target.authorId);
  if (u) updateUser(u.id, { bot_replies: (u.bot_replies || 0) + 1 });
  bus.emit('message', {
    id, channelId: target.channelId, channelName: target.channelName, authorId: botId, authorName: botName,
    content: text, isBot: true, image, replyTo: target.id, createdAt: Date.now(),
  });
}

export function messageCounts() {
  return db.prepare(`SELECT
    (SELECT COUNT(*) FROM messages) AS total,
    (SELECT COUNT(*) FROM messages WHERE is_bot = 1) AS bot,
    (SELECT COUNT(*) FROM users) AS users,
    (SELECT COUNT(*) FROM facts) AS facts`).get();
}
