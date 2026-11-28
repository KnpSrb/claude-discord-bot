/**
 * 📋 Журнал модерации и «Это ошибка».
 *  - Закрытый канал «журнал-модерации»: его видят только владелец сервера, владелец бота и Клод.
 *    Клод создаёт его сам один раз; если канал удалить руками — заново не создаёт (настройки → modlog).
 *    Туда идут все действия: бан-ворды в чате и войсе, баны, предупреждения, незаконное, жалобы.
 *  - Кнопка «🙋 Это ошибка» в ЛС после вылета за бан-ворд (распознавание голоса иногда ошибается):
 *    владельцу приходит распознанная фраза и кнопки «Простить» / «Оставить». Прощённый вылет не идёт
 *    в счёт до бана, а если это был бан — Клод разбанивает и присылает приглашение.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { kv } from './db.js';
import { getSettings, updateSettings } from './settings.js';
import { local } from './time.js';
import { info, warn } from './logger.js';

let api = null, ctx = null;
const cfg = () => ({ enabled: true, channelId: '', reportsPerDay: 3, ...(getSettings().modlog || {}) });
const spoiler = (s) => `||${String(s).replace(/\|/g, '')}||`;
const EMO = { ban: '⛔', kick: '🚫', timeout: '🔇', warn: '⚠️', delete: '🗑️', forgive: '✅', report: '🙋', keep: '❌', illegal: '🚨' };
const COL = { ban: 0xe5484d, kick: 0xff9f43, timeout: 0xffd34d, warn: 0x62a8ff, delete: 0x9aa0a6, forgive: 0x5ed38a, report: 0xa77bff, keep: 0x6f655b, illegal: 0xe5484d };

/* ---------- канал ---------- */
async function mainGuild() {
  const id = ctx?.mainChannelId?.();
  if (!id || !api) return null;
  const ch = await api.channel(id).catch(() => null);
  return ch?.guild || null;
}
async function ownerIds(guild) {
  const ids = new Set();
  if (guild?.ownerId) ids.add(guild.ownerId);
  try { const o = await api?.ownerId?.(); if (o) ids.add(o); } catch { /* нет приложения */ }
  return [...ids];
}

/** Найти или один раз создать закрытый канал журнала */
export async function ensureModlogChannel(guild) {
  const c = cfg();
  if (c.enabled === false || !guild) return null;
  if (c.channelId) {
    const ch = guild.channels.cache.get(c.channelId) || await guild.channels.fetch(c.channelId).catch(() => null);
    if (ch) return ch;
    if (kv.get('modlog:created')) return null; // канал удалили руками — значит, он не нужен
  }
  const me = guild.members.me || await guild.members.fetchMe();
  const view = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory];
  const overwrites = [{ id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: me.id, allow: [...view, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles] },
    ...(await ownerIds(guild)).map((id) => ({ id, allow: view }))];
  const ch = await guild.channels.create({
    name: 'журнал-модерации', type: ChannelType.GuildText, permissionOverwrites: overwrites,
    topic: 'Клод: все действия модерации — бан-ворды, войс, незаконное, жалобы «это ошибка». Видят только владелец и Клод.',
    reason: 'Клод: закрытый журнал модерации',
  });
  updateSettings({ modlog: { channelId: ch.id } });
  kv.set('modlog:created', Date.now());
  info(`📋 Создан закрытый канал журнала модерации #${ch.name}`);
  await ch.send({ content: '📋 **Журнал модерации Клода.** Здесь появляется каждое действие модерации с цитатой. Канал видят только владелец и Клод. Под вылетами из войса есть кнопка «Простить» — если распознавание ошиблось.' }).catch(() => {});
  return ch;
}

export async function initModlog(a, context) {
  api = a; ctx = context;
  try { await ensureModlogChannel(await mainGuild()); } catch (e) { warn(`Журнал модерации: ${e.message}`); }
}

/**
 * Запись в журнал. e: { kind, uid, name, title, where, quote, text, action, report }
 * report — id жалобы «это ошибка»: под записью появятся кнопки «Простить» / «Оставить».
 */
export async function modlog(e) {
  try {
    if (cfg().enabled === false || !api) return;
    const guild = await mainGuild();
    const ch = await ensureModlogChannel(guild);
    if (!ch) return;
    const lines = [`**Кто:** ${e.uid ? `<@${e.uid}> · ` : ''}${e.name || '—'}`];
    if (e.where) lines.push(`**Где:** ${e.where}`);
    if (e.quote) lines.push(`**Слово/цитата:** ${spoiler(e.quote)}`);
    if (e.text && e.text !== e.quote) lines.push(`**Распознано целиком:** ${spoiler(String(e.text).slice(0, 300))}`);
    if (e.action) lines.push(`**Итог:** ${e.action}`);
    const embed = new EmbedBuilder().setColor(COL[e.kind] ?? 0xd97757).setTitle(`${EMO[e.kind] || '📋'} ${e.title}`).setDescription(lines.join('\n')).setTimestamp(new Date());
    await ch.send({ embeds: [embed], components: e.report ? [decisionRow(e.report)] : [], allowedMentions: { parse: [] } });
  } catch (err) { warn(`Журнал модерации: ${err.message}`); }
}

/* ---------- «Это ошибка» ---------- */
const rKey = (id) => `bwfp:${id}`;
/** Завести жалобу на вылет заранее (кнопка в ЛС ссылается на неё) */
export function newReport({ uid, name, word, text, kickTs, banned = false, guildId = null }) {
  const id = `${Number(uid.slice(-9) || 0).toString(36)}${Date.now().toString(36)}`;
  kv.set(rKey(id), { id, uid, name, word, text: String(text || '').slice(0, 400), kickTs, banned, guildId, status: 'new', ts: Date.now() });
  return id;
}
export const reportRow = (id) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`bwfp:${id}`).setLabel('Это ошибка — я не говорил(а) этого').setEmoji('🙋').setStyle(ButtonStyle.Secondary));
const decisionRow = (id) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`bwok:${id}`).setLabel('Простить').setEmoji('✅').setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId(`bwno:${id}`).setLabel('Оставить').setEmoji('❌').setStyle(ButtonStyle.Secondary));

const reportEmbed = (r, status = '') => new EmbedBuilder().setColor(r.status === 'forgiven' ? COL.forgive : r.status === 'kept' ? COL.keep : COL.report)
  .setTitle(`🙋 ${r.name} говорит, что ${r.banned ? 'бан' : 'вылет'} — ошибка`)
  .setDescription([`**Слово:** ${spoiler(r.word)}`, `**Распознано целиком:** ${spoiler(r.text || '—')}`, `**Когда:** <t:${Math.floor(r.kickTs / 1000)}:f>`,
    r.banned ? '**Это был бан на 10-й вылет** — «Простить» снимет бан и пришлёт приглашение.' : '«Простить» — вылет не будет считаться к бану.', status].filter(Boolean).join('\n'));

/** Снять вылет из счётчиков; если был бан — разбанить и пригласить обратно */
export async function forgive(r) {
  const kicks = (kv.get(`bw:kicks:${r.uid}`) || []);
  let i = kicks.indexOf(r.kickTs);
  if (i < 0 && kicks.length) i = kicks.reduce((b, t, j) => (Math.abs(t - r.kickTs) < Math.abs(kicks[b] - r.kickTs) ? j : b), 0);
  if (i >= 0 && Math.abs(kicks[i] - r.kickTs) < 60e3) { kicks.splice(i, 1); kv.set(`bw:kicks:${r.uid}`, kicks); }
  const hits = (kv.get(`bw:vhits:${r.uid}`) || []);
  if (hits.length) { hits.pop(); kv.set(`bw:vhits:${r.uid}`, hits); }
  let invite = null;
  if (r.banned && r.guildId && api) {
    const g = await api.client().guilds.fetch(r.guildId).catch(() => null);
    if (g) {
      await g.bans.remove(r.uid, 'Клод: владелец простил — ошибка распознавания').catch((e) => warn(`Разбан: ${e.message}`));
      const ch = g.systemChannel || g.channels.cache.find((c) => c.type === ChannelType.GuildText && c.permissionsFor(g.members.me)?.has(PermissionFlagsBits.CreateInstantInvite));
      invite = await ch?.createInvite({ maxAge: 7 * 86400, maxUses: 1, unique: true, reason: 'Клод: приглашение после разбана' }).catch(() => null);
    }
  }
  return { invite: invite?.url || null };
}

async function isOwner(it, r) {
  const g = r.guildId ? await api?.client().guilds.fetch(r.guildId).catch(() => null) : await mainGuild();
  return (await ownerIds(g)).includes(it.user.id);
}

export async function onModlogComponent(it) {
  const id = it.customId || '';
  const m = /^(bwfp|bwok|bwno):(\w+)$/.exec(id);
  if (!m || !it.isButton?.()) return false;
  const [, act, rid] = m;
  const r = kv.get(rKey(rid));
  if (!r) { await it.reply({ content: 'Эта жалоба уже не найдена (старше месяца?)', flags: MessageFlags.Ephemeral }); return true; }

  if (act === 'bwfp') {
    if (it.user.id !== r.uid) { await it.reply({ content: 'Это не твой вылет 🙂', flags: MessageFlags.Ephemeral }); return true; }
    if (r.status !== 'new') { await it.reply({ content: 'Жалоба уже отправлена владельцу — он посмотрит 👀', flags: MessageFlags.Ephemeral }); return true; }
    const dayKey = `bwfp:day:${r.uid}:${local().key}`, used = kv.get(dayKey) || 0;
    if (used >= cfg().reportsPerDay) { await it.reply({ content: `Сегодня ты уже отправил(а) ${used} жалобы — хватит на сегодня 🙂`, flags: MessageFlags.Ephemeral }); return true; }
    kv.set(dayKey, used + 1);
    r.status = 'sent'; kv.set(rKey(rid), r);
    await it.update({ components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`bwfp:${rid}`).setLabel('Отправлено владельцу').setEmoji('📨').setStyle(ButtonStyle.Secondary).setDisabled(true))] });
    await it.followUp({ content: '📨 Отправил владельцу распознанную фразу. Если Клод ослышался — вылет простят и он не будет считаться к бану.' }).catch(() => {});
    const guild = r.guildId ? await api?.client().guilds.fetch(r.guildId).catch(() => null) : await mainGuild();
    for (const o of await ownerIds(guild)) await api?.dm(o, { embeds: [reportEmbed(r)], components: [decisionRow(rid)] }).catch((e) => warn(`Жалоба «это ошибка»: ЛС владельцу — ${e.message}`));
    await modlog({ kind: 'report', uid: r.uid, name: r.name, title: `Жалоба «это ошибка» на ${r.banned ? 'бан' : 'вылет'}`, quote: r.word, text: r.text, action: 'ждёт решения владельца', report: rid });
    info(`🙋 Жалоба «это ошибка»: ${r.name} — «${r.word}»`);
    return true;
  }

  if (!(await isOwner(it, r))) { await it.reply({ content: 'Решать может только владелец 🙂', flags: MessageFlags.Ephemeral }); return true; }
  if (r.status === 'forgiven' || r.status === 'kept') { await it.reply({ content: `Уже решено: ${r.status === 'forgiven' ? 'прощено ✅' : 'оставлено ❌'}`, flags: MessageFlags.Ephemeral }); return true; }
  if (act === 'bwok') {
    const { invite } = await forgive(r);
    r.status = 'forgiven'; r.by = it.user.id; kv.set(rKey(rid), r);
    await it.update({ embeds: [reportEmbed(r, `\n✅ **Прощено** (<@${it.user.id}>)${r.banned ? ' — бан снят' : ''}`)], components: [] }).catch(async () => it.reply({ content: '✅ Прощено', flags: MessageFlags.Ephemeral }));
    await api?.dm(r.uid, { content: `✅ Владелец посмотрел: Клод ослышался. ${r.banned ? `**Бан снят**${invite ? ` — возвращайся: ${invite}` : ''}.` : `Вылет за «${r.word}» **не считается** к бану.`} Извини! 🙏` }).catch(() => {});
    await modlog({ kind: 'forgive', uid: r.uid, name: r.name, title: r.banned ? 'Бан снят: ошибка распознавания' : 'Вылет прощён: ошибка распознавания', quote: r.word, action: `решил(а) <@${it.user.id}>` });
    info(`✅ Прощено: ${r.name} — «${r.word}»${r.banned ? ' (разбан)' : ''}`);
  } else {
    r.status = 'kept'; r.by = it.user.id; kv.set(rKey(rid), r);
    await it.update({ embeds: [reportEmbed(r, `\n❌ **Оставлено** (<@${it.user.id}>)`)], components: [] }).catch(async () => it.reply({ content: '❌ Оставлено', flags: MessageFlags.Ephemeral }));
    await api?.dm(r.uid, { content: `Владелец посмотрел запись: вылет за «${r.word}» остаётся в силе.` }).catch(() => {});
    await modlog({ kind: 'keep', uid: r.uid, name: r.name, title: 'Жалоба отклонена', quote: r.word, action: `решил(а) <@${it.user.id}>` });
  }
  return true;
}

export const __t = { rKey, decisionRow, reportEmbed, setApi: (a, c) => { api = a; ctx = c; } };
