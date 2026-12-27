/**
 * /help — все команды Клода по разделам, переключение через выпадающее меню.
 * Описания берутся из самих команд (то, что видно в Discord), поэтому справка не устаревает:
 * новая команда без раздела попадает в «🧩 Ещё». Праздничные команды показываются только в свой сезон.
 */
import { ActionRowBuilder, EmbedBuilder, MessageFlags, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { hooks } from './hooks.js';

const SECTIONS = [
  { id: 'start', title: '⭐ С чего начать', emoji: '⭐' },
  { id: 'money', title: '🏦 Деньги и банк', emoji: '🏦', cmds: ['bank', 'daily', 'coins', 'pay', 'give', 'request', 'bet', 'tax', 'shop', 'buy', 'lavka', 'gift', 'treasury', 'economy'] },
  { id: 'work', title: '💼 Работа, бизнес, биржа', emoji: '💼', cmds: ['job', 'biz', 'estate', 'crypto', 'stock', 'auction', 'orders', 'fund', 'elect'] },
  { id: 'casino', title: '🎰 Казино', emoji: '🎰', cmds: ['blackjack', 'slots', 'coinflip', 'wheel', 'mines', 'crash', 'poker', 'case', 'lottery'] },
  { id: 'items', title: '🎣 Рыбалка и предметы', emoji: '🎣', cmds: ['fish', 'bag', 'market', 'inv', 'craft', 'materials'] },
  { id: 'games', title: '🎮 Игры', emoji: '🎮', cmds: ['quiz', 'guess', 'wordle', 'duel', 'heist', 'mafia', 'cipher', 'canvas', 'wyr'] },
  { id: 'social', title: '💬 Общение', emoji: '💬', cmds: ['profile', 'rank', 'top', 'relation', 'pairs', 'ship', 'roast', 'quote', 'fame', 'confess', 'vestnik', 'poll', 'birthday', 'santa', 'capsule'] },
  { id: 'claude', title: '🤖 Клод', emoji: '🤖', cmds: ['mood', 'pic', 'memory', 'forget', 'diary', 'marriage', 'draw', 'meme', 'horoscope', 'tldr', 'remind', 'wrapped', 'panel', 'privacy', 'dnd', 'status'] },
  { id: 'order', title: '⚖️ Суд и правила', emoji: '⚖️', cmds: ['court', 'voicemod'] },
  { id: 'holiday', title: '🎉 Праздники', emoji: '🎉', cmds: ['advent', 'snowball', 'tree', 'trick', 'valentine'] },
  { id: 'more', title: '🧩 Ещё', emoji: '🧩', cmds: ['secrets'] },
];
const SEASON_HINT = '`/advent`, `/snowball` и `/tree` появляются 1 декабря, `/trick` — 25 октября (Хэллоуин), `/valentine` — 10 февраля.';

let hidden = new Set();
/** Команды, которых в справке быть не должно (features.js передаёт их при запуске) */
export function setHelpHidden(names) { hidden = new Set(names); }

export const helpCommands = [
  new SlashCommandBuilder().setName('help').setDescription('📖 Все команды Клода по разделам')
    .addStringOption((o) => o.setName('раздел').setDescription('Сразу открыть раздел').setRequired(false)
      .addChoices(...SECTIONS.map((s) => ({ name: s.title, value: s.id })))),
].map((c) => c.toJSON());

const active = () => (hooks.activeCommands?.() || []).filter((c) => !hidden.has(c.name));
const slash = (list) => list.filter((c) => !c.type || c.type === 1);

function line(c) {
  const subs = (c.options || []).filter((o) => o.type === 1 || o.type === 2).map((o) => o.name);
  const desc = String(c.description || '').trim();
  return `\`/${c.name}\`${desc ? ` — ${desc}` : ''}${subs.length ? `\n  ↳ ${subs.join(' · ')}` : ''}`;
}

function sectionLines(sec, list) {
  const byName = new Map(slash(list).map((c) => [c.name, c]));
  if (sec.id === 'more') {
    const mapped = new Set(SECTIONS.flatMap((s) => s.cmds || []));
    const rest = slash(list).filter((c) => !mapped.has(c.name) && c.name !== 'help');
    return [...(sec.cmds || []).map((n) => byName.get(n)), ...rest].filter(Boolean).map(line);
  }
  return (sec.cmds || []).map((n) => byName.get(n)).filter(Boolean).map(line);
}

function startText(list) {
  const has = (n) => slash(list).some((c) => c.name === n);
  const pick = ['bank', 'daily', 'job', 'fish', 'blackjack', 'profile'].filter(has).map((n) => `\`/${n}\``).join(', ');
  return [
    '**Клоду можно писать прямо в чат:** упомяни его, ответь на его сообщение или просто позови по имени.',
    '',
    `**Самое популярное:** ${pick}.`,
    '**Деньги:** монеты дают за общение, `/daily`, работу и рыбалку. Банк, карты и вклады — в `/bank`.',
    '**С друзьями:** `/duel`, `/heist`, `/mafia`, `/poker`, `/court`.',
    '**В войсе:** скажи «Клод, …» — он ответит голосом. По субботам в 20:00 — турнир по блэкджеку.',
    '',
    'Выбери раздел в меню ниже, чтобы увидеть все команды.',
    list.some((c) => c.type === 3) ? '\nЕщё есть пункт в меню сообщения: ПКМ по сообщению → «Приложения» → «Цитата Клода».' : '',
  ].join('\n');
}

export function helpView(id = 'start') {
  const list = active();
  const sec = SECTIONS.find((s) => s.id === id) || SECTIONS[0];
  let text;
  if (sec.id === 'start') text = startText(list);
  else {
    const lines = sectionLines(sec, list);
    if (sec.id === 'holiday') text = (lines.length ? lines.join('\n') + '\n\n' : 'Сейчас праздничных команд нет.\n\n') + SEASON_HINT;
    else if (sec.id === 'order') text = [...lines, '', '**Бан-ворды** (слюры, нацизм, тема войны): в чате сообщение удаляется, в войсе Клод выкидывает из канала. На 10-й вылет за неделю — бан на сервере.', '**Незаконный контент** — предупреждение, потом тайм-аут.'].join('\n');
    else text = lines.join('\n') || 'Здесь пока пусто.';
  }
  if (text.length > 4000) text = text.slice(0, 3990) + '…';
  const total = slash(hooks.activeCommands?.() || []).length;
  const embed = new EmbedBuilder().setColor(0xd97757).setTitle(`📖 Команды Клода — ${sec.title}`).setDescription(text)
    .setFooter({ text: `Команд сейчас: ${total} · праздничные появляются в свой сезон` });
  const menu = new StringSelectMenuBuilder().setCustomId('help:sec').setPlaceholder('Выбери раздел')
    .addOptions(SECTIONS.map((s) => ({ label: s.title.replace(/^\S+\s/, ''), value: s.id, emoji: s.emoji, default: s.id === sec.id })));
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)], flags: MessageFlags.Ephemeral };
}

export async function onHelpCommand(it) {
  if (it.commandName !== 'help') return false;
  await it.reply(helpView(it.options.getString('раздел') || 'start'));
  return true;
}

export async function onHelpComponent(it) {
  if (!it.isStringSelectMenu?.() || it.customId !== 'help:sec') return false;
  const { flags, ...view } = helpView(it.values[0]);
  await it.update(view);
  return true;
}

export const __t = { SECTIONS, sectionLines, startText };
