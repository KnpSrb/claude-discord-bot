/**
 * 🎒 Инвентарь: ~160 предметов в 11 разделах (+ рыба и купоны).
 *  Откуда: /case — кейсы с рулеткой (cases.js), случайные находки за сообщения в чате,
 *          сундуки и паки, бутылки с записками на рыбалке, крафт (/craft), лавка Клода (/lavka), магазин материалов (/materials).
 *  Зачем: съесть (XP), выпить зелье (удача, скорость, жадность, магнит, страховка казино…), открыть сундук,
 *         угостить Клода, подарить другу, продать Клоду или на рынке, собрать серии карточек (награда),
 *         поставить на витрину, а инструменты работают, пока лежат в рюкзаке.
 */
import crypto from 'node:crypto';
import {
  SlashCommandBuilder, EmbedBuilder, MessageFlags, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, UserSelectMenuBuilder,
} from 'discord.js';
import { db, kv, getUser } from './db.js';
import { CATALOG, CATS, RECIPES, CARD_SETS, iconCanvas } from './catalog.js';
import { RARITY, itemDef, addItem, userItems, getItem, removeItem, moveItem, itemValue, noteCatch, seenBy, itemCanvas, FISH, renderCollection } from './items.js';
import { addCoins, spend, wallet, COIN, debtBlock } from './economy.js';
import { addXp, bump } from './levels.js';
import { activeBuffs, addBuff, addCharge, BUFF_RU } from './buffs.js';
import { toPurse } from './purse.js';
import { Raster } from './pixel.js';
import { setMood, getMood } from './mood.js';
import { holiday } from './seasonal.js';
import { local } from './time.js';
import { getSettings } from './settings.js';
import { info } from './logger.js';
import * as H from './hidden.js';
import { hooks } from './hooks.js';
import { makeGiftHandlers, shelfView } from './claudegift.js';

export const invCfg = () => ({
  enabled: true, casesPerDay: 20, dropChance: 1 / 60, dropsPerDay: 3, shopMarkup: 1.5, shopPerDay: 3, shopSlots: 8, materialMarkup: 2.2, feedPerDay: 3,
  ...(getSettings().inventory || {}),
});
const ORDER = ['junk', 'common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'];
const rank = (r) => ORDER.indexOf(r);
const rnd = (n) => crypto.randomInt(n);
const rand01 = () => rnd(1_000_000) / 1_000_000;
const pick = (a) => a[rnd(a.length)];
const nameOf = (id) => (id === 'claude' ? 'Клод' : getUser(id)?.display_name || 'кто-то');
const me = (it) => it.member?.displayName || it.user.globalName || it.user.username;
const eph = (it, content) => it.reply({ content, flags: MessageFlags.Ephemeral });
const inSeason = (d) => !d.season || holiday() === d.season;
const ALL = Object.values(CATALOG);
function weighted(list, wf) {
  const ws = list.map(wf), total = ws.reduce((a, b) => a + b, 0);
  let x = rand01() * total;
  for (let i = 0; i < list.length; i++) if ((x -= ws[i]) < 0) return list[i];
  return list[list.length - 1];
}

/* ============================ добыча ============================ */
/** Положить предмет в рюкзак (+ коллекция, + проверка серий карточек). Возвращает строки о собранных сериях */
export function gain(uid, id, meta = {}) {
  const invId = addItem(uid, id, meta);
  noteCatch(uid, id, meta.kg || 0);
  const notes = CATALOG[id]?.set ? checkSet(uid, CATALOG[id].set) : [];
  const extra = H.onGain(uid, CATALOG[id]);
  if (extra) notes.push(extra.trim());
  return { invId, notes };
}
function checkSet(uid, set) {
  const s = CARD_SETS[set];
  const key = `cardset:${uid}:${set}`;
  if (kv.get(key)) return [];
  const seen = new Set(seenBy(uid).map((r) => r.item));
  if (!s.cards.every((_, i) => seen.has(`card_${set}_${i + 1}`))) return [];
  kv.set(key, Date.now());
  addCoins(uid, s.reward, `серия карточек: ${s.ru}`);
  info(`${nameOf(uid)} собрал(а) серию карточек «${s.ru}»`);
  return [`${s.em} Серия «**${s.ru}**» собрана целиком! Награда: **+${s.reward}** ${COIN}`];
}

const dropTable = () => ALL.filter((d) => d.drop && inSeason(d));
export const rollDrop = () => weighted(dropTable(), (d) => d.drop);

/* ---------- сундуки ---------- */
const LOOT = {
  wood: { rolls: 2, tiers: { common: 70, uncommon: 26, rare: 4 }, coins: [5, 20] },
  gift: { rolls: 2, tiers: { common: 50, uncommon: 40, rare: 10 }, cats: ['food', 'gift', 'decor'], coins: [10, 30] },
  cards: { rolls: 3, cards: true },
  bottle: { rolls: 1, tiers: { common: 40, uncommon: 40, rare: 17, epic: 3 }, coins: [3, 15], map: 0.15 },
  iron: { rolls: 3, tiers: { uncommon: 55, rare: 38, epic: 7 }, coins: [20, 60] },
  parcel: { rolls: 2, tiers: { uncommon: 40, rare: 50, epic: 10 }, coins: [30, 80] },
  capsule: { rolls: 3, tiers: { uncommon: 30, rare: 50, epic: 18, legendary: 2 }, cats: ['art', 'decor', 'gift', 'gem'] },
  map: { rolls: 3, tiers: { uncommon: 20, rare: 55, epic: 22, legendary: 3 }, coins: [40, 120] },
  gold: { rolls: 4, tiers: { rare: 60, epic: 35, legendary: 5 }, coins: [80, 200] },
  mystic: { rolls: 3, tiers: { epic: 75, legendary: 25 }, coins: [150, 400] },
};
const lootPool = (L, tier) => ALL.filter((d) => !d.hidden && d.rarity === tier && !['box', 'card'].includes(d.cat) && d.price > 0 && inSeason(d) && (!L.cats || L.cats.includes(d.cat)));
const cardList = () => ALL.filter((d) => d.cat === 'card');
/** Средняя ценность содержимого (для цены сундука у Клода и проверки экономики) */
export function lootEV(kind) {
  const L = LOOT[kind];
  const coins = L.coins ? (L.coins[0] + L.coins[1]) / 2 : 0;
  if (L.cards) { const cs = cardList(), W = cs.reduce((a, c) => a + c.pack, 0); return L.rolls * cs.reduce((a, c) => a + (c.pack / W) * c.price, 0); }
  const W = Object.values(L.tiers).reduce((a, b) => a + b, 0);
  let per = 0;
  for (const [t, w] of Object.entries(L.tiers)) { const p = lootPool(L, t); if (p.length) per += (w / W) * p.reduce((a, d) => a + d.price, 0) / p.length; }
  return coins + L.rolls * per + (L.map ? L.map * 0.7 * lootEV('map') : 0);
}
// цена сундука у Клода — 70% от средней ценности содержимого
for (const d of ALL.filter((x) => x.cat === 'box')) d.price = Math.max(3, Math.round(lootEV(d.use.open) * 0.7));
CATALOG.treasure_map.price = Math.round(lootEV('map') * 0.5);

function openLoot(uid, kind) {
  const L = LOOT[kind];
  const got = [], notes = [];
  let coins = 0;
  if (L.cards) {
    for (let i = 0; i < L.rolls; i++) { const c = weighted(cardList(), (x) => x.pack); const g = gain(uid, c.id); got.push(c); notes.push(...g.notes); }
  } else {
    for (let i = 0; i < L.rolls; i++) {
      const tier = weighted(Object.keys(L.tiers), (t) => L.tiers[t]);
      const pool = lootPool(L, tier);
      if (!pool.length) continue;
      const d = pick(pool);
      gain(uid, d.id);
      got.push(d);
    }
    if (L.map && rand01() < L.map) { gain(uid, 'treasure_map'); got.push(CATALOG.treasure_map); }
    if (L.coins) { coins = L.coins[0] + rnd(L.coins[1] - L.coins[0] + 1); addCoins(uid, coins, `сундук: ${kind}`); }
  }
  return { got, coins, notes };
}

/* ============================ свободные экземпляры ============================ */
const listedSet = (uid) => new Set(db.prepare('SELECT inv_id FROM market WHERE seller = ?').all(uid).map((r) => r.inv_id));
/** Экземпляры предмета, которые не выставлены на рынке (старые первыми) */
function freeOf(uid, item) {
  const listed = listedSet(uid);
  return db.prepare('SELECT id FROM inv WHERE user_id = ? AND item = ? ORDER BY ts ASC').all(uid, item).map((r) => r.id).filter((id) => !listed.has(id));
}
function counts(uid) {
  const listed = listedSet(uid);
  const m = new Map();
  for (const r of userItems(uid)) {
    const g = m.get(r.item) || { def: r.def, n: 0, free: 0, value: 0 };
    g.n++; g.value += itemValue(r); if (!listed.has(r.id)) g.free++;
    m.set(r.item, g);
  }
  return m;
}
const catOf = (d) => d.cat || 'fish';

/* ============================ действия ============================ */
const USE_LABEL = (d) => (d.use?.secret ? ['Использовать', '✨'] : d.use?.open ? (d.id === 'treasure_map' ? ['Идти по карте', '🗺️'] : ['Открыть', '📦']) : d.cat === 'food' || d.use?.xp && !d.use?.buff && d.cat !== 'potion' ? ['Съесть', '🍽️'] : ['Выпить', '🧪']);
function useDesc(d) {
  const u = d.use || {};
  const parts = d.desc ? [d.desc] : [];
  if (u.xp) parts.push(`+${u.xp} XP`);
  if (u.buff) parts.push(`${BUFF_RU[u.buff]} на ${u.min >= 60 ? `${u.min / 60} ч` : `${u.min} мин`}`);
  if (u.charge) parts.push(BUFF_RU[u.charge]);
  if (u.reset) parts.push('сбрасывает ожидание рыбалки');
  if (u.love) parts.push('Клод начинает относиться к тебе чуть теплее');
  if (u.mystery) parts.push('случайный эффект… или нет');
  if (u.open) parts.push(`внутри: ${LOOT[u.open].cards ? '3 карточки' : `${LOOT[u.open].rolls} предмет(а)`}${LOOT[u.open].coins ? ' и монеты' : ''}`);
  if (d.passive) parts.push(`пока лежит в рюкзаке: ${d.passive}`);
  if (d.set) parts.push(`серия «${CARD_SETS[d.set].ru}» — собери 6 карточек и получи ${CARD_SETS[d.set].reward} ${COIN}`);
  if (d.gift) parts.push('хороший подарок другу');
  return parts.join(' · ');
}

const MYSTERY = [
  (uid) => { addBuff(uid, 'luck', 30); return '🍀 Повезло: удача на 30 минут!'; },
  (uid) => { addBuff(uid, 'haste', 60); return '⚡ Ты чувствуешь прилив сил: скорость на час!'; },
  (uid) => { addBuff(uid, 'greed', 30); return '💰 Глаза блестят: жадность на 30 минут!'; },
  (uid) => { addXp(uid, 60); return '📘 Внезапное озарение: +60 XP'; },
  () => '🟢 Язык позеленел. Больше ничего. Клод хихикает 🤭',
  () => '🫧 Ты икаешь пузырями. Эффект чисто косметический.',
];

/** Использовать предмет. Возвращает { text, files? } или { error } */
function useItem(uid, item, it) {
  const d = CATALOG[item];
  if (!d?.use) return { error: 'Этот предмет нельзя использовать' };
  const ids = freeOf(uid, item);
  if (!ids.length) return { error: 'У тебя его нет (или он выставлен на рынке)' };
  const u = d.use;
  if (u.secret) return H.useSecret(uid, item, ids, gain, it);
  if (u.open) {
    removeItem(ids[0]);
    const { got, coins, notes } = openLoot(uid, u.open);
    const sec = H.onOpen(uid, u.open, it, activeBuffs(uid));
    if (sec) notes.push(sec.trim());
    bump(uid, 'boxes_opened');
    const best = got.reduce((a, x) => (rank(x.rarity) > rank(a?.rarity || 'junk') ? x : a), null);
    if (best && rank(best.rarity) >= 5) it?.channel?.send({ content: `🌟 **${me(it)}** открыл(а) ${d.em} ${d.ru} и нашёл(ла) легендарное: ${best.em} **${best.ru}**!`, allowedMentions: { parse: [] } }).catch(() => {});
    return {
      text: `${d.em} **${d.ru}** — открываем! Внутри:\n${got.map((x) => `${RARITY[x.rarity].em} ${x.em} ${x.ru}`).join('\n')}${coins ? `\n${COIN} +${coins}` : ''}${notes.length ? `\n\n${notes.join('\n')}` : ''}`,
      files: [new AttachmentBuilder(renderLoot(got, d.ru), { name: 'loot.png' })],
    };
  }
  removeItem(ids[0]);
  const out = [];
  if (u.xp) { const r = addXp(uid, u.xp); out.push(`+${u.xp} XP${r.level > r.before ? ` — 🆙 уровень ${r.level}!` : ''}`); }
  if (u.buff) addBuff(uid, u.buff, u.min), out.push(`${BUFF_RU[u.buff]} — ${u.min} мин`);
  if (u.charge) out.push(`${BUFF_RU[u.charge]} (зарядов: ${addCharge(uid, u.charge, u.n || 1)})`);
  if (u.reset) {
    const s = kv.get(`fish:${uid}`); if (s) kv.set(`fish:${uid}`, { ...s, last: 0 });
    out.push('удочка снова готова');
  }
  if (u.love) { db.prepare('UPDATE users SET affinity = MIN(1, affinity + ?) WHERE id = ?').run(u.love, uid); out.push('Клод почему-то смотрит на тебя теплее 💘'); }
  if (u.mystery) out.push(pick(MYSTERY)(uid));
  bump(uid, 'items_used');
  const verb = USE_LABEL(d)[0] === 'Съесть' ? 'съедено' : 'выпито';
  return { text: `${d.em} **${d.ru}** — ${verb}. ${out.join(' · ')}` };
}

function feedClaude(uid, item, it) {
  const d = CATALOG[item];
  if (d?.cat !== 'food' && item !== 'chocolate') return { error: 'Клод такое не ест 🙃' };
  const ids = freeOf(uid, item);
  if (!ids.length) return { error: 'У тебя этого нет' };
  const special = hooks.feed?.(uid, item, it, ids);
  if (special) return special;
  const key = `feed:${uid}:${local().key}`;
  const n = kv.get(key) || 0;
  if (n >= invCfg().feedPerDay) return { error: 'Клод уже сыт тобой сегодня 😅 Приходи завтра' };
  removeItem(ids[0]);
  kv.set(key, n + 1);
  const m = getMood();
  const k = 0.06 + rank(d.rarity) * 0.03;
  setMood({ valence: Math.min(1, m.valence + k), irritation: Math.max(0, m.irritation - k), energy: Math.min(1, m.energy + k / 2) }, `угостили: ${d.ru}`);
  db.prepare('UPDATE users SET affinity = MIN(1, affinity + ?) WHERE id = ?').run(0.005 + rank(d.rarity) * 0.004, uid);
  const lines = [`*ням* ${d.em} Спасибо! Настроение заметно лучше.`, `${d.em} О, это мне?! *хрум* Ты лучший(-ая) 🧡`, `${d.em} Клод счастливо жуёт и урчит 😋`];
  return { text: pick(lines) + H.onFeed(uid, it), public: true };
}

function sellItems(uid, item, n = 1) {
  const d = itemDef(item);
  if (!d || d.voucher) return { error: 'Купоны Клод не покупает — их можно надеть или продать на рынке' };
  const ids = freeOf(uid, item).slice(0, n);
  let sum = 0;
  for (const id of ids) { const r = getItem(id); if (r && removeItem(id)) sum += itemValue(r); }
  if (!ids.length) return { error: 'Продавать нечего' };
  if (sum) addCoins(uid, sum, `продажа Клоду: ${item}`);
  return { text: `💰 Клод купил ${d.em} ${d.ru} ×${ids.length} за **${sum}** ${COIN}. Баланс: ${wallet(uid).coins}` };
}

/* ============================ лавка Клода ============================ */
const SHOP_ITEMS = () => ALL.filter((d) => d.shop && inSeason(d));
export const shopPrice = (d) => Math.max(3, Math.ceil(d.price * invCfg().shopMarkup * (hooks.shopPriceMult?.() ?? 1)));
export function shopStock(day = local().key) {
  let h = 0; for (const ch of day) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const list = [...SHOP_ITEMS()];
  for (let i = list.length - 1; i > 0; i--) { h = (h * 1103515245 + 12345) >>> 0; const j = h % (i + 1); [list[i], list[j]] = [list[j], list[i]]; }
  return list.slice(0, invCfg().shopSlots).sort((a, b) => a.price - b.price);
}
function shopView(uid) {
  const stock = shopStock();
  const embed = new EmbedBuilder().setColor(0xd97757).setTitle('🏪 Лавка Клода')
    .setDescription(`Товар меняется каждый день. Каждой вещи — не больше ${invCfg().shopPerDay} в руки.\n\n${stock.map((d) => `${d.em} **${d.ru}** — **${shopPrice(d)}** ${COIN}\n-# ${useDesc(d) || 'полезная вещь'}`).join('\n')}`)
    .setFooter({ text: `У тебя ${wallet(uid).coins} монет · выручка идёт в кошелёк Клода` });
  return {
    embeds: [embed], files: [], attachments: [],
    components: [
      new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('lv:buy').setPlaceholder('🛒 Купить…')
        .addOptions(stock.map((d) => ({ label: `${d.ru} — ${shopPrice(d)}`.slice(0, 100), value: d.id, emoji: d.em })))),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('mt:open').setLabel('Материалы для крафта').setEmoji('🧱').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('inv:home').setLabel('Инвентарь').setEmoji('🎒').setStyle(ButtonStyle.Secondary),
      ),
    ],
    flags: MessageFlags.Ephemeral,
  };
}
function shopBuy(uid, id) {
  const d = shopStock().find((x) => x.id === id);
  if (!d) return { error: 'Этого сегодня нет в лавке' };
  const key = `lv:${uid}:${local().key}:${id}`;
  const n = kv.get(key) || 0;
  if (n >= invCfg().shopPerDay) return { error: `Сегодня больше ${invCfg().shopPerDay} шт. не продам 🙂` };
  const price = shopPrice(d);
  if (!spend(uid, price, `лавка: ${id}`)) return { error: `Не хватает: нужно ${price}, у тебя ${wallet(uid).coins} ${COIN}` };
  toPurse(price, 'магазин', `лавка: ${d.ru}`, uid);
  kv.set(key, n + 1);
  gain(uid, id);
  return { text: `🛒 Куплено: ${d.em} **${d.ru}** за ${price} ${COIN}. Уже в рюкзаке!` };
}

/* ============================ магазин материалов ============================ */
/** Всё, что нужно хотя бы в одном рецепте. Есть в продаже всегда, без дневного лимита */
export const MATERIALS = [...new Set(RECIPES.flatMap((r) => Object.keys(r.need)))].map((id) => CATALOG[id])
  .sort((a, b) => a.price - b.price || a.ru.localeCompare(b.ru));
const MAT_GROUPS = [
  { ru: 'Материалы', em: '🧵', cats: ['mat'] },
  { ru: 'Руда, слитки, камни', em: '⛏️', cats: ['ore', 'gem'] },
  { ru: 'Еда, находки, инструменты', em: '🧺', cats: null },
];
const inGroup = (g, d) => (g.cats ? g.cats.includes(d.cat) : !MAT_GROUPS.some((x) => x.cats?.includes(d.cat)));
export const materialGroups = () => MAT_GROUPS.map((g) => ({ ...g, items: MATERIALS.filter((d) => inGroup(g, d)) }));
/** Наценка выше, чем в лавке: иначе можно скупать материалы, крафтить и продавать Клоду с прибылью (см. tests/materials.test.mjs) */
export const materialPrice = (d) => Math.max(3, Math.ceil(d.price * invCfg().materialMarkup * (hooks.shopPriceMult?.() ?? 1)));

function materialsView(uid, pick = null, note = '') {
  const h = have(uid), d = MATERIALS.find((x) => x.id === pick);
  const embed = new EmbedBuilder().setColor(0x6b8e5a).setTitle('🧱 Магазин материалов')
    .setFooter({ text: `У тебя ${wallet(uid).coins} монет · выручка идёт в кошелёк Клода` });
  const comps = materialGroups().map((g, i) => new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`mt:pick:${i}`).setPlaceholder(`${g.em} ${g.ru}…`)
    .addOptions(g.items.map((x) => ({ label: `${x.ru} — ${materialPrice(x)}`.slice(0, 100), value: x.id, emoji: x.em, description: `есть: ${h(x.id)}`, default: x.id === pick })))));
  const files = [];
  if (d) {
    const price = materialPrice(d), used = RECIPES.filter((r) => r.need[d.id]).map((r) => `${CATALOG[r.out].em} ${CATALOG[r.out].ru} (×${r.need[d.id]})`);
    embed.setTitle(`${d.em} ${d.ru} — ${price} ${COIN}`).setThumbnail('attachment://item.png')
      .setDescription(`${RARITY[d.rarity].em} ${RARITY[d.rarity].ru} · у тебя: **${h(d.id)}**\n🔨 Нужен для: ${used.join(', ')}${note ? `\n\n${note}` : ''}`);
    files.push(new AttachmentBuilder(renderItemCard(d), { name: 'item.png' }));
    comps.push(new ActionRowBuilder().addComponents(...[1, 5, 10].map((n) => new ButtonBuilder().setCustomId(`mt:buy:${d.id}:${n}:${price * n}`)
      .setLabel(`×${n} · ${price * n}`).setEmoji('🛒').setStyle(ButtonStyle.Success).setDisabled(wallet(uid).coins < price * n))));
  } else {
    embed.setDescription(`Здесь есть всё, что нужно для рецептов из /craft: **${MATERIALS.length}** товаров, всегда в наличии.\n\n${materialGroups().map((g) => `${g.em} **${g.ru}**\n${g.items.map((x) => `${x.em} ${x.ru} — ${materialPrice(x)}`).join(' · ')}`).join('\n\n')}`.slice(0, 4000));
  }
  comps.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('inv:craft').setLabel('Верстак').setEmoji('🔨').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('inv:home').setLabel('Инвентарь').setEmoji('🎒').setStyle(ButtonStyle.Secondary),
  ));
  return { embeds: [embed], components: comps, files, attachments: [], flags: MessageFlags.Ephemeral };
}
/** Купить набор { id: сколько }. shown — цена на кнопке: если стало дороже, не списываем молча */
export function buyMaterials(uid, need, shown = Infinity) {
  const list = Object.entries(need).map(([id, n]) => ({ d: MATERIALS.find((x) => x.id === id), n }));
  if (!list.length) return { error: 'Всё нужное уже есть' };
  if (list.some((x) => !x.d || !Number.isInteger(x.n) || x.n < 1 || x.n > 50)) return { error: 'Такого в магазине нет' };
  const sum = list.reduce((a, { d, n }) => a + materialPrice(d) * n, 0);
  if (sum > shown) return { error: `Цена изменилась: теперь ${sum} ${COIN}. Открой магазин заново` };
  const what = list.map(({ d, n }) => `${d.em} ${d.ru} ×${n}`).join(', ');
  if (!spend(uid, sum, `материалы: ${list.map((x) => `${x.d.id}×${x.n}`).join(', ')}`.slice(0, 200))) return { error: `Не хватает: нужно ${sum}, у тебя ${wallet(uid).coins} ${COIN}` };
  toPurse(sum, 'магазин', `материалы: ${what}`.slice(0, 200), uid);
  for (const { d, n } of list) for (let i = 0; i < n; i++) { addItem(uid, d.id, {}); noteCatch(uid, d.id, 0); } // покупка — не находка, поэтому не gain()
  return { sum, text: `🛒 Куплено: ${what} за **${sum}** ${COIN}` };
}
/** Чего не хватает для рецепта: { id: сколько } */
export function missingFor(uid, r) {
  const h = have(uid);
  return Object.fromEntries(Object.entries(r.need).map(([id, n]) => [id, n - h(id)]).filter(([, n]) => n > 0));
}

/* ============================ крафт ============================ */
const have = (uid) => { const m = counts(uid); return (id) => m.get(id)?.free || 0; };
const canCraft = (h, r) => Object.entries(r.need).every(([id, n]) => h(id) >= n);
function craftView(uid, idx = null) {
  const h = have(uid);
  const fmt = (r) => Object.entries(r.need).map(([id, n]) => `${CATALOG[id].em}${CATALOG[id].ru}×${n}${h(id) >= n ? '' : ` (есть ${h(id)})`}`).join(' + ');
  const ready = RECIPES.map((r, i) => ({ r, i, ok: canCraft(h, r) }));
  const embed = new EmbedBuilder().setColor(0xc8833a).setTitle('🔨 Верстак');
  if (idx != null && RECIPES[idx]) {
    const r = RECIPES[idx], d = CATALOG[r.out];
    embed.setTitle(`🔨 ${d.em} ${d.ru}`).setDescription(`${RARITY[d.rarity].em} ${RARITY[d.rarity].ru} · Клод даст ${d.price} ${COIN}\n${useDesc(d)}\n\n**Нужно:** ${fmt(r)}`);
  } else {
    embed.setDescription(`Можно собрать сейчас: **${ready.filter((x) => x.ok).length}** из ${RECIPES.length}\n\n${ready.filter((x) => x.ok).map(({ r }) => `✅ ${CATALOG[r.out].em} **${CATALOG[r.out].ru}** ← ${fmt(r)}`).join('\n').slice(0, 3500) || '_Пока ничего — открывай кейсы (/case), рыбачь, собирай находки в чате или купи материалы (/materials)._'}`);
  }
  const sorted = [...ready].sort((a, b) => b.ok - a.ok);
  const sel = (part, n) => new StringSelectMenuBuilder().setCustomId(`craft:pick:${n}`).setPlaceholder(n ? '📜 Остальные рецепты…' : '📜 Рецепты…')
    .addOptions(part.map(({ r, i, ok }) => ({ label: `${ok ? '✅ ' : ''}${CATALOG[r.out].ru}`.slice(0, 100), value: String(i), emoji: CATALOG[r.out].em, description: Object.entries(r.need).map(([id, k]) => `${CATALOG[id].ru}×${k}`).join(', ').slice(0, 100) })));
  const comps = [new ActionRowBuilder().addComponents(sel(sorted.slice(0, 25), 0))];
  if (sorted.length > 25) comps.push(new ActionRowBuilder().addComponents(sel(sorted.slice(25, 50), 1)));
  const btns = [new ButtonBuilder().setCustomId('inv:home').setLabel('Инвентарь').setEmoji('🎒').setStyle(ButtonStyle.Secondary)];
  if (idx != null) btns.unshift(new ButtonBuilder().setCustomId(`craft:do:${idx}`).setLabel('Собрать').setEmoji('🔨').setStyle(ButtonStyle.Success).setDisabled(!canCraft(h, RECIPES[idx])));
  if (idx != null && !canCraft(h, RECIPES[idx])) {
    const cost = Object.entries(missingFor(uid, RECIPES[idx])).reduce((a, [id, n]) => a + materialPrice(CATALOG[id]) * n, 0);
    btns.splice(1, 0, new ButtonBuilder().setCustomId(`mt:miss:${idx}:${cost}`).setLabel(`Докупить недостающее · ${cost}`).setEmoji('🛒').setStyle(ButtonStyle.Primary).setDisabled(wallet(uid).coins < cost));
  }
  btns.push(new ButtonBuilder().setCustomId('mt:open').setLabel('Материалы').setEmoji('🧱').setStyle(ButtonStyle.Secondary));
  comps.push(new ActionRowBuilder().addComponents(...btns));
  const files = idx != null ? [new AttachmentBuilder(renderItemCard(CATALOG[RECIPES[idx].out]), { name: 'item.png' })] : [];
  if (files.length) embed.setThumbnail('attachment://item.png');
  return { embeds: [embed], components: comps, files, attachments: [], flags: MessageFlags.Ephemeral };
}
function craft(uid, idx) {
  const r = RECIPES[idx];
  if (!r) return { error: 'Нет такого рецепта' };
  if (!canCraft(have(uid), r)) return { error: 'Не хватает материалов' };
  for (const [id, n] of Object.entries(r.need)) for (const inv of freeOf(uid, id).slice(0, n)) removeItem(inv);
  const notes = [];
  for (let i = 0; i < r.n; i++) notes.push(...gain(uid, r.out).notes);
  bump(uid, 'crafted');
  const d = CATALOG[r.out];
  info(`${nameOf(uid)} скрафтил(а) ${r.out}`);
  return { text: `🔨 Собрано: ${d.em} **${d.ru}**!${d.passive ? ` Работает, пока лежит в рюкзаке: ${d.passive}` : ''}`, public: rank(d.rarity) >= 4 };
}

/* ============================ находки в чате ============================ */
export function chatDrop(msg, data) {
  const c = invCfg();
  if (!c.enabled || !data?.authorId) return null;
  const uid = data.authorId;
  H.onMessage(uid, msg, data);
  const key = `drop:${uid}:${local().key}`;
  const n = kv.get(key) || 0;
  if (n >= c.dropsPerDay) return null;
  const chance = c.dropChance * (activeBuffs(uid).magnet ? 3 : 1);
  if (rand01() >= chance) return null;
  kv.set(key, n + 1);
  const d = rollDrop();
  gain(uid, d.id);
  msg?.react?.('🎁').catch(() => {});
  if (d.em && /\p{Extended_Pictographic}/u.test(d.em)) msg?.react?.(d.em).catch(() => {});
  return d;
}

/* ============================ картинки ============================ */
const BG = {
  dirt: ['#3a2a1e', '#43301f', '#4a3522', '#523b26', '#5a412a'],
  default: ['#1d1814', '#211b16', '#251f19', '#29221c', '#2d251e'],
};
export function renderItemCard(d, { name = '', bg = 'default', count = 0 } = {}) {
  const R = RARITY[d.rarity];
  const W = 340, H = 230;
  const r = new Raster(W, H, '#17130f');
  (BG[bg] || BG.default).forEach((c, i) => r.rect(6, 6 + i * 26, W - 12, 26, c));
  if (bg === 'dirt') for (let i = 0; i < 18; i++) r.rect(14 + ((i * 59) % (W - 34)), 12 + ((i * 41) % 116), 4, 4, '#6b4a32');
  r.frame(6, 6, W - 12, H - 12, 3, R.color);
  const c = d.icon ? iconCanvas(d) : itemCanvas(d.id);
  const k = Math.max(3, Math.min(10, Math.floor(Math.min((W - 60) / c.w, 100 / c.h))));
  r.sprite(c, Math.round((W - c.w * k) / 2), 16 + Math.round((110 - c.h * k) / 2), k);
  r.rect(6, 138, W - 12, H - 144, '#26201a');
  r.text(d.ru, W / 2, 148, { k: d.ru.length > 26 ? 1 : 2, color: R.color, align: 'center' });
  r.text(`${R.ru} - ${CATS[d.cat]?.ru || ''}`, W / 2, 170, { k: 1, color: '#a99d8f', align: 'center' });
  r.text(`${count > 1 ? `X${count} - ` : ''}ЦЕНА ${d.price}`, W / 2, 184, { k: 2, color: '#f3ebe1', align: 'center' });
  if (name) r.text(name, W / 2, 206, { k: 1, color: '#a99d8f', align: 'center' });
  return r.png();
}
function renderLoot(list, title) {
  const cols = Math.min(4, Math.max(1, list.length)), cw = 110, chh = 96;
  const W = cols * cw + 24, H = Math.ceil(list.length / cols) * chh + 44;
  const r = new Raster(W, H, '#17130f');
  r.text(title, W / 2, 12, { k: title.length * 12 > W ? 1 : 2, color: '#ffd34d', align: 'center' });
  list.forEach((d, i) => {
    const x = 12 + (i % cols) * cw, y = 36 + Math.floor(i / cols) * chh;
    r.rect(x + 3, y + 3, cw - 6, chh - 6, '#26201a');
    r.frame(x + 3, y + 3, cw - 6, chh - 6, 2, RARITY[d.rarity].color);
    const c = iconCanvas(d);
    const k = Math.max(2, Math.min(5, Math.floor(Math.min((cw - 24) / c.w, 50 / c.h))));
    r.sprite(c, x + Math.round((cw - c.w * k) / 2), y + 10 + Math.round((50 - c.h * k) / 2), k);
    r.para(d.ru, x + 8, y + 66, { k: 1, maxWidth: cw - 16, maxLines: 2, color: '#f3ebe1' });
  });
  return r.png();
}
/** Книга коллекции по разделу: найденное в цвете, остальное — силуэтом */
export function renderBook(uid, cat, name = '') {
  if (cat === 'fish') return renderCollection(uid, name);
  const seen = new Map(seenBy(uid).map((s) => [s.item, s]));
  const list = ALL.filter((d) => d.cat === cat && (!d.hidden || seen.has(d.id))).sort((a, b) => rank(a.rarity) - rank(b.rarity));
  const cols = 5, cw = 108, chh = 90, pad = 12;
  const W = cols * cw + pad * 2, H = Math.ceil(list.length / cols) * chh + 70;
  const r = new Raster(W, H, '#17130f');
  r.text(`${CATS[cat].ru} ${name}`.trim(), W / 2, 14, { k: 2, color: '#ffd34d', align: 'center' });
  r.text(cat === 'secret' ? `${list.length} / ?` : `${list.filter((d) => seen.has(d.id)).length} / ${list.length}`, W / 2, 36, { k: 2, color: '#a99d8f', align: 'center' });
  list.forEach((d, i) => {
    const x = pad + (i % cols) * cw, y = 60 + Math.floor(i / cols) * chh;
    const s = seen.get(d.id);
    r.rect(x + 3, y + 3, cw - 6, chh - 6, s ? '#26201a' : '#1d1814');
    r.frame(x + 3, y + 3, cw - 6, chh - 6, 2, s ? RARITY[d.rarity].color : '#2b241e');
    const c = iconCanvas(d, { silhouette: !s });
    const k = Math.max(2, Math.min(4, Math.floor(Math.min((cw - 20) / c.w, 44 / c.h))));
    r.sprite(c, x + Math.round((cw - c.w * k) / 2), y + 10 + Math.round((44 - c.h * k) / 2), k);
    const label = s ? d.ru.replace(/^Карточка «(.+)»$/, '$1') : '???';
    r.para(label, x + 8, y + 60, { k: 1, maxWidth: cw - 16, maxLines: 2, color: s ? '#f3ebe1' : '#5a5048' });
  });
  return r.png();
}
function renderShowcase(items, name) {
  const W = 3 * 120 + 24, H = 150;
  const r = new Raster(W, H, '#17130f');
  r.text(`ВИТРИНА ${name}`, W / 2, 10, { k: 2, color: '#ffd34d', align: 'center' });
  items.forEach((d, i) => {
    const x = 12 + i * 120, y = 34;
    r.rect(x + 4, y, 112, 108, '#26201a');
    r.frame(x + 4, y, 112, 108, 2, RARITY[d.rarity].color);
    const c = d.icon ? iconCanvas(d) : itemCanvas(d.id);
    const k = Math.max(2, Math.min(6, Math.floor(Math.min(90 / c.w, 60 / c.h))));
    r.sprite(c, x + 4 + Math.round((112 - c.w * k) / 2), y + 8 + Math.round((60 - c.h * k) / 2), k);
    r.para(d.ru, x + 10, y + 76, { k: 1, maxWidth: 100, maxLines: 2, color: '#f3ebe1' });
  });
  return r.png();
}

/* ============================ интерфейс ============================ */
const showcaseOf = (uid) => { const own = counts(uid); return (kv.get(`showcase:${uid}`) || []).filter((id) => own.has(id)); };
const fmtLeft = (until) => { const m = Math.ceil((until - Date.now()) / 60e3); return m >= 60 ? `${Math.floor(m / 60)} ч ${m % 60} мин` : `${m} мин`; };
const TOTAL = () => ALL.filter((d) => !d.hidden).length + FISH.filter((f) => !f.chest).length;

function homeView(uid, viewer = uid) {
  const m = counts(uid);
  const byCat = new Map();
  for (const [, g] of m) { const c = catOf(g.def); const x = byCat.get(c) || { kinds: 0, n: 0, value: 0 }; x.kinds++; x.n += g.n; x.value += g.value; byCat.set(c, x); }
  const total = [...byCat.values()].reduce((a, x) => ({ n: a.n + x.n, value: a.value + x.value }), { n: 0, value: 0 });
  const seen = new Set(seenBy(uid).map((s) => s.item));
  const own = uid === viewer;
  const buffs = activeBuffs(uid);
  const tools = [...m.values()].filter((g) => g.def.passive).map((g) => `${g.def.em} ${g.def.ru}`);
  const sets = Object.entries(CARD_SETS).map(([k, s]) => `${s.em} ${s.ru}: ${s.cards.filter((_, i) => seen.has(`card_${k}_${i + 1}`)).length}/6${kv.get(`cardset:${uid}:${k}`) ? ' ✅' : ''}`);
  const embed = new EmbedBuilder().setColor(0x62a8ff).setTitle(`🎒 Инвентарь — ${nameOf(uid)}`)
    .setDescription(Object.entries(CATS).filter(([c]) => byCat.has(c)).map(([c, x]) => `${x.em} **${x.ru}** — ${byCat.get(c).n} шт. (${byCat.get(c).kinds} вид.) · ${byCat.get(c).value} ${COIN}`).join('\n')
      || (own ? '_Пусто. Открой кейс — /case (один в день бесплатно), рыбачь — /fish, а ещё предметы иногда находятся прямо в чате 🎁_' : '_Пусто_'))
    .addFields(
      { name: '💰 Всё вместе', value: `${total.n} шт. · **${total.value}** ${COIN}`, inline: true },
      { name: '📖 Коллекция', value: `${[...seen].filter((id) => id !== 'chest' && itemDef(id) && !itemDef(id).hidden).length}/${TOTAL()}`, inline: true },
      { name: '🃏 Серии', value: sets.join('\n'), inline: true },
    );
  if (Object.keys(buffs).length) embed.addFields({ name: '✨ Эффекты', value: Object.entries(buffs).map(([k, v]) => `${BUFF_RU[k]} — ${['shield', 'compass'].includes(k) ? `зарядов: ${v}` : fmtLeft(v)}`).join('\n') });
  if (tools.length) embed.addFields({ name: '🛠️ Работают из рюкзака', value: tools.join(', ').slice(0, 1000) });
  const files = [];
  const sc = showcaseOf(uid).map(itemDef).filter(Boolean);
  if (sc.length) { files.push(new AttachmentBuilder(renderShowcase(sc, nameOf(uid)), { name: 'showcase.png' })); embed.setImage('attachment://showcase.png'); }
  const comps = [];
  if (own && byCat.size) {
    comps.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('inv:cat').setPlaceholder('📂 Открыть раздел…')
      .addOptions(Object.entries(CATS).filter(([c]) => byCat.has(c)).map(([c, x]) => ({ label: `${x.ru} (${byCat.get(c).n})`, value: c, emoji: x.em })))));
  }
  if (own) {
    comps.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('kc:menu').setLabel('Кейсы').setEmoji('🎰').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('inv:craft').setLabel('Крафт').setEmoji('🔨').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('inv:shop').setLabel('Лавка').setEmoji('🏪').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('mk:open').setLabel('Рынок').setEmoji('🤝').setStyle(ButtonStyle.Secondary),
      ...[hooks.invButton?.(uid)].filter(Boolean),
    ));
    comps.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('inv:book').setPlaceholder('📖 Коллекция по разделам…')
      .addOptions(Object.entries(CATS).filter(([c]) => c !== 'voucher' && (c !== 'secret' || byCat.has('secret'))).map(([c, x]) => ({ label: x.ru, value: c, emoji: x.em })))));
  }
  return { embeds: [embed], components: comps, files, attachments: [], flags: MessageFlags.Ephemeral };
}

function catView(uid, cat) {
  if (cat === 'fish' || cat === 'voucher') return null; // рыба и купоны — в /bag
  const groups = [...counts(uid).values()].filter((g) => catOf(g.def) === cat).sort((a, b) => rank(b.def.rarity) - rank(a.def.rarity) || b.value - a.value);
  const C = CATS[cat];
  const embed = new EmbedBuilder().setColor(0x62a8ff).setTitle(`${C.em} ${C.ru}`)
    .setDescription(groups.map((g) => `${RARITY[g.def.rarity].em} ${g.def.em} **${g.def.ru}** ×${g.n}${g.free < g.n ? ` _(на рынке: ${g.n - g.free})_` : ''} — ${g.value} ${COIN}`).join('\n').slice(0, 3900) || '_Пусто_');
  const comps = [];
  if (groups.length) {
    comps.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('inv:item').setPlaceholder('🔍 Выбрать предмет…')
      .addOptions(groups.slice(0, 25).map((g) => ({ label: `${g.def.ru} ×${g.n}`.slice(0, 100), value: g.def.id, emoji: g.def.em, description: (useDesc(g.def) || `Клод даст ${g.def.price}`).slice(0, 100) })))));
  }
  const sellable = groups.filter((g) => g.def.cat !== 'tool').reduce((a, g) => a + g.free * g.def.price, 0);
  comps.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('inv:home').setLabel('Назад').setEmoji('⬅️').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`inv:sellcat:${cat}`).setLabel(`Продать всё Клоду · ${sellable}`).setEmoji('💰').setStyle(ButtonStyle.Danger).setDisabled(!sellable || cat === 'tool'),
  ));
  return { embeds: [embed], components: comps, files: [], attachments: [], flags: MessageFlags.Ephemeral };
}

function itemView(uid, item, note = '') {
  const d = itemDef(item);
  const g = counts(uid).get(item);
  if (!d || !g) return catView(uid, d ? catOf(d) : 'mat') || homeView(uid);
  const used = RECIPES.filter((r) => r.need[item]).map((r) => `${CATALOG[r.out].em} ${CATALOG[r.out].ru}`);
  const made = RECIPES.find((r) => r.out === item);
  const embed = new EmbedBuilder().setColor(parseInt(RARITY[d.rarity].color.slice(1), 16)).setTitle(`${d.em} ${d.ru} ×${g.n}`)
    .setDescription([
      `${RARITY[d.rarity].em} ${RARITY[d.rarity].ru} · ${CATS[catOf(d)]?.em} ${CATS[catOf(d)]?.ru} · Клод даст **${d.price}** ${COIN} за штуку`,
      useDesc(d),
      used.length ? `🔨 Нужен для: ${used.join(', ')}` : '',
      made ? `📜 Собирается из: ${Object.entries(made.need).map(([id, n]) => `${CATALOG[id].ru}×${n}`).join(', ')}` : '',
      g.free < g.n ? `🏪 На рынке: ${g.n - g.free} шт.` : '',
      note ? `\n${note}` : '',
    ].filter(Boolean).join('\n'))
    .setThumbnail('attachment://item.png');
  const row = [];
  if (d.use) row.push(new ButtonBuilder().setCustomId(`inv:use:${item}`).setLabel(USE_LABEL(d)[0]).setEmoji(USE_LABEL(d)[1]).setStyle(ButtonStyle.Primary).setDisabled(!g.free));
  if (d.cat === 'food' || item === 'chocolate') row.push(new ButtonBuilder().setCustomId(`inv:feed:${item}`).setLabel('Угостить Клода').setEmoji('🟧').setStyle(ButtonStyle.Primary).setDisabled(!g.free));
  row.push(new ButtonBuilder().setCustomId(`inv:sell1:${item}`).setLabel(`Продать · ${d.price}`).setEmoji('💰').setStyle(ButtonStyle.Success).setDisabled(!g.free));
  if (g.free > 1) row.push(new ButtonBuilder().setCustomId(`inv:sellall:${item}`).setLabel(`Все ×${g.free}`).setEmoji('💰').setStyle(ButtonStyle.Success));
  const sc = (kv.get(`showcase:${uid}`) || []).includes(item);
  row.push(new ButtonBuilder().setCustomId(`inv:show:${item}`).setLabel(sc ? 'С витрины' : 'На витрину').setEmoji('🖼️').setStyle(ButtonStyle.Secondary));
  return {
    embeds: [embed], files: [new AttachmentBuilder(renderItemCard(d, { count: g.n }), { name: 'item.png' })], attachments: [],
    components: [
      new ActionRowBuilder().addComponents(...row.slice(0, 5)),
      new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(`inv:give:${item}`).setPlaceholder('🎁 Подарить одну штуку…').setDisabled(!g.free)),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`inv:cat:${catOf(d)}`).setLabel('Назад').setEmoji('⬅️').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('mk:sellmenu').setLabel('На рынок').setEmoji('🏪').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`inv:toclaude:${item}`).setLabel('Подарить Клоду').setEmoji('🧡').setStyle(ButtonStyle.Primary).setDisabled(!g.free),
      ),
    ],
    flags: MessageFlags.Ephemeral,
  };
}

/* ============================ команды ============================ */
export const inventoryCommands = [
  new SlashCommandBuilder().setName('inv').setDescription('🎒 Инвентарь: все предметы, зелья, сундуки, коллекция')
    .addUserOption((o) => o.setName('кто').setDescription('Посмотреть чужой инвентарь и витрину').setRequired(false)),
  new SlashCommandBuilder().setName('craft').setDescription('🔨 Верстак: собрать удочку, кирку, зелье, декор из материалов'),
  new SlashCommandBuilder().setName('lavka').setDescription('🏪 Лавка Клода: зелья, сундуки, паки карточек (товар меняется каждый день)'),
  new SlashCommandBuilder().setName('materials').setDescription('🧱 Магазин материалов: всё, что нужно для крафта, всегда в наличии'),
].map((c) => c.toJSON());

export async function onInventoryCommand(it) {
  const n = it.commandName;
  if (!['inv', 'craft', 'lavka', 'materials'].includes(n)) return false;
  if (invCfg().enabled === false) { await eph(it, 'Инвентарь выключен'); return true; }
  if (n === 'inv') {
    const u = it.options.getUser('кто');
    if (u && u.id === it.client.user.id) { await it.reply(shelfView()); return true; }
    const sec = !u || u.id === it.user.id ? H.onInvOpen(it.user.id, it) : '';
    await it.reply(homeView(u?.id || it.user.id, it.user.id));
    if (sec) await it.followUp({ content: sec.trim(), flags: MessageFlags.Ephemeral });
  }
  else if (n === 'craft') await it.reply(craftView(it.user.id));
  else if (n === 'lavka') await it.reply(shopView(it.user.id));
  else if (n === 'materials') await it.reply(materialsView(it.user.id));
  return true;
}

/** Ответ на кнопку: если сообщение — наше эфемерное окно, обновляем его, иначе — новое эфемерное */
const show = (it, view) => (it.message?.flags?.has?.(MessageFlags.Ephemeral) ? it.update(view) : it.reply(view));

export async function onInventoryComponent(it) {
  const id = it.customId || '';
  if (!/^(inv|craft|lv|mt):/.test(id)) return false;
  const uid = it.user.id;
  const [, action, arg] = id.split(':');
  const result = async (r, back) => {
    if (r.error) return eph(it, `🙅 ${r.error}`);
    if (r.public) {
      await it.reply({ content: `**${me(it)}**: ${r.text}`, files: r.files || [], allowedMentions: { parse: [] } });
      return;
    }
    if (back && it.message?.flags?.has?.(MessageFlags.Ephemeral)) {
      await it.update(back(r.text));
      // если предмет кончился, окно вернулось к разделу — тогда пишем результат отдельно
      if (r.files || !counts(uid).get(arg)) await it.followUp({ content: r.text, files: r.files || [], flags: MessageFlags.Ephemeral });
      return;
    }
    return it.reply({ content: r.text, files: r.files || [], flags: MessageFlags.Ephemeral });
  };

  if (id.startsWith('lv:')) {
    if (action === 'buy' && it.isStringSelectMenu()) {
      const r = shopBuy(uid, it.values[0]);
      if (r.error) return eph(it, `🙅 ${r.error}`).then(() => true);
      await it.update(shopView(uid));
      await it.followUp({ content: r.text, flags: MessageFlags.Ephemeral });
    }
    return true;
  }
  if (id.startsWith('mt:')) {
    const [, , , p3, p4] = id.split(':');
    if (action === 'open') await show(it, materialsView(uid));
    else if (action === 'pick' && it.isStringSelectMenu()) await show(it, materialsView(uid, it.values[0]));
    else if (action === 'buy') {
      const r = buyMaterials(uid, { [arg]: Number(p3) }, Number(p4));
      if (r.error) await eph(it, `🙅 ${r.error}`); else await show(it, materialsView(uid, arg, r.text));
    } else if (action === 'miss' && RECIPES[Number(arg)]) {
      const r = buyMaterials(uid, missingFor(uid, RECIPES[Number(arg)]), Number(p3));
      if (r.error) await eph(it, `🙅 ${r.error}`);
      else { await show(it, craftView(uid, Number(arg))); await it.followUp({ content: `${r.text}. Теперь можно собирать!`, flags: MessageFlags.Ephemeral }); }
    }
    return true;
  }
  if (id.startsWith('craft:')) {
    if (action === 'pick' && it.isStringSelectMenu()) await show(it, craftView(uid, Number(it.values[0])));
    else if (action === 'do') {
      const r = craft(uid, Number(arg));
      if (r.error) return eph(it, `🙅 ${r.error}`).then(() => true);
      if (r.public) it.channel?.send({ content: `🔨 **${me(it)}** собрал(а) ${CATALOG[RECIPES[Number(arg)].out].em} **${CATALOG[RECIPES[Number(arg)].out].ru}**!`, allowedMentions: { parse: [] } }).catch(() => {});
      await show(it, craftView(uid, Number(arg)));
      await it.followUp({ content: r.text, flags: MessageFlags.Ephemeral });
    }
    return true;
  }

  switch (action) {
    case 'home': {
      const sec = H.onInvOpen(uid, it);
      await show(it, homeView(uid));
      if (sec) await it.followUp({ content: sec.trim(), flags: MessageFlags.Ephemeral });
      break;
    }
    case 'craft': await show(it, craftView(uid)); break;
    case 'shop': await show(it, shopView(uid)); break;
    case 'cat': {
      const cat = arg || (it.isStringSelectMenu() ? it.values[0] : null);
      if (cat === 'fish' || cat === 'voucher') { await it.reply({ content: '🐟 Рыба и купоны живут в рюкзаке рыбака — /bag', components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('bag:open').setLabel('Открыть /bag').setEmoji('🎒').setStyle(ButtonStyle.Primary))], flags: MessageFlags.Ephemeral }); break; }
      await show(it, catView(uid, cat));
      break;
    }
    case 'item': await show(it, itemView(uid, it.values[0])); break;
    case 'book': {
      const cat = it.values[0];
      await it.reply({ files: [new AttachmentBuilder(renderBook(uid, cat, me(it)), { name: 'book.png' })], flags: MessageFlags.Ephemeral });
      break;
    }
    case 'use': await result(useItem(uid, arg, it), (t) => itemView(uid, arg, t)); break;
    case 'feed': {
      const r = feedClaude(uid, arg, it);
      if (r.error) await eph(it, `🙅 ${r.error}`);
      else {
        const { spriteGifPath } = await import('./sprites.js');
        await it.reply({ content: `**${me(it)}** угощает Клода: ${CATALOG[arg].em} ${CATALOG[arg].ru}\n${r.text}`, files: r.files || [new AttachmentBuilder(spriteGifPath('love'), { name: 'claude.gif' })], components: r.components || [], allowedMentions: { parse: [] } });
      }
      break;
    }
    case 'sell1': await result(sellItems(uid, arg, 1), (t) => itemView(uid, arg, t)); break;
    case 'sellall': await result(sellItems(uid, arg, 1e6), (t) => itemView(uid, arg, t)); break;
    case 'sellcat': {
      let sum = 0, n = 0;
      for (const [item, g] of counts(uid)) {
        if (catOf(g.def) !== arg || g.def.cat === 'tool' || (kv.get(`showcase:${uid}`) || []).includes(item)) continue;
        const r = sellItems(uid, item, 1e6);
        if (!r.error) { const m = r.text.match(/×(\d+) за \*\*(\d+)\*\*/); if (m) { n += +m[1]; sum += +m[2]; } }
      }
      await show(it, catView(uid, arg));
      await it.followUp({ content: n ? `💰 Клод купил ${n} шт. за **${sum}** ${COIN} (вещи с витрины не трогал). Баланс: ${wallet(uid).coins}` : 'Продавать нечего', flags: MessageFlags.Ephemeral });
      break;
    }
    case 'show': {
      let sc = kv.get(`showcase:${uid}`) || [];
      let note;
      if (sc.includes(arg)) { sc = sc.filter((x) => x !== arg); note = '🖼️ Убрано с витрины'; }
      else if (sc.length >= 3) note = '🖼️ На витрине уже 3 вещи — сначала убери одну';
      else { sc.push(arg); note = '🖼️ Теперь это на твоей витрине — её видно в /inv кто:@ты'; }
      kv.set(`showcase:${uid}`, sc);
      await show(it, itemView(uid, arg, note));
      break;
    }
    case 'toclaude': await gifts.sendGift(it, uid, arg, { ephemeralUpdate: (t) => itemView(uid, arg, t) }); break;
    case 'give': {
      const to = it.users?.first();
      if (to && to.id === it.client.user.id) { await gifts.sendGift(it, uid, arg, { ephemeralUpdate: (t) => itemView(uid, arg, t) }); break; }
      if (!to || to.bot || to.id === uid) { await eph(it, 'Подарить можно только другому человеку 🙂'); break; }
      const frozen = debtBlock(uid); // 🧊 должник с просрочкой не может вывести вещи друзьям
      if (frozen) { await eph(it, frozen); break; }
      const ids = freeOf(uid, arg);
      const d = itemDef(arg);
      if (!ids.length || !d) { await eph(it, 'Этого уже нет'); break; }
      moveItem(ids[0], to.id);
      noteCatch(to.id, arg);
      const notes = d.set ? checkSet(to.id, d.set) : [];
      bump(uid, 'gifts_given');
      const gsec = H.onGive(uid, it);
      it.client.users.send(to.id, `🎁 **${me(it)}** подарил(а) тебе ${d.em} **${d.ru}**! Смотри в /inv${notes.length ? `\n${notes.join('\n')}` : ''}`).catch(() => {});
      if (d.gift || rank(d.rarity) >= 3) it.channel?.send({ content: `🎁 **${me(it)}** дарит **${nameOf(to.id)}** ${d.em} ${d.ru}${d.gift ? ' 🧡' : '!'}`, allowedMentions: { parse: [] } }).catch(() => {});
      await show(it, itemView(uid, arg, `🎁 Подарено: ${nameOf(to.id)}`));
      if (gsec) await it.followUp({ content: gsec.trim(), flags: MessageFlags.Ephemeral }).catch(() => {});
      break;
    }
    default: return false;
  }
  return true;
}

/** Подарки Клоду (claudegift.js) — им нужны функции рюкзака */
export const gifts = makeGiftHandlers({ freeOf, counts });

/** Для панели */
export function inventoryStats() {
  const byCat = {};
  for (const r of db.prepare("SELECT item, COUNT(*) AS n FROM inv WHERE user_id != 'claude' GROUP BY item").all()) {
    const d = itemDef(r.item); if (!d || d.hidden) continue;
    const c = catOf(d); byCat[c] = (byCat[c] || 0) + r.n;
  }
  const top = db.prepare("SELECT user_id, COUNT(*) AS kinds FROM fish_seen WHERE item != 'chest' GROUP BY user_id ORDER BY kinds DESC LIMIT 5").all().map((r) => ({ name: nameOf(r.user_id), kinds: r.kinds }));
  const sets = db.prepare("SELECT COUNT(*) AS n FROM kv WHERE key LIKE 'cardset:%'").get().n;
  return { total: Object.values(byCat).reduce((a, b) => a + b, 0), byCat: Object.entries(byCat).map(([c, n]) => ({ cat: `${CATS[c]?.em || ''} ${CATS[c]?.ru || c}`, n })).sort((a, b) => b.n - a.n), catalog: TOTAL(), top, sets };
}
