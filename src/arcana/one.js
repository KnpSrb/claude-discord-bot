/**
 * 🌟 Ультимативная тайна №1 — владельцу не рассказываем, пусть находят сами.
 *
 * Ночью (с 1:00 до 6:00), пока Клод спит, в /treasury приоткрыта дверца сейфа.
 * Собирается банда до 4 человек, у каждого роль со своим умением. Этапы:
 *   1) проникновение — выбор входа;  2) камеры — запомнить и повторить порядок цветов;
 *   3) кодовый замок — 4 цифры 1–6, подсказки «на месте / есть в коде»;  4) побег — риск против добычи.
 * Ошибки поднимают тревогу; 10 из 10 — сирена и провал. Раз за ночь на весь сервер.
 * Добыча — из кошелька Клода (до 30%, не больше 2000), провал — штраф ему же и сутки в розыске.
 * Утром Клод обнаруживает пропажу (или хвастается, что поймал), а потом ещё 3 дня это помнит.
 */
import crypto from 'node:crypto';
import {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  AttachmentBuilder, MessageFlags,
} from 'discord.js';
import { db, kv } from '../db.js';
import { purse, toPurse, fromPurse, purseCfg } from '../purse.js';
import { addCoins, wallet, COIN } from '../economy.js';
import { moveItem, itemDef } from '../items.js';
import { bump } from '../levels.js';
import { getMood, setMood } from '../mood.js';
import { local, fmtDate } from '../time.js';
import { Raster } from '../pixel.js';
import { spriteCanvas, spriteGifPath } from '../sprites.js';
import { discover, nameOf } from './registry.js';
import { info, warn } from '../logger.js';

const rnd = (n) => crypto.randomInt(n);
const rand01 = () => rnd(1_000_000) / 1_000_000;
const pick = (a) => a[rnd(a.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const me = (it) => it.member?.displayName || it.user.globalName || it.user.username;
const eph = (it, content) => it.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});

/** Для проверок: подменить час и ускорить таймеры */
export const __t = { hour: null, fast: false };
const hour = () => __t.hour ?? local().h;
const wait = (n) => (__t.fast && n <= 10e3 ? 40 : n);

const NIGHT = (h) => h >= 1 && h < 6;
const MIN_PURSE = 200;
const MAX_NOISE = 10;

const ROLES = {
  cracker: { em: '🔧', ru: 'Взломщик', perk: '+2 попытки у сейфа, бесшумно вскрывает чёрный ход' },
  hacker: { em: '💻', ru: 'Хакер', perk: 'камеры показывают порядок дольше, подсмотрит одну цифру кода' },
  scout: { em: '👀', ru: 'Наводчик', perk: 'знает, какое окно не скрипит, и есть ли в коде повторы' },
  muscle: { em: '💪', ru: 'Громила', perk: 'может выбить дверцу сейфа, помогает при побеге' },
};
const COLORS = [{ em: '🔴', c: '#e5484d', ru: 'Красный' }, { em: '🟢', c: '#5ed38a', ru: 'Зелёный' }, { em: '🔵', c: '#62a8ff', ru: 'Синий' }, { em: '🟡', c: '#ffd34d', ru: 'Жёлтый' }];
const ROUTES = {
  window: { em: '🪟', ru: 'Окно', hint: 'тихо — если знать, какое' },
  door: { em: '🚪', ru: 'Чёрный ход', hint: 'заперт на старый замок' },
  vent: { em: '🕳️', ru: 'Вентиляция', hint: 'тесно и непредсказуемо' },
};
const WAYS = {
  car: { em: '🚗', ru: 'Машина', hint: 'быстро, но шум решает всё' },
  forest: { em: '🌲', ru: 'Через лес', hint: 'надёжнее, но четверть добычи рассыплете' },
  sleep: { em: '😴', ru: 'Притвориться спящими', hint: 'безумие. 50 на 50' },
};

let game = null; // одна банда на весь сервер

const jailedUntil = (uid) => kv.get(`ar1:jail:${uid}`) || 0;
const isOpen = () => NIGHT(hour()) && purse() >= MIN_PURSE && kv.get('ar1:night') !== local().key && !game;
const has = (g, role) => g.crew.some((c) => c.role === role);
const roleOf = (g, uid) => g.crew.find((c) => c.uid === uid)?.role || null;
const freeRoles = (g) => Object.keys(ROLES).filter((r) => !has(g, r));

/* ============================ /treasury: дверца ============================ */
export function treasuryView(it) {
  if (!it?.guildId) return null;
  if (isOpen()) {
    return {
      line: '💤 _Клод сладко спит… а дверца сейфа, кажется, приоткрыта._',
      row: new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ar1:open').setEmoji('🔓').setLabel('Заглянуть').setStyle(ButtonStyle.Danger)),
    };
  }
  if (!NIGHT(hour()) && rand01() < 0.3) return { line: '🔒 _Сейф надёжно заперт — пока Клод не спит._' };
  return null;
}

/* ============================ картинка ============================ */
const STAGE_RU = { lobby: 'СБОР БАНДЫ', entry: 'ЭТАП 1/4: ВХОД', cams: 'ЭТАП 2/4: КАМЕРЫ', safe: 'ЭТАП 3/4: СЕЙФ', escape: 'ЭТАП 4/4: ПОБЕГ', done: 'ИТОГ' };
function renderHeist(g) {
  const r = new Raster(400, 214, '#0d0e17');
  for (let i = 0; i < 26; i++) r.rect((i * 53) % 400, 30 + ((i * 29) % 140), 1, 1, '#2a2d44'); // пылинки
  r.text(STAGE_RU[g.stage] || '', 14, 12, { k: 2, color: '#ffd34d', shadow: '#3a2a10' });
  // сейф
  const vx = 16, vy = 40, vs = 132;
  r.rect(vx, vy, vs, vs, '#25282e');
  r.rect(vx + 4, vy + 4, vs - 8, vs - 8, '#3a3e44');
  const opened = g.safe?.opened && g.stage !== 'safe';
  if (opened || (g.stage === 'done' && g.safe?.opened)) {
    r.rect(vx + 12, vy + 12, vs - 24, vs - 24, '#120d08');
    // горка монет: снизу шире, сверху уже
    for (let j = 0; j < 7; j++) {
      const w = 92 - j * 13, y = vy + vs - 22 - j * 6;
      for (let x = 0; x < w; x += 7) r.rect(vx + 20 + (92 - w) / 2 + x, y, 6, 4, (x + j * 3) % 3 ? '#ffd34d' : '#c89a20');
    }
    r.rect(vx + 60, vy + 40, 12, 3, '#fff2b0');
    r.rect(vx + vs - 6, vy + 10, 26, vs - 20, '#5a6066'); // распахнутая дверца
  } else {
    r.rect(vx + 12, vy + 12, vs - 24, vs - 24, '#5a6066');
    r.frame(vx + 12, vy + 12, vs - 24, vs - 24, 2, '#7a8088');
    const code = g.safe?.code || null;
    const shown = [0, 1, 2, 3].map((i) => (code && (g.stage === 'done' || g.safe?.peek === i) ? String(code[i]) : '?'));
    shown.forEach((ch, i) => {
      r.rect(vx + 22 + i * 24, vy + 30, 20, 26, '#121218');
      r.text(ch, vx + 27 + i * 24, vy + 36, { k: 2, color: ch === '?' ? '#5a6066' : '#5ed38a' });
    });
    r.rect(vx + 52, vy + 72, 28, 28, '#2a2d33'); r.rect(vx + 58, vy + 78, 16, 16, '#9aa0a6'); r.rect(vx + 64, vy + 70, 4, 10, '#c9c3bd'); // ручка
  }
  // Клод
  const face = g.stage === 'done' ? (g.ok ? 'shocked' : 'cool') : 'sleepy';
  r.sprite(spriteCanvas(face), 252, 46, 5);
  if (face === 'sleepy') { r.text('Z', 366, 60, { k: 2, color: '#d6e8ff' }); r.text('Z', 380, 30, { k: 3, color: '#d6e8ff' }); }
  // банда
  g.crew.forEach((c, i) => {
    const x = 164 + (i % 2) * 40, y = 64 + Math.floor(i / 2) * 48;
    const col = { cracker: '#ffb03a', hacker: '#5ed38a', scout: '#62a8ff', muscle: '#e5484d' }[c.role] || '#c9c3bd';
    r.rect(x + 8, y, 14, 12, '#1c1310'); r.rect(x + 10, y + 4, 10, 3, '#f2d2b0'); // маска
    r.rect(x + 4, y + 12, 22, 18, col); r.rect(x + 6, y + 30, 6, 8, '#1c1310'); r.rect(x + 18, y + 30, 6, 8, '#1c1310');
  });
  // тревога
  r.text('ТРЕВОГА', 14, 180, { k: 1, color: '#c9c3bd' });
  for (let i = 0; i < MAX_NOISE; i++) r.rect(60 + i * 33, 178, 29, 11, i < g.noise ? (i < 4 ? '#5ed38a' : i < 7 ? '#ffd34d' : '#e5484d') : '#2a2a35');
  if (g.stage === 'done') r.text(g.ok ? 'УШЛИ С ДОБЫЧЕЙ' : 'ПОПАЛИСЬ', 200, 198, { k: 1, color: g.ok ? '#5ed38a' : '#e5484d', align: 'center' });
  return r.png();
}

/* ============================ вид сообщения ============================ */
const meter = (n) => `🚨 Тревога: ${'🟥'.repeat(Math.min(n, MAX_NOISE))}${'⬛'.repeat(Math.max(0, MAX_NOISE - n))} **${n}/${MAX_NOISE}**`;
const crewLine = (g) => Object.entries(ROLES).map(([k, r]) => {
  const c = g.crew.find((x) => x.role === k);
  return `${r.em} ${r.ru} — ${c ? `**${c.name}**${c.uid === g.leader ? ' 👑' : ''}` : '_свободно_'} · -# ${r.perk}`;
}).join('\n');
const logText = (g) => (g.log.length ? `\n\n${g.log.slice(-4).map((l) => `> ${l}`).join('\n')}` : '');
const btn = (id, label, em, style = ButtonStyle.Secondary, disabled = false) => {
  const b = new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
  if (em) b.setEmoji(em);
  return b;
};

function chances(g) {
  const n = g.noise, m = has(g, 'muscle') ? 0.1 : 0;
  return { car: clamp(0.95 - 0.08 * n + m, 0.05, 0.97), forest: clamp(0.98 - 0.05 * n + m, 0.1, 0.98), sleep: 0.5 };
}
function lootFor(g) {
  if (!g.safe?.opened) return 0;
  const left = Math.max(0, g.safe.max - g.safe.tries.length);
  const pct = clamp(0.08 + 0.025 * left, 0.08, 0.3);
  return Math.max(0, Math.floor(Math.min(purse() - purseCfg().reserve, purse() * pct, 2000)));
}

function view(g, edit = false) {
  const e = new EmbedBuilder().setColor(g.stage === 'done' ? (g.ok ? 0x5ed38a : 0xe5484d) : 0x1f2236)
    .setTitle('🕵️ Ограбление казны Клода').setImage('attachment://heist.png');
  const rows = [];
  if (g.stage === 'lobby') {
    e.setDescription(`💤 Клод сладко спит. В сейфе примерно **${purse()}** ${COIN}.\nВыбери роль в меню, чтобы вступить (до 4 человек). Главарь решает, когда выходить; сбор закончится <t:${Math.floor(g.lobbyEnds / 1000)}:R>.\n\n**Банда**\n${crewLine(g)}\n\n-# Попадётесь — штраф до 100 ${COIN} каждому и сутки в розыске. Повезёт — делите добычу поровну.`);
    const free = freeRoles(g);
    const menu = new StringSelectMenuBuilder().setCustomId('ar1:role').setPlaceholder(free.length ? 'Вступить: выбери роль' : 'Все роли заняты')
      .addOptions((free.length ? free : Object.keys(ROLES)).map((k) => ({ label: ROLES[k].ru, value: k, emoji: ROLES[k].em, description: ROLES[k].perk.slice(0, 100) })))
      .setDisabled(!free.length);
    rows.push(new ActionRowBuilder().addComponents(menu));
    rows.push(new ActionRowBuilder().addComponents(btn('ar1:go', 'Выходим', '🕶️', ButtonStyle.Danger), btn('ar1:leave', 'Выйти из банды', '🚪')));
  } else if (g.stage === 'entry') {
    e.setDescription(`**Этап 1/4 — проникновение.** Дом Клода. Темно, где-то тикают часы. Как заходим?\n${Object.values(ROUTES).map((x) => `${x.em} **${x.ru}** — ${x.hint}`).join('\n')}\n\n${meter(g.noise)}${logText(g)}`);
    rows.push(new ActionRowBuilder().addComponents(...Object.entries(ROUTES).map(([k, x]) => btn(`ar1:route:${k}`, x.ru, x.em, ButtonStyle.Primary))));
  } else if (g.stage === 'cams') {
    const c = g.cams;
    const body = c.hidden
      ? `🙈 Картинка пропала. Повторите порядок кнопками — нажимать может любой из банды.\nПрогресс: ${c.seq.map((_, i) => (i < c.pos ? '🟩' : '⬛')).join('')} · ошибок: **${c.mistakes}/3**`
      : `📹 Камеры переключаются в таком порядке:\n# ${c.seq.map((i) => COLORS[i].em).join(' ')}\nЗапоминайте! Через несколько секунд картинка пропадёт.`;
    e.setDescription(`**Этап 2/4 — камеры.** Чтобы зациклить запись, нужно повторить порядок переключения.\n${body}\n\n${meter(g.noise)}${logText(g)}`);
    rows.push(new ActionRowBuilder().addComponents(...COLORS.map((x, i) => btn(`ar1:cam:${i}`, x.ru, x.em, ButtonStyle.Secondary, !c.hidden))));
  } else if (g.stage === 'safe') {
    const s = g.safe;
    const hist = s.tries.map((t) => (t.kick ? `💪 удар Громилы (${t.by})` : `\`${t.guess.join(' ')}\` → 🎯 ${t.bulls} · 🔄 ${t.cows} _(${t.by})_`)).join('\n');
    e.setDescription(`**Этап 3/4 — сейф.** Кодовый замок: **4 цифры от 1 до 6** (могут повторяться).\n🎯 — цифра на своём месте · 🔄 — такая цифра есть, но в другом месте.\nПопыток: **${s.tries.length}/${s.max}** (после 4-й каждая ошибка шумит)${s.notes.length ? `\n${s.notes.join('\n')}` : ''}${hist ? `\n\n${hist}` : ''}\n\n${meter(g.noise)}${logText(g)}`);
    rows.push(new ActionRowBuilder().addComponents(
      btn('ar1:code', 'Ввести код', '🔢', ButtonStyle.Primary),
      ...(has(g, 'muscle') && !s.kicked ? [btn('ar1:kick', 'Выбить дверцу', '💪', ButtonStyle.Danger)] : []),
    ));
  } else if (g.stage === 'escape') {
    const ch = chances(g);
    e.setDescription(`**Этап 4/4 — побег.** ${g.safe?.opened ? `В мешке: **${g.loot}** ${COIN}.` : 'Сейф не поддался — уходите хотя бы без штрафа.'} Как уходим?\n${Object.entries(WAYS).map(([k, x]) => `${x.em} **${x.ru}** — ${x.hint} · шанс **${Math.round(ch[k] * 100)}%**`).join('\n')}\n\n${meter(g.noise)}${logText(g)}`);
    rows.push(new ActionRowBuilder().addComponents(...Object.entries(WAYS).map(([k, x]) => btn(`ar1:run:${k}`, x.ru, x.em, k === 'sleep' ? ButtonStyle.Secondary : ButtonStyle.Success))));
  } else if (g.stage === 'done') {
    const names = g.crew.map((c) => `**${c.name}**`).join(', ');
    const res = g.result || {};
    e.setDescription(g.ok
      ? `🏁 **Ушли!** ${names} растворились в ночи.\n${res.amount ? `💰 Добыча: **${res.amount}** ${COIN} — по **${res.share}** на каждого.` : 'Сейф так и не открылся — зато ушли без штрафа.'}${res.item ? `\n🐠 А ещё **${res.item.to}** прихватил(а) из коллекции Клода: ${res.item.def.em} **${res.item.def.ru}**` : ''}\n\nУтром Клод полезет в сейф… 👀${logText(g)}`
      : `🚨 **Попались!** Сирена, свет во всём доме, ${names} — лицом в пол.\n💸 Штраф: ${res.fines?.map((f) => `${f.name} −${f.fine}`).join(', ') || '—'} ${COIN} (всё — в кошелёк Клода).\n🚔 Сутки в розыске: в следующую ночь без вас.${logText(g)}`);
  }
  const payload = { embeds: [e], components: rows, files: [new AttachmentBuilder(renderHeist(g), { name: 'heist.png' })], allowedMentions: { parse: [] } };
  if (edit) payload.attachments = [];
  return payload;
}

/* ============================ ход игры ============================ */
function timer(g, msDelay, fn) {
  clearTimeout(g.timer);
  const tok = ++g.token;
  g.timer = setTimeout(() => {
    if (game !== g || g.token !== tok) return;
    Promise.resolve().then(fn).catch((e) => warn(`Сейф: ${e.message}`));
  }, wait(msDelay));
  g.timer.unref?.();
}
async function render(g, it) {
  if (it) return it.update(view(g, true)).catch((e) => warn(`Сейф: ${e.message}`));
  return g.msg?.edit(view(g, true)).catch((e) => warn(`Сейф: ${e.message}`));
}
function addNoise(g, n, line) {
  g.noise = Math.min(MAX_NOISE, g.noise + n);
  if (line) g.log.push(line);
}
async function caught(g, it) {
  if (g.noise < MAX_NOISE) return false;
  g.log.push('🚨 СИРЕНА! Во всём доме зажёгся свет.');
  await finish(g, false, 'siren', it);
  return true;
}

function join(g, uid, name, role) {
  const cur = g.crew.find((c) => c.uid === uid);
  if (cur) cur.role = role; else g.crew.push({ uid, name, role });
}

async function open(it) {
  if (!it.guildId || !it.channel) return eph(it, '🔒 Тут нет никакого сейфа.');
  if (game) return eph(it, '🕵️ Банда уже собирается — ищи сообщение в чате.');
  if (!isOpen()) return eph(it, '🔒 Дверца захлопнулась. Видимо, показалось.');
  if (jailedUntil(it.user.id) > Date.now()) return eph(it, `🚔 Тебя ещё ищут после прошлого раза — отсидись до <t:${Math.floor(jailedUntil(it.user.id) / 1000)}:t>.`);
  const g = { leader: it.user.id, crew: [], stage: 'lobby', noise: 0, log: [], token: 0, timer: null, msg: null, channelId: it.channelId, lobbyEnds: Date.now() + wait(120e3) };
  join(g, it.user.id, me(it), pick(Object.keys(ROLES)));
  game = g;
  await it.update({ components: [] }).catch(() => {});
  try {
    g.msg = await it.channel.send(view(g));
  } catch (e) { game = null; warn(`Сейф: ${e.message}`); return; }
  info(`🕵️ ${me(it)} заглянул(а) в сейф Клода — собирается банда`);
  discover('u:1', it.user.id, { channel: it.channel });
  timer(g, 120e3, () => start(g));
}

async function cancel(g, it) {
  clearTimeout(g.timer);
  game = null;
  const e = new EmbedBuilder().setColor(0x2a2a35).setTitle('🕵️ Ограбление казны Клода').setDescription('Банда разошлась, так и не начав. Клод перевернулся на другой бок 💤');
  const payload = { embeds: [e], components: [], attachments: [], files: [] };
  if (it) await it.update(payload).catch(() => {}); else await g.msg?.edit(payload).catch(() => {});
}

async function start(g, it) {
  if (g.stage !== 'lobby') return;
  if (!g.crew.length) return cancel(g, it);
  kv.set('ar1:night', local().key);
  g.stage = 'entry';
  g.log.push(`🕶️ Банда из ${g.crew.length} чел. выдвигается к дому Клода.`);
  for (const c of g.crew) bump(c.uid, 'heists');
  timer(g, 90e3, async () => { addNoise(g, 2, '⏳ Банда топчется у двери — залаяла соседская собака.'); if (!(await caught(g))) await toCams(g); });
  await render(g, it);
}

async function toCams(g, it) {
  g.stage = 'cams';
  const len = 4 + (g.crew.length >= 3 ? 1 : 0);
  g.cams = { seq: Array.from({ length: len }, () => rnd(COLORS.length)), pos: 0, mistakes: 0, hidden: false };
  timer(g, has(g, 'hacker') ? 7000 : 4000, async () => {
    g.cams.hidden = true;
    await render(g);
    timer(g, 50e3, async () => { addNoise(g, 2, '⏳ Не успели — камеры засекли тени.'); if (!(await caught(g))) await toSafe(g); });
  });
  await render(g, it);
}

async function toSafe(g, it) {
  g.stage = 'safe';
  const code = Array.from({ length: 4 }, () => 1 + rnd(6));
  g.safe = { code, tries: [], max: 8 + (has(g, 'cracker') ? 2 : 0), kicked: false, opened: false, peek: null, notes: [] };
  if (has(g, 'hacker')) { const i = rnd(4); g.safe.peek = i; g.safe.notes.push(`💻 Хакер подсмотрел: **${i + 1}-я** цифра — **${code[i]}**`); }
  if (has(g, 'scout')) g.safe.notes.push(`👀 Наводчик: ${new Set(code).size < 4 ? 'в коде **есть** повторяющиеся цифры' : 'все цифры **разные**'}`);
  timer(g, 5 * 60e3, async () => { g.log.push('⏳ Замок заблокировался по таймеру.'); await toEscape(g); });
  await render(g, it);
}

async function toEscape(g, it) {
  g.stage = 'escape';
  g.loot = lootFor(g);
  timer(g, 60e3, async () => { g.log.push('⏳ Кто-то запаниковал и рванул в лес — все за ним!'); await escape(g, 'forest'); });
  await render(g, it);
}

async function escape(g, way, it) {
  const ok = rand01() < chances(g)[way];
  g.log.push(ok
    ? { car: '🚗 Визг шин — и тишина. Ушли!', forest: '🌲 Через кусты и овраги — ушли! Правда, мешок порвался.', sleep: '😴 Клод открыл один глаз, решил, что это сон, и захрапел дальше.' }[way]
    : { car: '🚗 Машина не завелась. Фары соседей. Конец.', forest: '🌲 Заблудились в трёх соснах до рассвета.', sleep: '😴 Клод открыл один глаз… и включил свет.' }[way]);
  await finish(g, ok, way, it);
}

/** Строка с кодом: сколько на месте (bulls) и сколько есть, но не там (cows) */
export function score(code, guess) {
  let bulls = 0;
  const cc = {}, gc = {};
  for (let i = 0; i < code.length; i++) {
    if (code[i] === guess[i]) bulls++;
    else { cc[code[i]] = (cc[code[i]] || 0) + 1; gc[guess[i]] = (gc[guess[i]] || 0) + 1; }
  }
  let cows = 0;
  for (const k of Object.keys(gc)) cows += Math.min(gc[k], cc[k] || 0);
  return { bulls, cows };
}

async function finish(g, ok, way, it) {
  clearTimeout(g.timer);
  g.token++;
  g.stage = 'done';
  g.ok = ok;
  const names = g.crew.map((c) => c.name);
  if (ok) {
    let amount = way === 'forest' ? Math.floor(g.loot * 0.75) : g.loot;
    if (amount > 0 && !fromPurse(amount, 'ограбление', names.join(', '))) amount = 0;
    const share = Math.floor(amount / g.crew.length);
    g.crew.forEach((c, i) => {
      const n = share + (i === 0 ? amount - share * g.crew.length : 0);
      if (n > 0) addCoins(c.uid, n, 'ограбление казны Клода');
      bump(c.uid, 'heists_won');
    });
    let item = null;
    if (g.safe?.opened && rand01() < 0.35) {
      const row = db.prepare("SELECT id, item FROM inv WHERE user_id = 'claude' AND id NOT IN (SELECT inv_id FROM market) ORDER BY RANDOM() LIMIT 1").get();
      const def = row && itemDef(row.item);
      if (def) { const c = pick(g.crew); moveItem(row.id, c.uid); item = { def, to: c.name, id: row.item }; }
    }
    g.result = { amount, share, item };
  } else {
    const fines = g.crew.map((c) => {
      const fine = Math.min(100, Math.floor(wallet(c.uid).coins * 0.2));
      if (fine > 0) { addCoins(c.uid, -fine, 'штраф: попался на ограблении'); toPurse(fine, 'штраф', 'ограбление', c.uid); }
      kv.set(`ar1:jail:${c.uid}`, Date.now() + 24 * 3.6e6);
      return { name: c.name, fine };
    });
    g.result = { fines };
  }
  const mem = { ts: Date.now(), names, ok, amount: g.result.amount || 0, item: g.result.item ? `${g.result.item.def.em} ${g.result.item.def.ru}` : null, channelId: g.channelId };
  kv.set('ar1:memory', mem);
  kv.set('ar1:morning', { ...mem, pending: true });
  info(`🕵️ Ограбление: ${names.join(', ')} — ${ok ? `ушли, ${mem.amount} монет` : 'попались'} (тревога ${g.noise})`);
  await render(g, it);
  if (game === g) game = null;
}

/* ============================ кнопки ============================ */
export async function onComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('ar1:')) return false;
  const [, action, arg] = id.split(':');
  if (action === 'open') { await open(it); return true; }
  const g = game;
  if (!g || (it.message && g.msg && it.message.id !== g.msg.id)) { await eph(it, '🕵️ Это ограбление уже закончилось.'); return true; }
  const uid = it.user.id;

  if (action === 'role') {
    if (g.stage !== 'lobby') return eph(it, 'Поздно — банда уже вышла.'), true;
    if (jailedUntil(uid) > Date.now()) return eph(it, `🚔 Тебя ещё ищут — до <t:${Math.floor(jailedUntil(uid) / 1000)}:t>.`), true;
    const role = it.values?.[0];
    if (!ROLES[role]) return true;
    if (has(g, role) && roleOf(g, uid) !== role) return eph(it, 'Эту роль уже заняли — выбери другую.'), true;
    if (!roleOf(g, uid) && g.crew.length >= 4) return eph(it, 'Банда уже в полном составе.'), true;
    join(g, uid, me(it), role);
    await render(g, it);
    return true;
  }
  if (!roleOf(g, uid)) { await eph(it, '🤫 Ты не в банде. Не мешай профессионалам.'); return true; }

  if (action === 'leave' && g.stage === 'lobby') {
    g.crew = g.crew.filter((c) => c.uid !== uid);
    if (!g.crew.length) { await cancel(g, it); return true; }
    if (g.leader === uid) g.leader = g.crew[0].uid;
    await render(g, it);
  } else if (action === 'go' && g.stage === 'lobby') {
    if (uid !== g.leader) return eph(it, '👑 Выход объявляет главарь.'), true;
    await start(g, it);
  } else if (action === 'route' && g.stage === 'entry' && ROUTES[arg]) {
    if (arg === 'window') addNoise(g, has(g, 'scout') ? 0 : 1, has(g, 'scout') ? '🪟 Наводчик знал, какое окно не скрипит. Ни звука.' : '🪟 Окно скрипнуло. Все замерли.');
    if (arg === 'door') addNoise(g, has(g, 'cracker') ? 0 : 3, has(g, 'cracker') ? '🚪 Взломщик открыл замок шпилькой. Щёлк — и всё.' : '🚪 Замок пришлось ломать. ГРОХОТ.');
    if (arg === 'vent') { const n = rnd(3) + (has(g, 'muscle') ? 2 : 0); addNoise(g, n, has(g, 'muscle') ? '🕳️ Громила застрял в вентиляции и долго пыхтел.' : n ? '🕳️ В вентиляции что-то загремело.' : '🕳️ Проползли как мыши.'); }
    if (!(await caught(g, it))) await toCams(g, it);
  } else if (action === 'cam' && g.stage === 'cams') {
    const c = g.cams;
    if (!c.hidden) return eph(it, '👀 Сначала запомните порядок!'), true;
    if (Number(arg) === c.seq[c.pos]) {
      c.pos++;
      if (c.pos >= c.seq.length) { g.log.push('📹 Камеры зациклены на пустом коридоре.'); await toSafe(g, it); } else await render(g, it);
      return true;
    }
    c.mistakes++; c.pos = 0;
    addNoise(g, 1, `📹 ${me(it)} ошибся(лась) — камера дёрнулась.`);
    if (await caught(g, it)) return true;
    if (c.mistakes >= 3) { addNoise(g, 1, '📹 Камеры засекли движение!'); if (!(await caught(g, it))) await toSafe(g, it); return true; }
    await render(g, it);
  } else if (action === 'code' && g.stage === 'safe') {
    const modal = new ModalBuilder().setCustomId('ar1:codeM').setTitle('🔢 Кодовый замок');
    modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('code').setLabel('4 цифры от 1 до 6').setPlaceholder('например, 1234').setStyle(TextInputStyle.Short).setMinLength(4).setMaxLength(7).setRequired(true)));
    await it.showModal(modal);
  } else if (action === 'codeM' && g.stage === 'safe') {
    const s = String(it.fields.getTextInputValue('code') || '').replace(/\s/g, '');
    if (!/^[1-6]{4}$/.test(s)) return eph(it, 'Нужно ровно 4 цифры от 1 до 6, например **1234**'), true;
    const guess = [...s].map(Number);
    const { bulls, cows } = score(g.safe.code, guess);
    g.safe.tries.push({ guess, bulls, cows, by: me(it) });
    if (bulls === 4) { g.safe.opened = true; g.log.push(`🔓 ${me(it)} подобрал(а) код! Дверца поддалась.`); await toEscape(g, it); return true; }
    if (g.safe.tries.length > 4) addNoise(g, 1, '🔢 Замок обиженно пискнул.');
    if (await caught(g, it)) return true;
    if (g.safe.tries.length >= g.safe.max) { g.log.push('🔒 Попытки кончились — замок заблокирован.'); await toEscape(g, it); return true; }
    await render(g, it);
  } else if (action === 'kick' && g.stage === 'safe') {
    if (roleOf(g, uid) !== 'muscle') return eph(it, '💪 Выбивать дверцы умеет только Громила.'), true;
    if (g.safe.kicked) return eph(it, 'Уже пробовали — дверца погнулась, но держится.'), true;
    g.safe.kicked = true;
    g.safe.tries.push({ kick: true, by: me(it) });
    if (rand01() < 0.45) {
      g.safe.opened = true;
      addNoise(g, 3, '💪 БАМ! Громила выбил дверцу сейфа!');
      if (!(await caught(g, it))) await toEscape(g, it);
      return true;
    }
    addNoise(g, 2, '💪 БАМ… дверца выдержала. В доме кто-то заворочался.');
    if (await caught(g, it)) return true;
    if (g.safe.tries.length >= g.safe.max) { g.log.push('🔒 Попытки кончились.'); await toEscape(g, it); return true; }
    await render(g, it);
  } else if (action === 'run' && g.stage === 'escape' && WAYS[arg]) {
    await escape(g, arg, it);
  } else {
    await eph(it, 'Сейчас не до этого.');
  }
  return true;
}

/* ============================ утро и память ============================ */
/** Утром Клод обнаруживает пропажу. send(channelId, payload) */
export async function tick(send) {
  const m = kv.get('ar1:morning');
  if (!m?.pending || !send) return;
  const h = hour();
  if (h < 8 || h >= 23) return;
  kv.set('ar1:morning', { ...m, pending: false });
  const names = m.names.map((n) => `**${n}**`).join(', ');
  const mood = getMood();
  if (m.ok) {
    setMood({ valence: clamp(mood.valence - 0.3, -1, 1), irritation: clamp(mood.irritation + 0.3, 0, 1) }, 'ночью ограбили');
    const text = m.amount
      ? `😱 **Клод проснулся и полез в сейф…**\n«ЭТО ЧТО ТАКОЕ?! Где мои **${m.amount}** ${COIN}?!${m.item ? ` И где ${m.item} из моей коллекции?!` : ''}»\n«Я всё видел во сне. ${names}… я запомнил ваши пиксели 😤»`
      : `🤨 **Клод проснулся и заметил царапины на сейфе.**\n«Кто-то ночью пытался его открыть. Не вышло, ха! ${names}, это были вы? Я вас вижу 👀»`;
    await send(m.channelId, { content: text, files: [new AttachmentBuilder(spriteGifPath(m.amount ? 'shocked' : 'thinking'), { name: 'claude.gif' })], allowedMentions: { parse: [] } }).catch((e) => warn(`Сейф: ${e.message}`));
  } else {
    setMood({ valence: clamp(mood.valence + 0.15, -1, 1) }, 'поймал грабителей');
    await send(m.channelId, {
      content: `😏 **Клод сладко потягивается.**\n«Ночью кто-то лез в мой сейф. Сирена, свет, испуганные лица… ${names}, штраф уже у меня. Спасибо за пожертвование! 🧡»`,
      files: [new AttachmentBuilder(spriteGifPath('cool'), { name: 'claude.gif' })], allowedMentions: { parse: [] },
    }).catch((e) => warn(`Сейф: ${e.message}`));
  }
}

/** Строка в системный промпт: Клод помнит ночное происшествие 3 дня */
export function memoryPrompt() {
  const m = kv.get('ar1:memory');
  if (!m || Date.now() - m.ts > 3 * 864e5) return '';
  const when = fmtDate(m.ts);
  return m.ok
    ? (m.amount
      ? `\nНОЧНОЕ ПРОИСШЕСТВИЕ (${when}): пока ты спал, ${m.names.join(', ')} вскрыли твой сейф и унесли ${m.amount} монет${m.item ? ` и ${m.item} из твоей коллекции` : ''}. Ты знаешь, кто это, — то дуешься, то восхищаешься их наглостью. Вспоминай к месту, с юмором, без злобы.`
      : `\nНОЧНОЕ ПРОИСШЕСТВИЕ (${when}): ${m.names.join(', ')} ночью пытались вскрыть твой сейф, но не смогли. Ты слегка злорадствуешь.`)
    : `\nНОЧНОЕ ПРОИСШЕСТВИЕ (${when}): ${m.names.join(', ')} пытались ограбить твой сейф, но попались — сирена, штраф тебе в кошелёк. Ты этим гордишься и иногда подкалываешь их.`;
}

/** Кто-то говорит об ограблении Клода — он нервничает и проговаривается */
export function chatClue(text) {
  if (!/ограб|обчист|украсть у клода|взломать сейф|вскрыть сейф/i.test(text) || !/клод|claude|сейф|казн|кошел/i.test(text)) return null;
  if (Date.now() - (kv.get('ar1:clue') || 0) < 6 * 3.6e6) return null;
  kv.set('ar1:clue', Date.now());
  return 'Кто-то в чате заговорил об ограблении тебя или твоего сейфа. Отреагируй нервно и шутливо: заяви, что днём твой сейф неприступен… и тут же осекись — мол, ночью ты спишь как убитый, но это неважно, забудьте. Больше ничего не объясняй и не упоминай никакие команды.';
}

export const heistActive = () => !!game;
export const __game = () => game;
