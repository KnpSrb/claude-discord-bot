/**
 * Сообщество: дни рождения, стена славы ⭐, цитаты, рисунки.
 */
import {
  SlashCommandBuilder, ContextMenuCommandBuilder, ApplicationCommandType, EmbedBuilder, AttachmentBuilder, MessageFlags, ChannelType,
} from 'discord.js';
import { modGif } from './modgifs.js';
import { db, getUser, kv, userFacts } from './db.js';
import { getSettings } from './settings.js';
import { chat } from './ai.js';
import { local, MONTHS_GEN } from './time.js';
import { drawPixelArt, renderArt, renderQuote, renderBirthday } from './art.js';
import { addCoins } from './economy.js';
import { info, warn } from './logger.js';

db.exec(`
CREATE TABLE IF NOT EXISTS birthdays (user_id TEXT PRIMARY KEY, day INTEGER, month INTEGER, year INTEGER, source TEXT, set_at INTEGER);
CREATE TABLE IF NOT EXISTS starboard (msg_id TEXT PRIMARY KEY, channel_id TEXT, guild_id TEXT, author_id TEXT, content TEXT, stars INTEGER, posted_id TEXT, posted_channel TEXT, ts INTEGER);
`);

/* =================== дни рождения =================== */
const MONTH_RE = MONTHS_GEN.map((m) => m.slice(0, 3)).join('|');
const monthOf = (s) => {
  if (/^\d+$/.test(s)) return Number(s);
  const i = MONTHS_GEN.findIndex((m) => s.toLowerCase().startsWith(m.slice(0, 3)));
  return i >= 0 ? i + 1 : 0;
};
const validDate = (d, m) => m >= 1 && m <= 12 && d >= 1 && d <= [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

/** Найти дату рождения в тексте («у меня др 12 марта», «я родился 03.05.2009») */
export function parseBirthday(text = '') {
  const t = text.toLowerCase().replace(/ё/g, 'е');
  if (!/(день рождени|днюх|днюш|(^|[^а-я])др([^а-я]|$)|родил|родилась|bday|birthday)/.test(t)) return null;
  if (!/(у меня|мой|моя|я родил|я родилась|my )/.test(t)) return null;
  let m = t.match(new RegExp(`(\\d{1,2})\\s*(?:-?го\\s+)?(${MONTH_RE})[а-я]*(?:\\s+(\\d{4}))?`));
  if (m) { const d = Number(m[1]), mo = monthOf(m[2]); if (validDate(d, mo)) return { day: d, month: mo, year: m[3] ? Number(m[3]) : null }; }
  m = t.match(/(\d{1,2})[./](\d{1,2})(?:[./](\d{4}|\d{2}))?/);
  if (m) {
    const d = Number(m[1]), mo = Number(m[2]);
    let y = m[3] ? Number(m[3]) : null;
    if (y && y < 100) y += y > 30 ? 1900 : 2000;
    if (validDate(d, mo)) return { day: d, month: mo, year: y };
  }
  return null;
}

export function setBirthday(userId, { day, month, year = null }, source = 'manual') {
  db.prepare(`INSERT INTO birthdays (user_id, day, month, year, source, set_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET day = excluded.day, month = excluded.month, year = excluded.year, source = excluded.source, set_at = excluded.set_at`)
    .run(userId, day, month, year, source, Date.now());
}
export const getBirthday = (userId) => db.prepare('SELECT * FROM birthdays WHERE user_id = ?').get(userId);
export const allBirthdays = () => db.prepare(`SELECT b.*, u.display_name FROM birthdays b LEFT JOIN users u ON u.id = b.user_id ORDER BY month, day`).all();

/** Из сообщения: если человек сам сказал свою дату — запомнить (только если ещё не знаем) */
export function birthdayFromMessage(data) {
  if (getSettings().birthdays?.enabled === false || getBirthday(data.authorId)) return false;
  const b = parseBirthday(data.content);
  if (!b) return false;
  setBirthday(data.authorId, b, 'chat');
  info(`🎂 Запомнил день рождения ${data.authorName}: ${b.day} ${MONTHS_GEN[b.month - 1]}`);
  return true;
}

/** Разово: поискать даты в уже собранных фактах */
export function birthdaysFromFacts() {
  const rows = db.prepare("SELECT user_id, fact FROM facts WHERE fact LIKE '%рожд%' OR fact LIKE '%др %' OR fact LIKE '%днюх%'").all();
  let n = 0;
  for (const r of rows) {
    if (getBirthday(r.user_id)) continue;
    const b = parseBirthday(`у меня ${r.fact}`);
    if (b) { setBirthday(r.user_id, b, 'facts'); n++; }
  }
  if (n) info(`🎂 Нашёл в фактах дней рождения: ${n}`);
}

const fmtBday = (b) => `${b.day} ${MONTHS_GEN[b.month - 1]}${b.year ? ` ${b.year}` : ''}`;
function daysUntil(b) {
  const { y, m, d } = local();
  const today = Date.UTC(y, m - 1, d);
  let next = Date.UTC(y, b.month - 1, b.day);
  if (next < today) next = Date.UTC(y + 1, b.month - 1, b.day);
  return Math.round((next - today) / 864e5);
}

async function birthdayCmd(it) {
  const sub = it.options.getSubcommand();
  if (sub === 'set') {
    const day = it.options.getInteger('день'), month = it.options.getInteger('месяц'), year = it.options.getInteger('год');
    if (!validDate(day, month)) return it.reply({ content: 'Такой даты не бывает 🤔', flags: MessageFlags.Ephemeral });
    setBirthday(it.user.id, { day, month, year }, 'manual');
    return it.reply({ content: `🎂 Запомнил: **${fmtBday({ day, month, year })}**. В этот день я тебя поздравлю!`, flags: MessageFlags.Ephemeral });
  }
  if (sub === 'remove') {
    db.prepare('DELETE FROM birthdays WHERE user_id = ?').run(it.user.id);
    return it.reply({ content: 'Удалил твой день рождения из памяти 🫡', flags: MessageFlags.Ephemeral });
  }
  const list = allBirthdays().map((b) => ({ ...b, left: daysUntil(b) })).sort((a, b) => a.left - b.left);
  const embed = new EmbedBuilder().setColor(0xff7eb6).setTitle('🎂 Дни рождения')
    .setDescription(list.map((b) => `${b.left === 0 ? '🎉' : b.left <= 7 ? '🔜' : '📅'} **${b.display_name || '?'}** — ${b.day} ${MONTHS_GEN[b.month - 1]}${b.left === 0 ? ' — **сегодня!**' : ` · через ${b.left} дн.`}`).join('\n').slice(0, 4000)
      || 'Пока никого. Добавь свой: `/birthday set`, или просто скажи в чате «у меня др 12 марта».');
  return it.reply({ embeds: [embed], allowedMentions: { parse: [] } });
}

/** Раз в день: поздравить именинников и напомнить о завтрашних */
export async function birthdayTick(bot, mainChannelId) {
  const s = getSettings().birthdays || {};
  if (s.enabled === false || !bot?.isReady()) return;
  const now = local();
  if (now.h < (s.hour ?? 10) || kv.get('bdayDay') === now.key) return;
  kv.set('bdayDay', now.key);
  const ch = s.channelId || mainChannelId();
  if (!ch) return;
  const tomorrow = local(Date.now() + 864e5);
  for (const b of allBirthdays()) {
    if (getUser(b.user_id)?.ignored) continue;
    const name = b.display_name || 'друг';
    if (b.day === now.d && b.month === now.m) {
      const age = b.year ? now.y - b.year : null;
      let text = `🎉 Сегодня день рождения у <@${b.user_id}>! С днём рождения! 🎂`;
      try {
        const facts = userFacts(b.user_id).slice(0, 8).map((f) => f.fact);
        const res = await chat([
          { role: 'system', content: `${getSettings().persona}\n\nСегодня день рождения у твоего друга с сервера. Напиши тёплое, весёлое и личное поздравление в 2–4 предложения, опираясь на то, что о нём знаешь. Без пафоса и банальностей.` },
          { role: 'user', content: `Имя: ${name}${age ? `, исполняется ${age}` : ''}\nЧто знаешь: ${facts.join('; ') || '—'}` },
        ], { maxTokens: 300, temperature: 1, timeoutMs: 30000, deadlineMs: 60000 });
        const t = res.text.replace(/\[\[[^\]]*\]\]/g, '').trim();
        if (t) text = `🎉 <@${b.user_id}>, ${t}`;
      } catch { /* запасной текст */ }
      const gift = s.gift ?? 200;
      addCoins(b.user_id, gift, 'день рождения');
      await bot.send(ch, {
        content: `${text}\n\n🎁 Подарок от Клода: **${gift}** 🪙`,
        files: [new AttachmentBuilder(renderBirthday(name, age && age > 0 && age < 120 ? age : null), { name: 'birthday.png' }), ...modGif('birthday', { sub: name })],
        allowedMentions: { users: [b.user_id] },
      }).catch((e) => warn(`ДР: ${e.message}`));
      info(`🎂 Поздравил ${name} с днём рождения`);
    } else if (s.remind !== false && b.day === tomorrow.d && b.month === tomorrow.m) {
      await bot.send(ch, { content: `🤫 Тсс! Завтра день рождения у **${name}** — не забудьте поздравить! 🎂`, allowedMentions: { parse: [] } }).catch(() => {});
    }
  }
}

/* =================== стена славы ⭐ =================== */
const sb = () => ({ enabled: true, emoji: '⭐', threshold: 3, channelId: '', ...(getSettings().starboard || {}) });
const isStar = (r) => [sb().emoji, '⭐', '🌟'].includes(r.emoji.name);

async function starChannel(guild) {
  const id = sb().channelId;
  if (id) return guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null);
  let ch = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && /стена-славы|starboard|hall-of-fame|зал-славы/i.test(c.name));
  if (ch) return ch;
  ch = await guild.channels.create({ name: 'стена-славы', type: ChannelType.GuildText, topic: '⭐ Лучшие сообщения сервера — 3 звезды, и сообщение попадает сюда' }).catch(() => null);
  if (ch) info(`Создал канал #${ch.name} для стены славы`);
  return ch;
}

function starEmbed(msg, stars) {
  const img = [...msg.attachments.values()].find((a) => a.contentType?.startsWith('image/') || /\.(png|jpe?g|gif|webp)$/i.test(a.name || ''));
  const e = new EmbedBuilder().setColor(0xffd34d)
    .setAuthor({ name: msg.member?.displayName || msg.author.username, iconURL: msg.author.displayAvatarURL({ size: 64 }) })
    .setDescription(`${(msg.content || '').slice(0, 3800) || '*[вложение]*'}\n\n[→ к сообщению](${msg.url})`)
    .setFooter({ text: `⭐ ${stars} · #${msg.channel.name}` }).setTimestamp(msg.createdTimestamp);
  if (img) e.setImage(img.url);
  return e;
}

export async function onReactionAdd(reaction, user) {
  const s = sb();
  if (!s.enabled || user.bot) return;
  if (reaction.partial) await reaction.fetch().catch(() => null);
  if (!isStar(reaction)) return;
  const msg = reaction.message.partial ? await reaction.message.fetch().catch(() => null) : reaction.message;
  if (!msg?.guild || msg.author?.bot) return;
  const stars = msg.reactions.cache.filter((r) => isStar(r)).reduce((a, r) => a + r.count - (r.users.cache.has(msg.author.id) ? 1 : 0), 0);
  const row = db.prepare('SELECT * FROM starboard WHERE msg_id = ?').get(msg.id);
  if (row) {
    if (stars > row.stars) {
      db.prepare('UPDATE starboard SET stars = ? WHERE msg_id = ?').run(stars, msg.id);
      if (row.posted_id && row.posted_channel) {
        const ch = msg.guild.channels.cache.get(row.posted_channel);
        const pm = ch && await ch.messages.fetch(row.posted_id).catch(() => null);
        if (pm && pm.author.id === msg.client.user.id && pm.embeds.length) await pm.edit({ embeds: [starEmbed(msg, stars)] }).catch(() => {});
      }
    }
    return;
  }
  if (stars < s.threshold) return;
  db.prepare('INSERT OR IGNORE INTO starboard (msg_id, channel_id, guild_id, author_id, content, stars, ts) VALUES (?,?,?,?,?,?,?)')
    .run(msg.id, msg.channelId, msg.guildId, msg.author.id, msg.content || '', stars, msg.createdTimestamp);
  addCoins(msg.author.id, 25, 'стена славы');
  const ch = await starChannel(msg.guild);
  let posted = null;
  if (ch && ch.id !== msg.channelId) posted = await ch.send({ content: `⭐ **${msg.member?.displayName || msg.author.username}** попадает на стену славы! (+25 🪙)`, embeds: [starEmbed(msg, stars)], allowedMentions: { parse: [] } }).catch(() => null);
  if (!posted) posted = await msg.reply({ content: `⭐ Это сообщение попало на **стену славы**! (+25 🪙 автору)`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => null);
  if (posted) db.prepare('UPDATE starboard SET posted_id = ?, posted_channel = ? WHERE msg_id = ?').run(posted.id, posted.channelId, msg.id);
  info(`⭐ На стену славы: ${msg.author.username} (${stars} звёзд)`);
}

/* =================== команды =================== */
export const communityCommands = [
  new SlashCommandBuilder().setName('birthday').setDescription('Дни рождения')
    .addSubcommand((s) => s.setName('set').setDescription('Указать свой день рождения')
      .addIntegerOption((o) => o.setName('день').setDescription('День').setMinValue(1).setMaxValue(31).setRequired(true))
      .addIntegerOption((o) => o.setName('месяц').setDescription('Месяц (1–12)').setMinValue(1).setMaxValue(12).setRequired(true))
      .addIntegerOption((o) => o.setName('год').setDescription('Год (необязательно)').setMinValue(1950).setMaxValue(2025).setRequired(false)))
    .addSubcommand((s) => s.setName('list').setDescription('Ближайшие дни рождения'))
    .addSubcommand((s) => s.setName('remove').setDescription('Убрать свой день рождения')),
  new SlashCommandBuilder().setName('draw').setDescription('Клод рисует пиксель-арт по описанию')
    .addStringOption((o) => o.setName('что').setDescription('Что нарисовать').setRequired(true).setMaxLength(120)),
  new SlashCommandBuilder().setName('quote').setDescription('Пиксельная цитата: случайное или последнее сообщение человека')
    .addUserOption((o) => o.setName('кто').setDescription('Чья цитата').setRequired(true))
    .addBooleanOption((o) => o.setName('последнее').setDescription('Последнее сообщение вместо случайного').setRequired(false)),
  new SlashCommandBuilder().setName('fame').setDescription('Стена славы: лучшие сообщения по звёздам ⭐'),
  new ContextMenuCommandBuilder().setName('Цитата Клода').setType(ApplicationCommandType.Message),
].map((c) => c.toJSON());

const drawCooldown = new Map();
async function draw(it) {
  const what = it.options.getString('что');
  const left = (drawCooldown.get(it.user.id) || 0) + 20000 - Date.now();
  if (left > 0) return it.reply({ content: `Кисточка сохнет 🖌️ Подожди ${Math.ceil(left / 1000)} с`, flags: MessageFlags.Ephemeral });
  drawCooldown.set(it.user.id, Date.now());
  await it.deferReply();
  const art = await drawPixelArt(what);
  const png = renderArt(art, what, it.member?.displayName || it.user.username);
  await it.editReply({ content: `🎨 **${art.title || what}**`, files: [new AttachmentBuilder(png, { name: 'claude-art.png' })] });
}

function quotePng(text, authorName, ts) {
  return new AttachmentBuilder(renderQuote({ text, author: authorName, ts }), { name: 'quote.png' });
}

async function quote(it) {
  const u = it.options.getUser('кто');
  const last = it.options.getBoolean('последнее');
  const row = last
    ? db.prepare(`SELECT content, created_at, author_name FROM messages WHERE author_id = ? AND is_bot = 0 AND length(content) >= 3
        AND content NOT LIKE '%[вложение:%' ORDER BY created_at DESC LIMIT 1`).get(u.id)
    : db.prepare(`SELECT m.content, m.created_at, m.author_name FROM messages m LEFT JOIN starboard s ON s.msg_id = m.id
        WHERE m.author_id = ? AND m.is_bot = 0 AND length(m.content) BETWEEN 20 AND 220 AND m.content NOT LIKE '%http%' AND m.content NOT LIKE '%[вложение:%'
        ORDER BY (s.stars IS NOT NULL) DESC, RANDOM() LIMIT 1`).get(u.id);
  if (!row) return it.reply({ content: 'Не нашёл подходящих сообщений 🤔', flags: MessageFlags.Ephemeral });
  const name = getUser(u.id)?.display_name || row.author_name;
  await it.reply({ files: [quotePng(row.content, name, row.created_at)] });
}

async function quoteMenu(it) {
  const m = it.targetMessage;
  if (!m.content?.trim()) return it.reply({ content: 'В этом сообщении нет текста для цитаты', flags: MessageFlags.Ephemeral });
  await it.reply({ content: `🖼️ ${it.member?.displayName || it.user.username} увековечил цитату`, files: [quotePng(m.content, m.member?.displayName || m.author.globalName || m.author.username, m.createdTimestamp)], allowedMentions: { parse: [] } });
}

async function fame(it) {
  const rows = db.prepare('SELECT s.*, u.display_name FROM starboard s LEFT JOIN users u ON u.id = s.author_id ORDER BY s.stars DESC, s.ts DESC LIMIT 10').all();
  const top = db.prepare('SELECT author_id, COUNT(*) AS n, SUM(stars) AS st FROM starboard GROUP BY author_id ORDER BY st DESC LIMIT 5').all();
  const embed = new EmbedBuilder().setColor(0xffd34d).setTitle('⭐ Стена славы')
    .setDescription(rows.map((r, i) => `**${i + 1}.** ⭐${r.stars} **${r.display_name || '?'}**: ${(r.content || '[вложение]').slice(0, 120)} — [ссылка](https://discord.com/channels/${r.guild_id}/${r.channel_id}/${r.msg_id})`).join('\n').slice(0, 4000)
      || `Пока пусто. Ставьте ${sb().emoji} на лучшие сообщения — от ${sb().threshold} звёзд они попадают сюда!`);
  if (top.length) embed.addFields({ name: '🏆 Звёзды сервера', value: top.map((t, i) => `${i + 1}. ${getUser(t.author_id)?.display_name || '?'} — ⭐${t.st} (${t.n} сообщ.)`).join('\n') });
  await it.reply({ embeds: [embed], allowedMentions: { parse: [] } });
}

export async function onCommunityCommand(it) {
  if (it.isMessageContextMenuCommand?.() && it.commandName === 'Цитата Клода') { await quoteMenu(it); return true; }
  const fn = { birthday: birthdayCmd, draw, quote, fame }[it.commandName];
  if (!fn) return false;
  await fn(it);
  return true;
}
