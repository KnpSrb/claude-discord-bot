/**
 * Пиксель-монеты 🪙 и магазин.
 *  - +2 монеты за сообщение (не чаще раза в 30 с), /daily с серией, награды в играх;
 *  - стартовый капитал при первом кошельке — 1 монета за 10 XP;
 *  - магазин: аксессуары на Клода (видны на всех его картинках 24 ч), цвет ника, заказ прожарки, печенька.
 */
import {
  SlashCommandBuilder, EmbedBuilder, MessageFlags, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, UserSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { db, getUser, kv } from './db.js';
import { getSettings } from './settings.js';
import { getLevel } from './levels.js';
import { ACCESSORIES, setOutfit, spriteGifPath, renderPreview } from './sprites.js';
import { setMood, getMood } from './mood.js';
import { festive, holiday } from './seasonal.js';
import { local } from './time.js';
import { info, warn } from './logger.js';
import { giveAllowed, giveRefund } from './sentinel.js';
import { toPurse, purseCfg } from './purse.js';
import { hasBuff, addBuff, setForever, isForever } from './buffs.js';
import { hooks } from './hooks.js';

db.exec(`
CREATE TABLE IF NOT EXISTS wallet (user_id TEXT PRIMARY KEY, coins INTEGER DEFAULT 0, earned INTEGER DEFAULT 0, last_earn INTEGER DEFAULT 0, last_daily TEXT, streak INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS coin_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, delta INTEGER, reason TEXT, ts INTEGER);
`);

// ┌─ 1·A ──────────────────────────────────────────────────────────────┐
// │ Котировки не печатают — их шепчут. Биржа открывается в 09:30.      │
// │ Первые четверть часа после открытия смотри, чем занят Клод:        │
// │ его статус в списке участников.                                   │
// └────────────────────────────────────────────────────────────────────┘
export const COIN = '🪙';
/** Блокировки трат (например, просроченный кредит): функции (userId) → текст отказа или null */
export const debtGuards = [];
export const debtBlock = (userId) => { for (const g of debtGuards) { const m = g(userId); if (m) return m; } return null; };
const eco = () => getSettings().economy || {};

export function wallet(userId) {
  let w = db.prepare('SELECT * FROM wallet WHERE user_id = ?').get(userId);
  if (!w) {
    const start = Math.floor((getLevel(userId).xp || 0) / 10);
    db.prepare('INSERT OR IGNORE INTO wallet (user_id, coins, earned) VALUES (?,?,?)').run(userId, start, start);
    w = db.prepare('SELECT * FROM wallet WHERE user_id = ?').get(userId);
  }
  return w;
}

export function addCoins(userId, delta, reason = '') {
  if (!delta || String(userId).startsWith('panel-')) return wallet(userId).coins;
  wallet(userId);
  db.prepare('UPDATE wallet SET coins = MAX(0, coins + ?), earned = earned + MAX(0, ?) WHERE user_id = ?').run(delta, delta, userId);
  db.prepare('INSERT INTO coin_log (user_id, delta, reason, ts) VALUES (?,?,?,?)').run(userId, delta, reason, Date.now());
  return wallet(userId).coins;
}

/** Комиссия за перевод: доля от суммы (economy.giveFee, по умолчанию 5%), не меньше 1 монеты */
export const giveRate = () => Math.max(0, Math.min(0.5, Number(eco().giveFee ?? 0.05) || 0));
export const giveFee = (n) => (giveRate() > 0 ? Math.max(1, Math.ceil(n * giveRate() - 1e-9)) : 0);

/**
 * Кредитные линии (кредитные карты): (userId, нехватка, reason) → true, если докинули нехватку на кошелёк.
 * Хуки трат (кэшбэк): (userId, n, reason) — после успешной траты.
 */
export const creditLines = [];
export const spendHooks = [];
export function spend(userId, n, reason) {
  const have = wallet(userId).coins;
  if (have < n) {
    let covered = false;
    for (const f of creditLines) { try { if (f(userId, n - have, reason)) { covered = true; break; } } catch (e) { warn(`Кредитка: ${e.message}`); } }
    if (!covered || wallet(userId).coins < n) return false;
  }
  addCoins(userId, -n, reason);
  for (const h of spendHooks) { try { h(userId, n, reason); } catch (e) { warn(`Кэшбэк: ${e.message}`); } }
  return true;
}

/** За сообщение в чате */
export function earnFromMessage(userId, ts = Date.now()) {
  if (eco().enabled === false || String(userId).startsWith('panel-')) return;
  const w = wallet(userId);
  if (ts - w.last_earn < 30000) return;
  // первое сообщение за день — бонус +10 (зовёт заходить каждый день)
  const first = local(w.last_earn || 0).key !== local(ts).key;
  const n = ((eco().perMessage ?? 2) + (first ? (eco().firstOfDay ?? 10) : 0)) * (hasBuff(userId, 'greed') ? 2 : 1);
  db.prepare('UPDATE wallet SET coins = coins + ?, earned = earned + ?, last_earn = ? WHERE user_id = ?').run(n, n, ts, userId);
  db.prepare('INSERT INTO coin_log (user_id, delta, reason, ts) VALUES (?,?,?,?)').run(userId, n, first ? 'сообщения' : 'сообщения', ts);
}

export const richList = (limit = 10) => db.prepare(`SELECT w.*, u.display_name FROM wallet w JOIN users u ON u.id = w.user_id
  WHERE u.ignored = 0 ORDER BY w.coins DESC LIMIT ?`).all(limit);

/* ---------- наряд Клода ---------- */
// kv 'outfit' = { head: {item, until, by}, face: …, neck: … }
export function outfitState() {
  const o = kv.get('outfit', {}) || {};
  const now = Date.now();
  for (const k of Object.keys(o)) if (!o[k] || o[k].until < now) delete o[k];
  return o;
}
/** Применить текущий наряд (вызывается раз в минуту и после покупки) */
export function refreshOutfit() {
  const o = outfitState();
  const f = festive();
  const hol = holiday();
  const changed = setOutfit({
    head: o.head?.item || ({ newyear: 'santa', halloween: 'pumpkin', valentine: 'hearts' }[hol] || null),
    face: o.face?.item || null,
    neck: o.neck?.item || null,
    snow: hol && getSettings().seasonal?.snow !== false ? { newyear: 'snow', halloween: 'bats', valentine: 'hearts' }[hol] : false,
  });
  if (changed) info(`Наряд Клода обновлён${hol ? ` (праздник: ${hol})` : f ? ' (новогодний режим)' : ''}: ${Object.values(o).map((x) => x.item).join(', ') || 'без аксессуаров'}`);
  return changed;
}

/* ---------- магазин ---------- */
const WEAR_PRICE = { crown: 300, tophat: 200, headphones: 200, bow: 150, glasses: 120, scarf: 120 };
export const SHOP = {
  ...Object.fromEntries(Object.entries(ACCESSORIES).filter(([k]) => !['santa', 'pumpkin', 'hearts'].includes(k)).map(([k, a]) => [k, {
    name: `${a.emoji} ${a.ru} на Клода`, price: WEAR_PRICE[k] || 150, desc: 'Клод носит это 24 часа на всех своих картинках', kind: 'wear',
  }])),
  cookie: { name: '🍪 Угостить Клода печенькой', price: 30, desc: 'Поднимает ему настроение и чуть-чуть отношение к тебе', kind: 'cookie' },
  roast: { name: '🔥 Заказать прожарку друга', price: 100, desc: 'Клод публично (по-доброму) прожарит выбранного', kind: 'roast' },
  doublehook: { name: '🪝 Двойной крючок', price: 600, desc: 'Навсегда: каждый /fish ловит сразу две рыбы — одним сообщением, на одной картинке', kind: 'buff', buff: 'doublehook', forever: true },
  color: { name: '🎨 Свой цвет ника', price: 500, desc: 'Роль с выбранным цветом (нужно право «Управлять ролями» у бота)', kind: 'color' },
};

export const economyCommands = [
  new SlashCommandBuilder().setName('coins').setDescription('Сколько у тебя пиксель-монет')
    .addUserOption((o) => o.setName('кто').setDescription('Чей кошелёк').setRequired(false)),
  new SlashCommandBuilder().setName('daily').setDescription('Ежедневная награда в монетах (серия даёт бонус)'),
  new SlashCommandBuilder().setName('give').setDescription('Перевести монеты другу (небольшая комиссия идёт Клоду)')
    .addUserOption((o) => o.setName('кому').setDescription('Кому').setRequired(true))
    .addIntegerOption((o) => o.setName('сколько').setDescription('Сколько монет').setMinValue(1).setMaxValue(100000).setRequired(true)),
  new SlashCommandBuilder().setName('shop').setDescription('Магазин Клода'),
  new SlashCommandBuilder().setName('buy').setDescription('Купить в магазине Клода')
    .addStringOption((o) => o.setName('товар').setDescription('Что купить').setRequired(true)
      .addChoices(...Object.entries(SHOP).map(([k, v]) => ({ name: `${v.name} — ${v.price}`.slice(0, 100), value: k }))))
    .addUserOption((o) => o.setName('кого').setDescription('Для прожарки: кого прожарить').setRequired(false))
    .addStringOption((o) => o.setName('цвет').setDescription('Для цвета ника: #ff8800').setRequired(false)),
].map((c) => c.toJSON());

export const displayName = (it, user) => it.guild?.members.cache.get(user.id)?.displayName || getUser(user.id)?.display_name || user.globalName || user.username;

async function coins(it) {
  const u = it.options.getUser('кто') || it.user;
  const w = wallet(u.id);
  const place = db.prepare('SELECT COUNT(*) AS n FROM wallet WHERE coins > ?').get(w.coins).n + 1;
  const top = richList(5);
  const embed = new EmbedBuilder().setColor(0xffd34d).setTitle(`${COIN} ${displayName(it, u)}: ${w.coins} монет`)
    .setDescription(`Место среди богачей: **${place}**\nВсего заработано: **${w.earned}**\nСерия /daily: **${w.streak}** дн.`)
    .addFields({ name: '💰 Богачи сервера', value: top.map((r, i) => `${['🥇', '🥈', '🥉'][i] || `${i + 1}.`} ${r.display_name} — ${r.coins} ${COIN}`).join('\n') || '—' })
    .setFooter({ text: 'Монеты: +2 за сообщение (+10 за первое за день), /daily, игры, звёзды ⭐ · потратить: /shop, /slots, /lottery' });
  await it.reply({ embeds: [embed], allowedMentions: { parse: [] } });
}

async function daily(it) {
  const w = wallet(it.user.id);
  const today = local().key;
  if (w.last_daily === today) return it.reply({ content: `Сегодня ты уже забирал награду 🙂 Приходи завтра! Серия: **${w.streak}** дн.`, flags: MessageFlags.Ephemeral });
  const yesterday = local(Date.now() - 864e5).key;
  const streak = w.last_daily === yesterday ? w.streak + 1 : 1;
  const base = Math.min(200, (eco().daily ?? 50) + (streak - 1) * 10);
  // поддержка тех, кто на мели: при балансе < 50 — ещё +30
  const help = w.coins < 50 ? (eco().lowBalanceBonus ?? 30) : 0;
  const bakery = hooks.dailyBonus?.() || 0;
  const amount = base + help + bakery;
  db.prepare('UPDATE wallet SET last_daily = ?, streak = ? WHERE user_id = ?').run(today, streak, it.user.id);
  const total = addCoins(it.user.id, amount, 'daily');
  await it.reply({ content: `${COIN} **+${amount}** монет!${help ? ` (из них +${help} — поддержка, раз на балансе было мало)` : ''}${bakery ? ` 🍪 +${bakery} от пекарни сервера.` : ''} Серия: **${streak}** дн.${streak > 1 ? ' 🔥' : ''} · теперь у тебя **${total}**${base < 200 ? '\n_Завтра будет на 10 больше, если не пропустишь_' : ''}`, ...(it.isButton?.() ? { flags: MessageFlags.Ephemeral } : {}) });
}

async function give(it) {
  const to = it.options.getUser('кому');
  const n = it.options.getInteger('сколько');
  if (to.bot || to.id === it.user.id) return it.reply({ content: 'Так нельзя 😏', flags: MessageFlags.Ephemeral });
  const blocked = debtBlock(it.user.id);
  if (blocked) return it.reply({ content: blocked, flags: MessageFlags.Ephemeral });
  const lim = giveAllowed(it.user.id, n);
  if (!lim.ok) return it.reply({ content: `Лимит переводов — 2000 ${COIN} в сутки. Сегодня можешь отдать ещё ${lim.left}.`, flags: MessageFlags.Ephemeral });
  const fee = giveFee(n);
  if (wallet(it.user.id).coins < n + fee) {
    giveRefund(it.user.id, n);
    return it.reply({ content: `Не хватает монет: перевод ${n} + комиссия ${fee} = **${n + fee}** ${COIN}, а у тебя ${wallet(it.user.id).coins}`, flags: MessageFlags.Ephemeral });
  }
  addCoins(it.user.id, -n, `перевод → ${to.id}`);
  if (fee) { addCoins(it.user.id, -fee, 'перевод: комиссия'); toPurse(fee, 'переводы', `${displayName(it, it.user)} → ${displayName(it, to)}`, it.user.id); }
  addCoins(to.id, n, `перевод ← ${it.user.id}`);
  hooks.transferred?.(it.user.id, to.id, n, it);
  await it.reply({ content: `💸 **${displayName(it, it.user)}** перевёл **${n}** ${COIN} → **${displayName(it, to)}**${fee ? `\n-# комиссия ${fee} ${COIN} (${Math.round(giveRate() * 100)}%) ушла Клоду` : ''}`, allowedMentions: { parse: [] } });
}

/* ---------- магазин: витрина с меню и кнопками ---------- */
function shopView(userId) {
  const o = outfitState();
  const wearing = Object.values(o).map((x) => `${ACCESSORIES[x.item]?.emoji} ${ACCESSORIES[x.item]?.ru} — от ${x.by === 'panel' ? 'админа' : getUser(x.by)?.display_name || 'кого-то'}, ещё ${Math.ceil((x.until - Date.now()) / 3.6e6)} ч`);
  const coinsNow = wallet(userId).coins;
  const embed = new EmbedBuilder().setColor(0xd97757).setTitle('🛒 Магазин Клода')
    .setDescription(Object.values(SHOP).map((v) => `${coinsNow >= v.price ? '✅' : '🔒'} **${v.name}** — ${v.price} ${COIN}`).join('\n')
      + '\n\n👇 **Выбери товар в меню** — покажу, как это выглядит, и куплю в один клик.')
    .addFields(
      { name: '👕 Сейчас на Клоде', value: wearing.join('\n') || (festive() ? '🎅 Новогодняя шапка (сезонная)' : 'ничего — купи ему что-нибудь!') },
      { name: '💰 Твой кошелёк', value: `**${coinsNow}** ${COIN}`, inline: true },
    )
    .setThumbnail('attachment://claude.gif');
  const menu = new StringSelectMenuBuilder().setCustomId('shop:pick').setPlaceholder('🛍️ Что купить?')
    .addOptions(Object.entries(SHOP).map(([k, v]) => ({
      label: `${v.name.replace(/^\S+\s/, '')} — ${v.price}`.slice(0, 100), value: k,
      description: v.desc.slice(0, 100), emoji: v.name.split(' ')[0],
    })));
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('shop:buy:cookie').setLabel(`Печенька · ${SHOP.cookie.price}`).setEmoji('🍪').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('shop:daily').setLabel('Ежедневная награда').setEmoji('🎁').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('shop:wallet').setLabel('Мой кошелёк').setEmoji('💰').setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu), buttons], files: [new AttachmentBuilder(spriteGifPath(getMood().label), { name: 'claude.gif' })] };
}

async function shop(it) {
  await it.reply({ ...shopView(it.user.id), flags: MessageFlags.Ephemeral });
}

/** Карточка товара (видна только покупателю) */
async function showItem(it, key) {
  const item = SHOP[key];
  const have = wallet(it.user.id).coins;
  const enough = have >= item.price;
  const embed = new EmbedBuilder().setColor(enough ? 0x5ed38a : 0x6f655b).setTitle(item.name)
    .setDescription(`${item.desc}\n\nЦена: **${item.price}** ${COIN} · у тебя: **${have}** ${COIN}${enough ? '' : `\n🔒 Не хватает **${item.price - have}** ${COIN} — заработай в чате, /daily или в играх`}`);
  const files = [];
  const rows = [];
  if (item.kind === 'wear') {
    files.push(new AttachmentBuilder(renderPreview(getMood().label, { [ACCESSORIES[key].slot]: key }), { name: 'preview.png' }));
    embed.setImage('attachment://preview.png').setFooter({ text: 'Так Клод будет выглядеть 24 часа на всех картинках' });
    rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`shop:buy:${key}`).setLabel(`Подарить за ${item.price}`).setEmoji(ACCESSORIES[key].emoji).setStyle(ButtonStyle.Success).setDisabled(!enough)));
  } else if (item.kind === 'roast') {
    rows.push(new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId('shop:roast').setPlaceholder(enough ? '🔥 Кого прожарить? (сразу купит)' : '🔒 Не хватает монет').setDisabled(!enough)));
  } else if (item.kind === 'color') {
    rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('shop:color').setLabel(`Выбрать цвет · ${item.price}`).setEmoji('🎨').setStyle(ButtonStyle.Success).setDisabled(!enough)));
  } else {
    rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`shop:buy:${key}`).setLabel(`Купить за ${item.price}`).setStyle(ButtonStyle.Success).setDisabled(!enough)));
  }
  await it.reply({ embeds: [embed], components: rows, files, flags: MessageFlags.Ephemeral });
}

let roastFn = null;
export function setRoastFn(fn) { roastFn = fn; }

/** Покупка — из /buy, кнопок и меню */
async function purchase(it, key, { target = null, color = '' } = {}) {
  const item = SHOP[key];
  if (!item) return it.reply({ content: 'Нет такого товара', flags: MessageFlags.Ephemeral });
  const have = wallet(it.user.id).coins;
  if (have < item.price) return it.reply({ content: `Не хватает: нужно ${item.price} ${COIN}, у тебя ${have}`, flags: MessageFlags.Ephemeral });
  const me = displayName(it, it.user);

  if (item.kind === 'wear') {
    spend(it.user.id, item.price, `магазин: ${key}`);
    toPurse(item.price * purseCfg().shopShare, 'магазин', key, it.user.id);
    const o = outfitState();
    o[ACCESSORIES[key].slot] = { item: key, until: Date.now() + 24 * 3.6e6, by: it.user.id };
    kv.set('outfit', o);
    await it.deferReply();
    refreshOutfit();
    setMood({ valence: Math.min(1, getMood().valence + 0.2) }, 'подарили аксессуар');
    return it.editReply({ content: `${ACCESSORIES[key].emoji} **${me}** подарил Клоду «${ACCESSORIES[key].ru}»! Клод носит это 24 часа.`, files: [new AttachmentBuilder(spriteGifPath('happy'), { name: 'claude-happy.gif' })], allowedMentions: { parse: [] } });
  }
  if (item.kind === 'buff') {
    if (item.forever && isForever(it.user.id, item.buff)) return it.reply({ content: `У тебя уже есть ${item.name} навсегда 🙂`, flags: MessageFlags.Ephemeral });
    spend(it.user.id, item.price, `магазин: ${key}`);
    toPurse(item.price * purseCfg().shopShare, 'магазин', key, it.user.id);
    if (item.forever) { setForever(it.user.id, item.buff); return it.reply({ content: `${item.name.split(' ')[0]} **${item.name.replace(/^\S+\s/, '')}** теперь твой **навсегда**! Каждый /fish — две рыбы 🎣🎣`, flags: MessageFlags.Ephemeral }); }
    const until = addBuff(it.user.id, item.buff, item.days * 24 * 60);
    return it.reply({ content: `${item.name.split(' ')[0]} **${item.name.replace(/^\S+\s/, '')}** работает до <t:${Math.floor(until / 1000)}:f> (<t:${Math.floor(until / 1000)}:R>). Повторная покупка продлевает.`, flags: MessageFlags.Ephemeral });
  }
  if (item.kind === 'cookie') {
    spend(it.user.id, item.price, 'печенька');
    toPurse(item.price * purseCfg().shopShare, 'магазин', 'cookie', it.user.id);
    hooks.cookieBought?.(); // 🍪 Печенька на бирже чуть дорожает
    hooks.spouseCookie?.(it.user.id); // 👑 каприз супруга Клода выполнен
    const m = getMood();
    setMood({ valence: Math.min(1, m.valence + 0.25), irritation: Math.max(0, m.irritation - 0.2), energy: Math.min(1, m.energy + 0.1) }, 'угостили печенькой');
    db.prepare('UPDATE users SET affinity = MIN(1, affinity + 0.03) WHERE id = ?').run(it.user.id);
    return it.reply({ content: `🍪 *хрум-хрум* Спасибо, ${me}! Настроение заметно лучше.`, files: [new AttachmentBuilder(spriteGifPath('love'), { name: 'claude-love.gif' })], allowedMentions: { parse: [] }, flags: MessageFlags.Ephemeral });
  }
  if (item.kind === 'roast') {
    if (!target) return it.reply({ content: 'Выбери, кого прожарить 🔥', flags: MessageFlags.Ephemeral });
    if (target.bot) return it.reply({ content: 'Ботов не жарю — они и так железные 🤖', flags: MessageFlags.Ephemeral });
    if (!roastFn) return it.reply({ content: 'Прожарка недоступна', flags: MessageFlags.Ephemeral });
    spend(it.user.id, item.price, `прожарка ${target.id}`);
    await it.deferReply();
    try {
      const text = await roastFn(target.id, displayName(it, target));
      toPurse(item.price * purseCfg().shopShare, 'магазин', 'roast', it.user.id);
      return it.editReply({ content: `🔥 **${me}** заказал прожарку **${displayName(it, target)}**:\n${text}`.slice(0, 1990), allowedMentions: { parse: [] } });
    } catch {
      addCoins(it.user.id, item.price, 'возврат: прожарка');
      return it.editReply({ content: '😵 Нейронка не ответила — монеты вернул' });
    }
  }
  if (item.kind === 'color') {
    const c = String(color || '').trim().replace(/^#?/, '#');
    if (!/^#[0-9a-f]{6}$/i.test(c)) return it.reply({ content: 'Цвет нужен в формате #ff8800 — найди любой на htmlcolorcodes.com', flags: MessageFlags.Ephemeral });
    if (!it.guild) return it.reply({ content: 'Только на сервере', flags: MessageFlags.Ephemeral });
    await it.deferReply({ flags: MessageFlags.Ephemeral });
    const hex = parseInt(c.slice(1), 16);
    try {
      const member = await it.guild.members.fetch(it.user.id);
      let role = member.roles.cache.find((r) => r.name.startsWith('🎨 '));
      if (role) await role.setColor(hex);
      else {
        role = await it.guild.roles.create({ name: `🎨 ${me}`.slice(0, 100), color: hex, reason: 'Магазин Клода' });
        const top = it.guild.members.me.roles.highest.position;
        await role.setPosition(Math.max(1, top - 1)).catch(() => {});
        await member.roles.add(role);
      }
      spend(it.user.id, item.price, 'цвет ника');
      toPurse(item.price * purseCfg().shopShare, 'магазин', 'color', it.user.id);
      return it.editReply({ content: `🎨 Готово! Теперь у **${me}** цвет \`${c.toLowerCase()}\``, allowedMentions: { parse: [] } });
    } catch (e) {
      warn(`Цвет ника: ${e.message}`);
      return it.editReply({ content: '😕 Не получилось: дай боту право **«Управлять ролями»** и подними его роль выше остальных. Монеты не списаны.' });
    }
  }
}

async function buy(it) {
  const key = it.options.getString('товар');
  if (SHOP[key]?.kind === 'roast' && !it.options.getUser('кого')) return showItem(it, key);
  if (SHOP[key]?.kind === 'color' && !it.options.getString('цвет')) return showItem(it, key);
  return purchase(it, key, { target: it.options.getUser('кого'), color: it.options.getString('цвет') });
}

const QUICK_COLORS = '#ff5555 красный · #ff9f43 оранжевый · #feca57 жёлтый · #1dd1a1 мятный · #54a0ff синий · #a77bff фиолетовый · #ff7eb6 розовый';

/** Меню, кнопки и окна магазина */
export async function onEconomyComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('shop:')) return false;
  if (id === 'shop:pick' && it.isStringSelectMenu()) await showItem(it, it.values[0]);
  else if (id.startsWith('shop:buy:')) await purchase(it, id.slice(9));
  else if (id === 'shop:roast' && it.isUserSelectMenu()) await purchase(it, 'roast', { target: it.users.first() });
  else if (id === 'shop:color' && it.isButton()) {
    await it.showModal(new ModalBuilder().setCustomId('shop:colorset').setTitle('🎨 Цвет ника')
      .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('hex').setLabel('Цвет, например #ff7eb6')
        .setPlaceholder(QUICK_COLORS.slice(0, 100)).setStyle(TextInputStyle.Short).setMinLength(6).setMaxLength(7).setRequired(true))));
  } else if (id === 'shop:colorset' && it.isModalSubmit()) await purchase(it, 'color', { color: it.fields.getTextInputValue('hex') });
  else if (id === 'shop:daily') await daily(it);
  else if (id === 'shop:wallet') {
    const w = wallet(it.user.id);
    await it.reply({ content: `💰 У тебя **${w.coins}** ${COIN} · заработано всего ${w.earned} · серия /daily: ${w.streak} дн.`, flags: MessageFlags.Ephemeral });
  } else return false;
  return true;
}

export async function onEconomyCommand(it) {
  const fn = { coins, daily, give, shop, buy }[it.commandName];
  if (!fn) return false;
  await fn(it);
  return true;
}
