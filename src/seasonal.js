/**
 * Новогодний сезон (1 декабря — 10 января):
 *  - Клод в шапке Санты, на GIF идёт снег, в ответах — праздничное настроение;
 *  - /advent — адвент-календарь: каждый день декабря открывается окошко с наградой;
 *  - снежки, снежная битва и общая ёлка — в newyear.js;
 *  - 31 декабря — Wrapped для сервера и каждого, в полночь — поздравление с Новым годом.
 */
import crypto from 'node:crypto';
import { SlashCommandBuilder, EmbedBuilder, MessageFlags, AttachmentBuilder } from 'discord.js';
import { Raster } from './pixel.js';
import { spriteCanvas } from './sprites.js';
import { db, kv } from './db.js';
import { getSettings } from './settings.js';
import { local, hash } from './time.js';
import { spriteGifPath } from './sprites.js';
import { chat } from './ai.js';
import { toPurse, purseCfg } from './purse.js';
import { info, warn } from './logger.js';

db.exec('CREATE TABLE IF NOT EXISTS advent (user_id TEXT, day TEXT, reward INTEGER, gift TEXT, PRIMARY KEY (user_id, day))');

export function festive(ts = Date.now()) {
  const mode = getSettings().seasonal?.mode || 'auto';
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  const { m, d } = local(ts);
  return m === 12 || (m === 1 && d <= 10);
}

/**
 * Какой сейчас праздник: 'newyear' (1 дек — 10 янв), 'halloween' (25 окт — 1 ноя), 'valentine' (10–15 фев) или null.
 * В настройках seasonal.mode: auto | on (= Новый год) | off | halloween | valentine — для проверки вручную.
 */
export function holiday(ts = Date.now()) {
  const mode = getSettings().seasonal?.mode || 'auto';
  if (mode === 'off') return null;
  if (mode === 'on' || mode === 'newyear') return 'newyear';
  if (mode === 'halloween' || mode === 'valentine') return mode;
  const { m, d } = local(ts);
  if (m === 12 || (m === 1 && d <= 10)) return 'newyear';
  if ((m === 10 && d >= 25) || (m === 11 && d === 1)) return 'halloween';
  if (m === 2 && d >= 10 && d <= 15) return 'valentine';
  return null;
}

/** Праздничные команды видны в Discord только в свой сезон — так они не занимают место в лимите 100 команд */
export function commandInSeason(name, ts = Date.now()) {
  const h = holiday(ts);
  if (name === 'advent' || name === 'snowball' || name === 'tree') return h === 'newyear';
  if (name === 'trick') return h === 'halloween';
  if (name === 'valentine') return h === 'valentine';
  return true;
}

export function daysToNewYear() {
  const { y, m, d } = local();
  const now = Date.UTC(y, m - 1, d);
  return Math.round((Date.UTC(y + 1, 0, 1) - now) / 864e5);
}

/** Добавка к системному промпту */
export function seasonalPrompt() {
  const hol = holiday();
  if (hol === 'halloween') {
    const { m, d } = local();
    return `Сейчас ${m === 10 && d === 31 ? 'ХЭЛЛОУИН!' : 'неделя Хэллоуина'} 🎃 На тебе тыква, вокруг летают летучие мыши. Иногда, к месту, шути жутковато-мило, упоминай тыквы, призраков и конфеты; можно предложить «/trick — кошелёк или жизнь». Не в каждом сообщении.`;
  }
  if (hol === 'valentine') {
    const { d } = local();
    return `${d === 14 ? 'Сегодня 14 февраля — День святого Валентина' : 'Скоро 14 февраля'} 💘 На тебе ободок с сердечками. Ты в романтичном настроении: иногда, к месту, упоминай валентинки (/valentine — отправить анонимно). Без пошлости, мило.`;
  }
  if (!festive()) return '';
  const { m, d } = local();
  if (m === 1) return 'Сейчас новогодние праздники — у тебя праздничное настроение, можно иногда поздравлять и вспоминать, как отмечали.';
  if (d === 31) return 'Сегодня 31 декабря! Новый год уже сегодня ночью — ты в предвкушении, иногда упоминай это.';
  return `Сейчас декабрь, до Нового года ${daysToNewYear()} дн. Ты в новогоднем настроении (на тебе шапка Санты): иногда, к месту, упоминай праздники, ёлку, подарки, снег. Не в каждом сообщении.`;
}

/* ---------- адвент-календарь ---------- */
const GIFTS = [
  'пиксельный снеговик ⛄', 'тёплые носки 🧦', 'мандаринка 🍊', 'кружка какао ☕', 'ёлочная игрушка 🎄', 'бенгальский огонь ✨',
  'имбирный пряник 🍪', 'снежок ❄️', 'новогодний свитер с Клодом 🧶', 'хлопушка 🎉', 'мешок конфет 🍬', 'пиксельная звезда ⭐',
  'варежки 🧤', 'плед 🛋️', 'гирлянда 💡', 'подарочная коробка 🎁', 'санки 🛷', 'олень на один день 🦌', 'колокольчик 🔔',
  'пиксельная ёлка 🎄', 'снежный шар 🔮', 'оливье 🥗', 'шампанское (детское) 🥂', 'фейерверк 🎆', 'пиксельный Дед Мороз 🎅',
  'тайный подарок от Клода 💝', 'кусочек северного сияния 🌌', 'ледяная корона 👑', 'новогоднее желание 🌠', 'часы, бьющие полночь 🕛', 'золотой мешок монет 💰',
];

export const seasonalCommands = [
  new SlashCommandBuilder().setName('advent').setDescription('Адвент-календарь Клода: открой окошко дня 🎁'),
  new SlashCommandBuilder().setName('trick').setDescription('🎃 Кошелёк или жизнь! (Хэллоуин) — сладость или пакость от Клода раз в день'),
  new SlashCommandBuilder().setName('valentine').setDescription('💘 Валентинка (10–15 февраля): Клод доставит её в личку')
    .addUserOption((o) => o.setName('кому').setDescription('Кому отправить').setRequired(true))
    .addStringOption((o) => o.setName('текст').setDescription('Что написать').setRequired(true).setMaxLength(500))
    .addBooleanOption((o) => o.setName('анонимно').setDescription('Не подписывать (по умолчанию — анонимно)').setRequired(false)),
].map((c) => c.toJSON());

function calendar(userId, y) {
  const opened = new Set(db.prepare('SELECT day FROM advent WHERE user_id = ? AND day LIKE ?').all(userId, `${y}-12-%`).map((r) => Number(r.day.slice(8))));
  const { m, d } = local();
  const today = m === 12 ? d : 0;
  const cells = [];
  for (let i = 1; i <= 31; i++) {
    const n = String(i).padStart(2, '0');
    cells.push(opened.has(i) ? `\`${n}\`✅` : i < today ? `\`${n}\`💨` : i === today ? `\`${n}\`🎁` : `\`${n}\`🔒`);
  }
  const rows = [];
  for (let i = 0; i < 31; i += 7) rows.push(cells.slice(i, i + 7).join(' '));
  return { text: rows.join('\n'), opened: opened.size };
}

async function advent(it, addCoins) {
  const { y, m, d, key } = local();
  if (m !== 12) {
    const left = m === 11 ? Math.round((Date.UTC(y, 11, 1) - Date.UTC(y, m - 1, d)) / 864e5) : null;
    return it.reply({
      content: m === 1 && d <= 10 ? '🎄 Адвент закончился — с Новым годом! Следующий откроется 1 декабря.'
        : `🔒 Адвент-календарь откроется **1 декабря**${left ? ` — через **${left}** дн.` : ''}. Каждый день — окошко с монетами и подарком!`,
      flags: MessageFlags.Ephemeral,
    });
  }
  const got = db.prepare('SELECT * FROM advent WHERE user_id = ? AND day = ?').get(it.user.id, key);
  if (got) {
    const cal = calendar(it.user.id, y);
    return it.reply({ content: `Сегодняшнее окошко уже открыто: **${got.gift}** и ${got.reward} 🪙\nЗавтра — новое!\n\n${cal.text}`, flags: MessageFlags.Ephemeral });
  }
  const gift = GIFTS[(d - 1 + (hash(it.user.id + y) % 5)) % GIFTS.length] || GIFTS[0];
  const reward = d === 31 ? 300 : d === 24 || d === 25 ? 150 : 20 + d * 3 + (hash(it.user.id + key) % 20);
  db.prepare('INSERT INTO advent (user_id, day, reward, gift) VALUES (?,?,?,?)').run(it.user.id, key, reward, gift);
  addCoins(it.user.id, reward, `адвент ${key}`);
  const cal = calendar(it.user.id, y);
  const embed = new EmbedBuilder().setColor(0xd93a3a).setTitle(`🎁 Окошко №${d} открыто!`)
    .setDescription(`Внутри: **${gift}** и **${reward}** 🪙\n\n${cal.text}\n\nОткрыто окошек: **${cal.opened}**/31 · до Нового года **${daysToNewYear()}** дн.`)
    .setThumbnail('attachment://claude-party.gif');
  await it.reply({ embeds: [embed], files: [new AttachmentBuilder(spriteGifPath('party'), { name: 'claude-party.gif' })] });
}

export async function onSeasonalCommand(it, { addCoins }) {
  if (it.commandName === 'advent') await advent(it, addCoins);
  else if (it.commandName === 'trick') await trick(it, addCoins);
  else if (it.commandName === 'valentine') await valentine(it, addCoins);
  else return false;
  return true;
}

/* ---------- Хэллоуин: кошелёк или жизнь ---------- */
const rnd = (n) => crypto.randomInt(n);
const TREATS = ['🍬 леденец', '🍫 шоколадку', '🍭 чупа-чупс', '🧁 кекс с паутинкой', '🍎 карамельное яблоко', '🎃 тыквенный пирог', '🍪 печенье-призрак'];
const TRICKS = [
  { text: 'Клод спрятал часть твоих монет в тыкву и забыл, в какую 🎃', coins: [15, 40] },
  { text: 'Призрак Клода будет ходить за тобой целый час 👻', haunt: 60 },
  { text: 'Летучая мышь утащила твою сладость… и пару монет 🦇', coins: [10, 25] },
  { text: 'Ты наступил(а) в зелье ведьмы — теперь час будешь «заколдован(а)» 🧪', haunt: 60 },
];
/** Заколдованный человек: Клод ставит 👻 на его сообщения */
export const hauntOn = (uid) => (kv.get(`haunt:${uid}`) || 0) > Date.now();

async function trick(it, addCoins) {
  if (holiday() !== 'halloween') return it.reply({ content: '🎃 «Кошелёк или жизнь» работает только на Хэллоуин (25 октября — 1 ноября). Приходи в октябре! 👻', flags: MessageFlags.Ephemeral });
  const { key } = local();
  const k = `trick:${it.user.id}:${key}`;
  if (kv.get(k)) return it.reply({ content: '🎃 Сегодня ты уже стучал(а) в мою дверь. Приходи завтра! 👻', flags: MessageFlags.Ephemeral });
  kv.set(k, 1);
  const me = it.member?.displayName || it.user.username;
  if (rnd(100) < 65) {
    const treat = TREATS[rnd(TREATS.length)];
    const coins = 20 + rnd(61);
    addCoins(it.user.id, coins, 'хэллоуин: сладость');
    return it.reply({ content: `🎃 **${me}**: «Кошелёк или жизнь!»\n🍬 Клод выносит ${treat} и **+${coins}** 🪙 — сладость! Счастливого Хэллоуина 🧡`, files: [new AttachmentBuilder(spriteGifPath('happy'), { name: 'claude.gif' })], allowedMentions: { parse: [] } });
  }
  const t = TRICKS[rnd(TRICKS.length)];
  let extra = '';
  if (t.coins) {
    const want = t.coins[0] + rnd(t.coins[1] - t.coins[0] + 1);
    const before = db.prepare('SELECT coins FROM wallet WHERE user_id = ?').get(it.user.id)?.coins || 0;
    const lose = Math.min(want, before);
    if (lose) { addCoins(it.user.id, -lose, 'хэллоуин: пакость'); toPurse(lose, 'праздники', 'пакость', it.user.id); }
    extra = lose ? ` **−${lose}** 🪙` : ' (но у тебя и так пусто 😅)';
  }
  if (t.haunt) kv.set(`haunt:${it.user.id}`, Date.now() + t.haunt * 60e3);
  return it.reply({ content: `🎃 **${me}**: «Кошелёк или жизнь!»\n😈 **Пакость!** ${t.text}${extra}`, files: [new AttachmentBuilder(spriteGifPath('cool'), { name: 'claude.gif' })], allowedMentions: { parse: [] } });
}

/* ---------- 14 февраля: валентинки ---------- */
export function renderValentine(from) {
  const W = 360, H = 240, r = new Raster(W, H, '#3a0f22');
  r.rect(6, 6, W - 12, H - 12, '#ffe3ee');
  r.frame(6, 6, W - 12, H - 12, 4, '#e5484d');
  const heart = ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'];
  const drawHeart = (x, y, k, c) => heart.forEach((row, j) => [...row].forEach((p, i) => { if (p === '#') r.rect(x + i * k, y + j * k, k, k, c); }));
  [[20, 20, 3, '#ff7eb6'], [300, 26, 4, '#e5484d'], [30, 170, 4, '#e5484d'], [296, 172, 3, '#ff7eb6'], [70, 70, 2, '#ffb3d1'], [270, 110, 2, '#ffb3d1']].forEach(([x, y, k, c]) => drawHeart(x, y, k, c));
  r.sprite(spriteCanvas('love'), W / 2 - 52, 30, 4);
  r.text('ВАЛЕНТИНКА', W / 2, 150, { k: 3, color: '#c2185b', align: 'center' });
  r.text(from ? `ОТ: ${from}` : 'ОТ ТАЙНОГО ПОКЛОННИКА', W / 2, 186, { k: 2, color: '#7a2a4a', align: 'center' });
  r.text('ДОСТАВЛЕНО КЛОДОМ', W / 2, 210, { k: 1, color: '#a8607e', align: 'center' });
  return r.png();
}

async function valentine(it, addCoins) {
  if (holiday() !== 'valentine') return it.reply({ content: '💘 Валентинки принимаются с 10 по 15 февраля. Копи нежность до февраля 🙂', flags: MessageFlags.Ephemeral });
  const to = it.options.getUser('кому');
  const text = String(it.options.getString('текст') || '').replace(/@(everyone|here)/g, '@\u200b$1').slice(0, 500);
  const anon = it.options.getBoolean('анонимно') ?? true;
  if (to.bot) return it.reply({ content: to.id === it.client.user.id ? '🥹 Мне? Спасибо… но я и так тебя люблю 💘' : 'Боты не умеют любить 🤖', flags: MessageFlags.Ephemeral });
  if (to.id === it.user.id) return it.reply({ content: 'Любить себя важно! Но валентинку — кому-то другому 🙂', flags: MessageFlags.Ephemeral });
  const { key } = local();
  const k = `val:${it.user.id}:${key}`;
  const n = kv.get(k) || 0;
  if (n >= 5) return it.reply({ content: 'Не больше 5 валентинок в день 💌', flags: MessageFlags.Ephemeral });
  const price = 10;
  const have = db.prepare('SELECT coins FROM wallet WHERE user_id = ?').get(it.user.id)?.coins || 0;
  if (have < price) return it.reply({ content: `Валентинка стоит ${price} 🪙, а у тебя ${have}`, flags: MessageFlags.Ephemeral });
  addCoins(it.user.id, -price, 'валентинка');
  toPurse(price, 'праздники', 'валентинка', it.user.id);
  kv.set(k, n + 1);
  const from = anon ? null : (it.member?.displayName || it.user.username);
  const files = [new AttachmentBuilder(renderValentine(from), { name: 'valentine.png' })];
  const body = `💌 **Тебе валентинка!**${from ? ` От **${from}**` : ' От тайного поклонника 🤫'}\n\n> ${text.replace(/\n/g, '\n> ')}`;
  let delivered = true;
  await to.send({ content: body, files }).catch(() => { delivered = false; });
  if (!delivered) await it.channel?.send({ content: `<@${to.id}>, ${body.replace('💌 **Тебе валентинка!**', '💌 **тебе валентинка!**')}`, files, allowedMentions: { users: [to.id] } }).catch(() => {});
  const got = (kv.get(`valGot:${local().y}`) || {});
  got[to.id] = (got[to.id] || 0) + 1;
  kv.set(`valGot:${local().y}`, got);
  return it.reply({ content: `💘 Валентинка ${delivered ? 'доставлена в личку' : 'доставлена в чат (личка закрыта)'}${anon ? ' — анонимно' : ''}!`, flags: MessageFlags.Ephemeral });
}

/* ---------- 31 декабря и полночь ---------- */
export async function seasonalTick(bot, { mainChannelId, postWrapped }) {
  if (!bot?.isReady() || getSettings().seasonal?.mode === 'off') return;
  const { y, m, d, h } = local();
  const ch = mainChannelId();
  if (!ch) return;
  const wh = getSettings().wrapped?.hour ?? 15;
  if (m === 12 && d === 31 && h >= wh && getSettings().wrapped?.enabled !== false && kv.get('wrappedYear') !== y) {
    kv.set('wrappedYear', y);
    await postWrapped({ channelId: ch, year: y }).catch((e) => warn(`Wrapped: ${e.message}`));
  }
  // Хэллоуин и 14 февраля: поздравление утром, вечером 14-го — кому пришло больше всего валентинок
  const greet = m === 10 && d === 31 && h >= 10 ? 'halloween' : m === 2 && d === 14 && h >= 10 ? 'valentine' : null;
  if (greet && holiday() === greet && kv.get(`greet:${greet}`) !== y) {
    kv.set(`greet:${greet}`, y);
    let text = greet === 'halloween' ? '🎃 **С Хэллоуином!** Сегодня можно всё: пугать, наряжаться и выпрашивать сладости — /trick 👻' : '💘 **С Днём святого Валентина!** Не стесняйтесь говорить тёплые слова — можно анонимно через /valentine 🥰';
    try {
      const res = await chat([
        { role: 'system', content: `${getSettings().persona}\n\nСегодня ${greet === 'halloween' ? 'Хэллоуин' : '14 февраля, День святого Валентина'}. Напиши короткое поздравление для сервера друзей: 2–3 предложения, с юмором, ${greet === 'halloween' ? 'жутковато-мило, предложи /trick' : 'мило и без пошлости, предложи /valentine'}.` },
        { role: 'user', content: 'Поздравь всех!' },
      ], { maxTokens: 250, temperature: 1, timeoutMs: 30000, deadlineMs: 60000 });
      const t = res.text.replace(/\[\[[^\]]*\]\]/g, '').trim();
      if (t) text = `${greet === 'halloween' ? '🎃' : '💘'} ${t}`;
    } catch { /* запасной текст */ }
    await bot.send(ch, { content: text, files: [new AttachmentBuilder(spriteGifPath(greet === 'halloween' ? 'cool' : 'love'), { name: 'claude.gif' })] }).catch((e) => warn(`Праздник: ${e.message}`));
  }
  if (m === 2 && d === 14 && h >= 21 && kv.get('valTop') !== y) {
    kv.set('valTop', y);
    const got = Object.entries(kv.get(`valGot:${y}`) || {}).sort((a, b) => b[1] - a[1]);
    if (got.length) {
      const total = got.reduce((a, [, n]) => a + n, 0);
      const [topId, topN] = got[0];
      await bot.send(ch, { content: `💘 Итоги Дня влюблённых: Клод доставил **${total}** валентинок! Больше всех получил(а) <@${topId}> — **${topN}** 💌 Кто-то тебя очень ценит 🥰`, allowedMentions: { users: [topId] } }).catch(() => {});
    }
  }
  if (m === 1 && d === 1 && h < 3 && kv.get('newYear') !== y) {
    kv.set('newYear', y);
    let text = `🎆 **С Новым ${y} годом!** 🎆\nПусть в этом году будет больше мемов, войса и хороших людей рядом. Я рад, что я с вами 🧡`;
    try {
      const res = await chat([
        { role: 'system', content: `${getSettings().persona}\n\nСейчас полночь, наступил ${y} год. Напиши тёплое праздничное поздравление для своего сервера друзей: 2–4 предложения, с юмором, без пафоса.` },
        { role: 'user', content: 'Поздравь всех с Новым годом!' },
      ], { maxTokens: 300, temperature: 1, timeoutMs: 30000, deadlineMs: 60000 });
      const t = res.text.replace(/\[\[[^\]]*\]\]/g, '').trim();
      if (t) text = `🎆 ${t}`;
    } catch { /* запасной текст */ }
    await bot.send(ch, { content: text, files: [new AttachmentBuilder(spriteGifPath('party'), { name: 'claude-party.gif' })] }).catch((e) => warn(`С Новым годом: ${e.message}`));
    info('Отправлено поздравление с Новым годом');
  }
}
