/**
 * 🗄️ АРХИВ
 *
 * Здесь лежат пять запечатанных дел. Каждое — отдельная функция бота, зашифрованная (AES-256-GCM) так,
 * что даже сам бот не знает, что внутри, пока кто-нибудь не найдёт ключ. Ключ — фраза.
 * Фразы шепчут Клоду в личку. Иногда улике нужны не слова.
 *
 * Читать исходники и журнал может любой на сервере: /source (журнал бота — data/bot.log).
 * Улики разбросаны по исходникам, журналу, панели и самому Discord. Код ниже только сверяет
 * отпечатки (sha256) — ответов в нём нет. Не ищи их здесь: иди туда, куда указывает дело.
 *
 *   №1 «Тикер»   — Монеты в этом боте родились в одном файле. Там, где их считают, кто-то считал и другое.
 *   №2 «Тишина»  — Бот ведёт журнал и пишет туда всё. Даже то, что никто не должен был услышать. Тихий час — три ночи.
 *   №3 «Почерк»  — Буквы этого бота нарисованы вручную, пиксель за пикселем. Художник оставил среди них подпись.
 *   №4 «Аноним»  — У бота есть веб-панель. Браузер показывает не всё, что ему прислали.
 *   №5 «Пророк»  — Будущее записано в прошлом. Прочти README так, как его видит редактор, а не браузер.
 *
 * Раскрыл дело — функция открывается всему серверу, а в таблице тайн (/secrets) появляется твоё имя.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags, SlashCommandBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, StringSelectMenuBuilder,
} from 'discord.js';
import { db, kv, getUser } from '../db.js';
import { wallet, addCoins, spend, COIN } from '../economy.js';
import { purse, toPurse, fromPurse } from '../purse.js';
import { local, localDayStart, fmtDate, tz } from '../time.js';
import { Raster, normText } from '../pixel.js';
import { chat } from '../ai.js';
import { aiBudgetLow } from '../guardian.js';
import { hooks } from '../hooks.js';
import { discover, isTestId, nameOf } from '../arcana/registry.js';
import { info, warn } from '../logger.js';
import { renderNote } from './paper.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let FILE = null;
try { FILE = JSON.parse(fs.readFileSync(path.join(HERE, 'cases.json'), 'utf8')); } catch { FILE = null; }
const CASES = FILE?.cases || [];
const SALT = FILE?.salt || '';

/* ---------- отпечатки ---------- */
export const norm = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').trim();
const H = (n, ans) => crypto.createHash('sha256').update(`h|${SALT}|${n}|${ans}`).digest('hex');
const K = (n, ans) => crypto.createHash('sha256').update(`k|${SALT}|${n}|${ans}`).digest();
function open(blob, key) {
  try {
    const b = Buffer.from(blob, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch { return null; }
}

/** отпечаток → что он открывает */
const PRINTS = new Map();
for (const c of CASES) {
  (c.clues || []).forEach((cl, i) => PRINTS.set(cl.h, { c, kind: 'clue', i }));
  if (c.final) PRINTS.set(c.final.h, { c, kind: 'final' });
  for (const h of c.decoys || []) PRINTS.set(h, { c, kind: 'decoy' });
}
const steps = (c) => new Set((c.clues || []).map((x) => x.s)).size;

/* ---------- прогресс ---------- */
const prog = (uid) => kv.get(`ax:u:${uid}`) || {};
function markStep(uid, n, s) {
  const p = prog(uid);
  const a = new Set(p[n] || []);
  a.add(s);
  p[n] = [...a];
  kv.set(`ax:u:${uid}`, p);
}
const lockedUntil = (uid, n) => kv.get(`ax:lock:${uid}:${n}`) || 0;

/* ---------- запечатанные модули ---------- */
const bot = { send: null, dm: null, mainChannelId: () => null };
const loaded = new Map(); // n → экземпляр
export const api = {
  db, kv, crypto, getUser, nameOf, isTestId, info, warn,
  D: { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags, SlashCommandBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, StringSelectMenuBuilder },
  eco: { wallet, addCoins, spend, COIN },
  purse: { purse, toPurse, fromPurse },
  time: { local, localDayStart, fmtDate, tz },
  Raster, normText,
  ai: { chat, low: aiBudgetLow },
  bot,
};

async function loadModule(n, source) {
  const url = `data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`;
  const mod = await import(url);
  const inst = await mod.default(api);
  loaded.set(n, inst);
  return inst;
}
/** Для проверок: подключить модуль из исходника напрямую */
export const __loadSource = loadModule;

async function bootModules() {
  for (const c of CASES) {
    const key = kv.get(`ax:key:${c.n}`);
    if (!key) continue;
    const src = open(c.final.mod, Buffer.from(key, 'hex'));
    if (!src) { warn(`Архив: дело №${c.n} не открылось`); continue; }
    try { await loadModule(c.n, src); } catch (e) { warn(`Архив: дело №${c.n}: ${String(e.message).replace(/data:\S+/g, '<модуль>').slice(0, 200)}`); }
  }
}
await bootModules();

/* ---------- выдача улик ---------- */
async function deliver(user, payload, fallbackChannel) {
  try { return await user.send(payload); } catch {
    if (fallbackChannel?.send) await fallbackChannel.send({ content: `✉️ <@${user.id}>, Клод хотел тебе кое-что передать, но у тебя закрыта личка.`, allowedMentions: { users: [user.id] } }).catch(() => {});
    return null;
  }
}
function notePayload(c, note, s) {
  const e = new EmbedBuilder().setColor(note.color ?? 0x8e7f6a).setTitle(note.title || `Дело №${c.n}`)
    .setDescription(String(note.text || '').slice(0, 4000))
    .setFooter({ text: `🗄️ Архив · дело №${c.n} «${c.title}» · улика ${s} из ${steps(c)}` });
  const png = renderNote(note.img);
  const files = png ? [new AttachmentBuilder(png, { name: 'evidence.png' })] : [];
  if (png) e.setImage('attachment://evidence.png');
  return { embeds: [e], files };
}

async function unlock(c, ans, user, channel) {
  const key = K(c.n, ans);
  const first = !kv.get(`ax:key:${c.n}`);
  let inst = loaded.get(c.n);
  if (!inst) {
    const src = open(c.final.mod, key);
    if (!src) return void warn(`Архив: ключ к делу №${c.n} не подошёл`);
    kv.set(`ax:key:${c.n}`, key.toString('hex'));
    inst = await loadModule(c.n, src);
    hooks.reregister?.();
  }
  const meta = inst.meta || {};
  const d = discover(`x:${c.n}`, user.id);
  info(`🗄️ Архив: ${user.username} раскрыл(а) дело №${c.n}${first ? ' (первым на сервере)' : ''}`);
  const e = new EmbedBuilder().setColor(0xffd34d).setTitle(`🗄️ Дело №${c.n} «${c.title}» раскрыто`)
    .setDescription(`${first ? 'Ты первый(ая) на сервере, кто докопался.' : `Его уже раскрыли до тебя, но ты тоже дошёл(ла) до конца — засчитано 🟢`}\n\n# ${meta.em || '🗂️'} ${meta.ru || ''}\n${meta.desc || ''}\n\n${meta.how ? `**Как пользоваться:** ${meta.how}` : ''}`);
  await deliver(user, { embeds: [e] }, channel);
  if (first) {
    const pub = new EmbedBuilder().setColor(0xffd34d).setTitle('🗄️ Из архива Клода поднято дело!')
      .setDescription(`**${nameOf(user.id)}** распутал(а) дело №${c.n} «${c.title}» — по уликам в коде, журнале и переписке.\n# ${meta.em || '🗂️'} ${meta.ru || ''}\n_${meta.desc || ''}_${meta.cmd ? `\n\nОткрылась команда **${meta.cmd}** (если её не видно — перезапусти Discord)` : ''}\n-# В архиве ещё ${CASES.filter((x) => !kv.get(`ax:key:${x.n}`)).length} запечатанных дел · /secrets`);
    const ch = bot.mainChannelId?.();
    if (ch && bot.send) await bot.send(ch, { embeds: [pub], allowedMentions: { parse: [] } }).catch(() => {});
  }
  return d;
}

/** Проверить ответ. Возвращает true, если что-то совпало */
async function probe(ans, user, channel) {
  const hits = [];
  for (const c of CASES) {
    const h = H(c.n, ans);
    const hit = PRINTS.get(h);
    if (hit && hit.c === c) hits.push(hit);
  }
  if (!hits.length) return false;
  for (const hit of hits) {
    const { c } = hit;
    const lock = lockedUntil(user.id, c.n);
    if ((hit.kind === 'final' || hit.kind === 'decoy') && c.decoys?.length && lock > Date.now()) {
      await deliver(user, { content: `🔮 Пророк молчит. Он снова заговорит <t:${Math.floor(lock / 1000)}:R>.` }, channel);
      continue;
    }
    if (hit.kind === 'decoy') {
      const until = Date.now() + 864e5;
      kv.set(`ax:lock:${user.id}:${c.n}`, until);
      info(`🗄️ Архив: ${user.username} ошибся в деле №${c.n}`);
      await deliver(user, { content: `🔮 Печать не сходится. Пророк не прощает догадок — он замолкает до <t:${Math.floor(until / 1000)}:t> завтрашнего дня.` }, channel);
      continue;
    }
    if (hit.kind === 'clue') {
      const cl = c.clues[hit.i];
      const raw = open(cl.note, K(c.n, ans));
      if (!raw) continue;
      markStep(user.id, c.n, cl.s);
      info(`🗄️ Архив: ${user.username} нашёл(ла) улику ${cl.s} по делу №${c.n}`);
      await deliver(user, notePayload(c, JSON.parse(raw), cl.s), channel);
      continue;
    }
    markStep(user.id, c.n, steps(c) + 1);
    await unlock(c, ans, user, channel);
  }
  return true;
}

/* ---------- входы ---------- */
const hhmm = (t) => `${String(t.h).padStart(2, '0')}:${String(t.min).padStart(2, '0')}`;
/** Личное сообщение Клоду. { block: true } — если это было для архива */
export async function archiveDM(msg, data) {
  if (!CASES.length || isTestId(data.authorId)) return null;
  const user = msg.author;
  let hit = false;
  const said = norm(data.content);
  if (said && said.length <= 80) hit = await probe(`say:${said}`, user, null);
  if (await probe(`time:${hhmm(local(data.createdAt || Date.now()))}`, user, null)) hit = true;
  return hit ? { block: true } : null;
}
export function archiveOnMessage(msg, data) {
  if (!data.isDM || data.isBot) return null;
  // ответ архива асинхронный; обычный ответ Клода глушим только для точных фраз
  const said = norm(data.content);
  const exact = said && said.length <= 80 && CASES.some((c) => PRINTS.get(H(c.n, `say:${said}`))?.c === c);
  archiveDM(msg, data).catch((e) => warn(`Архив: ${e.message}`));
  return exact ? { block: true } : null;
}

/** Реакция на сообщение Клода */
export async function archiveReaction(reaction, user) {
  if (!CASES.length || user.bot) return;
  try {
    if (reaction.partial) await reaction.fetch();
    const m = reaction.message.partial ? await reaction.message.fetch() : reaction.message;
    if (m.author?.id !== reaction.client.user.id) return;
    const name = String(reaction.emoji?.name || '').replace(/️/g, '');
    if (!name) return;
    await probe(`react:${name}`, user, m.channel);
  } catch (e) { warn(`Архив (реакция): ${e.message}`); }
}

/* ---------- публичные улики: статус Клода и журнал ---------- */
const inWindow = (w, t) => { const m = t.h * 60 + t.min; const [a, b] = [w.from, w.to].map((s) => +s.slice(0, 2) * 60 + +s.slice(3)); return m >= a && m < b; };
function presenceClue() {
  const t = local();
  for (const c of CASES) if (c.pub?.presence && inWindow(c.pub.presence, t)) return { text: c.pub.presence.text };
  return null;
}
let presWas = null;
function journal() {
  const t = local();
  for (const c of CASES) {
    const j = c.pub?.journal;
    if (!j || hhmm(t) !== j.at) continue;
    const key = `ax:j:${c.n}`;
    if (kv.get(key) === t.key) continue;
    kv.set(key, t.key);
    info(j.text);
  }
}

/* ---------- команды и кнопки раскрытых дел ---------- */
export const archiveCommands = () => [...loaded.values()].flatMap((m) => m.commands || []);
hooks.extraCommands = archiveCommands;
export async function onArchiveCommand(it) {
  for (const m of loaded.values()) {
    if ((m.commands || []).some((c) => c.name === it.commandName)) { await m.onCommand(it); return true; }
  }
  return false;
}
export async function onArchiveComponent(it) {
  const id = it.customId || '';
  const mm = id.match(/^ax(\d):/);
  if (!mm) return false;
  const m = loaded.get(+mm[1]);
  if (!m?.onComponent) return false;
  await m.onComponent(it);
  return true;
}
export async function archiveTick() {
  journal();
  const p = presenceClue()?.text || null;
  if (p !== presWas) { presWas = p; hooks.refreshPresence?.(); }
  for (const [n, m] of loaded) {
    try { await m.tick?.(); } catch (e) { warn(`Архив №${n}: ${e.message}`); }
  }
}
export function archivePrompt(target) {
  return [...loaded.values()].map((m) => { try { return m.prompt?.(target) || ''; } catch { return ''; } }).join('');
}

/* ---------- строки для таблицы тайн ---------- */
export function archiveSection(viewer) {
  const REAL = "user_id NOT LIKE 'test-%' AND user_id NOT LIKE 'tst-%' AND user_id NOT LIKE 'panel-%'";
  const p = viewer ? prog(viewer) : {};
  const rows = CASES.map((c) => {
    const first = db.prepare(`SELECT * FROM discoveries WHERE code = ? AND ${REAL}`).get(`x:${c.n}`);
    const mine = viewer ? !!db.prepare('SELECT 1 FROM discovery_users WHERE code = ? AND user_id = ?').get(`x:${c.n}`, viewer) : false;
    const meta = loaded.get(c.n)?.meta || {};
    const got = (p[c.n] || []).filter((s) => s <= steps(c)).length;
    return {
      code: `x:${c.n}`, n: c.n, title: c.title, found: !!first && !!meta.ru, by: first?.user_id || null, ts: first?.ts || null, uses: first?.uses || 0, mine,
      em: meta.em || '🗂️', ru: meta.ru || `Дело №${c.n}`, desc: meta.desc || '', cmd: meta.cmd || '', icon: meta.icon || 'scroll', pal: meta.pal || ['#e8d39a', '#8e5a33', '#3b3630'], rarity: 'mythic',
      clues: got, of: steps(c),
    };
  });
  return { key: 'arc', em: '🗄️', ru: 'Архив', rows };
}
hooks.archiveSection = archiveSection;

/** При запуске */
export function initArchive(api2, ctx) {
  bot.send = api2.send; bot.dm = api2.dm; bot.mainChannelId = () => ctx?.mainChannelId?.();
  const prev = hooks.presence;
  hooks.presence = () => prev?.() || presenceClue();
  if (CASES.length) info(`🗄️ Архив: дел ${CASES.length}, раскрыто ${loaded.size}`);
}
