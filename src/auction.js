/**
 * 🔨 Аукцион Клода. Ставки в реальном времени кнопкой; ставка в последние 2 минуты продлевает торги на 2 минуты.
 *  Лоты Клода (пару раз в день): частный остров, замок со скидкой, мешок крипты, именной титул.
 *  Лоты игроков (/auction продать): своя недвижимость или бизнес. Комиссия аукционного дома 5%.
 *  Ставка замораживается сразу; перебили — монеты возвращаются.
 */
import { EmbedBuilder, MessageFlags, ActionRowBuilder, ButtonBuilder, ButtonStyle, SlashCommandBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, StringSelectMenuBuilder } from 'discord.js';
import { db, kv, getUser } from './db.js';
import { wallet, addCoins, spend, COIN, debtBlock } from './economy.js';
import { toPurse, fromPurse } from './purse.js';
import { info, warn } from './logger.js';
import { local } from './time.js';
import { viewExtras } from './bank.js';
import { COINS, grantTokens, price } from './exchange.js';
import { ESTATE, BIZ, grantEstate } from './life.js';

db.exec(`CREATE TABLE IF NOT EXISTS auc (id INTEGER PRIMARY KEY AUTOINCREMENT, seller TEXT, kind TEXT, item TEXT, title TEXT, start INTEGER, bid INTEGER DEFAULT 0, bidder TEXT,
  ends INTEGER, ch TEXT, msg TEXT, done INTEGER DEFAULT 0, bids INTEGER DEFAULT 0)`);

const nameOf = (id) => (id === 'claude' ? 'Клод' : getUser(id)?.display_name || 'кто-то');
const eph = (it, content) => (it.replied || it.deferred ? it.followUp({ content, flags: MessageFlags.Ephemeral }) : it.reply({ content, flags: MessageFlags.Ephemeral }));
const HOUSE = 0.05, SNIPE = 2 * 60e3;
const minNext = (a) => (a.bid ? a.bid + Math.max(1, Math.ceil(a.bid * 0.05)) : a.start);
const get = (id) => db.prepare('SELECT * FROM auc WHERE id = ?').get(id);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

export const TITLES = ['👑 Барон Пикселей', '🐉 Повелитель Монет', '🎩 Магнат', '🦈 Акула Биржи', '🌙 Лунный Инвестор', '🏴‍☠️ Капитан Чёрной Метки', '🍪 Хранитель Печенек', '🧠 Гений Финансов'];
export const titleOf = (uid) => kv.get(`title:${uid}`) || null;
viewExtras.push((uid) => (titleOf(uid) ? { name: '🏅 Титул', value: titleOf(uid), inline: true } : null));

function view(a) {
  const left = a.ends - Date.now(), over = a.done || left <= 0;
  const e = new EmbedBuilder().setColor(over ? 0x6f655b : 0xd4a017).setTitle(`🔨 Лот №${a.id}: ${a.title}`)
    .setDescription(`Продавец: **${nameOf(a.seller)}**\n${a.bid ? `Текущая ставка: **${a.bid}** ${COIN} — **${nameOf(a.bidder)}** (${a.bids} ст.)` : `Стартовая цена: **${a.start}** ${COIN}`}\n`
      + (over ? (a.bidder ? `\n🏆 **Продано!** Победитель — **${nameOf(a.bidder)}** за **${a.bid}** ${COIN}` : '\n😶 Торги закрыты — ставок не было') : `\nЗакрытие <t:${Math.floor(a.ends / 1000)}:R> · следующая ставка от **${minNext(a)}**`))
    .setFooter({ text: 'Ставка в последние 2 минуты продлевает торги. Перебили — монеты вернутся.' });
  return { embeds: [e], allowedMentions: { parse: [] }, components: over ? [] : [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`auc:bid:${a.id}`).setLabel('Сделать ставку').setEmoji('🔨').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`auc:min:${a.id}`).setLabel(`+ мин. (${minNext(a)})`).setEmoji('⚡').setStyle(ButtonStyle.Primary))] };
}
function placeBid(uid, id, n) {
  const a = get(id);
  if (!a || a.done || a.ends <= Date.now()) return { err: 'Торги уже закрыты' };
  if (a.seller === uid) return { err: 'На свой лот ставить нельзя 🙂' };
  if (a.bidder === uid) return { err: 'Твоя ставка и так лидирует' };
  const blk = debtBlock(uid); if (blk) return { err: blk };
  if (n < minNext(a)) return { err: `Минимальная ставка — ${minNext(a)} ${COIN}` };
  if (!spend(uid, n, `банк: аукцион, ставка на лот №${id}`)) return { err: `Не хватает: у тебя ${wallet(uid).coins} ${COIN}` };
  if (a.bidder) addCoins(a.bidder, a.bid, `банк: аукцион, ставка перебита (лот №${id})`);
  const ends = a.ends - Date.now() < SNIPE ? Date.now() + SNIPE : a.ends;
  db.prepare('UPDATE auc SET bid = ?, bidder = ?, ends = ?, bids = bids + 1 WHERE id = ?').run(n, uid, ends, id);
  return { a: get(id), prev: a.bidder, prevBid: a.bid };
}
function give(a) {
  const w = a.bidder;
  if (a.kind === 'estate') {
    if (a.seller === 'claude') grantEstate(w, a.item);
    else db.prepare("UPDATE estate SET user_id = ?, mode = 'live', tenant = NULL, rent = 0, pledged = 0 WHERE id = ?").run(w, Number(a.item));
  } else if (a.kind === 'biz') db.prepare('UPDATE biz SET user_id = ? WHERE id = ?').run(w, Number(a.item));
  else if (a.kind === 'title') kv.set(`title:${w}`, a.item);
  else if (a.kind === 'crypto') { const [coin, v] = a.item.split(':'); grantTokens(w, coin, Number(v), 'выигрыш на аукционе'); }
}
function unlock(a) { // лот игрока вернулся без продажи
  if (a.kind === 'estate') db.prepare('UPDATE estate SET mode = ? WHERE id = ? AND mode = ?').run('live', Number(a.item), 'auction');
}
async function finish(bot, a) {
  db.prepare('UPDATE auc SET done = 1 WHERE id = ?').run(a.id);
  a = get(a.id);
  if (a.bidder) {
    give(a);
    if (a.seller === 'claude') toPurse(a.bid, 'аукцион', `лот №${a.id}: ${a.title}`, a.bidder);
    else { const fee = Math.ceil(a.bid * HOUSE); toPurse(fee, 'аукцион', `комиссия, лот №${a.id}`, a.seller); addCoins(a.seller, a.bid - fee, `аукцион: продан лот №${a.id}`); bot?.dm?.(a.seller, { content: `🔨 Твой лот **${a.title}** продан за **${a.bid}** ${COIN} (−5% комиссия): +${a.bid - fee}` }).catch(() => {}); }
    bot?.dm?.(a.bidder, { content: `🏆 Ты выиграл(а) аукцион: **${a.title}** за **${a.bid}** ${COIN}!` }).catch(() => {});
    info(`🔨 Аукцион №${a.id} «${a.title}»: ${nameOf(a.bidder)} за ${a.bid}`);
  } else unlock(a);
  if (a.ch && a.msg && bot?.channel) {
    try { const ch = await bot.channel(a.ch); const m = await ch.messages.fetch(a.msg); await m.edit(view(a)); if (a.bidder) await ch.send({ content: `🔨 **Продано!** «${a.title}» уходит к **${nameOf(a.bidder)}** за **${a.bid}** ${COIN} 🎉`, allowedMentions: { parse: [] } }); } catch (e) { warn(`Аукцион: ${e.message}`); }
  }
}
function claudeLot() {
  const roll = Math.random();
  if (roll < 0.2) return { kind: 'estate', item: 'island', title: `${ESTATE.island.emoji} ${ESTATE.island.name}`, start: Math.round(ESTATE.island.price * 0.5) };
  if (roll < 0.4) return { kind: 'estate', item: 'castle', title: `${ESTATE.castle.emoji} ${ESTATE.castle.name} (с молотка)`, start: Math.round(ESTATE.castle.price * 0.4) };
  if (roll < 0.7) { const c = pick(Object.keys(COINS)), v = pick([200, 300, 500]); return { kind: 'crypto', item: `${c}:${v}`, title: `💰 Мешок ${c} на ${v} ${COIN} по курсу`, start: Math.round(v * 0.5) }; }
  const t = pick(TITLES); return { kind: 'title', item: t, title: `Титул «${t}»`, start: 150 };
}
export async function auctionTick(bot, mainChannelId) {
  for (const a of db.prepare('SELECT * FROM auc WHERE done = 0 AND ends <= ?').all(Date.now())) await finish(bot, a).catch((e) => warn(`Аукцион: ${e.message}`));
  // лоты Клода: в 13:00 и 20:00, если нет открытого
  const t = local(), slot = `${t.key}:${t.h >= 20 ? 20 : t.h >= 13 ? 13 : 0}`;
  if ((t.h === 13 || t.h === 20) && kv.get('auc:slot') !== slot && !db.prepare("SELECT 1 FROM auc WHERE done = 0 AND seller = 'claude'").get()) {
    kv.set('auc:slot', slot);
    const ch = mainChannelId?.();
    if (!ch || !bot?.isReady?.()) return;
    const L = claudeLot();
    const id = db.prepare('INSERT INTO auc (seller, kind, item, title, start, ends, ch) VALUES (?,?,?,?,?,?,?)').run('claude', L.kind, L.item, L.title, L.start, Date.now() + 2 * 3.6e6, ch).lastInsertRowid;
    try {
      const m = await bot.send(ch, { content: '🔨 **Аукционный дом Клода открывает торги!**', ...view(get(id)) });
      db.prepare('UPDATE auc SET msg = ? WHERE id = ?').run(m.id, id);
    } catch (e) { warn(`Аукцион: ${e.message}`); }
  }
}

/* ============================ команды ============================ */
export const auctionCommands = [
  new SlashCommandBuilder().setName('auction').setDescription('🔨 Аукцион: торги за острова, замки, титулы, бизнесы')
    .addSubcommand((s) => s.setName('лоты').setDescription('Открытые торги'))
    .addSubcommand((s) => s.setName('продать').setDescription('Выставить свою недвижимость или бизнес (комиссия 5%)')
      .addIntegerOption((o) => o.setName('старт').setDescription('Стартовая цена').setRequired(true).setMinValue(10).setMaxValue(100000))
      .addIntegerOption((o) => o.setName('часов').setDescription('Длительность торгов').setRequired(false).setMinValue(1).setMaxValue(24))),
].map((c) => c.toJSON());

export async function onAuctionCommand(it) {
  if (it.commandName !== 'auction') return false;
  const uid = it.user.id;
  if (it.options.getSubcommand(false) === 'продать') {
    const start = it.options.getInteger('старт'), h = it.options.getInteger('часов') || 6;
    const es = db.prepare("SELECT * FROM estate WHERE user_id = ? AND pledged = 0 AND mode != 'player' AND mode != 'auction'").all(uid);
    const bs = db.prepare('SELECT * FROM biz WHERE user_id = ?').all(uid).filter((b) => !db.prepare("SELECT 1 FROM auc WHERE done = 0 AND kind = 'biz' AND item = ?").get(String(b.id)));
    const opts = [...es.map((e) => ({ label: `${ESTATE[e.type].name}`, value: `estate:${e.id}`, emoji: ESTATE[e.type].emoji })), ...bs.map((b) => ({ label: `${BIZ[b.type].name} ур.${b.lvl}`, value: `biz:${b.id}`, emoji: BIZ[b.type].emoji }))];
    if (!opts.length) { await eph(it, 'Выставлять нечего: нужна недвижимость (не в залоге и не сданная игроку) или бизнес'); return true; }
    await it.reply({ content: `🔨 Что выставляем? Старт **${start}** ${COIN}, торги ${h} ч.`, flags: MessageFlags.Ephemeral,
      components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`auc:sell:${start}:${h}`).setPlaceholder('Выбери лот').addOptions(opts.slice(0, 25)))] });
    return true;
  }
  const open = db.prepare('SELECT * FROM auc WHERE done = 0 ORDER BY ends').all();
  if (!open.length) await eph(it, '🔨 Открытых торгов нет. Клод проводит аукционы в 13:00 и 20:00; свой лот — `/auction продать`.');
  else await it.reply({ ...view(open[0]), content: open.length > 1 ? `Ещё торги: ${open.slice(1).map((a) => `№${a.id} ${a.title} (${a.bid || a.start})`).join(' · ')}` : undefined });
  return true;
}

export async function onAuctionComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('auc:')) return false;
  const uid = it.user.id, [, act, x, y] = id.split(':');
  if (act === 'sell') {
    const [kind, oid] = it.values[0].split(':');
    const own = kind === 'estate' ? db.prepare("SELECT * FROM estate WHERE id = ? AND user_id = ? AND pledged = 0 AND mode != 'player' AND mode != 'auction'").get(oid, uid) : db.prepare('SELECT * FROM biz WHERE id = ? AND user_id = ?').get(oid, uid);
    if (!own) { await it.update({ content: 'Этот лот уже недоступен', components: [] }); return true; }
    if (kind === 'estate') db.prepare("UPDATE estate SET mode = 'auction' WHERE id = ?").run(oid);
    const title = kind === 'estate' ? `${ESTATE[own.type].emoji} ${ESTATE[own.type].name}` : `${BIZ[own.type].emoji} ${BIZ[own.type].name} ур.${own.lvl}`;
    const aid = db.prepare('INSERT INTO auc (seller, kind, item, title, start, ends, ch) VALUES (?,?,?,?,?,?,?)').run(uid, kind, oid, title, Number(x), Date.now() + Number(y) * 3.6e6, it.channelId).lastInsertRowid;
    await it.update({ content: `✅ Лот №${aid} выставлен`, components: [] });
    const m = await it.followUp({ content: `🔨 **${nameOf(uid)}** выставляет лот на аукцион!`, ...view(get(aid)) });
    db.prepare('UPDATE auc SET msg = ? WHERE id = ?').run(m.id, aid);
    return true;
  }
  const a = get(Number(x));
  if (!a) { await eph(it, 'Лот не найден'); return true; }
  if (act === 'bid') {
    await it.showModal(new ModalBuilder().setCustomId(`auc:bidm:${a.id}`).setTitle(`🔨 Ставка на лот №${a.id}`).addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('n').setLabel(`Сумма (от ${minNext(a)})`).setPlaceholder(`у тебя ${wallet(uid).coins}`).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(7))));
    return true;
  }
  const n = act === 'min' ? minNext(a) : parseInt(String(it.fields.getTextInputValue('n')).replace(/\D/g, ''), 10) || 0;
  const r = placeBid(uid, a.id, n);
  if (r.err) { await eph(it, r.err); return true; }
  if (it.message) await it.update(view(r.a)); else await eph(it, `✅ Ставка ${n} принята`);
  if (r.prev) it.client?.users.fetch(r.prev).then((u) => u.send({ content: `🔨 Твою ставку на «${r.a.title}» перебили: теперь **${r.a.bid}** ${COIN}. Твои ${r.prevBid} вернулись на кошелёк.` })).catch(() => {});
  return true;
}
export const __t = { placeBid, finish, claudeLot, minNext };
