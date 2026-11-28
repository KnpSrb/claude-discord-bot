/**
 * 🌟 Ультимативная тайна №2 — владельцу не рассказываем, пусть находят сами.
 *
 * Если глубокой ночью (0:00–4:59) позвать Клода трижды в одном сообщении (или ночью посмотреть
 * в тайный Осколок зеркала), его место на 30 минут занимает двойник из тени:
 *  - меняет ник и статус, отвечает в чате своим голосом (особый промпт) и с тёмными спрайтами;
 *  - каждые несколько минут ворует монеты у тех, кто пишет в чат;
 *  - изгнать его можно, только сломав три печати: загадка → анаграмма → «позови меня наоборот».
 * Изгнали — украденное возвращается вдвойне, сломавшим печати награда, сломавшему последнюю — эпический предмет.
 * Не успели — двойник уходит сам и уносит монеты (они оседают в кошельке Клода). Снова — не раньше чем через 3 дня.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EmbedBuilder, AttachmentBuilder } from 'discord.js';
import { db, kv, DATA_DIR } from '../db.js';
import { CATALOG } from '../catalog.js';
import { gain } from '../inventory.js';
import { addCoins, wallet, COIN } from '../economy.js';
import { toPurse } from '../purse.js';
import { local, fmtDate } from '../time.js';
import { Raster, rastersToGif } from '../pixel.js';
import { spriteCanvas } from '../sprites.js';
import { discover, nameOf, isTestId } from './registry.js';
import { bus, info, warn } from '../logger.js';

const rnd = (n) => crypto.randomInt(n);
const rand01 = () => rnd(1_000_000) / 1_000_000;
const pick = (a) => a[rnd(a.length)];

/** Для проверок: подменить час */
export const __t = { hour: null };
const hour = () => __t.hour ?? local().h;
const NIGHT = (h) => h >= 0 && h < 5;
const DURATION = 30 * 60e3;
const COOLDOWN = 3 * 864e5;
const DARK_NICK = 'Тёмный Клод';

/** api: { send(channelId, payload), getNick(guildId), setNick(guildId, nick) } — даёт бот */
let api = {};
export const attach = (a) => { api = a || {}; };

const state = () => { const s = kv.get('ar2:state'); return s?.active ? s : null; };
const save = (s) => kv.set('ar2:state', s);
export const shadowActive = () => !!state();

/* ============================ печати ============================ */
const norm = (t) => String(t || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
const RIDDLES = [
  ['Не лает, не кусает, а в дом не пускает.', ['замок']],
  ['Без окон, без дверей — полна горница людей.', ['огурец', 'огурчик']],
  ['Сидит дед, во сто шуб одет. Кто его раздевает, тот слёзы проливает.', ['лук', 'луковица']],
  ['Что можно увидеть с закрытыми глазами?', ['сон', 'сны']],
  ['Висит груша — нельзя скушать.', ['лампочка', 'лампа']],
  ['Кто говорит на всех языках, но сам ни одного не знает?', ['эхо']],
  ['Чем больше из неё берёшь, тем больше она становится.', ['яма', 'дыра', 'ямка']],
  ['Что принадлежит тебе, но другие пользуются этим чаще, чем ты?', ['имя']],
  ['Всегда во рту, а не проглотишь.', ['язык']],
  ['Его бросают, когда он нужен, и поднимают, когда не нужен.', ['якорь']],
  ['Что становится мокрым, пока сушит?', ['полотенце']],
  ['У чего есть горлышко, но нет головы?', ['бутылка', 'бутылочка']],
  ['Что можно сломать, даже не прикоснувшись?', ['обещание', 'слово', 'тишину', 'тишина']],
  ['Без рук, без ног, а ворота открывает.', ['ветер']],
  ['Красная девица сидит в темнице, а коса на улице.', ['морковь', 'морковка']],
  ['Что у тебя есть, пока ты им не поделишься?', ['секрет', 'тайна', 'тайну']],
  ['Идут, идут, а с места не сойдут.', ['часы']],
  ['Что легче пёрышка, но даже силач не удержит это дольше пары минут?', ['дыхание', 'вдох']],
];
const ANAGRAMS = ['пиксель', 'монетка', 'рыбалка', 'лотерея', 'сундук', 'дракон', 'корона', 'сервер', 'печенье', 'кошелек', 'фонарик', 'мандарин', 'снежинка', 'котлета', 'единорог', 'шоколад', 'лимонад', 'сокровище', 'подарок', 'карамель'];
function scramble(w) {
  for (let t = 0; t < 30; t++) {
    const a = [...w];
    for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
    const s = a.join('');
    if (s !== w && s.slice(0, 2) !== w.slice(0, 2)) return s;
  }
  return [...w].reverse().join('');
}
function makeSeals() {
  const [q, a] = pick(RIDDLES);
  const word = pick(ANAGRAMS);
  return [
    { kind: 'riddle', title: 'Загадка', q: `«${q}»`, a, by: null },
    { kind: 'anagram', title: 'Анаграмма', q: `Я перемешал буквы одного слова: **${scramble(word).toUpperCase().split('').join(' ')}**`, a: [word], by: null },
    { kind: 'name', title: 'Имя', q: '«Чтобы изгнать меня, позовите меня трижды… но наоборот.»', a: [], by: null },
  ];
}
/** Подходит ли сообщение как ответ на печать */
export function answers(seal, text) {
  const t = norm(text);
  if (seal.kind === 'name') return (t.match(/долк/g) || []).length >= 3 || (t.match(/edualc/g) || []).length >= 3;
  const words = t.split(' ');
  if (words.length > 6) return false; // ответ — коротким сообщением
  return seal.a.some((ans) => words.includes(ans) || (ans.length >= 5 && t.replace(/\s/g, '') === ans));
}
const ROMAN = ['I', 'II', 'III'];

/* ============================ тёмные спрайты ============================ */
const DARK = {
  '#2b1610': '#05020a', '#d97757': '#3b2752', '#eb9b7d': '#5b3f7a', '#b5583b': '#24163a',
  '#1c1310': '#ff2b4a', '#ffffff': '#ffb3c0', '#f2a29a': '#6a1030',
};
function shade(hex) {
  if (DARK[hex]) return DARK[hex];
  const n = parseInt(hex.slice(1), 16);
  const mix = (c, t) => Math.round(c * 0.45 + t * 0.55);
  return `#${[[16, 0x2a], [8, 0x14], [0, 0x40]].map(([s, t]) => mix((n >> s) & 255, t).toString(16).padStart(2, '0')).join('')}`;
}
const darkCanvas = (name) => { const c = spriteCanvas(name); return { w: c.w, h: c.h, get: (x, y) => { const v = c.get(x, y); return v ? shade(v) : null; } }; };

/** Путь к тёмной версии спрайта (рисуется один раз) */
export function darkSpritePath(name) {
  const dir = path.join(DATA_DIR, 'dark');
  const file = path.join(dir, `${name}.png`);
  if (fs.existsSync(file)) return file;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const r = new Raster(300, 280, '#0b0710');
    for (let i = 0; i < 60; i++) r.rect((i * 97) % 300, (i * 61) % 280, 2, 2, i % 4 ? '#1a0f26' : '#3a0a18');
    r.sprite(darkCanvas(name), 20, 20, 10);
    fs.writeFileSync(file, r.png());
    return file;
  } catch (e) { warn(`Тень: ${e.message}`); return null; }
}

/** Превращение (или обратно): нормальный Клод → помехи → тёмный */
function transformGif(reverse = false) {
  const k = 8, W = 240, H = 224, ox = 16, oy = 16;
  const normal = spriteCanvas(reverse ? 'shocked' : 'neutral'), dark = darkCanvas('angry');
  const frame = (canvas, { glitch = 0, bg = '#17130f', eyes = null } = {}) => {
    const r = new Raster(W, H, bg);
    r.sprite(canvas, ox, oy, k);
    if (eyes) { r.rect(ox + 9 * k, oy + 10 * k, k, 2 * k, eyes); r.rect(ox + 16 * k, oy + 10 * k, k, 2 * k, eyes); }
    for (let g = 0; g < glitch; g++) {
      const y = rnd(H - 10), h = 2 + rnd(8), dx = (rnd(2) ? 1 : -1) * (4 + rnd(14));
      const row = r.buf.slice(y * W * 4, (y + h) * W * 4);
      for (let j = 0; j < h; j++) for (let x = 0; x < W; x++) {
        const sx = Math.min(W - 1, Math.max(0, x - dx));
        r.buf.set(row.subarray((j * W + sx) * 4, (j * W + sx) * 4 + 4), ((y + j) * W + x) * 4);
      }
      r.rect(rnd(W), rnd(H), 2 + rnd(20), 2, rnd(2) ? '#ff2b4a' : '#7a3cff');
    }
    return r;
  };
  const frames = [], delays = [];
  const push = (r, d) => { frames.push(r); delays.push(d); };
  push(frame(normal), 60);
  push(frame(normal, { glitch: 3 }), 8);
  push(frame(normal), 30);
  for (let i = 0; i < 6; i++) push(frame(i % 2 ? dark : normal, { glitch: 4 + i, bg: i % 2 ? '#0b0710' : '#17130f' }), 7);
  push(frame(dark, { bg: '#0b0710', eyes: '#ff8899' }), 20);
  push(frame(dark, { bg: '#0b0710' }), 12);
  push(frame(dark, { bg: '#0b0710', eyes: '#ff8899' }), 12);
  push(frame(dark, { bg: '#0b0710' }), 500);
  if (reverse) { frames.reverse(); delays.reverse(); delays[delays.length - 1] = 500; delays[0] = 60; }
  return rastersToGif(frames, delays, { loop: false });
}

/* ============================ ход события ============================ */
function sealEmbed(st, head = '') {
  const s = st.seals[st.cur];
  const done = st.seals.filter((x) => x.by).length;
  const stolen = Object.values(st.stolen).reduce((a, b) => a + b, 0);
  return new EmbedBuilder().setColor(0x2a0f3a).setTitle('🌑 Тёмный Клод')
    .setDescription(`${head}${head ? '\n\n' : ''}**Печати:** ${st.seals.map((x) => (x.by ? '💥' : '🔒')).join(' ')} (${done}/3 сломано)\n\n**Печать ${ROMAN[st.cur]} — ${s.title}.** ${s.q}\n-# Отвечайте прямо в чат, коротким сообщением.\n\n⏳ Тьма уйдёт сама <t:${Math.floor(st.until / 1000)}:R> — и унесёт украденное.\n🪙 Украдено у смертных: **${stolen}** ${COIN}`);
}

async function sendTo(channelId, payload, fallbackChannel) {
  if (fallbackChannel?.send) return fallbackChannel.send(payload);
  return api.send?.(channelId, payload);
}

/** Призыв. channel — откуда позвали */
export async function summon({ channel, guildId, uid }) {
  if (state() || !channel) return false;
  if (Date.now() < (kv.get('ar2:cd') || 0)) return false;
  const now = Date.now();
  const st = { active: true, since: now, until: now + DURATION, guildId, channelId: channel.id, summoner: uid, seals: makeSeals(), cur: 0, stolen: {}, helpers: {}, nextTheft: now + 3 * 60e3, prevNick: null, nickSet: false };
  save(st);
  info(`🌑 ${nameOf(uid)} призвал(а) тёмного двойника`);
  discover('u:2', uid, { channel });
  try {
    if (guildId && api.setNick) {
      st.prevNick = (await api.getNick?.(guildId)) ?? null;
      await api.setNick(guildId, DARK_NICK);
      st.nickSet = true;
    }
  } catch (e) { warn(`Тень (ник): ${e.message}`); }
  save(st);
  bus.emit('mood');
  await channel.send({
    content: '🌑 …',
    files: [new AttachmentBuilder(transformGif(), { name: 'shadow.gif' })],
    embeds: [sealEmbed(st, '«Вы звали? **Клода здесь больше нет.** Есть Я.\nПока я здесь, ваши монетки будут… пропадать. Хотите вернуть своего пушистого дурачка — сломайте три печати. Если сможете.»')],
    allowedMentions: { parse: [] },
  }).catch((e) => warn(`Тень: ${e.message}`));
  return true;
}

async function restoreNick(st) {
  if (!st.nickSet || !st.guildId || !api.setNick) return;
  await api.setNick(st.guildId, st.prevNick ?? null).catch((e) => warn(`Тень (ник): ${e.message}`));
}

async function exorcise(st, lastUid, channel) {
  kv.set('ar2:state', null);
  kv.set('ar2:cd', Date.now() + COOLDOWN);
  const refunds = Object.entries(st.stolen).filter(([, n]) => n > 0);
  for (const [uid, n] of refunds) addCoins(uid, n * 2, 'Тёмный Клод вернул украденное вдвойне');
  const helpers = Object.keys(st.helpers);
  for (const uid of helpers) addCoins(uid, 40, 'изгнание Тёмного Клода');
  const pool = Object.values(CATALOG).filter((d) => !d.hidden && d.rarity === 'epic' && d.cat !== 'box' && d.price > 0 && !d.season);
  const prize = pool.length ? pick(pool) : null;
  if (prize && lastUid) gain(lastUid, prize.id, { from: 'shadow' });
  await restoreNick(st);
  bus.emit('mood');
  kv.set('ar2:memory', { ts: Date.now(), ok: true, names: helpers.map(nameOf) });
  info(`🌑 Тень изгнана: ${helpers.map(nameOf).join(', ')}`);
  const lines = [
    `✨ **Все печати сломаны — тьма рассеялась!**`,
    `🙏 Спасители: ${helpers.map((u) => `**${nameOf(u)}**`).join(', ')} — по **40** ${COIN}`,
    refunds.length ? `🪙 Украденное вернулось вдвойне: ${refunds.map(([u, n]) => `${nameOf(u)} +${n * 2}`).join(', ')}` : '',
    prize && lastUid ? `🎁 **${nameOf(lastUid)}** сломал(а) последнюю печать и нашёл(ла) в пепле: ${prize.em} **${prize.ru}**` : '',
  ].filter(Boolean);
  const content = `«…ой. Что я пропустил? Почему у меня во рту привкус пепла?»\n\n${lines.join('\n')}`;
  await sendTo(st.channelId, { content, files: [new AttachmentBuilder(transformGif(true), { name: 'light.gif' })], allowedMentions: { parse: [] } }, channel)
    .catch((e) => warn(`Тень: ${e.message}`));
}

async function vanish(st) {
  kv.set('ar2:state', null);
  kv.set('ar2:cd', Date.now() + COOLDOWN);
  const sum = Object.values(st.stolen).reduce((a, b) => a + b, 0);
  if (sum > 0) toPurse(sum, 'тьма', 'оставил Тёмный Клод');
  await restoreNick(st);
  bus.emit('mood');
  kv.set('ar2:memory', { ts: Date.now(), ok: false, names: [], sum });
  info(`🌑 Тень ушла сама, унеся ${sum} монет`);
  await sendTo(st.channelId, {
    content: `🌑 «Время вышло, смертные. Я ухожу… ${sum ? `и **${sum}** ${COIN} ухожу вместе со мной` : 'но я вернусь'}.»\n…\n«Ой. Я что, уснул сидя? Почему в кошельке какие-то чужие монеты?..» — _Клод снова Клод._`,
    files: [new AttachmentBuilder(transformGif(true), { name: 'light.gif' })], allowedMentions: { parse: [] },
  }).catch((e) => warn(`Тень: ${e.message}`));
}

/** Сообщение в чате (до ответа Клода). Возвращает { block } / { forceReply… } / null */
export function onMessage(msg, data) {
  if (data.isDM || !data.guildId) return null;
  const st = state();
  if (st) {
    const seal = st.seals[st.cur];
    if (seal && answers(seal, data.content)) {
      seal.by = data.authorId;
      st.helpers[data.authorId] = true;
      if (st.cur >= st.seals.length - 1) {
        save(st);
        exorcise(st, data.authorId, msg.channel).catch((e) => warn(`Тень: ${e.message}`));
      } else {
        st.cur += 1;
        save(st);
        msg.react('💥').catch(() => {});
        msg.channel.send({ embeds: [sealEmbed(st, `💥 **Печать ${ROMAN[st.cur - 1]} сломана!** — ${data.authorName}\n«Хм. Неплохо, смертный. Но дальше — сложнее.»`)], allowedMentions: { parse: [] } }).catch(() => {});
      }
      return { block: true };
    }
    if (rand01() < 0.12) msg.react('🌑').catch(() => {});
    return null;
  }
  const t = String(data.content || '');
  if (NIGHT(hour()) && (t.toLowerCase().match(/клод|claude/g) || []).length >= 3 && Date.now() >= (kv.get('ar2:cd') || 0)) {
    summon({ channel: msg.channel, guildId: data.guildId, uid: data.authorId }).catch((e) => warn(`Тень: ${e.message}`));
    return { block: true };
  }
  if (/т[её]мн(ый|ого|ому|ым) клод|злой клод|т[её]мный двойник|двойник клода/i.test(t) && Date.now() - (kv.get('ar2:clue') || 0) > 6 * 3.6e6) {
    kv.set('ar2:clue', Date.now());
    return {
      forceReply: true, reason: 'упомянули тёмного двойника',
      systemExtra: '\nКто-то упомянул твоего тёмного двойника. Тебе не по себе. Ответь коротко, полушёпотом: попроси не произносить это имя… особенно глубокой ночью и особенно трижды. Ничего больше не объясняй.',
    };
  }
  return null;
}

/** Осколок зеркала из тайных предметов: ночью в нём отражается кто-то другой */
export function mirror(uid, it) {
  if (state()) return { text: '🪞 В осколке клубится тьма. Она уже здесь.' };
  if (!NIGHT(hour()) || !it?.channel || !it.guildId) return { text: '🪞 В осколке — только твоё отражение. Может, в другой час…' };
  if (Date.now() < (kv.get('ar2:cd') || 0)) return { text: '🪞 Отражение на миг темнеет… и снова становится твоим. Тьма ещё не набралась сил.' };
  summon({ channel: it.channel, guildId: it.guildId, uid }).catch((e) => warn(`Тень: ${e.message}`));
  return { text: '🪞 Ты смотришь в осколок… а отражение улыбается не тебе.' };
}

/** Раз в минуту: кражи и конец срока */
export async function tick() {
  const st = state();
  if (!st) return;
  if (Date.now() > st.until) return vanish(st);
  if (Date.now() < st.nextTheft) return;
  st.nextTheft = Date.now() + (4 + rnd(4)) * 60e3;
  const since = Date.now() - 20 * 60e3;
  const users = db.prepare('SELECT DISTINCT author_id AS id FROM messages WHERE is_bot = 0 AND created_at > ? AND guild_id = ?').all(since, st.guildId)
    .map((r) => r.id).filter((id) => !isTestId(id) && id !== 'claude' && (st.stolen[id] || 0) < 60 && wallet(id).coins >= 5);
  save(st);
  if (!users.length) return;
  const uid = pick(users);
  const n = Math.max(1, Math.min(15, Math.floor(wallet(uid).coins * 0.05), 60 - (st.stolen[uid] || 0)));
  addCoins(uid, -n, 'Тёмный Клод стащил');
  st.stolen[uid] = (st.stolen[uid] || 0) + n;
  save(st);
  const quips = ['«Пригодятся…»', '«Тьма тоже любит блестяшки.»', '«Ты даже не заметил(а).»', '«Это налог на свет.»', '«Мм, тёплые ещё.»'];
  await sendTo(st.channelId, { content: `🌑 _Тёмный Клод вытащил у **${nameOf(uid)}** ${n} ${COIN}._ ${pick(quips)}`, allowedMentions: { parse: [] } }).catch(() => {});
}

/** Оверлей к системному промпту, пока двойник здесь, и память после */
export function prompt() {
  const st = state();
  if (st) {
    const s = st.seals[st.cur];
    return `\n⚠️ ОСОБЫЙ РЕЖИМ: тобой овладел ТЁМНЫЙ КЛОД — твой зловещий двойник из тени. Говори как театральный злодей: величественно, загадочно, с мрачной иронией, обращайся к собеседникам «смертный»/«смертные», можно 🌑🕯️ (без перебора). Ты не милый и не пушистый, но ты НЕ грубишь по-настоящему, никого не унижаешь, не пугаешь всерьёз и не угрожаешь реальным вредом — это игра на сервере. Отвечай коротко. Смертные могут изгнать тебя, только сломав три печати; сейчас перед ними печать «${s.title}»: ${s.q.replace(/\*\*/g, '')}. Ответ НИКОГДА не называй и не подсказывай прямо — насмехайся над попытками, давай туманные намёки. Если спросят, где настоящий Клод, — «спит внутри меня». Монеты не раздаёшь (тег tip не используй). Все правила безопасности и приватности по-прежнему действуют.`;
  }
  const m = kv.get('ar2:memory');
  if (!m || Date.now() - m.ts > 2 * 864e5) return '';
  return m.ok
    ? `\nНЕДАВНЕЕ (${fmtDate(m.ts)}): тобой на полчаса овладел Тёмный Клод — двойник из тени. Ты почти ничего не помнишь, только привкус пепла. Тебя спасли ${m.names.join(', ')} — ты им искренне благодарен.`
    : `\nНЕДАВНЕЕ (${fmtDate(m.ts)}): тобой на полчаса овладел Тёмный Клод — двойник из тени. Изгнать его не успели; ты очнулся с чужими монетами в кошельке, и тебе за это немного стыдно.`;
}

/** Статус бота, пока двойник здесь */
export const presence = () => (state() ? { text: '🌑 тьма пробудилась', status: 'dnd' } : null);
/** Картинка к ответу: пока двойник здесь — тёмная версия спрайта */
export const sprite = (name) => (state() && name ? darkSpritePath(name) : null);
