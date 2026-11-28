/**
 * 🌟 Ультимативная тайна №10 — владельцу не рассказываем, пусть находят сами.
 *
 * Кто напишет «продам душу» в первый час после полуночи (0:00–0:59), тому является Пиксельный бес —
 * и в личке предлагает сделку: монеты сейчас (из кошелька Клода) в обмен на условия контракта:
 *  - дань: каждый день в полдень бес забирает N монет (не хватает — забирает вещи из рюкзака, потом копится долг);
 *  - и одно из: метка (бес ставит 😈 на сообщения в чате) или залог (самая ценная вещь из рюкзака — сразу).
 * Торговаться можно прямо в личке — до 3 раундов: ИИ-бес оценивает, насколько убедительно ты споришь,
 * и уступает (или, если хамишь, поднимает цену). Код держит рамки: в среднем бес не проигрывает больше 15%.
 * Подписал — монеты твои. Разорвать контракт можно, заплатив остаток дани в полуторном размере.
 * Новая сделка — не раньше чем через 7 дней после прошлой.
 */
import crypto from 'node:crypto';
import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { db, kv } from '../db.js';
import { addCoins, spend, wallet, COIN } from '../economy.js';
import { purse, fromPurse, toPurse, purseCfg } from '../purse.js';
import { userItems, removeItem, itemValue } from '../items.js';
import { local, fmtDate } from '../time.js';
import { chat } from '../ai.js';
import { parseJson } from '../memory.js';
import { discover, nameOf } from './registry.js';
import { info, warn } from '../logger.js';

const NEGOTIATE_MS = 30 * 60e3, DEAL_CD = 7 * 864e5, ROUNDS = 3, FLOOR = 0.85;
const rnd = (a, b) => a + crypto.randomInt(b - a + 1);
const low = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е');
const CALL = /прода(м|ю|ть)\s+(свою\s+|мою\s+)?душу/;

let api = { dm: null };
export function attach(a) { api = { ...api, ...a }; }
const neg = (uid) => kv.get(`arT:n:${uid}`);
const contract = (uid) => kv.get(`arT:c:${uid}`);

/* ---------- условия ---------- */
const cost = (o) => o.tax * o.days + (o.pawn ? o.pawn.v : 0) + (o.mark ? 6 * o.days : 0);
const fair = (o) => { const min = Math.ceil((o.gift * FLOOR - (o.pawn ? o.pawn.v : 0) - (o.mark ? 6 * o.days : 0)) / o.days); o.tax = Math.max(o.tax, min, 3); return o; };
function firstOffer(uid) {
  const can = Math.max(0, purse() - purseCfg().reserve);
  const gift = Math.max(30, Math.min(can, rnd(100, 250)));
  const days = rnd(5, 7);
  const best = userItems(uid).filter((r) => !r.def?.hidden && r.def?.cat !== 'secret').map((r) => ({ id: r.id, item: r.item, ru: r.def.ru, em: r.def.em, v: itemValue(r) })).sort((a, b) => b.v - a.v)[0];
  const pawn = best && best.v >= 50 && crypto.randomInt(2) === 0 ? best : null;
  const o = { gift, days, tax: Math.ceil((gift * 1.3) / days), mark: !pawn, pawn };
  return fair(o);
}
const terms = (o) => [
  `💰 **Тебе сейчас:** ${o.gift} ${COIN}`,
  `📆 **Дань:** ${o.tax} ${COIN} каждый день в полдень, ${o.days} дн. (не хватит монет — заберу вещи)`,
  o.mark ? `😈 **Метка:** ${o.days} дн. мои рожки будут появляться на твоих сообщениях в чате` : '',
  o.pawn ? `🔗 **Залог:** ${o.pawn.em} ${o.pawn.ru} — забираю сразу` : '',
].filter(Boolean).join('\n');
const offerRow = () => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId('arT:sign').setLabel('Подписать кровью').setEmoji('✍️').setStyle(ButtonStyle.Danger),
  new ButtonBuilder().setCustomId('arT:no').setLabel('Уйти').setEmoji('🚪').setStyle(ButtonStyle.Secondary),
);
const offerEmbed = (o, words, round) => new EmbedBuilder().setColor(0x8a0a14).setTitle('📜 Контракт')
  .setDescription(`${words}\n\n${terms(o)}\n\n-# Торгуйся — просто напиши мне ответ (раундов осталось: ${ROUNDS - round}). Предложение сгорит через 30 минут.`);

/* ---------- вызов ---------- */
function canDeal(uid) {
  if (contract(uid)) return '😈 *хихикает* У тебя уже есть контракт со мной, дружок. Одна душа — одна сделка.';
  const last = kv.get(`arT:last:${uid}`) || 0;
  if (Date.now() - last < DEAL_CD) return `😈 Ты уже продавал(а) душу недавно. Она ещё не отросла. Приходи <t:${Math.floor((last + DEAL_CD) / 1000)}:R>.`;
  return null;
}
async function open(uid, dmSend) {
  const o = firstOffer(uid);
  kv.set(`arT:n:${uid}`, { o, round: 0, until: Date.now() + NEGOTIATE_MS });
  discover('u:10', uid);
  info(`😈 ${nameOf(uid)} позвал(а) беса`);
  await dmSend({ embeds: [offerEmbed(o, '😈 *Пахнет серой. Из пикселей складывается маленький рогатый силуэт.*\n«Продаёшь, значит? Я как раз покупаю. Вот мои условия:»', 0)], components: [offerRow()] });
}

export function onMessage(msg, data) {
  const c = contract(data.authorId);
  if (c?.mark && Date.now() < c.start + c.days * 864e5 && Math.random() < 0.5) msg.react?.('😈').catch(() => {});
  if (!CALL.test(low(data.content)) || local().h !== 0) return null;
  const uid = data.authorId;
  const no = canDeal(uid);
  if (no) { msg.reply({ content: no, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {}); return { block: true }; }
  msg.reply({ content: '😈 *Запахло серой.* Тебя услышали. **Проверь личку.**', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
  const dm = (p) => (api.dm ? api.dm(uid, p) : msg.author?.send(p));
  open(uid, dm).catch((e) => { kv.set(`arT:n:${uid}`, null); warn(`Тайна 10: ${e.message}`); });
  return { block: true };
}

/* ---------- торг в личке ---------- */
export function onDM(msg, data) {
  const uid = data.authorId;
  const t = low(data.content);
  if (CALL.test(t) && local().h === 0 && !neg(uid)) {
    const no = canDeal(uid);
    if (no) msg.channel.send(no).catch(() => {});
    else open(uid, (p) => msg.channel.send(p)).catch((e) => warn(`Тайна 10: ${e.message}`));
    return { block: true };
  }
  const n = neg(uid);
  if (!n) return null;
  if (Date.now() > n.until) { kv.set(`arT:n:${uid}`, null); return null; }
  bargain(uid, n, data.content || '', msg).catch((e) => warn(`Тайна 10: ${e.message}`));
  return { block: true };
}

async function bargain(uid, n, text, msg) {
  if (n.round >= ROUNDS) { await msg.channel.send('😈 Хватит торговаться. Подписывай или уходи — кнопки выше.').catch(() => {}); return; }
  n.round++;
  const o = n.o;
  let score = 4, words = '😈 *Бес морщит пиксельный нос.* «Неубедительно. Но я сегодня добрый.»';
  try {
    const res = await chat([
      { role: 'system', content: `Ты — Пиксельный бес, комичный торговец из Discord-бота. С тобой торгуются за шуточный контракт «продажи души» (это игра на монеты, всё понарошку). Оцени, насколько убедительно, остроумно и вежливо человек торгуется, по шкале 0–10 (хамство и угрозы — 0–2, просто «дай больше» — 3–4, хороший аргумент или шутка — 7–10). Ответь в образе: хитро, смешно, 1–2 предложения, без жути и без настоящего оккультизма. НЕ называй никаких чисел и сумм — новые условия покажет сам контракт. Строго JSON: {"score": число, "reply": "твоя реплика"}` },
      { role: 'user', content: `Условия сейчас: ${terms(o).replace(/\*/g, '')}\nРаунд ${n.round} из ${ROUNDS}.\nЧеловек пишет: ${text.slice(0, 500)}` },
    ], { temperature: 0.9, maxTokens: 300, json: true, timeoutMs: 20000, deadlineMs: 30000 });
    const j = parseJson(res.text);
    if (j && Number.isFinite(Number(j.score))) { score = Math.max(0, Math.min(10, Number(j.score))); words = `😈 ${String(j.reply || '').slice(0, 400)}`; }
  } catch (e) { warn(`Тайна 10: бес не ответил (${e.message})`); }
  // уступка или наценка
  if (score <= 2) o.tax = Math.ceil(o.tax * 1.1);
  else {
    const k = (score / 10) * 0.18;
    o.tax = Math.max(1, Math.floor(o.tax * (1 - k)));
    if (score >= 8 && o.days > 4) o.days--;
    if (score >= 9 && o.mark) o.mark = false;
  }
  fair(o);
  n.o = o;
  kv.set(`arT:n:${uid}`, n);
  await msg.channel.send({ embeds: [offerEmbed(o, `${words}\n-# убедительность: ${score}/10`, n.round)], components: [offerRow()] }).catch(() => {});
}

/* ---------- кнопки ---------- */
export async function onComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('arT:')) return false;
  const uid = it.user.id;
  if (id === 'arT:no') {
    kv.set(`arT:n:${uid}`, null);
    await it.update({ content: '😈 «Пф. Передумаешь — ты знаешь, когда меня звать.» *исчезает в облачке дыма*', embeds: [], components: [] });
    return true;
  }
  if (id === 'arT:sign') {
    const n = neg(uid);
    if (!n || Date.now() > n.until) { await it.update({ content: '📜 Это предложение сгорело.', embeds: [], components: [] }); return true; }
    const o = n.o;
    if (o.pawn) {
      const still = db.prepare('SELECT id FROM inv WHERE id = ? AND user_id = ?').get(o.pawn.id, uid);
      if (!still) { await it.reply({ content: '😈 Залога у тебя больше нет. Хитрец. Сделка сорвалась.', flags: MessageFlags.Ephemeral }); kv.set(`arT:n:${uid}`, null); return true; }
      removeItem(o.pawn.id);
    }
    if (!fromPurse(o.gift, 'сделка', 'бес платит за душу', uid)) { await it.reply({ content: '😈 *бес шарит по карманам* У меня сейчас нет столько монет. Приходи в другую ночь.', flags: MessageFlags.Ephemeral }); kv.set(`arT:n:${uid}`, null); return true; }
    addCoins(uid, o.gift, 'сделка с бесом');
    kv.set(`arT:n:${uid}`, null);
    kv.set(`arT:last:${uid}`, Date.now());
    kv.set(`arT:c:${uid}`, { ...o, start: Date.now(), paid: 0, debt: 0, lastDay: local().key });
    info(`😈 ${nameOf(uid)} подписал(а) контракт: +${o.gift}, дань ${o.tax}×${o.days}`);
    await it.update({ content: `✍️ *Подпись вспыхивает алым.* Контракт заключён. **+${o.gift}** ${COIN}.\nПервая дань — завтра в полдень.`, embeds: [offerEmbed(o, '😈 «Приятно иметь с тобой дело.»', ROUNDS).setTitle('📜 Контракт подписан')], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('arT:break').setLabel('Разорвать контракт').setEmoji('🔥').setStyle(ButtonStyle.Secondary))] });
    return true;
  }
  if (id === 'arT:break') {
    const c = contract(uid);
    if (!c) { await it.reply({ content: 'Контракта нет.', flags: MessageFlags.Ephemeral }); return true; }
    const left = Math.max(0, c.days - c.paid);
    const price = Math.ceil((left * c.tax + c.debt) * 1.5);
    if (!spend(uid, price, 'разрыв контракта с бесом')) { await it.reply({ content: `🔥 Разорвать стоит **${price}** ${COIN} (остаток дани ×1,5). У тебя ${wallet(uid).coins}.`, flags: MessageFlags.Ephemeral }); return true; }
    toPurse(price, 'сделка', 'разрыв контракта', uid);
    kv.set(`arT:c:${uid}`, null);
    await it.update({ content: `🔥 Контракт сгорает. −${price} ${COIN}. Бес обиженно фыркает и исчезает.`, embeds: [], components: [] });
    return true;
  }
  return false;
}

/* ---------- дань в полдень ---------- */
export async function tick() {
  const t = local();
  if (t.h < 12) return;
  for (const r of db.prepare("SELECT key, value FROM kv WHERE key LIKE 'arT:c:%'").all()) {
    const c = JSON.parse(r.value || 'null');
    if (!c || c.lastDay === t.key) continue;
    const uid = r.key.slice(6);
    c.lastDay = t.key;
    let note;
    const due = (c.paid < c.days ? c.tax : 0) + c.debt;
    if (!due) { kv.set(r.key, null); continue; }
    if (spend(uid, due, 'дань бесу')) { toPurse(due, 'сделка', 'дань', uid); c.debt = 0; note = `😈 Полдень. Бес забрал дань: **${due}** ${COIN}.`; }
    else {
      let got = 0;
      const taken = [];
      for (const it of userItems(uid).filter((x) => !x.def?.hidden && x.def?.cat !== 'secret').sort((a, b) => itemValue(a) - itemValue(b))) {
        if (got >= due) break;
        if (removeItem(it.id)) { got += itemValue(it); taken.push(`${it.def.em} ${it.def.ru}`); }
      }
      c.debt = Math.max(0, due - got);
      note = taken.length ? `😈 Монет не хватило — бес унёс вещи: ${taken.slice(0, 6).join(', ')}${taken.length > 6 ? '…' : ''}.${c.debt ? ` Долг: **${c.debt}** ${COIN}.` : ''}` : `😈 Ни монет, ни вещей. Долг растёт: **${c.debt}** ${COIN}.`;
    }
    c.paid++;
    if (c.paid >= c.days && !c.debt) { kv.set(r.key, null); note += '\n📜 Контракт исполнен. Душа возвращается к тебе… почти целой.'; }
    else kv.set(r.key, c);
    await api.dm?.(uid, { content: note }).catch(() => {});
  }
}

export function prompt(target) {
  const c = target?.authorId && contract(target.authorId);
  if (!c) return '';
  return `\nУ собеседника шуточный контракт с Пиксельным бесом (подписан ${fmtDate(c.start)}, дань ${c.tax} монет в день). Можешь иногда зловеще-смешно на это намекать.`;
}
export const __t = { firstOffer, fair, cost };
