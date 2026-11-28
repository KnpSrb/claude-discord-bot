/**
 * 📋 Доска заказов Клода (/orders).
 * Каждый день — три заказа: «принеси предметы — получи монеты». Платит Клод из своего кошелька.
 * Зачем (по анализу экономики): почти весь оборот монет шёл через казино, а честно заработать было негде;
 * предметы лежали без дела, рынок стоял, а у Клода копились монеты. Заказы дают заработок тем, кто на мели,
 * создают спрос на предметы (их можно добыть в кейсах, на рыбалке, в чате или купить на рынке)
 * и возвращают в оборот монеты из кошелька Клода. Каждый заказ можно сдать раз в день.
 * Бюджет: не больше 30% кошелька Клода в день (settings.orders.budgetShare).
 */
import {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags,
} from 'discord.js';
import { db, kv } from './db.js';
import { getSettings } from './settings.js';
import { CATALOG, iconCanvas } from './catalog.js';
import { FISH, RARITY, itemDef, itemCanvas, removeItem } from './items.js';
import { addCoins, COIN } from './economy.js';
import { addXp, bump } from './levels.js';
import { purse, fromPurse } from './purse.js';
import { holiday } from './seasonal.js';
import { local, hash } from './time.js';
import { Raster } from './pixel.js';
import { info } from './logger.js';

export const ordersCfg = () => ({ enabled: true, budgetShare: 0.3, ...(getSettings().orders || {}) });
const eph = (it, content) => it.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});

/* ---------- генерация заказов на день (одинаковая для всех) ---------- */
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const KINDS = [
  { ru: 'Для кухни', em: '🍳', pool: (h) => Object.values(CATALOG).filter((d) => d.cat === 'food' && !d.hidden && d.id !== 'egg' && d.price > 0 && (!d.season || d.season === h) && ['common', 'uncommon'].includes(d.rarity)) },
  { ru: 'Для мастерской', em: '🔧', pool: () => Object.values(CATALOG).filter((d) => ['mat', 'ore', 'art', 'gem'].includes(d.cat) && !d.hidden && d.price > 0 && ['common', 'uncommon', 'rare'].includes(d.rarity)) },
  { ru: 'Для аквариума', em: '🐠', pool: () => FISH.filter((f) => !f.chest && !f.junk && ['common', 'uncommon', 'rare'].includes(f.rarity)) },
];
const QUOTES = ['Как раз для супа!', 'Это пойдёт в коллекцию.', 'Ровно то, что я искал!', 'Спасибо, выручил(а)!', 'Записываю тебя в список лучших поставщиков 📒', 'Ммм, качество что надо.'];
export function ordersFor(day = local().key) {
  const r = rng(hash(`orders:${day}`));
  const h = holiday();
  return KINDS.map((k) => {
    const pool = k.pool(h);
    const d = pool[Math.floor(r() * pool.length)];
    const price = d.price || 1;
    const qty = Math.max(1, Math.min(4, Math.round(30 / Math.max(3, price))));
    return { kind: k.ru, kem: k.em, item: d.id, qty, reward: Math.max(12, Math.round(price * qty * 1.6) + 10), xp: 4 * qty + 4 };
  });
}

/* ---------- бюджет Клода на заказы ---------- */
function budget(day = local().key) {
  let b = kv.get(`ordBudget:${day}`);
  if (!b) { b = { budget: Math.floor(purse() * ordersCfg().budgetShare), spent: 0 }; kv.set(`ordBudget:${day}`, b); }
  return b;
}
const doneKey = (uid, day = local().key) => `ordDone:${day}:${uid}`;
const doneOf = (uid) => kv.get(doneKey(uid)) || [];
const freeRows = (uid, item) => db.prepare('SELECT id FROM inv WHERE user_id = ? AND item = ? AND id NOT IN (SELECT inv_id FROM market) ORDER BY ts').all(uid, item).map((r) => r.id);

/* ---------- картинка: пробковая доска с тремя листками ---------- */
function renderBoard(orders, uid) {
  const W = 480, H = 210;
  const r = new Raster(W, H, '#8e5a33');
  r.rect(8, 8, W - 16, H - 16, '#b8834a');
  for (let i = 0; i < 160; i++) r.rect(10 + ((i * 97) % (W - 22)), 10 + ((i * 53) % (H - 22)), 2, 2, i % 3 ? '#a8733a' : '#c8935a');
  r.text('ЗАКАЗЫ КЛОДА', W / 2, 16, { k: 2, color: '#3a2414', align: 'center' });
  const done = doneOf(uid);
  orders.forEach((o, i) => {
    const x = 22 + i * 152, y = 40, w = 132, h = 150;
    r.rect(x + 3, y + 3, w, h, '#6b4226');
    r.rect(x, y, w, h, '#f4f0e8');
    r.rect(x + w / 2 - 4, y - 4, 8, 8, ['#e5484d', '#62a8ff', '#5ed38a'][i]); // кнопка-гвоздик
    r.text(`№${i + 1}`, x + 8, y + 10, { k: 1, color: '#6f665d' });
    const c = o.kind === 'Для аквариума' ? itemCanvas(o.item) : iconCanvas(CATALOG[o.item]);
    const k = Math.max(2, Math.floor(56 / Math.max(c.w, c.h)));
    r.sprite(c, x + Math.floor((w - c.w * k) / 2), y + 26, k);
    r.text(`X${o.qty}`, x + w / 2, y + 96, { k: 2, color: '#2a2018', align: 'center' });
    r.text(`${o.reward} МОНЕТ`, x + w / 2, y + 122, { k: 1, color: '#8e5a33', align: 'center' });
    if (done.includes(i)) {
      r.frame(x + 14, y + 52, w - 28, 34, 3, '#3fa86a');
      r.text('СДАНО', x + w / 2, y + 62, { k: 2, color: '#3fa86a', align: 'center' });
    }
  });
  return r.png();
}

/* ---------- вид ---------- */
export function ordersView(uid) {
  const day = local().key;
  const orders = ordersFor(day);
  const done = doneOf(uid);
  const b = budget(day);
  const lines = orders.map((o, i) => {
    const d = itemDef(o.item);
    const have = freeRows(uid, o.item).length;
    const st = done.includes(i) ? '✅ сдано' : have >= o.qty ? '🟢 можно сдать' : `у тебя ${have}/${o.qty}`;
    return `**${i + 1}. ${o.kem} ${o.kind}:** ${d.em} **${d.ru}** ×${o.qty} — **${o.reward}** ${COIN} (+${o.xp} XP) · ${st}`;
  });
  const left = Math.max(0, b.budget - b.spent);
  const e = new EmbedBuilder().setColor(0xc8833a).setTitle(`📋 Заказы Клода на ${day.slice(8)}.${day.slice(5, 7)}`)
    .setDescription(`Принеси — и Клод заплатит из своего кошелька. Каждый заказ можно сдать раз в день.\n\n${lines.join('\n')}\n\n-# Где взять: кейсы (/case), рыбалка (/fish), находки в чате, лавка (/lavka) или рынок (/market). Новые заказы — в полночь.`)
    .setImage('attachment://orders.png')
    .setFooter({ text: `Бюджет Клода на заказы сегодня: осталось ${left} из ${b.budget} монет` });
  const row = new ActionRowBuilder().addComponents(
    ...orders.map((o, i) => new ButtonBuilder().setCustomId(`ord:give:${i}`).setLabel(`Сдать №${i + 1}`).setEmoji('📦').setStyle(ButtonStyle.Success)
      .setDisabled(done.includes(i) || freeRows(uid, o.item).length < o.qty || left < o.reward)),
    new ButtonBuilder().setCustomId('ord:refresh').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [e], components: [row], files: [new AttachmentBuilder(renderBoard(orders, uid), { name: 'orders.png' })], attachments: [], flags: MessageFlags.Ephemeral };
}

/** Сдать заказ i. { text } или { error } */
export function deliver(uid, i) {
  const day = local().key;
  const o = ordersFor(day)[i];
  if (!o) return { error: 'Нет такого заказа' };
  const done = doneOf(uid);
  if (done.includes(i)) return { error: 'Этот заказ ты уже сдал(а) сегодня 🙂' };
  const rows = freeRows(uid, o.item);
  const d = itemDef(o.item);
  if (rows.length < o.qty) return { error: `Нужно ${d.em} ${d.ru} ×${o.qty}, у тебя ${rows.length}` };
  const b = budget(day);
  if (b.budget - b.spent < o.reward) return { error: 'На сегодня бюджет Клода на заказы закончился. Завтра будут новые!' };
  if (!fromPurse(o.reward, 'заказы', `${d.ru} ×${o.qty}`, uid)) return { error: 'У Клода сейчас не хватает монет, чтобы заплатить 😅' };
  for (const id of rows.slice(0, o.qty)) removeItem(id);
  addCoins(uid, o.reward, `заказ Клода: ${d.ru} ×${o.qty}`);
  const lvl = addXp(uid, o.xp);
  kv.set(`ordBudget:${day}`, { ...b, spent: b.spent + o.reward });
  kv.set(doneKey(uid, day), [...done, i]);
  bump(uid, 'orders_done');
  info(`📋 Заказ №${i + 1} (${o.item} ×${o.qty}) сдан: +${o.reward}`);
  const quote = QUOTES[(hash(uid + day) + i) % QUOTES.length];
  return { text: `📦 Клод забирает ${d.em} **${d.ru}** ×${o.qty}: «${quote}»\n**+${o.reward}** ${COIN} · +${o.xp} XP${lvl.level > lvl.before ? ` — 🆙 уровень ${lvl.level}!` : ''}` };
}

/* ---------- команды ---------- */
export const ordersCommands = [
  new SlashCommandBuilder().setName('orders').setDescription('📋 Заказы Клода: принеси предметы — получи монеты (новые каждый день)'),
].map((c) => c.toJSON());

export async function onOrdersCommand(it) {
  if (it.commandName !== 'orders') return false;
  if (ordersCfg().enabled === false) { await eph(it, 'Заказы выключены'); return true; }
  await it.reply(ordersView(it.user.id));
  return true;
}

export async function onOrdersComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('ord:')) return false;
  const [, action, arg] = id.split(':');
  const uid = it.user.id;
  if (action === 'refresh') { await it.update(ordersView(uid)).catch(() => {}); return true; }
  if (action === 'give') {
    const r = deliver(uid, Number(arg));
    if (r.error) { await eph(it, `🙅 ${r.error}`); return true; }
    await it.update(ordersView(uid)).catch(() => {});
    await it.followUp({ content: r.text, flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  return false;
}

/** Для панели */
export function ordersStats() {
  const day = local().key;
  const b = budget(day);
  return { orders: ordersFor(day).map((o) => ({ ...o, ru: itemDef(o.item)?.ru })), budget: b.budget, spent: b.spent };
}
