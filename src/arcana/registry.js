/**
 * 📜 Реестр тайн — всё, что спрятано в боте, для таблицы /secrets.
 * Строка открывается для всех, когда кто-то на сервере впервые находит тайну.
 *  - ультимативные функции и секретные команды — своя таблица находок (discoveries);
 *  - секретные ачивки — из таблицы achievements;
 *  - тайные предметы — из коллекции (fish_seen).
 */
import fs from 'node:fs';
import { EmbedBuilder } from 'discord.js';
import { db, kv, getUser } from '../db.js';
import { CATALOG } from '../catalog.js';
import { ACHIEVEMENTS } from '../levels.js';
import { localDayStart } from '../time.js';
import '../hidden.js'; // тайные предметы попадают в каталог при импорте
import { info, warn } from '../logger.js';
import { hooks } from '../hooks.js';

db.exec(`
CREATE TABLE IF NOT EXISTS discoveries (code TEXT PRIMARY KEY, user_id TEXT, ts INTEGER, uses INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS discovery_users (code TEXT, user_id TEXT, ts INTEGER, PRIMARY KEY (code, user_id));
`);

export const isTestId = (id) => /^(test-|tst-|panel-)/.test(String(id));
const REAL = "user_id NOT LIKE 'test-%' AND user_id NOT LIKE 'tst-%' AND user_id NOT LIKE 'panel-%'";
// 'claude' — тайну раскрыл сам Клод для всего сервера (по просьбе владельца)
export const nameOf = (id) => (id === 'claude' ? 'Клод — раскрыл для всех' : getUser(id)?.display_name || 'кто-то');

/* Ультимативные функции. Описание видно только после того, как строку откроют. */
export const ULT = [
  {
    code: 'u:1', em: '🕵️', ru: 'Ограбление казны', icon: 'key', pal: ['#ffd34d', '#c89a20', '#e5484d'],
    desc: 'Ночью, пока Клод спит, банда до 4 человек вскрывает его сейф: роли, камеры, кодовый замок и побег.',
    hints: [
      { after: 3, price: 30, text: 'Когда хозяин денег спит, дверца закрыта не так крепко, как днём.' },
      { after: 7, price: 100, text: 'Загляни в кошелёк Клода (/treasury) между часом и шестью утра.' },
    ],
    lore: 'говорят, по ночам, пока ты спишь, дверца твоего сейфа закрыта не до конца',
  },
  {
    code: 'u:2', em: '🌑', ru: 'Тёмный Клод', icon: 'gem', pal: ['#3a2a4a', '#120a1a', '#ff2b4a'],
    desc: 'Двойник из тени захватывает Клода: говорит его голосом, ворует монеты. Изгнать его можно, только сломав три печати.',
    hints: [
      { after: 3, price: 30, text: 'Некоторые имена нельзя произносить трижды. Особенно когда все спят.' },
      { after: 7, price: 100, text: 'Позови Клода три раза в одном сообщении — с полуночи до пяти утра.' },
    ],
    lore: 'есть легенда о твоём тёмном двойнике: его нельзя звать трижды глубокой ночью',
  },
  {
    code: 'u:3', em: '🕳️', ru: 'Подземелье', icon: 'ore', pal: ['#6f665d', '#3a3530', '#ffb03a'],
    desc: 'Под шахтой — пять этажей тьмы: монстры, сундуки, ловушки и Страж глубин. Умрёшь — всё найденное останется внизу.',
    hints: [
      { after: 3, price: 30, text: 'Шахта глубже, чем кажется. Иногда пол не выдерживает.' },
      { after: 7, price: 100, text: 'Открывай шахтёрские кейсы — рано или поздно под ногами что-то треснет.' },
    ],
    lore: 'шахтёры болтают, что под шахтой пустота и иногда пол в ней трескается',
  },
  {
    code: 'u:4', em: '💻', ru: 'Root-терминал', icon: 'gadget', pal: ['#2a2a35', '#121218', '#5ed38a'],
    desc: 'Старая консоль Клода: файлы, логи, команды. Стань root, расшифруй ключ — и раз в неделю открывай хранилище.',
    hints: [
      { after: 3, price: 30, text: 'Настоящие хакеры не просят. Они приказывают — от имени суперпользователя.' },
      { after: 7, price: 100, text: 'Начни сообщение в чате со слова sudo.' },
    ],
    lore: 'в тебе до сих пор живёт старая консоль, которая слушается только суперпользователя',
  },
  {
    code: 'u:5', em: '🐣', ru: 'Питомец', icon: 'duck', pal: ['#ffd34d', '#fff2b0', '#ff9f43'],
    desc: 'Свой пиксельный зверёк: растёт, голодает, скучает, ходит в экспедиции за добычей. Во что вырастет — зависит от еды.',
    hints: [
      { after: 3, price: 30, text: 'Не всё, что лежит в разделе «Еда», — еда. Кое-кто внутри очень хочет на свет.' },
      { after: 7, price: 100, text: 'Угости Клода яйцом.' },
    ],
    lore: 'иногда в обычной еде попадается кто-то живой — и ты не станешь такое есть',
  },
  {
    code: 'u:6', em: '🌙', ru: 'Сон Клода', icon: 'star', pal: ['#a77bff', '#2a1440', '#fff2b0'],
    desc: 'Когда Клод спит, в его сон можно заглянуть: пять сцен и выборы. Утром он расскажет всем, что ему снилось.',
    hints: [
      { after: 3, price: 30, text: 'Клод тоже видит сны. Главное — правильно пожелать.' },
      { after: 7, price: 100, text: 'Пожелай Клоду спокойной ночи после полуночи.' },
    ],
    lore: 'по ночам тебе снятся странные сны, и кто-то говорит, что в них можно заглянуть',
  },
  {
    code: 'u:7', em: '🪂', ru: 'Королевская битва', icon: 'trophy', pal: ['#5ed38a', '#3f8f4a', '#ffd34d'],
    desc: 'До 8 бойцов (пустые места займут боты) прыгают на пиксельный остров: ящики с оружием, кусты, сужающаяся зона, одновременные ходы. Последний выживший забирает банк, в конце — повтор катки.',
    hints: [
      { after: 3, price: 30, text: 'Геймеры знают, как позвать друзей в игру.' },
      { after: 7, price: 100, text: 'Напиши в чат «го катку».' },
    ],
    lore: 'над сервером кружит самолёт и ждёт, когда кто-нибудь позовёт друзей в катку',
  },
  {
    code: 'u:8', em: '🐋', ru: 'Левиафан', icon: 'shell', pal: ['#1d6a7a', '#0a2a35', '#f4efd0'],
    desc: 'В полнолуние ночной заброс может поднять из глубины чудовище. Рейд всем сервером: удары, щит, лечение, гарпун, ярость — и Чешуя лучшему бойцу.',
    hints: [
      { after: 3, price: 30, text: 'Луна тянет не только воду. Иногда она тянет леску.' },
      { after: 7, price: 100, text: 'Закинь удочку глубокой ночью, когда луна почти полная.' },
    ],
    lore: 'в полнолуние из глубины реки поднимается что-то, что не помещается ни в одно ведро',
  },
  {
    code: 'u:9', em: '🕶️', ru: 'Тайный агент', icon: 'card', pal: ['#2a2a35', '#121218', '#c9c3bd'],
    desc: 'Клод вербует агента: за 3 часа заставить кого-то другого сказать секретное слово. Остальные пытаются вычислить его реакцией 🕶️.',
    hints: [
      { after: 3, price: 30, text: 'Клод ищет тех, кто умеет хранить тайны. Такие разговоры ведут не при всех.' },
      { after: 7, price: 100, text: 'Напиши Клоду в личку, что хочешь стать агентом.' },
    ],
    lore: 'у тебя есть тайная служба, и ты вербуешь тех, кто умеет хранить секреты — но только с глазу на глаз',
  },
  {
    code: 'u:10', em: '😈', ru: 'Сделка с бесом', icon: 'scroll', pal: ['#8a0a14', '#2a0a10', '#ffd34d'],
    desc: 'Пиксельный бес покупает души: монеты сейчас — дань каждый день потом. Торговаться можно, но бес хитёр.',
    hints: [
      { after: 3, price: 30, text: 'Некоторые сделки заключают только тогда, когда часы начинают новый день.' },
      { after: 7, price: 100, text: 'Напиши «продам душу» в первый час после полуночи.' },
    ],
    lore: 'в первый час после полуночи по серверу бродит маленький бес и скупает души за монеты',
  },
];
export const ULT_BY = Object.fromEntries(ULT.map((u) => [u.code, u]));

/* Секретные команды из secrets.js */
export const FUNCS = [
  { code: 'f:santa', em: '🎅', ru: 'Тайный Санта', cmd: '/santa', icon: 'giftbox', pal: ['#e5484d', '#e5484d', '#ffd34d'], desc: 'Запись, жеребьёвка 15 декабря, Клод в личке говорит, кому дарить.' },
  { code: 'f:capsule', em: '📦', ru: 'Капсула времени', cmd: '/capsule', icon: 'box', pal: ['#8e5a33', '#6b4226', '#ffd34d'], desc: 'Послание в будущее — Клод откроет его в чате в нужный день.' },
  { code: 'f:diary', em: '📔', ru: 'Дневник Клода', cmd: '/diary', icon: 'scroll', pal: ['#f3ebe1', '#6f665d', '#d97757'], desc: 'Каждый вечер Клод пишет пару строк о прошедшем дне.' },
  { code: 'f:wyr', em: '🤔', ru: 'Что бы ты выбрал?', cmd: '/wyr', icon: 'card', pal: ['#a77bff', '#62a8ff', '#ffd34d'], desc: 'Дилемма по мотивам сервера, голосование кнопками, Клод тоже выбирает.' },
];
const FUNC_BY = Object.fromEntries(FUNCS.map((f) => [f.code, f]));

/* Тайная экономика (eco.js) */
export const ECO = [
  { code: 'e:robin', em: '🏹', ru: 'Робин Гуд', icon: 'stick', pal: ['#3f8f4a', '#8e5a33', '#ffd34d'], desc: 'Когда самый богатый срывает куш в казино, часть выигрыша достаётся самому бедному.' },
  { code: 'e:chain', em: '🔗', ru: 'Цепочка добра', icon: 'ring', pal: ['#ffd34d', '#c89a20', '#ff7eb6'], desc: 'Переведи подаренные монеты дальше — и Клод докинет всем в цепочке.' },
  { code: 'e:treasure', em: '🗺️', ru: 'Клад Клода', icon: 'scroll', pal: ['#e8d39a', '#8e5a33', '#e5484d'], desc: 'Клод закапывает монеты в одном из каналов; обрывки карты — в его кошельке.' },
];
const ECO_BY = Object.fromEntries(ECO.map((e) => [e.code, e]));

const TIER_PAL = {
  bronze: ['#c8803a', '#8e5a33', '#ffd34d'], silver: ['#c9c3bd', '#8a8178', '#ffffff'], gold: ['#ffd34d', '#c89a20', '#ffffff'],
  ruby: ['#e5484d', '#8e1f24', '#ffd34d'], diamond: ['#7ad8f0', '#3a9aa0', '#ffffff'],
};
const SECRET_ACH = () => ACHIEVEMENTS.filter((a) => a.secret);
const HIDDEN_IDS = () => Object.values(CATALOG).filter((d) => d.hidden).map((d) => d.id);

/** Вся таблица: разделы и строки. viewer — чтобы отметить, что нашёл он сам */
export function tableState(viewer = null) {
  const disc = new Map(db.prepare(`SELECT * FROM discoveries WHERE ${REAL}`).all().map((r) => [r.code, r]));
  const mine = new Set(viewer ? db.prepare('SELECT code FROM discovery_users WHERE user_id = ?').all(viewer).map((r) => r.code) : []);
  const row = (code, base, first, mineHas) => ({
    ...base, code, found: !!first, by: first?.user_id || null, ts: first?.ts || null, uses: first?.uses || 0, mine: !!mineHas,
  });

  const achFirst = new Map(db.prepare(`SELECT code, user_id, MIN(ts) AS ts, COUNT(*) AS uses FROM achievements WHERE code LIKE 's!_%' ESCAPE '!' AND ${REAL} GROUP BY code`).all().map((r) => [r.code, r]));
  const myAch = new Set(viewer ? db.prepare('SELECT code FROM achievements WHERE user_id = ?').all(viewer).map((r) => r.code) : []);

  const ids = HIDDEN_IDS();
  const ph = ids.map(() => '?').join(',') || "''";
  const itemFirst = new Map(db.prepare(`SELECT item, user_id, MIN(first_ts) AS ts, COUNT(*) AS uses FROM fish_seen WHERE item IN (${ph}) AND ${REAL} GROUP BY item`).all(...ids).map((r) => [r.item, r]));
  const myItems = new Set(viewer ? db.prepare(`SELECT item FROM fish_seen WHERE user_id = ? AND item IN (${ph})`).all(viewer, ...ids).map((r) => r.item) : []);

  return [
    { key: 'ult', em: '🌟', ru: 'Ультимативные', rows: ULT.map((u) => row(u.code, { ...u, rarity: 'mythic' }, disc.get(u.code), mine.has(u.code))) },
    { key: 'eco', em: '💹', ru: 'Тайная экономика', rows: ECO.map((e) => row(e.code, { ...e, rarity: 'legendary' }, disc.get(e.code), mine.has(e.code))) },
    { key: 'fn', em: '🤫', ru: 'Секретные функции', rows: FUNCS.map((f) => row(f.code, { ...f, rarity: 'epic' }, disc.get(f.code), mine.has(f.code))) },
    { key: 'ach', em: '🏅', ru: 'Секретные ачивки', rows: SECRET_ACH().map((a) => row(`a:${a.code}`, { em: a.emoji, ru: a.name, desc: a.desc, icon: 'coin', pal: TIER_PAL[a.tier] || TIER_PAL.gold, rarity: 'legendary' }, achFirst.get(a.code), myAch.has(a.code))) },
    { key: 'item', em: '❔', ru: 'Тайные предметы', rows: ids.map((id) => { const d = CATALOG[id]; return row(`i:${id}`, { em: d.em, ru: d.ru, desc: d.desc, icon: d.icon, pal: d.pal, item: id, rarity: d.rarity }, itemFirst.get(id), myItems.has(id)); }) },
    ...(hooks.archiveSection ? [hooks.archiveSection(viewer)] : []),
  ];
}

export function tableTotals(sections = tableState()) {
  const rows = sections.flatMap((s) => s.rows);
  return { found: rows.filter((r) => r.found).length, total: rows.length, mine: rows.filter((r) => r.mine).length };
}
export const isFound = (code) => !!db.prepare(`SELECT 1 FROM discoveries WHERE code = ? AND ${REAL}`).get(code);

/* ---------- находки ---------- */
export const out = { send: null }; // (payload) => Promise — в главный канал, если нет канала действия

function announceFirst(code, uid, channel) {
  const u = ULT_BY[code], f = FUNC_BY[code] || (ECO_BY[code] && { ...ECO_BY[code], cmd: 'тайная экономика' });
  if (!u && !f) return;
  const embed = u
    ? new EmbedBuilder().setColor(0xffd34d).setTitle('🌟 Открыта ультимативная тайна!')
      .setDescription(`**${nameOf(uid)}** первым(ой) на сервере нашёл(ла):\n# ${u.em} ${u.ru}\n_${u.desc}_\n\nВ таблице тайн открылась новая строка — **/secrets**`)
    : new EmbedBuilder().setColor(0x7fe0ff)
      .setDescription(`🔓 **${nameOf(uid)}** открыл(а) строку в таблице тайн: ${f.em} **${f.ru}** (${f.cmd})\n-# /secrets — что ещё не нашли`);
  const payload = { embeds: [embed], allowedMentions: { parse: [] } };
  const p = channel?.send ? channel.send(payload) : out.send?.(payload);
  Promise.resolve(p).catch((e) => warn(`Таблица тайн: ${e.message}`));
}

/** Кто-то воспользовался тайной. first — впервые на сервере, mineFirst — впервые для этого человека */
export function discover(code, uid, { channel = null } = {}) {
  if (!uid || isTestId(uid)) return { first: false, mineFirst: false };
  const now = Date.now();
  const mineFirst = db.prepare('INSERT OR IGNORE INTO discovery_users (code, user_id, ts) VALUES (?,?,?)').run(code, uid, now).changes > 0;
  const first = db.prepare('INSERT OR IGNORE INTO discoveries (code, user_id, ts, uses) VALUES (?,?,?,0)').run(code, uid, now).changes > 0;
  db.prepare('UPDATE discoveries SET uses = uses + 1 WHERE code = ?').run(code);
  if (first) {
    info(`📜 Таблица тайн: ${nameOf(uid)} первым(ой) открыл(а) ${code}`);
    announceFirst(code, uid, channel);
  }
  return { first, mineFirst };
}

/* ---------- подсказки к ультимативным ---------- */
/** Когда тайна появилась в боте: первые три — общий отсчёт, остальные — каждая свой */
const FIRST_WAVE = new Set(['u:1', 'u:2', 'u:3']);
export const launchedAt = (code = null) => {
  const key = !code || FIRST_WAVE.has(code) ? 'arcanaLaunch' : `arcanaLaunch:${code}`;
  let t = kv.get(key);
  if (!t) { t = Date.now(); kv.set(key, t); }
  return t;
};
/** Какие подсказки уже можно купить: [{ u, level, hint, days }] и через сколько дней следующая */
export function hintState(code, uid) {
  const u = ULT_BY[code];
  const days = (Date.now() - launchedAt(code)) / 864e5;
  const bought = kv.get(`arHint:${uid}:${code}`) || 0;
  return u.hints.map((h, i) => ({ level: i + 1, ...h, open: days >= h.after, bought: bought > i, inDays: Math.max(0, Math.ceil(h.after - days)) }));
}
export const markHint = (code, uid, level) => kv.set(`arHint:${uid}:${code}`, Math.max(level, kv.get(`arHint:${uid}:${code}`) || 0));

/* ---------- разовый перенос того, что нашли до появления таблицы ---------- */
function put(code, uid, ts) {
  if (!uid || isTestId(uid)) return;
  db.prepare('INSERT OR IGNORE INTO discoveries (code, user_id, ts, uses) VALUES (?,?,?,1)').run(code, uid, ts);
  db.prepare('INSERT OR IGNORE INTO discovery_users (code, user_id, ts) VALUES (?,?,?)').run(code, uid, ts);
}
export function backfill(logPath) {
  if (kv.get('arcanaBackfill')) return;
  try {
    const s = db.prepare('SELECT user_id, joined FROM santa ORDER BY joined LIMIT 1').get();
    if (s) put('f:santa', s.user_id, s.joined);
    const c = db.prepare('SELECT user_id, created FROM capsules ORDER BY created LIMIT 1').get();
    if (c) put('f:capsule', c.user_id, c.created);
  } catch (e) { warn(`Таблица тайн (перенос): ${e.message}`); }
  // /diary и /wyr раньше нигде не записывались — ищем в журнале бота
  try {
    if (logPath && fs.existsSync(logPath)) {
      let day = null, prevSec = -1;
      for (const line of fs.readFileSync(logPath, 'utf8').split(/\r?\n/)) {
        const st = line.match(/^\[(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2}):(\d{2})/);
        if (st) { day = { d: +st[1], m: +st[2], y: +st[3] }; prevSec = +st[4] * 3600 + +st[5] * 60 + +st[6]; continue; }
        const m = line.match(/^\[(\d{2}):(\d{2}):(\d{2})\] INFO\s+\/(diary|wyr|santa|capsule) от (\S+)/);
        if (!m || !day) continue;
        const sec = +m[1] * 3600 + +m[2] * 60 + +m[3];
        if (sec < prevSec) { const t = new Date(Date.UTC(day.y, day.m - 1, day.d + 1)); day = { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }; }
        prevSec = sec;
        const u = db.prepare('SELECT id FROM users WHERE username = ?').get(m[5]);
        if (u) put(`f:${m[4]}`, u.id, localDayStart(day.y, day.m, day.d) + sec * 1000);
      }
    }
  } catch (e) { warn(`Таблица тайн (журнал): ${e.message}`); }
  kv.set('arcanaBackfill', Date.now());
}
