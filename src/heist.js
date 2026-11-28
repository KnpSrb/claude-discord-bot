/**
 * 🦹 Ограбление банка — кооператив на 3–5 человек.
 *  Роли: 🔓 взломщик (1), 🚗 водитель (1), 🛡️ прикрытие (1–3). Взнос на снаряжение — 50 монет (возвращается, если банда распалась).
 *  Во время налёта у каждого 45 секунд: взломщик режет провод (один верный), водитель выбирает маршрут (один перекрыт),
 *  прикрытие отвлекает охрану (успел нажать — плюс к шансу). Шанс = 30% + вклад ролей ± сложность банка.
 *  Успех: добыча из хранилища (кошелёк Клода) делится, взломщику и водителю — по 1.25 доли.
 *  Провал: суд Клода выносит приговор автоматически — пойманным штраф (взыскание: кошелёк → вклад → … → принудительный кредит)
 *  и арест счетов на 6 ч. Каждому — кулдаун 12 ч, налёт на сервер — не чаще раза в час.
 */
import { EmbedBuilder, MessageFlags, ActionRowBuilder, ButtonBuilder, ButtonStyle, SlashCommandBuilder } from 'discord.js';
import { kv, getUser } from './db.js';
import { spend, addCoins, wallet, COIN, debtBlock } from './economy.js';
import { toPurse, fromPurse, purse } from './purse.js';
import { getLevel } from './levels.js';
import { info, warn } from './logger.js';
import { courtSeize, courtFreeze, bankFrozenBy, tickHooks } from './bank.js';
import { courtFreezeLetter, courtSeizeLetter } from './collector.js';

const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const eph = (it, content) => (it.replied || it.deferred ? it.followUp({ content, flags: MessageFlags.Ephemeral }) : it.reply({ content, flags: MessageFlags.Ephemeral }));
const GEAR = 50, ACT_MS = 45e3, LOBBY_MS = 15 * 60e3, CD_MS = 12 * 3.6e6, GLOBAL_CD = 3.6e6;
export const TARGETS = {
  claude: { name: 'Банк Клода', emoji: '🏦', mod: 0, loot: 1 },
  swiss: { name: '«Пикселен»', emoji: '🏔️', mod: -0.2, loot: 1.8, about: 'швейцарское хранилище: трудно, но богато' },
  pirate: { name: '«Чёрная метка»', emoji: '🏴‍☠️', mod: 0.1, loot: 0.7, about: 'пираты сами плохо охраняют' },
  neo: { name: 'Необанк', emoji: '🚀', mod: -0.05, loot: 1.2, about: 'нейросетевая охрана' },
};
const ROLES = { hacker: { name: 'Взломщик', emoji: '🔓', max: 1 }, driver: { name: 'Водитель', emoji: '🚗', max: 1 }, cover: { name: 'Прикрытие', emoji: '🛡️', max: 3 } };
const WIRES = ['🔴 красный', '🔵 синий', '🟢 зелёный'], ROUTES = ['🛣️ проспект', '🏘️ дворы', '🌉 набережная'];
const get = (id) => kv.get(`heist:${id}`);
const save = (h) => kv.set(`heist:${h.id}`, h);
const members = (h) => Object.entries(h.roles).flatMap(([r, us]) => us.map((u) => [u, r]));
const roleOf = (h, uid) => members(h).find(([u]) => u === uid)?.[1];

function chance(h) {
  const T = TARGETS[h.target];
  let p = 0.3 + T.mod;
  if (h.acts.hacker != null) p += h.acts.hacker === h.secret.wire ? 0.25 : -0.1;
  if (h.acts.driver != null) p += h.acts.driver !== h.secret.blocked ? 0.15 : -0.1;
  p += (h.acts.cover?.length || 0) * 0.08;
  return Math.max(0.05, Math.min(0.9, p));
}
function lobbyView(h) {
  const T = TARGETS[h.target];
  const e = new EmbedBuilder().setColor(0x2b2d31).setTitle(`🦹 Ограбление: ${T.emoji} ${T.name}`)
    .setDescription(`Организатор: **${nameOf(h.owner)}**${T.about ? ` · _${T.about}_` : ''}\nНужны: 🔓 взломщик, 🚗 водитель и 1–3 🛡️ прикрытия (всего 3–5). Взнос на снаряжение — **${GEAR}** ${COIN}.\n\n`
      + Object.entries(ROLES).map(([r, R]) => `${R.emoji} **${R.name}:** ${h.roles[r].map(nameOf).join(', ') || '—'}`).join('\n')
      + `\n\n⚠️ Провал = суд Клода: штраф и арест счетов. Набор закрывается <t:${Math.floor((h.ts + LOBBY_MS) / 1000)}:R>.`);
  return { embeds: [e], allowedMentions: { parse: [] }, components: [new ActionRowBuilder().addComponents(
    ...Object.entries(ROLES).map(([r, R]) => new ButtonBuilder().setCustomId(`heist:join:${h.id}:${r}`).setLabel(R.name).setEmoji(R.emoji).setStyle(ButtonStyle.Secondary).setDisabled(h.roles[r].length >= R.max)),
    new ButtonBuilder().setCustomId(`heist:leave:${h.id}`).setLabel('Выйти').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`heist:go:${h.id}`).setLabel('На дело!').setEmoji('🎬').setStyle(ButtonStyle.Success))] };
}
function runView(h) {
  const done = (r) => (r === 'cover' ? `${h.acts.cover?.length || 0}/${h.roles.cover.length}` : h.acts[r] != null ? '✅' : '⏳');
  const e = new EmbedBuilder().setColor(0xb85450).setTitle(`🚨 Налёт на ${TARGETS[h.target].emoji} ${TARGETS[h.target].name} — ${Math.round(ACT_MS / 1000)} секунд!`)
    .setDescription(`🔓 **${nameOf(h.roles.hacker[0])}**, режь провод сигнализации! ${done('hacker')}\n🚗 **${nameOf(h.roles.driver[0])}**, выбирай маршрут отхода — один перекрыт полицией! ${done('driver')}\n🛡️ **${h.roles.cover.map(nameOf).join(', ')}**, отвлекайте охрану! ${done('cover')}\n\nИтоги <t:${Math.floor((h.start + ACT_MS) / 1000)}:R>`);
  return { embeds: [e], allowedMentions: { parse: [] }, components: [
    new ActionRowBuilder().addComponents(WIRES.map((w, i) => new ButtonBuilder().setCustomId(`heist:act:${h.id}:hacker:${i}`).setLabel(w).setStyle(ButtonStyle.Secondary))),
    new ActionRowBuilder().addComponents(ROUTES.map((w, i) => new ButtonBuilder().setCustomId(`heist:act:${h.id}:driver:${i}`).setLabel(w).setStyle(ButtonStyle.Secondary))),
    new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`heist:act:${h.id}:cover:0`).setLabel('Отвлечь охрану').setEmoji('🎭').setStyle(ButtonStyle.Primary))] };
}

function join(uid, h, role) {
  if (h.state !== 'lobby') return 'Набор закрыт';
  if (roleOf(h, uid)) return 'Ты уже в банде';
  if (h.roles[role].length >= ROLES[role].max) return 'Эта роль занята';
  if (getLevel(uid).level < 2) return 'На дело берут со 2 уровня';
  const cd = kv.get(`heist:cd:${uid}`) || 0;
  if (Date.now() - cd < CD_MS) return `Ты ещё в розыске — залегай на дно до <t:${Math.floor((cd + CD_MS) / 1000)}:t>`;
  const b = debtBlock(uid) || bankFrozenBy(uid); if (b) return typeof b === 'string' ? b : '🧊 Счета заморожены';
  if (!spend(uid, GEAR, 'ограбление: снаряжение')) return `Снаряжение стоит ${GEAR} ${COIN}, у тебя ${wallet(uid).coins}`;
  h.roles[role].push(uid); save(h);
  return null;
}
function leave(uid, h) {
  if (h.state !== 'lobby' || !roleOf(h, uid)) return 'Тебя нет в банде';
  for (const r of Object.keys(h.roles)) h.roles[r] = h.roles[r].filter((u) => u !== uid);
  addCoins(uid, GEAR, 'ограбление: возврат снаряжения');
  save(h);
  return null;
}
function cancel(h, why) {
  for (const [u] of members(h)) addCoins(u, GEAR, 'ограбление: возврат снаряжения');
  h.state = 'cancel'; save(h);
  return { content: `🦹 Банда распалась: ${why}. Снаряжение вернули.`, embeds: [], components: [] };
}

/** Итоги налёта: добыча или приговор. Возвращает payload для сообщения */
export async function resolve(h, api) {
  if (h.state !== 'run') return null;
  h.state = 'done'; save(h);
  const p = chance(h), win = Math.random() < p, ms = members(h), T = TARGETS[h.target];
  for (const [u] of ms) kv.set(`heist:cd:${u}`, Date.now());
  for (const [u] of ms) toPurse(GEAR, 'ограбление', 'снаряжение', u);
  const wire = WIRES[h.secret.wire], blocked = ROUTES[h.secret.blocked];
  const recap = `🔓 ${h.acts.hacker == null ? 'взломщик замешкался' : h.acts.hacker === h.secret.wire ? `провод ${wire} — верно!` : `перерезан ${WIRES[h.acts.hacker]}, а надо было ${wire}`}\n🚗 ${h.acts.driver == null ? 'водитель уснул' : h.acts.driver !== h.secret.blocked ? `${ROUTES[h.acts.driver]} — свободно!` : `${ROUTES[h.acts.driver]} перекрыт полицией`}\n🛡️ охрану отвлекли: ${h.acts.cover?.length || 0} из ${h.roles.cover.length}\n🎲 шанс успеха был **${Math.round(p * 100)}%**`;
  if (win) {
    const pot = Math.floor(Math.min(purse() * 0.06, 250 * ms.length) * T.loot * (0.7 + Math.random() * 0.6));
    const shares = ms.map(([u, r]) => [u, r === 'cover' ? 1 : 1.25]), tot = shares.reduce((s, [, k]) => s + k, 0);
    const got = [];
    if (pot > 0 && fromPurse(pot, 'ограбление', `налёт на ${T.name}`)) {
      for (const [u, k] of shares) { const n = Math.floor((pot * k) / tot); addCoins(u, n, `ограбление: добыча (${T.name})`); kv.set(`stat:heistwin:${u}`, (kv.get(`stat:heistwin:${u}`) || 0) + 1); got.push(`${nameOf(u)} +${n}`); }
    }
    info(`🦹 Ограбление ${T.name} удалось: ${pot}`);
    return { content: '', allowedMentions: { parse: [] }, components: [], embeds: [new EmbedBuilder().setColor(0x2fbf71).setTitle(`💰 Налёт на ${T.emoji} ${T.name} удался!`)
      .setDescription(`${recap}\n\nУнесли **${pot}** ${COIN} из хранилища: ${got.join(', ') || '…хранилище оказалось пустым 🫥'}\nБанда растворилась в ночи. Всем — залечь на дно на 12 ч 🕶️`)] };
  }
  // провал: суд Клода. Пойманы почти все — прикрытие чаще уходит
  const caseId = `ОГ-${h.id.slice(-4)}`, lines = [];
  for (const [u, r] of ms) {
    if (Math.random() < (r === 'cover' ? 0.5 : 0.75)) {
      const fine = 100 + Math.floor(Math.random() * 101) + (r === 'hacker' ? 50 : 0);
      const parts = courtSeize(u, fine, `ограбление, дело ${caseId}`);
      const took = parts.wallet + parts.deposit + parts.terms + parts.crypto + (parts.loan ? fine - parts.wallet - parts.deposit - parts.terms - parts.crypto : 0);
      toPurse(took, 'суд', `штраф за ограбление, дело ${caseId}`, u);
      const until = courtFreeze(u, 6, caseId);
      kv.set(`stat:heistfail:${u}`, (kv.get(`stat:heistfail:${u}`) || 0) + 1);
      lines.push(`⛓️ **${nameOf(u)}** (${ROLES[r].name.toLowerCase()}) — штраф **${fine}** ${COIN}, арест счетов на 6 ч`);
      api?.dm?.(u, courtSeizeLetter(caseId, fine, 'Банк Клода', parts)).catch((e) => warn(`Ограбление → ЛС: ${e.message}`));
      api?.dm?.(u, courtFreezeLetter(caseId, 6, until)).catch(() => {});
    } else lines.push(`🏃 **${nameOf(u)}** успел(а) скрыться`);
  }
  info(`🦹 Ограбление ${T.name} провалилось, дело ${caseId}`);
  return { content: '', allowedMentions: { parse: [] }, components: [], embeds: [new EmbedBuilder().setColor(0xb85450).setTitle(`🚔 Провал! Налёт на ${T.emoji} ${T.name} сорвался`)
    .setDescription(`${recap}\n\n⚖️ **Суд Клода, дело ${caseId}.** Рассмотрено в ускоренном порядке, приговор окончательный:\n${lines.join('\n')}`)
    .setFooter({ text: 'Судебная страховка (/bank → 🛡️ Страховки) покрывает половину штрафа' })] };
}
async function finishLater(h, message, api) {
  setTimeout(async () => {
    const cur = get(h.id);
    const res = await resolve(cur, api).catch((e) => { warn(`Ограбление: ${e.message}`); return null; });
    if (res) await message?.edit(res).catch((e) => warn(`Ограбление: ${e.message}`));
  }, ACT_MS + 500).unref?.();
}

export const heistCommands = [
  new SlashCommandBuilder().setName('heist').setDescription('🦹 Ограбление банка: собери банду из 3–5 человек')
    .addStringOption((o) => o.setName('банк').setDescription('Какой банк грабим').setRequired(true).addChoices(...Object.entries(TARGETS).map(([k, T]) => ({ name: `${T.emoji} ${T.name}${T.about ? ` — ${T.about}` : ''}`.slice(0, 100), value: k }))))
    .addStringOption((o) => o.setName('роль').setDescription('Твоя роль').setRequired(true).addChoices(...Object.entries(ROLES).map(([k, R]) => ({ name: `${R.emoji} ${R.name}`, value: k })))),
].map((c) => c.toJSON());

export async function onHeistCommand(it) {
  if (it.commandName !== 'heist') return false;
  const uid = it.user.id;
  const last = kv.get('heist:global') || 0;
  if (Date.now() - last < GLOBAL_CD) { await eph(it, `🚓 Полиция ещё на ушах после прошлого налёта. Следующий — <t:${Math.floor((last + GLOBAL_CD) / 1000)}:R>`); return true; }
  if (kv.get('heist:open') && get(kv.get('heist:open'))?.state === 'lobby') { await eph(it, '🦹 Банда уже собирается — присоединяйся к ней в чате'); return true; }
  const h = { id: `${Date.now().toString(36)}`, owner: uid, target: it.options.getString('банк'), roles: { hacker: [], driver: [], cover: [] }, acts: {}, state: 'lobby', ts: Date.now(), ch: it.channelId };
  const err = join(uid, h, it.options.getString('роль'));
  if (err) { await eph(it, err); return true; }
  kv.set('heist:open', h.id);
  const r = await it.reply({ ...lobbyView(h), fetchReply: true });
  h.msg = r.id; save(h);
  return true;
}

export async function onHeistComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('heist:')) return false;
  const uid = it.user.id, [, act, hid, a3, a4] = id.split(':');
  const h = get(hid);
  if (!h) { await eph(it, 'Это дело закрыто'); return true; }
  const api = { dm: async (u, p) => (await it.client.users.fetch(u)).send(p) };
  if (act === 'join') { const e = join(uid, h, a3); if (e) await eph(it, e); else await it.update(lobbyView(get(hid))); }
  else if (act === 'leave') {
    const e = leave(uid, h);
    if (e) await eph(it, e);
    else if (!members(get(hid)).length) await it.update(cancel(get(hid), 'все разошлись'));
    else await it.update(lobbyView(get(hid)));
  } else if (act === 'go') {
    if (uid !== h.owner) { await eph(it, 'Команду «на дело» даёт организатор'); return true; }
    if (h.state !== 'lobby') { await eph(it, 'Уже поздно'); return true; }
    if (!h.roles.hacker.length || !h.roles.driver.length || !h.roles.cover.length) { await eph(it, 'Нужны взломщик, водитель и хотя бы одно прикрытие'); return true; }
    h.state = 'run'; h.start = Date.now(); h.secret = { wire: Math.floor(Math.random() * 3), blocked: Math.floor(Math.random() * 3) }; h.acts = { cover: [] };
    save(h); kv.set('heist:global', Date.now()); kv.set('heist:open', null); kv.set('heist:running', h.id);
    await it.update({ content: members(h).map(([u]) => `<@${u}>`).join(' '), allowedMentions: { users: members(h).map(([u]) => u) }, ...runView(h) });
    finishLater(h, it.message, api);
  } else if (act === 'act') {
    if (h.state !== 'run') { await eph(it, 'Налёт уже закончился'); return true; }
    if (roleOf(h, uid) !== a3) { await eph(it, roleOf(h, uid) ? `Это не твоя роль — ты ${ROLES[roleOf(h, uid)].name.toLowerCase()}` : 'Ты не в банде 🙂'); return true; }
    if (Date.now() - h.start > ACT_MS) { await eph(it, 'Время вышло!'); return true; }
    if (a3 === 'cover') { if (h.acts.cover.includes(uid)) { await eph(it, 'Ты уже отвлекаешь охрану 🎭'); return true; } h.acts.cover.push(uid); }
    else { if (h.acts[a3] != null) { await eph(it, 'Решение уже принято'); return true; } h.acts[a3] = Number(a4); }
    save(h);
    const all = h.acts.hacker != null && h.acts.driver != null && h.acts.cover.length === h.roles.cover.length;
    if (all) { const res = await resolve(h, api); await it.update(res || runView(h)); } else await it.update(runView(h));
  } else return false;
  return true;
}

/** Страховка от рестарта: зависшие налёты и брошенные наборы */
tickHooks.push(async (bot) => {
  const hid = kv.get('heist:open');
  if (hid) { const h = get(hid); if (h?.state === 'lobby' && Date.now() - h.ts > LOBBY_MS) { kv.set('heist:open', null); const p = cancel(h, 'не набрали людей'); try { const ch = await bot.channel(h.ch); (await ch.messages.fetch(h.msg)).edit(p); } catch { /* сообщения нет */ } } }
  const rid = kv.get('heist:running'), h = rid && get(rid);
  if (h?.state === 'run' && Date.now() - h.start > ACT_MS + 30e3) {
    kv.set('heist:running', null);
    const res = await resolve(h, bot).catch((e) => { warn(`Ограбление: ${e.message}`); return null; });
    if (res) try { const ch = await bot.channel(h.ch); await (await ch.messages.fetch(h.msg)).edit(res); } catch { /* нет сообщения */ }
  }
});
export const __t = { chance, resolve, join, members };
