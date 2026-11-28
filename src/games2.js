/**
 * Игры второй волны:
 *  - /guess — угадай, кто из сервера это написал (реальные фразы из истории);
 *  - /wordle — слово дня из 5 букв, ввод через окошко, рейтинг;
 *  - /duel — дуэль на кубиках, ставка — XP.
 */
import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags,
  ModalBuilder, TextInputBuilder, TextInputStyle, AttachmentBuilder,
} from 'discord.js';
import { db, getUser } from './db.js';
import { local, hash, fmtDate } from './time.js';
import { addCoins, COIN } from './economy.js';
import { bump, counter, getLevel, addXp } from './levels.js';
import { spriteGifPath } from './sprites.js';
import { modGif } from './modgifs.js';
import { info } from './logger.js';

const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const games2Commands = [
  new SlashCommandBuilder().setName('guess').setDescription('Угадай, кто из сервера это написал'),
  new SlashCommandBuilder().setName('wordle').setDescription('Слово дня: угадай слово из 5 букв за 6 попыток'),
  new SlashCommandBuilder().setName('duel').setDescription('Дуэль на кубиках — ставка в XP')
    .addUserOption((o) => o.setName('кого').setDescription('Кого вызвать').setRequired(true))
    .addIntegerOption((o) => o.setName('ставка').setDescription('Сколько XP на кону (по умолчанию 50)').setMinValue(10).setMaxValue(1000).setRequired(false)),
].map((c) => c.toJSON());

/* =================== /guess =================== */
const guesses = new Map(); // messageId -> {answer, text, ts, right: [], tried: Set, done}
const GUESS_SEC = 45;

async function guess(it) {
  const authors = db.prepare(`SELECT author_id FROM messages WHERE is_bot = 0 AND author_id NOT LIKE 'panel-%'
    GROUP BY author_id HAVING COUNT(*) >= 20`).all().map((r) => r.author_id).filter((id) => !getUser(id)?.ignored);
  if (authors.length < 2) return it.reply({ content: 'Мало людей в истории чата для этой игры 🤔', flags: MessageFlags.Ephemeral });
  let row = null;
  for (let i = 0; i < 6 && !row; i++) {
    row = db.prepare(`SELECT id, author_id, content, created_at FROM messages WHERE is_bot = 0 AND author_id = ?
      AND length(content) BETWEEN 25 AND 220 AND content NOT LIKE '%http%' AND content NOT LIKE '%[вложение:%' AND content NOT LIKE '%<@%'
      AND content NOT LIKE '/%' ORDER BY RANDOM() LIMIT 1`).get(authors[Math.floor(Math.random() * authors.length)]);
    if (row && (row.content.match(/[\p{L}]+/gu) || []).length < 4) row = null;
  }
  if (!row) return it.reply({ content: 'Не нашёл подходящую фразу, попробуй ещё раз', flags: MessageFlags.Ephemeral });
  const options = shuffle([row.author_id, ...shuffle(authors.filter((a) => a !== row.author_id)).slice(0, 3)]);
  const buttons = new ActionRowBuilder().addComponents(options.map((id) =>
    new ButtonBuilder().setCustomId(`guess:${id}`).setLabel(nameOf(id).slice(0, 80)).setStyle(ButtonStyle.Secondary)));
  const embed = new EmbedBuilder().setColor(0x62a8ff).setTitle('🕵️ Кто это написал?')
    .setDescription(`> ${row.content.replace(/\n/g, '\n> ')}\n\nУ каждого одна попытка · ⏳ ${GUESS_SEC} с\nПервый угадавший: **+20** ${COIN}, остальные: **+10** ${COIN}`);
  const resp = await it.reply({ embeds: [embed], components: [buttons], withResponse: true });
  const msg = resp.resource.message;
  const g = { answer: row.author_id, text: row.content, ts: row.created_at, right: [], wrong: 0, tried: new Set(), done: false };
  guesses.set(msg.id, g);
  setTimeout(async () => {
    g.done = true;
    guesses.delete(msg.id);
    const done = ActionRowBuilder.from(buttons.toJSON());
    done.components.forEach((b) => b.setDisabled(true).setStyle(b.data.custom_id === `guess:${g.answer}` ? ButtonStyle.Success : ButtonStyle.Secondary));
    const res = EmbedBuilder.from(embed).setTitle(`🕵️ Это был(а) ${nameOf(g.answer)}!`)
      .setDescription(`> ${g.text.replace(/\n/g, '\n> ')}\n— **${nameOf(g.answer)}**, ${fmtDate(g.ts)}\n\n${g.right.length
        ? `✅ Угадали: ${g.right.map((r, i) => `**${r}**${i === 0 ? ' 🥇' : ''}`).join(', ')}` : '❌ Никто не угадал!'}${g.wrong ? ` · мимо: ${g.wrong}` : ''}`);
    await msg.edit({ embeds: [res], components: [done] }).catch(() => {});
  }, GUESS_SEC * 1000).unref();
}

async function onGuessButton(it) {
  const g = guesses.get(it.message.id);
  if (!g || g.done) return it.reply({ content: 'Раунд закончился — запусти новый: /guess', flags: MessageFlags.Ephemeral });
  if (g.tried.has(it.user.id)) return it.reply({ content: 'Ты уже ответил 😉', flags: MessageFlags.Ephemeral });
  g.tried.add(it.user.id);
  const pick = it.customId.slice(6);
  if (it.user.id === g.answer) return it.reply({ content: 'Это же твоё сообщение 😄 Не считается!', flags: MessageFlags.Ephemeral });
  if (pick !== g.answer) { g.wrong++; return it.reply({ content: '❌ Мимо! Ответ — когда закончится время', flags: MessageFlags.Ephemeral }); }
  const first = !g.right.length;
  g.right.push(it.member?.displayName || it.user.username);
  addCoins(it.user.id, first ? 20 : 10, '/guess');
  bump(it.user.id, 'guess_correct');
  return it.reply({ content: `✅ Верно! +${first ? 20 : 10} ${COIN}`, flags: MessageFlags.Ephemeral });
}

/* =================== /wordle =================== */
db.exec('CREATE TABLE IF NOT EXISTS wordle (user_id TEXT, day TEXT, guesses TEXT, solved INTEGER DEFAULT 0, PRIMARY KEY (user_id, day))');
const WORDS = `книга лампа кошка мышка ветер дождь город поезд игрок пицца замок танец песня радио школа повар сокол месяц атлас робот
пират берег комар лодка метро океан слово экран мечта огонь банан арбуз лимон салат сахар чайка зебра панда олень багаж билет бочка
вилка волна ворон голос гроза диван дверь завод запах зерно кефир класс клоун кубок лапша мешок молот мороз мотор нитка носок обувь
озеро палец парус песок порог почта пульт пятно ручка рынок сапог свеча склад сосна спорт стена стиль сумка тесто топор улица успех
фрукт хобби чашка шапка шарик шутка ягода якорь череп маска магия шашка карта кубик шахта лавка фильм сцена актер ролик канал чипсы
сырок блоха весна осень вечер утюг`.split(/\s+/).filter((w) => w.length === 5);
const MAX_TRIES = 6;
const norm = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').trim();
const wordOfDay = (key) => WORDS[hash(`wordle:${key}`) % WORDS.length];

function score(guessW, answer) {
  const res = Array(5).fill('⬛');
  const left = {};
  for (let i = 0; i < 5; i++) { if (guessW[i] === answer[i]) res[i] = '🟩'; else left[answer[i]] = (left[answer[i]] || 0) + 1; }
  for (let i = 0; i < 5; i++) if (res[i] !== '🟩' && left[guessW[i]]) { res[i] = '🟨'; left[guessW[i]]--; }
  return res;
}

function wordleState(userId, key) {
  const r = db.prepare('SELECT * FROM wordle WHERE user_id = ? AND day = ?').get(userId, key);
  return { guesses: r ? JSON.parse(r.guesses) : [], solved: !!r?.solved };
}

function wordleView(userId) {
  const { key } = local();
  const answer = wordOfDay(key);
  const st = wordleState(userId, key);
  const lines = st.guesses.map((g) => `${score(g, answer).join('')}  \`${g.toUpperCase().split('').join(' ')}\``);
  for (let i = st.guesses.length; i < MAX_TRIES; i++) lines.push('⬜⬜⬜⬜⬜');
  const used = new Map();
  for (const g of st.guesses) score(g, answer).forEach((c, i) => {
    const prev = used.get(g[i]);
    if (prev !== '🟩' && !(prev === '🟨' && c === '⬛')) used.set(g[i], c);
  });
  const abc = 'йцукенгшщзхъфывапролджэячсмитьбю'.split('').map((ch) => (used.get(ch) === '⬛' ? '·' : used.has(ch) ? ch.toUpperCase() : ch)).join(' ');
  const over = st.solved || st.guesses.length >= MAX_TRIES;
  const top = db.prepare(`SELECT user_id, COUNT(*) AS wins, AVG(json_array_length(guesses)) AS avg FROM wordle WHERE solved = 1
    GROUP BY user_id ORDER BY wins DESC, avg ASC LIMIT 5`).all();
  const embed = new EmbedBuilder().setColor(st.solved ? 0x5ed38a : 0xd97757)
    .setTitle(`🟩 Слово дня · ${key.slice(8)}.${key.slice(5, 7)}`)
    .setDescription(`${lines.join('\n')}\n\n${st.solved ? `🎉 **Угадал(а) за ${st.guesses.length}/${MAX_TRIES}!** Новое слово — завтра.`
      : over ? `😵 Попытки кончились. Слово было: **${answer.toUpperCase()}**` : `Попытка **${st.guesses.length + 1}**/${MAX_TRIES} · жми «Ввести слово»`}\n\n\`${abc}\``)
    .addFields({ name: '🏆 Рейтинг (побед · в среднем попыток)', value: top.map((t, i) => `${i + 1}. ${nameOf(t.user_id)} — ${t.wins} · ${Number(t.avg).toFixed(1)}`).join('\n') || 'пока пусто' })
    .setFooter({ text: '🟩 буква на месте · 🟨 есть в слове · ⬛ нет · награда: до 100 монет' });
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('wordle:open').setLabel('✏️ Ввести слово').setStyle(ButtonStyle.Primary).setDisabled(over));
  return { embeds: [embed], components: [row] };
}

async function wordle(it) {
  await it.reply({ ...wordleView(it.user.id), flags: MessageFlags.Ephemeral });
}

async function onWordleButton(it) {
  const modal = new ModalBuilder().setCustomId('wordle:submit').setTitle('Слово дня')
    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('word').setLabel('Слово из 5 букв')
      .setStyle(TextInputStyle.Short).setMinLength(5).setMaxLength(5).setRequired(true)));
  await it.showModal(modal);
}

async function onWordleSubmit(it) {
  const w = norm(it.fields.getTextInputValue('word'));
  const { key } = local();
  const answer = wordOfDay(key);
  const st = wordleState(it.user.id, key);
  if (st.solved || st.guesses.length >= MAX_TRIES) return it.update(wordleView(it.user.id));
  if (!/^[а-я]{5}$/.test(w) || !/[аеиоуыэюя]/.test(w)) return it.reply({ content: 'Нужно русское слово из 5 букв 🙂', flags: MessageFlags.Ephemeral });
  if (st.guesses.includes(w)) return it.reply({ content: 'Это слово уже было', flags: MessageFlags.Ephemeral });
  st.guesses.push(w);
  const solved = w === answer;
  db.prepare(`INSERT INTO wordle (user_id, day, guesses, solved) VALUES (?,?,?,?)
    ON CONFLICT(user_id, day) DO UPDATE SET guesses = excluded.guesses, solved = excluded.solved`).run(it.user.id, key, JSON.stringify(st.guesses), solved ? 1 : 0);
  await it.update(wordleView(it.user.id));
  if (solved || st.guesses.length >= MAX_TRIES) {
    bump(it.user.id, 'wordle_played');
    const grid = st.guesses.map((g) => score(g, answer).join('')).join('\n');
    if (solved) {
      const reward = [0, 100, 80, 60, 45, 30, 20][st.guesses.length];
      addCoins(it.user.id, reward, 'wordle');
      bump(it.user.id, 'wordle_wins');
      if (st.guesses.length === 1) bump(it.user.id, 'wordle_first');
      await it.channel?.send({ content: `🟩 **${it.member?.displayName || it.user.username}** разгадал(а) слово дня за **${st.guesses.length}/${MAX_TRIES}**! +${reward} ${COIN}\n${grid}\nСыграть: **/wordle**`, allowedMentions: { parse: [] } }).catch(() => {});
    } else {
      await it.channel?.send({ content: `😵 **${it.member?.displayName || it.user.username}** не осилил(а) слово дня\n${grid}`, allowedMentions: { parse: [] } }).catch(() => {});
    }
  }
}

/* =================== /duel =================== */
const duels = new Map(); // messageId -> {a, b, stake, state}
const DICE = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
const d6 = () => 1 + Math.floor(Math.random() * 6);

async function duel(it) {
  const target = it.options.getUser('кого');
  const stake = it.options.getInteger('ставка') || 50;
  if (target.bot || target.id === it.user.id) return it.reply({ content: target.bot ? 'С ботами не дерусь — у нас кубики честные 😏' : 'Дуэль с самим собой? Смело, но нет 😄', flags: MessageFlags.Ephemeral });
  const xa = getLevel(it.user.id).xp, xb = getLevel(target.id).xp;
  if (xa < stake) return it.reply({ content: `У тебя всего ${xa} XP — ставка слишком большая`, flags: MessageFlags.Ephemeral });
  if (xb < stake) return it.reply({ content: `У ${nameOf(target.id)} только ${xb} XP — уменьши ставку`, flags: MessageFlags.Ephemeral });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('duel:yes').setLabel('⚔️ Принять').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('duel:no').setLabel('🏳️ Отказаться').setStyle(ButtonStyle.Secondary),
  );
  const a = it.member?.displayName || it.user.username;
  const resp = await it.reply({
    content: `<@${target.id}>`,
    embeds: [new EmbedBuilder().setColor(0xe5484d).setTitle('⚔️ Вызов на дуэль!')
      .setDescription(`**${a}** вызывает **${nameOf(target.id) || target.username}** на дуэль на кубиках!\nСтавка: **${stake} XP**\n\nТри раунда по 2 кубика, кто выиграет больше раундов — забирает ставку.\n⏳ 60 секунд на ответ`)],
    components: [row], allowedMentions: { users: [target.id] }, withResponse: true,
  });
  const msg = resp.resource.message;
  const d = { a: it.user.id, b: target.id, aName: a, bName: nameOf(target.id) || target.username, stake, state: 'wait' };
  duels.set(msg.id, d);
  setTimeout(() => {
    if (d.state !== 'wait') return;
    d.state = 'expired'; duels.delete(msg.id);
    msg.edit({ content: '', embeds: [new EmbedBuilder().setColor(0x6f655b).setTitle('⚔️ Дуэль не состоялась').setDescription(`${d.bName} не ответил(а) вовремя 🐔`)], components: [] }).catch(() => {});
  }, 60e3).unref();
}

async function onDuelButton(it) {
  const d = duels.get(it.message.id);
  if (!d || d.state !== 'wait') return it.reply({ content: 'Эта дуэль уже неактуальна', flags: MessageFlags.Ephemeral });
  if (it.user.id !== d.b) return it.reply({ content: 'Это не тебя вызвали 😉', flags: MessageFlags.Ephemeral });
  if (it.customId === 'duel:no') {
    d.state = 'declined'; duels.delete(it.message.id);
    return it.update({ content: '', embeds: [new EmbedBuilder().setColor(0x6f655b).setTitle('🏳️ Дуэль отклонена').setDescription(`${d.bName} решил(а) не рисковать`)], components: [] });
  }
  if (getLevel(d.a).xp < d.stake || getLevel(d.b).xp < d.stake) {
    d.state = 'cancel'; duels.delete(it.message.id);
    return it.update({ content: '', embeds: [new EmbedBuilder().setTitle('Дуэль отменена').setDescription('У кого-то уже не хватает XP на ставку')], components: [] });
  }
  d.state = 'fight';
  const log = [];
  let wa = 0, wb = 0, round = 0;
  const view = (title, extra = '') => ({
    content: '',
    embeds: [new EmbedBuilder().setColor(0xe5484d).setTitle(title)
      .setDescription(`**${d.aName}** vs **${d.bName}** · ставка **${d.stake} XP**\n\n${log.join('\n')}${extra}`)],
    components: [],
  });
  await it.update(view('⚔️ Дуэль началась!'));
  while ((wa < 2 && wb < 2) && round < 7) {
    round++;
    await sleep(1400);
    const ra = [d6(), d6()], rb = [d6(), d6()];
    const sa = ra[0] + ra[1], sb = rb[0] + rb[1];
    const r = sa > sb ? (wa++, `→ **${d.aName}**`) : sb > sa ? (wb++, `→ **${d.bName}**`) : '→ ничья, переброс';
    log.push(`Раунд ${round}: ${DICE[ra[0]]}${DICE[ra[1]]} **${sa}** : **${sb}** ${DICE[rb[0]]}${DICE[rb[1]]} ${r}`);
    await it.message.edit(view(`⚔️ Счёт ${wa}:${wb}`)).catch(() => {});
  }
  const winner = wa > wb ? d.a : d.b, loser = winner === d.a ? d.b : d.a;
  const wName = winner === d.a ? d.aName : d.bName, lName = winner === d.a ? d.bName : d.aName;
  addXp(loser, -d.stake);
  const res = addXp(winner, d.stake);
  bump(winner, 'duel_wins'); bump(loser, 'duel_losses');
  duels.delete(it.message.id);
  await sleep(800);
  await it.message.edit({
    ...view(`🏆 Победил(а) ${wName}!`, `\n\n**${wName}** забирает **${d.stake} XP** у **${lName}**${res.level > res.before ? `\n⬆️ ${wName} теперь **${res.level} уровня**!` : ''}\nПобед в дуэлях: ${counter(winner, 'duel_wins')}`),
    files: modGif('duel', { sub: [wName, `+${d.stake} XP`] }),
  }).catch(() => {});
  info(`⚔️ Дуэль: ${wName} победил ${lName} (${d.stake} XP)`);
}

/* =================== маршрутизация =================== */
export async function onGames2Command(it) {
  const fn = { guess, wordle, duel }[it.commandName];
  if (!fn) return false;
  await fn(it);
  return true;
}

export async function onGames2Component(it) {
  const id = it.customId || '';
  if (it.isButton?.() && id.startsWith('guess:')) { await onGuessButton(it); return true; }
  if (it.isButton?.() && id === 'wordle:open') { await onWordleButton(it); return true; }
  if (it.isModalSubmit?.() && id === 'wordle:submit') { await onWordleSubmit(it); return true; }
  if (it.isButton?.() && id.startsWith('duel:')) { await onDuelButton(it); return true; }
  return false;
}
