/**
 * 🏗️ Стройка сервера (/fund) — общий фонд.
 * Все вместе скидываются монетами на проект; когда сумма собрана, эффект включается для всех на несколько дней,
 * а сервер переходит к следующему проекту. Монеты сгорают — это противовес монетам, которые печатают
 * сообщения, /daily и проценты банка, и способ для богатых потратиться на общее благо. Меценатов помнят.
 * Зачем (по анализу экономики): у одного человека была ¾ всех монет, тратить их было почти не на что,
 * а у остальных — пусто. Стройка превращает накопления в бонусы для всех.
 */
import {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle,
  AttachmentBuilder, MessageFlags,
} from 'discord.js';
import { kv, getUser } from './db.js';
import { getSettings } from './settings.js';
import { spend, wallet, COIN, debtBlock } from './economy.js';
import { bump } from './levels.js';
import { hooks } from './hooks.js';
import { Raster } from './pixel.js';
import { spriteCanvas } from './sprites.js';
import { info, warn } from './logger.js';

export const fundCfg = () => ({ enabled: true, ...(getSettings().fund || {}) });
const eph = (it, content, extra = {}) => it.reply({ content, flags: MessageFlags.Ephemeral, ...extra }).catch(() => {});
const nameOf = (id) => getUser(id)?.display_name || 'кто-то';

export const PROJECTS = [
  { key: 'bakery', em: '🍪', ru: 'Пекарня', goal: 350, days: 7, effect: '/daily даёт на 20 монет больше' },
  { key: 'lighthouse', em: '🏮', ru: 'Маяк у озера', goal: 500, days: 7, effect: 'рыбачить можно на четверть чаще' },
  { key: 'fair', em: '🎪', ru: 'Ярмарка', goal: 450, days: 4, effect: 'в лавке Клода всё на 15% дешевле' },
  { key: 'antenna', em: '📡', ru: 'Антенна', goal: 700, days: 7, effect: '+1 бесплатный шахтёрский кейс в день' },
  { key: 'statue', em: '🗿', ru: 'Памятник Клоду', goal: 1500, days: 0, effect: 'навсегда: имена меценатов высечены на памятнике' },
];
const BY = Object.fromEntries(PROJECTS.map((p) => [p.key, p]));

/* ---------- состояние ---------- */
const state = () => kv.get('fund') || { cur: 0, raised: 0, donors: {}, started: Date.now() };
const effects = () => kv.get('fundFx') || {};
export const fundActive = (key) => (effects()[key] || 0) > Date.now();
const statueBuilt = () => !!kv.get('fundStatue');
function current(st = state()) {
  let i = st.cur % PROJECTS.length;
  if (PROJECTS[i].key === 'statue' && statueBuilt()) i = (i + 1) % PROJECTS.length;
  return { i, p: PROJECTS[i] };
}

/* ---------- эффекты для остального бота ---------- */
hooks.dailyBonus = () => (fundActive('bakery') ? 20 : 0);
hooks.fishCooldownMult = () => (fundActive('lighthouse') ? 0.75 : 1);
hooks.shopPriceMult = () => (fundActive('fair') ? 0.85 : 1);
hooks.extraFreeCases = () => (fundActive('antenna') ? 1 : 0);
hooks.fundPrompt = () => {
  const { p } = current();
  const st = state();
  const on = PROJECTS.filter((x) => fundActive(x.key)).map((x) => `${x.ru} (${x.effect})`);
  return `\nСТРОЙКА СЕРВЕРА (/fund): сейчас все вместе собирают на «${p.ru}» — ${st.raised} из ${p.goal} монет, эффект: ${p.effect}.${on.length ? ` Уже работает: ${on.join('; ')}.` : ''} Можешь иногда звать скинуться.`;
};

/* ---------- картинка: стройка ---------- */
function drawBuilding(r, key, x, y) {
  // каждое здание — набор прямоугольников 120×120 (x, y — левый верх области)
  const R = (a, b, w, h, c) => r.rect(x + a, y + b, w, h, c);
  if (key === 'bakery') { R(10, 50, 100, 70, '#e8c89a'); R(0, 34, 120, 20, '#c8483a'); R(20, 10, 18, 30, '#8a8178'); R(48, 80, 24, 40, '#6b4226'); R(16, 66, 22, 18, '#62a8ff'); R(82, 66, 22, 18, '#62a8ff'); R(30, 0, 8, 10, '#d6e8ff'); }
  if (key === 'lighthouse') { R(42, 20, 36, 100, '#f4f0e8'); for (let i = 0; i < 5; i++) R(42, 30 + i * 18, 36, 8, '#e5484d'); R(36, 6, 48, 16, '#3a3530'); R(46, 0, 28, 10, '#ffd34d'); R(30, 112, 60, 8, '#8a8178'); }
  if (key === 'fair') { R(10, 40, 100, 80, '#ffd34d'); for (let i = 0; i < 5; i++) R(10 + i * 20, 40, 10, 80, '#e5484d'); R(0, 30, 120, 14, '#a77bff'); R(56, 0, 8, 32, '#6b4226'); R(60, 0, 20, 12, '#5ed38a'); R(44, 84, 32, 36, '#3a2414'); }
  if (key === 'antenna') { R(54, 10, 12, 110, '#9aa0a6'); for (let i = 0; i < 5; i++) R(36 + i * 2, 30 + i * 20, 48 - i * 4, 4, '#c9c3bd'); R(48, 0, 24, 12, '#e5484d'); R(30, 112, 60, 8, '#5a6066'); }
  if (key === 'statue') { R(20, 96, 80, 24, '#8a8178'); R(30, 88, 60, 10, '#a99d8f'); const c = spriteCanvas('happy', { bare: true }); r.sprite({ w: c.w, h: c.h, get: (a, b) => (c.get(a, b) ? '#b8b0a6' : null) }, x + 34, y + 30, 2); }
}
function renderFund(st, p) {
  const W = 420, H = 190;
  const r = new Raster(W, H, '#7ec8ff');
  r.rect(0, 150, W, 40, '#5aa04a'); r.rect(0, 146, W, 6, '#3f8f4a');
  r.rect(320, 22, 26, 26, '#fff2b0');
  const bx = 40, by = 30;
  drawBuilding(r, p.key, bx, by);
  // недостроенная часть — «чертёж»: сверху вниз закрываем синей сеткой
  const prog = Math.min(1, st.raised / p.goal);
  const cover = Math.round(120 * (1 - prog));
  for (let y = 0; y < cover; y++) for (let x = 0; x < 120; x++) r.put(bx + x, by + y, (x % 8 === 0 || y % 8 === 0) ? '#d6ecff' : '#2a5a9a');
  if (prog < 1) { r.rect(bx - 6, by + cover - 2, 132, 3, '#ffd34d'); r.rect(bx - 10, by + cover - 14, 4, 140 - cover, '#8e5a33'); r.rect(bx + 126, by + cover - 14, 4, 140 - cover, '#8e5a33'); } // леса
  r.text(p.ru.toUpperCase(), 290, 64, { k: 2, color: '#1c1310', align: 'center' });
  r.rect(200, 90, 180, 16, '#1c1310'); r.rect(202, 92, Math.round(176 * prog), 12, '#ffd34d');
  r.text(`${Math.round(prog * 100)}%`, 290, 114, { k: 2, color: '#1c1310', align: 'center' });
  r.text(`${st.raised}/${p.goal}`, 290, 136, { k: 1, color: '#1c1310', align: 'center' });
  return r.png();
}

/* ---------- вид ---------- */
export function fundView(uid) {
  const st = state();
  const { p } = current(st);
  const donors = Object.entries(st.donors).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const on = PROJECTS.filter((x) => x.days && fundActive(x.key)).map((x) => `${x.em} **${x.ru}** — ${x.effect}, до <t:${Math.floor(effects()[x.key] / 1000)}:f>`);
  const statue = kv.get('fundStatue');
  const e = new EmbedBuilder().setColor(0x62a8ff).setTitle(`🏗️ Стройка сервера: ${p.em} ${p.ru}`)
    .setDescription([
      `Скидываемся всем сервером. Когда соберём **${p.goal}** ${COIN}, включится: **${p.effect}**${p.days ? ` (на ${p.days} дн.)` : ''}. Монеты уходят в стройку и исчезают.`,
      '',
      `Собрано: **${st.raised}** / ${p.goal} ${COIN}`,
      donors.length ? `🏅 Меценаты: ${donors.map(([u, n]) => `${nameOf(u)} — ${n}`).join(', ')}` : '_Пока никто не скинулся — будь первым!_',
      on.length ? `\n**Уже работает:**\n${on.join('\n')}` : '',
      statue ? `\n🗿 На памятнике Клоду высечено: ${statue.names.slice(0, 12).join(', ')}` : '',
      `\n-# Очередь: ${PROJECTS.filter((x) => !(x.key === 'statue' && statueBuilt())).map((x) => `${x.em} ${x.ru} (${x.goal})`).join(' → ')} → по кругу`,
    ].filter((x) => x !== '').join('\n'))
    .setImage('attachment://fund.png')
    .setFooter({ text: `У тебя ${wallet(uid).coins} монет · всего вложил(а): ${kv.get(`fundBy:${uid}`) || 0}` });
  const b = (n) => new ButtonBuilder().setCustomId(`fund:give:${n}`).setLabel(`+${n}`).setEmoji('🧱').setStyle(ButtonStyle.Success).setDisabled(wallet(uid).coins < n);
  const row = new ActionRowBuilder().addComponents(b(10), b(50), b(100), new ButtonBuilder().setCustomId('fund:custom').setLabel('Своя сумма').setEmoji('✏️').setStyle(ButtonStyle.Primary), new ButtonBuilder().setCustomId('fund:refresh').setEmoji('🔄').setStyle(ButtonStyle.Secondary));
  return { embeds: [e], components: [row], files: [new AttachmentBuilder(renderFund(st, p), { name: 'fund.png' })], attachments: [], flags: MessageFlags.Ephemeral };
}

/** Вложить n монет. { text, built } или { error } */
export function donate(uid, n) {
  n = Math.floor(Number(n));
  if (!(n >= 1)) return { error: 'Сумма — целое число от 1' };
  const debt = debtBlock(uid);
  if (debt) return { error: debt };
  const st = state();
  const { i, p } = current(st);
  n = Math.min(n, p.goal - st.raised);
  if (!spend(uid, n, `стройка: ${p.ru}`)) return { error: `Не хватает: у тебя ${wallet(uid).coins} ${COIN}` };
  st.raised += n;
  st.donors[uid] = (st.donors[uid] || 0) + n;
  kv.set(`fundBy:${uid}`, (kv.get(`fundBy:${uid}`) || 0) + n);
  bump(uid, 'fund_given', n);
  let built = null;
  if (st.raised >= p.goal) {
    built = { p, donors: Object.entries(st.donors).sort((a, b) => b[1] - a[1]) };
    if (p.days) kv.set('fundFx', { ...effects(), [p.key]: Date.now() + p.days * 864e5 });
    if (p.key === 'statue') kv.set('fundStatue', { ts: Date.now(), names: built.donors.map(([u]) => nameOf(u)) });
    const hist = kv.get('fundDone') || [];
    hist.push({ key: p.key, ts: Date.now(), donors: st.donors });
    kv.set('fundDone', hist.slice(-30));
    kv.set('fund', { cur: (i + 1) % PROJECTS.length, raised: 0, donors: {}, started: Date.now() });
    info(`🏗️ Построено: ${p.ru}`);
  } else kv.set('fund', st);
  return { text: `🧱 Ты вложил(а) **${n}** ${COIN} в «${p.ru}». Собрано ${built ? p.goal : st.raised}/${p.goal}.`, built };
}

function builtMessage(b) {
  const top = b.donors.slice(0, 5).map(([u, n]) => `**${nameOf(u)}** (${n})`).join(', ');
  return `🏗️🎉 **Построено: ${b.p.em} ${b.p.ru}!** ${b.p.days ? `${b.p.days} дней для всех: ${b.p.effect}.` : b.p.effect}\nСпасибо меценатам: ${top}\n-# Следующая стройка — /fund`;
}

/* ---------- команды ---------- */
export const fundCommands = [
  new SlashCommandBuilder().setName('fund').setDescription('🏗️ Стройка сервера: скидываемся на общие бонусы для всех'),
].map((c) => c.toJSON());

export async function onFundCommand(it) {
  if (it.commandName !== 'fund') return false;
  if (fundCfg().enabled === false) { await eph(it, 'Стройка выключена'); return true; }
  await it.reply(fundView(it.user.id));
  return true;
}

export async function onFundComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('fund:')) return false;
  const [, action, arg] = id.split(':');
  const uid = it.user.id;
  if (action === 'refresh') { await it.update(fundView(uid)).catch(() => {}); return true; }
  if (action === 'custom') {
    const modal = new ModalBuilder().setCustomId('fund:sum').setTitle('🧱 Вложить в стройку');
    modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('n').setLabel(`Сколько монет? (у тебя ${wallet(uid).coins})`.slice(0, 45)).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(6)));
    await it.showModal(modal);
    return true;
  }
  if (action === 'give' || action === 'sum') {
    const n = action === 'give' ? Number(arg) : Number(String(it.fields.getTextInputValue('n')).replace(/\D/g, ''));
    const r = donate(uid, n);
    if (r.error) { await eph(it, `🙅 ${r.error}`); return true; }
    await it.update(fundView(uid)).catch(() => eph(it, r.text));
    await it.followUp({ content: r.text, flags: MessageFlags.Ephemeral }).catch(() => {});
    if (r.built) it.channel?.send({ content: builtMessage(r.built), allowedMentions: { parse: [] } }).catch((e) => warn(`Стройка: ${e.message}`));
    return true;
  }
  return false;
}

/** Для панели */
export function fundStats() {
  const st = state();
  const { p } = current(st);
  return { project: p, raised: st.raised, donors: st.donors, active: PROJECTS.filter((x) => fundActive(x.key)).map((x) => ({ ...x, until: effects()[x.key] })), statue: kv.get('fundStatue') || null };
}
