/**
 * 🎨 /canvas — общий пиксельный холст сервера 48×48, 16 цветов.
 *  Каждый ставит пиксели по одному: «заряд» до 12 пикселей, копится по одному в 45 секунд.
 *  Рисуют в личном окне-редакторе: курсор стрелками (шаг 1 или 5), выбор цвета, пипетка,
 *  «кисть» (красит каждую клетку, по которой проходишь), переход по координатам.
 *  Каждый пиксель пишется в журнал — из него собирается таймлапс (GIF).
 *  По воскресеньям в 20:00 Клод выкладывает «холст недели», а раз в день сам
 *  рисует маленький автопортрет в каком-нибудь пустом месте.
 */
import {
  SlashCommandBuilder, EmbedBuilder, MessageFlags, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { db, kv, getUser } from './db.js';
import { Raster, rastersToGif } from './pixel.js';
import { local } from './time.js';
import { info } from './logger.js';

export const N = 48;
export const PALETTE = [
  ['Белый', '#f4efe6', '⬜'], ['Чёрный', '#1d1b1a', '⬛'], ['Серый', '#8a8580', '🩶'], ['Красный', '#e23d3d', '🟥'],
  ['Оранжевый', '#ff8a1f', '🟧'], ['Клод', '#d87756', '🦀'], ['Жёлтый', '#ffd34d', '🟨'], ['Салатовый', '#9be15d', '🍏'],
  ['Зелёный', '#2f9a5a', '🟩'], ['Бирюзовый', '#3ad1c6', '🩵'], ['Синий', '#3a6ad9', '🟦'], ['Тёмно-синий', '#1d2a6b', '🫐'],
  ['Фиолетовый', '#a77bff', '🟪'], ['Розовый', '#ff7eb6', '🩷'], ['Коричневый', '#8e5a33', '🟫'], ['Бежевый', '#f2c99a', '🍑'],
];
const CHARGE_MAX = 12, REGEN_MS = 45_000;
const CLAUDE = 'claude';
const nameOf = (id) => (id === CLAUDE ? 'Клод' : getUser(id)?.display_name || 'кто-то');

db.exec(`CREATE TABLE IF NOT EXISTS canvas_px (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, x INTEGER, y INTEGER, c INTEGER, prev INTEGER, uid TEXT);
CREATE INDEX IF NOT EXISTS idx_canvas_ts ON canvas_px(ts);`);

/* ============================ состояние ============================ */
let gridCache = null;
function grid() {
  if (!gridCache) {
    const s = kv.get('cv:grid');
    gridCache = new Uint8Array(N * N);
    if (typeof s === 'string' && s.length === N * N) for (let i = 0; i < s.length; i++) gridCache[i] = parseInt(s[i], 16) || 0;
  }
  return gridCache;
}
const saveGrid = () => kv.set('cv:grid', Array.from(grid(), (v) => v.toString(16)).join(''));
const at = (x, y) => grid()[y * N + x];
const clamp = (v) => Math.max(0, Math.min(N - 1, v));

export function charges(uid) {
  if (uid === CLAUDE) return { n: 99, next: 0 };
  const now = Date.now();
  const s = kv.get(`cv:ch:${uid}`) || { n: CHARGE_MAX, ts: now };
  const gained = Math.floor((now - s.ts) / REGEN_MS);
  let n = Math.min(CHARGE_MAX, s.n + gained);
  const ts = n >= CHARGE_MAX ? now : s.ts + gained * REGEN_MS;
  return { n, ts, next: n >= CHARGE_MAX ? 0 : Math.ceil((ts + REGEN_MS - now) / 1000) };
}

/** Поставить пиксель. Возвращает {ok} или {error} */
export function place(uid, x, y, c) {
  if (x < 0 || y < 0 || x >= N || y >= N || !(c >= 0 && c < PALETTE.length)) return { error: 'Мимо холста' };
  const prev = at(x, y);
  if (prev === c) return { ok: true, same: true };
  const ch = charges(uid);
  if (ch.n <= 0) return { error: `Краска кончилась — следующая капля через ${ch.next} с` };
  if (uid !== CLAUDE) kv.set(`cv:ch:${uid}`, { n: ch.n - 1, ts: ch.ts });
  grid()[y * N + x] = c;
  saveGrid();
  db.prepare('INSERT INTO canvas_px (ts, x, y, c, prev, uid) VALUES (?,?,?,?,?,?)').run(Date.now(), x, y, c, prev, uid);
  return { ok: true };
}

/* ============================ картинки ============================ */
function drawGrid(r, g, ox, oy, k) {
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) r.rect(ox + x * k, oy + y * k, k, k, PALETTE[g[y * N + x]][1]);
}
/** Весь холст с линейками */
export function renderCanvas(g = grid(), { k = 10 } = {}) {
  const M = 22, W = N * k + M + 8, H = N * k + M + 8;
  const r = new Raster(W, H, '#17130f');
  drawGrid(r, g, M, M, k);
  for (let i = 0; i <= N; i += 8) {
    const label = String(i === 0 ? 1 : i);
    const p = M + (i === 0 ? 0 : i - 1) * k + Math.floor(k / 2);
    r.text(label, p, 7, { k: 1, color: '#a99d8f', align: 'center' });
    r.text(label, M - 4, p - 3, { k: 1, color: '#a99d8f', align: 'right' });
    r.rect(p, M - 4, 1, 3, '#6f655b');
    r.rect(M - 4 + 0, p, 3, 1, '#6f655b');
  }
  return r.png();
}

/** Окно редактора: увеличенный кусок вокруг курсора + миникарта */
function renderEditor(cx, cy, c) {
  const V = 13, k = 18, M = 22;
  const half = Math.floor(V / 2);
  const x0 = Math.max(0, Math.min(N - V, cx - half)), y0 = Math.max(0, Math.min(N - V, cy - half));
  const mapK = 2, mapX = M + V * k + 14;
  const W = mapX + N * mapK + 10, H = M + V * k + 8;
  const r = new Raster(W, H, '#17130f');
  for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
    const x = x0 + i, y = y0 + j;
    r.rect(M + i * k, M + j * k, k, k, PALETTE[at(x, y)][1]);
  }
  // тонкая сетка
  for (let i = 1; i < V; i++) {
    for (let t = 0; t < V * k; t += 3) { r.put(M + i * k, M + t, '#3a332c'); r.put(M + t, M + i * k, '#3a332c'); }
  }
  // линейки
  for (let i = 0; i < V; i++) {
    if ((x0 + i + 1) % 2 === 1 || x0 + i === cx) r.text(String(x0 + i + 1), M + i * k + k / 2, 7, { k: 1, color: x0 + i === cx ? '#ffd34d' : '#6f655b', align: 'center' });
    if ((y0 + i + 1) % 2 === 1 || y0 + i === cy) r.text(String(y0 + i + 1), M - 3, M + i * k + k / 2 - 3, { k: 1, color: y0 + i === cy ? '#ffd34d' : '#6f655b', align: 'right' });
  }
  // курсор: внутри — выбранный цвет «призраком», рамка
  const px = M + (cx - x0) * k, py = M + (cy - y0) * k;
  r.rect(px + 5, py + 5, k - 10, k - 10, PALETTE[c][1]);
  r.frame(px - 2, py - 2, k + 4, k + 4, 2, '#ffffff');
  r.frame(px - 3, py - 3, k + 6, k + 6, 1, '#000000');
  // миникарта
  drawGrid(r, grid(), mapX, M, mapK);
  r.frame(mapX + x0 * mapK - 1, M + y0 * mapK - 1, V * mapK + 2, V * mapK + 2, 1, '#ff4fd8');
  r.rect(mapX + cx * mapK, M + cy * mapK, mapK, mapK, '#ffffff');
  r.text('КАРТА', mapX + N, 7, { k: 1, color: '#a99d8f', align: 'center' });
  return r.png();
}

/** Таймлапс по журналу: GIF ~80 кадров */
export function renderTimelapse({ since = 0 } = {}) {
  const rows = db.prepare('SELECT x, y, c, ts FROM canvas_px ORDER BY id').all();
  if (!rows.length) return null;
  const g = new Uint8Array(N * N);
  const k = 4;
  const frames = [];
  const shot = () => { const r = new Raster(N * k, N * k); drawGrid(r, g, 0, 0, k); frames.push(r); };
  let i = 0;
  for (; i < rows.length && rows[i].ts < since; i++) g[rows[i].y * N + rows[i].x] = rows[i].c;
  const rest = rows.length - i;
  if (!rest) return null;
  const step = Math.max(1, Math.ceil(rest / 80));
  shot();
  for (let n = 0; i < rows.length; i++, n++) {
    g[rows[i].y * N + rows[i].x] = rows[i].c;
    if ((n + 1) % step === 0) shot();
  }
  shot();
  const delays = frames.map((_, j) => (j === frames.length - 1 ? 300 : j === 0 ? 60 : 8));
  return rastersToGif(frames, delays, { loop: true });
}

/* ============================ статистика ============================ */
function artists(since = 0, limit = 5) {
  return db.prepare('SELECT uid, COUNT(*) AS n FROM canvas_px WHERE ts >= ? GROUP BY uid ORDER BY n DESC LIMIT ?').all(since, limit);
}
const totalPx = (since = 0) => db.prepare('SELECT COUNT(*) AS n FROM canvas_px WHERE ts >= ?').get(since).n;
const filled = () => grid().reduce((a, v) => a + (v ? 1 : 0), 0);

/* ============================ виды ============================ */
function publicView() {
  const week = Date.now() - 7 * 864e5;
  const top = artists(week);
  const e = new EmbedBuilder().setColor(0xd87756).setTitle('🎨 Общий холст сервера')
    .setDescription(`Рисуем все вместе, по пикселю. Нажми **🖌️ Рисовать** — откроется твой личный редактор.\nКраски: до **${CHARGE_MAX}** пикселей подряд, дальше по одному каждые ${REGEN_MS / 1000} с.`)
    .addFields(
      { name: '📊 Холст', value: `Закрашено: **${filled()}** из ${N * N} клеток\nВсего пикселей: **${totalPx()}** · за неделю: **${totalPx(week)}**`, inline: true },
      { name: '🏆 Художники недели', value: top.map((a, i) => `${['🥇', '🥈', '🥉', '4.', '5.'][i]} ${nameOf(a.uid)} — ${a.n}`).join('\n') || 'пока никого — будь первым!', inline: true },
    )
    .setImage('attachment://canvas.png')
    .setFooter({ text: 'По воскресеньям в 20:00 — «холст недели» с таймлапсом' });
  return {
    embeds: [e], files: [new AttachmentBuilder(renderCanvas(), { name: 'canvas.png' })], attachments: [],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('cv:open').setLabel('Рисовать').setEmoji('🖌️').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('cv:lapse').setLabel('Таймлапс').setEmoji('🎞️').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('cv:pub').setLabel('Обновить').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
    )],
    allowedMentions: { parse: [] },
  };
}

/** Состояние редактора живёт прямо в customId: x, y, цвет, шаг, кисть */
const sid = (a, s) => `cv:${a}:${s.x}:${s.y}:${s.c}:${s.step}:${s.brush ? 1 : 0}`;
function editorView(uid, s, note = '') {
  kv.set(`cv:cur:${uid}`, s);
  const ch = charges(uid);
  const [cname, , cem] = PALETTE[s.c];
  const under = PALETTE[at(s.x, s.y)];
  const e = new EmbedBuilder().setColor(parseInt(PALETTE[s.c][1].slice(1), 16)).setTitle('🖌️ Редактор холста')
    .setDescription([
      `📍 Курсор: **${s.x + 1}, ${s.y + 1}** · под курсором: ${under[2]} ${under[0]}`,
      `🎨 Цвет: ${cem} **${cname}** · шаг: **${s.step}** · кисть: **${s.brush ? 'вкл — красит на ходу' : 'выкл'}**`,
      `💧 Краска: **${ch.n}/${CHARGE_MAX}**${ch.next ? ` · +1 через ${ch.next} с` : ''}`,
      note ? `\n${note}` : '',
    ].filter(Boolean).join('\n'))
    .setImage('attachment://editor.png');
  const arrows = [['l', '⬅️'], ['u', '⬆️'], ['d', '⬇️'], ['r', '➡️']].map(([a, em]) => new ButtonBuilder().setCustomId(sid(a, s)).setEmoji(em).setStyle(ButtonStyle.Secondary));
  return {
    embeds: [e], files: [new AttachmentBuilder(renderEditor(s.x, s.y, s.c), { name: 'editor.png' })], attachments: [],
    components: [
      new ActionRowBuilder().addComponents(...arrows, new ButtonBuilder().setCustomId(sid('p', s)).setLabel('Поставить').setEmoji('🖌️').setStyle(ButtonStyle.Success).setDisabled(ch.n <= 0)),
      new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(sid('c', s)).setPlaceholder(`${cem} ${cname} — сменить цвет`)
        .addOptions(PALETTE.map(([ru, hex, em], i) => ({ label: ru, value: String(i), emoji: em, description: hex, default: i === s.c })))),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(sid('t', s)).setLabel(`Шаг ${s.step === 1 ? '1 → 5' : '5 → 1'}`).setEmoji('👣').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(sid('b', s)).setLabel(s.brush ? 'Кисть: вкл' : 'Кисть: выкл').setEmoji('🖍️').setStyle(s.brush ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(sid('e', s)).setLabel('Пипетка').setEmoji('💉').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(sid('g', s)).setLabel('Перейти').setEmoji('📍').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(sid('f', s)).setEmoji('🔄').setStyle(ButtonStyle.Secondary),
      ),
    ],
    flags: MessageFlags.Ephemeral,
  };
}

/* ============================ команды ============================ */
export const canvasCommands = [
  new SlashCommandBuilder().setName('canvas').setDescription('🎨 Общий пиксельный холст: рисуем все вместе по пикселю'),
].map((c) => c.toJSON());

export async function onCanvasCommand(it) {
  if (it.commandName !== 'canvas') return false;
  await it.reply(publicView());
  return true;
}

export async function onCanvasComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('cv:')) return false;
  const uid = it.user.id;
  if (id === 'cv:pub') { await it.update(publicView()); return true; }
  if (id === 'cv:open') {
    const s = kv.get(`cv:cur:${uid}`) || { x: N / 2, y: N / 2, c: 5, step: 1, brush: false };
    await it.reply(editorView(uid, s));
    return true;
  }
  if (id === 'cv:lapse') {
    await it.deferReply({ flags: MessageFlags.Ephemeral });
    const gif = renderTimelapse();
    await it.editReply(gif ? { content: `🎞️ Таймлапс холста — ${totalPx()} пикселей`, files: [new AttachmentBuilder(gif, { name: 'timelapse.gif' })] } : { content: 'Холст ещё пустой — нарисуй первый пиксель!' });
    return true;
  }
  const m = id.match(/^cv:([a-z]+):(\d+):(\d+):(\d+):(\d):(\d)$/);
  if (!m) return false;
  const [, a] = m;
  const s = { x: clamp(+m[2]), y: clamp(+m[3]), c: Math.min(PALETTE.length - 1, +m[4]), step: +m[5] === 5 ? 5 : 1, brush: m[6] === '1' };
  let note = '';
  if (a === 'g' && it.isButton()) {
    await it.showModal(new ModalBuilder().setCustomId(sid('gm', s)).setTitle('Перейти к клетке').addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('xy').setLabel(`Координаты: X и Y от 1 до ${N}`).setPlaceholder('например: 12 30').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(9)),
    ));
    return true;
  }
  if (a === 'gm' && it.isModalSubmit()) {
    const nums = (it.fields.getTextInputValue('xy').match(/\d+/g) || []).map(Number);
    if (nums.length >= 2) { s.x = clamp(nums[0] - 1); s.y = clamp(nums[1] - 1); } else note = '🙅 Напиши два числа: X и Y';
  }
  const mv = { l: [-1, 0], r: [1, 0], u: [0, -1], d: [0, 1] }[a];
  if (mv) {
    s.x = clamp(s.x + mv[0] * s.step); s.y = clamp(s.y + mv[1] * s.step);
    if (s.brush) {
      // кисть красит путь — каждую клетку, через которую прошли
      const fx = s.x - mv[0] * s.step, fy = s.y - mv[1] * s.step;
      const len = Math.max(Math.abs(s.x - fx), Math.abs(s.y - fy));
      let n = 0;
      for (let t = 1; t <= len; t++) {
        const r = place(uid, fx + mv[0] * t, fy + mv[1] * t, s.c);
        if (r.error) { note = `💧 ${r.error}`; break; }
        if (!r.same) n++;
      }
      if (n) note ||= `🖍️ Закрашено клеток: ${n}`;
    }
  }
  if (a === 'p') { const r = place(uid, s.x, s.y, s.c); note = r.error ? `💧 ${r.error}` : r.same ? 'Тут уже этот цвет' : '✅ Пиксель поставлен'; }
  if (a === 'c' && it.isStringSelectMenu()) s.c = Math.min(PALETTE.length - 1, Number(it.values[0]) || 0);
  if (a === 't') s.step = s.step === 1 ? 5 : 1;
  if (a === 'b') s.brush = !s.brush;
  if (a === 'e') { s.c = at(s.x, s.y); note = `💉 Взял цвет: ${PALETTE[s.c][2]} ${PALETTE[s.c][0]}`; }
  if (it.isModalSubmit() && !it.message) await it.reply(editorView(uid, s, note));
  else await it.update(editorView(uid, s, note));
  return true;
}

/* ============================ Клод и холст недели ============================ */
const SELF = [
  '..oooo..',
  '.oooooo.',
  'oobooboo',
  'oooooooo',
  '.oooooo.',
  '.o.o.o.o',
];
function claudeSelfie() {
  const h = SELF.length, w = SELF[0].length;
  for (let tries = 0; tries < 300; tries++) {
    const x0 = Math.floor(Math.random() * (N - w - 1)), y0 = Math.floor(Math.random() * (N - h - 1));
    let empty = true;
    for (let y = y0 - 1; y <= y0 + h && empty; y++) for (let x = x0 - 1; x <= x0 + w; x++) if (x >= 0 && y >= 0 && x < N && y < N && at(x, y) !== 0) { empty = false; break; }
    if (!empty) continue;
    SELF.forEach((row, j) => [...row].forEach((ch, i) => { if (ch !== '.') place(CLAUDE, x0 + i, y0 + j, ch === 'b' ? 1 : 5); }));
    return { x: x0 + 1, y: y0 + 1 };
  }
  return null;
}

export async function canvasTick(bot, ctx) {
  const t = local();
  // автопортрет Клода — раз в день после обеда, если на холсте вообще кто-то рисовал
  if (t.h >= 15 && t.h < 22 && kv.get('cv:selfie') !== t.key && totalPx() >= 10 && Math.random() < 0.05) {
    kv.set('cv:selfie', t.key);
    const p = claudeSelfie();
    if (p) info(`🎨 Клод нарисовал автопортрет на холсте (${p.x}, ${p.y})`);
  }
  // холст недели
  if (t.wd === 0 && t.h === 20 && kv.get('cv:weekly') !== t.key) {
    kv.set('cv:weekly', t.key);
    const week = Date.now() - 7 * 864e5;
    const n = totalPx(week);
    const chId = typeof ctx?.mainChannelId === 'function' ? ctx.mainChannelId() : ctx?.mainChannelId;
    if (n < 20 || !chId || !bot?.isReady()) return;
    const top = artists(week, 3);
    const gif = renderTimelapse({ since: week });
    await bot.send(chId, {
      content: `🎨 **Холст недели!** За неделю поставлено **${n}** пикселей.\n${top.map((a, i) => `${['🥇', '🥈', '🥉'][i]} ${nameOf(a.uid)} — ${a.n}`).join(' · ')}\nДорисовать: **/canvas**`,
      files: [new AttachmentBuilder(renderCanvas(), { name: 'canvas.png' }), ...(gif ? [new AttachmentBuilder(gif, { name: 'week.gif' })] : [])],
      allowedMentions: { parse: [] },
    });
  }
}
