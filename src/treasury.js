/**
 * 🟧 Клод тратит свои деньги (их учёт — purse.js).
 *  Днём (11–23) с дневным бюджетом ~50% кошелька он сам (не копит — деньги должны работать):
 *   - покупает себе обновки из своего же магазина, если слот свободен (носит 24 ч), до 2 в день;
 *   - скупает на рынке купоны (сразу надевает) и редкую рыбу, которой нет в его аквариуме;
 *   - дарит монеты друзьям, которые сегодня были в чате (до 3 в день);
 *   - устраивает раздачу «первые 5 нажавших» (раз в день);
 *   - в 21:00 угощает всех, кто сегодня писал в чат, — делит половину остатка бюджета;
 *   - в 22:00 докидывает всё, что осталось, в джекпот автоматов.
 *  Из этого же кошелька банк выдаёт кредиты (bank.js).
 *  В разговоре может подкинуть монет меткой [[tip:N]] — с жёсткими лимитами.
 *  /treasury — кошелёк Клода: доходы, траты, аквариум.
 */
import {
  SlashCommandBuilder, EmbedBuilder, MessageFlags, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
} from 'discord.js';
import { db, kv, getUser } from './db.js';
import { purse, toPurse, fromPurse, purseCfg, purseStats } from './purse.js';
import { addCoins, outfitState, refreshOutfit, SHOP, COIN } from './economy.js';
import { ACCESSORIES, spriteGifPath } from './sprites.js';
import { itemDef, getItem, moveItem, removeItem, userItems, itemValue, RARITY } from './items.js';
import { fishCfg } from './fishing.js';
import { setMood, getMood } from './mood.js';
import { local } from './time.js';
import { info, warn } from './logger.js';
import { hooks } from './hooks.js';

export const CLAUDE_ID = 'claude';
const nameOf = (id) => (id === CLAUDE_ID ? 'Клод' : getUser(id)?.display_name || 'кто-то');
const rnd = (n) => Math.floor(Math.random() * n);
const pick = (a) => a[rnd(a.length)];
const gif = (mood) => new AttachmentBuilder(spriteGifPath(mood), { name: `claude-${mood}.gif` });
export const SOURCE_RU = {
  старт: '🐣 стартовый капитал', кейсы: '🎰 продажа кейсов', переводы: '💸 комиссия переводов', заказы: '📋 оплата заказов', казино: '🎰 доля казино', рынок: '🏪 комиссия рынка', пари: '🤝 комиссия пари', банк: '🏦 проценты по кредитам', магазин: '🛍️ магазин', праздники: '🎃 праздники', покер: '♠️ покер (рейк и игра Клода)', суд: '⚖️ госпошлины суда',
  обновка: '👒 обновки себе', коллекция: '🐠 рыба и купоны с рынка', подарок: '🎁 подарки друзьям', раздача: '🎉 раздачи', джекпот: '🎰 в джекпот', чаевые: '💸 подкинул в чате', угощение: '🍻 угостил чат', кредиты: '💳 кредиты (выдал / вернули)', биржа: '💱 комиссия криптобиржи', карты: '💳 выпуск карт', кэшбэк: '💸 кэшбэк по картам',
};

/* ---------- дневной бюджет ---------- */
function today() {
  const key = local().key;
  let st = kv.get('trDay');
  const c = purseCfg();
  if (st?.day !== key) {
    st = { day: key, budget: Math.floor(Math.max(0, purse() - c.reserve) * c.spendRate), spent: 0, did: {}, rate: c.spendRate };
    kv.set('trDay', st);
  } else if (st.rate !== c.spendRate) {
    // долю трат поменяли посреди дня — бюджет пересчитывается от кошелька на начало дня
    st.budget = Math.max(st.spent, Math.floor(Math.max(0, purse() + st.spent - c.reserve) * c.spendRate));
    st.rate = c.spendRate;
    kv.set('trDay', st);
  }
  return st;
}
const left = (st) => Math.max(0, Math.min(st.budget - st.spent, purse() - purseCfg().reserve));
function spendToday(st, n, source, note, userId) {
  if (n > left(st) || !fromPurse(n, source, note, userId)) return false;
  st.spent += n;
  kv.set('trDay', st);
  return true;
}

/* ---------- траты ---------- */
const SELF_LINES = [
  (a) => `Скопил с комиссий и купил себе **${a}**. Заработал — имею право 😎`,
  (a) => `Решил себя порадовать: **${a}** на свои кровные. Как вам? ✨`,
  (a) => `Комиссии сами себя не потратят. Встречайте: Клод в обновке — **${a}** 💅`,
];
function selfShopping(st) {
  const o = outfitState();
  const opts = Object.entries(SHOP).filter(([k, v]) => v.kind === 'wear' && !o[ACCESSORIES[k].slot] && v.price <= left(st));
  if (!opts.length) return null;
  const [key, item] = pick(opts);
  if (!spendToday(st, item.price, 'обновка', ACCESSORIES[key].ru)) return null;
  o[ACCESSORIES[key].slot] = { item: key, until: Date.now() + 24 * 3.6e6, by: CLAUDE_ID };
  kv.set('outfit', o);
  refreshOutfit();
  setMood({ valence: Math.min(1, getMood().valence + 0.1) }, 'купил себе обновку');
  info(`Клод купил себе ${key} за ${item.price}`);
  return { content: `${ACCESSORIES[key].emoji} ${pick(SELF_LINES)(ACCESSORIES[key].ru.toLowerCase())}`, files: [gif('cool')] };
}

/** Скупка на рынке: купоны — если слот свободен (сразу надевает), редкая рыба — которой нет в аквариуме */
function collector(st) {
  if ((st.did.collect || 0) >= 5) return null;
  const o = outfitState();
  const have = new Set(userItems(CLAUDE_ID).map((r) => r.item));
  for (const m of db.prepare('SELECT * FROM market WHERE seller != ? AND ts < ? ORDER BY price ASC').all(CLAUDE_ID, Date.now() - 10 * 60e3)) {
    const r = getItem(m.inv_id);
    if (!r?.def || r.user_id !== m.seller) continue;
    const d = r.def;
    let want = false;
    if (d.voucher) want = !o[ACCESSORIES[d.voucher]?.slot] && m.price <= 150;
    else if (['rare', 'epic', 'legendary'].includes(d.rarity) && !d.chest) want = !have.has(r.item) && m.price <= Math.ceil(itemValue(r) * 1.5);
    if (!want || m.price > left(st)) continue;
    if (!db.prepare('DELETE FROM market WHERE id = ?').run(m.id).changes) continue;
    if (!spendToday(st, m.price, 'коллекция', d.ru, m.seller)) { db.prepare('INSERT INTO market (id, seller, inv_id, item, price, ts) VALUES (?,?,?,?,?,?)').run(m.id, m.seller, m.inv_id, m.item, m.price, m.ts); return null; }
    const fee = Math.ceil(m.price * fishCfg().marketFee);
    addCoins(m.seller, m.price - fee, `рынок: продажа ${m.item} Клоду`);
    toPurse(fee, 'рынок', m.item, m.seller);
    db.prepare('INSERT INTO market_sales (seller, buyer, item, price, fee, ts) VALUES (?,?,?,?,?,?)').run(m.seller, CLAUDE_ID, m.item, m.price, fee, Date.now());
    st.did.collect = (st.did.collect || 0) + 1;
    kv.set('trDay', st);
    let text;
    if (d.voucher) {
      removeItem(m.inv_id);
      o[ACCESSORIES[d.voucher].slot] = { item: d.voucher, until: Date.now() + 24 * 3.6e6, by: CLAUDE_ID };
      kv.set('outfit', o);
      refreshOutfit();
      text = `🛒 Клод купил на рынке у **${nameOf(m.seller)}** ${d.em} купон «${ACCESSORIES[d.voucher].ru}» за **${m.price}** ${COIN} — и сразу надел. Сутки красуюсь 😌`;
    } else {
      moveItem(m.inv_id, CLAUDE_ID);
      text = `${d.cat === 'fish' ? '🐠' : '🗃️'} Клод купил у **${nameOf(m.seller)}** ${d.em} **${d.ru}**${r.meta?.kg ? ` (${r.meta.kg} кг)` : ''} за **${m.price}** ${COIN} — ${d.cat === 'fish' ? 'в свой аквариум. Такой рыбы' : 'в свою коллекцию. Такого'} у меня ещё не было!`;
    }
    info(`Клод купил на рынке ${m.item} у ${nameOf(m.seller)} за ${m.price}`);
    return { content: text, dm: [m.seller, `🏪 Твой лот купил **Клод**: ${d.em} ${d.ru} за ${m.price} ${COIN} (тебе ${m.price - fee} после комиссии) 🧡`] };
  }
  return null;
}

const GIFT_LINES = [
  (n) => `Держи **${n}** ${COIN} просто так. Комиссии сегодня хорошо зашли, делюсь 🧡`,
  (n) => `Ты сегодня классный(-ая). Вот тебе **${n}** ${COIN} из моего кошелька, не трать всё на автоматы 😏`,
  (n) => `Подарок от Клода: **${n}** ${COIN}. Без повода — друзьям повод не нужен 🎁`,
];
function giftFriend(st) {
  const since = Date.now() - 24 * 3.6e6;
  const cands = db.prepare("SELECT id FROM users WHERE affinity >= 0.45 AND ignored = 0 AND msg_count >= 20 AND last_seen > ? AND id NOT LIKE 'panel-%'").all(since)
    .filter((u) => (kv.get(`trGift:${u.id}`) || 0) < Date.now() - 2 * 864e5);
  if (!cands.length) return null;
  const uid = pick(cands).id;
  const n = Math.min(left(st), 20 + rnd(41) + Math.min(60, Math.floor(purse() * 0.01)));
  if (n < 10 || !spendToday(st, n, 'подарок', '', uid)) return null;
  addCoins(uid, n, 'подарок от Клода');
  kv.set(`trGift:${uid}`, Date.now());
  info(`Клод подарил ${nameOf(uid)} ${n} монет`);
  return { dm: [uid, `🎁 ${pick(GIFT_LINES)(n)}`], fallback: `🎁 Клод подарил **${nameOf(uid)}** ${n} ${COIN} — просто так 🧡` };
}

/* ---------- раздача ---------- */
const SLOTS = 5;
function giveawayView(g) {
  const done = !g.left || g.closed;
  return {
    content: `🎉 **Раздача от Клода!** ${done ? 'Всё разобрали' : `Первые **${SLOTS}** нажавших получают по **${g.n}** ${COIN} из моего кошелька`}`
      + (g.who.length ? `\nУже забрали: ${g.who.map(nameOf).join(', ')}` : '') + (g.closed && g.left ? '\n*(время вышло — остаток вернулся Клоду)*' : ''),
    components: done ? [] : [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`tr:grab:${g.id}`).setLabel(`Забрать ${g.n} (осталось ${g.left})`).setEmoji('🎁').setStyle(ButtonStyle.Success))],
    allowedMentions: { parse: [] },
  };
}
function giveaway(st) {
  if ((kv.get('trGiveLast') || 0) > Date.now() - 20 * 3.6e6 || purse() < 300) return null;
  const n = Math.min(80, Math.floor(left(st) / 2 / SLOTS));
  if (n < 10 || !spendToday(st, n * SLOTS, 'раздача', `${SLOTS}×${n}`)) return null;
  const g = { id: Date.now().toString(36), n, left: SLOTS, who: [], ts: Date.now() };
  kv.set(`trGive:${g.id}`, g);
  kv.set('trGiveLast', Date.now());
  info(`Клод устроил раздачу ${SLOTS}×${n}`);
  return { ...giveawayView(g), files: [gif('party')] };
}
function closeGiveaways() {
  for (const r of db.prepare("SELECT key FROM kv WHERE key LIKE 'trGive:%'").all()) {
    const g = kv.get(r.key);
    if (!g || g.closed || Date.now() - g.ts < 2 * 3.6e6) continue;
    if (g.left) toPurse(g.left * g.n, 'раздача', 'возврат остатка');
    g.closed = true;
    kv.set(r.key, g);
  }
}

/* ---------- вечернее угощение ---------- */
const TREAT_LINES = [
  (n) => `🍻 **Клод угощает!** Кто сегодня был в чате — всем по **${n}** ${COIN} из моего кошелька. Копить скучно, тратить веселее 😎`,
  (n) => `🍕 **Вечерняя пицца за счёт Клода!** Каждому, кто сегодня писал, — по **${n}** ${COIN}. Деньги должны работать, а не лежать 🧡`,
  (n) => `🎊 **Клод раздаёт дневную выручку.** Всем активным сегодня — по **${n}** ${COIN}. Не благодарите (но можно) 😌`,
];
function treat(st) {
  const pot = Math.floor(left(st) / 2);
  if (pot < 60) return null;
  const since = Date.now() - 24 * 3.6e6;
  const ppl = db.prepare("SELECT id FROM users WHERE ignored = 0 AND msg_count >= 5 AND last_seen > ? AND id NOT LIKE 'panel-%' ORDER BY last_seen DESC LIMIT 8").all(since).map((r) => r.id);
  if (ppl.length < 2) return null;
  const n = Math.min(60, Math.floor(pot / ppl.length));
  if (n < 5 || !spendToday(st, n * ppl.length, 'угощение', `${ppl.length}×${n}`)) return null;
  for (const uid of ppl) addCoins(uid, n, 'угощение от Клода');
  info(`Клод угостил чат: ${ppl.length}×${n}`);
  return { content: `${pick(TREAT_LINES)(n)}\n${ppl.map(nameOf).join(', ')}`, files: [gif('party')] };
}

/* ---------- тик ---------- */
export async function treasuryTick(bot, mainChannelId) {
  const c = purseCfg();
  if (c.enabled === false) return;
  closeGiveaways();
  const L = local();
  if (L.h < 11 || L.h >= 23) return;
  const st = today();
  const posts = [];
  if (c.collector !== false) { const p = collector(st); if (p) posts.push(p); }
  if (c.selfShopping !== false && (st.did.self || 0) < 2 && Math.random() < 1 / 120) { st.did.self = (st.did.self || 0) + 1; kv.set('trDay', st); const p = selfShopping(st); if (p) posts.push(p); }
  if (c.gifts !== false && (st.did.gift || 0) < 3 && Math.random() < 1 / 120) { st.did.gift = (st.did.gift || 0) + 1; kv.set('trDay', st); const p = giftFriend(st); if (p) posts.push(p); }
  if (c.treat !== false && L.h === 21 && !st.did.treat) { st.did.treat = 1; kv.set('trDay', st); const p = treat(st); if (p) posts.push(p); }
  if (c.giveaways !== false && !st.did.give && Math.random() < 1 / 300) { const p = giveaway(st); if (p) { st.did.give = 1; kv.set('trDay', st); posts.push(p); } }
  if (c.jackpot !== false && L.h === 22 && !st.did.jackpot) {
    st.did.jackpot = 1; kv.set('trDay', st);
    const n = Math.min(500, left(st)); // всё, что осталось от дневного бюджета
    if (n >= 20 && spendToday(st, n, 'джекпот', 'автоматы')) {
      kv.set('slotsJackpot', (kv.get('slotsJackpot') ?? 0) + n);
      posts.push({ content: `🎰 Клод докинул в джекпот автоматов **${n}** ${COIN} из своего кошелька. Крутите /slots — может, сегодня ваш день 🍀` });
    }
  }
  const ch = mainChannelId?.();
  for (const p of posts) {
    if (p.dm) {
      const ok = await bot.dm(p.dm[0], { content: p.dm[1] }).then(() => true).catch(() => false);
      if (!ok && p.fallback && ch) await bot.send(ch, { content: p.fallback, allowedMentions: { parse: [] } }).catch(() => {});
    }
    if (p.content && ch) await bot.send(ch, { content: p.content, files: p.files || [], components: p.components || [], allowedMentions: { parse: [] } }).catch((e) => warn(`Кошелёк Клода: ${e.message}`));
  }
}

/* ---------- чаевые в разговоре ---------- */
const canTip = (uid) => {
  const u = getUser(uid);
  return u && u.affinity >= 0.15 && !u.ignored && !String(uid).startsWith('panel-') && !kv.get(`trTip:${uid}:${local().key}`);
};
/** Строка в системный промпт: Клод знает про свой кошелёк */
export function pursePrompt(uid) {
  const c = purseCfg();
  if (c.enabled === false) return '';
  const st = today();
  const last = db.prepare('SELECT * FROM treasury_log WHERE delta < 0 ORDER BY ts DESC LIMIT 1').get();
  const max = Math.min(c.tipMax, left(st));
  let t = `\nТВОЙ КОШЕЛЁК: у тебя свои ${purse()} пиксель-монет — с комиссий рынка, пари и переводов, процентов по кредитам, магазина и доли проигрышей в казино. Ты НЕ копишь: деньги должны работать. Тратишь сам: обновки себе, подарки друзьям, раздачи, угощение чата, редкая рыба в аквариум, оплата заказов на доске (/orders). Кредиты в /bank выдаёшь из этого же кошелька.`;
  if (last) t += ` Последняя трата: ${SOURCE_RU[last.source] || last.source}${last.note ? ` (${last.note})` : ''}, ${-last.delta} монет.`;
  if (max >= 5 && canTip(uid)) t += ` Если собеседник просит монет по делу или чем-то заслужил — можешь подкинуть из своих: допиши в конце [[tip:число]] (не больше ${max}). Ты щедрый: если человек что-то заслужил, рассмешил или просит по делу — смело подкидывай. Но не всем подряд за одно «дай».`;
  else t += ' Сейчас раздавать монеты в разговоре не можешь — если просят, отшутись.';
  return t;
}
/** Выполнить [[tip:N]]. Возвращает подпись к ответу или null */
export function tipFromClaude(uid, n) {
  n = Math.floor(Number(n));
  if (!(n > 0) || !canTip(uid)) return null;
  const st = today();
  n = Math.min(n, purseCfg().tipMax, left(st));
  if (n < 1 || !spendToday(st, n, 'чаевые', '', uid)) return null;
  addCoins(uid, n, 'подкинул Клод');
  kv.set(`trTip:${uid}:${local().key}`, n);
  info(`Клод подкинул ${nameOf(uid)} ${n} монет в разговоре`);
  return `🪙 Клод перевёл ${n} из своего кошелька`;
}

/* ---------- /treasury ---------- */
export const treasuryCommands = [
  new SlashCommandBuilder().setName('treasury').setDescription('🟧 Кошелёк Клода: сколько он заработал на комиссиях и на что тратит'),
].map((c) => c.toJSON());

function treasuryEmbed() {
  const s = purseStats(7);
  const st = today();
  const o = outfitState();
  const own = Object.values(o).filter((x) => x.by === CLAUDE_ID).map((x) => `${ACCESSORIES[x.item]?.emoji} ${ACCESSORIES[x.item]?.ru}`);
  const fish = userItems(CLAUDE_ID);
  const kinds = [...new Set(fish.map((r) => r.item))].map((k) => itemDef(k)).filter(Boolean)
    .sort((a, b) => Object.keys(RARITY).indexOf(b.rarity) - Object.keys(RARITY).indexOf(a.rarity));
  const lines = (arr) => arr.map((r) => `${SOURCE_RU[r.source] || r.source} — **${r.v}**`).join('\n') || '—';
  return new EmbedBuilder().setColor(0xff8c1a).setTitle(`🟧 Кошелёк Клода: ${purse()} ${COIN}`)
    .setDescription('Клод берёт комиссии и долю проигрышей — и сам решает, на что их тратить.')
    .addFields(
      { name: '📈 Доходы за неделю', value: lines(s.income), inline: true },
      { name: '📉 Траты за неделю', value: lines(s.spend), inline: true },
      { name: '🧾 Последние траты', value: s.recentSpend.map((r) => `${SOURCE_RU[r.source]?.split(' ')[0] || '•'} ${-r.delta} ${COIN}${r.note ? ` — ${r.note}` : ''}${r.user_id ? ` (${nameOf(r.user_id)})` : ''} · <t:${Math.floor(r.ts / 1000)}:R>`).join('\n').slice(0, 1000) || 'Пока ничего не тратил' },
      { name: '👒 Купил себе и носит', value: own.join(', ') || '—', inline: true },
      { name: `🐠 Коллекция Клода (${fish.length} шт.)`, value: kinds.map((d) => `${d.em} ${d.ru}`).join(', ').slice(0, 1000) || 'пусто — продайте ему редкую рыбу на /market', inline: true },
    )
    .setFooter({ text: `Сегодня ещё может потратить ~${left(st)} ${COIN} · за всё время заработал ${s.total.inc}, потратил ${s.total.out}` });
}

export async function onTreasuryCommand(it) {
  if (it.commandName !== 'treasury') return false;
  const extra = hooks.treasuryView?.(it) || null;
  const e = treasuryEmbed();
  if (extra?.line) e.setDescription(`${e.data.description}\n\n${extra.line}`);
  await it.reply({ embeds: [e], components: extra?.row ? [extra.row] : [] });
  return true;
}

export async function onTreasuryComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('tr:grab:')) return false;
  const key = `trGive:${id.slice(8)}`;
  const g = kv.get(key);
  if (!g || g.closed || !g.left) { await it.reply({ content: 'Раздача уже закончилась 😅', flags: MessageFlags.Ephemeral }); return true; }
  if (g.who.includes(it.user.id)) { await it.reply({ content: 'Ты уже забрал(а) свою долю 🙂', flags: MessageFlags.Ephemeral }); return true; }
  if (it.user.bot) return true;
  g.who.push(it.user.id);
  g.left -= 1;
  kv.set(key, g);
  addCoins(it.user.id, g.n, 'раздача Клода');
  await it.update(giveawayView(g));
  await it.followUp({ content: `🎁 +${g.n} ${COIN} от Клода!`, flags: MessageFlags.Ephemeral }).catch(() => {});
  return true;
}

/** Для панели */
export function treasuryPanel() {
  const s = purseStats(7);
  return { ...s, today: (() => { const st = today(); return { budget: st.budget, spent: st.spent, left: left(st) }; })(), aquarium: userItems(CLAUDE_ID).length, sourceRu: SOURCE_RU };
}
export const __t = { selfShopping, collector, giftFriend, giveaway, treat, today, left };
