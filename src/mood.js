/**
 * Движок настроения.
 * Состояние — 4 оси:
 *   valence     -1..1  радость/грусть
 *   energy       0..1  бодрость
 *   irritation   0..1  раздражение
 *   sociability  0..1  желание общаться
 * Динамика:
 *   - экспоненциальный возврат к базовому темпераменту (период полураспада настраивается);
 *   - суточный ритм энергии (пик ~15:00, спад ~03:00 по часовому поясу);
 *   - скука при долгой тишине (падает радость, растёт желание поболтать);
 *   - шум Орнштейна–Уленбека, чтобы настроение «жило»;
 *   - события-сообщения с насыщением (чем ближе к краю, тем слабее эффект),
 *     вес зависит от отношения к автору и того, обращались ли к боту;
 *   - флуд (много сообщений в минуту) раздражает уставшего бота.
 */
import { db, kv } from './db.js';
import { getSettings } from './settings.js';
import { bus, info } from './logger.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const gauss = () => {
  let u = 0, v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

export const MOODS = {
  excited:  { ru: 'в восторге',     emoji: '🤩', prompt: 'Ты в восторге и полон энергии: отвечаешь живо, с восклицаниями, легко заражаешь всех весельем.' },
  happy:    { ru: 'весёлый',        emoji: '😊', prompt: 'У тебя хорошее настроение: дружелюбно шутишь, охотно болтаешь.' },
  cool:     { ru: 'расслабленный',  emoji: '😎', prompt: 'Ты расслаблен и уверен в себе: отвечаешь спокойно, с лёгкой иронией.' },
  neutral:  { ru: 'спокойный',      emoji: '🙂', prompt: 'Настроение ровное: отвечаешь по делу, иногда шутишь.' },
  bored:    { ru: 'скучающий',      emoji: '😑', prompt: 'Тебе скучно: можешь лениво отвечать, предлагать сменить тему или придумать движ.' },
  sleepy:   { ru: 'сонный',         emoji: '😴', prompt: 'Ты сонный: отвечаешь коротко и вяло, можешь зевать (*зевает*), иногда путаешься.' },
  sad:      { ru: 'грустный',       emoji: '😢', prompt: 'Тебе грустно: отвечаешь тише, меньше шутишь, можешь пожаловаться, но остаёшься добрым.' },
  angry:    { ru: 'раздражённый',   emoji: '😠', prompt: 'Ты раздражён: отвечаешь коротко и язвительно, огрызаешься, но без настоящих оскорблений и мата в адрес людей.' },
};

let state = kv.get('mood', null) || {
  valence: 0.35, energy: 0.6, irritation: 0, sociability: 0.6,
  updatedAt: Date.now(), lastInteraction: Date.now(),
  locked: false, reason: 'запуск',
};
let lastLabel = null;
let lastLogTs = 0;
const recentMsgTimes = [];

function localHour(tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: 'numeric', hour12: false, timeZone: tz })
      .formatToParts(new Date());
    const h = Number(parts.find((p) => p.type === 'hour').value) % 24;
    const m = Number(parts.find((p) => p.type === 'minute').value);
    return h + m / 60;
  } catch { return new Date().getHours(); }
}

export function circadian(tz) {
  const h = localHour(tz);
  return 0.55 + 0.45 * Math.cos((2 * Math.PI * (h - 15)) / 24); // 0.1 ночью .. 1.0 днём
}

/** Активный слот расписания настроения (from ≤ час < to; через полночь — from > to) */
export function scheduleSlot(p = getSettings().personality) {
  const h = localHour(p.timezone);
  return (p.schedule || []).find((s) => (s.from <= s.to ? h >= s.from && h < s.to : h >= s.from || h < s.to)) || null;
}

function tick(now = Date.now()) {
  const p = getSettings().personality;
  const dtMin = (now - state.updatedAt) / 60000;
  if (dtMin <= 0) return;
  state.updatedAt = now;
  if (state.locked) return;

  const k = Math.pow(0.5, dtMin / Math.max(1, p.halfLifeMin));
  const idleH = (now - state.lastInteraction) / 3.6e6;
  const boredom = clamp((idleH - 1) / 6, 0, 1);

  const slot = scheduleSlot(p);
  const vT = clamp(p.baseValence - 0.25 * boredom + (slot?.valence || 0), -1, 1);
  const eT = clamp((p.circadian ? clamp(p.baseEnergy * (0.35 + 0.75 * circadian(p.timezone)), 0.05, 1) : p.baseEnergy) + (slot?.energy || 0), 0.03, 1);
  const sT = 0.55 + 0.35 * boredom;

  state.valence = vT + (state.valence - vT) * k;
  state.energy = eT + (state.energy - eT) * k;
  state.sociability = sT + (state.sociability - sT) * k;
  state.irritation *= Math.pow(k, 1.5);

  const n = 0.015 * Math.sqrt(Math.min(dtMin, 60)) * p.volatility;
  state.valence = clamp(state.valence + gauss() * n, -1, 1);
  state.energy = clamp(state.energy + gauss() * n * 0.7, 0, 1);
}

export function labelOf(s = state) {
  if (s.irritation > 0.5) return 'angry';
  if (s.energy < 0.22) return 'sleepy';
  if (s.valence < -0.4) return 'sad';
  if (s.valence > 0.55 && s.energy > 0.7) return 'excited';
  if (s.valence > 0.4) return 'happy';
  if (s.valence > 0.15 && s.energy > 0.45) return 'cool';
  if (s.valence < -0.1 && s.energy < 0.5) return 'bored';
  return 'neutral';
}

function persist(reason) {
  if (reason) state.reason = reason;
  kv.set('mood', state);
  const label = labelOf();
  const now = Date.now();
  if (label !== lastLabel || now - lastLogTs > 120000) {
    db.prepare('INSERT INTO mood_log (ts, valence, energy, irritation, sociability, label, reason) VALUES (?,?,?,?,?,?,?)')
      .run(now, state.valence, state.energy, state.irritation, state.sociability, label, state.reason ?? '');
    lastLogTs = now;
    if (lastLabel && label !== lastLabel) info(`Настроение: ${MOODS[lastLabel].ru} → ${MOODS[label].ru} (${state.reason})`);
    lastLabel = label;
  }
  bus.emit('mood', getMood());
}

export function getMood() {
  tick();
  const label = labelOf();
  const intensity = clamp(Math.max(Math.abs(state.valence), state.irritation, Math.abs(state.energy - 0.5) * 2) , 0, 1);
  return { ...state, label, ...MOODS[label], intensity, slot: scheduleSlot()?.name || null };
}

/** Влияние входящего сообщения на настроение */
export function applyMessage(sent, { affinity = 0, toBot = false, author = '' } = {}) {
  tick();
  const now = Date.now();
  state.lastInteraction = now;
  if (state.locked) return persist();

  const p = getSettings().personality;
  const w = p.volatility * (toBot ? 1 : 0.35);
  const s = sent.score;

  if (s > 0) state.valence += 0.22 * w * s * (1 + 0.5 * Math.max(affinity, 0)) * (1 - state.valence) / 1.5;
  else if (s < 0) state.valence += 0.22 * w * s * (1 + 0.4 * Math.abs(affinity)) * (1 + state.valence) / 1.5;

  state.energy += w * (0.03 + 0.08 * sent.arousal) * (1 - state.energy);
  state.sociability = clamp(state.sociability + 0.05 * w * s - 0.01, 0, 1);

  if (sent.insult && toBot) {
    state.irritation += 0.32 * w * (1 - state.irritation);
    state.valence -= 0.08 * w;
  }
  if (s > 0.3 && toBot) state.irritation *= 0.8;

  // флуд
  recentMsgTimes.push(now);
  while (recentMsgTimes.length && now - recentMsgTimes[0] > 60000) recentMsgTimes.shift();
  if (recentMsgTimes.length > 15) state.irritation += 0.02 * (1 - state.energy);

  state.valence = clamp(state.valence, -1, 1);
  state.energy = clamp(state.energy, 0, 1);
  state.irritation = clamp(state.irritation, 0, 1);

  let reason = `сообщение от ${author}`;
  if (sent.insult && toBot) reason = `${author} нагрубил`;
  else if (s > 0.3 && toBot) reason = `${author} сказал приятное`;
  else if (s < -0.3) reason = `негатив от ${author}`;
  persist(reason);
}

export function setMood(patch, reason = 'изменено в панели') {
  tick();
  for (const k of ['valence', 'energy', 'irritation', 'sociability']) {
    if (typeof patch[k] === 'number') state[k] = clamp(patch[k], k === 'valence' ? -1 : 0, 1);
  }
  if (typeof patch.locked === 'boolean') state.locked = patch.locked;
  persist(reason);
  return getMood();
}

export function moodTick() { tick(); persist(); }

export function moodHistory(sinceMs = 24 * 3.6e6) {
  return db.prepare('SELECT * FROM mood_log WHERE ts > ? ORDER BY ts').all(Date.now() - sinceMs);
}

export function pruneMoodLog() {
  db.prepare('DELETE FROM mood_log WHERE ts < ?').run(Date.now() - 14 * 24 * 3.6e6);
}

/** Текстовое описание для системного промпта */
export function moodPrompt() {
  const m = getMood();
  const pct = (x) => Math.round(x * 100);
  return `Твоё текущее настроение: ${m.ru} ${m.emoji}. ${m.prompt}
(радость ${pct((m.valence + 1) / 2)}%, энергия ${pct(m.energy)}%, раздражение ${pct(m.irritation)}%, желание общаться ${pct(m.sociability)}%. Последняя причина изменения: ${m.reason}.)
Пусть настроение естественно окрашивает ответы, но не объявляй его без повода.`;
}
