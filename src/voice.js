/**
 * Голосовые каналы: кто, когда, сколько и с кем сидит в войсе.
 * Сессии пишутся в таблицу; «пульс» раз в минуту нужен, чтобы после падения
 * бота корректно закрыть незавершённые сессии.
 */
import { db, kv } from './db.js';
import { getSettings } from './settings.js';
import { info } from './logger.js';

db.exec(`CREATE TABLE IF NOT EXISTS voice_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, user_name TEXT, channel_id TEXT, channel_name TEXT,
  guild_id TEXT, start INTEGER, end INTEGER);
CREATE INDEX IF NOT EXISTS idx_voice_user ON voice_sessions(user_id, start);
CREATE INDEX IF NOT EXISTS idx_voice_chan ON voice_sessions(channel_id, start);`);

const open = (userId) => db.prepare('SELECT * FROM voice_sessions WHERE user_id = ? AND end IS NULL ORDER BY start DESC LIMIT 1').get(userId);
const close = (id, ts = Date.now()) => db.prepare('UPDATE voice_sessions SET end = ? WHERE id = ?').run(ts, id);
function start(member, channel, ts = Date.now()) {
  db.prepare('INSERT INTO voice_sessions (user_id, user_name, channel_id, channel_name, guild_id, start) VALUES (?,?,?,?,?,?)')
    .run(member.id, member.displayName || member.user?.username || '', channel.id, channel.name, channel.guild.id, ts);
}

export function onVoiceUpdate(oldS, newS) {
  if (getSettings().voice?.enabled === false) return;
  const member = newS.member || oldS.member;
  if (!member || member.user?.bot) return;
  if (oldS.channelId === newS.channelId) return; // мьют/стрим — не интересно
  const o = open(member.id);
  if (o) close(o.id);
  if (newS.channelId && newS.channel) {
    start(member, newS.channel);
    info(`🔊 ${member.displayName} зашёл в #${newS.channel.name}`);
  } else if (o) {
    info(`🔇 ${member.displayName} вышел из войса (${Math.round((Date.now() - o.start) / 60000)} мин)`);
  }
}

/** При старте: закрыть «висящие» сессии временем последнего пульса и открыть текущие */
export function syncVoice(client) {
  const last = kv.get('voiceHeartbeat') || Date.now();
  db.prepare('UPDATE voice_sessions SET end = MAX(start, ?) WHERE end IS NULL').run(last);
  let n = 0;
  for (const g of client.guilds.cache.values()) {
    for (const vs of g.voiceStates.cache.values()) {
      if (!vs.channelId || vs.member?.user?.bot) continue;
      start(vs.member, vs.channel); n++;
    }
  }
  if (n) info(`Сейчас в войсе: ${n} чел.`);
  setInterval(() => kv.set('voiceHeartbeat', Date.now()), 60e3).unref();
}

const dur = (s) => (s.end || Date.now()) - s.start;
export const fmtDur = (ms) => {
  const h = Math.floor(ms / 3.6e6), m = Math.round((ms % 3.6e6) / 60000);
  return h ? `${h} ч ${m} мин` : `${m} мин`;
};

/** Кто сейчас в войсе */
export function voiceNow() {
  return db.prepare('SELECT * FROM voice_sessions WHERE end IS NULL ORDER BY channel_name, start').all()
    .map((s) => ({ userId: s.user_id, name: s.user_name, channel: s.channel_name, since: s.start }));
}

export function voiceStats(userId, days = 30) {
  const since = Date.now() - days * 864e5;
  const ss = db.prepare('SELECT * FROM voice_sessions WHERE user_id = ? AND (end IS NULL OR end > ?) ORDER BY start').all(userId, since);
  const total = ss.reduce((a, s) => a + dur(s), 0);
  const week = ss.filter((s) => (s.end || Date.now()) > Date.now() - 7 * 864e5).reduce((a, s) => a + dur(s), 0);
  const hours = new Array(24).fill(0);
  for (const s of ss) {
    for (let t = s.start; t < (s.end || Date.now()); t += 15 * 60e3) hours[new Date(t).getHours()] += 15;
  }
  const byChan = {};
  for (const s of ss) byChan[s.channel_name] = (byChan[s.channel_name] || 0) + dur(s);
  // с кем пересекался
  const mates = {};
  for (const s of ss) {
    const others = db.prepare(`SELECT * FROM voice_sessions WHERE channel_id = ? AND user_id != ?
      AND start < ? AND (end IS NULL OR end > ?)`).all(s.channel_id, userId, s.end || Date.now(), s.start);
    for (const o of others) {
      const ov = Math.min(s.end || Date.now(), o.end || Date.now()) - Math.max(s.start, o.start);
      if (ov > 0) mates[o.user_name] = (mates[o.user_name] || 0) + ov;
    }
  }
  return {
    sessions: ss.length, totalMs: total, weekMs: week,
    longestMs: ss.reduce((a, s) => Math.max(a, dur(s)), 0),
    avgMs: ss.length ? total / ss.length : 0,
    hours, // минуты по часам суток
    channels: Object.entries(byChan).sort((a, b) => b[1] - a[1]).map(([name, ms]) => ({ name, ms })),
    mates: Object.entries(mates).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, ms]) => ({ name, ms })),
    inVoice: !!ss.find((s) => !s.end),
  };
}

export function voiceLeaderboard(days = 7) {
  const since = Date.now() - days * 864e5;
  const rows = db.prepare('SELECT user_id, user_name, start, end FROM voice_sessions WHERE end IS NULL OR end > ?').all(since);
  const acc = {};
  for (const r of rows) {
    const ms = (r.end || Date.now()) - Math.max(r.start, since);
    (acc[r.user_id] ||= { userId: r.user_id, name: r.user_name, ms: 0, sessions: 0 });
    acc[r.user_id].ms += ms; acc[r.user_id].sessions++;
    acc[r.user_id].name = r.user_name;
  }
  return Object.values(acc).sort((a, b) => b.ms - a.ms);
}

/** Для промпта: кто сейчас в войсе и привычки собеседника */
export function voicePrompt(userId) {
  if (getSettings().voice?.enabled === false) return '';
  const now = voiceNow();
  const parts = [];
  if (now.length) {
    const byCh = {};
    for (const v of now) (byCh[v.channel] ||= []).push(v.name);
    parts.push('Сейчас в голосовых: ' + Object.entries(byCh).map(([c, n]) => `#${c}: ${n.join(', ')}`).join('; ') + '.');
  }
  const st = voiceStats(userId, 30);
  if (st.sessions >= 3) {
    const peak = st.hours.indexOf(Math.max(...st.hours));
    parts.push(`Собеседник за месяц провёл в войсе ${fmtDur(st.totalMs)} (${st.sessions} раз), чаще всего около ${peak}:00${st.mates[0] ? `, больше всего с ${st.mates[0].name}` : ''}.`);
  }
  return parts.length ? '\n' + parts.join(' ') : '';
}
