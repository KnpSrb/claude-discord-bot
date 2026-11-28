/**
 * 🎭 Семейные сюжеты Клода (только пока он «женат», см. wedding.js). Никакой настоящей измены:
 * в финале Клод всегда остаётся со своей второй половинкой.
 *
 *  👀 Ревность к предмету. Раз в несколько дней (первый раз — в течение суток после свадьбы) Клод
 *     «засматривается» на вещь из своей коллекции (например, на подаренный хлеб) или на пиксель
 *     на общем холсте. Супруг(а) может «😤 Приревновать» или «😌 Пусть любуется» — Клод отвечает
 *     комедийной сценой. Остальные жмут «🍿». Нет реакции 3 часа — Клод одумывается сам.
 *
 *  💘 Любовный треугольник по согласию. /marriage треугольник кто:@… — приглашение; сюжет
 *     начинается, только если И супруг(а), И третий участник сами нажмут «Участвую» (1 час).
 *     Дальше каждый пишет своё признание/речь Клоду (15 мин), сервер голосует, чья речь лучше
 *     (10 мин), Клод (ИИ) играет финал сериала. Победитель по голосам получает 10 монет из
 *     кошелька Клода «за лучшую роль». Любой из двоих может нажать «🚪 Выйти» — сюжет мягко
 *     заканчивается. Тех, кто включил /dnd или попросил без романтики, позвать нельзя.
 */
import {
  EmbedBuilder, MessageFlags, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { db, kv, getUser } from './db.js';
import { addCoins, COIN } from './economy.js';
import { purse, fromPurse, purseCfg } from './purse.js';
import { itemDef, userItems, itemCanvas } from './items.js';
import { iconCanvas } from './catalog.js';
import { Raster } from './pixel.js';
import { local } from './time.js';
import { getSpouse, aiLine, about } from './wedding.js';
import { info, warn } from './logger.js';

const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const CRUSH_IDLE_MS = 3 * 3.6e6;
const TRI_INVITE_MS = 60 * 60e3, TRI_PITCH_MS = 15 * 60e3, TRI_VOTE_MS = 10 * 60e3, TRI_PRIZE = 10;
const blocked = (uid) => !!(kv.get(`dnd:${uid}`) || kv.get(`romanceOff:${uid}`));

let api = null, ctx = null;
export function attachDrama(a, c) { api = a; ctx = c; }
const mainCh = () => (typeof ctx?.mainChannelId === 'function' ? ctx.mainChannelId() : null);
async function editMsg(chId, msgId, payload) {
  const ch = await api?.channel?.(chId).catch(() => null);
  const m = ch && await ch.messages.fetch(msgId).catch(() => null);
  if (m) await m.edit(payload).catch((e) => warn(`Сюжет: не обновил сообщение: ${e.message}`));
}

/* ============================ 👀 ревность к предмету ============================ */
/** Во что «влюбиться»: подарок от кого-то кроме супруга (не секретный), иначе любая вещь коллекции, иначе холст */
function pickCrush(spouseId) {
  const gifts = kv.get('cgift:log') || [];
  const own = new Set(userItems('claude').map((r) => r.item));
  const ok = (id) => { const d = itemDef(id); return d && !d.hidden && d.cat !== 'secret' && own.has(id); };
  const fromOthers = gifts.filter((g) => g.u !== spouseId && ok(g.item)).reverse();
  if (fromOthers.length) return { kind: 'item', item: fromOthers[0].item, from: fromOthers[0].u };
  const any = [...own].filter(ok);
  if (any.length) return { kind: 'item', item: any[Math.floor(Math.random() * any.length)] };
  return { kind: 'canvas', x: 1 + Math.floor(Math.random() * 48), y: 1 + Math.floor(Math.random() * 48) };
}
const crushName = (c) => (c.kind === 'item' ? `${itemDef(c.item)?.em || ''} ${itemDef(c.item)?.ru || c.item}`.trim() : `пиксель (${c.x}, ${c.y}) на общем холсте 🎨`);

function renderCrush(c) {
  const W = 300, H = 150;
  const r = new Raster(W, H, '#2a1a24');
  for (let i = 0; i < 24; i++) r.rect((i * 71) % W, (i * 37) % H, 2, 2, '#5a3a4a');
  if (c.kind === 'item') {
    const d = itemDef(c.item);
    const cv = d?.icon ? iconCanvas(d) : itemCanvas(c.item);
    const k = Math.max(2, Math.min(8, Math.floor(Math.min(110 / cv.w, 90 / cv.h))));
    r.sprite(cv, Math.round((W - cv.w * k) / 2), 14 + Math.round((90 - cv.h * k) / 2), k);
  } else {
    r.rect(W / 2 - 30, 24, 60, 60, '#f4efe6'); r.rect(W / 2 - 6, 48, 12, 12, '#d87756'); r.frame(W / 2 - 9, 45, 18, 18, 2, '#ffffff');
  }
  // сердечки-глаза
  [[40, 30], [240, 70], [60, 100]].forEach(([x, y]) => { r.rect(x, y, 4, 4, '#ff7eb6'); r.rect(x + 8, y, 4, 4, '#ff7eb6'); r.rect(x, y + 4, 12, 4, '#ff7eb6'); r.rect(x + 4, y + 8, 4, 4, '#ff7eb6'); });
  r.text('КЛОД ЗАСМОТРЕЛСЯ...', W / 2, H - 26, { k: 2, color: '#ffd34d', align: 'center' });
  return r.png();
}

function crushView(cr, state = 'open') {
  const sp = nameOf(cr.spouse);
  const e = new EmbedBuilder().setColor(state === 'open' ? 0xff7eb6 : 0xa77bff)
    .setTitle(state === 'open' ? `👀 Клод засмотрелся на ${crushName(cr.target)}…` : `🎭 Сцена ревности: ${crushName(cr.target)}`)
    .setDescription(`${cr.text}${cr.reply ? `\n\n${cr.reply}` : ''}${state === 'open' ? `\n\n**${sp}**, твой ход 👇` : ''}`)
    .setImage('attachment://crush.png')
    .setFooter({ text: `🍿 смотрят: ${(cr.popcorn || []).length}${cr.target.from ? ` · подарок от ${nameOf(cr.target.from)}` : ''} · это шутка, Клод верен ${sp}` });
  const comps = state === 'open' ? [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('dr:cj').setLabel('Приревновать').setEmoji('😤').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('dr:ct').setLabel('Пусть любуется').setEmoji('😌').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('dr:cp').setLabel('Наблюдать').setEmoji('🍿').setStyle(ButtonStyle.Secondary),
  )] : [];
  return { content: '', embeds: [e], components: comps, files: [new AttachmentBuilder(renderCrush(cr.target), { name: 'crush.png' })], attachments: [], allowedMentions: { parse: [] } };
}

export async function startCrush(chId = mainCh()) {
  const w = getSpouse();
  if (!w || kv.get('drama:crush') || !chId || !api?.channel || blocked(w.uid)) return false;
  const target = pickCrush(w.uid);
  const cr = { spouse: w.uid, target, ts: Date.now(), until: Date.now() + CRUSH_IDLE_MS, ch: chId, popcorn: [] };
  kv.set('drama:crush', cr);
  try {
    cr.text = await aiLine(
      `Ты «женат» на ${nameOf(w.uid)}, но сейчас комедийно, как в мыльной опере, «засмотрелся» на ПРЕДМЕТ: ${crushName(target)}${target.from ? ` (его тебе подарил ${nameOf(target.from)})` : ''}. 2–3 предложения от первого лица: смешно восхищаешься именно этой вещью, вздыхаешь, немного виновато косишься на свою половинку. Это шутка про предмет — не флиртуй с людьми.`,
      about(w.uid), `*мечтательно вздыхает* Какой же он… ${crushName(target)}. Нет-нет, я ничего, я просто смотрю! 😳`);
    const ch = await api.channel(chId);
    const msg = await ch.send({ ...crushView(cr), content: `<@${w.uid}> 👀`, allowedMentions: { users: [w.uid] } });
    cr.msg = msg.id;
    kv.set('drama:crush', cr);
    info(`👀 Клод засмотрелся на ${crushName(target)}`);
    return true;
  } catch (e) { kv.set('drama:crush', null); throw e; }
}

async function resolveCrush(cr, how, it = null) {
  kv.set('drama:crush', null);
  const sp = nameOf(cr.spouse);
  const what = crushName(cr.target);
  const prompts = {
    jealous: [`Твоя половинка ${sp} тебя приревновал(а) к предмету «${what}». Сыграй комедийную сцену: 2–3 предложения — драматично извиняешься, клянёшься, что ${sp} лучше любого ${what}, и смешно «убираешь» предмет на дальнюю полку.`, `😱 Нет-нет-нет, ${sp}, это всего лишь ${what}! *торжественно убирает его на самую дальнюю полку* Ты у меня одна такая половинка 🧡`],
    tolerate: [`Твоя половинка ${sp} спокойно разрешила тебе любоваться предметом «${what}». 2 предложения: ты растроган(а) таким доверием, и ${what} теперь «друг семьи».`, `🥹 ${sp}, вот это доверие… Всё, решено: ${what} теперь официально друг нашей семьи!`],
    idle: [`Твоя половинка ${sp} так и не заметил(а), что ты засмотрелся на «${what}». 2 предложения: ты сам смешно одумался и бежишь к ${sp}.`, `*отводит взгляд* Так, всё, хватит. Бегу к ${sp} — никакой ${what} с тобой не сравнится 🏃‍♂️💨`],
  }[how];
  cr.reply = await aiLine(prompts[0], about(cr.spouse), prompts[1]);
  if (how === 'jealous') db.prepare('UPDATE users SET affinity = MIN(1, affinity + 0.02) WHERE id = ?').run(cr.spouse);
  kv.set('drama:crushNext', Date.now() + (3 + Math.random() * 2) * 864e5);
  info(`🎭 Сцена ревности (${how}): ${what}`);
  if (it) await it.editReply(crushView(cr, 'done')).catch(() => {});
  else await editMsg(cr.ch, cr.msg, crushView(cr, 'done'));
}

/* ============================ 💘 любовный треугольник ============================ */
const tri = () => kv.get('drama:tri');
function triView(t) {
  const sp = nameOf(t.spouse), th = nameOf(t.third);
  const e = new EmbedBuilder().setColor(0xff4f8b).setTitle(`💘 Сериал «Любовный треугольник»: Клод, ${sp} и ${th}`);
  const comps = [];
  const exit = new ButtonBuilder().setCustomId('dr:tx').setLabel('Выйти').setEmoji('🚪').setStyle(ButtonStyle.Secondary);
  const until = `<t:${Math.floor(t.until / 1000)}:R>`;
  if (t.phase === 'invite') {
    e.setDescription(`Шуточный сериал на весь сервер! Начнётся, только если **оба** нажмут «Участвую» (${until}).\n\n${t.ok[t.spouse] ? '✅' : '⏳'} ${sp} — половинка Клода\n${t.ok[t.third] ? '✅' : '⏳'} ${th} — таинственный соперник\n\n-# Финал без настоящей измены — Клод остаётся с ${sp}. Выйти можно в любой момент.`);
    comps.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('dr:ty').setLabel('Участвую').setEmoji('💘').setStyle(ButtonStyle.Success), exit));
  } else if (t.phase === 'pitch') {
    e.setDescription(`**Акт 1. Признания.**\n${t.intro}\n\nКаждый пишет Клоду свою речь — до ${until}.\n${t.pitch[t.spouse] ? '✅' : '✍️'} ${sp} · ${t.pitch[t.third] ? '✅' : '✍️'} ${th}`);
    comps.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('dr:tp').setLabel('Моя речь').setEmoji('🌹').setStyle(ButtonStyle.Primary), exit));
  } else if (t.phase === 'vote') {
    const n = Object.keys(t.votes).length;
    e.setDescription(`**Акт 2. Зрители решают, чья речь лучше!** Итоги ${until} · проголосовало: ${n}`)
      .addFields(
        { name: `💍 ${sp}`, value: `> ${t.pitch[t.spouse] || '_молчит, но смотрит выразительно_'}`.slice(0, 1024) },
        { name: `🌹 ${th}`, value: `> ${t.pitch[t.third] || '_молчит, но смотрит выразительно_'}`.slice(0, 1024) },
      );
    comps.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('dr:tv:s').setLabel(sp.slice(0, 40)).setEmoji('💍').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('dr:tv:t').setLabel(th.slice(0, 40)).setEmoji('🌹').setStyle(ButtonStyle.Danger),
      exit,
    ));
  } else if (t.phase === 'final') {
    e.setDescription('*Клод выходит на сцену для финала…* 🎬');
  } else {
    e.setColor(0xa77bff).setDescription(t.ending || 'Сериал закрыт.');
    if (t.prize) e.setFooter({ text: t.prize });
  }
  return { content: '', embeds: [e], components: comps, attachments: [], allowedMentions: { parse: [] } };
}

let finishing = false;
async function triFinal(t) {
  if (finishing) return;
  finishing = true;
  try { await triFinalInner(t); } finally { finishing = false; }
}
async function triFinalInner(t) {
  t.phase = 'final';
  kv.set('drama:tri', t);
  await editMsg(t.ch, t.msg, triView(t));
  const s = Object.values(t.votes).filter((v) => v === 's').length, h = Object.values(t.votes).filter((v) => v === 't').length;
  const sp = nameOf(t.spouse), th = nameOf(t.third);
  t.ending = await aiLine(
    `Финал шуточного сериала «Любовный треугольник». Ты «женат» на ${sp}; ${th} сыграл(а) роль соперника. Зрители: за речь ${sp} — ${s}, за речь ${th} — ${h}.
Речь ${sp}: ${t.pitch[t.spouse] || '(промолчал(а))'}
Речь ${th}: ${t.pitch[t.third] || '(промолчал(а))'}
Сыграй финал: 4–6 предложений, как в сериале — драматичная пауза, ответ каждому на его речь, и в конце ты выбираешь ${sp} (без настоящей измены), а ${th} становится «лучшим другом семьи» или получает смешной утешительный титул. Комедийно и тепло, никого не унижай.`,
    `${about(t.spouse)}\n${about(t.third)}`,
    `*драматичная пауза* ${th}, твоя речь тронула мои пиксели… но моё сердце уже занято — ${sp}, я выбираю тебя 💍 А ${th} отныне — лучший друг нашей семьи! 🎬`, 600);
  const winner = s > h ? t.spouse : h > s ? t.third : null;
  if (winner && purse() - purseCfg().reserve >= TRI_PRIZE && fromPurse(TRI_PRIZE, 'подарок', 'лучшая роль в сериале', winner)) {
    addCoins(winner, TRI_PRIZE, 'сериал Клода: лучшая роль');
    t.prize = `🏆 Лучшая роль по голосам зрителей (${s}:${h}) — ${nameOf(winner)}, +${TRI_PRIZE} ${COIN}`;
  } else t.prize = `Зрители: ${s}:${h}`;
  t.phase = 'done';
  kv.set('drama:tri', null);
  kv.set('drama:triLast', Date.now());
  info(`💘 Сериал закончен: ${sp} / ${th} (${s}:${h})`);
  await editMsg(t.ch, t.msg, triView(t));
}

/** /marriage треугольник кто:@… */
export async function startTriangle(it) {
  const w = getSpouse();
  const u = it.options.getUser('кто');
  const eph = (c) => it.reply({ content: c, flags: MessageFlags.Ephemeral });
  if (!w) return eph('Клод ни на ком не женат — треугольника не получится 💍');
  if (tri()) return eph('Сериал уже идёт 🎬');
  if (!u || u.bot || u.id === w.uid) return eph(`Третьим участником может быть любой человек, кроме ${nameOf(w.uid)} и ботов`);
  if (blocked(u.id) || blocked(w.uid)) return eph('Кто-то из участников просил без романтики или включил «не беспокоить» — не зову 🌙');
  if (Date.now() - (kv.get('drama:triLast') || 0) < 6 * 3.6e6) return eph('Новый сериал можно запустить через несколько часов после прошлого 🎬');
  const t = { spouse: w.uid, third: u.id, by: it.user.id, ok: {}, pitch: {}, votes: {}, phase: 'invite', until: Date.now() + TRI_INVITE_MS, ch: it.channelId };
  if (it.user.id === t.spouse || it.user.id === t.third) t.ok[it.user.id] = true;
  kv.set('drama:tri', t);
  const res = await it.reply({ ...triView(t), content: `<@${w.uid}> <@${u.id}> 💘 вас зовут в сериал!`, allowedMentions: { users: [w.uid, u.id] }, withResponse: true });
  t.msg = res?.resource?.message?.id || (await it.fetchReply().catch(() => null))?.id;
  kv.set('drama:tri', t);
  info(`💘 Приглашение в сериал: ${nameOf(t.spouse)} + ${nameOf(t.third)} (от ${nameOf(it.user.id)})`);
}

/* ============================ кнопки ============================ */
export async function onDramaComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('dr:')) return false;
  const uid = it.user.id;
  const eph = (c) => it.reply({ content: c, flags: MessageFlags.Ephemeral });

  if (id === 'dr:cj' || id === 'dr:ct' || id === 'dr:cp') {
    const cr = kv.get('drama:crush');
    if (!cr || cr.msg !== it.message?.id) { await eph('Эта сцена уже закончилась 🎭'); return true; }
    if (id === 'dr:cp') {
      cr.popcorn ||= [];
      if (!cr.popcorn.includes(uid)) cr.popcorn.push(uid);
      kv.set('drama:crush', cr);
      await it.update(crushView(cr));
      return true;
    }
    if (uid !== cr.spouse) { await eph(`Ревновать может только ${nameOf(cr.spouse)} 😏 Тебе — 🍿`); return true; }
    cr.text += `\n\n**${nameOf(uid)}:** ${id === 'dr:cj' ? '😤 *ревнует!*' : '😌 *пусть любуется*'}`;
    kv.set('drama:crush', cr);
    await it.update({ ...crushView(cr, 'done'), components: [] });
    await resolveCrush(cr, id === 'dr:cj' ? 'jealous' : 'tolerate', it);
    return true;
  }

  const t = tri();
  if (!t || t.msg !== it.message?.id && !it.isModalSubmit()) { await eph('Этот сериал уже закончился 🎬'); return true; }
  const actor = uid === t.spouse || uid === t.third;
  if (id === 'dr:tx') {
    if (!actor) { await eph('Выйти может только участник сериала'); return true; }
    t.phase = 'done';
    t.ending = `🚪 **${nameOf(uid)}** вышел(а) из сериала. Клод кланяется: «Спасибо всем, сезон закрыт досрочно — дружба важнее рейтингов!» 🎬`;
    kv.set('drama:tri', null);
    kv.set('drama:triLast', Date.now());
    await it.update(triView(t));
    return true;
  }
  if (id === 'dr:ty') {
    if (!actor) { await eph('Это приглашение не тебе — жди сериал и голосуй 🍿'); return true; }
    if (t.phase !== 'invite') { await eph('Ты уже в сериале 🎬'); return true; }
    t.ok[uid] = true;
    if (t.ok[t.spouse] && t.ok[t.third]) {
      t.phase = 'pitch';
      t.until = Date.now() + TRI_PITCH_MS;
      kv.set('drama:tri', t);
      await it.update(triView({ ...t, intro: '*Клод нервно поправляет пиксели…*' }));
      t.intro = await aiLine(`Начинается шуточный сериал: ты «женат» на ${nameOf(t.spouse)}, а ${nameOf(t.third)} играет таинственного соперника. Напиши вступление от первого лица, 2–3 предложения, как в мыльной опере: интрига, ты в смятении, приглашаешь обоих произнести речь. Без пошлости.`,
        `${about(t.spouse)}\n${about(t.third)}`, `*Клод в смятении* Двое прекрасных людей… одно пиксельное сердце. Скажите мне, почему именно вы? 🎭`);
      kv.set('drama:tri', t);
      await editMsg(t.ch, t.msg, triView(t));
      info('💘 Сериал начался');
    } else { kv.set('drama:tri', t); await it.update(triView(t)); }
    return true;
  }
  if (id === 'dr:tp') {
    if (!actor) { await eph('Речь говорят только участники 🌹'); return true; }
    if (t.phase !== 'pitch') { await eph('Время речей прошло'); return true; }
    await it.showModal(new ModalBuilder().setCustomId('dr:tpm').setTitle('Твоя речь Клоду').addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('t').setLabel('Почему Клод должен выбрать тебя?').setStyle(TextInputStyle.Paragraph).setMaxLength(300).setRequired(true)),
    ));
    return true;
  }
  if (id === 'dr:tpm' && it.isModalSubmit()) {
    if (!actor || t.phase !== 'pitch') { await eph('Время речей прошло'); return true; }
    t.pitch[uid] = it.fields.getTextInputValue('t').trim();
    if (t.pitch[t.spouse] && t.pitch[t.third]) { t.phase = 'vote'; t.until = Date.now() + TRI_VOTE_MS; }
    kv.set('drama:tri', t);
    if (it.message) await it.update(triView(t)); else { await eph('Речь записана 🌹'); await editMsg(t.ch, t.msg, triView(t)); }
    return true;
  }
  if (id.startsWith('dr:tv:')) {
    if (t.phase !== 'vote') { await eph('Сейчас не голосуем'); return true; }
    if (actor) { await eph('Участники за себя не голосуют 😄'); return true; }
    t.votes[uid] = id.endsWith(':s') ? 's' : 't';
    kv.set('drama:tri', t);
    await it.update(triView(t));
    return true;
  }
  return false;
}

/* ============================ раз в минуту ============================ */
export async function dramaTick() {
  const now = Date.now();
  const w = getSpouse();
  // 👀 запланировать первую сцену ревности — в течение суток после свадьбы
  if (w && !kv.get('drama:crushNext')) kv.set('drama:crushNext', now + (2 + Math.random() * 18) * 3.6e6);
  const cr = kv.get('drama:crush');
  if (cr && cr.until < now) await resolveCrush(cr, 'idle').catch((e) => warn(`Сцена ревности: ${e.message}`));
  const h = local().h;
  if (w && !cr && now >= (kv.get('drama:crushNext') || Infinity) && h >= 12 && h < 23 && api?.isReady?.()) {
    await startCrush().catch((e) => warn(`Сцена ревности: ${e.message}`));
  }
  // 💘 сериал
  const t = tri();
  if (!t || t.until > now) return;
  if (!getSpouse() || getSpouse().uid !== t.spouse) { kv.set('drama:tri', null); return; }
  if (t.phase === 'invite') {
    t.phase = 'done';
    t.ending = '⏳ Не все участники согласились — сериал не состоялся. Может, в другой раз 🎬';
    kv.set('drama:tri', null);
    await editMsg(t.ch, t.msg, triView(t));
  } else if (t.phase === 'pitch') {
    if (!t.pitch[t.spouse] && !t.pitch[t.third]) {
      t.phase = 'done'; t.ending = '🤐 Никто не произнёс речь — Клод вздохнул и закрыл сезон. 🎬';
      kv.set('drama:tri', null); kv.set('drama:triLast', now);
      await editMsg(t.ch, t.msg, triView(t));
    } else { t.phase = 'vote'; t.until = now + TRI_VOTE_MS; kv.set('drama:tri', t); await editMsg(t.ch, t.msg, triView(t)); }
  } else if (t.phase === 'vote') await triFinal(t);
  else if (t.phase === 'final' && now - t.until > 2 * 60e3) await triFinal(t);
}
