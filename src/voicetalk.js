/**
 * 🗣️ Клод отвечает голосом в войсе.
 * Скажи «Клод, …» — распознавание (то же, что у войс-модерации) ловит обращение, ИИ пишет короткий ответ,
 * голос Windows его озвучивает (src/tts/sapi.ps1, без скачиваний), и Клод говорит в канал.
 * Тот же ответ текстом уходит в чат войс-канала — для тех, кто без звука.
 * Только «Клод» без вопроса — он отвечает «Да?» и 8 секунд ждёт вопрос от этого человека.
 * Настройки: voiceTalk { enabled, daily, cooldownSec, rate, voice, postText }.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createAudioPlayer, createAudioResource, StreamType, AudioPlayerStatus, NoSubscriberBehavior, getVoiceConnection, entersState } from '@discordjs/voice';
import { chat } from './ai.js';
import { getSettings } from './settings.js';
import { kv } from './db.js';
import { local } from './time.js';
import { info, warn } from './logger.js';

export const talkCfg = () => ({ enabled: true, daily: 60, cooldownSec: 8, rate: 1, voice: '', postText: true, ...(getSettings().voiceTalk || {}) });
const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tts', 'sapi.ps1');

/* ---------- обращение ---------- */
const WAKE = /^(?:(?:эй|слушай|ну|а|ой)[\s,]+)?(клод|клоду|клода|клодик|клоде|клот|клауд|клаут|claude)(?=[\s,.!?]|$)[\s,.!?-]*/iu;
/** «клод расскажи анекдот» → { rest: 'расскажи анекдот' }; без обращения — null */
export function parseWake(text) {
  const t = String(text || '').trim();
  const m = WAKE.exec(t);
  return m ? { rest: t.slice(m[0].length).trim() } : null;
}

/* ---------- озвучка ---------- */
class Sapi {
  constructor() { this.p = null; this.wait = new Map(); this.n = 0; this.ready = null; this.voice = ''; }
  start() {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      if (process.platform !== 'win32') return reject(new Error('голос Windows есть только на Windows'));
      const env = { ...process.env, CLAUDE_TTS_VOICE: talkCfg().voice || '' };
      const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env });
      this.p = p;
      let buf = '';
      const timer = setTimeout(() => reject(new Error('озвучка не запустилась за 20 с')), 20e3);
      p.stdout.on('data', (d) => {
        buf += d.toString('utf8');
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (line.startsWith('READY')) { clearTimeout(timer); this.voice = line.slice(6); info(`🗣️ Озвучка готова: ${this.voice || 'голос по умолчанию'}`); resolve(); continue; }
          const [st, id, ...msg] = line.split(' ');
          const w = this.wait.get(id);
          if (w) { this.wait.delete(id); st === 'OK' ? w.ok() : w.fail(new Error(msg.join(' ') || 'ошибка озвучки')); }
        }
      });
      p.stderr.on('data', (d) => { const s = d.toString().trim(); if (s) warn(`Озвучка: ${s.slice(0, 200)}`); });
      p.on('exit', () => { this.p = null; this.ready = null; for (const w of this.wait.values()) w.fail(new Error('процесс озвучки завершился')); this.wait.clear(); });
      p.on('error', (e) => { clearTimeout(timer); this.ready = null; reject(e); });
    });
    return this.ready;
  }
  /** Текст → PCM 48 кГц стерео s16le */
  async speak(text, rate = 1) {
    await this.start();
    const id = String(++this.n), file = path.join(os.tmpdir(), `claude-tts-${process.pid}-${id}.wav`);
    const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
    await new Promise((ok, fail) => {
      const t = setTimeout(() => { this.wait.delete(id); fail(new Error('озвучка не ответила за 30 с')); }, 30e3);
      this.wait.set(id, { ok: () => { clearTimeout(t); ok(); }, fail: (e) => { clearTimeout(t); fail(e); } });
      this.p.stdin.write(`${id} ${Math.max(-10, Math.min(10, Math.round(rate)))} ${b64(file)} ${b64(text)}\n`);
    });
    try { return wavPcm(fs.readFileSync(file)); } finally { fs.rm(file, { force: true }, () => {}); }
  }
  stop() { try { this.p?.kill(); } catch { /* уже нет */ } }
}
export const tts = new Sapi();

/** Данные из WAV (ищем чанк data) */
export function wavPcm(buf) {
  let o = 12;
  while (o + 8 <= buf.length) {
    const id = buf.toString('ascii', o, o + 4), size = buf.readUInt32LE(o + 4);
    if (id === 'data') return buf.subarray(o + 8, Math.min(buf.length, o + 8 + size));
    o += 8 + size + (size % 2);
  }
  return Buffer.alloc(0);
}

/* ---------- воспроизведение ---------- */
const players = new Map();
let getConn = getVoiceConnection; // тесты подменяют
let speaking = Promise.resolve();
async function play(guildId, pcm) {
  const conn = getConn(guildId);
  if (!conn || !pcm.length) return false;
  if (conn.joinConfig.selfMute) conn.rejoin({ ...conn.joinConfig, selfMute: false });
  let p = players.get(guildId);
  if (!p) { p = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Play } }); p.on('error', (e) => warn(`Голос Клода: ${e.message}`)); players.set(guildId, p); }
  conn.subscribe(p);
  p.play(createAudioResource(Readable.from([pcm]), { inputType: StreamType.Raw }));
  await entersState(p, AudioPlayerStatus.Playing, 5e3).catch(() => {});
  await entersState(p, AudioPlayerStatus.Idle, Math.max(10e3, (pcm.length / 192000) * 1000 + 5e3)).catch(() => {});
  return true;
}

/* ---------- ответ ---------- */
const clean = (s) => String(s || '').replace(/\[\[[^\]]*\]\]/g, '').replace(/[*_`~>#|]/g, '').replace(/https?:\/\/\S+/g, 'ссылка')
  .replace(/\p{Extended_Pictographic}|️|‍/gu, '').replace(/\s+/g, ' ').trim();

async function answer(name, question) {
  const s = getSettings();
  const res = await chat([
    { role: 'system', content: `${s.persona || 'Ты — Клод, дружелюбный пиксельный бот Discord-сервера.'}\n\nСейчас ты в ГОЛОСОВОМ канале: твой ответ озвучат вслух. Отвечай по-русски, 1–2 короткими разговорными предложениями (до 200 символов). Без эмодзи, списков, ссылок и форматирования. Если вопрос непонятен (распознавание речи могло ошибиться) — переспроси коротко.` },
    { role: 'user', content: `${name} говорит тебе в войсе: «${question}»` },
  ], { maxTokens: 160, temperature: 0.9, timeoutMs: 15e3, deadlineMs: 25e3 });
  return clean(res.text).slice(0, 260);
}

const awaiting = new Map(); // uid → до какого времени ждём вопрос после «Клод?»
/**
 * Вызывается войс-модерацией для каждой распознанной фразы без нарушений.
 * Возвращает true, если Клод ответил (или ответит).
 */
export async function maybeTalk(member, text, { guild } = {}) {
  const c = talkCfg();
  if (c.enabled === false || !text || member.user?.bot) return false;
  const uid = member.id, now = Date.now();
  const w = parseWake(text);
  let question;
  if (w) question = w.rest;
  else if ((awaiting.get(uid) || 0) > now) question = String(text).trim();
  else return false;
  awaiting.delete(uid);
  const gid = guild?.id || member.guild?.id;
  if (!gid || !getConn(gid)) return false;
  if (now - (kv.get(`vtalk:last:${uid}`) || 0) < c.cooldownSec * 1000) return false;
  const dayKey = `vtalk:day:${local().key}`, used = kv.get(dayKey) || 0;
  if (used >= c.daily) return false;
  kv.set(`vtalk:last:${uid}`, now);
  const name = member.displayName || member.user?.username || 'кто-то';
  let reply;
  if (!question || question.length < 2) { reply = 'Да? Слушаю.'; awaiting.set(uid, now + 8e3); }
  else {
    kv.set(dayKey, used + 1);
    try { reply = await answer(name, question); } catch (e) { warn(`Голос Клода: ИИ — ${e.message}`); reply = 'Ой, я задумался и потерял мысль. Повтори, пожалуйста.'; }
    if (!reply) return false;
  }
  speaking = speaking.then(async () => {
    try {
      const pcm = await tts.speak(reply, c.rate);
      await play(gid, pcm);
    } catch (e) { warn(`Голос Клода: ${e.message}`); }
  });
  if (c.postText !== false && question) member.voice?.channel?.send?.({ content: `🗣️ **${name}:** ${question.slice(0, 300)}\n🎙️ **Клод:** ${reply}`, allowedMentions: { parse: [] } }).catch(() => {});
  info(`🗣️ Голос: ${name} — «${question || '(позвал)'}» → «${reply}»`);
  await speaking;
  return true;
}

export const __t = { awaiting, clean, play, setConn: (f) => { getConn = f || getVoiceConnection; players.clear(); } };
