/**
 * 📵 Должник заблокировал Клода (или закрыл ЛС), и коллекторы не могут до него достучаться — объявляется РОЗЫСК.
 *  • В общий чат — плакат «РАЗЫСКИВАЕТСЯ» с одним пингом должника; потом напоминания раз в сутки (до 3, без пинга).
 *  • Штраф за уклонение от коллекторов +15% к долгу (один раз) и −50 к кредитному рейтингу.
 *  • Охота за головами: любой может «взять заказ» — если должник вернёт долг в течение 48 ч, охотник получает
 *    награду 10% от долга (10–200 монет) из кошелька Клода. Через 48 ч без результата заказ снова свободен.
 *  • Клод знает о розыске и подкалывает должника в чате. Долг закрыт — розыск снят, объявление в чат.
 */
import { EmbedBuilder, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { db, kv, getUser } from './db.js';
import { addCoins, COIN } from './economy.js';
import { fromPurse } from './purse.js';
import { info, warn } from './logger.js';
import { Raster } from './pixel.js';
import { spriteCanvas } from './sprites.js';
import { dmHooks, accountOf, bumpScore } from './bank.js';

const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const W = (uid) => kv.get(`wanted:${uid}`);
const setW = (uid, w) => kv.set(`wanted:${uid}`, w);
const list = () => kv.get('wanted:list') || [];
const setList = (l) => kv.set('wanted:list', [...new Set(l)]);
const FINE = 0.15, HUNT_MS = 48 * 3.6e6, REPOST_MS = 864e5, MAX_POSTS = 3;
const bounty = (debt) => Math.max(10, Math.min(200, Math.round(debt * 0.1)));
const overdueDebt = (uid) => { const a = accountOf(uid); return a.loan > 0 && a.loan_due && a.loan_due < Date.now() ? a.loan : 0; };

dmHooks.push((uid, ok) => {
  const w = W(uid);
  if (ok) { if (w && !w.back) { w.back = Date.now(); setW(uid, w); } return; }
  if (w || !overdueDebt(uid)) return;
  setW(uid, { ts: Date.now(), posts: 0, last: 0, fined: false, hunter: null, hunterTs: 0 });
  setList([...list(), uid]);
  info(`📵 ${nameOf(uid)}: ЛС недоступны при просрочке — розыск`);
});

export function posterPng(uid, debt) {
  const w = 300, h = 400, r = new Raster(w, h, '#e8d3a2');
  for (let i = 0; i < 900; i++) r.rect(Math.floor(Math.random() * w), Math.floor(Math.random() * h), 2, 2, Math.random() < 0.5 ? '#d9c08a' : '#f0deb4');
  r.frame(6, 6, w - 12, h - 12, 4, '#5a3d1e'); r.frame(14, 14, w - 28, h - 28, 1, '#8a6a3a');
  r.text('РАЗЫСКИВАЕТСЯ', w / 2, 26, { k: 3, color: '#5a1e12', align: 'center' });
  r.text('КОЛЛЕКТОРСКОЙ СЛУЖБОЙ КЛОДА', w / 2, 56, { k: 1, color: '#5a3d1e', align: 'center' });
  r.rect(80, 74, 140, 130, '#5a3d1e'); r.rect(84, 78, 132, 122, '#cbb282');
  const sp = spriteCanvas('angry', { bare: true });
  const k = Math.max(1, Math.floor(Math.min(120 / sp.w, 110 / sp.h)));
  r.sprite(sp, Math.round(150 - (sp.w * k) / 2), Math.round(140 - (sp.h * k) / 2), k);
  for (let x = 84; x < 216; x += 14) r.rect(x, 78, 3, 122, '#3a2a14'); // решётка
  const name = String(nameOf(uid)).toUpperCase().slice(0, 16);
  r.text(name, w / 2, 214, { k: name.length > 10 ? 2 : 3, color: '#2a1a0a', align: 'center' });
  r.text('ЗА УКЛОНЕНИЕ ОТ КОЛЛЕКТОРОВ', w / 2, 248, { k: 1, color: '#5a3d1e', align: 'center' });
  r.text('ЗАБЛОКИРОВАЛ КЛОДА', w / 2, 262, { k: 1, color: '#5a3d1e', align: 'center' });
  r.rect(30, 282, w - 60, 2, '#8a6a3a');
  r.text(`ДОЛГ: ${debt}`, w / 2, 296, { k: 3, color: '#8a1e12', align: 'center' });
  r.text(`НАГРАДА: ${bounty(debt)}`, w / 2, 332, { k: 3, color: '#2a5a1e', align: 'center' });
  r.text('ЖИВЫМ И ПЛАТЁЖЕСПОСОБНЫМ', w / 2, 370, { k: 1, color: '#5a3d1e', align: 'center' });
  return r.png();
}
const huntRow = (uid, w) => new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`wanted:hunt:${uid}`)
  .setLabel(w.hunter && Date.now() - w.hunterTs < HUNT_MS ? `Заказ у ${nameOf(w.hunter)}`.slice(0, 80) : `Взять заказ (+${bounty(overdueDebt(uid))})`).setEmoji('🎯')
  .setStyle(ButtonStyle.Danger).setDisabled(!!(w.hunter && Date.now() - w.hunterTs < HUNT_MS)));

export async function wantedTick(bot, mainChannelId) {
  const ch = mainChannelId?.();
  if (!ch || !bot?.isReady?.()) return;
  for (const uid of list()) {
    const w = W(uid);
    if (!w) { setList(list().filter((u) => u !== uid)); continue; }
    const debt = accountOf(uid).loan || 0;
    if (debt <= 0) { // ✅ долг закрыт — розыск снят, охотнику награда
      kv.set(`wanted:${uid}`, null); setList(list().filter((u) => u !== uid));
      let paid = '';
      if (w.hunter && Date.now() - w.hunterTs < HUNT_MS && fromPurse(w.bounty || 10, 'коллекторы', 'награда охотнику за должником', w.hunter)) {
        addCoins(w.hunter, w.bounty || 10, `награда за должника ${nameOf(uid)}`);
        paid = ` Охотник **${nameOf(w.hunter)}** получает награду **${w.bounty}** ${COIN} 🎯`;
      }
      await bot.send(ch, { content: `✅📜 **Розыск снят:** ${nameOf(uid)} вернул(а) долг Клоду.${paid} Плакаты срывают со столбов.`, allowedMentions: { parse: [] } }).catch((e) => warn(`Розыск: ${e.message}`));
      continue;
    }
    if (!w.fined) { // штраф за уклонение — один раз
      const add = Math.ceil(debt * FINE);
      db.prepare('UPDATE bank SET loan = loan + ? WHERE user_id = ?').run(add, uid);
      bumpScore(uid, -50, 'уклонение от коллекторов: заблокировал(а) Клода');
      kv.set(`stat:dodge:${uid}`, (kv.get(`stat:dodge:${uid}`) || 0) + 1);
      w.fined = add;
    }
    if (w.hunter && Date.now() - w.hunterTs >= HUNT_MS) { w.hunter = null; w.hunterTs = 0; }
    if (w.posts > 0) { await probe(bot, ch, uid, w); if (W(uid)?.back) continue; }
    if (w.posts >= MAX_POSTS || Date.now() - w.last < REPOST_MS) { setW(uid, w); continue; }
    const d = accountOf(uid).loan, first = w.posts === 0;
    w.posts++; w.last = Date.now(); w.bounty = bounty(d); if (first) w.probe = Date.now(); setW(uid, w);
    const e = new EmbedBuilder().setColor(0x8a1e12).setTitle(first ? '📵 Объявлен розыск!' : `📜 Розыск продолжается (день ${w.posts})`)
      .setDescription(`${first ? `<@${uid}>, коллекторы Клода не могут до тебя дозвониться: ЛС закрыты, а долг просрочен.` : `**${nameOf(uid)}** всё ещё скрывается от коллекторов.`}\n\n💸 Долг: **${d}** ${COIN}${first ? ` (+${w.fined} штраф за уклонение, −50 к рейтингу)` : ''}\n🎯 Награда охотнику: **${w.bounty}** ${COIN} — возьми заказ и уговори вернуть долг за 48 ч\n📣 **Все в чате:** пинганите ${nameOf(uid)} и попросите разбанить Клода — Клод заплатит **+${ASK_PAY}** ${COIN} каждому, а когда связь появится — ещё **+${BACK_PAY}**!\n\n_Вернуть: /bank → «Вернуть кредит». Розыск снимется сам._`)
      .setImage('attachment://wanted.png');
    await bot.send(ch, { embeds: [e], files: [new AttachmentBuilder(posterPng(uid, d), { name: 'wanted.png' })], components: [huntRow(uid, w)], allowedMentions: { users: first ? [uid] : [] } })
      .catch((x) => warn(`Розыск: ${x.message}`));
  }
}

/* ---------- 📣 «Разбань Клода!» — награда за пинг должника с просьбой ---------- */
const ASK_RE = /разбан|разблок|анбан|анблок|unban|unblock|открой\s*лс|верни\s*долг|отдай\s*долг|заплати|долг/i;
const ASK_PAY = 5, ASK_MAX = 12, BACK_PAY = 10, PROBE_MS = 2 * 3.6e6;
/** Сообщение в чате: пинганул должника в розыске и попросил разбанить Клода / вернуть долг → +5 из кошелька Клода (раз на дело) */
export function wantedOnMessage(msg, data) {
  if (!data?.mentions?.length || !ASK_RE.test(data.content || '')) return;
  for (const uid of data.mentions) {
    const w = W(uid);
    if (!w || uid === data.authorId) continue;
    w.pingers ||= [];
    if (w.pingers.includes(data.authorId) || w.pingers.length >= ASK_MAX) continue;
    if (!fromPurse(ASK_PAY, 'коллекторы', `помог(ла) достучаться до ${nameOf(uid)}`, data.authorId)) continue;
    addCoins(data.authorId, ASK_PAY, `коллекторы: попросил(а) ${nameOf(uid)} разбанить Клода`);
    w.pingers.push(data.authorId); setW(uid, w);
    msg.react('🎯').catch(() => {});
    msg.react('🪙').catch(() => {});
  }
}
/** Раз в 2 ч проверяем связь: дошло — должник разбанил Клода, всем, кто просил, по +10 */
async function probe(bot, ch, uid, w) {
  if (w.back || Date.now() - (w.probe || 0) < PROBE_MS) return;
  w.probe = Date.now(); setW(uid, w);
  try { await bot.dm(uid, { content: `📶 О, связь появилась! Это коллекторская служба Клода. Долг: **${accountOf(uid).loan}** ${COIN} — /bank → «Вернуть кредит». Розыск снимется сразу 🙂` }); } catch { return; }
  w.back = Date.now(); w.posts = MAX_POSTS; setW(uid, w);
  const paid = [];
  for (const p of w.pingers || []) if (fromPurse(BACK_PAY, 'коллекторы', `уговорил(а) ${nameOf(uid)} разбанить Клода`, p)) { addCoins(p, BACK_PAY, `коллекторы: ${nameOf(uid)} разбанил(а) Клода`); paid.push(p); }
  info(`📶 ${nameOf(uid)} разбанил(а) Клода, бонус ${paid.length} чел.`);
  await bot.send(ch, { content: `📶 **${nameOf(uid)} разбанил(а) Клода!** Коллекторы снова на связи.${paid.length ? ` Спасибо всем, кто уговаривал: ${paid.map(nameOf).join(', ')} — по **+${BACK_PAY}** ${COIN} 🤝` : ''} Розыск снимется, когда вернётся долг.`, allowedMentions: { parse: [] } }).catch(() => {});
}

export async function onWantedComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('wanted:hunt:')) return false;
  const target = id.split(':')[2], w = W(target), me = it.user.id;
  const eph = (content) => it.reply({ content, flags: MessageFlags.Ephemeral });
  if (!w) return eph('Розыск уже снят 🙂'), true;
  if (me === target) return eph('Охотиться на самого себя? Просто верни долг 🙃'), true;
  if (w.hunter && Date.now() - w.hunterTs < HUNT_MS) return eph(`Заказ уже взял(а) ${nameOf(w.hunter)}`), true;
  w.hunter = me; w.hunterTs = Date.now(); w.bounty = bounty(accountOf(target).loan); setW(target, w);
  await it.update({ components: [huntRow(target, w)] }).catch(() => {});
  await it.followUp({ content: `🎯 Заказ твой! Уговори **${nameOf(target)}** вернуть долг до <t:${Math.floor((w.hunterTs + HUNT_MS) / 1000)}:f> — получишь **${w.bounty}** ${COIN}. Без угроз, только дипломатия 🤝`, flags: MessageFlags.Ephemeral });
  return true;
}

export function wantedPrompt(uid) {
  const l = list().filter((u) => W(u));
  if (!l.length) return '';
  const me = uid && W(uid);
  return (me ? ' СОБЕСЕДНИК В РОЗЫСКЕ: он(а) должен(на) тебе и заблокировал(а) тебя / закрыл(а) ЛС, чтобы не получать письма коллекторов. Можешь по-доброму подколоть и напомнить, что розыск снимется, как только вернёт долг.' : '')
    + ` В розыске за уклонение от коллекторов: ${l.map(nameOf).join(', ')}. Кто пинганёт должника в чате и попросит разбанить Клода — получит от тебя ${ASK_PAY} монет (а когда разбанит — ещё ${BACK_PAY}); можешь звать людей это сделать.`;
}
export const __t = { bounty, list };
