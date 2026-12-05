/**
 * ❄️ Новогодние ивенты (работают в новогодний сезон — см. holiday() в seasonal.js):
 *  - Снегопад: днём, когда в чате живо, Клод роняет снежок — кто первый нажмёт «Поймать», тому монеты и снежки.
 *  - /snowball кинуть @кто — снежная битва: 3 снежка в день бесплатно (+ пойманные), попал — очко и монеты.
 *    /snowball счёт — таблица меткости за сезон.
 *  - /tree — общая ёлка сервера: раз в день вешаешь игрушку (и получаешь монетки), ёлка растёт на картинке.
 *    31 декабря в 22:00 Клод зажигает ёлку: картинка в чат и бонус всем, кто её наряжал.
 * Настройки — newYear: { enabled, dropsPerDay, dropGapMin, lightHour }.
 */
import crypto from 'node:crypto';
import { SlashCommandBuilder, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { db, kv, getUser } from './db.js';
import { holiday } from './seasonal.js';
import { getSettings } from './settings.js';
import { local, hash } from './time.js';
import { Raster } from './pixel.js';
import { addCoins, COIN } from './economy.js';
import { info, warn } from './logger.js';

db.exec(`CREATE TABLE IF NOT EXISTS ny_tree (season INTEGER, user_id TEXT, day TEXT, toy TEXT, PRIMARY KEY (season, user_id, day));
CREATE TABLE IF NOT EXISTS ny_snow (season INTEGER, user_id TEXT, hits INTEGER DEFAULT 0, throws INTEGER DEFAULT 0, got INTEGER DEFAULT 0, PRIMARY KEY (season, user_id));`);

export const nyCfg = () => ({ enabled: true, dropsPerDay: 4, dropGapMin: 90, lightHour: 22, freeSnowballs: 3, ...(getSettings().newYear || {}) });
export const nyOn = (ts = Date.now()) => nyCfg().enabled !== false && holiday(ts) === 'newyear';
/** Сезон считается по году, на который приходится Новый год (декабрь 2026 и январь 2027 → 2027) */
export const season = (ts = Date.now()) => { const { y, m } = local(ts); return m === 12 ? y + 1 : y; };
const rnd = (n) => crypto.randomInt(n);
const pick = (a) => a[rnd(a.length)];
const nameOf = (id) => getUser(id)?.display_name || getUser(id)?.username || 'кто-то';
const eph = (it, content) => it.reply({ content, flags: MessageFlags.Ephemeral });

/* ============================ снежки ============================ */
const snowRow = (s, uid) => db.prepare('SELECT * FROM ny_snow WHERE season = ? AND user_id = ?').get(s, uid)
  || (db.prepare('INSERT INTO ny_snow (season, user_id) VALUES (?, ?)').run(s, uid), { season: s, user_id: uid, hits: 0, throws: 0, got: 0 });
/** Сколько снежков в руках сегодня: бесплатные за день + пойманные (не сгорают) */
export function snowballs(uid, now = Date.now()) {
  const L = local(now), k = `ny:snow:${uid}`;
  const st = kv.get(k) || {};
  if (st.day !== L.key) { st.day = L.key; st.free = nyCfg().freeSnowballs; }
  return { free: st.free, caught: st.caught || 0, total: st.free + (st.caught || 0), st, k };
}
function spendSnowball(uid) {
  const b = snowballs(uid);
  if (b.total <= 0) return false;
  if (b.st.free > 0) b.st.free--; else b.st.caught--;
  kv.set(b.k, b.st);
  return true;
}
export function giveSnowballs(uid, n) { const b = snowballs(uid); b.st.caught = (b.st.caught || 0) + n; kv.set(b.k, b.st); }

const HIT = ['🎯 Прямо в шапку!', '💥 Точно в спину!', '❄️ Бах — и весь в снегу!', '🎯 Снайпер! Прямо за шиворот!', '⛄ Попадание! Теперь {t} похож(а) на снеговика.'];
const MISS = ['💨 Мимо! Снежок улетел в сугроб.', '🙈 Промах — попал(а) в ёлку.', '🐦 Мимо… зато напугал(а) снегиря.', '😅 {t} увернулся(лась)!', '🧤 Снежок развалился ещё в руке.'];

export function throwSnowball(from, to, now = Date.now()) {
  if (from === to) return { error: 'В себя кидать — это уже снежный душ 🚿' };
  if (!spendSnowball(from)) return { error: 'Снежки закончились ❄️ Завтра дадут ещё 3, а пока лови падающие в чате!' };
  const s = season(now);
  const hit = rnd(100) < 60;
  snowRow(s, from); snowRow(s, to);
  db.prepare('UPDATE ny_snow SET throws = throws + 1, hits = hits + ? WHERE season = ? AND user_id = ?').run(hit ? 1 : 0, s, from);
  if (hit) db.prepare('UPDATE ny_snow SET got = got + 1 WHERE season = ? AND user_id = ?').run(s, to);
  const coins = hit ? 3 + rnd(4) : 0;
  if (coins) addCoins(from, coins, 'снежная битва');
  return { hit, coins, text: pick(hit ? HIT : MISS).replace('{t}', `**${nameOf(to)}**`), left: snowballs(from, now).total };
}

export function snowTop(s = season(), n = 10) {
  return db.prepare('SELECT * FROM ny_snow WHERE season = ? AND throws > 0 ORDER BY hits DESC, throws ASC LIMIT ?').all(s, n);
}

/* ---------- снежок падает в чат ---------- */
const DROP_TTL = 10 * 60e3;
export async function dropTick(bot, ch, now = Date.now(), { force = false } = {}) {
  if (!nyOn(now) || !ch || !bot?.isReady?.()) return null;
  const c = nyCfg(), L = local(now);
  const st = kv.get('ny:drops') || {};
  if (st.day !== L.key) { st.day = L.key; st.n = 0; }
  if (!force) {
    if (L.h < 10 || L.h >= 23 || st.n >= c.dropsPerDay || now - (st.last || 0) < c.dropGapMin * 60e3) return null;
    const live = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE channel_id = ? AND is_bot = 0 AND created_at > ?').get(ch, now - 20 * 60e3)?.n || 0;
    if (live < 3 || Math.random() > 0.25) return null;
  }
  const id = `${now.toString(36)}${rnd(1e4)}`;
  const big = rnd(5) === 0;
  kv.set(`ny:drop:${id}`, { until: now + DROP_TTL, big });
  st.n++; st.last = now; kv.set('ny:drops', st);
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`ny:catch:${id}`).setLabel('Поймать!').setEmoji(big ? '☃️' : '❄️').setStyle(ButtonStyle.Primary));
  await bot.send(ch, { content: big ? '☃️ **С неба падает огромный снежный ком!** Кто первый поймает — тому мешок снежков и монет!' : '❄️ **С неба падает снежок!** Лови, пока не растаял!', components: [row] });
  info(`❄️ Снежок упал в чат${big ? ' (большой)' : ''}`);
  return id;
}

export function catchDrop(id, uid, now = Date.now()) {
  const d = kv.get(`ny:drop:${id}`);
  if (!d) return { error: 'Этот снежок уже растаял 💧' };
  if (d.by) return { error: `Не успел(а) — его уже поймал(а) **${nameOf(d.by)}** ❄️` };
  if (now > d.until) return { error: 'Снежок растаял 💧 В следующий раз быстрее!' };
  d.by = uid; kv.set(`ny:drop:${id}`, d);
  const coins = d.big ? 60 + rnd(41) : 15 + rnd(26), balls = d.big ? 5 : 2;
  addCoins(uid, coins, 'поймал снежок');
  giveSnowballs(uid, balls);
  return { coins, balls, big: d.big };
}

/* ============================ ёлка ============================ */
export const TOYS = [
  { name: 'красный шар', c: '#e5484d' }, { name: 'синий шар', c: '#3e7bfa' }, { name: 'золотой шар', c: '#f5c542' },
  { name: 'фиолетовый шар', c: '#a05ce8' }, { name: 'серебряный шар', c: '#dfe6ee' }, { name: 'оранжевый шар', c: '#ff8a3d' },
  { name: 'розовый шар', c: '#ff7eb6' }, { name: 'бирюзовый шар', c: '#2ad1c9' },
  { name: 'шишку', c: '#9a6a3a', shape: 'cone' }, { name: 'сосульку', c: '#bfe9ff', shape: 'icicle' },
  { name: 'конфету-трость', c: '#ffffff', shape: 'cane' }, { name: 'звёздочку', c: '#ffe066', shape: 'star' },
];
export const treeToys = (s = season()) => db.prepare('SELECT * FROM ny_tree WHERE season = ? ORDER BY rowid').all(s);

export function decorate(uid, now = Date.now()) {
  const s = season(now), L = local(now);
  const had = db.prepare('SELECT toy FROM ny_tree WHERE season = ? AND user_id = ? AND day = ?').get(s, uid, L.key);
  if (had) return { error: `Сегодня ты уже повесил(а) **${had.toy}** 🎄 Завтра — ещё одну!` };
  const toy = TOYS[rnd(TOYS.length)];
  db.prepare('INSERT INTO ny_tree (season, user_id, day, toy) VALUES (?,?,?,?)').run(s, uid, L.key, toy.name);
  const coins = 5 + rnd(6);
  addCoins(uid, coins, 'нарядил ёлку');
  return { toy: toy.name, coins, total: treeToys(s).length, mine: db.prepare('SELECT COUNT(*) AS n FROM ny_tree WHERE season = ? AND user_id = ?').get(s, uid).n };
}

/** Картинка ёлки: растёт с числом игрушек, lit — гирлянда и звезда горят */
export function renderTree(toys, { lit = false, title = '' } = {}) {
  const W = 360, H = 400, k = 4;
  const r = new Raster(W, H, lit ? '#0b1030' : '#13284a');
  const sr = (i) => (hash(`snow${i}`) >>> 0);
  for (let i = 0; i < 70; i++) r.rect(sr(i) % W, sr(i + 99) % (H - 60), 2, 2, i % 3 ? '#ffffff' : '#9fb8e0');
  r.rect(0, H - 56, W, 56, '#e8f1ff'); r.rect(0, H - 56, W, 4, '#ffffff');
  // ёлка: ярусы; чем больше игрушек, тем выше (от 5 до 9 ярусов)
  const tiers = Math.min(9, 5 + Math.floor(toys.length / 8));
  const cx = W / 2, base = H - 56 - 6 * k, tierH = 7 * k;
  r.rect(cx - 3 * k, base, 6 * k, 6 * k, '#6b3f1f');
  const slots = [];
  for (let t = 0; t < tiers; t++) {
    const y0 = base - (t + 1) * tierH + t * k * 2;
    const wTop = (tiers - t) * 3 + 1, wBot = (tiers - t) * 3 + 6;
    for (let j = 0; j < 7; j++) {
      const half = Math.round(wTop + (wBot - wTop) * j / 6);
      r.rect(cx - half * k, y0 + j * k, half * 2 * k, k, j === 6 ? '#1e6b34' : (j + t) % 3 ? '#2f9a4c' : '#278741');
      if (j === 5) for (let x = -half + 2; x <= half - 2; x += 3) slots.push([cx + x * k, y0 + j * k]);
    }
  }
  const topY = base - tiers * tierH + (tiers - 1) * k * 2;
  // гирлянда
  if (lit) slots.forEach(([x, y], i) => { if (i % 2) r.rect(x, y - 2 * k, k, k, ['#ff5d5d', '#ffe066', '#5dd0ff', '#7dff8a'][i % 4]); });
  // игрушки по местам: место зависит от владельца и дня, чтобы ёлка не перемешивалась
  const used = new Set();
  toys.forEach((t, i) => {
    let at = (hash(`${t.user_id}${t.day}`) >>> 0) % slots.length, tries = 0;
    while (used.has(at) && tries++ < slots.length) at = (at + 7) % slots.length;
    if (used.size >= slots.length) at = i % slots.length;
    used.add(at);
    const [x, y] = slots[at], toy = TOYS.find((q) => q.name === t.toy) || TOYS[0];
    if (toy.shape === 'icicle') { r.rect(x, y, k, 3 * k, toy.c); r.rect(x, y + 3 * k, k, k, '#ffffff'); }
    else if (toy.shape === 'cane') { r.rect(x, y, k, 3 * k, '#ffffff'); r.rect(x, y + k, k, k, '#e5484d'); r.rect(x + k, y - k, k, k, '#e5484d'); }
    else if (toy.shape === 'cone') { r.rect(x - k, y, 3 * k, 2 * k, toy.c); r.rect(x, y + 2 * k, k, k, toy.c); }
    else if (toy.shape === 'star') { r.rect(x, y - k, k, 3 * k, toy.c); r.rect(x - k, y, 3 * k, k, toy.c); }
    else { r.rect(x - k, y, 3 * k, 3 * k, toy.c); r.rect(x - k, y, k, k, '#ffffff'); r.rect(x, y - k, k, k, '#c9a227'); }
  });
  // звезда на макушке
  const star = lit ? '#ffe066' : '#8a7a3a';
  r.rect(cx - k / 2 - k, topY - 3 * k, 3 * k, k, star); r.rect(cx - k / 2, topY - 4 * k, k, 3 * k, star);
  if (lit) { r.rect(cx - k / 2 - 2 * k, topY - 5 * k, k, k, '#fff4b0'); r.rect(cx + k / 2 + k, topY - 5 * k, k, k, '#fff4b0'); }
  r.text(title || `ЁЛКА СЕРВЕРА: ${toys.length} ИГРУШЕК`, W / 2, H - 40, { k: 2, color: '#284a7a', align: 'center' });
  r.text(lit ? 'С НОВЫМ ГОДОМ!' : 'НАРЯЖАЕМ: /TREE', W / 2, H - 20, { k: 2, color: lit ? '#d93a3a' : '#5a7aa8', align: 'center' });
  return r.png();
}

/** 31 декабря вечером — зажечь ёлку и раздать бонус тем, кто её наряжал */
export async function lightTree(bot, ch, now = Date.now()) {
  const s = season(now), toys = treeToys(s);
  kv.set(`ny:lit:${s}`, true);
  const by = {};
  for (const t of toys) by[t.user_id] = (by[t.user_id] || 0) + 1;
  const top = Object.entries(by).sort((a, b) => b[1] - a[1]);
  for (const [uid, n] of top) addCoins(uid, Math.min(150, 15 * n), 'ёлка зажглась');
  const list = top.slice(0, 5).map(([uid, n], i) => `${['🥇', '🥈', '🥉', '4.', '5.'][i]} **${nameOf(uid)}** — ${n} игр.`).join('\n');
  const content = toys.length
    ? `🎄✨ **Ёлка зажглась!** Вы повесили **${toys.length}** игрушек — смотрите, какая красота!\nВсе, кто наряжал, получили по **15** ${COIN} за каждую игрушку (до 150).\n${list}`
    : '🎄 Ёлку в этом году никто не нарядил… Клод зажёг её сам. Всё равно красиво 🥲';
  await bot.send(ch, { content, files: [new AttachmentBuilder(renderTree(toys, { lit: true }), { name: 'tree.png' })], allowedMentions: { parse: [] } });
  info(`🎄 Ёлка зажжена: ${toys.length} игрушек, ${top.length} участников`);
  return { toys: toys.length, people: top.length };
}

/* ============================ команды ============================ */
export const newYearCommands = [
  new SlashCommandBuilder().setName('snowball').setDescription('❄️ Снежная битва (новогодний сезон)')
    .addSubcommand((s) => s.setName('кинуть').setDescription('Кинуть снежок в кого-нибудь')
      .addUserOption((o) => o.setName('в_кого').setDescription('Цель').setRequired(true)))
    .addSubcommand((s) => s.setName('счёт').setDescription('Самые меткие за сезон и сколько у тебя снежков')),
  new SlashCommandBuilder().setName('tree').setDescription('🎄 Общая ёлка сервера: повесь игрушку или посмотри на ёлку')
    .addSubcommand((s) => s.setName('украсить').setDescription('Повесить игрушку (раз в день)'))
    .addSubcommand((s) => s.setName('посмотреть').setDescription('Показать ёлку')),
].map((c) => c.toJSON());

export async function onNewYearCommand(it) {
  if (it.commandName !== 'snowball' && it.commandName !== 'tree') return false;
  if (!nyOn()) { await eph(it, '❄️ Новогодние ивенты идут с 1 декабря по 10 января.'); return true; }
  const sub = it.options.getSubcommand();
  if (it.commandName === 'snowball') {
    if (sub === 'кинуть') {
      const to = it.options.getUser('в_кого');
      if (to.bot) {
        const r = spendSnowball(it.user.id);
        await (r ? it.reply(`❄️ **${nameOf(it.user.id)}** кидает снежок в ${to.username}… ${to.id === it.client?.user?.id ? 'Клод ловит его на лету и кидает обратно! 🧤 Прямо в лоб ❄️' : 'Бот даже не заметил 🤖'}`) : eph(it, 'Снежки закончились ❄️'));
        return true;
      }
      const r = throwSnowball(it.user.id, to.id);
      if (r.error) { await eph(it, r.error); return true; }
      await it.reply({ content: `❄️ **${nameOf(it.user.id)}** кидает снежок в <@${to.id}>… ${r.text}${r.coins ? ` +${r.coins} ${COIN}` : ''}\n_Снежков осталось: ${r.left}_`, allowedMentions: { users: r.hit ? [to.id] : [] } });
      return true;
    }
    const top = snowTop();
    const b = snowballs(it.user.id);
    const lines = top.map((t, i) => `${i + 1}. **${nameOf(t.user_id)}** — ${t.hits} попаданий из ${t.throws} (${Math.round(100 * t.hits / t.throws)}%)`);
    await it.reply({ content: `❄️ **Снежная битва ${season() - 1}/${season()}**\n${lines.join('\n') || 'Пока никто не кидал. Начни первым: `/snowball кинуть`'}\n\nУ тебя снежков: **${b.total}** (${b.free} на сегодня + ${b.caught} пойманных)`, allowedMentions: { parse: [] } });
    return true;
  }
  if (sub === 'украсить') {
    const r = decorate(it.user.id);
    if (r.error) { await eph(it, r.error); return true; }
    await it.reply({ content: `🎄 **${nameOf(it.user.id)}** вешает на ёлку **${r.toy}** (+${r.coins} ${COIN})\nНа ёлке уже **${r.total}** игрушек, твоих — ${r.mine}. 31 декабря в ${nyCfg().lightHour}:00 Клод её зажжёт — и всем, кто наряжал, будет бонус!`, files: [new AttachmentBuilder(renderTree(treeToys()), { name: 'tree.png' })], allowedMentions: { parse: [] } });
    return true;
  }
  const s = season();
  await it.reply({ files: [new AttachmentBuilder(renderTree(treeToys(s), { lit: !!kv.get(`ny:lit:${s}`) }), { name: 'tree.png' })] });
  return true;
}

export async function onNewYearComponent(it) {
  if (!it.isButton?.() || !it.customId?.startsWith('ny:catch:')) return false;
  const r = catchDrop(it.customId.slice(9), it.user.id);
  if (r.error) { await eph(it, r.error); return true; }
  await it.update({ content: `${r.big ? '☃️' : '❄️'} **${nameOf(it.user.id)}** поймал(а) ${r.big ? 'огромный снежный ком' : 'снежок'}! +${r.coins} ${COIN} и +${r.balls} снежка для \`/snowball\``, components: [], allowedMentions: { parse: [] } });
  return true;
}

/** Раз в минуту */
export async function newYearTick(bot, ch, now = Date.now()) {
  if (!nyOn(now) || !ch) return null;
  const L = local(now), s = season(now);
  if (L.m === 12 && L.d === 31 && L.h >= nyCfg().lightHour && !kv.get(`ny:lit:${s}`)) {
    await lightTree(bot, ch, now).catch((e) => warn(`Ёлка: ${e.message}`));
    return 'lit';
  }
  return dropTick(bot, ch, now);
}
