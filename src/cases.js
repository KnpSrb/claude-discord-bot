/**
 * 🎰 Кейсы с рулеткой (вместо раскопок).
 *  /case — витрина кейсов: покупаешь, лента предметов крутится в GIF и останавливается на выигрыше.
 *  Один шахтёрский кейс в день — бесплатно (с металлоискателем — два).
 *  В среднем содержимое стоит ~85% цены кейса (как в казино), выручка идёт в кошелёк Клода.
 *  Удача (зелье, кирки, шляпа) в кейсах ограничена ×1.5 — чтобы кейсы никогда не окупались в среднем.
 */
import crypto from 'node:crypto';
import {
  SlashCommandBuilder, EmbedBuilder, MessageFlags, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
} from 'discord.js';
import { kv } from './db.js';
import { CATALOG, iconCanvas } from './catalog.js';
import { RARITY, seenBy } from './items.js';
import { gain, invCfg } from './inventory.js';
import { spend, wallet, COIN, debtBlock } from './economy.js';
import { bump } from './levels.js';
import { gearFor, useCharge } from './buffs.js';
import { toPurse } from './purse.js';
import { Raster, rastersToGif } from './pixel.js';
import { holiday } from './seasonal.js';
import { local } from './time.js';
import { info } from './logger.js';
import * as H from './hidden.js';
import { hooks } from './hooks.js';

const ORDER = ['junk', 'common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'];
const rank = (r) => ORDER.indexOf(r);
const rnd = (n) => crypto.randomInt(n);
const rand01 = () => rnd(1_000_000) / 1_000_000;
const me = (it) => it.member?.displayName || it.user.globalName || it.user.username;
const eph = (it, content) => it.reply({ content, flags: MessageFlags.Ephemeral });
const inSeason = (d) => !d.season || holiday() === d.season;
const RW = { junk: 30, common: 30, uncommon: 12, rare: 4, epic: 1, legendary: 0.15 }; // вес по редкости, если у предмета нет своего
export const LUCK_CAP = 1.5;
export const RTP = 0.85;

// праздник считается раз в минуту — иначе пул пересчитывается на каждом броске
let seasonAt = 0, seasonNow = null;
const season = () => { if (Date.now() - seasonAt > 60e3) { seasonNow = holiday(); seasonAt = Date.now(); } return seasonNow; };
const ALL = () => { const h = season(); return Object.values(CATALOG).filter((d) => !d.hidden && d.cat !== 'box' && d.price > 0 && (!d.season || d.season === h)); };
const poolFilter = (c) => (d) => CASES[c].pool(d) && (CASES[c].ultra || d.rarity !== 'mythic');
export const CASES = {
  mine: { ru: 'Шахтёрский кейс', em: '⛏️', color: '#9aa0a6', desc: 'руда, самоцветы, материалы', pool: (d) => ['ore', 'gem', 'mat'].includes(d.cat), w: (d) => d.dig || RW[d.rarity] / 4 },
  treasure: { ru: 'Кейс кладоискателя', em: '🏺', color: '#c8833a', desc: 'древние находки и самоцветы', pool: (d) => ['art', 'gem'].includes(d.cat), w: (d) => d.dig || RW[d.rarity] / 4 },
  food: { ru: 'Вкусный кейс', em: '🍔', color: '#ff8c1a', desc: 'еда — от яблока до золотого яблока', pool: (d) => d.cat === 'food', w: (d) => d.drop || RW[d.rarity] / 6 },
  alchemy: { ru: 'Алхимический кейс', em: '🧪', color: '#a77bff', desc: 'зелья и редкие материалы', pool: (d) => d.cat === 'potion' || ['slime', 'feather', 'stardust', 'glass'].includes(d.id), w: (d) => RW[d.rarity] },
  cards: { ru: 'Карточный кейс', em: '🃏', color: '#d97757', desc: 'одна карточка из 4 серий', pool: (d) => d.cat === 'card', w: (d) => d.pack },
  gifts: { ru: 'Подарочный кейс', em: '🎁', color: '#ff7eb6', desc: 'подарки и декор', pool: (d) => ['gift', 'decor'].includes(d.cat), w: (d) => RW[d.rarity] },
  master: { ru: 'Кейс мастера', em: '🛠️', color: '#62a8ff', desc: 'инструменты и слитки', pool: (d) => d.cat === 'tool' || ['iron_ingot', 'gold_ingot', 'gear', 'spring', 'battery'].includes(d.id), w: (d) => RW[d.rarity] },
  legend: { ru: 'Легендарный кейс', em: '🔮', color: '#ffd34d', desc: 'только редкое, эпическое и легендарное', pool: (d) => rank(d.rarity) >= 3 && rank(d.rarity) <= 5, w: (d) => ({ rare: 60, epic: 12, legendary: 1.2 }[d.rarity]) },
  // ультра-дорогие: эпическое, легендарное и мифические сокровища
  diamond: { ru: 'Алмазный кейс', em: '💎', color: '#7ad8f0', ultra: true, desc: 'эпическое и легендарное, шанс на мифическое', pool: (d) => rank(d.rarity) >= 4, w: (d) => byTier('diamond', d, { epic: 70, legendary: 28, mythic: 2 }) },
  royal: { ru: 'Королевский кейс', em: '👑', color: '#ff9f43', ultra: true, desc: 'легендарное или мифическое', pool: (d) => rank(d.rarity) >= 5, w: (d) => byTier('royal', d, { legendary: 80, mythic: 20 }) },
  cosmic: { ru: 'Космический кейс', em: '🌌', color: '#ff4fd8', ultra: true, desc: 'только мифические сокровища', pool: (d) => d.rarity === 'mythic', w: (d) => 10000 / d.price },
};
const pools = new Map();
const poolOf = (c) => { const key = `${c}:${season() || ''}`; if (!pools.has(key)) pools.set(key, ALL().filter(poolFilter(c))); return pools.get(key); };
/** Доля уровня редкости делится поровну между предметами этого уровня */
const tierCache = new Map();
function byTier(c, d, shares) {
  const key = `${c}:${season() || ''}`;
  let m = tierCache.get(key);
  if (!m) { m = {}; for (const x of poolOf(c)) m[x.rarity] = (m[x.rarity] || 0) + 1; tierCache.set(key, m); }
  return shares[d.rarity] / m[d.rarity];
}
const weightOf = (c, d, luck = 1) => CASES[c].w(d) * (rank(d.rarity) >= 3 ? luck : 1);
/** Средняя стоимость содержимого */
export function caseEV(c, luck = 1) {
  const p = poolOf(c), W = p.reduce((a, d) => a + weightOf(c, d, luck), 0);
  return p.reduce((a, d) => a + (weightOf(c, d, luck) / W) * d.price, 0);
}
// цена: ~85% возврата, и даже с максимальной удачей кейс в среднем не окупается
export const casePrice = (c) => Math.max(5, Math.ceil(Math.max(caseEV(c) / RTP, caseEV(c, LUCK_CAP) / 0.97)));
export function rollCase(c, { luck = 1, compass = false } = {}) {
  let p = poolOf(c);
  if (compass && p.some((d) => rank(d.rarity) >= 3)) p = p.filter((d) => rank(d.rarity) >= 3);
  const ws = p.map((d) => weightOf(c, d, luck)), W = ws.reduce((a, b) => a + b, 0);
  let x = rand01() * W;
  for (let i = 0; i < p.length; i++) if ((x -= ws[i]) < 0) return p[i];
  return p[p.length - 1];
}
const luckFor = (uid) => Math.min(LUCK_CAP, gearFor(uid, 'case').luck);

/* ============================ рулетка ============================ */
const TW = 84, TH = 100, GAP = 6, STRIP = 40, WIN_AT = 34;
export function renderRouletteGif(c, prize, { title = '', png = false } = {}) {
  const C = CASES[c];
  // лента: случайные предметы из кейса (редкие чуть чаще — для азарта), выигрыш на позиции WIN_AT
  const pool = poolOf(c);
  const strip = Array.from({ length: STRIP }, () => {
    const ws = pool.map((d) => CASES[c].w(d) * (rank(d.rarity) >= 3 ? 3 : 1)), W = ws.reduce((a, b) => a + b, 0);
    let x = rand01() * W; for (let i = 0; i < pool.length; i++) if ((x -= ws[i]) < 0) return pool[i];
    return pool[0];
  });
  strip[WIN_AT] = prize;
  const W = 520, Hh = 236, top = 44, cx = W / 2;
  const step = TW + GAP;
  const jitter = rnd(TW - 24) - (TW - 24) / 2;
  const finalOff = WIN_AT * step + TW / 2 - cx + jitter;
  const startOff = TW / 2 - cx + 2 * step;
  const canv = new Map();
  const icon = (d) => { if (!canv.has(d.id)) canv.set(d.id, iconCanvas(d)); return canv.get(d.id); };
  const N = 38;
  const frames = [], delays = [];
  for (let f = 0; f <= N; f++) {
    const t = f / N;
    const ease = 1 - Math.pow(1 - t, 3.2);
    const off = Math.round(startOff + (finalOff - startOff) * ease);
    const last = f === N;
    const r = new Raster(W, Hh, '#17130f');
    r.text(title || C.ru, cx, 12, { k: 2, color: C.color, align: 'center' });
    r.rect(0, top - 6, W, TH + 12, '#0f0c0a');
    for (let i = 0; i < STRIP; i++) {
      const x = i * step - off;
      if (x + TW < 0 || x > W) continue;
      const d = strip[i];
      const win = last && i === WIN_AT;
      const col = RARITY[d.rarity].color;
      r.rect(x, top, TW, TH, win ? '#2f2820' : '#221c17');
      r.rect(x, top + TH - 6, TW, 6, col);
      if (win) r.frame(x - 2, top - 2, TW + 4, TH + 4, 3, col);
      const ic = icon(d);
      const k = Math.max(2, Math.min(5, Math.floor(Math.min((TW - 16) / ic.w, (TH - 26) / ic.h))));
      r.sprite(ic, Math.round(x + (TW - ic.w * k) / 2), Math.round(top + 6 + (TH - 26 - ic.h * k) / 2), k);
    }
    // затемнение по краям
    r.rect(0, top - 6, 6, TH + 12, '#17130f'); r.rect(W - 6, top - 6, 6, TH + 12, '#17130f');
    // стрелка-маркер
    const mk = last ? RARITY[prize.rarity].color : '#ffd34d';
    r.rect(cx - 1, top - 10, 3, TH + 20, mk);
    for (let k = 0; k < 6; k++) { r.rect(cx - 6 + k, top - 14 + k, 13 - k * 2, 1, mk); r.rect(cx - 6 + k, top + TH + 13 - k, 13 - k * 2, 1, mk); }
    if (last) {
      const R = RARITY[prize.rarity];
      r.rect(10, top + TH + 20, W - 20, 54, '#26201a');
      r.frame(10, top + TH + 20, W - 20, 54, 3, R.color);
      r.text(prize.ru, cx, top + TH + 28, { k: prize.ru.length > 24 ? 1 : 2, color: R.color, align: 'center' });
      r.text(`${R.ru} - ЦЕНА ${prize.price}`, cx, top + TH + 52, { k: 2, color: '#f3ebe1', align: 'center' });
    }
    frames.push(r);
    delays.push(last ? 65000 : f < N - 12 ? 4 : f < N - 5 ? 7 : f < N - 1 ? 13 : 30);
  }
  return png ? frames.at(-1).png() : rastersToGif(frames, delays);
}

/* ============================ витрина ============================ */
const freeLeft = (uid) => {
  const n = (gearFor(uid, 'case').extra ? 2 : 1) + (hooks.extraFreeCases?.() || 0);
  return Math.max(0, n - (kv.get(`caseFree:${uid}:${local().key}`) || 0));
};
const paidToday = (uid) => kv.get(`casePaid:${uid}:${local().key}`) || 0;
function caseMenu(uid) {
  const lines = Object.entries(CASES).map(([k, c], i, arr) => {
    const p = poolOf(k);
    const best = [...p].sort((a, b) => b.price - a.price).slice(0, 3).map((d) => d.em).join('');
    const head = c.ultra && !arr[i - 1]?.[1].ultra ? '\n💠 **УЛЬТРА**\n' : '';
    return `${head}${c.em} **${c.ru}** — **${casePrice(k)}** ${COIN}\n-# ${c.desc} · лучшее внутри: ${best}`;
  });
  const free = freeLeft(uid);
  const embed = new EmbedBuilder().setColor(0xffd34d).setTitle('🎰 Кейсы')
    .setDescription(`${lines.join('\n')}\n\nЛента крутится и останавливается на твоём предмете. В среднем содержимое стоит около ${Math.round(RTP * 100)}% цены кейса — это лотерея 🙂`)
    .setFooter({ text: `У тебя ${wallet(uid).coins} монет · куплено сегодня ${paidToday(uid)}/${invCfg().casesPerDay} · бесплатный шахтёрский кейс: ${free ? `есть (${free})` : 'завтра'}` });
  return {
    embeds: [embed], files: [], attachments: [], flags: MessageFlags.Ephemeral,
    components: [
      new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('kc:buy').setPlaceholder('🎰 Купить и открыть…')
        .addOptions(Object.entries(CASES).map(([k, c]) => ({ label: `${c.ru} — ${casePrice(k)}`, value: k, emoji: c.em, description: c.desc.slice(0, 100) })))),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('kc:free').setLabel(free ? 'Бесплатный кейс' : 'Бесплатный — завтра').setEmoji('🎁').setStyle(ButtonStyle.Success).setDisabled(!free),
        new ButtonBuilder().setCustomId('inv:home').setLabel('Инвентарь').setEmoji('🎒').setStyle(ButtonStyle.Secondary),
      ),
    ],
  };
}

/* ============================ открытие ============================ */
const opening = new Set(); // защита от двойного клика
async function openCase(it, c, { free = false } = {}) {
  const uid = it.user.id;
  const cfg = invCfg();
  if (!CASES[c]) return eph(it, 'Нет такого кейса');
  if (opening.has(uid)) return eph(it, 'Подожди, рулетка ещё крутится 🎰');
  const price = casePrice(c);
  if (free) {
    if (c !== 'mine' || !freeLeft(uid)) return eph(it, 'Бесплатный кейс уже открыт сегодня — приходи завтра 🎁');
    kv.set(`caseFree:${uid}:${local().key}`, (kv.get(`caseFree:${uid}:${local().key}`) || 0) + 1);
  } else {
    const debt = debtBlock(uid);
    if (debt) return eph(it, debt);
    if (paidToday(uid) >= cfg.casesPerDay) return eph(it, `🎰 На сегодня хватит — ${cfg.casesPerDay} кейсов в день. Завтра новые!`);
    if (!spend(uid, price, `кейс: ${c}`)) return eph(it, `Не хватает: кейс стоит ${price}, у тебя ${wallet(uid).coins} ${COIN}`);
    kv.set(`casePaid:${uid}:${local().key}`, paidToday(uid) + 1);
    toPurse(price, 'кейсы', CASES[c].ru, uid);
  }
  opening.add(uid);
  try {
    const compass = useCharge(uid, 'compass');
    const prize = rollCase(c, { luck: luckFor(uid), compass });
    const { notes } = gain(uid, prize.id);
    bump(uid, 'cases');
    const sec = H.onCase(uid, it, prize, c);
    if (sec) notes.push(sec.trim());
    const extra = hooks.caseOpened?.(uid, c) || null;
    if (extra?.note) notes.push(extra.note);
    const first = seenBy(uid).find((s) => s.item === prize.id)?.n === 1;
    const gif = renderRouletteGif(c, prize, { title: `${CASES[c].ru}${free ? ' (БЕСПЛАТНО)' : ''}` });
    const head = `🎰 **${me(it)}** открывает ${CASES[c].em} **${CASES[c].ru}**${free ? ' _(бесплатный)_' : ` за ${price} ${COIN}`}…`;
    const R = RARITY[prize.rarity];
    const result = `${head}\n${R.em} Выпало: ${prize.em} **${prize.ru}** (${R.ru}, ${prize.price} ${COIN})${first ? ' 📖 _новое в коллекции!_' : ''}${compass ? ' 🧭' : ''}${notes.length ? `\n${notes.join('\n')}` : ''}`;
    const buttons = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`kc:again:${c}`).setLabel(`Ещё · ${price}`).setEmoji(CASES[c].em).setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`inv:sell1:${prize.id}`).setLabel(`Продать · ${prize.price}`).setEmoji('💰').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('kc:menu').setLabel('Кейсы').setEmoji('🎰').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('inv:home').setLabel('Инвентарь').setEmoji('🎒').setStyle(ButtonStyle.Secondary),
    );
    if (extra?.button) buttons.addComponents(extra.button);
    await it.reply({ content: head, files: [new AttachmentBuilder(gif, { name: 'case.gif' })], components: [], allowedMentions: { parse: [] } });
    if (rank(prize.rarity) >= 6) info(`💠 ${it.user.username} выбил(а) МИФИЧЕСКОЕ: ${prize.ru}`);
    if (rank(prize.rarity) >= 5) info(`🎰 ${it.user.username} выбил(а) из кейса легенду: ${prize.ru}`);
    // текст с результатом — когда лента остановится (~3 с)
    setTimeout(() => {
      it.editReply({ content: result, components: [buttons], allowedMentions: { parse: [] } }).catch(() => {});
      if (rank(prize.rarity) >= 5) it.channel?.send({ content: rank(prize.rarity) >= 6 ? `💠💠💠 **${me(it)}** выбил(а) из кейса **МИФИЧЕСКОЕ** сокровище: ${prize.em} **${prize.ru}** (${prize.price} ${COIN})! 💠💠💠` : `🌟 **${me(it)}** выбил(а) из кейса легендарное: ${prize.em} **${prize.ru}**!`, allowedMentions: { parse: [] } }).catch(() => {});
    }, 3600).unref?.();
    return prize;
  } finally {
    setTimeout(() => opening.delete(uid), 3000).unref?.();
  }
}

/* ============================ команды ============================ */
export const caseCommands = [
  new SlashCommandBuilder().setName('case').setDescription('🎰 Кейсы: купи и открой — лента-рулетка остановится на твоём предмете'),
].map((c) => c.toJSON());

export async function onCaseCommand(it) {
  if (it.commandName !== 'case') return false;
  if (invCfg().enabled === false) { await eph(it, 'Кейсы выключены'); return true; }
  await it.reply(caseMenu(it.user.id));
  return true;
}

export async function onCaseComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('kc:')) return false;
  const [, action, arg] = id.split(':');
  if (action === 'menu') await (it.message?.flags?.has?.(MessageFlags.Ephemeral) ? it.update(caseMenu(it.user.id)) : it.reply(caseMenu(it.user.id)));
  else if (action === 'buy' && it.isStringSelectMenu()) await openCase(it, it.values[0]);
  else if (action === 'again') await openCase(it, arg);
  else if (action === 'free') await openCase(it, 'mine', { free: true });
  else return false;
  return true;
}

/** Для панели и проверки экономики */
export function caseStats() {
  return Object.entries(CASES).map(([k, c]) => ({ id: k, ru: `${c.em} ${c.ru}`, price: casePrice(k), ev: caseEV(k), evLuck: caseEV(k, LUCK_CAP), items: poolOf(k).length }));
}
