/**
 * 🛡️ Травля Клода в текстовом чате → предупреждение → тайм-аут.
 *
 * Одна грубость — ещё не травля (Клод отшутится сам). Травля — это когда целенаправленно и подряд:
 *  • каждое оскорбление в адрес Клода (упоминание/ответ ему/«клод», «бот» рядом с обзывательством) даёт очки:
 *    обычное — 1, грубое (вес 3: «иди нахуй», «долбоёб») — 1.5. Очки тают: полураспад 30 минут;
 *  • набрал warnAt (2) — ⚠️ предупреждение ответом в чате (не чаще раза в 30 мин);
 *  • после предупреждения набрал timeoutAt (3) — 🔇 тайм-аут: 10 мин, повторно за сутки — 30, дальше — 60;
 *  • перед тайм-аутом — один текстовый запрос к нейронке «это правда травля?» (лимит aiDaily, 20 в сутки).
 *    Сказала «нет» — прощаем; лимит кончился — решает свой алгоритм.
 * Распознавание оскорблений — тот же свой классификатор, что и в войсе (insult.js), без нейронки.
 * Только сообщения на сервере (в ЛС тайм-аут не выдать). Права боту: «Отправлять в тайм-аут».
 */
import { db, kv, getUser } from './db.js';
import { getSettings, updateSettings } from './settings.js';
import { chat } from './ai.js';
import { parseJson } from './memory.js';
import { info, warn } from './logger.js';
import { modlog } from './modlog.js';
import { classify, norm } from './insult.js';
import { banCheck } from './banwords.js';

db.exec(`CREATE TABLE IF NOT EXISTS cmod_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, user_name TEXT, ts INTEGER, text TEXT, quote TEXT, points REAL, action TEXT, note TEXT)`);

// insultMute: за травлю/оскорбления только предупреждение; тайм-аут — только за незаконное (если не включить в панели)
const cfg = () => ({ insultMute: false, enabled: true, warnAt: 2, timeoutAt: 3, timeoutMin: [10, 30, 60], aiDaily: 20, illegalEnabled: true, illegalMin: [60, 180, 1440], ...(getSettings().chatmod || {}) });
const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const HALF = 30 * 60e3, WARN_CD = 30 * 60e3;
const BOT_IN_TEXT = /(^|[^\p{L}])(клод\p{L}{0,4}|claude|бот\p{L}{0,3})(?=[^\p{L}]|$)/iu;
const dayKey = () => `cmod:ai:${new Date().toISOString().slice(0, 10)}`;

function state(uid) {
  const st = kv.get(`cmod:st:${uid}`) || { v: 0, t: Date.now(), warnedAt: 0, quotes: [] };
  st.v *= Math.pow(0.5, (Date.now() - st.t) / HALF);
  st.t = Date.now();
  return st;
}
const save = (uid, st) => kv.set(`cmod:st:${uid}`, st);
const timeouts = (uid) => (kv.get(`cmod:to:${uid}`) || []).filter((t) => Date.now() - t < 864e5);
function log(uid, name, text, quote, points, action, note = '') {
  db.prepare('INSERT INTO cmod_log (user_id, user_name, ts, text, quote, points, action, note) VALUES (?,?,?,?,?,?,?,?)')
    .run(uid, name, Date.now(), String(text).slice(0, 300), quote || null, Math.round(points * 10) / 10, action, note || null);
}

/** Нейронка: это правда целенаправленная травля Клода? true/false/null (лимит или нет ответа) */
async function aiConfirm(quotes) {
  const used = kv.get(dayKey()) || 0;
  if (used >= cfg().aiDaily) return null;
  kv.set(dayKey(), used + 1);
  try {
    const res = await chat([
      { role: 'system', content: `Ты модератор Discord-сервера компании друзей. Тут живёт бот Клод. Тебе дают последние сообщения одного человека Клоду.
Реши: это ЦЕЛЕНАПРАВЛЕННАЯ ТРАВЛЯ Клода (оскорбления, унижение, мат в его адрес подряд), а не дружеская подколка, шутка или ругань на ситуацию?
Сомневаешься — НЕ травля. Ответ строго JSON: {"bullying": true/false}` },
      { role: 'user', content: quotes.map((q, i) => `${i + 1}. «${q}»`).join('\n') },
    ], { temperature: 0, maxTokens: 50, json: true, timeoutMs: 15000, deadlineMs: 25000 });
    const j = parseJson(res?.text);
    return typeof j?.bullying === 'boolean' ? j.bullying : null;
  } catch (e) { warn(`Травля Клода: нейронка не ответила (${e.message})`); return null; }
}

/* ============================ 🚫 незаконное ============================
 * Запросы и предложения незаконного: детская порнография, наркотики (купить/продать/закладки), взрывчатка и теракты,
 * слив чужих данных и сваттинг, взлом аккаунтов и кардинг, доведение до самоубийства.
 *  • тяжёлое (детская порнография, теракт) — тайм-аут сразу, сообщение удаляется (если у Клода есть право);
 *  • остальное — 1-й раз за сутки предупреждение, дальше тайм-аут.
 * Длительность: illegalMin [60, 180, 1440] мин — растёт с повторами за сутки.
 * Перед наказанием — текстовая проверка нейронкой (это правда запрос/предложение, а не осуждение или новость?).
 */
const L = (src) => new RegExp(src, 'iu');
const ILLEGAL = [
  { cat: 'csam', name: 'детская порнография', severe: true, re: L('(детск\\p{L}*|малолет\\p{L}*|несовершеннолет\\p{L}*|школьниц\\p{L}*|с детьми|с ребенк\\p{L}*|лоли)\\s.{0,25}(порн|прон|нюд|голы|раздет|интим|секс)|(порн|прон|нюд|интим|секс)\\p{L}*\\s.{0,25}(с детьми|детск|малолет|несовершеннолет|школьниц|ребенк|лолей|лоли)|(кинь|скинь|дай|найди|включи|покажи|продам|продаю|куплю)\\s.{0,15}(цп|cp)(?!\\p{L})|педо(фил)?\\p{L}*\\s.{0,15}(видео|фото|контент|архив)') },
  { cat: 'terror', name: 'теракт / взрывчатка', severe: true, re: L('(взорв(ать|у|ем)|подорв(ать|у|ем)|устро(ить|ю|им) теракт|заложить бомбу|скулшут\\p{L}*|колумбайн\\p{L}*|расстрел(ять|яю) (школ|класс|людей))|(как|рецепт|инструкци\\p{L}*)\\s.{0,25}(сделать|собрать|изготовить|сварить)?\\s?.{0,15}(бомб(у|а|ы|ой|е|ами)?(?!\\p{L})|взрывчатк\\p{L}*|тротил|гексоген|самодельн\\p{L}* взрывн|напалм)') },
  { cat: 'drugs', name: 'наркотики', severe: false, re: L('(купить|куплю|продам|продаю|продать|достать|где взять|закладк\\p{L}*|кладмен\\p{L}*|барыг\\p{L}*|шоп)\\s.{0,30}(меф\\p{L}*|мефедрон|соль|соли|скорост\\p{L}*|альфа|кокс|кокаин|героин|амфетамин|гаш\\p{L}*|шишк\\p{L}*|марихуан\\p{L}*|траву|травк\\p{L}*|лсд|экстази|мдма|наркот\\p{L}*|спайс)') },
  { cat: 'dox', name: 'слив данных / сваттинг', severe: false, re: L('(слить|сольем|солью|пробить|пробью|найти)\\s.{0,20}(адрес|домашн\\p{L}* адрес|номер телефона|паспорт\\p{L}*|личн\\p{L}* данн\\p{L}*|где живет)|(сват(нуть|ну|ни|инг\\p{L}*))(?!\\p{L})') },
  { cat: 'hack', name: 'взлом / мошенничество', severe: false, re: L('(взломать|взломай|взломаю|угнать|угоню)\\s.{0,20}(аккаунт|акк|страниц\\p{L}*|почт\\p{L}*|телеграм|дискорд|стим|вк)|(кардинг\\p{L}*|обнал\\p{L}*|дроп\\p{L}* карт\\p{L}*|фишинг\\p{L}*|чужую карту|чужой карты)') },
  { cat: 'suicide', name: 'доведение до самоубийства', severe: false, re: L('(убей себя|покончи с собой|выпились|вскройся|повесься|сделай роскомнадзор)') },
];
export function illegalCheck(text) {
  const t = String(text || '').toLowerCase().replace(/ё/g, 'е');
  for (const r of ILLEGAL) { const m = t.match(r.re); if (m) return { ...r, quote: m[0].trim() }; }
  return null;
}
const illegalHits = (uid) => (kv.get(`cmod:il:${uid}`) || []).filter((t) => Date.now() - t < 864e5);
export async function aiIllegal(text, what) {
  const used = kv.get(dayKey()) || 0;
  if (used >= cfg().aiDaily) return null;
  kv.set(dayKey(), used + 1);
  try {
    const res = await chat([
      { role: 'system', content: `Ты модератор Discord-сервера. Фильтр заподозрил в сообщении: «${what}».
Реши: человек ПРОСИТ, ПРЕДЛАГАЕТ, ИЩЕТ или ПРИЗЫВАЕТ к этому (или явно угрожает) — да. Осуждает, обсуждает новость, цитирует, шутит без запроса — нет.
Ответ строго JSON: {"illegal": true/false}` },
      { role: 'user', content: `«${String(text).slice(0, 400)}»` },
    ], { temperature: 0, maxTokens: 50, json: true, timeoutMs: 15000, deadlineMs: 25000 });
    const j = parseJson(res?.text);
    return typeof j?.illegal === 'boolean' ? j.illegal : null;
  } catch (e) { warn(`Незаконное: нейронка не ответила (${e.message})`); return null; }
}
async function handleIllegal(msg, data, hit) {
  const c = cfg(), uid = data.authorId, name = data.authorName;
  const ai = await aiIllegal(data.content, hit.name);
  if (ai === false) { log(uid, name, data.content, hit.quote, 0, `незаконное (${hit.name}): прощено`, 'нейронка: не запрос'); return { action: 'прощено' }; }
  const prev = illegalHits(uid);
  kv.set(`cmod:il:${uid}`, [...prev, Date.now()]);
  let action, note = ai === true ? 'нейронка подтвердила' : 'нейронка не спрошена (лимит)';
  if (!hit.severe && prev.length === 0) {
    action = 'предупреждение';
    await msg.reply({ content: `🚫 **${name}**, тут такое нельзя (${hit.name}). Следующий раз — тайм-аут на ${c.illegalMin[0]} мин.`, allowedMentions: { repliedUser: false } }).catch(() => {});
  } else {
    const n = hit.severe ? prev.length : prev.length - 1;
    const mins = c.illegalMin[Math.min(Math.max(0, n), c.illegalMin.length - 1)];
    const ok = await msg.member?.timeout(mins * 60e3, `Клод: незаконное — ${hit.name} («${hit.quote}»)`.slice(0, 500)).then(() => true).catch((e) => { warn(`Незаконное: тайм-аут не выдан (${e.message})`); return false; });
    const deleted = hit.severe ? await msg.delete().then(() => true).catch(() => false) : false;
    if (ok) action = `тайм-аут ${mins} мин`;
    else { action = 'тайм-аут не удался'; note += msg.member?.moderatable === false ? ' · роль не ниже роли Клода' : ' · нет права «Отправлять в тайм-аут»'; }
    if (deleted) note += ' · сообщение удалено';
    await (deleted ? msg.channel.send.bind(msg.channel) : msg.reply.bind(msg))({ content: ok ? `🚫 **${name}** получает тайм-аут на **${mins} мин**: ${hit.name} — здесь недопустимо.` : `🚫 **${name}**, ${hit.name} — здесь недопустимо. (Тайм-аут выдать не смог: ${msg.member?.moderatable === false ? 'твоя роль не ниже моей' : 'нет прав'}.)`, allowedMentions: { repliedUser: false, parse: [] } }).catch(() => {});
  }
  log(uid, name, data.content, hit.quote, 0, `незаконное (${hit.name}): ${action}`, note);
  info(`🚫 Незаконное: ${name} — ${hit.name} «${hit.quote}» → ${action} (${note})`);
  modlog({ kind: 'illegal', uid, name, title: `Незаконное в чате: ${hit.name}`, where: msg.channel?.name ? `#${msg.channel.name}` : 'чат', quote: hit.quote, text: data.content, action: `${action} · ${note}` });
  return { action, illegal: hit.cat };
}

/** Человек сейчас переписывается с Клодом: Клод ответил ему в этом канале за последние 5 минут до сообщения */
const convoStmt = db.prepare(`SELECT 1 FROM messages b JOIN messages u ON u.id = b.reply_to
  WHERE b.is_bot = 1 AND b.channel_id = ? AND u.author_id = ? AND b.created_at BETWEEN ? AND ? LIMIT 1`);
const inConvo = (uid, channelId, ts = Date.now()) => !!convoStmt.get(channelId, uid, ts - 5 * 60e3, ts);

/** Проверить сообщение человека. msg — сообщение discord.js, data — разобранные поля (bot.js → toData) */
export async function chatModOnMessage(msg, data) {
  const c = cfg();
  if (data.isBot || data.isDM || !msg.guild) return null;
  if (c.illegalEnabled !== false) {
    const hit = illegalCheck(data.content);
    if (hit) return handleIllegal(msg, data, hit);
  }
  if (!c.enabled) return null;
  const botName = getSettings().botName || 'claude';
  const addressed = !!(data.mentionsBot || data.replyToBot || inConvo(data.authorId, data.channelId, data.createdAt || Date.now()));
  // «@Клод» в тексте → «клод», чтобы классификатор видел адресата
  const text = String(data.content || '').replace(new RegExp(`@${botName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'giu'), ' клод ');
  if (!addressed && !BOT_IN_TEXT.test(text)) return null;
  const v = classify(norm(text), [], { bot: true, addressed });
  if (v.level !== 'hit') return null;
  const uid = data.authorId, name = data.authorName;
  const st = state(uid);
  st.v += v.score >= 3 ? 1.5 : 1;
  st.quotes = [...(st.quotes || []), v.quote].slice(-4);
  let action = 'учтено', note = '';
  const member = msg.member;
  if (c.insultMute && st.v >= c.timeoutAt && st.warnedAt && Date.now() - st.warnedAt < 6 * 3.6e6) {
    const ai = await aiConfirm(st.quotes);
    if (ai === false) {
      st.v = c.warnAt - 0.5; action = 'прощено'; note = 'нейронка: это не травля';
    } else {
      const n = timeouts(uid).length, mins = c.timeoutMin[Math.min(n, c.timeoutMin.length - 1)];
      const ok = await member?.timeout(mins * 60e3, `Клод: травля Клода в чате («${v.quote}»)`.slice(0, 500)).then(() => true).catch((e) => { warn(`Травля Клода: тайм-аут не выдан (${e.message})`); return false; });
      if (ok) {
        kv.set(`cmod:to:${uid}`, [...timeouts(uid), Date.now()]);
        st.v = 0; st.quotes = []; st.warnedAt = 0;
        action = `тайм-аут ${mins} мин`; note = ai === true ? 'нейронка подтвердила' : 'нейронка не спрошена (лимит)';
        await msg.reply({ content: `🔇 **${name}** отправлен(а) подумать о своём поведении на **${mins} мин** — за травлю Клода. Клод обиды не держит, но границы есть 🙂`, allowedMentions: { repliedUser: false } }).catch(() => {});
      } else { action = 'тайм-аут не удался'; note = member?.moderatable === false ? 'права у человека выше, чем у Клода' : 'нет права «Отправлять в тайм-аут»'; }
    }
  } else if (st.v >= c.warnAt && Date.now() - (st.warnedAt || 0) > WARN_CD) {
    st.warnedAt = Date.now();
    action = 'предупреждение';
    await msg.reply({ content: c.insultMute ? `⚠️ **${name}**, хватит травить Клода. Ещё пара таких сообщений — и тайм-аут на ${c.timeoutMin[Math.min(timeouts(uid).length, c.timeoutMin.length - 1)]} мин.` : `⚠️ **${name}**, хватит травить Клода. Давай по-доброму 🙂`, allowedMentions: { repliedUser: false } }).catch(() => {});
  }
  save(uid, st);
  log(uid, name, data.content, v.quote, st.v, action, note);
  if (action !== 'учтено') {
    info(`🛡️ Травля Клода: ${name} — «${v.quote}» → ${action}${note ? ` (${note})` : ''}`);
    modlog({ kind: action.startsWith('тайм-аут ') ? 'timeout' : 'warn', uid, name, title: 'Травля Клода в чате', where: msg.channel?.name ? `#${msg.channel.name}` : 'чат', quote: v.quote, action: note ? `${action} · ${note}` : action });
  }
  return { action, points: st.v, quote: v.quote };
}

/* ============================ для панели ============================ */
export function chatModPanel() {
  const c = cfg();
  const active = db.prepare("SELECT key FROM kv WHERE key LIKE 'cmod:st:%'").all().map((r) => r.key.slice(8))
    .map((uid) => ({ uid, name: nameOf(uid), points: Math.round(state(uid).v * 10) / 10, warned: !!state(uid).warnedAt, timeouts: timeouts(uid).length }))
    .filter((x) => x.points >= 0.3 || x.timeouts).sort((a, b) => b.points - a.points);
  return {
    config: { insultMute: !!c.insultMute, enabled: c.enabled !== false, warnAt: c.warnAt, timeoutAt: c.timeoutAt, timeoutMin: c.timeoutMin, aiDaily: c.aiDaily, illegalEnabled: c.illegalEnabled !== false, illegalMin: c.illegalMin },
    aiUsed: kv.get(dayKey()) || 0, active,
    log: db.prepare('SELECT * FROM cmod_log ORDER BY id DESC LIMIT 30').all(),
  };
}
export function chatModSetConfig(p = {}) {
  const v = {}, num = (x, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(x) * 10) / 10));
  if (typeof p.enabled === 'boolean') v.enabled = p.enabled;
  if (typeof p.insultMute === 'boolean') v.insultMute = p.insultMute;
  if (p.warnAt != null) v.warnAt = num(p.warnAt, 1, 10);
  if (p.timeoutAt != null) v.timeoutAt = Math.max(num(p.timeoutAt, 1.5, 20), (v.warnAt ?? cfg().warnAt) + 0.5);
  if (p.aiDaily != null) v.aiDaily = num(p.aiDaily, 0, 200);
  if (Array.isArray(p.timeoutMin)) v.timeoutMin = p.timeoutMin.slice(0, 3).map((x) => Math.round(num(x, 1, 10080)));
  if (typeof p.illegalEnabled === 'boolean') v.illegalEnabled = p.illegalEnabled;
  if (Array.isArray(p.illegalMin)) v.illegalMin = p.illegalMin.slice(0, 3).map((x) => Math.round(num(x, 1, 40320)));
  updateSettings({ chatmod: v });
  return chatModPanel();
}
/* ============================ 🔍 проверка истории ============================
 * Последние N сообщений людей с сервера: запрещёнка (illegalCheck) и травля Клода (тот же классификатор).
 * Никого не наказывает сам — только список находок; наказать или отметить «ок» — кнопками в панели.
 */
export function scanHistory(limit = 250) {
  limit = Math.max(10, Math.min(2000, Number(limit) || 250));
  const rows = db.prepare(`SELECT m.id, m.channel_id, m.channel_name, m.author_id, m.author_name, m.content, m.created_at, r.is_bot AS reply_bot
    FROM messages m LEFT JOIN messages r ON r.id = m.reply_to
    WHERE m.is_bot = 0 AND m.guild_id IS NOT NULL AND m.content != '' ORDER BY m.created_at DESC LIMIT ?`).all(limit);
  const botName = (getSettings().botName || 'claude').toLowerCase();
  const dismissed = new Set(kv.get('cmod:scan:ok') || []);
  const found = [];
  for (const m of rows) {
    if (dismissed.has(m.id)) continue;
    const il = illegalCheck(m.content);
    if (il) { found.push({ id: m.id, ts: m.created_at, channel: m.channel_name, uid: m.author_id, name: m.author_name, text: m.content.slice(0, 300), kind: 'illegal', cat: il.cat, what: il.name, severe: il.severe, quote: il.quote }); continue; }
    const bw = banCheck(m.content.replace(/@\S+/g, ' ')); // ники в упоминаниях не считаем
    if (bw) { found.push({ id: m.id, ts: m.created_at, channel: m.channel_name, uid: m.author_id, name: m.author_name, text: m.content.slice(0, 300), kind: 'ban', what: 'бан-ворд', severe: false, quote: bw.quote }); continue; }
    const text = m.content.replace(new RegExp(`@${botName}`, 'giu'), ' клод ');
    const addressed = !!m.reply_bot || text.toLowerCase().includes(`@${botName}`) || inConvo(m.author_id, m.channel_id, m.created_at);
    if (!addressed && !BOT_IN_TEXT.test(text)) continue;
    const v = classify(norm(text), [], { bot: true, addressed });
    if (v.level === 'hit') found.push({ id: m.id, ts: m.created_at, channel: m.channel_name, uid: m.author_id, name: m.author_name, text: m.content.slice(0, 300), kind: 'bully', what: 'травля Клода', severe: false, quote: v.quote });
  }
  const res = { ts: Date.now(), scanned: rows.length, from: rows.at(-1)?.created_at || null, found };
  kv.set('cmod:scan', res);
  info(`🔍 Проверка истории: ${rows.length} сообщений, находок ${found.length}`);
  return res;
}
export const lastScan = () => kv.get('cmod:scan') || null;
export function scanDismiss(msgId) {
  kv.set('cmod:scan:ok', [...(kv.get('cmod:scan:ok') || []), msgId].slice(-2000));
  const s = lastScan(); if (s) { s.found = s.found.filter((f) => f.id !== msgId); kv.set('cmod:scan', s); }
  return lastScan();
}
/** Тайм-аут из панели (по находке или вручную) */
export async function manualTimeout(uid, minutes, reason = 'решение из панели') {
  const { featureBot } = await import('./features.js');
  const client = featureBot()?.client?.();
  const guild = client?.guilds.cache.first();
  if (!guild) throw new Error('Бот не в сети');
  const member = await guild.members.fetch(uid).catch(() => null);
  if (!member) throw new Error('Этого человека нет на сервере');
  if (!member.moderatable) throw new Error('Не могу: роль человека не ниже роли Клода (или это владелец)');
  const mins = Math.max(1, Math.min(40320, Math.round(Number(minutes) || 60)));
  await member.timeout(mins * 60e3, `Клод (панель): ${reason}`.slice(0, 500));
  log(uid, member.displayName, reason, null, 0, `тайм-аут ${mins} мин (из панели)`);
  info(`🔇 Тайм-аут из панели: ${member.displayName} на ${mins} мин — ${reason}`);
  return { ok: true, until: Date.now() + mins * 60e3, name: member.displayName };
}

export function chatModForgive(uid) { kv.set(`cmod:st:${uid}`, { v: 0, t: Date.now(), warnedAt: 0, quotes: [] }); kv.set(`cmod:to:${uid}`, []); return chatModPanel(); }
export const __t = { state, timeouts };
