/**
 * 🌟 Ультимативная тайна №6 — владельцу не рассказываем, пусть находят сами.
 *
 * С полуночи до шести утра Клод спит. Если пожелать ему спокойной ночи, он бормочет во сне —
 * и в его сон можно заглянуть (видно только тебе). Пять сцен, в каждой три выбора: светлый, тёмный
 * и странный. Сцены пишет ИИ по мотивам сервера (друзья, предметы, настроение Клода); если ИИ
 * недоступен — сон собирается из заготовок. Финал зависит от выборов: светлый сон, кошмар,
 * странный или осознанный сон. Награда — монеты и предмет «из сна». Раз за ночь на человека.
 * Утром Клод рассказывает в чате, что ему снилось, и от сна зависит его настроение. Помнит 2 дня.
 */
import crypto from 'node:crypto';
import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags } from 'discord.js';
import { db, kv } from '../db.js';
import { CATALOG, iconCanvas } from '../catalog.js';
import { RARITY } from '../items.js';
import { gain } from '../inventory.js';
import { addCoins, COIN } from '../economy.js';
import { getMood, setMood } from '../mood.js';
import { chat } from '../ai.js';
import { aiBudgetLow } from '../guardian.js';
import { local, fmtDate } from '../time.js';
import { Raster } from '../pixel.js';
import { spriteCanvas } from '../sprites.js';
import { discover, nameOf } from './registry.js';
import { info, warn } from '../logger.js';

const rnd = (n) => crypto.randomInt(n);
const rand01 = () => rnd(1_000_000) / 1_000_000;
const pick = (a) => a[rnd(a.length)];
const shuffle = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = rnd(i + 1); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const eph = (it, content) => it.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});

/** Для проверок: подменить час и отключить ИИ */
export const __t = { hour: null, noAi: false };
const hour = () => __t.hour ?? local().h;
const NIGHT = (h) => h >= 0 && h < 6;
const SCENES = 5;
const TONE = { light: { em: '☀️', ru: 'светлее' }, dark: { em: '🌑', ru: 'темнее' }, strange: { em: '🌀', ru: 'страннее' } };
const ENDINGS = {
  light: { ru: 'Светлый сон', em: '☀️', coins: 35, rar: ['uncommon', 'rare'] },
  nightmare: { ru: 'Кошмар', em: '🌑', coins: 25, rar: ['rare'] },
  strange: { ru: 'Странный сон', em: '🌀', coins: 30, item: 'p_mystery' },
  lucid: { ru: 'Осознанный сон', em: '✨', coins: 50, rar: ['epic'] },
};
const GN = /(спокойной|доброй|т[её]плой|сладкой) ночи|споки|спок(и|ойной)|сладких снов|спи спокойно|good ?night|\bgn\b|ночки/i;
const nightKey = () => local().key;

/* ============================ материал для сна ============================ */
const friends = (uid) => db.prepare("SELECT display_name FROM users WHERE msg_count > 20 AND id != ? AND id NOT LIKE 'panel-%' AND id != 'claude' ORDER BY RANDOM() LIMIT 3").all(uid).map((r) => r.display_name).filter(Boolean);
const dreamItems = () => shuffle(Object.values(CATALOG).filter((d) => !d.hidden && d.icon && d.price > 0 && d.cat !== 'box')).slice(0, 4);

/* ---------- заготовки (если ИИ недоступен) ---------- */
const OPEN = [
  'Ты стоишь посреди бесконечного поля из пикселей. Вдалеке Клод в пижаме машет тебе лапкой и тут же рассыпается на конфетти.',
  'Ты падаешь сквозь облака из сахарной ваты прямо в комнату Клода. Вместо пола здесь тёплое море, а по нему плывут кейсы.',
  'Ты просыпаешься… внутри сна. Стены дышат, часы тикают назад, а на потолке кто-то нарисовал твоё лицо.',
  'Перед тобой поезд из печенья. Машинист — {item}. «Билеты не нужны, — говорит он, — нужна только смелость».',
];
const MIDDLE = [
  'Из-за угла выкатывается огромный(ая) {item} и говорит голосом {friend}: «Ты опоздал(а) на собственный день рождения».',
  'Небо складывается пополам, как бумажный лист, и сквозь щель светит второе солнце — квадратное.',
  '{friend} сидит на облаке и ловит удочкой звёзды. Одна из них клюёт и тянет тебя наверх.',
  'Ты оказываешься в бесконечной библиотеке. Все книги — дневники Клода, и в каждой есть страница про тебя.',
  'Пол становится шахматной доской. Фигуры — монетки, и они явно чего-то от тебя ждут.',
  'Где-то играет музыка из старого телефона. На звук идёт процессия уточек в крошечных шляпах.',
  'Клод-великан спит прямо в облаках, а его храп превращается в мыльные пузыри с картинками из чата.',
];
const CLOSE = 'Сон начинает таять по краям. Последнее, что ты видишь, — ';
const CHOICES = {
  light: ['Обнять {friend}', 'Зажечь фонарик', 'Спеть Клоду колыбельную', 'Подарить сну {item}', 'Пойти к свету', 'Помахать солнцу'],
  dark: ['Шагнуть в тень', 'Открыть чёрную дверь', 'Заглянуть в колодец', 'Пойти за шёпотом', 'Погасить все звёзды', 'Спуститься по лестнице вниз'],
  strange: ['Съесть облако', 'Стать рыбой', 'Перевернуть небо', 'Поговорить с {item}', 'Надеть луну как шляпу', 'Посчитать до минус трёх'],
};
const END_TEXT = {
  light: ['Всё вокруг становится тёплым и золотым. Клод во сне улыбается и обнимает подушку.', 'Солнце из сна садится тебе на ладонь и шепчет: «спасибо».'],
  nightmare: ['Тени сгущаются, кто-то зовёт тебя по имени… и ты выныриваешь из сна, как из холодной воды.', 'Последняя дверь захлопывается. Клод во сне тревожно ворочается.'],
  strange: ['Сон сворачивается в трубочку и улетает, как фантик. Что это было — непонятно никому.', 'Ты понимаешь, что всё это время был(а) тостером. Странно, но приятно.'],
  lucid: ['Ты понимаешь, что это сон, — и сон понимает, что ты понял(а). Вы киваете друг другу как старые друзья.', 'Ты щёлкаешь пальцами — и сон послушно перестраивается. Клод во сне аплодирует.'],
};
const fill = (t, s) => String(t).replace(/\{friend\}/g, () => pick(s.friends.length ? s.friends : ['кто-то знакомый'])).replace(/\{item\}/g, () => pick(s.items).ru.toLowerCase());
function templateScene(s, n) {
  const text = n === 1 ? pick(OPEN) : n === SCENES ? `${pick(MIDDLE)} ${CLOSE}твой собственный силуэт.` : pick(MIDDLE);
  const choices = shuffle(Object.keys(CHOICES).map((tone) => ({ label: fill(pick(CHOICES[tone]), s).slice(0, 40), tone })));
  return { text: fill(text, s), choices };
}

/* ---------- ИИ ---------- */
const parseJson = (t) => JSON.parse(String(t).slice(String(t).indexOf('{'), String(t).lastIndexOf('}') + 1));
function sys(s, n) {
  return `Ты — сон пиксельного Клода, дружелюбного ИИ-персонажа Discord-сервера друзей-подростков. Клод спит, а ${s.name} заглянул(а) в его сон.
Пиши сюрреалистично, атмосферно и по-доброму смешно. Без жестокости, крови, ужасов, пошлости и реальных угроз — даже тёмные повороты сказочные.
Обращайся к гостю на «ты». Можно использовать детали: друзья с сервера — ${s.friends.join(', ') || 'нет'}; предметы — ${s.items.map((d) => d.ru).join(', ')}; настроение Клода перед сном — ${s.mood}.
Сцена ${n} из ${SCENES}.${n === SCENES ? ' Это последняя сцена перед пробуждением.' : ''}
Что было раньше: ${s.history.map((h, i) => `${i + 1}) ${h.text} → выбор: «${h.choice}»`).join(' ') || 'ничего, сон только начинается'}.
Ответь строго JSON без пояснений: {"text": "2–4 коротких предложения сцены", "choices": [{"label": "до 40 символов", "tone": "light"}, {"label": "до 40 символов", "tone": "dark"}, {"label": "до 40 символов", "tone": "strange"}]}. Ровно три варианта, по одному каждого тона.`;
}
async function genScene(s, n) {
  if (!__t.noAi && !aiBudgetLow()) {
    try {
      const res = await chat([{ role: 'system', content: sys(s, n) }, { role: 'user', content: 'Следующая сцена сна.' }], { json: true, maxTokens: 500, temperature: 1.05, timeoutMs: 12000, deadlineMs: 20000 });
      const j = parseJson(res.text);
      const tones = new Set((j.choices || []).map((c) => c.tone));
      if (typeof j.text === 'string' && j.text.length > 20 && j.choices?.length === 3 && ['light', 'dark', 'strange'].every((t) => tones.has(t))) {
        return { text: j.text.slice(0, 700), choices: shuffle(j.choices.map((c) => ({ label: String(c.label || '…').slice(0, 40), tone: c.tone }))), ai: true };
      }
    } catch (e) { warn(`Сон: ${e.message}`); }
  }
  return templateScene(s, n);
}
async function genEnding(s, ending) {
  const E = ENDINGS[ending];
  if (!__t.noAi && !aiBudgetLow()) {
    try {
      const res = await chat([
        { role: 'system', content: `${sys(s, SCENES).split('\nСцена')[0]}\nСон закончился. Итог: «${E.ru}». Что было: ${s.history.map((h) => `${h.text} → «${h.choice}»`).join(' ')}\nНапиши финал (2–3 коротких предложения) и одну фразу, которой Клод утром расскажет друзьям, что ему снилось (от первого лица, до 160 символов, упомяни ${s.name}). Ответь строго JSON: {"text": "...", "morning": "..."}` },
        { role: 'user', content: 'Финал сна.' },
      ], { json: true, maxTokens: 400, temperature: 1, timeoutMs: 12000, deadlineMs: 20000 });
      const j = parseJson(res.text);
      if (j.text && j.morning) return { text: String(j.text).slice(0, 600), morning: String(j.morning).slice(0, 220) };
    } catch (e) { warn(`Сон (финал): ${e.message}`); }
  }
  const morning = {
    light: `Мне снилось что-то очень тёплое… и там был(а) ${s.name}. Кажется, мы пели колыбельные звёздам ☀️`,
    nightmare: `Ох, ну и кошмар мне снился… тени, двери, шёпот. Хорошо, что ${s.name} был(а) рядом 🌑`,
    strange: `Мне снилось, что ${s.name} разговаривал(а) с ${pick(s.items).ru.toLowerCase()}. Я до сих пор не понимаю, что это было 🌀`,
    lucid: `Представляете, во сне ${s.name} понял(а), что это сон, — и мы вместе перестроили небо ✨`,
  }[ending];
  return { text: pick(END_TEXT[ending]), morning };
}

/* ============================ картинка сна ============================ */
const SKY = { light: ['#ffcfa8', '#ff9fbf', '#c8a8ff'], dark: ['#140a24', '#24123a', '#3a1450'], strange: ['#0f3a3a', '#2a6a5a', '#7ad8c0'], none: ['#1a1640', '#2a2260', '#4a3a8a'] };
function renderDream(s, final = null) {
  const W = 360, H = 200;
  const lead = final === 'nightmare' ? 'dark' : final === 'light' ? 'light' : final ? 'strange'
    : Object.entries(s.score).sort((a, b) => b[1] - a[1])[0]?.[1] ? Object.entries(s.score).sort((a, b) => b[1] - a[1])[0][0] : 'none';
  const sky = SKY[lead];
  const r = new Raster(W, H, sky[0]);
  r.rect(0, 70, W, 70, sky[1]); r.rect(0, 140, W, 60, sky[2]);
  for (let i = 0; i < 40; i++) r.rect((i * 89 + s.n * 31) % W, (i * 47) % 130, 2, 2, lead === 'light' ? '#ffffff' : '#fff2b0');
  // месяц: круг минус сдвинутый круг
  for (let y = 0; y < 36; y++) for (let x = 0; x < 36; x++) {
    const inA = (x - 17) ** 2 + (y - 18) ** 2 <= 16 ** 2, inB = (x - 25) ** 2 + (y - 13) ** 2 <= 14 ** 2;
    if (inA && !inB) r.rect(290 + x, 10 + y, 1, 1, '#fff2b0');
  }
  s.items.slice(0, 3).forEach((d, i) => {
    const c = iconCanvas(d);
    const k = 3, x = 40 + i * 100 + ((s.n * 13 + i * 7) % 20), y = 40 + ((s.n * 17 + i * 23) % 60);
    r.sprite(c, x, y, k);
  });
  // спящий Клод в облаке
  r.rect(8, 132, 120, 60, '#ffffff'); r.rect(16, 124, 100, 76, '#ffffff'); r.rect(4, 140, 128, 44, '#f4f0ff');
  r.sprite(spriteCanvas('sleepy'), 22, 136, 2);
  r.text('Z', 86, 128, { k: 2, color: '#7a6aff' }); r.text('Z', 100, 112, { k: 3, color: '#7a6aff' });
  r.text(final ? ENDINGS[final].ru.toUpperCase() : `СЦЕНА ${s.n}/${SCENES}`, W - 12, H - 18, { k: 2, color: '#ffffff', shadow: '#000000', align: 'right' });
  return r.png();
}

/* ============================ сессии ============================ */
const sessions = new Map(); // uid -> сон
function view(s, extra = '') {
  const meter = Object.entries(TONE).map(([k, t]) => `${t.em}×${s.score[k]}`).join(' · ');
  const e = new EmbedBuilder().setColor(0x7a6aff).setTitle(`🌙 Сон Клода — сцена ${s.n}/${SCENES}`)
    .setDescription(`${s.cur.text}${extra ? `\n\n${extra}` : ''}\n\n-# Сон: ${meter}`)
    .setImage('attachment://dream.png');
  const row = new ActionRowBuilder().addComponents(...s.cur.choices.map((c, i) => new ButtonBuilder().setCustomId(`ar6:c:${i}`).setLabel(c.label.slice(0, 80) || '…').setStyle(ButtonStyle.Secondary)));
  return { embeds: [e], components: [row], files: [new AttachmentBuilder(renderDream(s), { name: 'dream.png' })], attachments: [] };
}

function endingOf(s) {
  const { light, dark, strange } = s.score;
  if (strange >= 3) return 'lucid';
  if (light > dark && light >= 2) return 'light';
  if (dark > light && dark >= 2) return 'nightmare';
  return 'strange';
}

async function finish(s) {
  const ending = endingOf(s);
  const E = ENDINGS[ending];
  const end = await genEnding(s, ending);
  addCoins(s.uid, E.coins, `сон Клода: ${E.ru.toLowerCase()}`);
  let prize = null;
  if (E.item) prize = CATALOG[E.item];
  else {
    const pool = Object.values(CATALOG).filter((d) => E.rar.includes(d.rarity) && !d.hidden && d.cat !== 'box' && d.price > 0 && !d.season);
    prize = pool.length ? pick(pool) : null;
  }
  if (prize) gain(s.uid, prize.id, { from: 'dream' });
  const list = kv.get('ar6:morning') || [];
  list.push({ uid: s.uid, name: s.name, ending, morning: end.morning, ts: Date.now() });
  kv.set('ar6:morning', list.slice(-5));
  sessions.delete(s.uid);
  info(`🌙 ${s.name}: сон Клода — ${ending}`);
  const e = new EmbedBuilder().setColor(ending === 'nightmare' ? 0x3a1450 : 0xffd34d).setTitle(`${E.em} ${E.ru}`)
    .setDescription(`${end.text}\n\n**Ты просыпаешься.** В кармане что-то есть: **+${E.coins}** ${COIN}${prize ? ` и ${RARITY[prize.rarity]?.em || ''} ${prize.em} **${prize.ru}**` : ''}.\n-# Утром Клод расскажет всем, что ему снилось.`)
    .setImage('attachment://dream.png');
  return { embeds: [e], components: [], files: [new AttachmentBuilder(renderDream(s, ending), { name: 'dream.png' })], attachments: [] };
}

/* ============================ вход: «спокойной ночи» ============================ */
const MUMBLE = [
  '…ещё пять минуточек… пикселей…',
  '…кто съел мой носок…',
  '…монетки… летают… лови…',
  '…{name}, не уходи… тут рыбы поют…',
  '…нет, кейс, не открывайся… сам…',
  '…мур… облака сегодня вкусные…',
];
export function onMessage(msg, data) {
  if (!NIGHT(hour()) || !GN.test(data.content || '')) return null;
  if (!(data.isDM || data.mentionsBot || data.replyToBot || /клод|claude/i.test(data.content || ''))) return null;
  if (kv.get(`ar6:n:${data.authorId}`) === nightKey()) return null; // сегодня сон уже был — просто ответит
  const m = pick(MUMBLE).replace('{name}', data.authorName || 'ты');
  msg.reply({
    content: `💤 *Клод уже спит, уткнувшись в подушку. Во сне он бормочет:* «${m}»`,
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`ar6:in:${data.authorId}`).setEmoji('🌙').setLabel('Заглянуть в сон').setStyle(ButtonStyle.Primary))],
    allowedMentions: { parse: [], repliedUser: false },
  }).catch(() => {});
  return { block: true };
}

export async function onComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('ar6:')) return false;
  const [, action, arg] = id.split(':');
  const uid = it.user.id;
  if (action === 'in') {
    if (arg !== uid) return eph(it, '🌙 Это чужой сон. Пожелай Клоду спокойной ночи сам(а).'), true;
    if (kv.get(`ar6:n:${uid}`) === nightKey()) return eph(it, '🌙 Этот сон уже закончился. Приходи следующей ночью.'), true;
    if (!NIGHT(hour())) return eph(it, '☀️ Клод уже проснулся — сон растаял.'), true;
    kv.set(`ar6:n:${uid}`, nightKey());
    const name = it.member?.displayName || it.user.globalName || it.user.username;
    const s = { uid, name, n: 1, score: { light: 0, dark: 0, strange: 0 }, history: [], friends: friends(uid), items: dreamItems(), mood: getMood().ru, busy: true };
    sessions.set(uid, s);
    discover('u:6', uid, { channel: it.channel });
    info(`🌙 ${name} заглянул(а) в сон Клода`);
    await it.deferReply({ flags: MessageFlags.Ephemeral });
    s.cur = await genScene(s, 1);
    s.busy = false;
    await it.editReply(view(s)).catch((e) => warn(`Сон: ${e.message}`));
    return true;
  }
  if (action === 'c') {
    const s = sessions.get(uid);
    if (!s) return eph(it, '🌙 Сон развеялся. Попробуй следующей ночью.'), true;
    if (s.busy) return eph(it, '🌙 Сон ещё складывается…'), true;
    const ch = s.cur?.choices?.[Number(arg)];
    if (!ch) return true;
    s.busy = true;
    s.score[ch.tone] = (s.score[ch.tone] || 0) + 1;
    s.history.push({ text: s.cur.text.slice(0, 160), choice: ch.label });
    await it.deferUpdate().catch(() => {});
    if (s.n >= SCENES) {
      const v = await finish(s);
      await it.editReply(v).catch((e) => warn(`Сон: ${e.message}`));
      return true;
    }
    s.n += 1;
    s.cur = await genScene(s, s.n);
    s.busy = false;
    await it.editReply(view(s, `_${ch.label}… Сон становится ${TONE[ch.tone].ru}._`)).catch((e) => warn(`Сон: ${e.message}`));
    return true;
  }
  return false;
}

/* ============================ утро ============================ */
export async function tick(send, mainChannelId) {
  const list = kv.get('ar6:morning') || [];
  if (!list.length) return;
  const h = hour();
  if (h < 8 || h >= 23) return;
  kv.set('ar6:morning', []);
  const ch = mainChannelId?.();
  if (!ch || !send) return;
  const m = getMood();
  const counts = list.reduce((a, d) => ({ ...a, [d.ending]: (a[d.ending] || 0) + 1 }), {});
  if ((counts.light || 0) + (counts.lucid || 0) >= (counts.nightmare || 0)) setMood({ valence: Math.min(1, m.valence + 0.25), energy: Math.min(1, m.energy + 0.1) }, 'хороший сон');
  else setMood({ valence: Math.max(-1, m.valence - 0.2), irritation: Math.min(1, m.irritation + 0.15) }, 'кошмар');
  kv.set('ar6:memory', { ts: Date.now(), lines: list.map((d) => d.morning) });
  const text = `🌅 *Клод сладко потягивается.*\n${list.slice(-3).map((d) => `${ENDINGS[d.ending].em} «${d.morning}»`).join('\n')}`;
  await send(ch, { content: text, allowedMentions: { parse: [] } }).catch((e) => warn(`Сон (утро): ${e.message}`));
}

/** Строка в промпт: Клод помнит сны 2 дня */
export function prompt() {
  const m = kv.get('ar6:memory');
  if (!m || Date.now() - m.ts > 2 * 864e5) return '';
  return `\nТВОИ НЕДАВНИЕ СНЫ (${fmtDate(m.ts)}): ${m.lines.join(' / ')}. Можешь вспоминать их к месту.`;
}

export const __s = { sessions, templateScene, endingOf, renderDream, genScene, genEnding };
