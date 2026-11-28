/**
 * 🎭 Мафия с Клодом-ведущим.
 *  /mafia — лобби (кнопки «Играю», «Выйти», «Начать»). От 4 игроков.
 *  Роли приходят в личку (и всегда видны по кнопке «Моя роль» — только тебе).
 *  Ночь: мафия выбирает жертву, доктор лечит, комиссар проверяет — всё через кнопку «Ночное действие» (видно только тебе).
 *  День: обсуждение и голосование. Клод драматично рассказывает, что случилось (нейронка, с запасными текстами).
 * Победители получают монеты. Игра хранится в памяти: перезапуск бота её завершает.
 */
import crypto from 'node:crypto';
import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, StringSelectMenuBuilder, AttachmentBuilder,
} from 'discord.js';
import { chat } from './ai.js';
import { getSettings } from './settings.js';
import { addCoins, COIN } from './economy.js';
import { bump } from './levels.js';
import { spriteGifPath } from './sprites.js';
import { info, warn } from './logger.js';

const cfg = () => ({ minPlayers: 4, maxPlayers: 12, nightSec: 60, daySec: 150, lobbySec: 300, reward: 40, ...(getSettings().mafia || {}) });
const rnd = (n) => crypto.randomInt(n);
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const eph = (it, content, extra = {}) => it.reply({ content, flags: MessageFlags.Ephemeral, ...extra });

export const ROLES = {
  mafia: { ru: 'Мафия', em: '🔪', team: 'mafia', desc: 'Ночью вместе с другими мафиози выбираете, кого убрать. Днём притворяйтесь мирными.' },
  doctor: { ru: 'Доктор', em: '💉', team: 'town', desc: 'Ночью выбираешь, кого лечить. Если мафия придёт к нему — он выживет. Одного и того же два раза подряд лечить нельзя.' },
  sheriff: { ru: 'Комиссар', em: '🕵️', team: 'town', desc: 'Ночью проверяешь одного игрока — узнаешь, мафия он или нет.' },
  citizen: { ru: 'Мирный житель', em: '🧑', team: 'town', desc: 'Ночью спишь. Днём ищи мафию и голосуй с умом.' },
};
/** Раздача ролей: мафии — примерно четверть, доктор с 4 игроков, комиссар с 5 */
export function dealRoles(n) {
  const roles = [];
  const mafia = Math.max(1, Math.floor((n + 1) / 4));
  for (let i = 0; i < mafia; i++) roles.push('mafia');
  if (n >= 4) roles.push('doctor');
  if (n >= 5) roles.push('sheriff');
  while (roles.length < n) roles.push('citizen');
  return shuffle(roles);
}

const games = new Map(); // channelId -> game

const alive = (g) => [...g.players.entries()].filter(([, p]) => p.alive);
const aliveOf = (g, team) => alive(g).filter(([, p]) => ROLES[p.role].team === team);
const name = (g, id) => g.players.get(id)?.name || 'кто-то';
function winner(g) {
  const m = aliveOf(g, 'mafia').length, t = aliveOf(g, 'town').length;
  if (!m) return 'town';
  if (m >= t) return 'mafia';
  return null;
}

/* ---------- ведущий: драматичные тексты ---------- */
async function narrate(situation, fallback) {
  try {
    const res = await chat([
      { role: 'system', content: `${getSettings().persona || ''}\n\nСейчас ты — ведущий игры «Мафия» на сервере друзей. Пиши драматично и атмосферно, как нуарный рассказчик, но с лёгким юмором. 2–3 коротких предложения, по-русски. Не раскрывай ничего сверх того, что дано. Без жестокости и подробностей насилия — «покинул(а) город», «не проснулся(-ась)» и т.п. Никаких тегов и разметки, кроме **жирного** для имён.` },
      { role: 'user', content: situation },
    ], { maxTokens: 220, temperature: 1, timeoutMs: 15000, deadlineMs: 20000 });
    const t = (res.text || '').replace(/\[\[[^\]]*\]\]/g, '').trim();
    return t || fallback;
  } catch { return fallback; }
}

/* ---------- сообщения ---------- */
function lobbyView(g) {
  const list = [...g.players.values()].map((p, i) => `${i + 1}. ${p.name}${p.id === g.host ? ' 👑' : ''}`).join('\n') || '_пока никого_';
  const c = cfg();
  const embed = new EmbedBuilder().setColor(0x8e1b1b).setTitle('🎭 Мафия — набор игроков')
    .setDescription(`Ведущий — **Клод**. Роли придут в личку.\nНужно от **${c.minPlayers}** до **${c.maxPlayers}** игроков. Начинает 👑 создатель.\n\n${list}`)
    .setThumbnail('attachment://claude.gif')
    .setFooter({ text: `Победители получают по ${c.reward} монет · набор закроется через ${Math.round(c.lobbySec / 60)} мин` });
  return {
    embeds: [embed],
    files: [new AttachmentBuilder(spriteGifPath('cool'), { name: 'claude.gif' })],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('maf:join').setLabel('Играю').setEmoji('🙋').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('maf:leave').setLabel('Выйти').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('maf:start').setLabel(`Начать (${g.players.size})`).setEmoji('▶️').setStyle(ButtonStyle.Primary).setDisabled(g.players.size < c.minPlayers),
      new ButtonBuilder().setCustomId('maf:cancel').setLabel('Отмена').setStyle(ButtonStyle.Danger),
    )],
  };
}
const roleBtn = () => new ButtonBuilder().setCustomId('maf:role').setLabel('Моя роль').setEmoji('🎭').setStyle(ButtonStyle.Secondary);
const stopBtn = () => new ButtonBuilder().setCustomId('maf:stop').setLabel('Стоп').setEmoji('🛑').setStyle(ButtonStyle.Danger);
const aliveList = (g) => alive(g).map(([, p]) => p.name).join(', ');

async function post(g, payload) {
  return g.channel.send({ allowedMentions: { parse: [] }, ...payload }).catch((e) => { warn(`Мафия: ${e.message}`); return null; });
}

/* ---------- ход игры ---------- */
async function startGame(g) {
  const ids = [...g.players.keys()];
  dealRoles(ids.length).forEach((r, i) => { g.players.get(ids[i]).role = r; });
  g.day = 0;
  g.lastSave = null;
  const mafiaNames = aliveOf(g, 'mafia').map(([, p]) => p.name);
  const failed = [];
  for (const [id, p] of g.players) {
    const R = ROLES[p.role];
    const extra = p.role === 'mafia' && mafiaNames.length > 1 ? `\nТвоя банда: ${mafiaNames.filter((n) => n !== p.name).join(', ')}` : '';
    await g.client.users.send(id, `🎭 **Мафия в #${g.channel.name}**\nТвоя роль: ${R.em} **${R.ru}**\n${R.desc}${extra}\n\n_Никому не показывай это сообщение 🤫_`).catch(() => failed.push(p.name));
  }
  const counts = Object.entries(ids.reduce((a, id) => { const r = g.players.get(id).role; a[r] = (a[r] || 0) + 1; return a; }, {}))
    .map(([r, n]) => `${ROLES[r].em} ${ROLES[r].ru}${n > 1 ? ` ×${n}` : ''}`).join(' · ');
  const intro = await narrate(`Игра начинается. Игроки: ${[...g.players.values()].map((p) => p.name).join(', ')}. Опиши, как город засыпает в первую ночь.`,
    'Город затих. Фонари мигают, где-то вдалеке лает собака. Все делают вид, что они честные люди… но кто-то сегодня ночью не спит. 🌙');
  await post(g, {
    content: `🎭 **Игра началась!** Роли разосланы в личку${failed.length ? ` (не дошло до: ${failed.join(', ')} — жмите «Моя роль»)` : ''}.\nВ игре: ${counts}\n\n${intro}`,
    components: [new ActionRowBuilder().addComponents(roleBtn())],
  });
  info(`Мафия началась: ${ids.length} игроков`);
  await night(g);
}

async function night(g) {
  g.phase = 'night';
  g.day++;
  g.night = { kills: new Map(), save: null, checked: new Set() };
  const c = cfg();
  g.phaseMsg = await post(g, {
    content: `🌙 **Ночь ${g.day}.** Город спит. Мафия, доктор и комиссар — жмите **«Ночное действие»** (видно только вам). У вас **${c.nightSec}** с.\nВ живых: ${aliveList(g)}`,
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('maf:act').setLabel('Ночное действие').setEmoji('🌙').setStyle(ButtonStyle.Primary), roleBtn(), stopBtn(),
    )],
  });
  g.timer = setTimeout(() => endNight(g).catch((e) => warn(`Мафия: ${e.message}`)), c.nightSec * 1000);
}

function nightDone(g) {
  const needKill = aliveOf(g, 'mafia').every(([id]) => g.night.kills.has(id));
  const doc = alive(g).find(([, p]) => p.role === 'doctor');
  const sher = alive(g).find(([, p]) => p.role === 'sheriff');
  return needKill && (!doc || g.night.save) && (!sher || g.night.checked.size);
}

async function endNight(g) {
  if (g.phase !== 'night') return;
  clearTimeout(g.timer);
  g.phase = 'morning';
  g.phaseMsg?.edit({ components: [] }).catch(() => {});
  // жертва — за кого больше голосов мафии (ничья — случайно из лидеров)
  const tally = new Map();
  for (const t of g.night.kills.values()) tally.set(t, (tally.get(t) || 0) + 1);
  const max = Math.max(0, ...tally.values());
  const top = [...tally].filter(([, n]) => n === max).map(([t]) => t);
  const target = top.length ? top[rnd(top.length)] : null;
  const saved = target && g.night.save === target;
  g.lastSave = g.night.save;
  let text;
  if (target && !saved) {
    g.players.get(target).alive = false;
    const R = ROLES[g.players.get(target).role];
    text = await narrate(`Утро ${g.day}-го дня. Этой ночью мафия добралась до игрока **${name(g, target)}** — он(а) покидает игру. Его роль: ${R.ru}. Опиши, как город это обнаружил.`,
      `Утро выдалось мрачным: **${name(g, target)}** не вышел(а) к завтраку… Город потерял человека. Он(а) был(а) — ${R.em} ${R.ru}.`);
    text += `\n\n💀 Выбывает **${name(g, target)}** — ${R.em} ${R.ru}`;
  } else if (saved) {
    text = await narrate(`Утро. Мафия пришла ночью к **${name(g, target)}**, но доктор успел его спасти. Никто не погиб. Не называй, кто доктор.`,
      `Ночью кто-то крался к дому **${name(g, target)}**… но доктор оказался быстрее. Все живы! 💉`);
  } else {
    text = await narrate('Утро. Ночь прошла спокойно — мафия так никого и не тронула. Опиши тревожное затишье.', 'Ночь прошла на удивление тихо. Слишком тихо… 🤨');
  }
  await post(g, { content: `☀️ **Утро ${g.day}-го дня**\n${text}` });
  if (await checkEnd(g)) return;
  await day(g);
}

async function day(g) {
  g.phase = 'day';
  g.votes = new Map();
  const c = cfg();
  g.phaseMsg = await post(g, {
    content: `☀️ **День ${g.day}.** Обсуждайте, кто мафия! Голосование — кнопкой **«Голосовать»**, у вас **${Math.round(c.daySec / 60 * 10) / 10}** мин. Выбывшие — молчат 🤐\nВ живых: ${aliveList(g)}`,
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('maf:vote').setLabel('Голосовать').setEmoji('🗳️').setStyle(ButtonStyle.Primary), roleBtn(), stopBtn(),
    )],
  });
  g.timer = setTimeout(() => endDay(g).catch((e) => warn(`Мафия: ${e.message}`)), c.daySec * 1000);
}

async function endDay(g) {
  if (g.phase !== 'day') return;
  clearTimeout(g.timer);
  g.phase = 'evening';
  g.phaseMsg?.edit({ components: [] }).catch(() => {});
  const tally = new Map();
  for (const t of g.votes.values()) if (t !== 'skip') tally.set(t, (tally.get(t) || 0) + 1);
  const max = Math.max(0, ...tally.values());
  const top = [...tally].filter(([, n]) => n === max).map(([t]) => t);
  const summary = [...tally].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${name(g, t)} — ${n}`).join(', ') || 'никто не голосовал';
  let text;
  if (top.length === 1 && max > 0) {
    const out = top[0];
    g.players.get(out).alive = false;
    const R = ROLES[g.players.get(out).role];
    text = await narrate(`Вечер. Город проголосовал и изгнал игрока **${name(g, out)}**. Он(а) оказался(-ась): ${R.ru} (${R.team === 'mafia' ? 'это была мафия!' : 'это был мирный — город ошибся'}). Опиши реакцию города.`,
      R.team === 'mafia' ? `Город сделал выбор — и не прогадал! **${name(g, out)}** оказался(-ась) мафией 🔪` : `Город изгнал **${name(g, out)}**… но это был(а) ${R.ru}. Мафия где-то рядом и тихо смеётся 😶`);
    text += `\n\n🗳️ ${summary}\n⚖️ Изгнан(а) **${name(g, out)}** — ${R.em} ${R.ru}`;
  } else {
    text = `🗳️ ${summary}\n🤷 Город не смог договориться — сегодня никого не изгнали.`;
  }
  await post(g, { content: `🌆 **Вечер ${g.day}-го дня**\n${text}` });
  if (await checkEnd(g)) return;
  await night(g);
}

async function checkEnd(g) {
  const w = winner(g);
  if (!w) return false;
  g.phase = 'over';
  clearTimeout(g.timer);
  games.delete(g.channel.id);
  const reveal = [...g.players.values()].map((p) => `${ROLES[p.role].em} ${p.name} — ${ROLES[p.role].ru}${p.alive ? '' : ' 💀'}`).join('\n');
  const winners = [...g.players.entries()].filter(([, p]) => ROLES[p.role].team === w);
  const reward = cfg().reward;
  for (const [id] of winners) { addCoins(id, reward, 'мафия: победа'); bump(id, 'mafia_wins'); }
  for (const id of g.players.keys()) bump(id, 'mafia_games');
  const epilogue = await narrate(w === 'mafia' ? `Игра окончена: победила мафия (${winners.map(([, p]) => p.name).join(', ')}). Напиши эпилог.` : 'Игра окончена: мирные жители вычислили всю мафию и победили. Напиши эпилог.',
    w === 'mafia' ? 'Город пал. Мафия забрала всё — и даже последнюю печеньку. 🔪' : 'Мафия разоблачена! Город может спать спокойно… до следующей игры. 🎉');
  await post(g, {
    content: `🏁 **${w === 'mafia' ? '🔪 Победила мафия!' : '🎉 Победили мирные жители!'}**\n${epilogue}\n\n**Роли:**\n${reveal}\n\n${COIN} Победителям — по **${reward}** монет. Ещё партию? /mafia`,
    files: [new AttachmentBuilder(spriteGifPath(w === 'mafia' ? 'cool' : 'party'), { name: 'claude.gif' })],
  });
  info(`Мафия окончена: победа ${w}`);
  return true;
}

/* ---------- команды и кнопки ---------- */
export const mafiaCommands = [
  new SlashCommandBuilder().setName('mafia').setDescription('🎭 Мафия: Клод ведёт игру, роли — в личку'),
].map((c) => c.toJSON());

export async function onMafiaCommand(it) {
  if (it.commandName !== 'mafia') return false;
  if (!it.guild) return eph(it, 'Мафия играется на сервере 🙂').then(() => true);
  if (games.has(it.channelId)) return eph(it, 'В этом канале уже идёт игра или набор').then(() => true);
  const g = {
    host: it.user.id, channel: it.channel, client: it.client, phase: 'lobby',
    players: new Map([[it.user.id, { id: it.user.id, name: it.member?.displayName || it.user.username, alive: true }]]),
  };
  games.set(it.channelId, g);
  const resp = await it.reply({ ...lobbyView(g), withResponse: true });
  g.lobbyMsg = resp.resource?.message;
  g.timer = setTimeout(() => {
    if (g.phase !== 'lobby') return;
    games.delete(it.channelId);
    g.lobbyMsg?.edit({ content: '⌛ Набор в мафию закрыт — не хватило игроков.', embeds: [], components: [], files: [] }).catch(() => {});
  }, cfg().lobbySec * 1000);
  return true;
}

export async function onMafiaComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('maf:')) return false;
  const g = games.get(it.channelId);
  if (!g) { await eph(it, 'Игры здесь уже нет. Новая — /mafia'); return true; }
  const uid = it.user.id;
  const me = g.players.get(uid);
  const action = id.slice(4);

  if (action === 'join' || action === 'leave' || action === 'start' || action === 'cancel') {
    if (g.phase !== 'lobby') return eph(it, 'Игра уже идёт').then(() => true);
    if (action === 'join') {
      if (me) return eph(it, 'Ты уже в игре 🙂').then(() => true);
      if (g.players.size >= cfg().maxPlayers) return eph(it, 'Мест нет').then(() => true);
      g.players.set(uid, { id: uid, name: it.member?.displayName || it.user.username, alive: true });
    } else if (action === 'leave') {
      if (!me) return eph(it, 'Ты и так не в игре').then(() => true);
      if (uid === g.host) return eph(it, 'Ты создатель — жми «Отмена», если передумал(а)').then(() => true);
      g.players.delete(uid);
    } else if (action === 'cancel') {
      if (uid !== g.host) return eph(it, 'Отменить может только создатель').then(() => true);
      clearTimeout(g.timer); games.delete(it.channelId);
      await it.update({ content: '🎭 Набор отменён.', embeds: [], components: [], files: [] });
      return true;
    } else {
      if (uid !== g.host) return eph(it, 'Начать может только создатель 👑').then(() => true);
      if (g.players.size < cfg().minPlayers) return eph(it, `Нужно хотя бы ${cfg().minPlayers} игрока`).then(() => true);
      clearTimeout(g.timer);
      g.phase = 'starting';
      await it.update({ content: '🎭 Игра начинается!', embeds: lobbyView(g).embeds, components: [], files: [] });
      startGame(g).catch((e) => { warn(`Мафия: ${e.message}`); games.delete(it.channelId); });
      return true;
    }
    await it.update(lobbyView(g));
    return true;
  }

  if (action === 'stop') {
    const admin = it.memberPermissions?.has?.('ManageGuild');
    if (uid !== g.host && !admin) return eph(it, 'Остановить может создатель игры или админ').then(() => true);
    clearTimeout(g.timer); g.phase = 'over'; games.delete(it.channelId);
    await it.reply({ content: `🛑 Игра остановлена.\n${[...g.players.values()].map((p) => `${ROLES[p.role]?.em || ''} ${p.name} — ${ROLES[p.role]?.ru || '?'}`).join('\n')}`, allowedMentions: { parse: [] } });
    return true;
  }

  if (!me) return eph(it, 'Ты не участвуешь в этой игре — смотри и угадывай 🍿').then(() => true);
  if (action === 'role') {
    const R = ROLES[me.role];
    if (!R) return eph(it, 'Роли ещё не розданы').then(() => true);
    const band = me.role === 'mafia' ? `\nТвоя банда: ${aliveOf(g, 'mafia').map(([, p]) => p.name).filter((n) => n !== me.name).join(', ') || 'ты один(одна)'}` : '';
    return eph(it, `${R.em} Ты — **${R.ru}**${me.alive ? '' : ' (выбыл(а))'}\n${R.desc}${band}`).then(() => true);
  }
  if (!me.alive) return eph(it, 'Ты выбыл(а) — теперь только наблюдаешь 👻').then(() => true);

  if (action === 'act') {
    if (g.phase !== 'night') return eph(it, 'Сейчас не ночь').then(() => true);
    const targets = (filter) => alive(g).filter(filter).map(([tid, p]) => ({ label: p.name.slice(0, 100), value: tid }));
    if (me.role === 'mafia') {
      const opts = targets(([, p]) => p.role !== 'mafia');
      const cur = g.night.kills.get(uid);
      return eph(it, `🔪 Кого убираем этой ночью?${cur ? ` (сейчас: ${name(g, cur)})` : ''}`, { components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('maf:kill').setPlaceholder('Жертва').addOptions(opts))] }).then(() => true);
    }
    if (me.role === 'doctor') {
      const opts = targets(([tid]) => tid !== g.lastSave);
      return eph(it, `💉 Кого лечим?${g.lastSave ? ` (${name(g, g.lastSave)} — нельзя два раза подряд)` : ''}`, { components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('maf:save').setPlaceholder('Пациент').addOptions(opts))] }).then(() => true);
    }
    if (me.role === 'sheriff') {
      if (g.night.checked.size) return eph(it, 'Ты уже проверил(а) кого-то этой ночью').then(() => true);
      const opts = targets(([tid]) => tid !== uid);
      return eph(it, '🕵️ Кого проверить?', { components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('maf:check').setPlaceholder('Подозреваемый').addOptions(opts))] }).then(() => true);
    }
    return eph(it, '😴 Ты мирный житель — ночью спишь. Сладких снов!').then(() => true);
  }
  if ((action === 'kill' || action === 'save' || action === 'check') && it.isStringSelectMenu()) {
    if (g.phase !== 'night') return eph(it, 'Ночь уже закончилась').then(() => true);
    const t = it.values[0];
    if (!g.players.get(t)?.alive) return eph(it, 'Этот игрок уже выбыл').then(() => true);
    if (action === 'kill' && me.role === 'mafia') {
      g.night.kills.set(uid, t);
      // сообщить сообщникам
      for (const [mid] of aliveOf(g, 'mafia')) if (mid !== uid) g.client.users.send(mid, `🔪 ${me.name} голосует убрать **${name(g, t)}**`).catch(() => {});
      await it.update({ content: `🔪 Выбор сделан: **${name(g, t)}**. Можно передумать до утра.`, components: [] });
    } else if (action === 'save' && me.role === 'doctor') {
      g.night.save = t;
      await it.update({ content: `💉 Этой ночью ты охраняешь **${name(g, t)}**.`, components: [] });
    } else if (action === 'check' && me.role === 'sheriff') {
      if (g.night.checked.size) return eph(it, 'Только одна проверка за ночь').then(() => true);
      g.night.checked.add(t);
      const isMafia = g.players.get(t).role === 'mafia';
      await it.update({ content: `🕵️ **${name(g, t)}** — ${isMafia ? '🔪 **МАФИЯ!**' : '😇 не мафия'}. Используй это с умом.`, components: [] });
    } else return eph(it, 'Это не твоя роль 🤨').then(() => true);
    if (nightDone(g)) endNight(g).catch((e) => warn(`Мафия: ${e.message}`));
    return true;
  }
  if (action === 'vote') {
    if (g.phase !== 'day') return eph(it, 'Голосовать можно только днём').then(() => true);
    const opts = alive(g).filter(([tid]) => tid !== uid).map(([tid, p]) => ({ label: p.name.slice(0, 100), value: tid }));
    opts.push({ label: 'Пропустить', value: 'skip', emoji: '🤷' });
    const cur = g.votes.get(uid);
    return eph(it, `🗳️ Кого изгнать?${cur ? ` (сейчас: ${cur === 'skip' ? 'пропуск' : name(g, cur)})` : ''}`, { components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('maf:votesel').setPlaceholder('Твой голос').addOptions(opts))] }).then(() => true);
  }
  if (action === 'votesel' && it.isStringSelectMenu()) {
    if (g.phase !== 'day') return eph(it, 'Голосование закончилось').then(() => true);
    const t = it.values[0];
    g.votes.set(uid, t);
    await it.update({ content: `🗳️ Голос принят: **${t === 'skip' ? 'пропуск' : name(g, t)}**`, components: [] });
    g.channel.send({ content: `🗳️ ${me.name} проголосовал(а)${t === 'skip' ? ' — пропуск' : ` против **${name(g, t)}**`} (${g.votes.size}/${alive(g).length})`, allowedMentions: { parse: [] } }).catch(() => {});
    if (g.votes.size >= alive(g).length) endDay(g).catch((e) => warn(`Мафия: ${e.message}`));
    return true;
  }
  return false;
}

/** Для проверок: прогнать игру без Discord (случайные решения) — возвращает победителя */
export function simulate(n) {
  const g = { players: new Map(dealRoles(n).map((r, i) => [String(i), { role: r, alive: true, name: `P${i}` }])) };
  for (let round = 0; round < 50; round++) {
    const town = aliveOf(g, 'town');
    if (town.length) g.players.get(town[rnd(town.length)][0]).alive = false;
    let w = winner(g); if (w) return w;
    const a = alive(g);
    g.players.get(a[rnd(a.length)][0]).alive = false;
    w = winner(g); if (w) return w;
  }
  return 'none';
}
