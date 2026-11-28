/**
 * Полезные мелочи:
 *  - /tldr — что я пропустил: пересказ переписки в канале с твоего последнего сообщения;
 *  - /remind и «Клод, напомни через 20 минут …» — напоминания;
 *  - /horoscope — личный пиксельный гороскоп на день.
 */
import { SlashCommandBuilder, EmbedBuilder, MessageFlags, AttachmentBuilder } from 'discord.js';
import { db, getUser, kv, userFacts } from './db.js';
import { getSettings } from './settings.js';
import { chat } from './ai.js';
import { local, hash, localDayStart } from './time.js';
import { moodPrompt } from './mood.js';
import { interactionGraph } from './social.js';
import { spriteGifPath, SPRITE_NAMES } from './sprites.js';
import { info, warn } from './logger.js';

db.exec('CREATE TABLE IF NOT EXISTS reminders (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, channel_id TEXT, text TEXT, due INTEGER, created INTEGER, done INTEGER DEFAULT 0)');

export const extrasCommands = [
  new SlashCommandBuilder().setName('tldr').setDescription('Что я пропустил? Краткий пересказ переписки в этом канале')
    .addIntegerOption((o) => o.setName('часов').setDescription('За сколько часов (по умолчанию — с твоего последнего сообщения)').setMinValue(1).setMaxValue(72).setRequired(false)),
  new SlashCommandBuilder().setName('remind').setDescription('Напомнить о чём-то (без параметров — список твоих напоминаний)')
    .addStringOption((o) => o.setName('когда').setDescription('Например: 20м, 2ч, 1д, 18:30, завтра 10:00').setRequired(false))
    .addStringOption((o) => o.setName('что').setDescription('О чём напомнить').setRequired(false).setMaxLength(300)),
  new SlashCommandBuilder().setName('horoscope').setDescription('Пиксельный гороскоп от Клода на сегодня')
    .addUserOption((o) => o.setName('кто').setDescription('Для кого (по умолчанию — для тебя)').setRequired(false)),
].map((c) => c.toJSON());

/* =================== /tldr =================== */
async function tldr(it) {
  const hours = it.options.getInteger('часов');
  let since;
  if (hours) since = Date.now() - hours * 3.6e6;
  else {
    const mine = db.prepare('SELECT created_at FROM messages WHERE channel_id = ? AND author_id = ? ORDER BY created_at DESC LIMIT 1').get(it.channelId, it.user.id);
    since = Math.max(mine?.created_at || 0, Date.now() - 48 * 3.6e6);
    if (Date.now() - since < 10 * 60e3) since = Date.now() - 3 * 3.6e6;
  }
  const rows = db.prepare(`SELECT author_name, content, is_bot FROM messages WHERE channel_id = ? AND created_at > ? AND author_id != ?
    ORDER BY created_at DESC LIMIT 400`).all(it.channelId, since, it.user.id).reverse();
  if (rows.length < 3) return it.reply({ content: 'Ничего особенного не пропустил — тут было тихо 😴', flags: MessageFlags.Ephemeral });
  await it.deferReply({ flags: MessageFlags.Ephemeral });
  const text = rows.map((r) => `${r.author_name}: ${(r.content || '').slice(0, 200)}`).join('\n').slice(-14000);
  const res = await chat([
    { role: 'system', content: `${getSettings().persona}\n\nСделай краткий пересказ переписки для того, кто её пропустил. 3–7 пунктов «• …», по делу: кто что предлагал, о чём договорились, что смешного было. В конце — одна строка «Тебя упоминали: …», если его имя (${it.member?.displayName || it.user.username}) встречалось, иначе не пиши её. Без вступлений.` },
    { role: 'user', content: text },
  ], { maxTokens: 600, temperature: 0.5, timeoutMs: 30000, deadlineMs: 60000 });
  const out = res.text.replace(/\[\[[^\]]*\]\]/g, '').trim();
  const span = Math.max(1, Math.round((Date.now() - since) / 3.6e6));
  await it.editReply({ content: `📝 **Пока тебя не было** (${rows.length} сообщ. за ~${span} ч):\n${out}`.slice(0, 1990) });
}

/* =================== напоминания =================== */
const UNIT = { м: 60e3, мин: 60e3, минут: 60e3, минуту: 60e3, минуты: 60e3, m: 60e3, min: 60e3, ч: 3.6e6, час: 3.6e6, часа: 3.6e6, часов: 3.6e6, h: 3.6e6, д: 864e5, день: 864e5, дня: 864e5, дней: 864e5, d: 864e5, с: 1e3, сек: 1e3, секунд: 1e3, s: 1e3, нед: 6048e5, неделю: 6048e5, недели: 6048e5 };

/** «20м», «2 часа», «1д 3ч», «18:30», «завтра 10:00», «через полчаса» → метка времени */
export function parseWhen(s) {
  const t = String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[,!;:]+$/, '').replace(/^через\s+/, '').trim();
  if (/^полчаса/.test(t)) return Date.now() + 30 * 60e3;
  if (/^час(\s|$)/.test(t)) return Date.now() + 3.6e6;
  const clock = t.match(/^(завтра\s+)?(?:в\s+)?(\d{1,2})[:.](\d{2})$/);
  if (clock) {
    const now = local();
    let ts = localDayStart(now.y, now.m, now.d) + Number(clock[2]) * 3.6e6 + Number(clock[3]) * 60e3;
    if (clock[1]) ts += 864e5; else if (ts <= Date.now()) ts += 864e5;
    return ts;
  }
  let total = 0, any = false;
  // вся строка должна состоять из пар «число единица» (иначе «20 минут выключить» тоже сойдёт за время)
  if (t.replace(/(\d+(?:[.,]\d+)?)\s*([a-zа-я]+)/g, '').replace(/\s|и/g, '')) return null;
  for (const m of t.matchAll(/(\d+(?:[.,]\d+)?)\s*([a-zа-я]+)/g)) {
    const unit = Object.keys(UNIT).find((u) => m[2] === u) || Object.keys(UNIT).sort((a, b) => b.length - a.length).find((u) => m[2].startsWith(u));
    if (!unit) return null;
    total += parseFloat(m[1].replace(',', '.')) * UNIT[unit]; any = true;
  }
  return any && total >= 10e3 && total <= 366 * 864e5 ? Date.now() + total : null;
}

export function addReminder(userId, channelId, text, due) {
  const active = db.prepare('SELECT COUNT(*) AS n FROM reminders WHERE user_id = ? AND done = 0').get(userId).n;
  if (active >= 15) return null;
  return db.prepare('INSERT INTO reminders (user_id, channel_id, text, due, created) VALUES (?,?,?,?,?)').run(userId, channelId, text.slice(0, 300), due, Date.now()).lastInsertRowid;
}

const fmtWhen = (ts) => `<t:${Math.floor(ts / 1000)}:R> (<t:${Math.floor(ts / 1000)}:f>)`;

async function remind(it) {
  const when = it.options.getString('когда'), what = it.options.getString('что');
  if (!when && !what) return reminders(it);
  if (!when || !what) return it.reply({ content: 'Нужно и «когда», и «что». Например: `/remind когда: 2ч что: зайти в майн`. Без параметров `/remind` покажет твои напоминания.', flags: MessageFlags.Ephemeral });
  const due = parseWhen(when);
  if (!due) return it.reply({ content: 'Не понял, когда 🤔 Примеры: `20м`, `2ч`, `1д`, `18:30`, `завтра 10:00`', flags: MessageFlags.Ephemeral });
  const id = addReminder(it.user.id, it.channelId, it.options.getString('что'), due);
  if (!id) return it.reply({ content: 'У тебя уже 15 активных напоминаний — хватит пока 😅', flags: MessageFlags.Ephemeral });
  await it.reply({ content: `⏰ Напомню ${fmtWhen(due)}: **${it.options.getString('что')}**`, flags: MessageFlags.Ephemeral });
}

async function reminders(it) {
  const rows = db.prepare('SELECT * FROM reminders WHERE user_id = ? AND done = 0 ORDER BY due').all(it.user.id);
  await it.reply({ content: rows.length ? `⏰ **Твои напоминания:**\n${rows.map((r) => `• ${fmtWhen(r.due)} — ${r.text}`).join('\n')}`.slice(0, 1990) : 'Напоминаний нет. Создать: `/remind` или «Клод, напомни через 20 минут …»', flags: MessageFlags.Ephemeral });
}

/** «клод напомни (мне) через 20 минут выключить духовку» → создать напоминание */
export function reminderFromMessage(data, addressed) {
  if (!addressed) return null;
  const m = String(data.content || '').match(/напомни(?:\s+мне)?[\s,]+(.+)/i);
  if (!m) return null;
  const words = m[1].trim().split(/\s+/);
  // самый длинный префикс из слов, который читается как время
  for (let n = Math.min(5, words.length - 1); n >= 1; n--) {
    const due = parseWhen(words.slice(0, n).join(' '));
    if (!due) continue;
    const text = words.slice(n).join(' ').replace(/^(,|—|-|:|что(бы)?|о том,? что|про)\s*/i, (x) => (/^про/i.test(x) ? x : '')).trim();
    return text.length >= 2 ? { due, text } : null;
  }
  return null;
}

export async function remindersTick(send) {
  const due = db.prepare('SELECT * FROM reminders WHERE done = 0 AND due <= ? ORDER BY due LIMIT 20').all(Date.now());
  for (const r of due) {
    db.prepare('UPDATE reminders SET done = 1 WHERE id = ?').run(r.id);
    const late = Date.now() - r.due > 10 * 60e3 ? ' _(с опозданием — я был офлайн)_' : '';
    await send(r.channel_id, { content: `⏰ <@${r.user_id}>, напоминаю: **${r.text}**${late}`, allowedMentions: { users: [r.user_id] } })
      .catch((e) => warn(`Напоминание ${r.id}: ${e.message}`));
  }
  if (due.length) info(`⏰ Отправлено напоминаний: ${due.length}`);
}

/* =================== /horoscope =================== */
const SIGNS = ['♈', '♉', '♊', '♋', '♌', '♍', '♎', '♏', '♐', '♑', '♒', '♓'];
const COLORS = ['оранжевый как Клод', 'неоново-зелёный', 'тёмно-синий', 'малиновый', 'цвет мема дня', 'пиксельно-серый', 'золотой', 'фиолетовый', 'небесно-голубой', 'цвет энергетика'];

async function horoscope(it) {
  const u = it.options.getUser('кто') || it.user;
  const { key } = local();
  const name = getUser(u.id)?.display_name || u.globalName || u.username;
  const h = hash(`${u.id}:${key}`);
  // «счастливый друг» — из тех, с кем общаешься, детерминированно на день
  const g = interactionGraph({});
  const mates = g.edges.filter((e) => e.a === u.id || e.b === u.id).map((e) => (e.a === u.id ? e.b : e.a)).filter((id) => getUser(id));
  const friend = mates.length ? getUser(mates[h % Math.min(mates.length, 5)])?.display_name : null;
  const ck = `horo:${u.id}:${key}`;
  let text = kv.get(ck);
  if (!text) {
    await it.deferReply();
    try {
      const facts = userFacts(u.id).slice(0, 6).map((f) => f.fact);
      const res = await chat([
        { role: 'system', content: `${getSettings().persona}\n\n${moodPrompt()}\n\nТы — шуточный астролог. Напиши гороскоп на сегодня для друга: 3 коротких предложения, с юмором и конкретикой из его жизни (игры, привычки, интересы), можно лёгкое «предсказание» про чат. Без мистического пафоса.` },
        { role: 'user', content: `Для: ${name}\nЧто знаешь: ${facts.join('; ') || '—'}\nСчастливый друг дня: ${friend || '—'}` },
      ], { maxTokens: 300, temperature: 1, timeoutMs: 25000, deadlineMs: 50000 });
      text = res.text.replace(/\[\[[^\]]*\]\]/g, '').trim();
    } catch { text = 'Звёзды сегодня не на связи, но пиксели шепчут: день будет норм. Главное — не забудь поесть и зайти в войс.'; }
    kv.set(ck, text);
  }
  const mood = SPRITE_NAMES[h % SPRITE_NAMES.length];
  const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
  const embed = new EmbedBuilder().setColor(0xa77bff).setTitle(`${SIGNS[h % 12]} Гороскоп для ${name}`)
    .setDescription(text)
    .addFields(
      { name: '🍀 Удача', value: stars(1 + (h % 5)), inline: true },
      { name: '💬 Болтливость', value: stars(1 + ((h >> 3) % 5)), inline: true },
      { name: '🎮 Катки', value: stars(1 + ((h >> 6) % 5)), inline: true },
      { name: '🔢 Число дня', value: String((h % 99) + 1), inline: true },
      { name: '🎨 Цвет дня', value: COLORS[(h >> 9) % COLORS.length], inline: true },
      { name: '🤝 Друг дня', value: friend || 'ты сам(а) себе друг', inline: true },
    )
    .setThumbnail(`attachment://claude-${mood}.gif`)
    .setFooter({ text: `Гороскоп на ${key.slice(8)}.${key.slice(5, 7)} · обновится завтра` });
  const payload = { embeds: [embed], files: [new AttachmentBuilder(spriteGifPath(mood), { name: `claude-${mood}.gif` })], allowedMentions: { parse: [] } };
  if (it.deferred) await it.editReply(payload); else await it.reply(payload);
}

export async function onExtrasCommand(it) {
  const fn = { tldr, remind, reminders, horoscope }[it.commandName];
  if (!fn) return false;
  await fn(it);
  return true;
}
