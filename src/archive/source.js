/**
 * 📂 /source — исходники бота прямо в Discord, чтобы копаться в коде мог каждый, а не только владелец.
 * Только чтение и только то, что не опасно показывать: ключи, база, защита и старые тайны закрыты.
 * Журнал бота — отфильтрованный: без ответов Клода, ссылок и ошибок.
 * Всё видно только тому, кто смотрит (эфемерно), — чтобы не спойлерить другим.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { DATA_DIR } from '../db.js';
import { redactSecrets } from '../guardian.js';
import { warn } from '../logger.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const JOURNAL = 'data/bot.log';
const PAGE = 40, WIDTH = 140, LIMIT = 1850;
const TEXT = /\.(js|mjs|cjs|json|md|html|css|cmd|vbs|txt|example)$|^\.gitignore$/i;
const SKIP = /^(node_modules|\.git|data|assets)(\/|$)/;
const LOCKED = [/^\.env/, /^src\/arcana\//, /^src\/(secrets|hidden|auth|guardian|sentinel)\.js$/, /^src\/panel\//];
export const isLocked = (p) => LOCKED.some((re) => re.test(p));

/* ---------- файлы ---------- */
let cache = { at: 0, files: [] };
export function files() {
  if (Date.now() - cache.at < 60e3) return cache.files;
  const out = [];
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (SKIP.test(p)) continue;
      if (e.isDirectory()) walk(p);
      else if (TEXT.test(e.name)) out.push(p);
    }
  };
  walk('');
  out.push(JOURNAL);
  cache = { at: Date.now(), files: out.sort() };
  return cache.files;
}
const dirs = () => ['', ...new Set(files().flatMap((f) => f.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))))].sort();

const SECRET_LINE = /secret:\s*true/;
function journalLines() {
  let raw = '';
  try {
    const f = path.join(DATA_DIR, 'bot.log');
    const size = fs.statSync(f).size, from = Math.max(0, size - 3_000_000);
    const fd = fs.openSync(f, 'r');
    const buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    fs.closeSync(fd);
    raw = buf.toString('utf8');
  } catch { return ['(журнал пуст)']; }
  return raw.split(/\r?\n/).filter((l) => /^\[/.test(l) && !/→|←|https?:|trycloudflare|Пригласить|парол|password|token|ключ|личк| ERROR | WARN /i.test(l)).map((l) => redactSecrets(l).trimEnd());
}
export function readLines(p) {
  if (p === JOURNAL) return journalLines();
  const text = fs.readFileSync(path.join(ROOT, p), 'utf8');
  return text.split(/\r?\n/).map((l) => (SECRET_LINE.test(l) ? '  /* ███████ засекречено ███████ */' : redactSecrets(l)));
}

/* ---------- виды ---------- */
const eph = (payload) => ({ ...payload, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
const fence = (s) => s.replace(/```/g, 'ˋˋˋ');
const lang = (p) => (/\.(m|c)?js$/.test(p) ? 'js' : /\.json$/.test(p) ? 'json' : /\.html$/.test(p) ? 'html' : /\.css$/.test(p) ? 'css' : /\.md$/.test(p) ? 'md' : '');

export function fileView(p, start = null, mark = null) {
  if (isLocked(p)) return eph({ content: `🔒 \`${p}\` — **засекречено.** Здесь лежит то, что не показывают даже детективам.`, components: [] });
  const list = files();
  const idx = list.indexOf(p);
  if (idx < 0) return eph({ content: `🤷 Файла \`${p}\` нет. Начни с \`/source\` без параметров.`, components: [] });
  const lines = readLines(p);
  let s = start == null ? (p === JOURNAL ? Math.max(0, lines.length - PAGE) : 0) : Math.max(0, Math.min(start, Math.max(0, lines.length - 1)));
  const w = String(lines.length).length;
  let body = '', e = s;
  while (e < lines.length && e - s < PAGE) {
    let l = lines[e];
    if (l.length > WIDTH) l = l.slice(0, WIDTH) + '…';
    const row = `${String(e + 1).padStart(w)}${e + 1 === mark ? '▶' : '│'} ${l}\n`;
    if (body.length + row.length > LIMIT) break;
    body += row; e++;
  }
  const back = Math.max(0, s - (e - s || PAGE));
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`src:p:${idx}:0:a`).setEmoji('⏮').setStyle(ButtonStyle.Secondary).setDisabled(s === 0),
    new ButtonBuilder().setCustomId(`src:p:${idx}:${back}:b`).setEmoji('◀').setStyle(ButtonStyle.Secondary).setDisabled(s === 0),
    new ButtonBuilder().setCustomId(`src:p:${idx}:${e}:c`).setEmoji('▶').setStyle(ButtonStyle.Secondary).setDisabled(e >= lines.length),
    new ButtonBuilder().setCustomId(`src:p:${idx}:${Math.max(0, lines.length - PAGE)}:d`).setEmoji('⏭').setStyle(ButtonStyle.Secondary).setDisabled(e >= lines.length),
    new ButtonBuilder().setCustomId(`src:d:${Math.max(0, dirs().indexOf(p.split('/').slice(0, -1).join('/')))}:0`).setEmoji('📁').setLabel('Папка').setStyle(ButtonStyle.Secondary));
  const head = `📄 **${p}** · строки ${s + 1}–${e} из ${lines.length}${p === JOURNAL ? ' · журнал бота (без ответов Клода и ссылок)' : ''}`;
  return eph({ content: `${head}\n\`\`\`${lang(p)}\n${fence(body) || ' '}\`\`\``, components: [row] });
}

export function dirView(dir = '', page = 0) {
  const list = files();
  const pre = dir ? `${dir}/` : '';
  const sub = [...new Set(list.filter((f) => f.startsWith(pre)).map((f) => f.slice(pre.length)).filter((r) => r.includes('/')).map((r) => r.split('/')[0]))].sort();
  const own = list.filter((f) => f.startsWith(pre) && !f.slice(pre.length).includes('/'));
  const entries = [...sub.map((d) => ({ p: pre + d, dir: true })), ...own.map((f) => ({ p: f, dir: false }))];
  const per = 25, pages = Math.max(1, Math.ceil(entries.length / per));
  page = Math.max(0, Math.min(page, pages - 1));
  const chunk = entries.slice(page * per, page * per + per);
  const lines = chunk.map((x) => `${x.dir ? '📁' : isLocked(x.p) ? '🔒' : x.p === JOURNAL ? '📜' : '📄'} ${x.p.slice(pre.length)}${x.dir ? '/' : ''}`);
  const comps = [];
  if (chunk.length) {
    comps.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('src:o').setPlaceholder('Открыть…')
      .addOptions(chunk.map((x) => ({ label: (x.p.slice(pre.length) + (x.dir ? '/' : '')).slice(0, 100), value: (x.dir ? 'd:' : 'f:') + x.p, emoji: x.dir ? '📁' : isLocked(x.p) ? '🔒' : '📄' })))));
  }
  const di = dirs().indexOf(dir);
  const nav = [];
  if (dir) nav.push(new ButtonBuilder().setCustomId(`src:d:${Math.max(0, dirs().indexOf(dir.split('/').slice(0, -1).join('/')))}:0`).setEmoji('⬆️').setLabel('Наверх').setStyle(ButtonStyle.Secondary));
  if (pages > 1) {
    nav.push(new ButtonBuilder().setCustomId(`src:d:${di}:${page - 1}:b`).setEmoji('◀').setStyle(ButtonStyle.Secondary).setDisabled(page === 0));
    nav.push(new ButtonBuilder().setCustomId(`src:d:${di}:${page + 1}:c`).setEmoji('▶').setStyle(ButtonStyle.Secondary).setDisabled(page >= pages - 1));
  }
  if (nav.length) comps.push(new ActionRowBuilder().addComponents(...nav));
  return eph({
    content: `📂 **/${dir}**${pages > 1 ? ` · стр. ${page + 1}/${pages}` : ''}\n${lines.join('\n') || '(пусто)'}\n-# 🔒 — засекречено · 📜 ${JOURNAL} — журнал бота · искать по всему коду: /source поиск: …`,
    components: comps,
  });
}

export function searchView(q, inPath = null) {
  const needle = String(q).toLowerCase();
  if (needle.length < 2) return eph({ content: 'Для поиска нужно хотя бы 2 символа.' });
  const hits = [];
  const scope = inPath ? [inPath] : files().filter((f) => f !== JOURNAL);
  for (const f of scope) {
    if (isLocked(f)) continue;
    let lines;
    try { lines = readLines(f); } catch { continue; }
    lines.forEach((l, i) => { if (hits.length < 200 && l.toLowerCase().includes(needle)) hits.push({ f, i, l: l.trim() }); });
  }
  if (!hits.length) return eph({ content: `🔎 «${q}» — ничего не нашлось${inPath ? ` в \`${inPath}\`` : ''}.` });
  const shown = hits.slice(0, 15).map((h) => `\`${h.f}:${h.i + 1}\` ${fence(h.l.slice(0, 90)).replace(/`/g, 'ˋ')}`);
  const list = files();
  const menu = new StringSelectMenuBuilder().setCustomId('src:o').setPlaceholder('Открыть место…')
    .addOptions(hits.slice(0, 25).map((h, k) => ({ label: `${h.f}:${h.i + 1}`.slice(0, 100), value: `l:${list.indexOf(h.f)}:${h.i}:${k}`, description: h.l.slice(0, 90) || ' ' })));
  return eph({ content: `🔎 «${q}» — совпадений: ${hits.length >= 200 ? '200+' : hits.length}\n${shown.join('\n')}`.slice(0, 1990), components: [new ActionRowBuilder().addComponents(menu)] });
}

/* ---------- Discord ---------- */
export const sourceCommands = [
  new SlashCommandBuilder().setName('source').setDescription('📂 Исходники бота: читать код и журнал, искать улики')
    .addStringOption((o) => o.setName('файл').setDescription('Файл или папка (например src/archive)').setAutocomplete(true))
    .addIntegerOption((o) => o.setName('строка').setDescription('С какой строки показать').setMinValue(1))
    .addStringOption((o) => o.setName('поиск').setDescription('Найти текст во всём коде (или в выбранном файле)').setMaxLength(60))
    .toJSON(),
];

export async function onSourceCommand(it) {
  if (it.commandName !== 'source') return false;
  const p = (it.options.getString('файл') || '').trim().replace(/^\/+|\/+$/g, '').replace(/\\/g, '/');
  const line = it.options.getInteger('строка');
  const q = it.options.getString('поиск');
  let view;
  if (q) view = searchView(q, p && files().includes(p) ? p : null);
  else if (!p || dirs().includes(p)) view = dirView(p);
  else view = fileView(p, line ? Math.max(0, line - 6) : null, line);
  await it.reply(view);
  return true;
}

export async function onSourceComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('src:')) return false;
  const list = files();
  let view = null;
  let m = id.match(/^src:p:(\d+):(\d+)(:\w)?$/);
  if (m) view = list[+m[1]] ? fileView(list[+m[1]], +m[2]) : null;
  m = id.match(/^src:d:(\d+):(-?\d+)(:\w)?$/);
  if (m) view = dirView(dirs()[+m[1]] ?? '', +m[2]);
  if (id === 'src:o') {
    const v = it.values?.[0] || '';
    if (v.startsWith('d:')) view = dirView(v.slice(2));
    else if (v.startsWith('f:')) view = fileView(v.slice(2));
    else if (v.startsWith('l:')) { const [, fi, li] = v.split(':'); view = list[+fi] ? fileView(list[+fi], Math.max(0, +li - 5), +li + 1) : null; }
  }
  if (!view) view = eph({ content: '⌛ Эта страница устарела — открой /source заново.', components: [] });
  const { flags, ...upd } = view;
  void flags;
  await it.update(upd).catch((e) => { warn(`📂 /source: ${e.message}`); return it.reply(view).catch(() => {}); });
  return true;
}

export async function onSourceAutocomplete(it) {
  if (it.commandName !== 'source') return false;
  const q = String(it.options.getFocused() || '').toLowerCase().replace(/\\/g, '/');
  const all = [...dirs().filter(Boolean).map((d) => `${d}/`), ...files()];
  const hit = all.filter((p) => p.toLowerCase().includes(q)).sort((a, b) => a.length - b.length).slice(0, 25);
  await it.respond(hit.map((p) => ({ name: `${isLocked(p) ? '🔒 ' : ''}${p}`.slice(0, 100), value: p.replace(/\/$/, '').slice(0, 100) }))).catch(() => {});
  return true;
}
