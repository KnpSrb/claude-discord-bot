/**
 * 🤫 Часовой — 10 важных тихих функций:
 *  1. Анти-флуд и анти-рейд: поток сообщений, повторы, массовые упоминания → предупреждение, пауза, сигнал владельцу.
 *  2. Детектор скам-ссылок («бесплатный нитро», поддельные Discord/Steam) → ⚠️ в чат и владельцу.
 *  3. Забота: если человек пишет, что ему очень плохо, — Клод отвечает бережно и тихо пишет в личку, куда можно обратиться.
 *  4. Утренний отчёт владельцу в личку: что было вчера, ИИ, ошибки, новички.
 *  5. Новички: на первое сообщение нового человека Клод тепло здоровается и рассказывает, что умеет.
 *  6. Память разговора канала: Клод ведёт сжатое резюме «о чём говорили» и помнит дольше окна контекста.
 *  7. Защита экономики: монеты не фармятся повторами/односложным флудом, лимит переводов, подозрительное — владельцу.
 *  8. /dnd — «не беспокоить»: Клод не пишет тебе первым и не делает про тебя авто-цитаты.
 *  9. Проверка сайта: если туннель тихо умер — перезапуск.
 * 10. Копия базы вне компьютера: раз в неделю свежая резервная копия уходит владельцу в личку.
 */
import fs from 'node:fs';
import path from 'node:path';
import { SlashCommandBuilder, MessageFlags, AttachmentBuilder } from 'discord.js';
import { db, getUser, kv } from './db.js';
import { getSettings } from './settings.js';
import { chat } from './ai.js';
import { local, localDayStart } from './time.js';
import { usageToday } from './ai.js';
import { listBackups, backupDir, runBackup } from './backup.js';
import { notifyAdmin } from './guardian.js';
import { restartTunnel } from './tunnel.js';
import { info, warn, bus } from './logger.js';

const cfg = () => ({ flood: true, scam: true, care: true, newcomers: true, channelMemory: true, adminReport: true, offsiteBackup: true, ...(getSettings().sentinel || {}) });
let bot = null;
export function attachSentinel(api) { bot = api; }

/* =================== 1. Анти-флуд =================== */
const recent = new Map(); // userId -> [{ts, text}]
const muted = new Map();  // userId -> until
const flooders = [];
function flood(data) {
  if (!cfg().flood) return null;
  const now = data.createdAt || Date.now();
  if ((muted.get(data.authorId) || 0) > now) return { block: true };
  const arr = (recent.get(data.authorId) || []).filter((m) => now - m.ts < 60e3);
  arr.push({ ts: now, text: (data.content || '').trim().toLowerCase() });
  recent.set(data.authorId, arr);
  const burst = arr.filter((m) => now - m.ts < 10e3).length;
  const repeats = arr.filter((m) => m.text && m.text === arr.at(-1).text).length;
  const mentions = (data.mentions || []).length;
  if (burst >= 8 || repeats >= 4 || mentions >= 6) {
    muted.set(data.authorId, now + 2 * 60e3);
    flooders.push(now);
    while (flooders.length && now - flooders[0] > 60e3) flooders.shift();
    if (flooders.length >= 3) notifyAdmin('raid', `🚨 Похоже на рейд/массовый флуд: ${flooders.length} человек флудят одновременно в #${data.channelName}.`, 30);
    info(`🧯 Флуд от ${data.authorName}: ${burst} сообщ. за 10 с, повторов ${repeats}, упоминаний ${mentions}`);
    return { block: true, warn: mentions >= 6 ? `🧯 ${data.authorName}, не надо массово всех тегать.` : `🧯 ${data.authorName}, притормози — флуд. Я пару минут тебя не слышу 🙉` };
  }
  return null;
}

/* =================== 2. Скам-ссылки =================== */
const SCAM_RE = /(free\s*nitro|бесплатн\S*\s*нитро|nitro\s*(for\s*)?free|discord-?nitro\.|dlscord|disc0rd|discorcl|d1scord|discordgift(?!\.com)|discord-gift|discord\.gifts?(?!\/)|gift-?discord|steamcommunlty|steamcommmunity|stearncommunity|steam-?community\.(?!com)|steamcomunity|csgo-?skins?\.(?!com)|airdrop.*(claim|забер)|забери\s*(скин|нитро)|раздач\S*\s*скин)/i;
function scam(data) {
  if (!cfg().scam) return null;
  const t = String(data.content || '');
  if (!/https?:\/\/|www\.|\.(gift|ru|com|xyz|io)\b/i.test(t) || !SCAM_RE.test(t)) return null;
  notifyAdmin(`scam:${data.authorId}`, `⚠️ Подозрительная ссылка от **${data.authorName}** в #${data.channelName}:\n\`${t.slice(0, 200)}\`\nЕсли аккаунт взломан — удали сообщение и предупреди человека.`, 30);
  info(`⚠️ Скам-ссылка от ${data.authorName}`);
  return { scam: true, warn: '⚠️ **Осторожно:** похоже на мошенническую ссылку (фейковый Discord/Steam/«бесплатный нитро»). Не переходите и ничего не вводите! Если это не ты отправил(а) — смени пароль и включи 2FA.' };
}

/* =================== 3. Забота =================== */
const CARE_RE = /(хочу умереть|не хочу жить|не хочется жить|покончить с собой|покончу с собой|убить себя|убью себя|суицид|самоубийств|вскрыться|вскроюсь|режу себя|резать себя|селфхарм|self.?harm|kill myself|want to die|жить незачем|никому не нужен и|лучше бы меня не было)/i;
const CARE_PROMPT = '\nВАЖНО: человек, похоже, пишет, что ему очень плохо (возможно, мысли о том, чтобы навредить себе). Ответь бережно и тепло, БЕЗ шуток, подколов и картинок: покажи, что ты рядом и тебе не всё равно, спроси, что случилось, мягко предложи поговорить с близким взрослым/другом. Не читай нотаций и не ставь диагнозов.';
function care(data) {
  if (!cfg().care || !CARE_RE.test(String(data.content || ''))) return null;
  info(`💙 ${data.authorName} написал(а) что-то тревожное — Клод ответит бережно`);
  if (bot && Date.now() - (kv.get(`care:${data.authorId}`) || 0) > 24 * 3.6e6) {
    kv.set(`care:${data.authorId}`, Date.now());
    bot.dm(data.authorId, { content: `💙 Привет. Я увидел твоё сообщение и просто хочу сказать: ты важен(на), и ты не один(одна).\nЕсли сейчас тяжело — пожалуйста, поговори с кем-то, кому доверяешь, или позвони на **Детский телефон доверия: 8-800-2000-122** — это бесплатно, анонимно и круглосуточно (для взрослых тоже помогут). Если есть опасность прямо сейчас — **112**.\nЯ тоже здесь, можешь написать мне сюда 🧡` }).catch(() => {});
  }
  return { care: true, systemExtra: CARE_PROMPT };
}

/* =================== 5. Новички =================== */
function newcomer(data) {
  if (!cfg().newcomers || data.isDM) return null;
  const u = getUser(data.authorId);
  if (!u || u.msg_count !== 1 || kv.get(`greeted:${data.authorId}`)) return null;
  kv.set(`greeted:${data.authorId}`, Date.now());
  info(`👋 Новичок: ${data.authorName}`);
  return { newcomer: true, systemExtra: '\nЭто ПЕРВОЕ сообщение нового человека на сервере. Тепло и коротко поприветствуй его, ответь на сообщение и в одном предложении скажи, что умеешь (болтать, /wordle, /guess, /shop, /draw, /horoscope). Без длинных списков.' };
}

/* =================== 7. Экономика =================== */
const lastText = new Map();
/** true — монеты за это сообщение начислять можно */
export function fairEarning(data) {
  const t = String(data.content || '').trim().toLowerCase();
  const prev = lastText.get(data.authorId);
  lastText.set(data.authorId, t);
  if (t.replace(/[^\p{L}\p{N}]/gu, '').length < 4) return false;
  if (prev && prev === t) return false;
  return true;
}
/** Перевод не состоялся — вернуть сумму в дневной лимит */
export function giveRefund(fromId, amount) {
  const k = `gave:${fromId}:${local().key}`;
  kv.set(k, Math.max(0, (kv.get(k) || 0) - amount));
}
/** Лимит переводов: не больше 2000 монет в сутки от одного человека */
export function giveAllowed(fromId, amount) {
  const day = local().key;
  const k = `gave:${fromId}:${day}`;
  const sent = kv.get(k) || 0;
  if (sent + amount > 2000) return { ok: false, left: Math.max(0, 2000 - sent) };
  kv.set(k, sent + amount);
  if (amount >= 1000) notifyAdmin(`give:${fromId}`, `💸 Крупный перевод: ${getUser(fromId)?.display_name || fromId} отдал ${amount} монет. Если это странно — проверь в панели.`, 60);
  return { ok: true };
}

/* =================== 6. Память разговора канала =================== */
const sinceSummary = new Map();
const summarizing = new Set();
export function channelMemory(channelId) {
  if (!cfg().channelMemory) return '';
  const m = kv.get(`chanMem:${channelId}`);
  return m?.text && Date.now() - m.ts < 3 * 864e5 ? `\nО чём в этом канале говорили раньше (твоя краткая память): ${m.text}` : '';
}
async function updateChannelMemory(channelId) {
  if (summarizing.has(channelId)) return;
  summarizing.add(channelId);
  try {
    const prev = kv.get(`chanMem:${channelId}`)?.text || '';
    const rows = db.prepare('SELECT author_name, content, is_bot FROM messages WHERE channel_id = ? ORDER BY created_at DESC LIMIT 70').all(channelId).reverse();
    const res = await chat([
      { role: 'system', content: 'Ты ведёшь краткую память о разговоре в канале чата. Обнови резюме: темы, договорённости, шутки, кто что рассказывал, открытые вопросы. Старое неважное выкидывай. Максимум 600 символов, сплошным текстом, по-русски, без вступлений.' },
      { role: 'user', content: `Прошлое резюме: ${prev || '—'}\n\nНовые сообщения:\n${rows.map((r) => `${r.is_bot ? 'Клод' : r.author_name}: ${(r.content || '').slice(0, 160)}`).join('\n')}` },
    ], { maxTokens: 400, temperature: 0.3, timeoutMs: 25000, deadlineMs: 40000 });
    const text = res.text.replace(/\[\[[^\]]*\]\]/g, '').trim().slice(0, 700);
    if (text) kv.set(`chanMem:${channelId}`, { text, ts: Date.now() });
  } catch (e) { warn(`Память канала: ${e.message}`); } finally { summarizing.delete(channelId); }
}

/* =================== 8. /dnd =================== */
export const dndOn = (userId) => !!kv.get(`dnd:${userId}`);
export const sentinelCommands = [
  new SlashCommandBuilder().setName('dnd').setDescription('Не беспокоить: Клод не пишет тебе первым и не цитирует тебя сам')
    .addBooleanOption((o) => o.setName('включить').setDescription('Вкл/выкл (по умолчанию — переключить)').setRequired(false)),
].map((c) => c.toJSON());
export async function onSentinelCommand(it) {
  if (it.commandName !== 'dnd') return false;
  const v = it.options.getBoolean('включить') ?? !dndOn(it.user.id);
  kv.set(`dnd:${it.user.id}`, v || null);
  await it.reply({ content: v ? '🌙 «Не беспокоить» включено: я не буду писать тебе первым и не стану сам делать цитаты твоих сообщений. В чате отвечаю как обычно.' : '☀️ «Не беспокоить» выключено — я снова могу иногда написать тебе первым.', flags: MessageFlags.Ephemeral });
  return true;
}

/* =================== хук на сообщение =================== */
/** Возвращает { block, warn, systemExtra, forceReply } */
export function sentinelOnMessage(data) {
  if (data.isBot) return null;
  const f = flood(data);
  if (f) return f;
  const s = scam(data);
  const c = care(data);
  const n = c ? null : newcomer(data);
  if (cfg().channelMemory && !data.isDM) {
    const k = (sinceSummary.get(data.channelId) || 0) + 1;
    sinceSummary.set(data.channelId, k);
    if (k >= 40) { sinceSummary.set(data.channelId, 0); updateChannelMemory(data.channelId); }
  }
  if (!s && !c && !n) return null;
  return { warn: s?.warn, systemExtra: c?.systemExtra || n?.systemExtra, forceReply: !!(c || n), reason: c ? 'Забота: человеку, похоже, очень плохо' : n ? 'Новичок: первое сообщение на сервере' : null };
}

/* =================== 4. Утренний отчёт =================== */
const errorsToday = { day: '', n: 0 };
bus.on('log', (e) => { if (e.level === 'error') { const d = local().key; if (errorsToday.day !== d) { errorsToday.day = d; errorsToday.n = 0; } errorsToday.n++; } });

async function adminReport() {
  const now = local();
  if (now.h < 9 || kv.get('adminReportDay') === now.key) return;
  kv.set('adminReportDay', now.key);
  const y = local(Date.now() - 864e5);
  const from = localDayStart(y.y, y.m, y.d), to = from + 864e5;
  const msgs = db.prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT author_id) AS p FROM messages WHERE is_bot = 0 AND created_at >= ? AND created_at < ?').get(from, to);
  const bot1 = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE is_bot = 1 AND created_at >= ? AND created_at < ?').get(from, to).n;
  const newbies = db.prepare("SELECT display_name FROM users WHERE first_seen >= ? AND first_seen < ? AND id NOT LIKE 'panel-%'").all(from, to).map((u) => u.display_name);
  const top = db.prepare('SELECT author_name, COUNT(*) AS n FROM messages WHERE is_bot = 0 AND created_at >= ? AND created_at < ? GROUP BY author_id ORDER BY n DESC LIMIT 3').all(from, to);
  const coins = db.prepare("SELECT COALESCE(SUM(delta),0) AS s FROM coin_log WHERE delta > 0 AND ts >= ? AND ts < ?").get(from, to).s;
  const u = usageToday();
  const b = listBackups()[0];
  await notifyAdmin(`report:${now.key}`, [
    `☀️ **Утренний отчёт за ${y.d}.${String(y.m).padStart(2, '0')}**`,
    `💬 Сообщений: **${msgs.n}** от **${msgs.p}** человек · Клод ответил **${bot1}** раз`,
    top.length ? `🏆 Активнее всех: ${top.map((t) => `${t.author_name} (${t.n})`).join(', ')}` : '',
    newbies.length ? `👋 Новенькие: ${newbies.join(', ')}` : '',
    `🪙 Выдано монет (без учёта сообщений): ${coins}`,
    `🧠 ИИ сейчас: ${u.map((p) => `${p.name} ${p.ok}/${p.requests}${p.downForMin ? ' ⛔' : ''}`).join(' · ') || '—'}`,
    `❌ Ошибок с полуночи: ${errorsToday.day === now.key ? errorsToday.n : 0} · 💾 копия: ${b ? `${Math.round((Date.now() - b.time) / 3.6e6)} ч назад` : 'нет!'}`,
  ].filter(Boolean).join('\n'), 0);
}

/* =================== 9. Проверка сайта =================== */
let siteFails = 0;
async function siteCheck() {
  const p = getSettings().panel;
  if (!p?.tunnel || !p.publicUrl) return;
  try {
    const ctrl = AbortSignal.timeout(15000);
    const r = await fetch(`${p.publicUrl}/api/me`, { signal: ctrl });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    siteFails = 0;
  } catch (e) {
    siteFails++;
    warn(`Сайт не открывается снаружи (${siteFails}): ${e.message}`);
    if (siteFails >= 2) { siteFails = 0; info('🌐 Перезапускаю туннель'); restartTunnel(); }
  }
}

/* =================== 10. Копия вне компьютера =================== */
async function offsiteBackup() {
  const now = local();
  if (now.wd !== 0 || now.h < 6 || kv.get('offsiteDay') === now.key || !bot?.isReady()) return;
  kv.set('offsiteDay', now.key);
  let b = listBackups()[0];
  if (!b || Date.now() - b.time > 12 * 3.6e6) { try { runBackup('для отправки владельцу'); b = listBackups()[0]; } catch { return; } }
  if (!b || b.size > 9.5 * 1024 * 1024) return notifyAdmin('offsite-big', '💾 Резервная копия больше 10 МБ — в личку не влезает, храню только на компьютере.', 7 * 24 * 60);
  const ids = (getSettings().panel?.adminIds || []).filter(Boolean);
  const owner = ids.length ? ids : [await bot.ownerId?.().catch(() => null)].filter(Boolean);
  for (const id of owner) {
    await bot.dm(id, { content: `💾 Еженедельная копия базы Клода (на случай, если с компьютером что-то случится). Храни её у себя и **никому не пересылай** — там вся переписка и память.\nВосстановить: положить файл в \`data/claude.db\` при выключенном боте.`, files: [new AttachmentBuilder(path.join(backupDir(), b.name))] }).catch((e) => warn(`Копия в личку: ${e.message}`));
  }
  info(`💾 Копия базы отправлена владельцу (${(b.size / 1048576).toFixed(1)} МБ)`);
}

/* =================== планировщик =================== */
export async function sentinelTick() {
  if (cfg().adminReport) await adminReport().catch((e) => warn(`Отчёт: ${e.message}`));
  if (cfg().offsiteBackup) await offsiteBackup().catch((e) => warn(`Копия: ${e.message}`));
}
export async function sentinelSlowTick() {
  await siteCheck();
}
