import {
  Client, GatewayIntentBits, Partials, Events, AttachmentBuilder, ChannelType, MessageType,
  ActivityType, SlashCommandBuilder, EmbedBuilder, MessageFlags,
} from 'discord.js';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { getSettings } from './settings.js';
import { ingest, shouldReply, noteReplied, respond, recordBotMessage, cheapReaction } from './brain.js';
import { saveMessage, kv, userFacts, clearFacts, updateUser, getUser } from './db.js';
import { getMood, MOODS } from './mood.js';
import { relationLabel } from './memory.js';
import { SPRITE_NAMES, SPRITE_INFO, spritePath, AVATAR_PATH, AVATAR_VERSION, BANNER_PATH } from './sprites.js';
import { bus, info, warn, error } from './logger.js';
import { gameCommands, onGameCommand, onButton } from './games.js';
import { onMessage as levelOnMessage, recomputeFromHistory, badgePath, tierForLevel } from './levels.js';
import { attachBot } from './scheduler.js';
import { spriteGifPath } from './sprites.js';
import { modGif } from './modgifs.js';
import { welcomeNewcomer } from './welcome.js';
import { db } from './db.js';
import { onVoiceUpdate, syncVoice } from './voice.js';
import { banGate, banOnEdit } from './banwords.js';
import { featureCommands, onFeatureCommand, onFeatureComponent, onFeatureMessage, onReactionAdd, attachFeatures, onFeatureAutocomplete } from './features.js';
import { recordThought, replyReason } from './thoughts.js';
import { commandInSeason } from './seasonal.js';
import { mainChannelId } from './scheduler.js';
import { aiCommandLimit, onShardEvent, redactSecrets } from './guardian.js';
import { hooks } from './hooks.js';
import { guard } from './ackguard.js';

let client = null;
let startedAt = 0;

const PERMISSIONS = 274878024768n; // просмотр, отправка, история, файлы, реакции, ссылки, треды

function toData(msg) {
  const isDM = msg.channel.type === ChannelType.DM;
  const refId = msg.reference?.messageId ?? null;
  const replyToBot = !!refId && msg.mentions?.repliedUser?.id === client.user.id;
  let content = msg.content || '';
  // @упоминания -> имена
  content = content.replace(/<@!?(\d+)>/g, (_, id) => {
    if (id === client.user.id) return `@${getSettings().botName}`;
    const m = msg.mentions.members?.get(id) || msg.mentions.users.get(id);
    return '@' + (m?.displayName || m?.username || 'кто-то');
  });
  if (msg.attachments.size) content += (content ? ' ' : '') + [...msg.attachments.values()].map((a) => `[вложение: ${a.name}]`).join(' ');
  if (msg.stickers?.size) content += ` [стикер: ${[...msg.stickers.values()].map((s) => s.name).join(', ')}]`;
  return {
    id: msg.id,
    channelId: msg.channelId,
    channelName: isDM ? null : msg.channel.name,
    guildId: msg.guildId,
    authorId: msg.author.id,
    authorName: msg.member?.displayName || msg.author.globalName || msg.author.username,
    username: msg.author.username,
    avatarUrl: msg.author.displayAvatarURL({ size: 64 }),
    content,
    isBot: msg.author.bot,
    isDM,
    replyTo: refId,
    replyToBot,
    mentionsBot: msg.mentions.users.has(client.user.id),
    mentions: [...msg.mentions.users.keys()],
    createdAt: msg.createdTimestamp,
    images: [...msg.attachments.values()]
      .filter((a) => a.contentType?.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(a.name || ''))
      .slice(0, 3).map((a) => ({ url: a.proxyURL || a.url, name: a.name })),
  };
}

/* ---------- очереди ---------- */
/*
 * Входящие копятся по каналу. Пока бот отвечает в канале, новые сообщения не создают
 * отдельных задач, а ждут: когда ответ готов, бот разом берёт всё накопленное и отвечает
 * каждому автору ОДИН раз — на его последнее сообщение, видя все его реплики подряд.
 * Пауза «склейки» сдвигается с каждым сообщением, но не дольше 3× debounce (макс. 8с).
 */
const inbox = new Map();  // channelId -> { items: [{msg,data}], timer, firstAt }
const busy = new Set();   // каналы, где сейчас готовится ответ

function schedule(msg, data) {
  const ch = data.channelId;
  const box = inbox.get(ch) || { items: [], timer: null, firstAt: Date.now() };
  box.items.push({ msg, data });
  inbox.set(ch, box);
  // сразу показываем, что Клод прочитал (на первое сообщение серии от человека)
  const ack = getSettings().feedback?.ackReaction;
  if (ack && box.items.filter((i) => i.data.authorId === data.authorId).length === 1) msg.react(ack).catch(() => {});
  if (busy.has(ch)) return; // заберём, когда закончим текущий ответ
  const debounce = getSettings().reply.debounceMs;
  const maxWait = Math.min(8000, debounce * 3);
  clearTimeout(box.timer);
  box.timer = setTimeout(() => flush(ch), Math.max(0, Math.min(debounce, maxWait - (Date.now() - box.firstAt))));
}

async function flush(ch) {
  const box = inbox.get(ch);
  if (!box?.items.length || busy.has(ch)) return;
  inbox.delete(ch);
  clearTimeout(box.timer);
  busy.add(ch);
  try {
    const byAuthor = new Map();
    for (const it of box.items) {
      if (!byAuthor.has(it.data.authorId)) byAuthor.set(it.data.authorId, []);
      byAuthor.get(it.data.authorId).push(it);
    }
    // не больше 3 человек за раз — самые свежие; у каждого не больше 8 последних сообщений
    const groups = [...byAuthor.values()]
      .sort((a, b) => a.at(-1).data.createdAt - b.at(-1).data.createdAt).slice(-3);
    if (byAuthor.size > 3) info(`Канал перегружен: отвечаю только ${groups.length} последним из ${byAuthor.size} собеседников`);
    for (const items of groups) await handle(items.slice(-8)).catch((e) => error('Ошибка обработки', e));
  } finally {
    busy.delete(ch);
    if (inbox.get(ch)?.items.length) setTimeout(() => flush(ch), 300);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function handle(items) {
  const { msg: target, data } = items[items.length - 1];
  const batch = items.map((i) => i.data);
  const s = getSettings();
  const channel = target.channel;

  let typing = true;
  const keepTyping = async () => { while (typing) { await channel.sendTyping().catch(() => {}); await sleep(8000); } };
  keepTyping();

  // если ИИ думает долго — GIF «думаю…», который удалится, когда придёт ответ
  const fb = s.feedback || {};
  let thinking = null; // Promise<Message|null>
  const thinkTimer = fb.thinkingAfterSec > 0 ? setTimeout(() => {
    thinking = target.reply({
      files: [new AttachmentBuilder(spriteGifPath('thinking'), { name: 'claude-thinking.gif' })],
      allowedMentions: { parse: [], repliedUser: false },
    }).catch(() => null);
  }, fb.thinkingAfterSec * 1000) : null;
  const cleanupFeedback = async () => {
    clearTimeout(thinkTimer);
    const tm = thinking && await thinking;
    if (tm) tm.delete().catch(() => {});
    if (fb.ackReaction) {
      for (const it of items) it.msg.reactions?.cache.get(fb.ackReaction)?.users.remove(client.user.id).catch(() => {});
    }
  };

  // модерация: замечание или объявление игнора — в стиле Клода
  if (data.moderation) {
    const mins = s.moderation.ignoreMinutes;
    data.systemExtra = data.moderation === 'warn'
      ? '\nВАЖНО: этот человек уже несколько раз подряд пишет оскорбления и токсичные вещи. Сделай ему короткое, но твёрдое замечание в своём стиле (без ответных оскорблений и без повторения его слов). Если продолжит — ты перестанешь с ним разговаривать.'
      : `\nВАЖНО: этот человек продолжает токсичить после замечания. Коротко и холодно скажи, что больше не разговариваешь с ним ${mins} минут. Не повторяй его слов.`;
  }

  try {
    const res = await respond(data, batch, client.user.id);
    await cleanupFeedback();
    if (s.reply.typingDelay) {
      const mood = getMood();
      await sleep(Math.min(res.text.length * 22 * (1.6 - mood.energy), 4500));
    }
    typing = false;

    const files = res.memePng ? [new AttachmentBuilder(res.memePng, { name: 'claude-meme.png' })]
      : res.imagePath && fs.existsSync(res.imagePath)
        ? [new AttachmentBuilder(res.imagePath, { name: `claude-${res.image}${path.extname(res.imagePath)}` })] : [];
    const chunks = splitMessage(redactSecrets(res.text));
    let sent;
    for (let i = 0; i < chunks.length; i++) {
      const payload = {
        content: chunks[i] || undefined,
        files: i === chunks.length - 1 ? files : [],
        allowedMentions: { parse: [], repliedUser: false },
      };
      sent = i === 0 ? await target.reply(payload).catch(() => channel.send(payload)) : await channel.send(payload);
    }
    if (res.react) target.react(res.react).catch(() => {});
    recordThought({ data, batch, res, reason: data.reason });
    noteReplied(data);
    recordBotMessage({ id: sent.id, target: data, text: res.text, image: res.image, botId: client.user.id, botName: s.botName });
    info(`→ ${data.authorName}: ${res.text.slice(0, 80)}${res.image ? ` [${res.image}]` : ''} (${res.meta.model}, ${res.meta.latency}мс)`);
    updatePresence();
  } catch (e) {
    typing = false;
    await cleanupFeedback();
    error(`Не удалось ответить ${data.authorName}`, e);
    const tries = data._retry || 0;
    if (batch.some((b) => b.mentionsBot || b.replyToBot || b.isDM) && tries < 2) {
      // к Клоду обращались — не молчим: ещё попытка через 1, потом 2 минуты
      target.react('⏳').catch(() => {});
      setTimeout(() => {
        target.reactions?.cache.get('⏳')?.users.remove(client.user.id).catch(() => {});
        handle(items.map((i) => ({ ...i, data: { ...i.data, _retry: tries + 1, reason: `${i.data.reason || ''} · повтор №${tries + 1} после сбоя ИИ` } })));
      }, (tries + 1) * 60e3).unref();
      return;
    }
    if (batch.some((b) => b.mentionsBot || b.replyToBot || b.isDM)) {
      await target.reply({
        content: '*пиксели зависли* 😵 не могу сейчас придумать ответ, попробуй чуть позже',
        files: [new AttachmentBuilder(spritePath('shocked'), { name: 'claude-shocked.png' })],
        allowedMentions: { parse: [], repliedUser: false },
      }).catch(() => {});
    }
  }
}

function splitMessage(text, max = 1900) {
  if (text.length <= max) return [text];
  const out = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max);
    if (cut < max * 0.5) cut = rest.lastIndexOf(' ', max);
    if (cut < max * 0.5) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  out.push(rest);
  return out;
}

/* ---------- уровни: объявления ---------- */
function announceProgress(msg, data) {
  const s = getSettings().levels;
  if (data.isDM) return;
  const res = levelOnMessage(data.authorId, data.content, data.createdAt);
  if (!s?.announce || (!res.levelUp && !res.achievements.length)) return;
  const lines = [];
  if (res.levelUp) lines.push(`⬆️ **${data.authorName}** теперь **${res.levelUp} уровня**!`);
  for (const a of res.achievements) lines.push(`🏅 **${data.authorName}** получил ачивку ${a.emoji} **${a.name}** — ${a.desc}`);
  const tier = tierForLevel(res.level || 0);
  const embed = new EmbedBuilder().setColor(0xd97757).setDescription(lines.join('\n')).setThumbnail(`attachment://badge-${tier}.png`);
  const files = [new AttachmentBuilder(badgePath(tier))];
  if (res.levelUp) { const g = modGif('levelup', { level: res.levelUp, sub: data.authorName }); files.push(...g); embed.setImage(`attachment://${g[0].name}`); }
  msg.channel.send({ embeds: [embed], files, allowedMentions: { parse: [] } }).catch(() => {});
}

/* ---------- отправка от имени бота (для планировщика) ---------- */
async function sendTo(channelId, text, image) {
  const ch = await client.channels.fetch(channelId);
  const files = image ? [new AttachmentBuilder(spriteGifPath(image), { name: `claude-${image}.gif` })] : [];
  return ch.send({ content: text, files, allowedMentions: { parse: [] } });
}

async function sendSummary(channelId, s) {
  const ch = await client.channels.fetch(channelId);
  const embed = new EmbedBuilder().setColor(0xd97757).setTitle(s.title).setDescription(s.summary.slice(0, 4000))
    .addFields(
      { name: '🏆 Самые активные', value: s.top || '—', inline: true },
      { name: '🎭 Настроение Клода', value: s.mood.slice(0, 1024), inline: true },
      ...(s.quote ? [{ name: '💬 Фраза дня', value: s.quote.slice(0, 1024) }] : []),
    )
    .setImage('attachment://chart.png')
    .setThumbnail(`attachment://${path.basename(s.gif)}`)
    .setFooter({ text: `Сообщений за день: ${s.count} · линии: радость, энергия, раздражение, общительность · столбики: сообщения по часам` });
  return ch.send({ embeds: [embed], files: [new AttachmentBuilder(s.chart, { name: 'chart.png' }), new AttachmentBuilder(s.gif)] });
}

async function sendEmbed(channelId, w) {
  const ch = await client.channels.fetch(channelId);
  const embed = new EmbedBuilder().setColor(0xd97757).setTitle(w.title).setDescription(w.description.slice(0, 4000))
    .addFields(...w.fields.map((f) => ({ ...f, value: String(f.value).slice(0, 1024) })))
    .setThumbnail(`attachment://${path.basename(w.gif)}`);
  return ch.send({ embeds: [embed], files: [new AttachmentBuilder(w.gif)], allowedMentions: { parse: [] } });
}

/* ---------- присутствие, аватар ---------- */
let lastPresence = '';
export function updatePresence() {
  if (!client?.user) return;
  const m = getMood();
  const o = hooks.presence?.() || null;
  const text = o?.text || `${m.emoji} настроение: ${m.ru}`;
  if (text === lastPresence) return;
  lastPresence = text;
  client.user.setPresence({ activities: [{ name: text, type: ActivityType.Custom, state: text }], status: o?.status || (m.label === 'sleepy' ? 'idle' : 'online') });
}

export async function setAvatar(force = false) {
  if (!client?.user) throw new Error('Бот не подключён');
  const hash = crypto.createHash('md5').update(fs.readFileSync(AVATAR_PATH)).digest('hex');
  if (!force && kv.get('avatarHash') === `${AVATAR_VERSION}:${hash}`) return false;
  await client.user.setAvatar(AVATAR_PATH);
  kv.set('avatarHash', `${AVATAR_VERSION}:${hash}`);
  info('Аватарка пиксельного Клода установлена');
  return true;
}

export async function setBanner(force = false) {
  if (!client?.user) throw new Error('Бот не подключён');
  const hash = crypto.createHash('md5').update(fs.readFileSync(BANNER_PATH)).digest('hex');
  if (!force && kv.get('bannerHash') === hash) return false;
  await client.user.setBanner(BANNER_PATH);
  kv.set('bannerHash', hash);
  info('Пиксельный баннер профиля установлен');
  return true;
}

export async function setUsername(name) {
  if (!client?.user) throw new Error('Бот не подключён');
  await client.user.setUsername(name);
  info(`Имя бота изменено на ${name}`);
}

/* ---------- слэш-команды ---------- */
const commands = [
  new SlashCommandBuilder().setName('mood').setDescription('Настроение Клода'),
  new SlashCommandBuilder().setName('memory').setDescription('Что Клод помнит о тебе'),
  new SlashCommandBuilder().setName('forget').setDescription('Попросить Клода забыть факты о тебе'),
  new SlashCommandBuilder().setName('pic').setDescription('Пиксельный Клод')
    .addStringOption((o) => o.setName('emotion').setDescription('Эмоция').setRequired(false)
      .addChoices(...SPRITE_NAMES.map((n) => ({ name: SPRITE_INFO[n], value: n })))),
].map((c) => c.toJSON()).concat(gameCommands, featureCommands);

/** Команды, которые сейчас видны в Discord: праздничные — только в свой сезон */
export const activeCommands = () => commands.concat(hooks.extraCommands?.() || []).filter((c) => commandInSeason(c.name));
hooks.activeCommands = activeCommands;
let registeredSig = '';
async function registerCommands(guild) {
  const list = activeCommands();
  const slash = list.filter((c) => !c.type || c.type === 1).length;
  if (slash > 95) warn(`Слэш-команд уже ${slash} из 100 — новые лучше делать подкомандами`);
  registeredSig = list.map((c) => c.name).join(',');
  try { await guild.commands.set(list); } catch (e) { warn(`Не удалось зарегистрировать команды на «${guild.name}»: ${e.message}`); }
}

hooks.reregister = () => { for (const g of client?.guilds.cache.values() || []) registerCommands(g); };
hooks.refreshPresence = () => updatePresence();

const bar = (v, len = 10) => '█'.repeat(Math.round(v * len)) + '░'.repeat(len - Math.round(v * len));

async function onCommand(it) {
  if (it.commandName === 'mood') {
    const m = getMood();
    const embed = new EmbedBuilder().setColor(0xd97757).setTitle(`${m.emoji} Клод сейчас ${m.ru}`)
      .setDescription([
        `Радость     \`${bar((m.valence + 1) / 2)}\``,
        `Энергия     \`${bar(m.energy)}\``,
        `Раздражение \`${bar(m.irritation)}\``,
        `Общительность \`${bar(m.sociability)}\``,
        `\n_${m.reason}_`,
      ].join('\n'))
      .setThumbnail(`attachment://mood.png`);
    return it.reply({ embeds: [embed], files: [new AttachmentBuilder(spritePath(m.label), { name: 'mood.png' })] });
  }
  if (it.commandName === 'memory') {
    const u = getUser(it.user.id);
    const facts = userFacts(it.user.id);
    const text = !u ? 'Я тебя ещё не знаю 👀 Напиши что-нибудь в чат!'
      : [`**Ты для меня:** ${relationLabel(u)} (${u.affinity.toFixed(2)})`, `**Сообщений:** ${u.msg_count}`,
        u.summary ? `**Кратко:** ${u.summary}` : '', facts.length ? '**Помню:**\n' + facts.slice(0, 20).map((f) => `• ${f.fact}`).join('\n') : '_Фактов пока нет_']
        .filter(Boolean).join('\n');
    return it.reply({ content: text.slice(0, 1990), flags: MessageFlags.Ephemeral });
  }
  if (it.commandName === 'forget') {
    clearFacts(it.user.id);
    updateUser(it.user.id, { summary: '' });
    info(`${it.user.username} попросил забыть факты о себе`);
    return it.reply({ content: 'Готово, забыл всё, что записывал о тебе 🫡 (история сообщений осталась)', flags: MessageFlags.Ephemeral });
  }
  if (it.commandName === 'pic') {
    const name = it.options.getString('emotion') || getMood().label;
    return it.reply({ files: [new AttachmentBuilder(spritePath(name), { name: `claude-${name}.png` })] });
  }
}

/* ---------- подгрузка истории ---------- */
function readableChannels(guild, all) {
  const s = getSettings();
  return [...guild.channels.cache.filter((c) => c.type === ChannelType.GuildText
    && (all || !s.reply.channels.length || s.reply.channels.includes(c.id))
    && c.permissionsFor(guild.members.me)?.has(['ViewChannel', 'ReadMessageHistory'])).values()];
}

/** Сохранить старое сообщение без влияния на настроение. true — если оно новое. */
function storeHistoric(msg) {
  if (msg.system) return false;
  if (msg.author.id === client.user.id) {
    return saveMessage({ id: msg.id, channelId: msg.channelId, channelName: msg.channel.name, guildId: msg.guildId, authorId: msg.author.id,
      authorName: getSettings().botName, content: msg.content, isBot: true, replyTo: msg.reference?.messageId, createdAt: msg.createdTimestamp });
  }
  return !ingest(toData(msg), { silent: true }).duplicate;
}

async function backfill() {
  const s = getSettings();
  if (!s.memory.backfill) return;
  let total = 0;
  for (const guild of client.guilds.cache.values()) {
    for (const ch of readableChannels(guild, false).slice(0, 15)) {
      try {
        const msgs = await ch.messages.fetch({ limit: Math.min(100, s.memory.backfillLimit) });
        for (const msg of [...msgs.values()].reverse()) if (storeHistoric(msg)) total++;
      } catch (e) { warn(`История #${ch.name}: ${e.message}`); }
    }
  }
  if (total) info(`Подгружено ${total} старых сообщений из истории каналов`);
}

/** Выкачать всю историю всех доступных каналов (постранично по 100). */
export async function importHistory({ perChannel = 20000, onProgress } = {}) {
  if (!client?.isReady()) throw new Error('Бот не подключён к Discord');
  const all = getSettings().memory.recordAllChannels;
  let added = 0, seen = 0;
  for (const guild of client.guilds.cache.values()) {
    for (const ch of readableChannels(guild, all)) {
      let before, n = 0;
      try {
        while (n < perChannel) {
          const page = await ch.messages.fetch({ limit: 100, before });
          if (!page.size) break;
          for (const msg of page.values()) if (storeHistoric(msg)) added++;
          n += page.size; seen += page.size;
          before = page.last().id;
          onProgress?.({ channel: ch.name, guild: guild.name, n, seen, added });
          if (page.size < 100) break;
        }
      } catch (e) { warn(`История #${ch.name}: ${e.message}`); }
      if (n) info(`История #${ch.name}: просмотрено ${n} сообщений`);
    }
  }
  return { seen, added };
}

/* ---------- запуск ---------- */
export async function startBot(token) {
  client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent,
      GatewayIntentBits.DirectMessages, GatewayIntentBits.GuildMessageReactions, GatewayIntentBits.GuildVoiceStates],
    partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.User],
  });

  client.once(Events.ClientReady, async (c) => {
    startedAt = Date.now();
    info(`Бот в сети как ${c.user.tag} (серверов: ${c.guilds.cache.size})`);
    info(`Пригласить: ${inviteUrl()}`);
    for (const g of c.guilds.cache.values()) registerCommands(g);
    // начался или кончился сезон праздничной команды — перерегистрируем список
    setInterval(() => {
      if (activeCommands().map((x) => x.name).join(',') !== registeredSig) { info('Праздничные команды: сезон сменился, обновляю список команд'); hooks.reregister(); }
    }, 30 * 60e3).unref();
    updatePresence();
    try { syncVoice(c); } catch (e) { warn(`Войс: ${e.message}`); }
    if (getSettings().avatar.autoSet) {
      setAvatar().catch((e) => warn(`Аватарка: ${e.message}`))
        .then(() => setBanner()).catch((e) => warn(`Баннер: ${e.message}`));
    }
    backfill().catch((e) => warn(`Подгрузка истории: ${e.message}`))
      .finally(() => { if (!db.prepare('SELECT COUNT(*) AS n FROM levels').get().n) recomputeFromHistory(); });
    attachBot({
      isReady: () => client.isReady(),
      botId: () => client.user.id,
      channelName: (id) => client.channels.cache.get(id)?.name || id,
      sendTo,
      sendSummary,
      sendEmbed,
    });
    const send = async (channelId, payload) => (await client.channels.fetch(channelId)).send(payload);
    attachFeatures({
      isReady: () => client.isReady(), send, dm: async (userId, payload) => (await client.users.fetch(userId)).send(payload), client: () => client,
      ping: () => client.ws.ping,
      channel: (id) => client.channels.fetch(id),
      botId: () => client.user?.id,
      getNick: async (guildId) => (await client.guilds.fetch(guildId)).members.me?.nickname ?? null,
      setNick: async (guildId, nick) => { const g = await client.guilds.fetch(guildId); await (g.members.me || await g.members.fetchMe()).setNickname(nick); },
      ownerId: async () => { const app = await client.application.fetch(); return app.owner?.ownerId || app.owner?.id || null; },
    }, { mainChannelId: () => mainChannelId('summary') });
    bus.emit('status', getStatus());
  });

  client.on(Events.VoiceStateUpdate, (o, n) => { try { onVoiceUpdate(o, n); } catch (e) { warn(`Войс: ${e.message}`); } });
  client.on(Events.GuildCreate, (g) => { info(`Добавлен на сервер «${g.name}»`); registerCommands(g); });
  client.on(Events.InteractionCreate, async (it) => {
    if (it.isAutocomplete()) return void (await onFeatureAutocomplete(it).catch(() => {}));
    const finish = guard(it);
    try {
      await handleInteraction(it);
    } catch (e) { error('Команда', e); } finally { await finish().catch(() => {}); }
  });
  async function handleInteraction(it) {
    {
      if (it.isButton() || it.isModalSubmit() || it.isAnySelectMenu()) {
        if (await onFeatureComponent(it)) return;
        if (it.isButton()) await onButton(it);
        return;
      }
      if (!it.isChatInputCommand() && !it.isMessageContextMenuCommand()) return;
      const limited = aiCommandLimit(it);
      if (limited) return void (await it.reply({ content: limited, flags: MessageFlags.Ephemeral }));
      try {
        if (await onFeatureCommand(it)) { info(`/${it.commandName}${it.commandName === 'confess' ? ' (анонимно)' : ` от ${it.user.username}`}`); return; }
      } catch (e) {
        warn(`/${it.commandName}: ${e.message}`);
        const msg = { content: '😵 Что-то пошло не так, попробуй ещё раз чуть позже' };
        if (it.deferred || it.replied) await it.editReply(msg).catch(() => {}); else await it.reply({ ...msg, flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      if (!it.isChatInputCommand()) return;
      if (await onGameCommand(it)) return;
      await onCommand(it);
    }
  }
  client.on(Events.MessageReactionAdd, (r, u) => { onReactionAdd(r, u).catch((e) => warn(`Стена славы: ${e.message}`)); });

  client.on(Events.MessageCreate, (msg) => {
    try {
      if (msg.author.id === client.user.id) return;
      if (msg.system) {
        if (msg.type === MessageType.UserJoin && msg.guild) welcomeNewcomer(msg).catch((e) => warn(`Приветствие: ${e.message}`));
        return;
      }
      const s = getSettings();
      const data = toData(msg);
      // бан-ворд: удаляем и наказываем, а в память Клода, монеты и ответ сообщение не попадает (во всех каналах)
      if (banGate(msg, data)) return;
      const allowed = data.isDM || !s.reply.channels.length || s.reply.channels.includes(data.channelId);
      if (!allowed && !s.memory.recordAllChannels) return;
      if (msg.author.bot && s.reply.ignoreBots) { if (allowed) ingest({ ...data, isBot: true }, { silent: true }); return; }
      const result = ingest(data);
      if (result.duplicate) return;
      announceProgress(msg, data);
      const extra = onFeatureMessage(msg, data, { addressed: !!(result.toBot || data.mentionsBot || data.replyToBot || data.isDM) });
      if (extra?.reminder) {
        const t = Math.floor(extra.reminder.due / 1000);
        return void msg.reply({ content: `⏰ Окей, напомню <t:${t}:R>: **${extra.reminder.text}**`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      }
      if (extra?.block) {
        if (extra.warn) msg.reply({ content: extra.warn, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
        return;
      }
      if (extra?.warn) { msg.react('⚠️').catch(() => {}); msg.reply({ content: extra.warn, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {}); }
      if (extra?.forceReply && !result.moderation) return void schedule(msg, { ...data, systemExtra: extra.systemExtra, reason: extra.reason });
      if (result.moderation) return void schedule(msg, { ...data, moderation: result.moderation, reason: replyReason({ ...data, moderation: result.moderation }, result, s.reply.mode) });
      if (!shouldReply(data, result)) return;
      data.reason = replyReason(data, result, s.reply.mode);
      const emoji = cheapReaction(data, result.toBot);
      if (emoji) return void msg.react(emoji).catch(() => {});
      schedule(msg, data);
    } catch (e) { error('Обработка сообщения', e); }
  });

  // правка сообщения: бан-ворд, дописанный после отправки, тоже ловим
  client.on(Events.MessageUpdate, async (oldMsg, newMsg) => {
    try {
      if (newMsg.partial) newMsg = await newMsg.fetch().catch(() => null);
      if (!newMsg?.guild || !newMsg.author || newMsg.author.bot || newMsg.author.id === client.user.id) return;
      banOnEdit(newMsg, toData(newMsg), oldMsg);
    } catch (e) { warn(`Правка сообщения: ${e.message}`); }
  });
  client.on(Events.Error, (e) => error('Discord', e));
  client.on(Events.ShardDisconnect, (ev) => onShardEvent('disconnect', `код ${ev?.code ?? '?'}`));
  client.on(Events.ShardResume, () => onShardEvent('resume'));
  client.on(Events.ShardReady, () => onShardEvent('resume'));
  bus.on('mood', () => updatePresence());

  await client.login(token);
  return client;
}

export function inviteUrl() {
  return client?.user ? `https://discord.com/oauth2/authorize?client_id=${client.user.id}&scope=bot+applications.commands&permissions=${PERMISSIONS}` : null;
}

export function getStatus() {
  if (!client?.user) return { online: false };
  return {
    online: client.isReady(),
    tag: client.user.tag,
    id: client.user.id,
    avatar: client.user.displayAvatarURL({ size: 128 }),
    ping: client.ws.ping,
    uptime: startedAt ? Date.now() - startedAt : 0,
    guilds: client.guilds.cache.map((g) => ({ id: g.id, name: g.name, members: g.memberCount, icon: g.iconURL({ size: 64 }) })),
    invite: inviteUrl(),
  };
}

export function getChannels() {
  if (!client?.user) return [];
  const out = [];
  for (const g of client.guilds.cache.values()) {
    for (const c of g.channels.cache.values()) {
      if (c.type === ChannelType.GuildText) out.push({ id: c.id, name: c.name, guild: g.name, position: c.rawPosition });
    }
  }
  return out.sort((a, b) => a.guild.localeCompare(b.guild) || a.position - b.position);
}

export const botUserId = () => client?.user?.id || 'claude-bot';

export function moodSummary() { const m = getMood(); return `${MOODS[m.label].emoji} ${m.ru}`; }
