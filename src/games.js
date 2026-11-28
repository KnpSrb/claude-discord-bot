/**
 * Мини-игры и уровни: /quiz /roast /ship /rank /top
 */
import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, AttachmentBuilder, MessageFlags,
} from 'discord.js';
import path from 'node:path';
import { db, getUser, userFacts } from './db.js';
import { chat } from './ai.js';
import { getSettings } from './settings.js';
import { moodPrompt, getMood } from './mood.js';
import { relationLabel } from './memory.js';
import { spriteGifPath, SPRITE_NAMES, SPRITE_INFO } from './sprites.js';
import { renderMeme } from './meme.js';
import { MEME_TEMPLATES, renderMemeGif, chatMemeGif } from './memegifs.js';
import { shipScore, topWords } from './social.js';
import {
  getLevel, xpFor, leaderboard, userAchievements, tierForLevel, TIERS, badgePath, bump, checkAchievements,
} from './levels.js';
import { info, warn } from './logger.js';
import { toxicityInfo } from './brain.js';
import { voiceStats } from './voice.js';
import { createLoginToken, panelUrl } from './auth.js';
import { addCoins } from './economy.js';

export const gameCommands = [
  new SlashCommandBuilder().setName('quiz').setDescription('Викторина: угадай, про кого этот факт'),
  new SlashCommandBuilder().setName('roast').setDescription('Дружеская прожарка от Клода')
    .addUserOption((o) => o.setName('кого').setDescription('Кого прожарить').setRequired(true)),
  new SlashCommandBuilder().setName('ship').setDescription('Совместимость двух участников')
    .addUserOption((o) => o.setName('первый').setDescription('Первый').setRequired(true))
    .addUserOption((o) => o.setName('второй').setDescription('Второй (по умолчанию — ты)').setRequired(false)),
  new SlashCommandBuilder().setName('rank').setDescription('Уровень и ачивки')
    .addUserOption((o) => o.setName('кто').setDescription('Чей профиль').setRequired(false)),
  new SlashCommandBuilder().setName('top').setDescription('Таблица лидеров по уровню'),
  new SlashCommandBuilder().setName('relation').setDescription('Как Клод к тебе относится')
    .addUserOption((o) => o.setName('кто').setDescription('Про кого спросить (по умолчанию — ты)').setRequired(false)),
  new SlashCommandBuilder().setName('pairs').setDescription('Клод сводит всех в лучшие пары')
    .addStringOption((o) => o.setName('вид').setDescription('Какие пары искать').setRequired(false)
      .addChoices({ name: '🤝 Лучшие друзья', value: 'friends' }, { name: '💘 Романтические пары', value: 'romance' })),
  new SlashCommandBuilder().setName('panel').setDescription('Личная ссылка для входа на сайт Клода'),
  new SlashCommandBuilder().setName('meme').setDescription('Клод рисует мем с собой')
    .addStringOption((o) => o.setName('текст').setDescription('«верх | низ»; пусто — Клод придумает сам по чату').setRequired(false))
    .addStringOption((o) => o.setName('эмоция').setDescription('Какой Клод на картинке').setRequired(false)
      .addChoices(...SPRITE_NAMES.map((n) => ({ name: SPRITE_INFO[n], value: n }))))
    .addStringOption((o) => o.setName('шаблон').setDescription('Мем-гифка по известному формату (пусто — Клод выберет сам)').setRequired(false)
      .addChoices(...MEME_TEMPLATES.map((t) => ({ name: t.name, value: t.id })), { name: '🖼️ Картинка, как раньше', value: 'png' })),
  new SlashCommandBuilder().setName('poll').setDescription('Опрос с кнопками')
    .addStringOption((o) => o.setName('вопрос').setDescription('О чём спрашиваем').setRequired(true))
    .addStringOption((o) => o.setName('варианты').setDescription('Через ; (2–5 вариантов), например: майн; кс; спать').setRequired(true))
    .addIntegerOption((o) => o.setName('минут').setDescription('Сколько длится (по умолчанию 10)').setMinValue(1).setMaxValue(1440).setRequired(false)),
].map((c) => c.toJSON());

const gif = (name) => new AttachmentBuilder(spriteGifPath(name), { name: `claude-${name}.gif` });
const nameOf = (id, fallback) => getUser(id)?.display_name || fallback || 'кто-то';
const progress = (v, len = 12) => '▰'.repeat(Math.round(v * len)) + '▱'.repeat(len - Math.round(v * len));
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/* ---------- /quiz ---------- */
const quizzes = new Map(); // messageId -> {answer, tried:Set, done}

async function quiz(it) {
  const facts = db.prepare(`SELECT f.*, u.display_name FROM facts f JOIN users u ON u.id = f.user_id
    WHERE u.ignored = 0 AND u.id NOT LIKE 'panel-%'`).all();
  const people = [...new Set(facts.map((f) => f.user_id))];
  if (people.length < 2) return it.reply({ content: 'Я ещё слишком мало о вас знаю 🤔 Прогоните чат через нейронку в панели — и сыграем!', flags: MessageFlags.Ephemeral });
  const f = facts[Math.floor(Math.random() * facts.length)];
  const options = shuffle([f.user_id, ...shuffle(people.filter((p) => p !== f.user_id)).slice(0, 3)]);
  const row = new ActionRowBuilder().addComponents(options.map((id) =>
    new ButtonBuilder().setCustomId(`quiz:${id}`).setLabel(nameOf(id).slice(0, 80)).setStyle(ButtonStyle.Secondary)));
  const embed = new EmbedBuilder().setColor(0xd97757).setTitle('🧠 Кто из нас?')
    .setDescription(`> ${f.fact}\n\nЖми на ник! У каждого одна попытка.`).setThumbnail('attachment://claude-thinking.gif');
  const resp = await it.reply({ embeds: [embed], components: [row], files: [gif('thinking')], withResponse: true });
  const msg = resp.resource.message;
  quizzes.set(msg.id, { answer: f.user_id, fact: f.fact, tried: new Set(), done: false });
  setTimeout(() => quizzes.delete(msg.id), 30 * 60e3).unref();
}

export async function onButton(it) {
  if (it.customId.startsWith('poll:')) { await onPollButton(it); return true; }
  if (!it.customId.startsWith('quiz:')) return false;
  const q = quizzes.get(it.message.id);
  if (!q || q.done) { await it.reply({ content: 'Эта викторина уже закончилась 🙂 Запусти новую: /quiz', flags: MessageFlags.Ephemeral }); return true; }
  if (q.tried.has(it.user.id)) { await it.reply({ content: 'Ты уже отвечал 😉', flags: MessageFlags.Ephemeral }); return true; }
  q.tried.add(it.user.id);
  const pick = it.customId.slice(5);
  if (pick !== q.answer) { await it.reply({ content: `❌ Не-а, это не ${nameOf(pick)}`, flags: MessageFlags.Ephemeral }); return true; }
  q.done = true;
  bump(it.user.id, 'quiz_correct');
  addCoins(it.user.id, 15, '/quiz');
  const fresh = checkAchievements(it.user.id);
  const embed = EmbedBuilder.from(it.message.embeds[0]).setTitle('🧠 Разгадано!')
    .setDescription(`> ${q.fact}\n\n✅ **${it.member?.displayName || it.user.username}** угадал — это **${nameOf(q.answer)}**!`
      + (fresh.length ? `\n\n🏅 Новая ачивка: ${fresh.map((a) => `${a.emoji} ${a.name}`).join(', ')}` : ''));
  const row = ActionRowBuilder.from(it.message.components[0]);
  row.components.forEach((b) => b.setDisabled(true).setStyle(b.data.custom_id === `quiz:${q.answer}` ? ButtonStyle.Success : ButtonStyle.Secondary));
  await it.update({ embeds: [embed], components: [row] });
  return true;
}

/* ---------- /roast ---------- */
export async function makeRoast(targetId, name) {
  const u = getUser(targetId);
  const facts = userFacts(targetId).slice(0, 10);
  const words = topWords(targetId, 12).map((w) => w.word);
  const res = await chat([
    { role: 'system', content: `${getSettings().persona}\n\n${moodPrompt()}\n\nСейчас ты делаешь ДРУЖЕСКУЮ прожарку (roast) участника для компании друзей. 3–4 коротких предложения, остроумно и с любовью: подкалывай за привычки, интересы, словечки и забавные факты. Никаких ударов по внешности, семье, здоровью, национальности, никакого мата и настоящих оскорблений. В конце — тёплая нотка.` },
    { role: 'user', content: `Прожарь ${name}.\nОтношение к нему: ${relationLabel(u)}.\n${u?.summary ? 'Кратко: ' + u.summary + '\n' : ''}Факты:\n${facts.map((f) => '- ' + f.fact).join('\n') || '—'}\nЕго любимые словечки: ${words.join(', ') || '—'}` },
  ], { maxTokens: 400, temperature: 1 });
  return res.text.replace(/\[\[[^\]]*\]\]/g, '').trim();
}

async function roast(it) {
  const target = it.options.getUser('кого');
  await it.deferReply();
  const name = it.options.getMember('кого')?.displayName || getUser(target.id)?.display_name || target.username;
  const text = await makeRoast(target.id, name);
  await it.editReply({ content: `🔥 **Прожарка: ${name}**\n${text}`.slice(0, 1990), files: [gif('cool')], allowedMentions: { parse: [] } });
}

/* ---------- /ship ---------- */
async function ship(it) {
  const a = it.options.getUser('первый');
  const b = it.options.getUser('второй') || it.user;
  if (a.id === b.id) return it.reply({ content: 'Шипперить человека с самим собой — это уже самолюбие 😏', flags: MessageFlags.Ephemeral });
  await it.deferReply();
  const na = nameOf(a.id, a.username), nb = nameOf(b.id, b.username);
  const sc = shipScore(a.id, b.id);
  const hearts = '❤️'.repeat(Math.round(sc.score / 10)) + '🖤'.repeat(10 - Math.round(sc.score / 10));
  let comment = '';
  try {
    const ua = getUser(a.id), ub = getUser(b.id);
    const res = await chat([
      { role: 'system', content: `${getSettings().persona}\n\nТы оцениваешь «совместимость» двух друзей для шуточной игры /ship. Одно-два весёлых предложения, без пошлости. Опирайся на то, что о них знаешь.` },
      { role: 'user', content: `${na}: ${ua?.summary || '—'}\n${nb}: ${ub?.summary || '—'}\nСовместимость: ${sc.score}%. Общались между собой: ${sc.interactions > 30 ? 'очень много' : sc.interactions > 5 ? 'иногда' : 'почти нет'}.` },
    ], { maxTokens: 200, temperature: 1 });
    comment = res.text.replace(/\[\[[^\]]*\]\]/g, '').trim();
  } catch (e) { warn(`/ship: ${e.message}`); }
  const mood = sc.score >= 70 ? 'love' : sc.score >= 40 ? 'happy' : 'sad';
  const shipName = na.slice(0, Math.ceil(na.length / 2)) + nb.slice(Math.floor(nb.length / 2));
  const embed = new EmbedBuilder().setColor(sc.score >= 70 ? 0xe5484d : 0xd97757)
    .setTitle(`💘 ${na} × ${nb} = «${shipName}»`)
    .setDescription(`**${sc.score}%**\n${hearts}\n\n${comment}`)
    .setFooter({ text: `судьба ${sc.fate} · общение +${sc.talk} · общие интересы +${sc.common}` })
    .setThumbnail(`attachment://claude-${mood}.gif`);
  await it.editReply({ embeds: [embed], files: [gif(mood)] });
}

/* ---------- /rank и /top ---------- */
async function rank(it) {
  const user = it.options.getUser('кто') || it.user;
  const lv = getLevel(user.id);
  const place = db.prepare('SELECT COUNT(*) AS n FROM levels WHERE xp > ?').get(lv.xp).n + 1;
  const cur = xpFor(lv.level), next = xpFor(lv.level + 1);
  const tier = tierForLevel(lv.level);
  const ach = userAchievements(user.id);
  const embed = new EmbedBuilder().setColor(parseInt(TIERS[tier].color.slice(1), 16))
    .setTitle(`${nameOf(user.id, user.username)} — уровень ${lv.level}`)
    .setDescription(`${progress((lv.xp - cur) / (next - cur))} ${lv.xp - cur}/${next - cur} XP\nВсего ${lv.xp} XP · ${place}-е место · ранг: ${TIERS[tier].ru}`)
    .addFields({ name: `🏅 Ачивки (${ach.length})`, value: ach.length ? ach.map((a) => `${a.emoji} **${a.name}** — ${a.desc}`).join('\n').slice(0, 1020) : 'Пока нет — пиши в чат!' })
    .setThumbnail(`attachment://${path.basename(badgePath(tier))}`);
  await it.reply({ embeds: [embed], files: [new AttachmentBuilder(badgePath(tier))] });
}

async function top(it) {
  const rows = leaderboard(10);
  const medals = ['🥇', '🥈', '🥉'];
  const embed = new EmbedBuilder().setColor(0xd97757).setTitle('🏆 Таблица лидеров')
    .setDescription(rows.map((r, i) => `${medals[i] || `**${i + 1}.**`} ${r.display_name} — ур. ${r.level} · ${r.xp} XP`).join('\n') || 'Пока пусто');
  await it.reply({ embeds: [embed] });
}

/* ---------- /relation ---------- */
async function relation(it) {
  const user = it.options.getUser('кто') || it.user;
  const self = user.id === it.user.id;
  const u = getUser(user.id);
  if (!u) return it.reply({ content: `${self ? 'Я тебя ещё' : 'Я его ещё'} не знаю 👀 Пусть напишет что-нибудь в чат!`, flags: MessageFlags.Ephemeral });
  await it.deferReply();
  const a = u.affinity;
  // всё в очках 0…100 (отношение −1…1 → 0…100)
  const pts = (x) => Math.round((x + 1) * 50);
  const score = pts(a);
  const cells = Math.round(score / 10);
  const scale = Array.from({ length: 10 }, (_, i) => (i < cells ? (a < -0.15 ? '🟥' : a < 0.15 ? '🟨' : '🟩') : '⬛')).join('');
  const weekAgo = db.prepare('SELECT affinity FROM affinity_log WHERE user_id = ? AND ts < ? ORDER BY ts DESC LIMIT 1').get(user.id, Date.now() - 7 * 864e5);
  const trend = weekAgo ? score - pts(weekAgo.affinity) : 0;
  // статусы и их пороги в очках (как в relationLabel)
  const STEPS = [[25, 'недолюбливаешь'], [42.5, 'знакомый'], [57.5, 'приятель'], [72.5, 'друг'], [87.5, 'лучший друг']];
  const next = STEPS.find(([p]) => score < p);
  const others = db.prepare("SELECT id, affinity FROM users WHERE ignored = 0 AND id NOT LIKE 'panel-%' AND msg_count >= 5 ORDER BY affinity DESC").all();
  const place = others.findIndex((o) => o.id === user.id) + 1;
  const total = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE is_bot = 0').get().n || 1;
  const days = Math.max(1, Math.round((Date.now() - u.first_seen) / 864e5));
  const voiceMin = Math.round(voiceStats(user.id, 30).totalMs / 60000);
  const factsCount = userFacts(user.id).length;
  const facts = userFacts(user.id).slice(0, 4);
  const tox = toxicityInfo(user.id);
  const rel = relationLabel(u);
  const name = u.display_name || user.username;
  let line = '';
  try {
    const res = await chat([
      { role: 'system', content: `${getSettings().persona}\n\n${moodPrompt()}\n\nТебя спросили, как ты относишься к участнику. Ответь ОДНОЙ-ДВУМЯ фразами от первого лица, честно по шкале отношения, с юмором; без оскорблений.` },
      { role: 'user', content: `${name}: отношение «${rel}» (${a.toFixed(2)} из −1…1). ${u.summary || ''}\nФакты: ${facts.map((f) => f.fact).join('; ') || '—'}` },
    ], { maxTokens: 150, temperature: 0.9, timeoutMs: 20000, deadlineMs: 30000 });
    line = res.text.replace(/\[\[[^\]]*\]\]/g, '').trim();
  } catch { /* без комментария */ }
  const mood = a >= 0.45 ? 'love' : a >= 0.15 ? 'happy' : a <= -0.4 ? 'angry' : a <= -0.15 ? 'bored' : 'neutral';
  const embed = new EmbedBuilder().setColor(a >= 0.15 ? 0x5ed38a : a <= -0.15 ? 0xe5484d : 0xd97757)
    .setTitle(`${self ? 'Ты' : name} для Клода — ${rel}`)
    .setDescription(`# ${score}/100\n${scale}\n`
      + `За неделю: **${trend > 0 ? '+' : ''}${trend}** · Место по отношению: **${place || '—'}** из **${others.length}**`
      + (next ? ` · До «${next[1]}»: **${Math.ceil(next[0] - score)}**` : ' · Максимальный статус 💖')
      + (line ? `\n\n> ${line}` : ''))
    .addFields(
      { name: '💬 Сообщений', value: `**${u.msg_count}**`, inline: true },
      { name: '📊 Доля чата', value: `**${((u.msg_count / total) * 100).toFixed(1)}%**`, inline: true },
      { name: '🤖 Ответов Клода', value: `**${u.bot_replies}**`, inline: true },
      { name: '😊 Тон сообщений', value: `**${u.sentiment_avg > 0 ? '+' : ''}${Math.round(u.sentiment_avg * 100)}**/100`, inline: true },
      { name: '🛡️ Токсичность', value: tox.ignoredMin ? `**${tox.level}** · игнор ${tox.ignoredMin} мин` : `**${tox.level}**`, inline: true },
      { name: '📅 Знакомы', value: `**${days}** дн.`, inline: true },
      { name: '🧠 Фактов', value: `**${factsCount}**`, inline: true },
      { name: '🔊 Войс за месяц', value: `**${Math.floor(voiceMin / 60)}** ч **${voiceMin % 60}** мин`, inline: true },
      { name: '📈 Сырое значение', value: `**${a.toFixed(2)}** (−1…1)`, inline: true },
      ...(facts.length ? [{ name: 'Что Клод помнит', value: facts.map((f) => `• ${f.fact}`).join('\n').slice(0, 1024) }] : []),
    )
    .setThumbnail(`attachment://claude-${mood}.gif`)
    .setFooter({ text: 'Очки растут от общения и добрых слов, падают от грубости и токсичности' });
  await it.editReply({ embeds: [embed], files: [gif(mood)] });
}

/* ---------- /pairs ---------- */
async function pairs(it) {
  const kind = it.options.getString('вид') || 'friends';
  await it.deferReply();
  const people = db.prepare(`SELECT * FROM users WHERE ignored = 0 AND id NOT LIKE 'panel-%' AND msg_count >= 10 AND last_seen > ?
    ORDER BY msg_count DESC LIMIT 16`).all(Date.now() - 30 * 864e5);
  if (people.length < 2) return it.editReply('Мало активных людей, чтобы кого-то свести 🤷');
  // все пары → оценка; дружба = общение + общие интересы, романтика = «судьба» + интересы + немного общения
  const all = [];
  for (let i = 0; i < people.length; i++) for (let j = i + 1; j < people.length; j++) {
    const sc = shipScore(people[i].id, people[j].id);
    const score = kind === 'romance' ? sc.score : Math.min(100, Math.round(sc.talk * 2 + sc.common * 1.4 + sc.fate * 0.25));
    all.push({ a: people[i], b: people[j], score, sc });
  }
  // жадное паросочетание: берём лучшие пары, пока все не разобраны
  all.sort((x, y) => y.score - x.score);
  const used = new Set();
  const chosen = [];
  for (const p of all) {
    if (used.has(p.a.id) || used.has(p.b.id)) continue;
    used.add(p.a.id); used.add(p.b.id);
    chosen.push(p);
  }
  const single = people.filter((p) => !used.has(p.id));
  const top = chosen[0];
  let comment = '';
  try {
    const res = await chat([
      { role: 'system', content: `${getSettings().persona}\n\nТы объявляешь ${kind === 'romance' ? 'шуточную «романтическую пару» сервера — по-доброму, мило, БЕЗ пошлости и без намёков на интим' : 'лучших друзей сервера'}. Одно-два весёлых предложения.` },
      { role: 'user', content: `Пара: ${top.a.display_name} (${top.a.summary || '—'}) и ${top.b.display_name} (${top.b.summary || '—'}). Совместимость ${top.score}%.` },
    ], { maxTokens: 160, temperature: 1, timeoutMs: 20000, deadlineMs: 30000 });
    comment = res.text.replace(/\[\[[^\]]*\]\]/g, '').trim();
  } catch { /* без комментария */ }
  const icon = kind === 'romance' ? '💘' : '🤝';
  const bar = (s) => (kind === 'romance' ? '❤️' : '🧡').repeat(Math.round(s / 20)) + '🖤'.repeat(5 - Math.round(s / 20));
  const shipName = (a, b) => a.display_name.slice(0, Math.ceil(a.display_name.length / 2)) + b.display_name.slice(Math.floor(b.display_name.length / 2));
  const embed = new EmbedBuilder().setColor(kind === 'romance' ? 0xe5484d : 0xd97757)
    .setTitle(kind === 'romance' ? '💘 Романтические пары сервера' : '🤝 Лучшие пары друзей')
    .setDescription(`**${icon} Пара сервера: ${top.a.display_name} × ${top.b.display_name}** — «${shipName(top.a, top.b)}», ${top.score}%`
      + (comment ? `\n> ${comment}` : '')
      + '\n\n' + chosen.slice(1).map((p, i) => `**${i + 2}.** ${p.a.display_name} × ${p.b.display_name} — ${p.score}% ${bar(p.score)}`).join('\n')
      + (single.length ? `\n\n🫥 Без пары: ${single.map((s) => s.display_name).join(', ')} — ${kind === 'romance' ? 'свободное сердце' : 'одинокий волк'}` : ''))
    .setFooter({ text: kind === 'romance' ? 'Шуточный расчёт: судьба + общие интересы + сколько общаетесь' : 'Расчёт: сколько общаетесь + общие интересы' })
    .setThumbnail(`attachment://claude-${kind === 'romance' ? 'love' : 'party'}.gif`);
  await it.editReply({ embeds: [embed], files: [gif(kind === 'romance' ? 'love' : 'party')], allowedMentions: { parse: [] } });
}

/* ---------- /panel ---------- */
async function panel(it) {
  if (getSettings().panel?.friendLogin === false) return it.reply({ content: 'Вход на сайт по ссылке сейчас выключен 🔒', flags: MessageFlags.Ephemeral });
  const name = it.member?.displayName || it.user.globalName || it.user.username;
  const token = createLoginToken(it.user.id, name);
  const url = `${panelUrl()}/login?t=${token}`;
  const local = /localhost|127\.0\.0\.1/.test(url);
  await it.reply({
    // <ссылка> и SuppressEmbeds — чтобы Discord не открывал её сам ради превью
    content: `🔑 Твоя личная ссылка на сайт Клода (работает 15 минут, один раз; потом ты останешься в системе на 90 дней):\n<${url}>`
      + (local ? '\n\n⚠️ Сайт пока открыт только на компьютере владельца бота — снаружи ссылка не откроется.' : '\n-# Адрес сайта меняется, когда бот перезапускается, — если ссылка не открылась, просто напиши /panel ещё раз.')
      + '\n\nНикому её не пересылай — по ней входят под твоим именем.',
    flags: MessageFlags.Ephemeral | MessageFlags.SuppressEmbeds,
  });
}

/* ---------- /meme ---------- */
async function meme(it) {
  if (getSettings().memes?.enabled === false) return it.reply({ content: 'Мемы выключены в настройках 🙃', flags: MessageFlags.Ephemeral });
  await it.deferReply();
  let text = it.options.getString('текст');
  let mood = it.options.getString('эмоция');
  const tpl = it.options.getString('шаблон');
  // мем-гифка: выбран шаблон или (без текста и шаблона) — в 60% случаев
  if (tpl && tpl !== 'png' || (!tpl && !text && !mood && Math.random() < 0.6)) {
    const g = text && tpl ? { id: tpl, texts: text.split('|').map((x) => x.trim()) } : await chatMemeGif(it.channelId, { template: tpl && tpl !== 'png' ? tpl : null });
    return it.editReply({ files: [new AttachmentBuilder(renderMemeGif(g.id, g.texts), { name: `claude-meme-${g.id}.gif` })] });
  }
  if (!text) {
    const j = await chatMemeText(it.channelId);
    text = `${j.top}|${j.bottom}`;
    if (!mood && j.mood) mood = j.mood;
  }
  const [top, bottom = ''] = text.split('|').map((s) => s.trim());
  const png = renderMeme({ top, bottom, mood: mood || getMood().label });
  await it.editReply({ files: [new AttachmentBuilder(png, { name: 'claude-meme.png' })] });
}

/** Мем по последним сообщениям канала: { top, bottom, mood } (ИИ; при ошибке — запасной) */
export async function chatMemeText(channelId) {
  let text, mood = null;
  {
    const recent = db.prepare('SELECT author_name, content FROM messages WHERE channel_id = ? AND is_bot = 0 ORDER BY created_at DESC LIMIT 30').all(channelId).reverse();
    try {
      const res = await chat([
        { role: 'system', content: `${getSettings().persona}\n\nПридумай короткий смешной мем про то, что происходит в чате (формат «верхняя подпись / нижняя подпись», каждая до 50 символов, без оскорблений). Ответь строго JSON: {"top": "...", "bottom": "...", "mood": "одно из: ${SPRITE_NAMES.join(', ')}"}` },
        { role: 'user', content: recent.map((m) => `${m.author_name}: ${(m.content || '').slice(0, 150)}`).join('\n') || 'В чате тихо.' },
      ], { json: true, maxTokens: 300, temperature: 1, timeoutMs: 20000, deadlineMs: 40000 });
      const j = JSON.parse(res.text.slice(res.text.indexOf('{'), res.text.lastIndexOf('}') + 1));
      text = `${j.top || ''}|${j.bottom || ''}`;
      if (!mood && SPRITE_NAMES.includes(j.mood)) mood = j.mood;
    } catch { text = 'Когда хотел пошутить|а нейронка устала'; }
  }
  const [top, bottom = ''] = text.split('|').map((s) => s.trim());
  return { top, bottom, mood };
}

/* ---------- /poll ---------- */
const polls = new Map(); // messageId -> {question, options, votes: Map(userId→idx), endsAt, closed}
const pollEmbed = (p, final = false) => {
  const total = p.votes.size;
  const counts = p.options.map((_, i) => [...p.votes.values()].filter((v) => v === i).length);
  const max = Math.max(...counts);
  return new EmbedBuilder().setColor(0xd97757).setTitle(`📊 ${p.question}`)
    .setDescription(p.options.map((o, i) => {
      const pc = total ? Math.round((counts[i] / total) * 100) : 0;
      return `${final && counts[i] === max && max > 0 ? '🏆' : `**${i + 1}.**`} ${o}\n\`${'█'.repeat(Math.round(pc / 10))}${'░'.repeat(10 - Math.round(pc / 10))}\` ${counts[i]} (${pc}%)`;
    }).join('\n\n') + (p.comment ? `\n\n> ${p.comment}` : ''))
    .setFooter({ text: final ? `Опрос завершён · голосов: ${total}` : `Голосов: ${total} · закончится ${new Date(p.endsAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: getSettings().personality.timezone })}` });
};

async function poll(it) {
  const options = it.options.getString('варианты').split(/[;\n]/).map((s) => s.trim()).filter(Boolean).slice(0, 5);
  if (options.length < 2) return it.reply({ content: 'Нужно хотя бы 2 варианта через «;»', flags: MessageFlags.Ephemeral });
  const minutes = it.options.getInteger('минут') || 10;
  await startPoll(async (payload) => (await it.reply({ ...payload, withResponse: true })).resource.message,
    { question: it.options.getString('вопрос'), options, minutes });
}

/** Запустить опрос: send(payload) → Message. Используется и командой /poll, и Клодом самим */
export async function startPoll(send, { question, options, minutes = 10, intro = '' }) {
  const p = { question: String(question).slice(0, 200), options: options.map((o) => String(o).slice(0, 80)), votes: new Map(), endsAt: Date.now() + minutes * 60e3 };
  const row = new ActionRowBuilder().addComponents(p.options.map((o, i) =>
    new ButtonBuilder().setCustomId(`poll:${i}`).setLabel(`${i + 1}. ${o}`.slice(0, 80)).setStyle(ButtonStyle.Primary)));
  const msg = await send({ content: intro || undefined, embeds: [pollEmbed(p)], components: [row], allowedMentions: { parse: [] } });
  polls.set(msg.id, p);
  setTimeout(async () => {
    p.closed = true;
    const counts = p.options.map((_, i) => [...p.votes.values()].filter((v) => v === i).length);
    try {
      const res = await chat([
        { role: 'system', content: `${getSettings().persona}\n\nПрокомментируй итог опроса одной весёлой фразой.` },
        { role: 'user', content: `Вопрос: ${p.question}\n${p.options.map((o, i) => `${o}: ${counts[i]}`).join('\n')}` },
      ], { maxTokens: 120, temperature: 1, timeoutMs: 20000, deadlineMs: 30000 });
      p.comment = res.text.replace(/\[\[[^\]]*\]\]/g, '').trim();
    } catch { /* без комментария */ }
    const done = ActionRowBuilder.from(row.toJSON());
    done.components.forEach((b) => b.setDisabled(true));
    await msg.edit({ embeds: [pollEmbed(p, true)], components: [done] }).catch(() => {});
    polls.delete(msg.id);
  }, minutes * 60e3).unref();
}

async function onPollButton(it) {
  const p = polls.get(it.message.id);
  if (!p || p.closed) { await it.reply({ content: 'Опрос уже закончился', flags: MessageFlags.Ephemeral }); return; }
  const idx = Number(it.customId.slice(5));
  if (p.votes.get(it.user.id) === idx) p.votes.delete(it.user.id); else p.votes.set(it.user.id, idx); // повторный клик — отменить голос
  await it.update({ embeds: [pollEmbed(p)] });
}

export async function onGameCommand(it) {
  const map = { quiz, roast, ship, rank, top, relation, pairs, panel, meme, poll };
  const fn = map[it.commandName];
  if (!fn) return false;
  try { await fn(it); } catch (e) {
    warn(`/${it.commandName}: ${e.message}`);
    const msg = { content: '😵 Что-то пошло не так, попробуй ещё раз чуть позже' };
    if (it.deferred || it.replied) await it.editReply(msg).catch(() => {}); else await it.reply({ ...msg, flags: MessageFlags.Ephemeral }).catch(() => {});
  }
  info(`/${it.commandName} от ${it.user.username}`);
  return true;
}
