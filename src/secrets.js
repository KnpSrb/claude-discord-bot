/**
 * 🤫 Секретные функции (владельцу не рассказываем — пусть находят сами):
 *  1. /santa — Тайный Санта: запись, жеребьёвка 15 декабря, Клод в личке говорит, кому дарить, и подсказывает идеи.
 *  2. /capsule — капсула времени: послание в будущее, Клод откроет его в чате в нужный день.
 *  3. /diary — личный дневник Клода: каждый вечер он пишет пару строк о прошедшем дне.
 *  4. /wyr — «Что бы ты выбрал?»: дилемма по мотивам сервера, голосование кнопками, Клод тоже выбирает.
 *  5. Секретные ачивки: 3:33 ночи, признание Клоду, код Конами, в свой ДР, 1000 монет, 5 дуэлей, слово дня с 1 попытки, 20 «спасибо».
 */
import {
  SlashCommandBuilder, EmbedBuilder, MessageFlags, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder,
} from 'discord.js';
import { db, getUser, kv, userFacts } from './db.js';
import { getSettings } from './settings.js';
import { chat } from './ai.js';
import { getMood, moodPrompt } from './mood.js';
import { local, localDayStart, MONTHS_GEN, fmtDate, hash } from './time.js';
import { topWords } from './social.js';
import { counter, bump, ACHIEVEMENTS, badgePath } from './levels.js';
import { wallet, addCoins } from './economy.js';
import { getBirthday } from './community.js';
import { spriteGifPath } from './sprites.js';
import { info, warn } from './logger.js';
import { hooks } from './hooks.js';

db.exec(`
CREATE TABLE IF NOT EXISTS santa (year INTEGER, user_id TEXT, wish TEXT, target TEXT, joined INTEGER, PRIMARY KEY (year, user_id));
CREATE TABLE IF NOT EXISTS capsules (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, channel_id TEXT, text TEXT, created INTEGER, open_at INTEGER, opened INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS diary (day TEXT PRIMARY KEY, text TEXT, mood TEXT, msgs INTEGER, ts INTEGER);
`);

const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const strip = (t) => String(t || '').replace(/\[\[[^\]]*\]\]/g, '').trim();

export const secretCommands = [
  new SlashCommandBuilder().setName('santa').setDescription('🎅 Тайный Санта сервера')
    .addSubcommand((s) => s.setName('join').setDescription('Участвовать').addStringOption((o) => o.setName('пожелание').setDescription('Что хотел бы получить (подсказка Санте)').setRequired(false).setMaxLength(200)))
    .addSubcommand((s) => s.setName('leave').setDescription('Выйти (до жеребьёвки)'))
    .addSubcommand((s) => s.setName('status').setDescription('Кто участвует и когда жеребьёвка'))
    .addSubcommand((s) => s.setName('who').setDescription('Кому я дарю (видно только тебе)')),
  new SlashCommandBuilder().setName('capsule').setDescription('📦 Капсула времени: послание в будущее')
    .addStringOption((o) => o.setName('текст').setDescription('Что написать будущим нам').setRequired(true).setMaxLength(1000))
    .addStringOption((o) => o.setName('когда').setDescription('новый год · 1 месяц · 6 месяцев · 1 год · или дата 01.06.2027').setRequired(false)),
  new SlashCommandBuilder().setName('diary').setDescription('📔 Личный дневник Клода')
    .addIntegerOption((o) => o.setName('дней_назад').setDescription('0 — последняя запись').setMinValue(0).setMaxValue(60).setRequired(false)),
  new SlashCommandBuilder().setName('wyr').setDescription('🤔 Что бы ты выбрал? Дилемма от Клода'),
].map((c) => c.toJSON());

/* =================== 1. Тайный Санта =================== */
const DRAW_DAY = 15;
function santaYear() { const { y, m } = local(); return m === 1 ? y - 1 : y; }
const santaRows = (y) => db.prepare('SELECT * FROM santa WHERE year = ? ORDER BY joined').all(y);

async function santa(it) {
  const sub = it.options.getSubcommand();
  const y = santaYear();
  const rows = santaRows(y);
  const drawn = rows.some((r) => r.target);
  if (sub === 'join') {
    if (drawn) return it.reply({ content: 'Жеребьёвка уже прошла 🎅 В следующем году!', flags: MessageFlags.Ephemeral });
    const wish = it.options.getString('пожелание') || '';
    db.prepare(`INSERT INTO santa (year, user_id, wish, joined) VALUES (?,?,?,?) ON CONFLICT(year, user_id) DO UPDATE SET wish = excluded.wish`).run(y, it.user.id, wish, Date.now());
    return it.reply({ content: `🎅 **${it.member?.displayName || it.user.username}** участвует в Тайном Санте! Участников: **${santaRows(y).length}**. Жеребьёвка — **${DRAW_DAY} декабря**, Клод напишет каждому в личку.`, allowedMentions: { parse: [] } });
  }
  if (sub === 'leave') {
    if (drawn) return it.reply({ content: 'После жеребьёвки выйти уже нельзя — тебя ждут 🎁', flags: MessageFlags.Ephemeral });
    db.prepare('DELETE FROM santa WHERE year = ? AND user_id = ?').run(y, it.user.id);
    return it.reply({ content: 'Окей, вычеркнул тебя 🫡', flags: MessageFlags.Ephemeral });
  }
  if (sub === 'who') {
    const me = rows.find((r) => r.user_id === it.user.id);
    if (!me) return it.reply({ content: 'Ты не участвуешь. Записаться: `/santa join`', flags: MessageFlags.Ephemeral });
    if (!me.target) return it.reply({ content: `Жеребьёвка будет ${DRAW_DAY} декабря 🤫`, flags: MessageFlags.Ephemeral });
    const t = rows.find((r) => r.user_id === me.target);
    return it.reply({ content: `🎁 Ты даришь: **${nameOf(me.target)}**${t?.wish ? `\nЕго пожелание: _${t.wish}_` : ''}\nНикому не говори!`, flags: MessageFlags.Ephemeral });
  }
  return it.reply({
    embeds: [new EmbedBuilder().setColor(0xd93a3a).setTitle(`🎅 Тайный Санта ${y}`)
      .setDescription(`${rows.map((r) => `• ${nameOf(r.user_id)}`).join('\n') || 'Пока никого — будь первым: `/santa join`'}\n\n${drawn ? '✅ Жеребьёвка прошла — узнать, кому даришь: `/santa who`' : `Жеребьёвка: **${DRAW_DAY} декабря**. Нужно минимум 3 участника.`}`)],
    allowedMentions: { parse: [] },
  });
}

async function santaHint(targetId, wish) {
  try {
    const facts = userFacts(targetId).slice(0, 10).map((f) => f.fact);
    const res = await chat([
      { role: 'system', content: `${getSettings().persona}\n\nПодскажи 3 идеи недорогого подарка (или цифрового: игра, скин, мем-открытка) для друга по Тайному Санте, исходя из его интересов. Списком «• …», коротко, с юмором.` },
      { role: 'user', content: `Имя: ${nameOf(targetId)}\nПожелание: ${wish || '—'}\nЧто о нём известно: ${facts.join('; ') || '—'}` },
    ], { maxTokens: 300, temperature: 0.9, timeoutMs: 25000, deadlineMs: 50000 });
    return strip(res.text);
  } catch { return ''; }
}

async function santaDraw(bot, channelId) {
  const y = santaYear();
  const rows = santaRows(y);
  if (rows.length < 3 || rows.some((r) => r.target)) return false;
  // случайный цикл — никто не дарит сам себе, и нет взаимных пар
  const order = rows.map((r) => r.user_id).sort(() => Math.random() - 0.5);
  order.forEach((id, i) => db.prepare('UPDATE santa SET target = ? WHERE year = ? AND user_id = ?').run(order[(i + 1) % order.length], y, id));
  for (const id of order) {
    const target = order[(order.indexOf(id) + 1) % order.length];
    const wish = rows.find((r) => r.user_id === target)?.wish;
    const hint = await santaHint(target, wish);
    await bot.dm(id, { content: `🎅 **Тайный Санта ${y}!**\nТы даришь подарок: **${nameOf(target)}**${wish ? `\nЕго пожелание: _${wish}_` : ''}${hint ? `\n\nИдеи от Клода:\n${hint}` : ''}\n\n🤫 Никому не говори! Напомнить себе: \`/santa who\`` }).catch(() => warn(`Санта: не смог написать ${nameOf(id)} в личку`));
  }
  await bot.send(channelId, { content: `🎅 **Жеребьёвка Тайного Санты прошла!** Участников: **${order.length}**. Каждый получил от меня личное сообщение — кому дарить. Кто не получил: \`/santa who\` 🎁`, files: [new AttachmentBuilder(spriteGifPath('party'), { name: 'claude-party.gif' })] });
  info(`🎅 Тайный Санта: жеребьёвка, ${order.length} участников`);
  return true;
}

/* =================== 2. Капсула времени =================== */
function parseOpenAt(s) {
  const t = String(s || 'новый год').toLowerCase().replace(/ё/g, 'е').trim();
  const now = local();
  if (/нов/.test(t) || /нг/.test(t)) return localDayStart(now.m === 1 && now.d === 1 ? now.y : now.y + 1, 1, 1) + 5 * 60e3;
  let m = t.match(/^(\d{1,2})[./](\d{1,2})[./](\d{2,4})$/);
  if (m) { const y = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]); return localDayStart(y, Number(m[2]), Number(m[1])) + 12 * 3.6e6; }
  m = t.match(/^(\d+)?\s*(дн|день|дня|недел|мес|год|лет)/);
  if (m) {
    const n = Number(m[1] || 1);
    const unit = m[2].startsWith('д') ? 864e5 : m[2].startsWith('нед') ? 7 * 864e5 : m[2].startsWith('мес') ? 30.4 * 864e5 : 365 * 864e5;
    return Date.now() + n * unit;
  }
  return null;
}

async function capsule(it) {
  const at = parseOpenAt(it.options.getString('когда'));
  if (!at || at < Date.now() + 864e5 || at > Date.now() + 10 * 365 * 864e5) return it.reply({ content: 'Не понял, когда открыть 🤔 Примеры: `новый год`, `1 месяц`, `6 месяцев`, `1 год`, `01.06.2027` (не раньше чем через сутки)', flags: MessageFlags.Ephemeral });
  const open = db.prepare('SELECT COUNT(*) AS n FROM capsules WHERE user_id = ? AND opened = 0').get(it.user.id).n;
  if (open >= 5) return it.reply({ content: 'У тебя уже 5 закрытых капсул — подожди, пока какая-нибудь откроется', flags: MessageFlags.Ephemeral });
  db.prepare('INSERT INTO capsules (user_id, channel_id, text, created, open_at) VALUES (?,?,?,?,?)').run(it.user.id, it.channelId, it.options.getString('текст'), Date.now(), at);
  await it.reply({ content: `📦 **${it.member?.displayName || it.user.username}** закопал(а) капсулу времени. Откроется <t:${Math.floor(at / 1000)}:D> — <t:${Math.floor(at / 1000)}:R>. Что внутри — секрет 🤫`, allowedMentions: { parse: [] } });
}

async function capsuleTick(bot) {
  const due = db.prepare('SELECT * FROM capsules WHERE opened = 0 AND open_at <= ? LIMIT 5').all(Date.now());
  for (const c of due) {
    db.prepare('UPDATE capsules SET opened = 1 WHERE id = ?').run(c.id);
    await bot.send(c.channel_id, {
      embeds: [new EmbedBuilder().setColor(0xc98a4b).setTitle('📦 Капсула времени открыта!')
        .setDescription(`> ${c.text.replace(/\n/g, '\n> ')}\n\n— **${nameOf(c.user_id)}**, ${fmtDate(c.created)}`)
        .setFooter({ text: `Пролежала ${Math.round((Date.now() - c.created) / 864e5)} дн.` })],
      content: `<@${c.user_id}>, твоя капсула времени!`, allowedMentions: { users: [c.user_id] },
    }).catch((e) => warn(`Капсула ${c.id}: ${e.message}`));
  }
}

/* =================== 3. Дневник Клода =================== */
async function writeDiary(dayKey, from, to) {
  if (db.prepare('SELECT 1 FROM diary WHERE day = ?').get(dayKey)) return null;
  const rows = db.prepare(`SELECT author_name, content, is_bot FROM messages WHERE created_at >= ? AND created_at < ? AND channel_id != 'panel-test'
    ORDER BY created_at`).all(from, to);
  if (rows.length < 5) return null;
  const sample = rows.length > 220 ? rows.filter((_, i) => i % Math.ceil(rows.length / 220) === 0) : rows;
  const m = getMood();
  const res = await chat([
    { role: 'system', content: `${getSettings().persona}\n\n${moodPrompt()}\n\nВечер. Ты пишешь запись в свой ЛИЧНЫЙ дневник о прошедшем дне на сервере — от первого лица, честно и с характером: что запомнилось, кто порадовал, кто бесил, что ты почувствовал, о чём думаешь. 4–6 предложений, как настоящий дневник («Дорогой дневник…» не обязательно). Без меток.` },
    { role: 'user', content: sample.map((r) => `${r.is_bot ? 'Я' : r.author_name}: ${(r.content || '').slice(0, 140)}`).join('\n').slice(-12000) },
  ], { maxTokens: 500, temperature: 1, timeoutMs: 30000, deadlineMs: 60000 });
  const text = strip(res.text);
  if (!text) return null;
  db.prepare('INSERT OR REPLACE INTO diary (day, text, mood, msgs, ts) VALUES (?,?,?,?,?)').run(dayKey, text, m.label, rows.length, Date.now());
  info(`📔 Клод написал в дневник за ${dayKey}`);
  return text;
}

async function diaryTick() {
  const now = local();
  if (now.h < 23 || now.min < 30) return;
  await writeDiary(now.key, localDayStart(now.y, now.m, now.d), Date.now()).catch((e) => warn(`Дневник: ${e.message}`));
}

async function diary(it) {
  const back = it.options.getInteger('дней_назад') || 0;
  let row = db.prepare('SELECT * FROM diary ORDER BY day DESC LIMIT 1 OFFSET ?').get(back);
  if (!row && back === 0) {
    // дневник ещё пуст — пишет про вчера прямо сейчас
    await it.deferReply();
    const y = local(Date.now() - 864e5);
    await writeDiary(y.key, localDayStart(y.y, y.m, y.d), localDayStart(y.y, y.m, y.d) + 864e5).catch(() => null);
    row = db.prepare('SELECT * FROM diary ORDER BY day DESC LIMIT 1').get();
  }
  const payload = row
    ? { embeds: [new EmbedBuilder().setColor(0x8e4a33).setTitle(`📔 Дневник Клода · ${Number(row.day.slice(8))} ${MONTHS_GEN[Number(row.day.slice(5, 7)) - 1]}`)
      .setDescription(`_${row.text}_`).setThumbnail(`attachment://claude-${row.mood || 'thinking'}.gif`)
      .setFooter({ text: `Записей в дневнике: ${db.prepare('SELECT COUNT(*) AS n FROM diary').get().n} · сообщений в тот день: ${row.msgs} · /diary дней_назад:1 — предыдущая` })],
      files: [new AttachmentBuilder(spriteGifPath(row.mood || 'thinking'), { name: `claude-${row.mood || 'thinking'}.gif` })] }
    : { content: 'Дневник пока пуст… Клод пишет в него по вечерам 🌙' };
  if (it.deferred) await it.editReply(payload); else await it.reply(payload);
}

/* =================== 4. Что бы ты выбрал? =================== */
const dilemmas = new Map();
async function wyr(it) {
  await it.deferReply();
  const words = topWords(null, 30).map((w) => w.word).sort(() => Math.random() - 0.5).slice(0, 12);
  let q = null;
  try {
    const res = await chat([
      { role: 'system', content: `Придумай смешную дилемму «Что бы ты выбрал?» для компании друзей-подростков с Discord-сервера. Опирайся на их темы: ${words.join(', ')}. Оба варианта должны быть сопоставимы и спорны. Без пошлости и жестокости. Ответь строго JSON: {"a": "вариант 1 (до 70 символов)", "b": "вариант 2 (до 70 символов)", "pick": "a или b — что выбрал бы ты, Клод", "why": "твоё объяснение одной фразой"}` },
      { role: 'user', content: 'Дилемму!' },
    ], { json: true, maxTokens: 300, temperature: 1.1, timeoutMs: 20000, deadlineMs: 40000 });
    q = JSON.parse(res.text.slice(res.text.indexOf('{'), res.text.lastIndexOf('}') + 1));
  } catch { /* запасная */ }
  if (!q?.a || !q?.b) q = { a: 'Всю жизнь играть только в майнкрафт', b: 'Никогда больше не заходить в войс', pick: 'a', why: 'Кубики хотя бы не сбрасывают звонок.' };
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('wyr:a').setLabel(String(q.a).slice(0, 80)).setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('wyr:b').setLabel(String(q.b).slice(0, 80)).setStyle(ButtonStyle.Danger),
  );
  const d = { q, votes: new Map(), done: false };
  const view = (final) => {
    const a = [...d.votes.values()].filter((v) => v === 'a').length, b = d.votes.size - a;
    const pa = d.votes.size ? Math.round((a / d.votes.size) * 100) : 0;
    return new EmbedBuilder().setColor(0xa77bff).setTitle('🤔 Что бы ты выбрал?')
      .setDescription(`🅰️ **${q.a}**\n${final ? `\`${'█'.repeat(Math.round(pa / 10))}${'░'.repeat(10 - Math.round(pa / 10))}\` ${pa}% (${a})\n` : ''}\n🅱️ **${q.b}**\n${final ? `\`${'█'.repeat(10 - Math.round(pa / 10))}${'░'.repeat(Math.round(pa / 10))}\` ${100 - pa}% (${b})\n` : ''}`
        + (final ? `\n🤖 **Клод выбрал ${q.pick === 'b' ? '🅱️' : '🅰️'}**: ${q.why || ''}` : `\nГолосов: **${d.votes.size}** · итоги через 2 минуты`));
  };
  const resp = await it.editReply({ embeds: [view(false)], components: [row] });
  dilemmas.set(resp.id, d);
  setTimeout(async () => {
    d.done = true; dilemmas.delete(resp.id);
    const done = ActionRowBuilder.from(row.toJSON()); done.components.forEach((b) => b.setDisabled(true));
    await resp.edit({ embeds: [view(true)], components: [done] }).catch(() => {});
  }, 120e3).unref();
}

async function onWyrButton(it) {
  const d = dilemmas.get(it.message.id);
  if (!d || d.done) return it.reply({ content: 'Голосование закончилось — новая дилемма: /wyr', flags: MessageFlags.Ephemeral });
  d.votes.set(it.user.id, it.customId.slice(4));
  const e = EmbedBuilder.from(it.message.embeds[0]);
  e.setDescription(e.data.description.replace(/Голосов: \*\*\d+\*\*/, `Голосов: **${d.votes.size}**`));
  await it.update({ embeds: [e] });
}

/* =================== 5. Секретные ачивки =================== */
const ACH = Object.fromEntries(ACHIEVEMENTS.map((a) => [a.code, a]));
export function grantSecret(userId, code) {
  const r = db.prepare('INSERT OR IGNORE INTO achievements (user_id, code, ts) VALUES (?,?,?)').run(userId, code, Date.now());
  if (!r.changes) return null;
  addCoins(userId, 100, `секретная ачивка ${code}`);
  info(`🔓 Секретная ачивка ${code}: ${nameOf(userId)}`);
  return ACH[code];
}

function checkSecrets(data) {
  const out = [];
  const t = String(data.content || '').toLowerCase().replace(/ё/g, 'е');
  const now = local(data.createdAt);
  const addressed = /клод|claude/.test(t) || data.mentionsBot || data.replyToBot;
  const g = (code) => { const a = grantSecret(data.authorId, code); if (a) out.push(a); };
  if (now.h === 3 && now.min === 33) g('s_witch');
  if (addressed && /(я тебя (очень )?люблю|люблю тебя|ты лучший|обожаю тебя)/.test(t)) g('s_love');
  if (/(↑↑↓↓←→←→\s*b\s*a|вверх вверх вниз вниз влево вправо влево вправо)/i.test(t.replace(/⬆️/g, '↑').replace(/⬇️/g, '↓').replace(/⬅️/g, '←').replace(/➡️/g, '→'))) g('s_konami');
  const b = getBirthday(data.authorId);
  if (b && b.day === now.d && b.month === now.m) g('s_bday');
  if (addressed && /(спасибо|спс|благодарю|thanks|thx)/.test(t)) { bump(data.authorId, 'thanks_claude'); if (counter(data.authorId, 'thanks_claude') >= 20) g('s_thanks'); }
  if (wallet(data.authorId).coins >= 1000) g('s_rich');
  if (counter(data.authorId, 'duel_wins') >= 5) g('s_duel');
  if (counter(data.authorId, 'wordle_first') >= 1) g('s_wordle1');
  return out;
}

export function secretsOnMessage(msg, data) {
  if (data.isBot || data.isDM || getSettings().secrets?.enabled === false) return;
  const got = checkSecrets(data);
  for (const a of got) {
    const embed = new EmbedBuilder().setColor(0x7fe0ff).setTitle('🔓 Секретная ачивка!')
      .setDescription(`**${data.authorName}** открыл(а) ${a.emoji} **${a.name}** — _${a.desc}_\n+100 🪙`)
      .setThumbnail(`attachment://badge-${a.tier}.png`);
    msg.channel.send({ embeds: [embed], files: [new AttachmentBuilder(badgePath(a.tier))], allowedMentions: { parse: [] } }).catch(() => {});
  }
}

/* =================== маршрутизация и планировщик =================== */
export async function onSecretCommand(it) {
  const fn = { santa, capsule, diary, wyr }[it.commandName];
  if (!fn) return false;
  await fn(it);
  try { hooks.used?.(`f:${it.commandName}`, it); } catch (e) { warn(`Таблица тайн: ${e.message}`); }
  return true;
}
export async function onSecretComponent(it) {
  if (it.isButton?.() && it.customId.startsWith('wyr:')) { await onWyrButton(it); return true; }
  return false;
}

export async function secretsTick(bot, ctx) {
  await capsuleTick(bot).catch((e) => warn(`Капсулы: ${e.message}`));
  await diaryTick();
  const { m, d, h, y } = local();
  if (m === 12 && d >= DRAW_DAY && d <= 24 && h >= 12 && kv.get('santaDrawn') !== y) {
    const ch = ctx.mainChannelId();
    if (ch && await santaDraw(bot, ch).catch((e) => (warn(`Санта: ${e.message}`), false))) kv.set('santaDrawn', y);
  }
}
