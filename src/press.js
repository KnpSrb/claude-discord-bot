/**
 * Клод-журналист:
 *  /confess текст — анонимное признание: Клод публикует его от своего имени (автор нигде не сохраняется);
 *  /profile [кто] — карточка-картинка: уровень, монеты, ачивки, лучший друг, любимые каналы, мнение Клода;
 *  «Вестник сервера» — по воскресеньям газета-картинка: главное за неделю, герой и цитата недели, курс монеты. /vestnik — свежий номер.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SlashCommandBuilder, EmbedBuilder, MessageFlags, AttachmentBuilder, ChannelType } from 'discord.js';
import { db, kv, getUser, DATA_DIR } from './db.js';
import { getSettings } from './settings.js';
import { chat } from './ai.js';
import { local, fmtDate } from './time.js';
import { Raster } from './pixel.js';
import { spriteCanvas, spriteGifPath } from './sprites.js';
import { getLevel, xpFor, TIERS, tierForLevel, userAchievements } from './levels.js';
import { wallet, COIN } from './economy.js';
import { relationLabel } from './memory.js';
import { interactionGraph } from './social.js';
import { redactSecrets } from './guardian.js';
import { info, warn } from './logger.js';

const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const eph = (it, content) => it.reply({ content, flags: MessageFlags.Ephemeral });

/* ============================ /confess ============================ */
const confessCfg = () => ({ enabled: true, perDay: 3, ...(getSettings().confess || {}) });
// счётчик — по хешу id с солью, которая меняется каждый день: по нему нельзя узнать автора
const dayHash = (uid) => crypto.createHash('sha256').update(`${uid}:${local().key}:${kv.get('confessSalt') || (kv.set('confessSalt', crypto.randomBytes(16).toString('hex')), kv.get('confessSalt'))}`).digest('hex').slice(0, 16);
const CONFESS_COLORS = [0xff7eb6, 0xa77bff, 0x62a8ff, 0x5ed38a, 0xffd34d, 0xff9f43];

async function confess(it) {
  const c = confessCfg();
  if (!c.enabled) return eph(it, 'Признания сейчас выключены');
  if (!it.guild) return eph(it, 'Признания публикуются на сервере');
  let text = String(it.options.getString('текст') || '').trim();
  if (text.length < 3) return eph(it, 'Слишком коротко 🙂');
  const h = dayHash(it.user.id);
  const used = kv.get(`confess:${h}`) || 0;
  if (used >= c.perDay) return eph(it, `Не больше ${c.perDay} признаний в день 🤫`);
  text = redactSecrets(text).replace(/@(everyone|here)/g, '@​$1').replace(/<@[!&]?\d+>/g, '[кто-то]').slice(0, 1500);
  if (/(https?:\/\/|discord\.gg)/i.test(text)) return eph(it, 'Без ссылок, пожалуйста — признание, а не реклама 🙂');
  kv.set(`confess:${h}`, used + 1);
  const n = (kv.get('confessCount') || 0) + 1;
  kv.set('confessCount', n);
  const ch = it.guild.channels.cache.find((x) => x.type === ChannelType.GuildText && /признани|confess|анонимн/i.test(x.name)) || it.channel;
  const embed = new EmbedBuilder().setColor(CONFESS_COLORS[n % CONFESS_COLORS.length]).setTitle(`🤫 Анонимное признание #${n}`)
    .setDescription(text).setThumbnail('attachment://claude.gif')
    .setFooter({ text: 'Клод знает, кто это… но никому не скажет. Признаться самому: /confess' });
  const msg = await ch.send({ embeds: [embed], files: [new AttachmentBuilder(spriteGifPath(['love', 'shocked', 'thinking', 'happy'][n % 4]), { name: 'claude.gif' })], allowedMentions: { parse: [] } });
  msg.react(['😳', '🫶', '👀', '🤭'][crypto.randomInt(4)]).catch(() => {});
  info(`Признание #${n} опубликовано`);
  await eph(it, `🤫 Опубликовано анонимно${ch.id !== it.channelId ? ` в <#${ch.id}>` : ''}. Твоё имя нигде не сохранено.`);
}

/* ============================ /profile ============================ */
function bestFriend(uid) {
  const g = interactionGraph();
  const e = g.edges.find((x) => x.a === uid || x.b === uid);
  return e ? { id: e.a === uid ? e.b : e.a, w: e.w } : null;
}
export function profileData(uid) {
  const u = getUser(uid) || { id: uid, display_name: '?', msg_count: 0, affinity: 0 };
  const lv = getLevel(uid);
  const tier = tierForLevel(lv.level);
  const rank = db.prepare('SELECT COUNT(*) AS n FROM levels WHERE xp > ?').get(lv.xp).n + 1;
  const w = wallet(uid);
  const coinRank = db.prepare('SELECT COUNT(*) AS n FROM wallet WHERE coins > ?').get(w.coins).n + 1;
  const bank = db.prepare('SELECT deposit FROM bank WHERE user_id = ?').get(uid)?.deposit || 0;
  const ach = userAchievements(uid);
  const chans = db.prepare(`SELECT channel_name AS name, COUNT(*) AS n FROM messages WHERE author_id = ? AND channel_name IS NOT NULL
    GROUP BY channel_id ORDER BY n DESC LIMIT 3`).all(uid);
  const first = db.prepare('SELECT MIN(created_at) AS t FROM messages WHERE author_id = ?').get(uid).t;
  const fish = db.prepare("SELECT COUNT(*) AS n FROM fish_seen WHERE user_id = ? AND item != 'chest'").get(uid)?.n || 0;
  const friend = bestFriend(uid);
  return {
    name: u.display_name, msgs: u.msg_count, affinity: u.affinity, relation: relationLabel(u), level: lv.level, xp: lv.xp,
    need: xpFor(lv.level + 1), have: xpFor(lv.level), tier, rank, coins: w.coins, coinRank, bank, streak: w.streak,
    ach: ach.length, achSecret: ach.filter((a) => a.secret).length, chans, first, fish,
    friend: friend ? nameOf(friend.id) : null,
  };
}
export function renderProfile(d) {
  const W = 520, H = 330;
  const T = TIERS[d.tier];
  const r = new Raster(W, H, '#17130f');
  r.rect(6, 6, W - 12, H - 12, '#26201a');
  r.frame(6, 6, W - 12, H - 12, 4, T.color);
  // Клод и его отношение
  const mood = d.affinity > 0.6 ? 'love' : d.affinity > 0.25 ? 'happy' : d.affinity > -0.15 ? 'neutral' : 'angry';
  r.rect(20, 20, 116, 116, '#1d1814');
  r.sprite(spriteCanvas(mood), 26, 26, 4);
  r.text(d.relation, 78, 142, { k: 1, color: '#a99d8f', align: 'center' });
  // имя и уровень
  r.text(d.name, 150, 24, { k: 3, color: '#f3ebe1' });
  r.text(`УРОВЕНЬ ${d.level} - ${T.ru} - #${d.rank}`, 150, 54, { k: 2, color: T.color });
  const pct = Math.max(0, Math.min(1, (d.xp - d.have) / Math.max(1, d.need - d.have)));
  r.rect(150, 76, 350, 12, '#0f0c0a');
  r.rect(150, 76, Math.round(350 * pct), 12, T.color);
  r.text(`${d.xp - d.have} / ${d.need - d.have} XP`, 325, 79, { k: 1, color: '#f3ebe1', align: 'center' });
  // плитки
  const tiles = [
    ['МОНЕТЫ', `${d.coins}`, `#${d.coinRank}${d.bank ? ` +${d.bank} В БАНКЕ` : ''}`, '#ffd34d'],
    ['СООБЩЕНИЙ', `${d.msgs}`, d.first ? `С ${fmtDate(d.first).replace(/ г\.?$/, '')}` : '', '#62a8ff'],
    ['АЧИВКИ', `${d.ach}`, d.achSecret ? `${d.achSecret} СЕКРЕТНЫХ` : '', '#a77bff'],
    ['РЫБА', `${d.fish}`, 'ВИДОВ', '#5ed38a'],
  ];
  tiles.forEach(([t, v, s, c], i) => {
    const x = 150 + (i % 2) * 178, y = 100 + Math.floor(i / 2) * 62;
    r.rect(x, y, 170, 56, '#1d1814');
    r.rect(x, y, 4, 56, c);
    r.text(t, x + 12, y + 7, { k: 1, color: '#a99d8f' });
    r.text(v, x + 12, y + 19, { k: 2, color: c });
    if (s) r.text(s, x + 12, y + 41, { k: 1, color: '#7d7166' });
  });
  // друг и каналы
  let y = 236;
  r.text('ЛУЧШИЙ ДРУГ', 20, y, { k: 1, color: '#a99d8f' });
  r.text(d.friend || '- ПОКА НИКТО -', 20, y + 12, { k: 2, color: '#ff7eb6' });
  r.text('ЛЮБИМЫЕ КАНАЛЫ', 260, y, { k: 1, color: '#a99d8f' });
  d.chans.forEach((c, i) => r.text(`#${c.name}`.slice(0, 22), 260, y + 12 + i * 16, { k: 2, color: '#f3ebe1' }));
  if (!d.chans.length) r.text('-', 260, y + 12, { k: 2, color: '#7d7166' });
  if (d.streak > 1) r.text(`СЕРИЯ DAILY: ${d.streak}`, 20, y + 46, { k: 1, color: '#ff9f43' });
  return r.png();
}
async function profile(it) {
  const u = it.options.getUser('кто') || it.user;
  if (u.bot) return eph(it, 'У ботов нет профиля 🤖');
  const d = profileData(u.id);
  d.name = it.guild?.members.cache.get(u.id)?.displayName || d.name || u.username;
  await it.reply({ files: [new AttachmentBuilder(renderProfile(d), { name: 'profile.png' })], allowedMentions: { parse: [] } });
}

/* ============================ Вестник ============================ */
const VESTNIK_PNG = path.join(DATA_DIR, 'vestnik.png');
const vestCfg = () => ({ enabled: true, weekday: 0, hour: 18, ...(getSettings().vestnik || {}) });

export function weekStats(now = Date.now()) {
  const since = now - 7 * 864e5;
  const msgs = db.prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT author_id) AS people FROM messages WHERE is_bot = 0 AND created_at >= ?').get(since);
  const prev = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE is_bot = 0 AND created_at >= ? AND created_at < ?').get(since - 7 * 864e5, since).n;
  const top = db.prepare(`SELECT author_id AS id, COUNT(*) AS n FROM messages WHERE is_bot = 0 AND created_at >= ? AND author_id NOT LIKE 'panel-%'
    GROUP BY author_id ORDER BY n DESC LIMIT 3`).all(since);
  const stars = db.prepare('SELECT author_id AS id, SUM(stars) AS s FROM starboard WHERE ts >= ? GROUP BY author_id ORDER BY s DESC LIMIT 1').get(since);
  const quote = db.prepare('SELECT content, author_id, stars FROM starboard WHERE ts >= ? AND LENGTH(content) BETWEEN 4 AND 160 ORDER BY stars DESC LIMIT 1').get(since)
    || db.prepare(`SELECT content, author_id FROM messages WHERE is_bot = 0 AND created_at >= ? AND LENGTH(content) BETWEEN 25 AND 140
      AND content NOT LIKE '%http%' AND content NOT LIKE '[%' ORDER BY RANDOM() LIMIT 1`).get(since);
  const snapNow = db.prepare('SELECT * FROM econ_snapshot ORDER BY day DESC LIMIT 1').get();
  const snapOld = db.prepare('SELECT * FROM econ_snapshot WHERE ts <= ? ORDER BY ts DESC LIMIT 1').get(since);
  const casino = db.prepare('SELECT COALESCE(SUM(bet),0) AS bets, COALESCE(SUM(win),0) AS wins, MAX(win - bet) AS best FROM casino_log WHERE ts >= ?').get(since);
  const bestWin = db.prepare('SELECT user_id, game, win - bet AS net FROM casino_log WHERE ts >= ? ORDER BY net DESC LIMIT 1').get(since);
  const hero = (() => {
    const score = new Map();
    top.forEach((t, i) => score.set(t.id, (score.get(t.id) || 0) + (3 - i) * 2));
    if (stars) score.set(stars.id, (score.get(stars.id) || 0) + 3);
    return [...score].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  })();
  const inflation = snapNow && snapOld && snapOld.supply ? (snapNow.supply - snapOld.supply) / snapOld.supply : null;
  return { msgs: msgs.n, people: msgs.people, prev, top, hero, quote, inflation, supply: snapNow?.supply ?? null, casino, bestWin };
}

async function weekNews(since) {
  const rows = db.prepare(`SELECT author_name, content FROM messages WHERE is_bot = 0 AND created_at >= ? AND LENGTH(content) > 12
    AND content NOT LIKE '%http%' ORDER BY RANDOM() LIMIT 140`).all(since);
  if (rows.length < 10) return null;
  const sample = rows.map((r) => `${r.author_name}: ${redactSecrets(r.content).slice(0, 140)}`).join('\n');
  const res = await chat([
    { role: 'system', content: `Ты — Клод, главный редактор шуточной газеты «Вестник сервера» для компании друзей. По обрывкам чата за неделю напиши выпуск.
Ответь СТРОГО JSON: {"headline": "главный заголовок недели, до 60 символов, кричащий, газетный", "news": ["3 коротких новости по 40–90 символов, с юмором, по реальным темам чата"], "weather": "шуточный прогноз на следующую неделю, до 60 символов"}
Не выдумывай того, чего не было; не пиши ничего обидного и личного; никаких ссылок и тегов.` },
    { role: 'user', content: sample },
  ], { json: true, maxTokens: 600, temperature: 0.9, timeoutMs: 35000, deadlineMs: 60000 });
  const t = res.text;
  const j = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
  return { headline: String(j.headline || '').slice(0, 80), news: (j.news || []).map((s) => String(s).slice(0, 120)).slice(0, 3), weather: String(j.weather || '').slice(0, 80) };
}

export function renderVestnik(issue) {
  const W = 600, PAPER = '#efe6d2', INK = '#2a2420', SOFT = '#7a6f62', RED = '#a8322b';
  const r = new Raster(W, 900, PAPER);
  r.text('ВЕСТНИК СЕРВЕРА', W / 2, 18, { k: 5, color: INK, align: 'center' });
  r.rect(20, 62, W - 40, 3, INK);
  r.text(`ВЫПУСК #${issue.no} - ${issue.date} - ЦЕНА: 0 МОНЕТ`, W / 2, 70, { k: 1, color: SOFT, align: 'center' });
  r.rect(20, 82, W - 40, 1, INK);
  let y = r.para(issue.headline, 20, 96, { k: 3, maxWidth: W - 40, color: RED, maxLines: 3 });
  y += 8;
  r.rect(20, y, W - 40, 1, INK);
  y += 12;
  // левая колонка — новости, справа — Клод-редактор
  r.text('ГЛАВНОЕ ЗА НЕДЕЛЮ', 20, y, { k: 2, color: INK });
  const colW = W - 40 - 150;
  let ny = y + 24;
  for (const n of issue.news) {
    r.rect(20, ny + 3, 6, 6, RED);
    ny = r.para(n, 34, ny, { k: 2, maxWidth: colW - 14, color: INK, maxLines: 5, lineGap: 3 }) + 10;
  }
  r.rect(W - 160, y, 140, 150, '#e2d6bd');
  r.frame(W - 160, y, 140, 150, 2, INK);
  r.sprite(spriteCanvas('thinking'), W - 142, y + 10, 4);
  r.text('РЕДАКТОР', W - 90, y + 124, { k: 1, color: INK, align: 'center' });
  r.text('КЛОД', W - 90, y + 136, { k: 1, color: RED, align: 'center' });
  y = Math.max(ny, y + 160) + 6;
  r.rect(20, y, W - 40, 2, INK);
  y += 12;
  // герой и цитата
  const half = (W - 60) / 2;
  r.text('ГЕРОЙ НЕДЕЛИ', 20, y, { k: 2, color: INK });
  r.text(issue.hero || '-', 20, y + 22, { k: 3, color: RED });
  r.para(issue.heroWhy || '', 20, y + 50, { k: 1, maxWidth: half, color: SOFT, maxLines: 3 });
  r.text('ЦИТАТА НЕДЕЛИ', 40 + half, y, { k: 2, color: INK });
  let qy = r.para(issue.quote ? `"${issue.quote.text}"` : 'НИКТО НИЧЕГО МУДРОГО НЕ СКАЗАЛ', 40 + half, y + 22, { k: 1, maxWidth: half, color: INK, maxLines: 6, lineGap: 4 });
  if (issue.quote) r.text(`- ${issue.quote.by}`, 40 + half, qy + 4, { k: 1, color: SOFT });
  y += 100;
  r.rect(20, y, W - 40, 2, INK);
  y += 12;
  // курс монеты и цифры
  r.text('КУРС МОНЕТЫ', 20, y, { k: 2, color: INK });
  const inf = issue.inflation;
  const arrow = inf == null ? '=' : inf > 0.02 ? 'v' : inf < -0.02 ? '^' : '=';
  const rateTxt = inf == null ? 'ТОРГИ НЕ ПРОВОДИЛИСЬ' : inf > 0.02 ? `ПОДЕШЕВЕЛА НА ${Math.round(inf * 100)}%` : inf < -0.02 ? `ПОДОРОЖАЛА НА ${Math.round(-inf * 100)}%` : 'СТАБИЛЬНА';
  r.text(rateTxt, 20, y + 22, { k: 2, color: arrow === 'v' ? RED : arrow === '^' ? '#2f7a3a' : INK });
  r.text(`МОНЕТ В ОБОРОТЕ: ${issue.supply ?? '?'}`, 20, y + 44, { k: 1, color: SOFT });
  r.text(`КАЗИНО ЗА НЕДЕЛЮ: ${issue.casinoNet >= 0 ? '+' : ''}${issue.casinoNet}`, 20, y + 56, { k: 1, color: SOFT });
  r.text('В ЦИФРАХ', 40 + half, y, { k: 2, color: INK });
  r.text(`${issue.msgs} СООБЩЕНИЙ`, 40 + half, y + 22, { k: 1, color: INK });
  r.text(`${issue.people} АКТИВНЫХ ЛЮДЕЙ`, 40 + half, y + 34, { k: 1, color: INK });
  r.text(issue.trend, 40 + half, y + 46, { k: 1, color: SOFT });
  y += 76;
  r.rect(20, y, W - 40, 1, INK);
  y += 10;
  if (issue.weather) y = r.para(`ПРОГНОЗ: ${issue.weather}`, 20, y, { k: 1, maxWidth: W - 40, color: SOFT, maxLines: 2 }) + 6;
  r.text('* ВСЕ СОВПАДЕНИЯ С РЕАЛЬНОСТЬЮ НЕ СЛУЧАЙНЫ', W / 2, y + 4, { k: 1, color: SOFT, align: 'center' });
  return r.png(y + 22);
}

export async function makeVestnik() {
  const s = weekStats();
  const since = Date.now() - 7 * 864e5;
  let news = null;
  try { news = await weekNews(since); } catch (e) { warn(`Вестник: ${e.message}`); }
  const heroMsgs = s.top.find((t) => t.id === s.hero)?.n;
  const issue = {
    no: (kv.get('vestnikNo') || 0) + 1,
    date: fmtDate(Date.now()).replace(/ г\.?$/, ''),
    headline: news?.headline || (s.msgs > s.prev ? `СЕРВЕР ГУДИТ: ${s.msgs} СООБЩЕНИЙ ЗА НЕДЕЛЮ!` : `ТИХАЯ НЕДЕЛЯ: ВСЕГО ${s.msgs} СООБЩЕНИЙ`),
    news: news?.news?.length ? news.news : [
      `${s.people} человек писали в чат на этой неделе`,
      s.bestWin && s.bestWin.net > 0 ? `${nameOf(s.bestWin.user_id)} сорвал(а) в казино +${s.bestWin.net}` : 'Казино скучало без игроков',
      s.top[0] ? `${nameOf(s.top[0].id)} — самый болтливый: ${s.top[0].n} сообщений` : 'Чат отдыхал',
    ],
    weather: news?.weather || '',
    hero: s.hero ? nameOf(s.hero) : null,
    heroWhy: s.hero ? `${heroMsgs ? `${heroMsgs} сообщений` : 'много звёзд'} за неделю` : '',
    quote: s.quote ? { text: s.quote.content.slice(0, 160), by: nameOf(s.quote.author_id) } : null,
    inflation: s.inflation, supply: s.supply, casinoNet: (s.casino.bets || 0) - (s.casino.wins || 0),
    msgs: s.msgs, people: s.people,
    trend: s.prev ? `${s.msgs >= s.prev ? '+' : ''}${Math.round(((s.msgs - s.prev) / s.prev) * 100)}% К ПРОШЛОЙ НЕДЕЛЕ` : '',
  };
  const png = renderVestnik(issue);
  fs.writeFileSync(VESTNIK_PNG, png);
  kv.set('vestnikNo', issue.no);
  kv.set('vestnikLast', { ts: Date.now(), no: issue.no, headline: issue.headline });
  return { png, issue };
}

export async function vestnikTick(bot, mainChannelId) {
  const c = vestCfg();
  if (!c.enabled || !bot?.isReady()) return;
  const { wd, h, key } = local();
  if (wd !== c.weekday || h < c.hour || kv.get('vestnikDay') === key) return;
  kv.set('vestnikDay', key);
  const ch = mainChannelId?.();
  if (!ch) return;
  const { png, issue } = await makeVestnik();
  await bot.send(ch, { content: `📰 **Свежий «Вестник сервера» #${issue.no}!** Главное за неделю — в газете 👇`, files: [new AttachmentBuilder(png, { name: 'vestnik.png' })] });
  info(`Вестник #${issue.no} опубликован`);
}

async function vestnik(it) {
  const last = kv.get('vestnikLast');
  if (last && fs.existsSync(VESTNIK_PNG) && Date.now() - last.ts < 7 * 864e5) {
    return it.reply({ content: `📰 «Вестник сервера» #${last.no} от ${fmtDate(last.ts)}. Следующий — в воскресенье вечером.`, files: [new AttachmentBuilder(VESTNIK_PNG, { name: 'vestnik.png' })] });
  }
  await it.deferReply();
  const { png, issue } = await makeVestnik();
  await it.editReply({ content: `📰 **«Вестник сервера» #${issue.no}** — внеочередной выпуск!`, files: [new AttachmentBuilder(png, { name: 'vestnik.png' })] });
}

/* ============================ команды ============================ */
export const pressCommands = [
  new SlashCommandBuilder().setName('confess').setDescription('🤫 Анонимное признание — Клод опубликует его от своего имени')
    .addStringOption((o) => o.setName('текст').setDescription('Твоё признание (имя нигде не сохранится)').setRequired(true).setMaxLength(1500)),
  new SlashCommandBuilder().setName('profile').setDescription('🪪 Карточка профиля: уровень, монеты, ачивки, друг, любимые каналы')
    .addUserOption((o) => o.setName('кто').setDescription('Чей профиль').setRequired(false)),
  new SlashCommandBuilder().setName('vestnik').setDescription('📰 «Вестник сервера» — газета Клода о главном за неделю'),
].map((c) => c.toJSON());

export async function onPressCommand(it) {
  const fn = { confess, profile, vestnik }[it.commandName];
  if (!fn) return false;
  await fn(it);
  return true;
}
