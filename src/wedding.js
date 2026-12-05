/**
 * 💍 Свадьба Клода — шуточная и милая, как в играх.
 *  Клод может сам сделать предложение тому, к кому очень тепло относится (в разговоре — меткой
 *  [[propose:да]], когда момент правда романтичный). Предложение публичное: картинка с кольцом,
 *  речь от Клода и кнопки «Да» / «Нет» — нажать может только тот, кому предлагают. Ответить можно 24 часа.
 *  «Да» → свадьба: клятвы Клода, гости жмут «Поздравить» (по 3 монеты из кошелька Клода первым 15).
 *  «Нет» → Клод грустит, но держится; снова предложить этому человеку можно через 2 недели.
 *  Клод «женат» только на одном. /marriage — статус и развод (развестись может супруг(а)).
 *  Тех, кто включил /dnd или попросил без романтики, Клод не зовёт замуж.
 *  Семейные сюжеты (ревность к предмету, сериал-треугольник по согласию) — drama.js.
 */
import {
  SlashCommandBuilder, EmbedBuilder, MessageFlags, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
} from 'discord.js';
import { db, kv, getUser, userFacts } from './db.js';
import { addCoins, COIN } from './economy.js';
import { purse, fromPurse, purseCfg } from './purse.js';
import { setMood, getMood } from './mood.js';
import { spriteCanvas } from './sprites.js';
import { Raster } from './pixel.js';
import { chat } from './ai.js';
import { getSettings } from './settings.js';
import { hooks } from './hooks.js';
import { info, warn } from './logger.js';

const ANSWER_MS = 24 * 3.6e6, REFUSE_COOLDOWN = 14 * 864e5, DIVORCE_COOLDOWN = 30 * 864e5;
const GUEST_COINS = 3, GUEST_MAX = 15;
const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const spouse = () => kv.get('wed:spouse');
export const getSpouse = spouse;
const pending = () => kv.get('wed:proposal');
const days = (ts) => Math.max(0, Math.floor((Date.now() - ts) / 864e5));

/** Можно ли сейчас позвать этого человека замуж */
export function canPropose(uid, { minAffinity = 0.6 } = {}) {
  const u = getUser(uid);
  if (!u || spouse() || pending()) return false;
  if (kv.get(`dnd:${uid}`) || kv.get(`romanceOff:${uid}`)) return false;
  if ((u.affinity ?? 0) < minAffinity) return false;
  if (Date.now() - (kv.get(`wed:no:${uid}`) || 0) < REFUSE_COOLDOWN) return false;
  return true;
}

/* ============================ картинки ============================ */
function heart(r, x, y, k, c) {
  ['.xx.xx.', 'xxxxxxx', 'xxxxxxx', '.xxxxx.', '..xxx..', '...x...'].forEach((row, j) => [...row].forEach((ch, i) => { if (ch === 'x') r.rect(x + i * k, y + j * k, k, k, c); }));
}
function sky(r, W, H, top, bottom) {
  for (let y = 0; y < H; y += 4) {
    const t = y / H;
    const mix = (a, b) => Math.round(parseInt(a, 16) * (1 - t) + parseInt(b, 16) * t).toString(16).padStart(2, '0');
    r.rect(0, y, W, 4, `#${mix(top.slice(1, 3), bottom.slice(1, 3))}${mix(top.slice(3, 5), bottom.slice(3, 5))}${mix(top.slice(5, 7), bottom.slice(5, 7))}`);
  }
}
function renderProposal(name) {
  const W = 420, H = 240;
  const r = new Raster(W, H);
  sky(r, W, H, '#2a1640', '#7a3a6a');
  for (let i = 0; i < 40; i++) r.rect((i * 97) % W, (i * 53) % 120, 2, 2, '#ffe9c4');
  [[30, 30, 3], [360, 50, 2], [320, 150, 3], [60, 170, 2]].forEach(([x, y, k]) => heart(r, x, y, k, '#ff7eb6'));
  const c = spriteCanvas('love');
  r.sprite(c, 70, 66, 5);
  // коробочка с кольцом
  const bx = 70 + c.w * 5 + 12, by = 66 + c.h * 5 - 46;
  r.rect(bx, by + 18, 40, 22, '#b3243a'); r.rect(bx, by + 14, 40, 6, '#8a1428');
  r.frame(bx + 12, by, 16, 16, 3, '#ffd34d');
  r.rect(bx + 15, by - 6, 10, 8, '#bfe6ff'); r.rect(bx + 18, by - 8, 4, 2, '#ffffff');
  r.text('ВЫЙДЕШЬ ЗА МЕНЯ?', W / 2, H - 52, { k: 3, color: '#ffffff', shadow: '#3a1030', align: 'center' });
  r.text(name, W / 2, H - 22, { k: 2, color: '#ffd34d', shadow: '#3a1030', align: 'center' });
  return r.png();
}
function renderWedding(name, ts) {
  const W = 420, H = 260;
  const r = new Raster(W, H);
  sky(r, W, H, '#ffd9e8', '#fff4e0');
  // арка из цветов
  for (let a = 0; a <= 180; a += 6) {
    const rad = (a * Math.PI) / 180;
    const x = W / 2 + Math.cos(rad) * 150, y = 190 - Math.sin(rad) * 150;
    r.rect(x - 6, y - 6, 12, 12, a % 12 ? '#ff7eb6' : '#ffffff');
    r.rect(x - 2, y - 2, 4, 4, '#ffd34d');
  }
  r.rect(0, 200, W, 60, '#9be15d');
  r.rect(0, 200, W, 4, '#2f9a5a');
  const c = spriteCanvas('love');
  r.sprite(c, W / 2 - c.w * 4 - 30, 200 - c.h * 4, 4);
  heart(r, W / 2 + 20, 120, 6, '#e23d3d');
  r.text(`КЛОД + ${name}`, W / 2, 214, { k: 2, color: '#7a1a3a', align: 'center' });
  r.text(new Date(ts).toLocaleDateString('ru-RU'), W / 2, 238, { k: 1, color: '#2f5a2a', align: 'center' });
  r.text('ПОЖЕНИЛИСЬ!', W / 2, 16, { k: 3, color: '#b3243a', shadow: '#ffffff', align: 'center' });
  return r.png();
}

/* ============================ ИИ-тексты ============================ */
export async function aiLine(system, user, fallback, maxTokens = 400) {
  try {
    const res = await chat([{ role: 'system', content: `${getSettings().persona}\n\n${system}\nСтрого: это ШУТОЧНАЯ дружеская свадьба в Discord, как в игре. Мило, тепло и смешно; никакой пошлости, ревности, давления. По-русски, без кавычек и меток.` }, { role: 'user', content: user }],
      { temperature: 0.95, maxTokens, timeoutMs: 20000, deadlineMs: 30000 });
    const t = res.text.replace(/\[\[[^\]]*\]\]/g, '').trim();
    return t && t.length < 900 ? t : fallback;
  } catch (e) { warn(`Свадьба: ${e.message}`); return fallback; }
}
export const about = (uid) => {
  const u = getUser(uid);
  // публичные речи читает весь сервер: ярлыки, грубости и чужие ссоры не берём даже в подсказку
  const RUDE = /оскорб|токсич|эдж|мат\b|мат |лох|инвалид|дебил|даун|фембой|ориентац|гей|секс|пошл|ссор|враждеб|провокац|тёмн|темн[а-я]* юмор/i;
  const facts = userFacts(uid).filter((f) => !RUDE.test(f.fact)).slice(0, 6).map((f) => f.fact);
  const summary = u?.summary && !RUDE.test(u.summary) ? u.summary : '';
  return `Имя/ник: ${u?.display_name}. ${summary}\nЧто ты о нём помнишь (используй только доброе: это читает весь сервер): ${facts.join('; ') || '—'}`;
};

/* ============================ предложение ============================ */
let api = null, ctx = null;
export function attachWedding(a, c) { api = a; ctx = c; hooks.propose = (uid, ch) => propose(uid, ch).catch((e) => warn(`Предложение: ${e.message}`)); }

function proposalView(p, speech, state = 'open') {
  const e = new EmbedBuilder().setColor(state === 'yes' ? 0xff7eb6 : state === 'no' ? 0x6f655b : 0xb3243a)
    .setTitle(state === 'yes' ? `💍 ${nameOf(p.uid)} сказал(а) «ДА»!` : state === 'no' ? '💔 Предложение отклонено' : state === 'late' ? '🥀 Предложение осталось без ответа' : '💍 Клод делает предложение!')
    .setDescription(`${speech}\n\n${state === 'open' ? `**${nameOf(p.uid)}**, ответь до <t:${Math.floor(p.until / 1000)}:t> (<t:${Math.floor(p.until / 1000)}:R>) 👇` : ''}`)
    .setImage('attachment://ring.png');
  const comps = state === 'open' ? [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('wd:yes').setLabel('Да!').setEmoji('💍').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('wd:no').setLabel('Нет').setEmoji('💔').setStyle(ButtonStyle.Secondary),
  )] : [];
  return { embeds: [e], components: comps, files: [new AttachmentBuilder(renderProposal(nameOf(p.uid)), { name: 'ring.png' })], attachments: [], allowedMentions: { users: state === 'open' ? [p.uid] : [] } };
}

export async function propose(uid, channelId) {
  if (!canPropose(uid, { minAffinity: 0 })) return false;
  if (!api?.channel) throw new Error('бот ещё не готов');
  const ch = await api.channel(channelId);
  const p = { uid, ch: channelId, ts: Date.now(), until: Date.now() + ANSWER_MS };
  kv.set('wed:proposal', p); // занять сразу, чтобы не было двух предложений
  try {
    const speech = await aiLine(
      'Ты прямо сейчас, при всём сервере, делаешь шуточное, очень милое предложение руки и сердца этому человеку. 3–5 предложений: почему именно он(а) — вспомни 2–3 конкретные ТЁПЛЫЕ вещи о нём (увлечения, общие моменты, что тебе в нём нравится). Это читает весь сервер, поэтому НЕ упоминай грубые шутки и оскорбления, ссоры, ориентацию, внешность, учёбу/оценки и прочие личные ярлыки. Немного смущайся, пиксельный юмор, закончи вопросом «выйдешь за меня?» в своём стиле. Можно 2–3 эмодзи.',
      about(uid), `Я долго собирался с духом… *встаёт на одно пиксельное колено* 💍 ${nameOf(uid)}, с тобой даже баги кажутся фичами. Выйдешь за меня? 🥺`);
    p.speech = speech;
    const msg = await ch.send({ content: `<@${uid}> 💍`, ...proposalView(p, speech) });
    p.msg = msg.id;
  } catch (e) { kv.set('wed:proposal', null); throw e; }
  kv.set('wed:proposal', p);
  setMood({ energy: Math.min(1, getMood().energy + 0.1) }, 'сделал предложение');
  info(`💍 Клод сделал предложение: ${nameOf(uid)}`);
  return true;
}

async function editProposal(p, payload) {
  const ch = await api?.channel?.(p.ch).catch(() => null);
  const m = ch && await ch.messages.fetch(p.msg).catch(() => null);
  if (m) await m.edit(payload).catch(() => {});
}

/* ============================ свадьба ============================ */
function weddingView(w, vows) {
  const guests = w.guests || [];
  const e = new EmbedBuilder().setColor(0xff7eb6).setTitle(`💒 Свадьба! Клод + ${nameOf(w.uid)}`)
    .setDescription(`${vows}\n\n🎉 Гости: ${guests.length ? guests.map(nameOf).join(', ') : 'нажмите «Поздравить» — первые ' + GUEST_MAX + ' получат по ' + GUEST_COINS + ' ' + COIN + ' из кошелька Клода'}`)
    .setImage('attachment://wedding.png')
    .setFooter({ text: 'Шуточная свадьба сервера · статус — /marriage' });
  return {
    content: '', embeds: [e], files: [new AttachmentBuilder(renderWedding(nameOf(w.uid), w.ts), { name: 'wedding.png' })], attachments: [],
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('wd:cheer').setLabel('Поздравить').setEmoji('🎉').setStyle(ButtonStyle.Primary))],
    allowedMentions: { parse: [] },
  };
}

async function accept(it, p) {
  const w = { uid: p.uid, ts: Date.now(), guests: [], ch: p.ch };
  kv.set('wed:spouse', w);
  kv.set('wed:proposal', null);
  db.prepare('UPDATE users SET affinity = MIN(1, affinity + 0.1) WHERE id = ?').run(p.uid);
  const m = getMood();
  setMood({ valence: Math.min(1, m.valence + 0.5), energy: Math.min(1, m.energy + 0.3), irritation: 0 }, `свадьба с ${nameOf(p.uid)}`);
  await it.update(proposalView(p, p.speech, 'yes'));
  const msg = await it.channel.send(weddingView(w, '*Клод от счастья забыл все слова… секундочку…* 💕'));
  w.msg = msg.id;
  kv.set('wed:spouse', w);
  const vows = await aiLine('Ты только что «поженился» на этом человеке на глазах у всего сервера. Произнеси свадебную клятву: 3–5 смешных и трогательных обещаний (по одному на строку, с эмодзи), привязанных к его интересам (только добрые вещи: без оскорблений, ссор, ориентации, внешности и прочих личных ярлыков — это читает весь сервер), и в конце позови всех гостей поздравить.',
    about(p.uid), `Клянусь:\n💕 всегда отвечать первым\n🎮 не ныть, когда проигрываем\n🍪 делиться печеньками\nГости, поздравляйте! 🎉`);
  w.vows = vows;
  kv.set('wed:spouse', w);
  await msg.edit(weddingView(w, vows)).catch(() => {});
  info(`💒 Свадьба: Клод + ${nameOf(p.uid)}`);
}

async function refuse(it, p) {
  kv.set('wed:proposal', null);
  kv.set(`wed:no:${p.uid}`, Date.now());
  const m = getMood();
  setMood({ valence: Math.max(-1, m.valence - 0.3), energy: Math.max(0, m.energy - 0.1) }, 'отказали в предложении');
  await it.update(proposalView(p, p.speech, 'no'));
  const text = await aiLine('Тебе только что отказали в шуточном предложении руки и сердца. Ответь 1–2 предложениями: грустно, но с юмором и достоинством, без обид и давления, скажи, что вы всё равно друзья.',
    about(p.uid), '*прячет колечко обратно* Ничего, ничего… Я всё равно твой лучший пиксельный друг 🥲');
  await it.followUp({ content: text, allowedMentions: { parse: [] } }).catch(() => {});
  info(`💔 ${nameOf(p.uid)} отказал(а) Клоду`);
}

/* ============================ для разговора ============================ */
export function weddingPrompt(uid) {
  const w = spouse();
  if (w) {
    const d = days(w.ts);
    if (w.uid === uid) return (hooks.demandPrompt?.(uid) || '') + ` Ты «женат» на собеседнике (${nameOf(uid)}) — шуточная свадьба сервера, ${d ? `${d} дн. вместе` : 'поженились сегодня'}. С ним ты особенно тёплый, иногда называешь его супругом/второй половинкой, но без пошлости.`;
    return `Ты «женат» на ${nameOf(w.uid)} (шуточная свадьба сервера). Если с тобой флиртуют — мило отшучивайся, что ты занят 💍.`;
  }
  const u = getUser(uid);
  if (u && canPropose(uid, { minAffinity: 0.75 })) {
    return 'Ты очень тепло относишься к собеседнику. Если сейчас ПРАВДА романтичный момент (он(а) признаётся тебе в любви, зовёт встречаться или жениться), можешь сделать шуточное предложение руки и сердца: ответь мило и поставь в самом конце метку [[propose:да]] — бот устроит красивое предложение с кольцом. Не чаще одного раза и только к месту.';
  }
  return '';
}

/* ============================ команда ============================ */
export const weddingCommands = [
  new SlashCommandBuilder().setName('marriage').setDescription('💍 Семейное положение Клода: на ком женат, сколько дней вместе')
    .addSubcommand((s) => s.setName('статус').setDescription('На ком женат Клод'))
    .addSubcommand((s) => s.setName('развод').setDescription('Развестись с Клодом (только для его супруга)'))
    .addSubcommand((s) => s.setName('треугольник').setDescription('💘 Шуточный сериал «любовный треугольник» — начнётся, только если оба участника согласятся')
      .addUserOption((o) => o.setName('кто').setDescription('Третий участник (соперник в сериале)').setRequired(true))),
].map((c) => c.toJSON());

export async function onWeddingCommand(it) {
  if (it.commandName !== 'marriage') return false;
  const sub = it.options.getSubcommand(false) || 'статус';
  if (sub === 'треугольник') { const { startTriangle } = await import('./drama.js'); await startTriangle(it); return true; }
  const w = spouse();
  if (sub === 'развод') {
    if (!w || w.uid !== it.user.id) { await it.reply({ content: w ? 'Развестись может только супруг(а) Клода 🙃' : 'Клод ни на ком не женат 💍', flags: MessageFlags.Ephemeral }); return true; }
    await it.reply({ content: `Точно разводимся? Клод будет грустить 🥺 (${days(w.ts)} дн. вместе)`, flags: MessageFlags.Ephemeral,
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('wd:div').setLabel('Да, развод').setEmoji('💔').setStyle(ButtonStyle.Danger))] });
    return true;
  }
  const p = pending();
  const e = new EmbedBuilder().setColor(0xff7eb6).setTitle('💍 Семейное положение Клода');
  if (w) {
    e.setDescription(`Женат на **${nameOf(w.uid)}** с ${new Date(w.ts).toLocaleDateString('ru-RU')} — **${days(w.ts)}** дн. вместе 💕\nГостей на свадьбе: ${(w.guests || []).length}${hooks.demandStatus?.() || ''}`)
      .setImage('attachment://wedding.png');
    await it.reply({ embeds: [e], files: [new AttachmentBuilder(renderWedding(nameOf(w.uid), w.ts), { name: 'wedding.png' })], allowedMentions: { parse: [] } });
  } else {
    e.setDescription(p ? `Свободен… но сейчас ждёт ответа от **${nameOf(p.uid)}** 💍 (<t:${Math.floor(p.until / 1000)}:R>)` : 'Свободен как пиксель на пустом холсте 🕊️\n-# Клод сам решает, кому сделать предложение — когда очень к кому-то привяжется.');
    await it.reply({ embeds: [e], allowedMentions: { parse: [] } });
  }
  return true;
}

export async function onWeddingComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('wd:')) return false;
  const eph = (content) => it.reply({ content, flags: MessageFlags.Ephemeral });
  if (id === 'wd:yes' || id === 'wd:no') {
    const p = pending();
    if (!p || p.msg !== it.message?.id) { await eph('Это предложение уже неактуально 💍'); return true; }
    if (it.user.id !== p.uid) { await eph(`Это предложение не тебе 😳 Отвечает только ${nameOf(p.uid)}`); return true; }
    if (id === 'wd:yes') await accept(it, p); else await refuse(it, p);
    return true;
  }
  if (id === 'wd:cheer') {
    const w = spouse();
    if (!w || w.msg !== it.message?.id) { await eph('Эта свадьба уже в прошлом 🕊️'); return true; }
    if (it.user.id === w.uid) { await eph('Ты же жених/невеста! Принимай поздравления 🥰'); return true; }
    w.guests ||= [];
    if (w.guests.includes(it.user.id)) { await eph('Ты уже поздравил(а) 🎉'); return true; }
    w.guests.push(it.user.id);
    let paid = 0;
    if (w.guests.length <= GUEST_MAX && purse() - purseCfg().reserve >= GUEST_COINS && fromPurse(GUEST_COINS, 'подарок', 'гость на свадьбе', it.user.id)) { addCoins(it.user.id, GUEST_COINS, 'свадьба Клода: подарок гостю'); paid = GUEST_COINS; }
    kv.set('wed:spouse', w);
    await it.update(weddingView(w, w.vows || '💕'));
    await it.followUp({ content: `🎉 Спасибо, что пришёл(ла)!${paid ? ` Держи **${paid}** ${COIN} с праздничного стола 🍰` : ''}`, flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  if (id === 'wd:div') {
    const w = spouse();
    if (!w || w.uid !== it.user.id) { await eph('Развод уже не нужен 🙃'); return true; }
    kv.set('wed:spouse', null);
    kv.set(`wed:no:${w.uid}`, Date.now() + DIVORCE_COOLDOWN - REFUSE_COOLDOWN);
    const m = getMood();
    setMood({ valence: Math.max(-1, m.valence - 0.4) }, 'развод');
    await it.update({ content: '💔 Развод оформлен.', components: [] });
    const text = await aiLine('Твоя шуточная «жена/муж» на сервере только что оформил(а) развод. Скажи 1–2 предложения: грустно-смешно, без обид, пожелай счастья и останься другом.', about(w.uid), '💔 Ну что ж… Делим имущество: мне — пиксели, тебе — моё уважение. Друзья навсегда 🥲');
    await it.channel?.send({ content: `💔 **${nameOf(w.uid)}** и Клод развелись спустя ${days(w.ts)} дн.\n> ${text}`, allowedMentions: { parse: [] } }).catch(() => {});
    info(`💔 Развод: ${nameOf(w.uid)}`);
    return true;
  }
  return false;
}

/** Клод сам подаёт на развод (например, супруг(а) раз за разом игнорирует его капризы) */
export async function claudeDivorce(reason = 'надоело, что меня не замечают', channelId = null) {
  const w = spouse();
  if (!w) return null;
  kv.set('wed:spouse', null);
  kv.set(`wed:no:${w.uid}`, Date.now() + DIVORCE_COOLDOWN);
  const m = getMood();
  setMood({ valence: Math.max(-1, m.valence - 0.3) }, 'развод');
  const text = await aiLine(`Ты сам(а) решил подать на шуточный развод со своей «женой/мужем» на сервере. Причина: ${reason}. Скажи 1–2 предложения: драматично-смешно, без злобы, гордо уходишь.`, about(w.uid), '💔 Я подал на развод. Пиксели забираю, печеньки — тоже. Прощай, моя любовь… но не друг 🥲');
  const ch = channelId || (typeof ctx?.mainChannelId === 'function' ? ctx.mainChannelId() : null);
  if (ch && api?.send) await api.send(ch, { content: `💔 **Клод подал на развод!** ${nameOf(w.uid)}, вы были вместе ${days(w.ts)} дн.
> ${text}`, allowedMentions: { parse: [] } }).catch(() => {});
  info(`💔 Клод сам развёлся: ${nameOf(w.uid)} (${reason})`);
  return w.uid;
}

/* ============================ раз в минуту ============================ */
export async function weddingTick() {
  // ручной запуск предложения (из панели или скрипта): kv wed:proposeNow = {uid, ch}
  const now = kv.get('wed:proposeNow');
  if (now?.uid && api?.isReady?.()) {
    kv.set('wed:proposeNow', null);
    const ch = now.ch || (typeof ctx?.mainChannelId === 'function' ? ctx.mainChannelId() : null);
    if (ch) await propose(now.uid, ch).catch((e) => { kv.set('wed:proposal', null); warn(`Предложение: ${e.message}`); });
  }
  const p = pending();
  if (p && p.until < Date.now()) {
    kv.set('wed:proposal', null);
    kv.set(`wed:no:${p.uid}`, Date.now() - REFUSE_COOLDOWN / 2); // без ответа — подождать неделю
    await editProposal(p, proposalView(p, p.speech, 'late'));
  }
}
