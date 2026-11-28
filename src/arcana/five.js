/**
 * 🌟 Ультимативная тайна №5 — владельцу не рассказываем, пусть находят сами.
 *
 * Если угостить Клода яйцом, он замечает, что внутри кто-то шевелится: «Это не еда!» — и из яйца
 * вылупляется питомец. Вид и окрас случайные (иногда — дракончик), пиксельный спрайт рисуется кодом.
 * Питомец растёт (малыш → подросток → взрослый), голодает, скучает и устаёт; его кормят едой и рыбой
 * из рюкзака, с ним играют, его отправляют в экспедиции (1/3/8 ч) за монетами и предметами.
 * Во что он вырастет к 10-му уровню, зависит от еды: сладкое, рыба, мясное или овощи.
 * Двое суток без еды — и он уходит жить к Клоду (вернуть можно за выкуп в кошелёк Клода).
 * Клод знает о питомцах и спрашивает о них в разговоре.
 */
import crypto from 'node:crypto';
import {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  AttachmentBuilder, MessageFlags,
} from 'discord.js';
import { db, kv, getUser } from '../db.js';
import { CATALOG } from '../catalog.js';
import { RARITY, removeItem, itemDef } from '../items.js';
import { gain } from '../inventory.js';
import { addCoins, spend, wallet, COIN } from '../economy.js';
import { toPurse } from '../purse.js';
import { local } from '../time.js';
import { Raster, rastersToGif } from '../pixel.js';
import { discover, nameOf, isTestId } from './registry.js';
import { info, warn } from '../logger.js';

const rnd = (n) => crypto.randomInt(n);
const rand01 = () => rnd(1_000_000) / 1_000_000;
const pick = (a) => a[rnd(a.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const eph = (it, content, extra = {}) => it.reply({ content, flags: MessageFlags.Ephemeral, ...extra }).catch(() => {});
export const __t = { fast: false };
const HOUR = () => (__t.fast ? 50 : 3.6e6);

/* ============================ виды и спрайты ============================ */
// o — контур, a — основной, b — брюшко, e — глаз, w — блик, m — румянец/рот, c — особенность (рога, крылья, хвост), y — клюв/лапы
const SPECIES = {
  blob: { ru: 'Слизнёк', pals: [['#5ed38a', '#c8f5d8'], ['#62a8ff', '#d6ecff'], ['#ff7eb6', '#ffe0ee'], ['#ffd34d', '#fff4c2']], rows: [
    '................', '.......cc.......', '......oooo......', '....ooaaaaoo....', '...oaaaaaaaao...', '..oaaaaaaaaaao..', '..oawaaaawaaao..',
    '.oaaeaaaaeaaaao.', '.oaaaaaaaaaaaao.', '.oamaaammaaamao.', '.oaaaaaaaaaaaao.', '.oabbbbbbbbbbao.', '..obbbbbbbbbbo..', '...oooooooooo...'] },
  bird: { ru: 'Птенчик', pals: [['#ffd34d', '#fff4c2'], ['#ff9f43', '#ffe2c2'], ['#62a8ff', '#e0f0ff']], rows: [
    '.......cc.......', '......oooo......', '.....oaaaao.....', '....oawaaaao....', '....oaeaaayyo...', '....oaaaaaaao...', '...oaaaabbaao...',
    '..ocaaabbbbaco..', '..occaabbbbacco.', '...oaaabbbbao...', '....oaaaaaao....', '.....oyo.oyo....', '.....y.....y....'] },
  lizard: { ru: 'Ящерка', pals: [['#7fd35e', '#e8ffd6'], ['#3fbfb0', '#d6fff8'], ['#a77bff', '#ece2ff']], rows: [
    '................', '..oooo..........', '.oaaaao.........', 'oawaaaao........', 'oaeaaaaaoooo....', 'oaaaaaaaaaaao...', '.oommaaabbbaao..',
    '..oaaaabbbbaaoc.', '..oaaaabbbbaaocc', '...oaoaaaoaoo.cc', '...oo.oo.oo....c'] },
  cat: { ru: 'Котёнок', pals: [['#ff9f43', '#ffe2c2'], ['#9aa0a6', '#eef2f4'], ['#3a3530', '#c9c3bd'], ['#f4f0e8', '#ffffff']], rows: [
    '..o........o....', '.oao......oao...', '.oaaoooooooaao..', '.oaaaaaaaaaaao..', '.oawaaaaaawaao..', '.oaeaaaaaaaeao..', '.oaaaaammaaaaao.',
    '..oaaammmmaaao..', '..oabbbbbbbbao.c', '..oabbbbbbbbaoc.', '..oaaoaaaaoaao..', '...oo.oooo.oo...'] },
  dragon: { ru: 'Дракончик', pals: [['#e5484d', '#ffd6a0'], ['#a77bff', '#ffe6a0'], ['#3fbf6a', '#fff2b0']], rows: [
    '..c.......c.....', '..oc.....co.....', '..oaaoooaao.....', '.oaaaaaaaaao....', '.oawaaaaawao....', '.oaeaaaaaeaao...', '.oaaaammaaaao.cc',
    'cc.oaabbbbaaoocc', 'ccooaabbbbaaaocc', '.ccoaabbbbaaoc..', '...oaaoaaoaao...', '...oo.oo.oo.....'] },
};
const FORMS = {
  sweet: { ru: 'Зефирный', pal: ['#ffb3d1', '#fff0f6'], c: '#ff7eb6' },
  fish: { ru: 'Морской', pal: ['#62c8f0', '#d6f4ff'], c: '#3a6ad9' },
  meat: { ru: 'Свирепый', pal: ['#c8483a', '#ffcf9a'], c: '#5a1a14' },
  veggie: { ru: 'Лесной', pal: ['#7fd35e', '#e8ffd6'], c: '#3f8f4a' },
};
const darken = (hex, f = 0.45) => { const n = parseInt(hex.slice(1), 16); return `#${[16, 8, 0].map((s) => Math.round(((n >> s) & 255) * f).toString(16).padStart(2, '0')).join('')}`; };
const STAGE = (lvl) => (lvl >= 10 ? 'adult' : lvl >= 5 ? 'teen' : 'baby');
const STAGE_RU = { baby: 'малыш', teen: 'подросток', adult: 'взрослый' };

/** Холст питомца для Raster.sprite */
function petCanvas(p, { sleeping = false, blink = false } = {}) {
  const sp = SPECIES[p.species];
  const form = p.form && FORMS[p.form];
  const [a, b] = form ? form.pal : sp.pals[p.pal % sp.pals.length];
  const stage = STAGE(p.level);
  const map = { o: darken(a, 0.4), a, b, e: '#1c1310', w: '#ffffff', m: '#ff8aa0', c: form ? form.c : darken(a, 0.75), y: '#ffb03a' };
  if (stage !== 'adult') map.c = stage === 'teen' ? map.c : null; // у малыша нет рожек, крыльев и хвоста
  const rows = sp.rows;
  return {
    w: 16, h: rows.length,
    get: (x, y) => {
      let ch = rows[y]?.[x];
      if (!ch || ch === '.') return null;
      if ((sleeping || blink) && (ch === 'e' || ch === 'w')) ch = rows[y][x] === 'e' ? 'o' : 'a';
      return map[ch] ?? (ch === 'c' ? null : null);
    },
  };
}

function renderRoom(p, { frames = 4 } = {}) {
  const W = 360, H = 220;
  const night = local().h < 7 || local().h >= 22;
  const away = !!p.trip;
  const sleeping = !away && p.energy < 20;
  const out = [];
  const k = { baby: 5, teen: 6, adult: 7 }[STAGE(p.level)];
  for (let f = 0; f < frames; f++) {
    const r = new Raster(W, H, '#2a2335');
    r.rect(0, 150, W, 70, '#3a2e26');
    for (let x = 0; x < W; x += 24) r.rect(x, 150, 1, 70, '#33281f');
    // окно
    r.rect(24, 24, 72, 60, '#1c1626'); r.rect(28, 28, 64, 52, night ? '#0e1430' : '#7ec8ff'); r.rect(59, 28, 2, 52, '#1c1626'); r.rect(28, 53, 64, 2, '#1c1626');
    if (night) { r.rect(70, 36, 10, 10, '#fff2b0'); r.rect(73, 36, 7, 7, '#0e1430'); r.rect(36, 62, 2, 2, '#ffffff'); r.rect(48, 34, 1, 1, '#ffffff'); }
    else { r.rect(36, 34, 12, 12, '#ffd34d'); }
    // миска
    r.rect(250, 186, 40, 12, '#8e5a33'); r.rect(254, 182, 32, 6, p.food > 30 ? '#c8833a' : '#5a3a20');
    if (away) {
      r.text('УШЁЛ В ЭКСПЕДИЦИЮ', W / 2, 110, { k: 2, color: '#ffd34d', align: 'center' });
      r.text('СКОРО ВЕРНЁТСЯ', W / 2, 134, { k: 1, color: '#c9c3bd', align: 'center' });
    } else {
      const c = petCanvas(p, { sleeping, blink: f === 2 && !sleeping });
      const dy = sleeping ? 0 : [0, -2, -3, -2][f % 4];
      const x = Math.round(W / 2 - (16 * k) / 2), y = 182 - c.h * k + dy;
      r.rect(x + 8, 184, 16 * k - 16, 4, '#2a2018'); // тень
      r.sprite(c, x, y, k);
      if (sleeping) { r.text('Z', x + 16 * k, y - 4 - (f % 2) * 4, { k: 2, color: '#d6e8ff' }); }
      else if (p.food < 25) r.text('!', x + 16 * k + 2, y, { k: 3, color: '#e5484d' });
      else if (p.joy > 80 && f % 2) { r.rect(x - 10, y + 6, 4, 4, '#ff7eb6'); r.rect(x + 16 * k + 6, y + 12, 4, 4, '#ff7eb6'); }
    }
    r.text(`${p.name}`.toUpperCase().slice(0, 16), W - 12, 18, { k: 2, color: '#ffffff', align: 'right' });
    r.text(`УР. ${p.level}`, W - 12, 40, { k: 1, color: '#ffd34d', align: 'right' });
    out.push(r);
  }
  return out.length === 1 ? out[0].png() : rastersToGif(out, [40, 18, 12, 18], { loop: true });
}

/** Анимация вылупления: яйцо качается, трескается, раскалывается — и вот он */
function renderHatch(p) {
  const W = 240, H = 200, out = [], delays = [];
  const egg = (r, tilt, cracks) => {
    const cx = 120 + tilt * 3, cy = 112;
    for (let y = -40; y <= 40; y++) for (let x = -30; x <= 30; x++) {
      const yy = y < 0 ? y / 40 : y / 34, v = (x / 30) ** 2 + yy ** 2;
      if (v <= 1) r.rect(cx + x + Math.round(tilt * y / 20), cy + y, 1, 1, v > 0.85 ? '#c9c1b6' : (x < -10 && y < -10 ? '#ffffff' : '#f4efe4'));
    }
    const zig = [[-24, -2], [-14, 6], [-4, -4], [6, 6], [16, -3], [24, 4]];
    for (let i = 0; i < Math.min(cracks, zig.length - 1); i++) {
      const [x0, y0] = zig[i], [x1, y1] = zig[i + 1];
      for (let t = 0; t <= 10; t++) r.rect(cx + Math.round(x0 + (x1 - x0) * t / 10), cy + Math.round(y0 + (y1 - y0) * t / 10), 2, 2, '#3a3530');
    }
  };
  const bg = () => { const r = new Raster(W, H, '#1c1626'); r.rect(0, 160, W, 40, '#3a2e26'); return r; };
  for (const [tilt, cracks, d] of [[0, 0, 40], [-2, 0, 8], [2, 0, 8], [0, 1, 30], [-3, 2, 6], [3, 3, 6], [0, 5, 30]]) { const r = bg(); egg(r, tilt, cracks); out.push(r); delays.push(d); }
  for (let f = 0; f < 4; f++) {
    const r = bg();
    const k = 6, c = petCanvas(p, { blink: f === 2 });
    r.sprite(c, 120 - 48, 156 - c.h * k + [0, -3, -4, -3][f], k);
    r.rect(40, 150, 30, 12, '#f4efe4'); r.rect(172, 148, 28, 14, '#f4efe4'); // скорлупки
    if (f % 2) for (let i = 0; i < 6; i++) r.rect(30 + i * 34, 30 + (i % 3) * 14, 3, 3, '#ffd34d');
    out.push(r); delays.push(f === 3 ? 400 : 20);
  }
  return rastersToGif(out, delays, { loop: false });
}

/* ============================ данные ============================ */
const key = (uid) => `ar5:pet:${uid}`;
export const getPet = (uid) => kv.get(key(uid));
const savePet = (uid, p) => kv.set(key(uid), p);
const allPets = () => db.prepare("SELECT key, value FROM kv WHERE key LIKE 'ar5:pet:%'").all().map((r) => ({ uid: r.key.slice(8), p: JSON.parse(r.value) })).filter((x) => x.p);
const NAMES = ['Пиксель', 'Бублик', 'Кекс', 'Сухарик', 'Шнурок', 'Пельмень', 'Зефир', 'Байт', 'Флешка', 'Тостер', 'Крошка', 'Пушок', 'Бобик', 'Ватрушка', 'Чипс'];
const xpFor = (n) => 15 * n * (n + 1); // опыт до уровня n+1
const SWEET = new Set(['cookie', 'candy', 'icecream', 'donut', 'cake', 'chocolate', 'pumpkin_pie']);
const MEAT = new Set(['burger', 'shawarma', 'pelmeni', 'borsch', 'sushi']);
const VEG = new Set(['banana', 'carrot', 'mandarin', 'golden_apple', 'bread', 'cheese']);
const dietOf = (d) => (d.cat === 'fish' ? 'fish' : SWEET.has(d.id) ? 'sweet' : MEAT.has(d.id) ? 'meat' : VEG.has(d.id) ? 'veggie' : 'other');
const edible = (d) => d && ((d.cat === 'food' && d.id !== 'egg') || d.id === 'chocolate' || (d.cat === 'fish' && d.rarity !== 'junk'));

function hatch(uid) {
  const species = rand01() < 0.06 ? 'dragon' : pick(['blob', 'bird', 'lizard', 'cat']);
  const p = {
    name: pick(NAMES), species, pal: rnd(4), born: Date.now(), level: 1, xp: 0, food: 70, joy: 80, energy: 100, at: Date.now(),
    diet: { sweet: 0, fish: 0, meat: 0, veggie: 0, other: 0 }, form: null, trip: null, away: false, starving: null, lastPlay: 0, trips: 0,
  };
  savePet(uid, p);
  return p;
}

/** Обновить показатели по прошедшему времени */
function refresh(uid, p) {
  const now = Date.now();
  const h = Math.max(0, (now - (p.at || now)) / HOUR());
  if (h > 0 && !p.away) {
    if (!p.trip) {
      p.food = clamp(p.food - 4 * h, 0, 100);
      p.joy = clamp(p.joy - (p.food < 20 ? 4.5 : 2.5) * h, 0, 100);
      p.energy = clamp(p.energy + 6 * h, 0, 100);
    }
    if (p.food <= 0) p.starving = p.starving || now; else p.starving = null;
    if (p.starving && now - p.starving > 48 * HOUR()) { p.away = true; p.trip = null; info(`🐾 Питомец ${p.name} ушёл жить к Клоду от ${nameOf(uid)}`); }
  }
  p.at = now;
  return p;
}
function addXp(p, n) {
  p.xp += n;
  const notes = [];
  while (p.xp >= xpFor(p.level)) {
    p.xp -= xpFor(p.level);
    p.level++;
    notes.push(`🆙 **${p.name}** вырос(ла) до уровня **${p.level}**!`);
    if (p.level === 5) notes.push(`✨ ${p.name} теперь подросток — смотри, какие ${p.species === 'bird' ? 'крылышки' : p.species === 'cat' ? 'ушки и хвост' : 'рожки'} проклюнулись!`);
    if (p.level === 10) {
      const top = Object.entries(p.diet).filter(([k]) => k !== 'other').sort((a, b) => b[1] - a[1])[0];
      const total = Object.values(p.diet).reduce((a, b) => a + b, 0) || 1;
      p.form = top && top[1] / total >= 0.35 ? top[0] : null;
      notes.push(p.form ? `🌟 **ЭВОЛЮЦИЯ!** ${p.name} стал(а) взрослым — **${FORMS[p.form].ru} ${SPECIES[p.species].ru.toLowerCase()}**!` : `🌟 **${p.name}** стал(а) взрослым!`);
    }
  }
  return notes;
}

/* ============================ экспедиции ============================ */
const TRIPS = { 1: { cost: 15, food: 4 }, 3: { cost: 35, food: 10 }, 8: { cost: 70, food: 22 } };
const PLACES = ['заброшенной шахты', 'пиксельного леса', 'сырного болота', 'облачных гор', 'подвала сервера', 'старого чердака Клода', 'берега рыбного озера', 'ярмарки на краю карты'];
const EVENTS = ['подрался с голубем — и победил', 'нашёл блестяшку и долго ею любовался', 'заблудился, но выкрутился', 'подружился с местным ежом', 'спрятался от дождя под грибом', 'выменял шишку на что-то получше', 'чуть не уснул на ходу'];
function tripLoot(p, hours) {
  const coins = Math.round((4 + rnd(6)) * hours * (1 + p.level / 25));
  const n = hours === 1 ? (rand01() < 0.4 ? 1 : 0) : hours === 3 ? 1 + (rand01() < 0.3 ? 1 : 0) : 2 + (rand01() < 0.4 ? 1 : 0);
  const w = { common: 50, uncommon: 30 + p.level, rare: 12 + p.level * 1.5, epic: 2 + p.level * 0.6, legendary: 0.2 + p.level * 0.1 };
  const tot = Object.values(w).reduce((a, b) => a + b, 0);
  const items = [];
  for (let i = 0; i < n; i++) {
    let x = rand01() * tot, rar = 'common';
    for (const [r, v] of Object.entries(w)) { if ((x -= v) < 0) { rar = r; break; } }
    const pool = Object.values(CATALOG).filter((d) => d.rarity === rar && !d.hidden && d.cat !== 'box' && d.price > 0 && !d.season && d.id !== 'egg');
    if (pool.length) items.push(pick(pool));
  }
  return { coins, items };
}
/** Возвращение из экспедиции: выдать добычу. Текст для сообщения или null */
function finishTrip(uid, p) {
  if (!p.trip || Date.now() < p.trip.until) return null;
  const hours = p.trip.hours;
  p.trip = null;
  p.trips = (p.trips || 0) + 1;
  const empty = rand01() < 0.05;
  const loot = empty ? { coins: 0, items: [] } : tripLoot(p, hours);
  if (loot.coins) addCoins(uid, loot.coins, `питомец: экспедиция ${hours} ч`);
  for (const d of loot.items) gain(uid, d.id, { from: 'pet' });
  p.joy = clamp(p.joy + 10, 0, 100);
  const notes = addXp(p, hours * 12);
  const where = pick(PLACES);
  const text = empty
    ? `🧭 **${p.name}** вернулся(лась) из ${where} с пустыми лапами — зато очень довольный(ая) и грязный(ая).`
    : `🧭 **${p.name}** вернулся(лась) из ${where}: ${pick(EVENTS)}.\nПринёс(ла): **${loot.coins}** ${COIN}${loot.items.length ? ` и ${loot.items.map((d) => `${RARITY[d.rarity]?.em || ''} ${d.em} ${d.ru}`).join(', ')}` : ''}`;
  return [text, ...notes].join('\n');
}

/* ============================ вид ============================ */
const bar = (v) => `${'🟩'.repeat(Math.round(v / 20))}${'⬛'.repeat(5 - Math.round(v / 20))} ${Math.round(v)}`;
function status(p) {
  if (p.away) return '💔 Ушёл(ла) жить к Клоду — его слишком долго не кормили.';
  if (p.trip) return `🧭 В экспедиции, вернётся <t:${Math.floor(p.trip.until / 1000)}:R>`;
  if (p.food < 25) return '😿 Голоден(на)! Покорми скорее.';
  if (p.energy < 20) return '😴 Спит без задних лап.';
  if (p.joy < 30) return '🥺 Скучает. Поиграй с ним.';
  return pick(['😊 Доволен(льна) жизнью.', '✨ Сияет.', '🎵 Что-то напевает.', '👀 Внимательно на тебя смотрит.']);
}
export function petView(uid, note = '') {
  const p = getPet(uid);
  if (!p) return { content: 'У тебя нет питомца.', flags: MessageFlags.Ephemeral };
  refresh(uid, p);
  const tripNote = finishTrip(uid, p);
  savePet(uid, p);
  const sp = SPECIES[p.species];
  const title = `🐾 ${p.name} — ${p.form ? `${FORMS[p.form].ru.toLowerCase()} ` : ''}${sp.ru.toLowerCase()}, ${STAGE_RU[STAGE(p.level)]}`;
  const e = new EmbedBuilder().setColor(0xffd34d).setTitle(title)
    .setDescription([
      note, tripNote,
      status(p),
      '',
      `🍖 Сытость: ${bar(p.food)}`, `🎾 Радость: ${bar(p.joy)}`, `⚡ Бодрость: ${bar(p.energy)}`,
      `⭐ Уровень **${p.level}** · опыт ${p.xp}/${xpFor(p.level)}${p.level < 10 ? ` · ${p.level < 5 ? 'подростком станет на 5-м' : 'взрослым — на 10-м'}` : ''}`,
      `-# Возраст: ${Math.max(1, Math.round((Date.now() - p.born) / 864e5))} дн. · экспедиций: ${p.trips || 0}`,
    ].filter((x) => x !== null && x !== undefined && x !== false).join('\n').replace(/^\n+/, ''))
    .setImage('attachment://pet.gif');
  const b = (id, label, em, style = ButtonStyle.Secondary, dis = false) => {
    const x = new ButtonBuilder().setCustomId(id).setEmoji(em).setStyle(style).setDisabled(dis);
    return label ? x.setLabel(label) : x;
  };
  const busy = !!p.trip || p.away;
  const rows = p.away
    ? [new ActionRowBuilder().addComponents(b('ar5:back', `Вернуть (80 ${COIN} Клоду)`, '🙏', ButtonStyle.Primary))]
    : [new ActionRowBuilder().addComponents(
      b('ar5:feed', 'Покормить', '🍖', ButtonStyle.Success, busy),
      b('ar5:play', 'Поиграть', '🎾', ButtonStyle.Primary, busy || p.energy < 10),
      b('ar5:trip', 'Экспедиция', '🧭', ButtonStyle.Primary, busy),
      b('ar5:name', 'Имя', '✏️'),
      b('ar5:open', '', '🔄'),
    )];
  return { embeds: [e], components: rows, files: [new AttachmentBuilder(renderRoom(p), { name: 'pet.gif' })], attachments: [], flags: MessageFlags.Ephemeral };
}

/* ============================ вылупление: угостили Клода яйцом ============================ */
export function onFeed(uid, item, it, ids) {
  if (item !== 'egg' || !ids?.length) return null;
  const old = getPet(uid);
  if (old && !old.away) return null; // питомец уже есть — Клод просто ест яйцо
  if (old?.away) return { error: `Клод качает головой: «Сначала забери ${old.name}, он(а) всё ещё живёт у меня». (Инвентарь → 🐾)` };
  removeItem(ids[0]);
  const p = hatch(uid);
  discover('u:5', uid, { channel: it?.channel });
  info(`🐣 ${nameOf(uid)} вылупил(а) питомца: ${p.species}`);
  return {
    public: true,
    text: `Клод уже открыл рот… и замер. «Погоди. Оно… *шевелится*!»\n*тук-тук… КРАК!* 🐣\nИз яйца выглянул(а) **${p.name}** — ${SPECIES[p.species].ru.toLowerCase()}${p.species === 'dragon' ? ' (ого, настоящий дракон!)' : ''}!\n«Это не еда, это кто-то! Держи, теперь он(а) твой(я). Корми, играй… и не бросай.»`,
    files: [new AttachmentBuilder(renderHatch(p), { name: 'hatch.gif' })],
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ar5:open').setLabel('Мой питомец').setEmoji('🐾').setStyle(ButtonStyle.Success))],
  };
}
/** Кнопка в /inv для хозяев питомцев */
export function invButton(uid) {
  const p = getPet(uid);
  if (!p) return null;
  return new ButtonBuilder().setCustomId('ar5:open').setLabel(p.name.slice(0, 20)).setEmoji(p.away ? '💔' : '🐾').setStyle(ButtonStyle.Secondary);
}

/* ============================ кнопки ============================ */
const playing = new Map(); // uid -> правильный ответ
export async function onComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('ar5:')) return false;
  const uid = it.user.id;
  const [, action, arg] = id.split(':');
  const p = getPet(uid);
  if (!p) return eph(it, 'У тебя нет питомца. Пока что 🥚'), true;
  refresh(uid, p);
  const show = async (note = '') => {
    savePet(uid, p);
    const v = petView(uid, note);
    if (it.message?.flags?.has?.(MessageFlags.Ephemeral) || it.isModalSubmit?.()) await it.update(v).catch(() => it.reply(v));
    else await it.reply(v);
  };
  if (action === 'open') { await show(); return true; }
  if (action === 'back') {
    if (!p.away) return show(), true;
    if (!spend(uid, 80, `выкуп питомца ${p.name}`)) return eph(it, `Нужно 80 ${COIN}, у тебя ${wallet(uid).coins}.`), true;
    toPurse(80, 'питомцы', p.name, uid);
    Object.assign(p, { away: false, starving: null, food: 60, joy: 40, at: Date.now() });
    await show(`🙏 Клод отдаёт **${p.name}**: «Я его кормил(а) по расписанию. Не забывай больше, ладно?»`);
    return true;
  }
  if (p.away || p.trip) { await show(); return true; }
  if (action === 'feed') {
    const owned = db.prepare('SELECT item, COUNT(*) AS n FROM inv WHERE user_id = ? AND id NOT IN (SELECT inv_id FROM market) GROUP BY item').all(uid)
      .map((r) => ({ ...r, d: itemDef(r.item) })).filter((r) => edible(r.d)).sort((a, b) => a.d.price - b.d.price).slice(0, 25);
    if (!owned.length) return eph(it, '🍖 В рюкзаке нет ничего съедобного. Еда — из кейсов, лавки и чата; рыба — с /fish.'), true;
    await it.reply({
      content: `🍖 Чем угостить **${p.name}**? Сытость: ${Math.round(p.food)}/100`,
      components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('ar5:eat').setPlaceholder('Выбери еду')
        .addOptions(owned.map((r) => ({ label: `${r.d.ru} ×${r.n}`.slice(0, 100), value: r.item, emoji: r.d.em, description: r.d.cat === 'fish' ? 'рыба' : undefined }))))],
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }
  if (action === 'eat' && it.isStringSelectMenu?.()) {
    const item = it.values[0], d = itemDef(item);
    if (!edible(d)) return eph(it, 'Это несъедобно.'), true;
    if (p.food >= 98) return eph(it, `${p.name} отворачивается — уже наелся(лась).`), true;
    const row = db.prepare('SELECT id FROM inv WHERE user_id = ? AND item = ? AND id NOT IN (SELECT inv_id FROM market) LIMIT 1').get(uid, item);
    if (!row) return eph(it, 'Этого у тебя уже нет.'), true;
    removeItem(row.id);
    const gainFood = clamp(10 + d.price * 1.5, 10, 60);
    p.food = clamp(p.food + gainFood, 0, 100);
    const kind = dietOf(d);
    p.diet[kind] = (p.diet[kind] || 0) + 1;
    p.joy = clamp(p.joy + (kind === 'sweet' ? 12 : 5), 0, 100);
    if (item === 'energy' || item === 'coffee') p.energy = clamp(p.energy + 30, 0, 100);
    const notes = addXp(p, Math.round(5 + d.price / 2));
    const reaction = { sweet: 'урчит от счастья', fish: 'хрустит рыбкой', meat: 'рычит и уплетает', veggie: 'аккуратно хрумкает', other: 'с интересом пробует' }[kind];
    await show([`${d.em} ${p.name} ${reaction}. Сытость +${Math.round(gainFood)}`, ...notes].join('\n'));
    return true;
  }
  if (action === 'play') {
    if (Date.now() - (p.lastPlay || 0) < (__t.fast ? 0 : 20 * 60e3)) return eph(it, `${p.name} ещё не отдышался(лась) после прошлой игры. Через ${Math.ceil((20 * 60e3 - (Date.now() - p.lastPlay)) / 60e3)} мин.`), true;
    playing.set(uid, rnd(3));
    await it.reply({
      content: `🎾 Ты прячешь мячик. **${p.name}** внимательно смотрит… Где мячик?`,
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ar5:guess:0').setLabel('В левой руке').setEmoji('🫲').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ar5:guess:1').setLabel('Под подушкой').setEmoji('🛏️').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('ar5:guess:2').setLabel('В правой руке').setEmoji('🫱').setStyle(ButtonStyle.Secondary),
      )],
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }
  if (action === 'guess') {
    if (!playing.has(uid)) return show(), true;
    // угадывает питомец: чем выше радость и уровень, тем внимательнее
    const right = playing.get(uid);
    playing.delete(uid);
    const petPick = rand01() < 0.35 + p.level * 0.03 ? right : rnd(3);
    const won = petPick === right;
    p.lastPlay = Date.now();
    p.joy = clamp(p.joy + (won ? 25 : 12), 0, 100);
    p.energy = clamp(p.energy - 8, 0, 100);
    const notes = addXp(p, won ? 8 : 4);
    await show([won ? `🎾 **${p.name}** нашёл(ла) мячик и гордо принёс(ла) его тебе! Радость +25` : `🎾 ${p.name} искал(а) не там, но всё равно счастлив(а). Радость +12`, ...notes].join('\n'));
    return true;
  }
  if (action === 'trip') {
    const opts = Object.entries(TRIPS).map(([h, t]) => new ButtonBuilder().setCustomId(`ar5:go:${h}`).setLabel(`${h} ч (−${t.cost} бодрости)`).setEmoji('🧭').setStyle(ButtonStyle.Primary).setDisabled(p.energy < t.cost || p.food < 30));
    await it.reply({ content: `🧭 Куда отправить **${p.name}**? Бодрость ${Math.round(p.energy)}, сытость ${Math.round(p.food)} (нужно хотя бы 30). Чем дольше — тем больше добычи.`, components: [new ActionRowBuilder().addComponents(...opts)], flags: MessageFlags.Ephemeral });
    return true;
  }
  if (action === 'go') {
    const hours = Number(arg), t = TRIPS[hours];
    if (!t) return true;
    if (p.energy < t.cost || p.food < 30) return eph(it, `${p.name} слишком устал(а) или голоден(на) для такого похода.`), true;
    p.energy -= t.cost;
    p.food = clamp(p.food - t.food, 0, 100);
    p.trip = { hours, started: Date.now(), until: Date.now() + hours * HOUR(), channelId: it.channelId };
    info(`🧭 ${nameOf(uid)}: питомец ${p.name} ушёл в экспедицию на ${hours} ч`);
    await show(`🧭 **${p.name}** надевает крошечный рюкзак и уходит. Вернётся <t:${Math.floor(p.trip.until / 1000)}:R>.`);
    return true;
  }
  if (action === 'name') {
    const modal = new ModalBuilder().setCustomId('ar5:named').setTitle('✏️ Имя питомца');
    modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('name').setLabel('Как зовут?').setStyle(TextInputStyle.Short).setMinLength(2).setMaxLength(16).setValue(p.name).setRequired(true)));
    await it.showModal(modal);
    return true;
  }
  if (action === 'named') {
    const n = String(it.fields.getTextInputValue('name') || '').replace(/[<>@#`*_~|\n]/g, '').trim().slice(0, 16);
    if (n.length < 2) return eph(it, 'Слишком короткое имя.'), true;
    const old = p.name;
    p.name = n;
    await show(`✏️ ${old} теперь **${n}**. Кажется, нравится!`);
    return true;
  }
  return false;
}

/* ============================ фон: возвращения и побеги ============================ */
export async function tick(api) {
  for (const { uid, p } of allPets()) {
    if (isTestId(uid)) continue;
    const wasAway = p.away;
    refresh(uid, p);
    const back = p.trip && Date.now() >= p.trip.until ? p.trip : null;
    let text = null;
    if (back) text = finishTrip(uid, p);
    savePet(uid, p);
    const send = async (content) => {
      try { await api.dm(uid, { content }); } catch {
        const ch = back?.channelId || api.mainChannelId?.();
        if (ch) await api.send(ch, { content: `${nameOf(uid)}: ${content}`, allowedMentions: { parse: [] } }).catch(() => {});
      }
    };
    if (text) await send(`${text}\n-# Питомец — в /inv → 🐾`);
    if (p.away && !wasAway) await send(`💔 **${p.name}** двое суток сидел(а) голодный(ая) у пустой миски — и ушёл(ла) жить к Клоду. Забрать можно в /inv → 💔.`);
  }
}

/** Строка в промпт: у собеседника есть питомец / у Клода живут сбежавшие */
export function prompt(uid) {
  const out = [];
  const p = uid && getPet(uid);
  if (p && !p.away) out.push(`\nУ собеседника есть питомец ${p.name} — ${SPECIES[p.species].ru.toLowerCase()}, ${STAGE_RU[STAGE(p.level)]}, уровень ${p.level}${p.trip ? ', сейчас в экспедиции' : p.food < 25 ? ', и он голодный' : ''}. Можешь иногда спрашивать о нём.`);
  const runaways = allPets().filter((x) => x.p.away).map((x) => `${x.p.name} (от ${nameOf(x.uid)})`);
  if (runaways.length) out.push(`\nУ тебя временно живут питомцы, которых бросили хозяева: ${runaways.join(', ')}. Ты их кормишь и немного грустишь за них.`);
  return out.join('');
}

export const __pets = { hatch, refresh, finishTrip, tripLoot, addXp, petCanvas, renderRoom, renderHatch, SPECIES };
