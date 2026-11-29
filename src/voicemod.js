/**
 * 🎙️ Голосовая модерация: Клод сам заходит в войс, где сидят люди, слушает и следит за оскорблениями.
 *
 * Экономно — нейронка почти не нужна:
 *  1. Речь каждого → локальный распознаватель Vosk (офлайн, на этом ПК) → слова с уверенностью.
 *  2. Свой классификатор (insult.js): обзывательство + адресат («ты», имя, глагол 2-го лица), отмены
 *     («я дебил», «тупая игра», «ты не тупой», «в дауне»), устойчивые фразы («иди нахуй», «закрой ебало»).
 *  3. Нейронка (только текст, пара сотен токенов) — лишь для спорных случаев («этот урод…» без адресата)
 *     и для подтверждения перед отстранением. Лимит voice.aiDaily (30) запросов в сутки.
 *  Запасной путь без Vosk: Groq Whisper (если есть ключ), иначе Gemini слушает только громкие вспышки, ≤ voice.geminiDaily (60) в сутки.
 *
 *  1-е нарушение за сутки — предупреждение в ЛС с цитатой. 2-е — отстранение: кик из войса + тайм-аут 10 мин.
 *  3-е и дальше — тайм-аут 60 мин. Об отстранении — коротко в общий чат.
 *  Звук нигде не сохраняется; в базе — только фразы, признанные оскорблением.
 *  Права боту: «Подключаться», «Перемещать участников» (кик из войса), «Отправлять в тайм-аут».
 *  Выключить: /voicemod выкл (право «Управлять сервером») или settings.voice.listen = false.
 */
import { joinVoiceChannel, getVoiceConnection, EndBehaviorType, VoiceConnectionStatus, entersState } from '@discordjs/voice';
import prism from 'prism-media';
import { EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, ChannelType } from 'discord.js';
import { modGif } from './modgifs.js';
import { modlog } from './modlog.js';
import { maybeTalk, talkCfg } from './voicetalk.js';
import { db, kv, getUser } from './db.js';
import { getSettings, updateSettings, keyFor } from './settings.js';
import { chat } from './ai.js';
import { parseJson } from './memory.js';
import { info, warn } from './logger.js';
import { recognize, asrAvailable, asrReady, asrEngine, engineAvailable, warmAsr, stopAsr, to16k, stereo48ToMono, wavOf, ENGINES } from './asr.js';
import { classify } from './insult.js';

import { illegalCheck, aiIllegal } from './chatmod.js';
import { banVoice } from './banwords.js';
const announce = (content) => (mainCh ? api?.send?.(mainCh(), { content, allowedMentions: { parse: [] } }).catch(() => {}) : null);

db.exec(`CREATE TABLE IF NOT EXISTS vmod_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, ts INTEGER, text TEXT, target TEXT, action TEXT)`);

// insultMute: false — за оскорбления в войсе только предупреждение в ЛС (без кика/тайм-аута)
const cfg = () => ({ moderate: true, illegal: true, insultMute: false, listen: true, warnWindowH: 24, timeoutMin: [0, 10, 60], announce: true, exempt: [], aiDaily: 30, geminiDaily: 60, saveTranscripts: true, keepDays: 3, greyPunish: false, ...(getSettings().voice || {}) });
const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const SILENCE_MS = 900, DEDUP_MS = 90e3, GREY_CD_MS = 120e3;
// нарезка речи на фразы: кадр = 20 мс
const PRE_FR = 15, HANG_FR = 35, KEEP_TAIL = 12, MAX_SEG_MS = 15e3, MIN_SEG_MS = 400, MIN_VOICED_MS = 250, VAD_MIN = 160, QMAX = 15;
let api = null, mainCh = null;

/* ============================ счётчики за день ============================ */
const dayKey = () => `vmod:stat:${new Date().toISOString().slice(0, 10)}`;
export const stats = () => ({ utt: 0, sec: 0, hit: 0, grey: 0, ai: 0, gem: 0, cleared: 0, ...(kv.get(dayKey()) || {}) });
const bump = (k, n = 1) => { const s = stats(); s[k] = (s[k] || 0) + n; kv.set(dayKey(), s); };
const aiLeft = () => cfg().aiDaily - stats().ai;

/* ============================ звук ============================ */
function wav16k(pcm48stereo) {
  // 48 кГц стерео s16 → 16 кГц моно s16 (среднее каналов, прореживание ×3 с усреднением)
  const inS = pcm48stereo.length / 4, outN = Math.floor(inS / 3);
  const out = Buffer.alloc(44 + outN * 2);
  for (let i = 0; i < outN; i++) {
    let s = 0;
    for (let k = 0; k < 3; k++) { const o = (i * 3 + k) * 4; s += pcm48stereo.readInt16LE(o) + pcm48stereo.readInt16LE(o + 2); }
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s / 6))), 44 + i * 2);
  }
  out.write('RIFF', 0); out.writeUInt32LE(36 + outN * 2, 4); out.write('WAVE', 8); out.write('fmt ', 12);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(16000, 24);
  out.writeUInt32LE(32000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(outN * 2, 40);
  return out;
}
const rms = (pcm) => { let s = 0, n = 0; for (let o = 0; o + 1 < pcm.length; o += 8) { const v = pcm.readInt16LE(o); s += v * v; n++; } return Math.sqrt(s / Math.max(1, n)); };

/* ============================ запасной путь: Groq Whisper ============================ */
const HALLU = /субтитр|продолжение следует|спасибо за просмотр|подписывайтесь|dimatorzok|редактор субтитров|amara\.org|музыка|♪/i;
let sttBlockedUntil = 0, audioSecHour = { h: 0, s: 0 };
export async function transcribe(wav) {
  const key = keyFor('groq');
  if (!key || Date.now() < sttBlockedUntil) return null;
  const hr = Math.floor(Date.now() / 3.6e6), sec = (wav.length - 44) / 32000;
  if (audioSecHour.h !== hr) audioSecHour = { h: hr, s: 0 };
  if (audioSecHour.s + sec > 6500) return null; // лимит Groq ~7200 c аудио в час
  audioSecHour.s += sec;
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
  form.append('model', 'whisper-large-v3-turbo');
  form.append('language', 'ru');
  form.append('response_format', 'json');
  form.append('temperature', '0');
  const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(20000) });
  if (r.status === 429) { sttBlockedUntil = Date.now() + 5 * 60e3; warn('Войс-модерация: лимит распознавания, пауза 5 мин'); return null; }
  if (!r.ok) { warn(`Войс-модерация: распознавание ${r.status}`); return null; }
  const t = String((await r.json()).text || '').trim();
  return HALLU.test(t) ? '' : t;
}

/* ============================ запасной путь: Gemini слушает громкие вспышки ============================ */
const GEMINI_MODELS = ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-flash-latest'];
export async function geminiListen(wav, speaker, others) {
  const key = keyFor('gemini');
  if (!key || stats().gem >= cfg().geminiDaily) return null;
  bump('gem');
  const prompt = `Ты модератор голосового чата компании друзей. Послушай запись: говорит один человек (${speaker}), в канале также ${others.join(', ') || 'никого'}.
1) Дословно запиши, что он сказал (по-русски). Если там тишина, шум или неразборчиво — text = "".
2) Реши, есть ли ОСКОРБЛЕНИЕ другого человека: унижение, обзывательство, мат В АДРЕС кого-то («ты дебил», «заткнись, урод», «пошёл нахуй»).
НЕ оскорбление: мат как междометие («бля, опять умер»), ругань на игру/себя/ситуацию, дружеская шутка без унижения. Сомневаешься — НЕ оскорбление.
Ответ строго JSON: {"text": "...", "insult": true/false, "quote": "оскорбительная фраза или null"}`;
  for (const model of GEMINI_MODELS) {
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
        method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(30000),
        body: JSON.stringify({ model, temperature: 0, max_tokens: 400, response_format: { type: 'json_object' }, reasoning_effort: 'low',
          messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'input_audio', input_audio: { data: wav.toString('base64'), format: 'wav' } }] }] }),
      });
      if (!r.ok) { warn(`Войс-модерация: Gemini ${model} → ${r.status}`); continue; }
      const j = parseJson((await r.json()).choices?.[0]?.message?.content || '');
      if (!j) continue;
      const text = HALLU.test(j.text || '') ? '' : String(j.text || '').trim();
      return { text, hit: text && j.insult ? { quote: String(j.quote || text).slice(0, 200) } : null };
    } catch (e) { warn(`Войс-модерация: Gemini ${model}: ${e.message}`); }
  }
  return null;
}
// громкость: у каждого своя «обычная» (скользящее среднее), вспышка — заметно громче обычного
const loud = new Map();
function isShout(uid, level) {
  const base = loud.get(uid) ?? level;
  loud.set(uid, base * 0.9 + level * 0.1);
  return level > Math.max(1500, base * 1.8);
}

/* ============================ нейронка — только текст и только когда нужно ============================ */
/** true — оскорбление, false — нет, null — не спросили (лимит) или не ответила */
export async function aiCheck(text, speaker, others) {
  if (aiLeft() <= 0) return null;
  bump('ai');
  try {
    const res = await chat([
      { role: 'system', content: `Ты модератор голосового чата компании друзей. Тебе дают распознанную речь одного человека (распознавание может ошибаться).
Есть ли тут ОСКОРБЛЕНИЕ человека из этого чата — обзывательство, унижение, мат В АДРЕС кого-то из присутствующих?
НЕ оскорбление: мат как междометие, ругань на игру/себя/ситуацию, ругань на врагов в игре («этот урод меня убил» — про противника), дружеская шутка без унижения, цитата.
Сомневаешься — НЕ оскорбление. Ответ строго JSON: {"insult": true/false}` },
      { role: 'user', content: `Говорит: ${speaker}\nВ канале также: ${others.join(', ') || '—'}\nРеплика: «${text.slice(0, 400)}»` },
    ], { temperature: 0, maxTokens: 60, json: true, timeoutMs: 15000, deadlineMs: 25000 });
    const j = parseJson(res?.text);
    return typeof j?.insult === 'boolean' ? j.insult : null;
  } catch (e) { warn(`Войс-модерация: ИИ не ответил (${e.message})`); return null; }
}

/* ============================ предупреждения и отстранения ============================ */
const strikes = (uid) => (kv.get(`vmod:strikes:${uid}`) || []).filter((t) => Date.now() - t < cfg().warnWindowH * 3.6e6);
export async function punish(member, hit, text) {
  const uid = member.id, s = [...strikes(uid), Date.now()];
  kv.set(`vmod:strikes:${uid}`, s);
  kv.set(`vmod:last:${uid}`, Date.now());
  const n = s.length, mins = cfg().timeoutMin[Math.min(n - 1, cfg().timeoutMin.length - 1)];
  let action = 'warn';
  if (!cfg().insultMute) {
    // за оскорбления — только предупреждение в ЛС, без кика и тайм-аута
    await member.send({ content: `⚠️ **Предупреждение от Клода** (голосовой чат «${member.voice?.channel?.name || 'войс'}»)\nТы сказал(а): «${hit.quote}».\nЭто оскорбление${n > 1 ? ` (${n}-е за сутки)` : ''}. Давай по-доброму 🙂`, files: modGif('insult') }).catch(() => {});
  } else if (n === 1 || !mins) {
    await member.send({ content: `⚠️ **Предупреждение от Клода** (голосовой чат «${member.voice?.channel?.name || 'войс'}»)\nТы сказал(а): «${hit.quote}».\nЭто оскорбление. Ещё одно в ближайшие ${cfg().warnWindowH} ч — **отстранение** из войса и тайм-аут на ${cfg().timeoutMin[1]} мин. Давай по-доброму 🙂`, files: modGif('insult', { sub: ['ЕЩЕ РАЗ - ОТСТРАНЕНИЕ', 'ДАВАЙ ПО-ДОБРОМУ :)'] }) }).catch(() => {});
  } else {
    action = `timeout ${mins}m`;
    const reason = `Клод: оскорбления в войсе (${n}-е за сутки): «${hit.quote}»`.slice(0, 500);
    const kicked = await member.voice?.disconnect(reason).then(() => true).catch((e) => { warn(`Войс-модерация: не смог кикнуть из войса (${e.message}) — нужно право «Перемещать участников»`); return false; });
    const timed = await member.timeout(mins * 60e3, reason).then(() => true).catch((e) => { warn(`Войс-модерация: тайм-аут не выдан (${e.message}) — нужно право «Отправлять в тайм-аут»`); return false; });
    const why = member.moderatable === false ? 'роль не ниже роли Клода' : 'нет прав';
    if (!kicked && !timed) action = `отстранение не удалось — ${why}`;
    else if (!timed) action = `кик из войса (тайм-аут не выдан — ${why})`;
    await member.send({ content: `🔇 **Отстранение.** ${n}-е оскорбление за сутки в войсе: «${hit.quote}».\n${timed ? `Тайм-аут на **${mins} мин**: ни писать, ни говорить пока нельзя.` : kicked ? 'Ты отключён(а) от войса.' : ''} Остынь и возвращайся 🙂`, files: modGif('kick', { title: 'ОТСТРАНЕН!', sub: timed ? `ТАЙМ-АУТ ${mins} МИН` : 'ОСТЫНЬ И ВОЗВРАЩАЙСЯ' }) }).catch(() => {});
    if (mainCh && cfg().announce && (kicked || timed)) await api?.send?.(mainCh(), { content: `🔇 **${member.displayName}** отстранён(а) из войса${timed ? ` на ${mins} мин` : ''} за оскорбления (${n}-е за сутки). Клод слушает 👂`, allowedMentions: { parse: [] } }).catch(() => {});
  }
  db.prepare('INSERT INTO vmod_log (user_id, ts, text, target, action) VALUES (?,?,?,?,?)').run(uid, Date.now(), String(text).slice(0, 300), null, action);
  info(`🎙️ Войс-модерация: ${member.displayName} — «${hit.quote}» → ${action} (${n}-е за сутки)`);
  modlog({ kind: /кик|тайм-аут|отстран/.test(action) ? 'timeout' : 'warn', uid, name: member.displayName, title: `Оскорбление в войсе (${n}-е за сутки)`, where: `войс «${member.voice?.channel?.name || '?'}»`, quote: hit.quote, text, action });
  return { n, action };
}

/**
 * Решение по распознанной реплике: свой классификатор, нейронка — только если спорно или перед отстранением.
 * Возвращает { verdict, ai: 'yes'|'no'|'limit'|'skip'|null, action, note } — всё это пишется в журнал реплик.
 */
export async function decide(member, words, text, others, names) {
  const uid = member.id;
  const v = classify(words, names);
  const out = { verdict: v, ai: null, action: null, note: '' };
  if (!v.level) return out;
  if (Date.now() - (kv.get(`vmod:last:${uid}`) || 0) < DEDUP_MS) { out.note = 'уже наказан за эту тираду (90 с)'; return out; }
  if (v.level === 'grey') {
    bump('grey');
    // спорное (нет ясного адресата, часто про врагов в игре или ошибка распознавания) — по умолчанию только в журнал
    if (!cfg().greyPunish) { out.note = 'спорно — не наказываю, только в журнал'; return out; }
    if (Date.now() - (kv.get(`vmod:greycd:${uid}`) || 0) < GREY_CD_MS) { out.ai = 'skip'; out.note = 'спорно, нейронку спрашивали < 2 мин назад'; return out; }
    kv.set(`vmod:greycd:${uid}`, Date.now());
    const a = await aiCheck(text, member.displayName, others);
    out.ai = a === true ? 'yes' : a === false ? 'no' : 'limit';
    if (a !== true) { out.note = a === false ? 'спорно — нейронка: не оскорбление' : 'спорно — нейронка недоступна/лимит, пропущено'; return out; }
  } else {
    bump('hit');
    // перед отстранением — второе мнение (если лимит позволяет); «нет» — прощаем
    if (strikes(uid).length >= 1 && cfg().insultMute) {
      const a = await aiCheck(text, member.displayName, others);
      out.ai = a === true ? 'yes' : a === false ? 'no' : 'limit';
      if (a === false) { bump('cleared'); out.note = 'нейронка не подтвердила — прощено'; info(`🎙️ Войс-модерация: ${member.displayName} — «${v.quote}» — нейронка не подтвердила, прощено`); return out; }
    }
  }
  const p = await punish(member, { quote: v.quote }, text);
  out.action = p.action;
  return out;
}

/* ============================ журнал реплик (для отладки) ============================ */
db.exec(`CREATE TABLE IF NOT EXISTS vmod_utt (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, user_id TEXT, user_name TEXT, channel TEXT,
  sec REAL, level INTEGER, engine TEXT, ms INTEGER, text TEXT, words TEXT, verdict TEXT, score REAL, quote TEXT, why TEXT, ai TEXT, action TEXT, note TEXT);
CREATE INDEX IF NOT EXISTS idx_vmod_utt_ts ON vmod_utt(ts);`);
let lastPrune = 0;
function journal(e) {
  if (cfg().saveTranscripts === false) return;
  try {
    db.prepare(`INSERT INTO vmod_utt (ts, user_id, user_name, channel, sec, level, engine, ms, text, words, verdict, score, quote, why, ai, action, note)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(Date.now(), e.uid, e.name, e.channel || null, e.sec, e.level, e.engine, e.ms, e.text || '',
      e.words ? JSON.stringify(e.words) : null, e.verdict || null, e.score || 0, e.quote || null, e.why || null, e.ai || null, e.action || null, e.note || null);
    if (Date.now() - lastPrune > 3.6e6) { lastPrune = Date.now(); db.prepare('DELETE FROM vmod_utt WHERE ts < ?').run(Date.now() - cfg().keepDays * 864e5); }
  } catch (x) { warn(`Войс-модерация: журнал: ${x.message}`); }
}
const base = (member, pcm, level) => ({ uid: member.id, name: member.displayName, channel: member.voice?.channel?.name, sec: Math.round((pcm.length / 192000) * 10) / 10, level: Math.round(level) });

/* ============================ 🚫 незаконное в войсе ============================
 * Тот же фильтр, что в чате (детская порнография, теракты, наркотики, слив данных, взлом, доведение до суицида).
 *  • тяжёлое (детская порнография, теракт): 1-й раз за сутки — сразу выкинуть из войса (без тайм-аута), дальше — выкинуть + тайм-аут;
 *  • остальное: 1-й раз — предупреждение в ЛС, 2-й — выкинуть из войса, дальше — выкинуть + тайм-аут.
 * Тайм-аут — chatmod.illegalMin (60 / 180 / 1440 мин). Перед наказанием — проверка нейронкой («нет» — прощаем).
 * В играх часто «взорву/подорвём» — в войсе теракт засчитывается, только если есть настоящая цель или взрывчатка.
 */
const TERROR_REAL = /(теракт|скулшут|колумбайн|школ|метро|вокзал|аэропорт|торгов\p{L}* центр|(?<!\p{L})тц(?!\p{L})|больниц|людей|здани|взрывчатк|тротил|гексоген|напалм)/u;
const ilHits = (uid) => (kv.get(`vmod:il:${uid}`) || []).filter((t) => Date.now() - t < 864e5);
async function illegalVoice(member, text) {
  if (cfg().illegal === false) return null;
  const hit = illegalCheck(text);
  if (!hit) return null;
  const uid = member.id, out = { verdict: 'hit', quote: hit.quote, why: `🚫 ${hit.name}`, ai: null, action: null, note: '' };
  if (hit.cat === 'terror' && !TERROR_REAL.test(text.toLowerCase())) return null; // «взорву их базу» — игра
  if (Date.now() - (kv.get(`vmod:illast:${uid}`) || 0) < DEDUP_MS) { out.note = 'уже наказан за это (90 с)'; return out; }
  const a = await aiIllegal(text, hit.name);
  out.ai = a === true ? 'yes' : a === false ? 'no' : 'limit';
  if (a === false) { out.verdict = 'grey'; out.note = 'нейронка: это не запрос — прощено'; return out; }
  const prev = ilHits(uid), n = prev.length + 1;
  kv.set(`vmod:il:${uid}`, [...prev, Date.now()]); kv.set(`vmod:illast:${uid}`, Date.now());
  const step = hit.severe ? n + 1 : n; // 1 — предупреждение, 2 — выкинуть, 3+ — выкинуть и тайм-аут
  const ch = member.voice?.channel?.name || 'войс';
  const reason = `Клод: незаконное в войсе — ${hit.name}`;
  if (step === 1) {
    out.action = 'предупреждение (незаконное)';
    await member.send({ content: `🚫 **Предупреждение от Клода** (войс «${ch}»): ${hit.name} — здесь недопустимо. В следующий раз выкину из войса.`, files: modGif('illegal', { sub: [hit.name, 'ДАЛЬШЕ - ИЗ ВОЙСА'] }) }).catch(() => {});
  } else {
    const kicked = await member.voice?.disconnect(reason).then(() => true).catch((e) => { warn(`Войс: не смог выкинуть (${e.message})`); return false; });
    let timed = false, mins = 0;
    if (step >= 3) {
      const m = getSettings().chatmod?.illegalMin || [60, 180, 1440];
      mins = m[Math.min(step - 3, m.length - 1)];
      timed = await member.timeout(mins * 60e3, reason).then(() => true).catch((e) => { warn(`Войс: тайм-аут не выдан (${e.message})`); return false; });
    }
    out.action = timed ? `выкинут + тайм-аут ${mins}m (незаконное)` : kicked ? 'выкинут из войса (незаконное)' : `не удалось выкинуть — ${member.moderatable === false ? 'роль не ниже роли Клода' : 'нет прав'}`;
    await member.send({ content: `🚫 **Клод выкинул тебя из войса «${ch}»**: ${hit.name} — здесь недопустимо.${timed ? ` Тайм-аут на **${mins} мин**.` : ' В следующий раз — тайм-аут.'}`, files: modGif('kick', { sub: [hit.name, timed ? `ТАЙМ-АУТ ${mins} МИН` : ''] }) }).catch(() => {});
    if (mainCh && (kicked || timed)) await api?.send?.(mainCh(), { content: `🚫 **${member.displayName}** выкинут(а) из войса${timed ? ` и получает тайм-аут на ${mins} мин` : ''}: ${hit.name}.`, allowedMentions: { parse: [] } }).catch(() => {});
  }
  db.prepare('INSERT INTO vmod_log (user_id, ts, text, target, action) VALUES (?,?,?,?,?)').run(uid, Date.now(), String(text).slice(0, 300), null, out.action);
  info(`🚫 Войс: ${member.displayName} — ${hit.name} → ${out.action}`);
  modlog({ kind: 'illegal', uid, name: member.displayName, title: `Незаконное в войсе: ${hit.name}`, where: `войс «${member.voice?.channel?.name || '?'}»`, quote: hit.quote, text, action: out.action });
  return out;
}

/* ============================ прослушка ============================ */
const listening = new Set();
let queue = Promise.resolve();
let qlen = 0;
const enqueue = (fn) => {
  if (qlen >= QMAX) { bump('busy'); return; } // распознаватель не успевает — лучше пропустить, чем копить минуты задержки
  qlen++;
  queue = queue.then(fn).catch((e) => warn(`Войс-модерация: ${e.message}`)).then(() => { qlen--; });
};
function route(member, pcm, guild, level) {
  if (asrAvailable()) enqueue(() => handleLocal(member, pcm, guild, level));
  else if (keyFor('groq')) enqueue(() => handleGroq(member, pcm, guild, level));
  else if (isShout(member.id, level)) enqueue(() => handleGemini(member, pcm, guild, level));
}
/** громкость одного кадра (20 мс, 16 бит стерео) */
function frameRms(b) { let s = 0; for (let o = 0; o + 1 < b.length; o += 4) { const v = b.readInt16LE(o); s += v * v; } return Math.sqrt(s / Math.max(1, b.length >> 2)); }
/**
 * Слушаем человека и сами режем речь на фразы по паузам (свой VAD с подстройкой под шум микрофона).
 * Раньше запись обрывалась через 25 с и ждала, пока Discord пришлёт «начал говорить» — а у тех, у кого микрофон
 * передаёт без перерыва (активация голосом выключена / шум), это не приходило никогда, и всё дальше терялось.
 */
function capture(conn, guild, uid, member) {
  listening.add(uid);
  const stream = conn.receiver.subscribe(uid, { end: { behavior: EndBehaviorType.AfterSilence, duration: SILENCE_MS } });
  const dec = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
  let pre = [], seg = null, noise = 120, closed = false;
  const emit = () => {
    const s = seg; seg = null;
    if (!s) return;
    if (s.quiet > KEEP_TAIL) s.chunks.splice(s.chunks.length - (s.quiet - KEEP_TAIL));
    const pcm = Buffer.concat(s.chunks);
    if (pcm.length / 192 < MIN_SEG_MS || s.voicedMs < MIN_VOICED_MS) return;
    route(member, pcm, guild, Math.sqrt(s.sumSq / Math.max(1, s.voicedN)));
  };
  dec.on('data', (d) => {
    const r = frameRms(d), fms = d.length / 192;
    const voiced = r > Math.max(VAD_MIN, noise * 2.5);
    if (!voiced) noise = Math.max(30, r < noise ? noise * 0.9 + r * 0.1 : noise * 0.98 + r * 0.02);
    if (!seg) {
      if (!voiced) { pre.push(d); if (pre.length > PRE_FR) pre.shift(); return; }
      seg = { chunks: pre, ms: pre.length * 20, voicedMs: 0, sumSq: 0, voicedN: 0, quiet: 0 }; pre = [];
    }
    seg.chunks.push(d); seg.ms += fms;
    if (voiced) { seg.voicedMs += fms; seg.sumSq += r * r; seg.voicedN++; seg.quiet = 0; } else seg.quiet++;
    if (seg.quiet >= HANG_FR || seg.ms >= MAX_SEG_MS) emit();
  });
  const finish = () => {
    if (closed) return; closed = true;
    listening.delete(uid);
    stream.destroy(); dec.destroy();
    emit();
    // человек всё ещё передаёт звук (поток оборвался по ошибке) — сразу подписываемся снова, не ждём нового «start»
    setTimeout(() => {
      if (listening.has(uid) || !cfg().listen || conn.state.status === VoiceConnectionStatus.Destroyed) return;
      if (conn.receiver.speaking.users.has(uid) && !conn.receiver.subscriptions.has(uid)) capture(conn, guild, uid, member);
    }, 30);
  };
  stream.on('error', () => {});
  dec.on('error', () => {});
  stream.pipe(dec);
  dec.once('end', finish); dec.once('close', finish);
  stream.once('close', () => setTimeout(finish, 200));
}
function hook(conn, guild) {
  conn.receiver.speaking.on('start', (uid) => {
    if (listening.has(uid) || !cfg().listen) return;
    const member = guild.voiceStates.cache.get(uid)?.member || guild.members.cache.get(uid);
    if (!member || member.user.bot || cfg().exempt.includes(uid)) return;
    capture(conn, guild, uid, member);
  });
}
const peers = (member) => [...(member.voice?.channel?.members.values() || [])].filter((m) => !m.user.bot && m.id !== member.id);
const namesOf = (ms) => ms.flatMap((m) => [m.displayName, m.user.globalName, getUser(m.id)?.display_name]).filter(Boolean);
async function fresh(member, guild) { return guild.members.fetch(member.id).catch(() => member); }
const modOn = () => cfg().moderate !== false;
async function handleLocal(member, pcm, guild, level) {
  const t0 = Date.now();
  const r = await recognize(to16k(stereo48ToMono(pcm), 48000));
  bump('utt'); bump('sec', Math.round(pcm.length / 192000));
  const e = { ...base(member, pcm, level), engine: r?.engine || asrEngine() || 'local', ms: Date.now() - t0, text: r?.text || '', words: r?.words || null };
  if (!r) e.note = 'распознаватель не ответил';
  if (!modOn()) { journal(e); if (r?.text) maybeTalk(member, r.text, { guild }).catch((er) => warn(`Голос Клода: ${er.message}`)); return; }
  const il0 = r?.text ? await illegalVoice(await fresh(member, guild), r.text) : null;
  const il = il0?.action ? il0 : (r?.text ? await banVoice(await fresh(member, guild), r.text, announce) : null) || il0;
  if (il) Object.assign(e, il);
  else if (r?.text) {
    const ps = peers(member);
    const d = await decide(await fresh(member, guild), r.words, r.text, ps.map((m) => m.displayName), namesOf(ps));
    Object.assign(e, { verdict: d.verdict.level, score: d.verdict.score, quote: d.verdict.quote, why: d.verdict.why, ai: d.ai, action: d.action, note: d.note });
  }
  journal(e);
  if (r?.text && !il && e.verdict !== 'hit') maybeTalk(member, r.text, { guild }).catch((er) => warn(`Голос Клода: ${er.message}`));
}
async function handleGroq(member, pcm, guild, level) {
  const t0 = Date.now();
  const text = await transcribe(wav16k(pcm));
  bump('utt'); bump('sec', Math.round(pcm.length / 192000));
  const e = { ...base(member, pcm, level), engine: 'groq', ms: Date.now() - t0, text: text || '' };
  if (!modOn()) { journal(e); if (text) maybeTalk(member, text, { guild }).catch((er) => warn(`Голос Клода: ${er.message}`)); return; }
  const il0 = text ? await illegalVoice(await fresh(member, guild), text) : null;
  const il = il0?.action ? il0 : (text ? await banVoice(await fresh(member, guild), text, announce) : null) || il0;
  if (il) Object.assign(e, il);
  else if (text) {
    const ps = peers(member);
    const d = await decide(await fresh(member, guild), text, text, ps.map((m) => m.displayName), namesOf(ps));
    Object.assign(e, { verdict: d.verdict.level, score: d.verdict.score, quote: d.verdict.quote, why: d.verdict.why, ai: d.ai, action: d.action, note: d.note });
  }
  journal(e);
  if (text && !il && e.verdict !== 'hit') maybeTalk(member, text, { guild }).catch((er) => warn(`Голос Клода: ${er.message}`));
}
async function handleGemini(member, pcm, guild, level) {
  const t0 = Date.now();
  const r = await geminiListen(wav16k(pcm), member.displayName, peers(member).map((m) => m.displayName));
  const e = { ...base(member, pcm, level), engine: 'gemini', ms: Date.now() - t0, text: r?.text || '', verdict: r?.hit ? 'hit' : null, quote: r?.hit?.quote, ai: r ? 'yes' : 'limit' };
  if (modOn() && r?.hit && Date.now() - (kv.get(`vmod:last:${member.id}`) || 0) >= DEDUP_MS) e.action = (await punish(await fresh(member, guild), r.hit, r.text)).action;
  journal(e);
}

/** Раз в ~15 с: зайти туда, где больше всего людей; уйти, когда пусто */
export async function voiceModTick() {
  const client = api?.client?.();
  if (!client?.isReady()) return;
  for (const guild of client.guilds.cache.values()) {
    const conn = getVoiceConnection(guild.id);
    if (!cfg().listen) { if (conn) { conn.destroy(); stopAsr(); } continue; }
    const chans = guild.channels.cache.filter((c) => c.type === ChannelType.GuildVoice && c.id !== guild.afkChannelId)
      .map((c) => ({ c, n: c.members.filter((m) => !m.user.bot).size })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
    const curId = conn?.joinConfig.channelId, cur = chans.find((x) => x.c.id === curId);
    if (!chans.length) { if (conn) { conn.destroy(); stopAsr(); info('🎙️ Войс опустел — Клод вышел'); } continue; }
    if (cur && conn.state.status !== VoiceConnectionStatus.Destroyed) continue;
    const best = chans[0].c;
    if (!best.permissionsFor(guild.members.me)?.has(PermissionFlagsBits.Connect)) continue;
    if (conn) conn.destroy();
    if (asrAvailable()) warmAsr();
    const c = joinVoiceChannel({ channelId: best.id, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: false, selfMute: talkCfg().enabled === false });
    try {
      await entersState(c, VoiceConnectionStatus.Ready, 20e3);
    } catch (e) { warn(`Войс-модерация: не подключился к #${best.name} (${e.message})`); c.destroy(); continue; }
    hook(c, guild);
    c.on(VoiceConnectionStatus.Disconnected, async () => {
      try { await Promise.race([entersState(c, VoiceConnectionStatus.Signalling, 5e3), entersState(c, VoiceConnectionStatus.Connecting, 5e3)]); } catch { c.destroy(); }
    });
    info(`🎙️ Клод зашёл в #${best.name} и слушает (${asrAvailable() ? `распознавание локально, ${ENGINES[asrEngine()].name}` : keyFor('groq') ? 'Groq Whisper' : 'Gemini, только громкие вспышки'})`);
    const k = `vmod:ann:${best.id}`;
    if (cfg().announce && mainCh && Date.now() - (kv.get(k) || 0) > 6 * 3.6e6) {
      kv.set(k, Date.now());
      await api.send(mainCh(), { content: `🎙️ **Клод зашёл в войс «${best.name}» и слушает.** ${!modOn() ? '' : `За оскорбления — ${cfg().insultMute ? 'сначала предупреждение в ЛС, потом отстранение из войса' : 'предупреждение в ЛС'}. `}${talkCfg().enabled !== false ? 'Скажи «Клод, …» — отвечу голосом 🗣️ ' : ''}Речь распознаётся прямо на сервере Клода, звук не записывается${cfg().saveTranscripts !== false ? `, а текст реплик хранится ${cfg().keepDays} дн. для проверки модерации` : ''} 🙂`, allowedMentions: { parse: [] } }).catch(() => {});
    }
  }
}
export function attachVoiceMod(bot, ctx) {
  api = bot; mainCh = ctx?.mainChannelId || null;
  setInterval(() => { voiceModTick().catch((e) => warn(`Войс-модерация: ${e.message}`)); }, 15e3).unref();
}

/* ============================ команда ============================ */
export const voiceModCommands = [
  new SlashCommandBuilder().setName('voicemod').setDescription('🎙️ Клод слушает войс: предупреждения и отстранения за оскорбления')
    .addSubcommand((s) => s.setName('статус').setDescription('Включено ли, мои предупреждения, расход нейронки'))
    .addSubcommand((s) => s.setName('вкл').setDescription('Включить (нужно право «Управлять сервером»)'))
    .addSubcommand((s) => s.setName('выкл').setDescription('Выключить (нужно право «Управлять сервером»)')),
].map((c) => c.toJSON());
export async function onVoiceModCommand(it) {
  if (it.commandName !== 'voicemod') return false;
  const sub = it.options.getSubcommand(false);
  if (sub === 'вкл' || sub === 'выкл') {
    if (!it.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) { await it.reply({ content: 'Нужно право «Управлять сервером»', flags: MessageFlags.Ephemeral }); return true; }
    updateSettings({ voice: { listen: sub === 'вкл' } });
    await it.reply({ content: sub === 'вкл' ? '🎙️ Голосовая модерация **включена** — Клод зайдёт в войс, где есть люди.' : '🔕 Голосовая модерация **выключена**, Клод выходит из войса.' });
    voiceModTick().catch(() => {});
    return true;
  }
  const me = it.guild?.members.me, s = strikes(it.user.id), st = stats();
  const perm = (p) => (me?.permissions.has(p) ? '✅' : '❌');
  const engine = asrAvailable() ? `🗣️ ${ENGINES[asrEngine()].name} на сервере Клода${asrReady() ? '' : ' (загружается)'}` : keyFor('groq') ? 'Groq Whisper' : `Gemini — только громкие вспышки (${st.gem}/${cfg().geminiDaily} за сутки)`;
  const last = db.prepare('SELECT * FROM vmod_log ORDER BY id DESC LIMIT 5').all();
  const e = new EmbedBuilder().setColor(0x5865f2).setTitle('🎙️ Голосовая модерация')
    .setDescription(`${cfg().listen ? '🟢 Включена' : '🔴 Выключена'}${getVoiceConnection(it.guildId) ? ' · Клод сейчас в войсе' : ''}\nРаспознавание: ${engine}\n${cfg().insultMute ? `1-е оскорбление за ${cfg().warnWindowH} ч — предупреждение в ЛС, 2-е — кик из войса и тайм-аут ${cfg().timeoutMin[1]} мин, дальше — ${cfg().timeoutMin[2]} мин.` : 'За оскорбления — только предупреждение в ЛС, без мута.'}\n\nТвои нарушения за сутки: **${s.length}**`)
    .addFields(
      { name: '📊 Сегодня', value: `реплик распознано: **${st.utt}** (${Math.round(st.sec / 60)} мин речи)\nнарушений по словарю: **${st.hit}**, спорных: **${st.grey}**, прощено нейронкой: **${st.cleared}**\nзапросов к нейронке: **${st.ai}** из ${cfg().aiDaily}`, inline: false },
      { name: 'Права Клода', value: `${perm(PermissionFlagsBits.Connect)} подключаться · ${perm(PermissionFlagsBits.MoveMembers)} перемещать участников · ${perm(PermissionFlagsBits.ModerateMembers)} тайм-аут`, inline: false },
      ...(last.length ? [{ name: 'Последние случаи', value: last.map((r) => `<t:${Math.floor(r.ts / 1000)}:R> ${nameOf(r.user_id)} — ${r.action === 'warn' ? '⚠️ предупреждение' : `🔇 ${r.action}`}`).join('\n'), inline: false }] : []),
    );
  await it.reply({ embeds: [e], flags: MessageFlags.Ephemeral });
  return true;
}
/* ============================ для веб-панели ============================ */
export function panelState() {
  const client = api?.client?.();
  const guild = client?.guilds.cache.first();
  const conn = guild && getVoiceConnection(guild.id);
  const me = guild?.members.me;
  const chan = conn && guild.channels.cache.get(conn.joinConfig.channelId);
  const st = stats(), c = cfg();
  const active = db.prepare("SELECT key FROM kv WHERE key LIKE 'vmod:strikes:%'").all().map((r) => r.key.slice('vmod:strikes:'.length))
    .map((uid) => ({ uid, name: nameOf(uid), n: strikes(uid).length, last: Math.max(0, ...strikes(uid)) })).filter((x) => x.n > 0).sort((a, b) => b.last - a.last);
  return {
    listen: c.listen !== false,
    connected: !!conn, channel: chan?.name || null, status: conn?.state.status || null,
    inChannel: chan ? [...chan.members.values()].filter((m) => !m.user.bot).map((m) => m.displayName) : [],
    engine: asrAvailable() ? asrEngine() : keyFor('groq') ? 'groq' : 'gemini', asrReady: asrReady(),
    engines: Object.entries(ENGINES).map(([id, E]) => ({ id, name: E.name, available: engineAvailable(id), ready: asrReady(id) })), asr: getSettings().voice?.asr || null,
    perms: { connect: !!me?.permissions.has(PermissionFlagsBits.Connect), move: !!me?.permissions.has(PermissionFlagsBits.MoveMembers), timeout: !!me?.permissions.has(PermissionFlagsBits.ModerateMembers) },
    stats: st,
    config: { moderate: c.moderate !== false, talk: talkCfg().enabled !== false, illegal: c.illegal !== false, insultMute: !!c.insultMute, aiDaily: c.aiDaily, geminiDaily: c.geminiDaily, keepDays: c.keepDays, saveTranscripts: c.saveTranscripts !== false, warnWindowH: c.warnWindowH, timeoutMin: c.timeoutMin, announce: c.announce !== false, greyPunish: !!c.greyPunish },
    strikes: active,
    log: db.prepare('SELECT * FROM vmod_log ORDER BY id DESC LIMIT 20').all().map((r) => ({ ...r, name: nameOf(r.user_id) })),
    total: db.prepare('SELECT COUNT(*) AS n FROM vmod_utt').get().n,
  };
}
/** Журнал реплик: filter = all | flagged | hit | grey | punished; q — поиск по тексту/имени; before — id для подгрузки */
export function panelUtterances({ filter = 'all', q = '', before = 0, limit = 100 } = {}) {
  const where = [], args = [];
  if (filter === 'flagged') where.push('verdict IS NOT NULL');
  if (filter === 'hit') where.push("verdict = 'hit'");
  if (filter === 'grey') where.push("verdict = 'grey'");
  if (filter === 'punished') where.push('action IS NOT NULL');
  if (filter === 'empty') where.push("text = ''");
  if (q) { where.push('(text LIKE ? OR user_name LIKE ?)'); args.push(`%${q}%`, `%${q}%`); }
  if (before) { where.push('id < ?'); args.push(Number(before)); }
  const rows = db.prepare(`SELECT * FROM vmod_utt ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`).all(...args, Math.min(300, limit));
  return rows.map((r) => ({ ...r, words: r.words ? JSON.parse(r.words) : null }));
}
/** Проверить фразу классификатором (и, по желанию, нейронкой) — ничего не наказывает */
export async function panelTest(text, { ai = false, names = [] } = {}) {
  const v = classify(String(text || ''), names);
  return { verdict: v, ai: ai ? await aiCheck(String(text || ''), 'тест из панели', names) : undefined, aiLeft: aiLeft() };
}
export function panelClearStrikes(uid) { kv.set(`vmod:strikes:${uid}`, []); kv.set(`vmod:last:${uid}`, 0); info(`🎙️ Войс-модерация: нарушения ${nameOf(uid)} сброшены из панели`); return { ok: true }; }
export function panelSetConfig(p = {}) {
  const v = {};
  if (typeof p.listen === 'boolean') v.listen = p.listen;
  if (typeof p.moderate === 'boolean') v.moderate = p.moderate;
  if (typeof p.saveTranscripts === 'boolean') v.saveTranscripts = p.saveTranscripts;
  if (typeof p.announce === 'boolean') v.announce = p.announce;
  if (typeof p.greyPunish === 'boolean') v.greyPunish = p.greyPunish;
  if (typeof p.insultMute === 'boolean') v.insultMute = p.insultMute;
  if (typeof p.talk === 'boolean') updateSettings({ voiceTalk: { enabled: p.talk } });
  if (typeof p.illegal === 'boolean') v.illegal = p.illegal;
  if (p.asr === null || ENGINES[p.asr]) { v.asr = p.asr; stopAsr(); }
  const num = (x, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(x))));
  if (p.aiDaily != null) v.aiDaily = num(p.aiDaily, 0, 500);
  if (p.geminiDaily != null) v.geminiDaily = num(p.geminiDaily, 0, 500);
  if (p.keepDays != null) v.keepDays = num(p.keepDays, 1, 30);
  if (p.warnWindowH != null) v.warnWindowH = num(p.warnWindowH, 1, 168);
  if (Array.isArray(p.timeoutMin)) v.timeoutMin = [0, num(p.timeoutMin[1], 1, 1440), num(p.timeoutMin[2], 1, 10080)];
  updateSettings({ voice: v });
  voiceModTick().catch(() => {});
  return panelState();
}
/**
 * 🎤 Проверка распознавания своей записью из панели: Int16 моно с частотой rate → тот же путь, что у войса
 * (фильтр, 16 кГц, громкость) → все доступные движки → свой классификатор. Возвращает и обработанный звук (WAV, base64),
 * чтобы услышать, что именно получил распознаватель. Ничего не сохраняет и никого не наказывает.
 */
export async function panelAsrTest(buf, rate = 48000) {
  const n = Math.floor(buf.length / 2), mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = buf.readInt16LE(i * 2) / 32768;
  const pcm16 = to16k(mono, Math.max(8000, Math.min(96000, Number(rate) || 48000)));
  const out = [];
  for (const id of Object.keys(ENGINES)) {
    if (!engineAvailable(id)) { out.push({ engine: id, name: ENGINES[id].name, error: 'модель не установлена' }); continue; }
    const r = await recognize(pcm16, id);
    out.push(r ? { engine: id, name: ENGINES[id].name, text: r.text, words: r.words, ms: r.ms, verdict: classify(r.words || r.text || '') } : { engine: id, name: ENGINES[id].name, error: 'не ответил' });
  }
  return { sec: Math.round((pcm16.length / 32000) * 10) / 10, current: asrEngine(), engines: out, wav: wavOf(pcm16).toString('base64') };
}
export function panelClearJournal() { db.prepare('DELETE FROM vmod_utt').run(); return { ok: true }; }
export const __t = { wav16k, rms, strikes, isShout, journal, capture, illegalVoice };
