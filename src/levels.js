/**
 * Уровни и ачивки.
 * XP: 15 + до 10 за длину сообщения, но не чаще раза в 30 секунд (антифлуд).
 * Уровень n требует 50·n·(n+1) XP: 1 → 100, 2 → 300, 5 → 1500, 10 → 5500.
 */
import fs from 'node:fs';
import path from 'node:path';
import { db, getUser } from './db.js';
import { getSettings } from './settings.js';
import { encodePNG } from './png.js';
import { SPRITE_DIR } from './sprites.js';
import { info } from './logger.js';

db.exec(`
CREATE TABLE IF NOT EXISTS levels (user_id TEXT PRIMARY KEY, xp INTEGER DEFAULT 0, level INTEGER DEFAULT 0, last_xp_at INTEGER DEFAULT 0, msgs_since_check INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS achievements (user_id TEXT, code TEXT, ts INTEGER, PRIMARY KEY (user_id, code));
CREATE TABLE IF NOT EXISTS counters (user_id TEXT, key TEXT, value INTEGER DEFAULT 0, PRIMARY KEY (user_id, key));
`);

export const xpFor = (n) => 50 * n * (n + 1);
export const levelOf = (xp) => { let n = 0; while (xp >= xpFor(n + 1)) n++; return n; };
const gain = (content = '') => 15 + Math.min(10, Math.floor(content.length / 20));

export const TIERS = {
  bronze: { ru: 'бронза', color: '#c98a4b', dark: '#7a4a1e' },
  silver: { ru: 'серебро', color: '#c9d1d9', dark: '#6b7480' },
  gold: { ru: 'золото', color: '#ffd34d', dark: '#9a7110' },
  ruby: { ru: 'рубин', color: '#e5484d', dark: '#7d1a1f' },
  diamond: { ru: 'алмаз', color: '#7fe0ff', dark: '#2b7a99' },
};
export const tierForLevel = (l) => (l >= 15 ? 'diamond' : l >= 10 ? 'ruby' : l >= 6 ? 'gold' : l >= 3 ? 'silver' : 'bronze');

export const ACHIEVEMENTS = [
  { code: 'first', emoji: '👣', name: 'Первые шаги', desc: 'Первое сообщение в чате', tier: 'bronze', test: (s) => s.msgs >= 1 },
  { code: 'talk100', emoji: '💬', name: 'Болтун', desc: '100 сообщений', tier: 'silver', test: (s) => s.msgs >= 100 },
  { code: 'talk1000', emoji: '👑', name: 'Легенда чата', desc: '1000 сообщений', tier: 'gold', test: (s) => s.msgs >= 1000 },
  { code: 'owl', emoji: '🦉', name: 'Сова', desc: '20 сообщений с 0 до 5 утра', tier: 'silver', test: (s) => s.night >= 20 },
  { code: 'bird', emoji: '🐦', name: 'Жаворонок', desc: '10 сообщений с 5 до 8 утра', tier: 'bronze', test: (s) => s.morning >= 10 },
  { code: 'memes', emoji: '🖼️', name: 'Мемолог', desc: '30 картинок и вложений', tier: 'silver', test: (s) => s.attach >= 30 },
  { code: 'marathon', emoji: '🏃', name: 'Марафонец', desc: '100 сообщений за один день', tier: 'ruby', test: (s) => s.bestDay >= 100 },
  { code: 'friend', emoji: '🧡', name: 'Друг Клода', desc: 'Клод считает тебя другом', tier: 'gold', test: (s) => s.affinity >= 0.45 },
  { code: 'enemy', emoji: '💢', name: 'Заклятый враг', desc: 'Довёл Клода', tier: 'ruby', test: (s) => s.affinity <= -0.4 },
  { code: 'quiz5', emoji: '🧠', name: 'Знаток', desc: '5 правильных ответов в /quiz', tier: 'gold', test: (s) => s.quiz >= 5 },
  { code: 'lvl5', emoji: '⭐', name: 'Завсегдатай', desc: 'Уровень 5', tier: 'silver', test: (s) => s.level >= 5 },
  { code: 'lvl10', emoji: '🎖️', name: 'Ветеран', desc: 'Уровень 10', tier: 'diamond', test: (s) => s.level >= 10 },
  // секретные — выдаются отдельно (secrets.js), в общих списках не показываются, пока не получены
  { code: 's_witch', emoji: '🕒', name: 'Ведьмин час', desc: 'Написал ровно в 3:33 ночи', tier: 'ruby', secret: true, test: () => false },
  { code: 's_love', emoji: '💌', name: 'Признание', desc: 'Признался Клоду в любви', tier: 'gold', secret: true, test: () => false },
  { code: 's_konami', emoji: '🎮', name: 'Код Конами', desc: '↑↑↓↓←→←→BA', tier: 'diamond', secret: true, test: () => false },
  { code: 's_bday', emoji: '🎂', name: 'Именинник', desc: 'Написал в чат в свой день рождения', tier: 'gold', secret: true, test: () => false },
  { code: 's_rich', emoji: '💰', name: 'Пиксельный олигарх', desc: 'Накопил 1000 монет', tier: 'gold', secret: true, test: () => false },
  { code: 's_duel', emoji: '⚔️', name: 'Дуэлянт', desc: '5 побед в дуэлях', tier: 'ruby', secret: true, test: () => false },
  { code: 's_wordle1', emoji: '🍀', name: 'С первого раза', desc: 'Угадал слово дня с первой попытки', tier: 'diamond', secret: true, test: () => false },
  { code: 's_thanks', emoji: '🙏', name: 'Вежливость', desc: 'Сказал Клоду «спасибо» 20 раз', tier: 'silver', secret: true, test: () => false },
];
const ACH = Object.fromEntries(ACHIEVEMENTS.map((a) => [a.code, a]));

function tzOffsetHours() {
  try {
    const tz = getSettings().personality.timezone;
    const d = new Date();
    const local = new Date(d.toLocaleString('en-US', { timeZone: tz }));
    const utc = new Date(d.toLocaleString('en-US', { timeZone: 'UTC' }));
    return Math.round((local - utc) / 3.6e6);
  } catch { return 3; }
}

export function counter(userId, key) {
  return db.prepare('SELECT value FROM counters WHERE user_id = ? AND key = ?').get(userId, key)?.value || 0;
}
export function bump(userId, key, n = 1) {
  db.prepare('INSERT INTO counters (user_id, key, value) VALUES (?,?,?) ON CONFLICT(user_id, key) DO UPDATE SET value = value + excluded.value').run(userId, key, n);
}

function statsFor(userId) {
  const off = tzOffsetHours() * 3600;
  const row = db.prepare(`SELECT COUNT(*) AS msgs,
      SUM(CASE WHEN content LIKE '%[вложение:%' THEN 1 ELSE 0 END) AS attach,
      SUM(CASE WHEN CAST(strftime('%H', created_at / 1000 + ?, 'unixepoch') AS INTEGER) < 5 THEN 1 ELSE 0 END) AS night,
      SUM(CASE WHEN CAST(strftime('%H', created_at / 1000 + ?, 'unixepoch') AS INTEGER) BETWEEN 5 AND 7 THEN 1 ELSE 0 END) AS morning
    FROM messages WHERE author_id = ? AND is_bot = 0`).get(off, off, userId);
  const bestDay = db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE author_id = ? AND is_bot = 0
    GROUP BY date(created_at / 1000 + ?, 'unixepoch') ORDER BY n DESC LIMIT 1`).get(userId, off)?.n || 0;
  const lv = getLevel(userId);
  return { ...row, bestDay, affinity: getUser(userId)?.affinity || 0, quiz: counter(userId, 'quiz_correct'), level: lv.level };
}

export function getLevel(userId) {
  return db.prepare('SELECT * FROM levels WHERE user_id = ?').get(userId) || { user_id: userId, xp: 0, level: 0, last_xp_at: 0, msgs_since_check: 0 };
}

export function userAchievements(userId) {
  return db.prepare('SELECT * FROM achievements WHERE user_id = ? ORDER BY ts').all(userId).map((r) => ({ ...ACH[r.code], ts: r.ts })).filter((a) => a.code);
}

/** Проверить ачивки; вернуть новые */
export function checkAchievements(userId, ts = Date.now()) {
  const have = new Set(db.prepare('SELECT code FROM achievements WHERE user_id = ?').all(userId).map((r) => r.code));
  const s = statsFor(userId);
  const fresh = [];
  for (const a of ACHIEVEMENTS) {
    if (have.has(a.code) || !a.test(s)) continue;
    db.prepare('INSERT OR IGNORE INTO achievements (user_id, code, ts) VALUES (?,?,?)').run(userId, a.code, ts);
    fresh.push(a);
  }
  return fresh;
}

/** Начислить XP за сообщение. Возвращает {levelUp, achievements} */
export function onMessage(userId, content, ts = Date.now()) {
  if (getSettings().levels?.enabled === false || userId.startsWith('panel-')) return { achievements: [] };
  const lv = getLevel(userId);
  let { xp, level } = lv;
  let levelUp = null;
  if (ts - lv.last_xp_at >= 30000) {
    xp += gain(content);
    const nl = levelOf(xp);
    if (nl > level) levelUp = nl;
    level = nl;
  }
  const check = lv.msgs_since_check + 1 >= 10 || levelUp || lv.xp === 0;
  db.prepare(`INSERT INTO levels (user_id, xp, level, last_xp_at, msgs_since_check) VALUES (?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET xp = excluded.xp, level = excluded.level, last_xp_at = excluded.last_xp_at, msgs_since_check = excluded.msgs_since_check`)
    .run(userId, xp, level, ts - lv.last_xp_at >= 30000 ? ts : lv.last_xp_at, check ? 0 : lv.msgs_since_check + 1);
  return { levelUp, level, xp, achievements: check ? checkAchievements(userId, ts) : [] };
}

/** Пересчитать XP и ачивки по всей истории (без объявлений) */
export function recomputeFromHistory() {
  const rows = db.prepare("SELECT author_id, content, created_at FROM messages WHERE is_bot = 0 AND author_id NOT LIKE 'panel-%' ORDER BY created_at").all();
  const acc = new Map();
  for (const r of rows) {
    const a = acc.get(r.author_id) || { xp: 0, last: 0 };
    if (r.created_at - a.last >= 30000) { a.xp += gain(r.content); a.last = r.created_at; }
    acc.set(r.author_id, a);
  }
  const up = db.prepare(`INSERT INTO levels (user_id, xp, level, last_xp_at, msgs_since_check) VALUES (?,?,?,?,0)
    ON CONFLICT(user_id) DO UPDATE SET xp = MAX(levels.xp, excluded.xp), level = MAX(levels.level, excluded.level), last_xp_at = MAX(levels.last_xp_at, excluded.last_xp_at)`);
  for (const [id, a] of acc) { up.run(id, a.xp, levelOf(a.xp), a.last); checkAchievements(id, a.last); }
  info(`Уровни пересчитаны по истории: ${acc.size} человек`);
}

export function leaderboard(limit = 10) {
  return db.prepare(`SELECT l.*, u.display_name, u.username FROM levels l JOIN users u ON u.id = l.user_id
    WHERE u.ignored = 0 ORDER BY l.xp DESC LIMIT ?`).all(limit);
}

/* ---------- пиксельные значки-щиты ---------- */
const SHIELD = [
  '..##########..',
  '.#oooooooooo#.',
  '#oo########oo#',
  '#o#cccccccc#o#',
  '#o#cccssccc#o#',
  '#o#ccsssscc#o#',
  '#o#cssssssc#o#',
  '#o#ccsssscc#o#',
  '#o#csccccsc#o#',
  '.#o#cccccc#o#.',
  '..#o#cccc#o#..',
  '...#o#cc#o#...',
  '....#o##o#....',
  '.....####.....',
];
export const badgePath = (tier) => path.join(SPRITE_DIR, `badge-${tier}.png`);

export function generateBadges() {
  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const k = 8, w = 14 * k, h = 14 * k;
  for (const [tier, t] of Object.entries(TIERS)) {
    const buf = new Uint8Array(w * h * 4);
    const map = { '#': '#1c1310', o: t.dark, c: t.color, s: '#ffffff' };
    SHIELD.forEach((row, y) => [...row].forEach((ch, x) => {
      if (!map[ch]) return;
      const [r, g, b] = hex(map[ch]);
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) buf.set([r, g, b, 255], ((y * k + j) * w + x * k + i) * 4);
    }));
    fs.writeFileSync(badgePath(tier), encodePNG(w, h, buf));
  }
}

/** Добавить/снять XP (дуэли, награды). Возвращает новый уровень */
export function addXp(userId, delta) {
  const lv = getLevel(userId);
  const xp = Math.max(0, lv.xp + delta);
  db.prepare(`INSERT INTO levels (user_id, xp, level, last_xp_at, msgs_since_check) VALUES (?,?,?,?,0)
    ON CONFLICT(user_id) DO UPDATE SET xp = excluded.xp, level = excluded.level`).run(userId, xp, levelOf(xp), lv.last_xp_at);
  return { xp, level: levelOf(xp), before: lv.level };
}
