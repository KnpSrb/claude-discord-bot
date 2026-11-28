/**
 * 🎣 Рыбалка, 🎒 рюкзак и 🏪 рынок.
 *  /fish        — заброс раз в N минут (лимит в день): рыба, мусор или сундук с купоном-аксессуаром; картинка улова
 *  /bag         — рюкзак: продать рыбу Клоду, надеть купон на Клода, коллекция видов
 *  /market      — рынок между игроками: выставить предмет за свою цену, купить чужой (комиссия Клода 5%)
 */
import crypto from 'node:crypto';
import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, AttachmentBuilder, StringSelectMenuBuilder,
} from 'discord.js';
import { db, kv, getUser } from './db.js';
import { getSettings } from './settings.js';
import { local } from './time.js';
import { wallet, addCoins, spend, COIN, SHOP, outfitState, refreshOutfit, debtBlock } from './economy.js';
import { ACCESSORIES } from './sprites.js';
import { bump } from './levels.js';
import {
  FISH, RARITY, itemDef, addItem, userItems, getItem, removeItem, moveItem, itemValue, noteCatch, renderCatch, renderCatches, renderCollection, seenBy,
} from './items.js';
import { info } from './logger.js';
import { gearFor, hasBuff, activeBuffs, FOREVER } from './buffs.js';
import { hooks } from './hooks.js';
import { onFish } from './hidden.js';
import { toPurse, purseCfg } from './purse.js';

db.exec(`
CREATE TABLE IF NOT EXISTS market (id INTEGER PRIMARY KEY AUTOINCREMENT, seller TEXT, inv_id INTEGER, item TEXT, price INTEGER, ts INTEGER);
CREATE TABLE IF NOT EXISTS market_sales (id INTEGER PRIMARY KEY AUTOINCREMENT, seller TEXT, buyer TEXT, item TEXT, price INTEGER, fee INTEGER, ts INTEGER);
`);

export const fishCfg = () => ({ enabled: true, cooldownMin: 15, perDay: 10, marketFee: 0.05, ...(getSettings().fishing || {}) });
const rnd = (n) => crypto.randomInt(n);
const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const me = (it) => it.member?.displayName || it.user.globalName || it.user.username;
const eph = (it, content) => it.reply({ content, flags: MessageFlags.Ephemeral });

/* ---------- заброс ---------- */
const TOTAL_W = () => FISH.reduce((a, f) => a + f.w, 0);
const LUCKY = ['rare', 'epic', 'legendary'];
export function rollFish(luck = 1) {
  const wf = (f) => f.w * (LUCKY.includes(f.rarity) ? luck : 1);
  let x = (rnd(1_000_000) / 1_000_000) * FISH.reduce((a, f) => a + wf(f), 0);
  for (const f of FISH) { if ((x -= wf(f)) < 0) return f; }
  return FISH[0];
}
const randKg = (f) => (f.kg ? Math.round((f.kg[0] + (rnd(1000) / 1000) ** 2 * (f.kg[1] - f.kg[0])) * 10) / 10 : 0);
/** Средний доход с одного заброса (для проверки экономики) */
export function fishEV() {
  const W = TOTAL_W();
  return FISH.reduce((a, f) => a + (f.w / W) * (f.chest ? 60 : f.price), 0);
}
const wearKeys = () => Object.entries(SHOP).filter(([, v]) => v.kind === 'wear').map(([k]) => k);

async function fish(it) {
  const c = fishCfg();
  if (!c.enabled) return eph(it, 'Рыбалка сейчас закрыта 🎣');
  const uid = it.user.id;
  const g = gearFor(uid, 'fish');
  const perDay = c.perDay + g.extra, cdMin = c.cooldownMin * g.cd * (hooks.fishCooldownMult?.() ?? 1);
  const st = kv.get(`fish:${uid}`) || {};
  const day = local().key;
  const today = st.day === day ? st.n : 0;
  if (today >= perDay) return eph(it, `🎣 На сегодня хватит — ${perDay} забросов в день. Рыба тоже хочет отдохнуть. Приходи завтра!`);
  const wait = (st.last || 0) + cdMin * 60e3 - Date.now();
  if (wait > 0) return eph(it, `🎣 Удочка ещё сохнет — следующий заброс через **${Math.ceil(wait / 60e3)}** мин.`);
  kv.set(`fish:${uid}`, { day, n: today + 1, last: Date.now() });
  bump(uid, 'fish_casts');
  const double = hasBuff(uid, 'doublehook');
  const catches = [catchOne(it, uid, g)];
  if (double) catches.push(catchOne(it, uid, g));
  let extra = catches.map((x) => x.extra).join('');
  if (rnd(100) < 6) { addItem(uid, 'bottle_msg'); noteCatch(uid, 'bottle_msg'); extra += '\n🍾 А ещё в леске запуталась **бутылка с запиской**! Открой её в /inv.'; }
  const line = (x) => {
    const d = x.row.def, R = RARITY[d.rarity];
    return x.f.rarity === 'junk' ? `**${d.ru}** ${d.em} (мусор 😅)`
      : `${R.em} **${d.ru}**${x.row.meta?.kg ? ` на **${String(x.row.meta.kg).replace('.', ',')} кг**` : ''}${x.firstTime ? ' 📖 _новый вид!_' : ''}`;
  };
  let text;
  if (!double) {
    const x = catches[0], d = x.row.def;
    text = x.f.rarity === 'junk'
      ? `🎣 ${me(it)} закинул(а) удочку… и вытащил(а) **${d.ru}** ${d.em}. Ну хоть мусор из реки убрали 😅`
      : `🎣 ${me(it)} поймал(а) ${line(x)}!`;
  } else {
    const until = activeBuffs(uid).doublehook;
    text = `🎣🪝 ${me(it)} закинул(а) двойной крючок и вытащил(а) сразу двух: ${catches.map(line).join(' и ')}!\n-# ${until >= FOREVER ? 'двойной крючок навсегда' : `пробный двойной крючок ещё <t:${Math.floor(until / 1000)}:R> · навсегда — в /shop`}`;
  }
  const sellable = catches.filter((x) => !x.f.chest);
  const buttons = new ActionRowBuilder().addComponents(
    ...sellable.map((x) => new ButtonBuilder().setCustomId(`fish:sell:${x.row.id}:${uid}`).setLabel(`Продать${double ? ` «${x.row.def.ru}»` : ' Клоду'} · ${itemValue(x.row)}`.slice(0, 80)).setEmoji('💰').setStyle(ButtonStyle.Success)),
    new ButtonBuilder().setCustomId('bag:open').setLabel('Рюкзак').setEmoji('🎒').setStyle(ButtonStyle.Secondary),
  );
  await it.reply({
    content: `${text}${extra}\n-# забросов сегодня: ${today + 1}/${perDay} · следующий через ${Math.round(cdMin)} мин`,
    files: [new AttachmentBuilder(renderCatches(catches.map((x) => x.row), { name: me(it) }), { name: 'catch.png' })],
    components: [buttons], allowedMentions: { parse: [] },
  });
}

/** Один улов: рыба, мусор или сундук. Возвращает { f, row, extra, firstTime } */
function catchOne(it, uid, g) {
  const f = rollFish(g.luck);
  let row, extra = '';
  if (f.chest) {
    const keys = wearKeys();
    const key = keys[rnd(keys.length)];
    const id = addItem(uid, `voucher:${key}`, { from: 'chest' });
    row = getItem(id);
    extra = `\n🧰 Внутри сундука — купон **${ACCESSORIES[key].emoji} ${ACCESSORIES[key].ru}**! Надень его на Клода через /bag или продай на /market.`;
    noteCatch(uid, 'chest');
  } else {
    const kg = randKg(f);
    const id = addItem(uid, f.id, kg ? { kg } : {});
    row = getItem(id);
    noteCatch(uid, f.id, kg);
    if (f.rarity === 'legendary') {
      info(`🎣 ${it.user.username} поймал(а) легенду: ${f.ru}`);
      it.channel?.send({ content: `🌟 **${me(it)}** выловил(а) легендарную **${f.ru}**! Такое бывает раз на сотни забросов.`, allowedMentions: { parse: [] } }).catch(() => {});
    }
  }
  extra += onFish(uid, it, f);
  extra += hooks.fishCast?.(uid, it, f) || '';
  const firstTime = seenBy(uid).find((s) => s.item === (f.chest ? 'chest' : f.id))?.n === 1;
  return { f, row, extra, firstTime };
}

/* ---------- рюкзак ---------- */
function bagView(uid) {
  const items = userItems(uid);
  const fishItems = items.filter((r) => r.def.cat === 'fish');
  const vouchers = items.filter((r) => r.def.voucher);
  const fishSum = fishItems.reduce((a, r) => a + itemValue(r), 0);
  const groups = new Map();
  for (const r of items.filter((x) => x.def.cat === 'fish' || x.def.voucher)) {
    const g = groups.get(r.item) || { def: r.def, n: 0, sum: 0 };
    g.n++; g.sum += itemValue(r);
    groups.set(r.item, g);
  }
  const listed = db.prepare('SELECT COUNT(*) AS n FROM market WHERE seller = ?').get(uid).n;
  const embed = new EmbedBuilder().setColor(0x62a8ff).setTitle('🎒 Рюкзак')
    .setDescription([...groups.values()].sort((a, b) => b.sum - a.sum).map((g) => `${g.def.em} **${g.def.ru}** ×${g.n} — ${g.sum} ${COIN}`).join('\n').slice(0, 3800) || '_Пусто. Сходи на рыбалку — /fish_')
    .addFields(
      { name: '💰 Вся рыба стоит', value: `**${fishSum}** ${COIN}`, inline: true },
      { name: '📖 Коллекция', value: `${seenBy(uid).filter((s) => s.item !== 'chest').length}/${FISH.filter((f) => !f.chest).length} видов`, inline: true },
      { name: '🏪 На рынке', value: `${listed} лот(ов)`, inline: true },
    );
  const rows = [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('bag:sellall').setLabel(`Продать всю рыбу · ${fishSum}`).setEmoji('💰').setStyle(ButtonStyle.Success).setDisabled(!fishItems.length),
    new ButtonBuilder().setCustomId('bag:coll').setLabel('Коллекция').setEmoji('📖').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('mk:open').setLabel('Рынок').setEmoji('🏪').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('inv:home').setLabel('Весь инвентарь').setEmoji('🎒').setStyle(ButtonStyle.Secondary),
  )];
  if (vouchers.length) {
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('bag:wear').setPlaceholder('🎩 Надеть купон на Клода (на 24 ч)')
      .addOptions(vouchers.slice(0, 25).map((r) => ({ label: r.def.ru.slice(0, 100), value: String(r.id), emoji: r.def.em })))));
  }
  if (fishItems.length) {
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('bag:sell1').setPlaceholder('💰 Продать Клоду что-то одно')
      .addOptions(fishItems.slice(0, 25).map((r) => ({ label: `${r.def.ru}${r.meta?.kg ? ` ${r.meta.kg} кг` : ''} — ${itemValue(r)}`.slice(0, 100), value: String(r.id), emoji: r.def.em })))));
  }
  return { embeds: [embed], components: rows, flags: MessageFlags.Ephemeral };
}

function sellToClaude(uid, ids) {
  let sum = 0, n = 0;
  for (const id of ids) {
    const r = getItem(id);
    if (!r || r.user_id !== uid || r.def?.voucher) continue;
    if (db.prepare('SELECT 1 FROM market WHERE inv_id = ?').get(id)) continue; // выставлен на рынке
    const v = itemValue(r);
    if (removeItem(id)) { sum += v; n++; }
  }
  if (sum) addCoins(uid, sum, 'рыбалка: продажа');
  return { sum, n };
}

/** Надеть купон на Клода — как покупка в магазине, только без монет */
function wearVoucher(uid, invId) {
  const r = getItem(invId);
  if (!r || r.user_id !== uid || !r.def?.voucher) return null;
  const key = r.def.voucher;
  removeItem(invId);
  const o = outfitState();
  o[ACCESSORIES[key].slot] = { item: key, until: Date.now() + 24 * 3.6e6, by: uid };
  kv.set('outfit', o);
  refreshOutfit();
  return key;
}

/* ---------- рынок ---------- */
function marketView(uid) {
  const rows = db.prepare('SELECT * FROM market ORDER BY ts DESC LIMIT 25').all().map((m) => ({ ...m, def: itemDef(m.item), inv: getItem(m.inv_id) })).filter((m) => m.def && m.inv);
  const embed = new EmbedBuilder().setColor(0xffd34d).setTitle('🏪 Рынок')
    .setDescription(rows.map((m) => `${m.def.em} **${m.def.ru}**${m.inv.meta?.kg ? ` (${m.inv.meta.kg} кг)` : ''} — **${m.price}** ${COIN} · продаёт ${nameOf(m.seller)}${m.seller === uid ? ' _(твой)_' : ''}`).join('\n').slice(0, 3900)
      || '_Пока пусто. Выставь что-нибудь из рюкзака — кнопка ниже._')
    .setFooter({ text: `Комиссия Клода — ${Math.round(fishCfg().marketFee * 100)}% с продажи · у тебя ${wallet(uid).coins} монет` });
  const comps = [];
  const buyable = rows.filter((m) => m.seller !== uid);
  if (buyable.length) {
    comps.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('mk:buy').setPlaceholder('🛒 Купить…')
      .addOptions(buyable.map((m) => ({ label: `${m.def.ru} — ${m.price}`.slice(0, 100), value: String(m.id), emoji: m.def.em, description: `продаёт ${nameOf(m.seller)}`.slice(0, 100) })))));
  }
  comps.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('mk:sellmenu').setLabel('Выставить предмет').setEmoji('📦').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('mk:mine').setLabel('Мои лоты').setEmoji('🗂️').setStyle(ButtonStyle.Secondary),
  ));
  return { embeds: [embed], components: comps, flags: MessageFlags.Ephemeral };
}

function sellMenu(uid, price = 0) {
  const all = userItems(uid).filter((r) => !db.prepare('SELECT 1 FROM market WHERE inv_id = ?').get(r.id));
  if (!all.length) return { content: 'В рюкзаке нечего выставить — открой кейс (/case) или порыбачь (/fish) 🎣', flags: MessageFlags.Ephemeral };
  const byKind = new Map();
  for (const r of all) { const g = byKind.get(r.item); if (!g || itemValue(r) > itemValue(g.r)) byKind.set(r.item, { r, n: (g?.n || 0) + 1 }); else g.n++; }
  const items = [...byKind.values()].sort((a, b) => itemValue(b.r) - itemValue(a.r)).slice(0, 25).map((g) => ({ ...g.r, _n: g.n }));
  return {
    content: price ? `Что выставить за **${price}** ${COIN}?` : 'Выбери предмет — потом спрошу цену (подсказка: Клод купил бы его за указанную сумму).',
    components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`mk:list:${price}`).setPlaceholder('📦 Предмет')
      .addOptions(items.slice(0, 25).map((r) => ({ label: `${r.def.ru}${r.meta?.kg ? ` ${r.meta.kg} кг` : ''}${r._n > 1 ? ` (есть ${r._n})` : ''}`.slice(0, 100), value: String(r.id), emoji: r.def.em, description: `Клод даст ${itemValue(r)}` }))))],
    flags: MessageFlags.Ephemeral,
  };
}

async function listItem(it, invId, price) {
  const uid = it.user.id;
  const r = getItem(invId);
  if (!r || r.user_id !== uid) return eph(it, 'Этого предмета у тебя уже нет');
  if (db.prepare('SELECT 1 FROM market WHERE inv_id = ?').get(invId)) return eph(it, 'Он уже на рынке');
  if (!(price >= 1 && price <= 100000)) return eph(it, 'Цена — от 1 до 100000');
  if (db.prepare('SELECT COUNT(*) AS n FROM market WHERE seller = ?').get(uid).n >= 10) return eph(it, 'Не больше 10 лотов одновременно');
  db.prepare('INSERT INTO market (seller, inv_id, item, price, ts) VALUES (?,?,?,?,?)').run(uid, invId, r.item, price, Date.now());
  await it.reply({ content: `📦 Выставлено: ${r.def.em} **${r.def.ru}** за **${price}** ${COIN}. Пока лот висит, предмет нельзя продать Клоду — снять можно в «Мои лоты».`, flags: MessageFlags.Ephemeral });
  it.channel?.send({ content: `🏪 **${me(it)}** выставил(а) на рынок ${r.def.em} **${r.def.ru}**${r.meta?.kg ? ` (${r.meta.kg} кг)` : ''} за **${price}** ${COIN} — /market`, allowedMentions: { parse: [] } }).catch(() => {});
}

async function buyListing(it, id) {
  const uid = it.user.id;
  const m = db.prepare('SELECT * FROM market WHERE id = ?').get(id);
  if (!m) return eph(it, 'Этот лот уже купили или сняли');
  if (m.seller === uid) return eph(it, 'Это твой лот 🙂');
  const blocked = debtBlock(uid);
  if (blocked) return eph(it, blocked);
  const r = getItem(m.inv_id);
  if (!r || r.user_id !== m.seller) { db.prepare('DELETE FROM market WHERE id = ?').run(id); return eph(it, 'Предмет пропал — лот снят'); }
  if (!spend(uid, m.price, `рынок: покупка ${m.item}`)) return eph(it, `Не хватает: нужно ${m.price}, у тебя ${wallet(uid).coins} ${COIN}`);
  // атомарно снимаем лот: если кто-то успел раньше — возвращаем деньги
  if (!db.prepare('DELETE FROM market WHERE id = ?').run(id).changes) { addCoins(uid, m.price, 'рынок: возврат'); return eph(it, 'Кто-то успел раньше 😅 Деньги вернул.'); }
  const fee = Math.ceil(m.price * fishCfg().marketFee);
  moveItem(m.inv_id, uid);
  addCoins(m.seller, m.price - fee, `рынок: продажа ${m.item}`);
  toPurse(fee, 'рынок', m.item, m.seller);
  db.prepare('INSERT INTO market_sales (seller, buyer, item, price, fee, ts) VALUES (?,?,?,?,?,?)').run(m.seller, uid, m.item, m.price, fee, Date.now());
  await it.reply({ content: `🛒 Куплено: ${r.def.em} **${r.def.ru}** за **${m.price}** ${COIN}. Уже в рюкзаке!`, flags: MessageFlags.Ephemeral });
  it.channel?.send({ content: `🤝 **${me(it)}** купил(а) у **${nameOf(m.seller)}** ${r.def.em} ${r.def.ru} за **${m.price}** ${COIN}`, allowedMentions: { parse: [] } }).catch(() => {});
  it.client.users.send(m.seller, `🏪 Твой лот продан: ${r.def.em} **${r.def.ru}** купил(а) ${me(it)} за ${m.price} ${COIN} (тебе ${m.price - fee} после комиссии).`).catch(() => {});
}

/* ---------- команды и кнопки ---------- */
export const fishingCommands = [
  new SlashCommandBuilder().setName('fish').setDescription('🎣 Закинуть удочку: рыба, мусор или сундук с аксессуаром'),
  new SlashCommandBuilder().setName('bag').setDescription('🎒 Рюкзак: улов, купоны, коллекция'),
  new SlashCommandBuilder().setName('market').setDescription('🏪 Рынок: купить и продать улов и купоны друг другу')
    .addIntegerOption((o) => o.setName('продать_за').setDescription('Сразу выставить предмет за эту цену').setMinValue(1).setMaxValue(100000).setRequired(false)),
].map((c) => c.toJSON());

export async function onFishingCommand(it) {
  if (it.commandName === 'fish') await fish(it);
  else if (it.commandName === 'bag') await it.reply(bagView(it.user.id));
  else if (it.commandName === 'market') {
    const p = it.options.getInteger('продать_за');
    await it.reply(p ? sellMenu(it.user.id, p) : marketView(it.user.id));
  } else return false;
  return true;
}

export async function onFishingComponent(it) {
  const id = it.customId || '';
  const uid = it.user.id;
  if (id.startsWith('fish:sell:')) {
    const [, , invId, owner] = id.split(':');
    if (owner !== uid) return eph(it, 'Это не твой улов 🙂').then(() => true);
    const { sum } = sellToClaude(uid, [Number(invId)]);
    await eph(it, sum ? `💰 Продано Клоду за **${sum}** ${COIN}. Баланс: ${wallet(uid).coins}` : 'Уже продано или выставлено на рынок');
  } else if (id === 'bag:open') await it.reply(bagView(uid));
  else if (id === 'bag:sellall') {
    const listed = new Set(db.prepare('SELECT inv_id FROM market WHERE seller = ?').all(uid).map((r) => r.inv_id));
    const { sum, n } = sellToClaude(uid, userItems(uid).filter((r) => r.def.cat === 'fish' && !listed.has(r.id)).map((r) => r.id));
    await eph(it, n ? `💰 Клод купил всю рыбу (${n} шт.) за **${sum}** ${COIN}. Баланс: ${wallet(uid).coins}` : 'Продавать нечего');
  } else if (id === 'bag:sell1' && it.isStringSelectMenu()) {
    const inv = Number(it.values[0]);
    if (db.prepare('SELECT 1 FROM market WHERE inv_id = ?').get(inv)) return eph(it, 'Он выставлен на рынке — сначала сними лот').then(() => true);
    const { sum } = sellToClaude(uid, [inv]);
    await eph(it, sum ? `💰 Продано за **${sum}** ${COIN}` : 'Этого уже нет');
  } else if (id === 'bag:wear' && it.isStringSelectMenu()) {
    const inv = Number(it.values[0]);
    if (db.prepare('SELECT 1 FROM market WHERE inv_id = ?').get(inv)) return eph(it, 'Купон выставлен на рынке — сначала сними лот').then(() => true);
    const key = wearVoucher(uid, inv);
    if (!key) return eph(it, 'Этого купона уже нет').then(() => true);
    await it.reply({ content: `${ACCESSORIES[key].emoji} **${me(it)}** надел(а) на Клода «${ACCESSORIES[key].ru}» — на 24 часа!`, allowedMentions: { parse: [] } });
  } else if (id === 'bag:coll') {
    await it.reply({ files: [new AttachmentBuilder(renderCollection(uid, me(it)), { name: 'collection.png' })], flags: MessageFlags.Ephemeral });
  } else if (id === 'mk:open') await it.reply(marketView(uid));
  else if (id === 'mk:sellmenu') await it.reply(sellMenu(uid));
  else if (id.startsWith('mk:list:') && it.isStringSelectMenu()) {
    const price = Number(id.split(':')[2]);
    const invId = Number(it.values[0]);
    if (price) await listItem(it, invId, price);
    else {
      const { ModalBuilder, TextInputBuilder, TextInputStyle } = await import('discord.js');
      const r = getItem(invId);
      await it.showModal(new ModalBuilder().setCustomId(`mk:price:${invId}`).setTitle(`Цена: ${r?.def?.ru || 'предмет'}`.slice(0, 45))
        .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('price').setLabel('Сколько монет хочешь?')
          .setPlaceholder(`Клод дал бы ${r ? itemValue(r) : '?'}`).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(6))));
    }
  } else if (id.startsWith('mk:price:') && it.isModalSubmit()) {
    await listItem(it, Number(id.split(':')[2]), parseInt(it.fields.getTextInputValue('price').replace(/\D/g, ''), 10));
  } else if (id === 'mk:buy' && it.isStringSelectMenu()) await buyListing(it, Number(it.values[0]));
  else if (id === 'mk:mine') {
    const mine = db.prepare('SELECT * FROM market WHERE seller = ?').all(uid).map((m) => ({ ...m, def: itemDef(m.item) })).filter((m) => m.def);
    if (!mine.length) return eph(it, 'У тебя нет лотов на рынке').then(() => true);
    await it.reply({
      content: `🗂️ Твои лоты:\n${mine.map((m) => `${m.def.em} ${m.def.ru} — ${m.price} ${COIN}`).join('\n')}`,
      components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('mk:cancel').setPlaceholder('↩️ Снять лот')
        .addOptions(mine.slice(0, 25).map((m) => ({ label: `${m.def.ru} — ${m.price}`.slice(0, 100), value: String(m.id), emoji: m.def.em }))))],
      flags: MessageFlags.Ephemeral,
    });
  } else if (id === 'mk:cancel' && it.isStringSelectMenu()) {
    const ok = db.prepare('DELETE FROM market WHERE id = ? AND seller = ?').run(Number(it.values[0]), uid).changes;
    await eph(it, ok ? '↩️ Лот снят, предмет снова в рюкзаке' : 'Лот уже продан или снят');
  } else return false;
  return true;
}

/** Для панели и /profile */
export function fishingStats() {
  return {
    casts: db.prepare("SELECT COALESCE(SUM(n),0) AS n FROM fish_seen").get().n,
    listings: db.prepare('SELECT COUNT(*) AS n FROM market').get().n,
    sales: db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(price),0) AS sum, COALESCE(SUM(fee),0) AS fee FROM market_sales').get(),
    ev: fishEV(),
  };
}
