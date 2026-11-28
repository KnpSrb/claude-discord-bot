/**
 * 🌟 Ультимативная тайна №7 — «Пиксельная королевская битва».
 *
 * Позови друзей в чате «го катку» — над сервером взлетает самолёт. До 8 бойцов (пустые места займут
 * боты с простым ИИ) прыгают на остров 16×16: деревья и камни закрывают обзор и проход, в кустах можно
 * залечь, в ящиках — пистолет, дробовик, автомат, снайперка, броня и аптечки.
 * Все ходят одновременно: раунд длится 20 секунд или пока все живые люди не сделали ход (не успел —
 * играет автопилот). Порядок: лечение → перемещения (до 2 клеток) → выстрелы по прямой видимости
 * (с шансом промаха; в кустах попасть труднее) → урон от зоны. Зона сужается каждые 2 раунда,
 * следующая видна заранее. С павших выпадает их оружие.
 * Взнос 15 🪙, Клод докидывает в банк 25. Последний выживший забирает банк, за фраг +4 🪙.
 * Победил бот — банк уходит Клоду. В конце — повтор всей катки гифкой.
 */
import crypto from 'node:crypto';
import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags } from 'discord.js';
import { kv } from '../db.js';
import { addCoins, spend, wallet, COIN, debtBlock } from '../economy.js';
import { purse, toPurse, fromPurse } from '../purse.js';
import { fmtDate } from '../time.js';
import { Raster, rastersToGif } from '../pixel.js';
import { discover, nameOf } from './registry.js';
import { info, warn } from '../logger.js';

const rnd = (n) => crypto.randomInt(n);
const rand01 = () => rnd(1_000_000) / 1_000_000;
const pick = (a) => a[rnd(a.length)];
const shuffle = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = rnd(i + 1); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const eph = (it, content) => it.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
const me = (it) => it.member?.displayName || it.user.globalName || it.user.username;

/** Для проверок: ускорить таймеры */
export const __t = { fast: false };
const wait = (ms) => (__t.fast ? Math.min(ms, 30) : ms);

const N = 16, T = 20, M = 14, SIDE = 168;
const FEE = 15, SPONSOR = 25, KILL_BONUS = 4, MAX_UNITS = 8, MIN_UNITS = 6, MAX_HP = 10;
const ROUND_MS = 20000, BOT_ROUND_MS = 2600, LOBBY_MS = 75000, COOLDOWN = 3 * 60e3, MAX_ROUNDS = 30;
const RADII = [12, 9, 7, 5, 3.5, 2, 1, 0];
export const WEAPONS = {
  fists: { ru: 'Кулаки', em: '👊', range: 1, dmg: [1, 2], acc: 0.9, v: 0 },
  pistol: { ru: 'Пистолет', em: '🔫', range: 3, dmg: [2, 3], acc: 0.8, v: 1 },
  shotgun: { ru: 'Дробовик', em: '💥', range: 2, dmg: [4, 6], acc: 0.85, v: 2 },
  rifle: { ru: 'Автомат', em: '🪖', range: 5, dmg: [3, 4], acc: 0.75, v: 3 },
  sniper: { ru: 'Снайперка', em: '🎯', range: 8, dmg: [6, 8], acc: 0.6, v: 3 },
};
const LOOT = [['pistol', 25], ['shotgun', 15], ['rifle', 15], ['sniper', 6], ['armor', 18], ['medkit', 21]];
const COLORS = ['#e5484d', '#62a8ff', '#5ed38a', '#ffd34d', '#a77bff', '#ff9f43', '#3fd0d0', '#ff7eb6'];
const COLOR_EM = ['🟥', '🟦', '🟩', '🟨', '🟪', '🟧', '🩵', '🩷'];
const BOT_NAMES = ['Бот Вася', 'Пиксель-Нуб', 'Кибер-Котлета', 'Т-800', 'Бот Гена', 'Сырок-3000', 'Кемпер', 'Робо-Утка', 'Бот Шнурок'];
const DIRS = { up: [0, -1, '⬆️'], down: [0, 1, '⬇️'], left: [-1, 0, '⬅️'], right: [1, 0, '➡️'] };

let match = null; // одна катка на сервер

/* ============================ остров ============================ */
const I = (x, y) => y * N + x;
const inMap = (x, y) => x >= 0 && y >= 0 && x < N && y < N;
function genMap() {
  for (let attempt = 0; attempt < 40; attempt++) {
    const tiles = new Uint8Array(N * N); // 0 трава, 1 куст, 2 дерево, 3 камень
    for (let i = 0; i < N * N; i++) { const r = rand01(); tiles[i] = r < 0.08 ? 2 : r < 0.12 ? 3 : r < 0.22 ? 1 : 0; }
    const walkable = [...tiles].filter((t) => t < 2).length;
    const start = [...tiles].findIndex((t) => t < 2);
    const seen = new Set([start]); const q = [start];
    while (q.length) {
      const c = q.shift(), x = c % N, y = Math.floor(c / N);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (inMap(nx, ny) && tiles[I(nx, ny)] < 2 && !seen.has(I(nx, ny))) { seen.add(I(nx, ny)); q.push(I(nx, ny)); }
      }
    }
    if (seen.size < walkable) continue; // всё проходимое должно быть связно
    const crates = [];
    for (let t = 0; t < 400 && crates.length < 11; t++) {
      const x = rnd(N), y = rnd(N);
      if (tiles[I(x, y)] >= 2 || crates.some((c) => Math.abs(c.x - x) + Math.abs(c.y - y) < 3)) continue;
      crates.push({ x, y, kind: rollLoot() });
    }
    return { tiles, crates };
  }
  throw new Error('не удалось сгенерировать остров');
}
function rollLoot() {
  let x = rand01() * LOOT.reduce((a, [, w]) => a + w, 0);
  for (const [k, w] of LOOT) { if ((x -= w) < 0) return k; }
  return 'medkit';
}
const walkableAt = (g, x, y) => inMap(x, y) && g.map.tiles[I(x, y)] < 2;
const opaqueAt = (g, x, y) => g.map.tiles[I(x, y)] >= 2;
const inBush = (g, u) => g.map.tiles[I(u.x, u.y)] === 1;
function los(g, x0, y0, x1, y1) {
  let dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), err = dx + dy, x = x0, y = y0;
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  while (x !== x1 || y !== y1) {
    if ((x !== x0 || y !== y0) && opaqueAt(g, x, y)) return false;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
  }
  return true;
}
const dist = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)); // «шахматная» дальность
const inZone = (z, u) => (u.x - z.cx) ** 2 + (u.y - z.cy) ** 2 <= z.r ** 2 + 0.01;

/* ============================ бойцы ============================ */
const alive = (g) => g.units.filter((u) => u.alive);
const occupied = (g, x, y, except = null) => g.units.some((u) => u.alive && u !== except && u.x === x && u.y === y);
function dropIn(g) {
  const pts = [];
  for (const u of g.units) {
    let best = null, bd = -1;
    for (let t = 0; t < 60; t++) {
      const x = rnd(N), y = rnd(N);
      if (!walkableAt(g, x, y) || pts.some((p) => p.x === x && p.y === y)) continue;
      const d = Math.min(99, ...pts.map((p) => Math.abs(p.x - x) + Math.abs(p.y - y)));
      if (d > bd) { bd = d; best = { x, y }; }
      if (d >= 5) break;
    }
    Object.assign(u, best);
    pts.push(best);
  }
}
function pickup(g, u, ev) {
  const i = g.map.crates.findIndex((c) => c.x === u.x && c.y === u.y);
  if (i < 0) return;
  const c = g.map.crates[i];
  if (WEAPONS[c.kind]) {
    if (WEAPONS[c.kind].v <= WEAPONS[u.weapon].v) return; // своё лучше — ящик остаётся
    u.weapon = c.kind;
    ev.push(`📦 **${u.name}** подбирает ${WEAPONS[c.kind].em} ${WEAPONS[c.kind].ru}`);
  } else if (c.kind === 'armor') {
    if (u.armor >= 6) return;
    u.armor = Math.min(6, u.armor + 3);
    ev.push(`📦 **${u.name}** надевает 🛡️ броню`);
  } else {
    if (u.medkits >= 3) return;
    u.medkits++;
    ev.push(`📦 **${u.name}** находит 🩹 аптечку`);
  }
  g.map.crates.splice(i, 1);
}
function step(g, u, dir, n, ev) {
  const [dx, dy] = DIRS[dir];
  for (let i = 0; i < n; i++) {
    const nx = u.x + dx, ny = u.y + dy;
    if (!walkableAt(g, nx, ny) || occupied(g, nx, ny, u)) break;
    u.x = nx; u.y = ny;
    pickup(g, u, ev);
  }
}
function targets(g, u) {
  const w = WEAPONS[u.weapon];
  return alive(g).filter((o) => o !== u && dist(u, o) <= w.range && los(g, u.x, u.y, o.x, o.y));
}

/** ИИ ботов (и автопилот для тех, кто не успел сходить) */
function bfsStep(g, u, tx, ty) {
  const prev = new Map([[I(u.x, u.y), null]]); const q = [[u.x, u.y]];
  while (q.length) {
    const [x, y] = q.shift();
    if (x === tx && y === ty) break;
    for (const [dir, [dx, dy]] of Object.entries(DIRS)) {
      const nx = x + dx, ny = y + dy;
      if (!walkableAt(g, nx, ny) || prev.has(I(nx, ny))) continue;
      prev.set(I(nx, ny), { from: I(x, y), dir }); q.push([nx, ny]);
    }
  }
  let k = I(tx, ty), dir = null;
  if (!prev.has(k)) return null;
  while (prev.get(k) && prev.get(k).from !== I(u.x, u.y)) k = prev.get(k).from;
  dir = prev.get(k)?.dir || null;
  return dir;
}
function botAction(g, u) {
  const nz = g.next || g.zone;
  if (u.hp <= 4 && u.medkits) return { t: 'heal' };
  const ts = targets(g, u);
  if (ts.length && rand01() < 0.92) return { t: 'fire' };
  if (!inZone(nz, u) || !inZone(g.zone, u)) {
    const d = bfsStep(g, u, Math.round(nz.cx), Math.round(nz.cy));
    if (d) return { t: 'move', dir: d };
  }
  if (rand01() < 0.12) return { t: 'move', dir: pick(Object.keys(DIRS)) };
  const crate = g.map.crates.filter((c) => (WEAPONS[c.kind] ? WEAPONS[c.kind].v > WEAPONS[u.weapon].v : c.kind === 'medkit' ? u.medkits < 2 : u.armor < 6) && inZone(nz, c))
    .sort((a, b) => dist(u, a) - dist(u, b))[0];
  if (crate && (u.weapon === 'fists' || dist(u, crate) <= 4)) { const d = bfsStep(g, u, crate.x, crate.y); if (d) return { t: 'move', dir: d }; }
  const foe = alive(g).filter((o) => o !== u).sort((a, b) => dist(u, a) - dist(u, b))[0];
  if (foe) { const d = bfsStep(g, u, foe.x, foe.y); if (d) return { t: 'move', dir: d }; }
  return { t: inBush(g, u) ? 'hide' : 'move', dir: pick(Object.keys(DIRS)) };
}

/* ============================ раунд ============================ */
function resolve(g) {
  g.round++;
  const ev = [], shots = [];
  const acts = new Map();
  for (const u of alive(g)) { u.lastBy = null; u.lastW = null; }
  for (const u of alive(g)) {
    const chosen = u.human ? g.choices.get(u.id) : null;
    acts.set(u.id, chosen || botAction(g, u));
    if (u.human && !chosen) u.afk = (u.afk || 0) + 1; else if (u.human) u.afk = 0;
  }
  for (const u of alive(g)) {
    const a = acts.get(u.id);
    u.hiding = a.t === 'hide';
    if (a.t === 'heal') {
      if (u.medkits && u.hp < MAX_HP) { u.medkits--; const b = u.hp; u.hp = Math.min(MAX_HP, u.hp + 5); ev.push(`🩹 **${u.name}** лечится (+${u.hp - b})`); }
      else u.hiding = true;
    }
  }
  for (const u of shuffle(alive(g))) { const a = acts.get(u.id); if (a.t === 'move') step(g, u, a.dir, 2, ev); }
  const hits = new Map();
  for (const u of alive(g)) {
    if (acts.get(u.id).t !== 'fire') continue;
    const ts = targets(g, u);
    if (!ts.length) { ev.push(`💨 **${u.name}** стреляет в пустоту`); continue; }
    const tgt = ts.sort((a, b) => (a.hp + a.armor) - (b.hp + b.armor) || dist(u, a) - dist(u, b))[0];
    const w = WEAPONS[u.weapon];
    const acc = w.acc - (tgt.hiding ? (inBush(g, tgt) ? 0.4 : 0.15) : inBush(g, tgt) ? 0.1 : 0) - (dist(u, tgt) > Math.ceil(w.range / 2) ? 0.1 : 0);
    const hit = rand01() < acc;
    shots.push({ x0: u.x, y0: u.y, x1: tgt.x, y1: tgt.y, hit, color: u.color });
    if (hit) { const d = w.dmg[0] + rnd(w.dmg[1] - w.dmg[0] + 1); hits.set(tgt, [...(hits.get(tgt) || []), { by: u, d, w }]); }
    else ev.push(`💨 **${u.name}** мажет по **${tgt.name}**`);
  }
  for (const [tgt, list] of hits) {
    for (const h of list) {
      const absorbed = Math.min(tgt.armor, h.d);
      tgt.armor -= absorbed;
      tgt.hp -= h.d - absorbed;
      tgt.lastBy = h.by; tgt.lastW = h.w;
      ev.push(`${h.w.em} **${h.by.name}** попадает в **${tgt.name}** (−${h.d}${absorbed ? `, броня ${absorbed}` : ''})`);
    }
  }
  for (const u of alive(g)) {
    if (!inZone(g.zone, u)) { u.hp -= 2; u.zoneHit = true; } else u.zoneHit = false;
  }
  const died = alive(g).filter((u) => u.hp <= 0).sort((a, b) => b.hp - a.hp);
  const left = alive(g).length - died.length;
  died.forEach((u, i) => {
    u.alive = false;
    u.place = left + 1 + i;
    u.diedRound = g.round;
    if (!u.lastBy) ev.push(`🌀 **${u.name}** не успевает уйти от зоны`);
    else if (u.lastBy !== u) {
      u.lastBy.kills++;
      ev.push(`☠️ **${u.lastBy.name}** выносит **${u.name}** — ${u.lastW?.ru || 'кулаками'}`);
    }
    if (u.weapon !== 'fists' && !g.map.crates.some((c) => c.x === u.x && c.y === u.y)) g.map.crates.push({ x: u.x, y: u.y, kind: u.weapon });
    else if (u.medkits && !g.map.crates.some((c) => c.x === u.x && c.y === u.y)) g.map.crates.push({ x: u.x, y: u.y, kind: 'medkit' });
  });
  // зона: сужение каждые 2 раунда, следующая видна заранее
  if (g.round % 2 === 0 && g.stage < RADII.length - 1) {
    g.stage++;
    g.zone = g.next || { ...g.zone, r: RADII[g.stage] };
    if (g.stage < RADII.length - 1) g.next = nextZone(g.zone, RADII[g.stage + 1]); else g.next = null;
    ev.push(g.zone.r > 0 ? `🌀 Зона сужается! Радиус ${g.zone.r}` : '🌀 Зона схлопнулась — теперь горит весь остров!');
  }
  g.lastShots = shots;
  g.feed = [...ev.reverse(), ...g.feed].slice(0, 30);
  g.frames.push(snapshot(g, shots));
  g.choices.clear();
}
function nextZone(z, r) {
  if (r <= 0) return { cx: z.cx, cy: z.cy, r: 0 };
  const room = Math.max(0, z.r - r);
  const a = rand01() * Math.PI * 2, d = rand01() * room;
  return { cx: Math.max(1, Math.min(N - 2, z.cx + Math.cos(a) * d)), cy: Math.max(1, Math.min(N - 2, z.cy + Math.sin(a) * d)), r };
}
const snapshot = (g, shots = []) => ({
  round: g.round, zone: { ...g.zone }, next: g.next ? { ...g.next } : null, crates: g.map.crates.map((c) => ({ ...c })), shots,
  units: g.units.map((u) => ({ name: u.name, color: u.color, human: u.human, x: u.x, y: u.y, hp: u.hp, armor: u.armor, alive: u.alive, kills: u.kills, hiding: u.hiding, weapon: u.weapon })),
});

/* ============================ картинка ============================ */
const SOLDIER = ['....hhhh....', '...hhhhhh...', '...hssssh...', '...sesses...', '....ssss....', '..cccccccc..', '.cccccccccc.', '.cc.cccc.cc.', '.ss.cccc.ss.', '....cccc....', '....c..c....', '...dd..dd...'];
const shade = (hex, f) => { const n = parseInt(hex.slice(1), 16); return `#${[16, 8, 0].map((s) => Math.min(255, Math.round(((n >> s) & 255) * f)).toString(16).padStart(2, '0')).join('')}`; };
const hashXY = (x, y) => ((x * 73856093) ^ (y * 19349663)) >>> 0;
function renderFrame(g, s, { banner = null } = {}) {
  const W = M + N * T + SIDE, H = M + N * T + 4;
  const r = new Raster(W, H, '#0f1a12');
  for (let i = 0; i < N; i++) {
    r.text(String.fromCharCode(65 + i), M + i * T + 8, 4, { k: 1, color: '#6f8a6f' });
    r.text(String(i + 1), i + 1 < 10 ? 5 : 1, M + i * T + 7, { k: 1, color: '#6f8a6f' });
  }
  const outside = (x, y, z) => (x - z.cx) ** 2 + (y - z.cy) ** 2 > z.r ** 2 + 0.01;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const px = M + x * T, py = M + y * T, t = g.map.tiles[I(x, y)], h = hashXY(x, y);
    r.rect(px, py, T, T, h % 3 ? '#3f8f4a' : '#47994f');
    r.rect(px + (h % 13), py + ((h >> 4) % 15), 2, 2, '#357a3e');
    if (t === 1) { r.rect(px + 3, py + 5, 14, 11, '#2e6b36'); r.rect(px + 5, py + 3, 10, 15, '#2e6b36'); r.rect(px + 6, py + 6, 3, 3, '#3a8a44'); }
    if (t === 2) { r.rect(px + 8, py + 12, 4, 7, '#6b4226'); r.rect(px + 3, py + 2, 14, 11, '#245a2c'); r.rect(px + 5, py + 0, 10, 15, '#245a2c'); r.rect(px + 6, py + 3, 4, 3, '#357a3e'); }
    if (t === 3) { r.rect(px + 3, py + 6, 14, 11, '#7a7268'); r.rect(px + 5, py + 4, 10, 14, '#8a8178'); r.rect(px + 6, py + 6, 4, 3, '#a99d8f'); }
    if (outside(x, y, s.zone)) for (let j = 0; j < T; j += 3) for (let i = (j / 3) % 2; i < T; i += 3) r.rect(px + i, py + j, 1, 1, '#ff3a4a');
  }
  if (s.next && s.next.r > 0) for (let a = 0; a < 360; a += 4) {
    const x = M + (s.next.cx + 0.5 + Math.cos((a * Math.PI) / 180) * s.next.r) * T, y = M + (s.next.cy + 0.5 + Math.sin((a * Math.PI) / 180) * s.next.r) * T;
    if (x >= M && y >= M && x < M + N * T && y < M + N * T) r.rect(x, y, 2, 2, '#ffffff');
  }
  for (const c of s.crates) {
    const px = M + c.x * T, py = M + c.y * T;
    r.rect(px + 4, py + 5, 12, 11, '#6b4226'); r.rect(px + 5, py + 6, 10, 9, '#8e5a33');
    r.rect(px + 9, py + 6, 2, 9, WEAPONS[c.kind] ? '#ffd34d' : c.kind === 'armor' ? '#62a8ff' : '#e5484d'); r.rect(px + 5, py + 9, 10, 2, '#5a3a20');
  }
  for (const u of s.units) {
    const px = M + u.x * T, py = M + u.y * T;
    if (!u.alive) { r.rect(px + 7, py + 4, 6, 14, '#9aa0a6'); r.rect(px + 4, py + 7, 12, 4, '#9aa0a6'); r.rect(px + 8, py + 5, 4, 2, u.color); continue; }
    const map = { h: shade(u.color, 0.6), s: '#f2d2b0', e: '#1c1310', c: u.color, d: '#2a2018' };
    SOLDIER.forEach((row, j) => [...row].forEach((ch, i) => { if (map[ch]) r.rect(px + 4 + i, py + 5 + j, 1, 1, map[ch]); }));
    if (u.hiding && g.map.tiles[I(u.x, u.y)] === 1) { r.rect(px + 2, py + 11, 16, 8, '#2e6b36'); }
    r.rect(px + 2, py + 1, Math.max(0, Math.round((16 * Math.max(0, u.hp)) / MAX_HP)), 2, u.hp > 4 ? '#5ed38a' : '#e5484d');
    if (u.armor) r.rect(px + 2, py + 3, Math.round((16 * u.armor) / 6), 1, '#62a8ff');
    if (u.human) r.rect(px + 17, py + 5, 2, 2, '#ffffff');
  }
  for (const sh of s.shots) {
    const x0 = M + sh.x0 * T + 10, y0 = M + sh.y0 * T + 10, x1 = M + sh.x1 * T + 10, y1 = M + sh.y1 * T + 10;
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let i = 0; i <= steps; i += 2) r.rect(Math.round(x0 + ((x1 - x0) * i) / steps), Math.round(y0 + ((y1 - y0) * i) / steps), 2, 2, '#fff2b0');
    if (sh.hit) { r.rect(x1 - 4, y1 - 1, 8, 2, '#ff2b4a'); r.rect(x1 - 1, y1 - 4, 2, 8, '#ff2b4a'); } else r.rect(x1 + 3, y1 - 6, 4, 4, '#ffffff');
  }
  // боковая панель
  const sx = M + N * T + 8;
  r.text(`РАУНД ${s.round}`, sx, 8, { k: 2, color: '#ffd34d' });
  r.text(`ЖИВЫХ ${s.units.filter((u) => u.alive).length}/${s.units.length}`, sx, 30, { k: 1, color: '#c9c3bd' });
  r.text(s.zone.r > 0 ? `ЗОНА R${s.zone.r}` : 'ЗОНА ЗАКРЫТА', sx, 42, { k: 1, color: '#ff7a8a' });
  [...s.units].sort((a, b) => (b.alive - a.alive) || (b.kills - a.kills)).forEach((u, i) => {
    const y = 60 + i * 33;
    r.rect(sx, y, 9, 9, u.alive ? u.color : shade(u.color, 0.4));
    r.text(String(u.name).slice(0, 12), sx + 14, y + 1, { k: 1, color: u.alive ? '#ffffff' : '#6f665d' });
    if (u.alive) {
      r.rect(sx + 14, y + 12, 60, 4, '#2a2420'); r.rect(sx + 14, y + 12, Math.round((60 * Math.max(0, u.hp)) / MAX_HP), 4, u.hp > 4 ? '#5ed38a' : '#e5484d');
      if (u.armor) r.rect(sx + 14, y + 17, Math.round((60 * u.armor) / 6), 2, '#62a8ff');
    } else r.text('ВЫБЫЛ', sx + 14, y + 13, { k: 1, color: '#6f665d' });
    if (u.kills) r.text(`K${u.kills}`, sx + 140, y + 1, { k: 1, color: '#ffd34d', align: 'right' });
  });
  if (banner) {
    r.rect(M + 20, M + 120, N * T - 40, 70, '#000000'); r.frame(M + 20, M + 120, N * T - 40, 70, 3, '#ffd34d');
    r.text(banner[0], M + (N * T) / 2, M + 134, { k: 3, color: '#ffd34d', align: 'center' });
    r.text(String(banner[1]).slice(0, 22), M + (N * T) / 2, M + 164, { k: 2, color: '#ffffff', align: 'center' });
  }
  return r;
}

/* ============================ сообщения ============================ */
const unitOf = (g, uid) => g.units.find((u) => u.uid === uid);
const fmtUnit = (u) => `${COLOR_EM[u.ci]} **${u.name}**${u.human ? '' : ' 🤖'}`;
function lobbyView(g) {
  const st = kv.get('ar7:stats') || {};
  const champs = Object.entries(st.wins || {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([u, n]) => `${nameOf(u)} ×${n}`).join(', ');
  const humans = g.units.filter((u) => u.human);
  const e = new EmbedBuilder().setColor(0x3f8f4a).setTitle('🪂 Пиксельная королевская битва')
    .setDescription([
      'Над сервером кружит самолёт! Прыгают все, кто нажмёт **«Прыгаю»**. Пустые места займут боты — всего до 8 бойцов.',
      `💰 Банк: **${pot(g)}** ${COIN} (взносы по ${FEE}${g.sponsor ? ` + ${g.sponsor} от спонсора Клода` : ''}). Последний выживший забирает всё, за каждый фраг +${KILL_BONUS} ${COIN}. Победит бот — банк уйдёт Клоду.`,
      '',
      `**Бойцы (${humans.length}):**`,
      humans.map((u) => `${fmtUnit(u)}${u.uid === g.host ? ' 👑' : ''}`).join('\n') || '—',
      '',
      `Старт <t:${Math.floor(g.lobbyEnds / 1000)}:R> или по кнопке хоста.`,
      champs ? `🏆 Чемпионы сервера: ${champs}` : null,
    ].filter((x) => x !== null).join('\n'));
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ar7:join').setEmoji('🪂').setLabel(`Прыгаю · ${FEE} ${COIN}`).setStyle(ButtonStyle.Success).setDisabled(humans.length >= MAX_UNITS),
    new ButtonBuilder().setCustomId('ar7:start').setEmoji('▶️').setLabel('Старт').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('ar7:leave').setEmoji('🚪').setLabel('Выйти').setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [e], components: [row], allowedMentions: { parse: [] } };
}
/** Взносы не теряются при перезапуске бота: кто заплатил — запоминаем с момента сбора */
const persist = (g) => kv.set('ar7:active', { humans: g.units.filter((u) => u.human).map((u) => u.uid), sponsor: g.sponsor || 0, ts: Date.now() });
const pot = (g) => g.units.filter((u) => u.human).length * FEE + (g.sponsor || 0);
function gameEmbed(g) {
  const humans = alive(g).filter((u) => u.human);
  const ready = humans.map((u) => `${g.choices.has(u.id) ? '✅' : '⏳'} ${u.name}`).join(' · ');
  return new EmbedBuilder().setColor(0x2e6b36).setTitle(`🪂 Королевская битва — раунд ${g.round + 1} · живых ${alive(g).length}/${g.units.length}`)
    .setDescription([
      g.feed.slice(0, 7).map((l) => `> ${l}`).join('\n') || '> Все приземлились. Ищите ящики 📦 — и не стойте под зоной 🌀',
      '',
      humans.length ? `Ходы: ${ready} — раунд закончится <t:${Math.floor(g.deadline / 1000)}:R>` : '🤖 Людей не осталось — боты доигрывают быстро.',
      '-# Стрелки — шаг на 2 клетки (ящики подбираются сами) · 🔫 огонь по ближайшему в досягаемости · 🩹 аптечка · 🌿 залечь (в кустах попасть труднее) · 🎮 твой боец. Не успел — играет автопилот.',
    ].join('\n'))
    .setImage('attachment://br.png');
}
function gameView(g) {
  const b = (id, em, label, style = ButtonStyle.Secondary) => { const x = new ButtonBuilder().setCustomId(id).setEmoji(em).setStyle(style); return label ? x.setLabel(label) : x; };
  return {
    embeds: [gameEmbed(g)],
    components: [
      new ActionRowBuilder().addComponents(b('ar7:a:up', '⬆️'), b('ar7:a:down', '⬇️'), b('ar7:a:left', '⬅️'), b('ar7:a:right', '➡️'), b('ar7:a:fire', '🔫', 'Огонь', ButtonStyle.Danger)),
      new ActionRowBuilder().addComponents(b('ar7:a:heal', '🩹', 'Аптечка', ButtonStyle.Success), b('ar7:a:hide', '🌿', 'Залечь'), b('ar7:me', '🎮', 'Мой боец', ButtonStyle.Primary)),
    ],
    files: [new AttachmentBuilder(renderFrame(g, g.frames.at(-1) || snapshot(g)).png(), { name: 'br.png' })],
    attachments: [],
    allowedMentions: { parse: [] },
  };
}
function status(g, u) {
  const w = WEAPONS[u.weapon];
  const pos = `${String.fromCharCode(65 + u.x)}${u.y + 1}`;
  const ts = targets(g, u);
  return `${COLOR_EM[u.ci]} Ты — **${u.name}**, клетка **${pos}**${inBush(g, u) ? ' (в кустах)' : ''}${inZone(g.zone, u) ? '' : ' — **ТЫ В ЗОНЕ! Уходи!** 🌀'}\n❤️ ${Math.max(0, u.hp)}/${MAX_HP} · 🛡️ ${u.armor} · ${w.em} ${w.ru} (дальность ${w.range}) · 🩹 ${u.medkits} · фрагов ${u.kills}\n${ts.length ? `🎯 На прицеле: ${ts.map((t) => t.name).join(', ')}` : '🎯 Никого в досягаемости'}`;
}

/* ============================ ход катки ============================ */
function timer(g, ms, fn) {
  clearTimeout(g.timer);
  const tok = ++g.token;
  g.timer = setTimeout(() => { if (match === g && g.token === tok) Promise.resolve().then(fn).catch((e) => warn(`Битва: ${e.message}`)); }, wait(ms));
  g.timer.unref?.();
}
function schedule(g) {
  const ms = alive(g).some((u) => u.human) ? ROUND_MS : BOT_ROUND_MS;
  g.deadline = Date.now() + wait(ms);
  timer(g, ms, () => nextRound(g));
}
async function render(g, it) {
  const v = g.stage === -1 ? lobbyView(g) : gameView(g);
  if (it) return it.update(v).catch((e) => warn(`Битва: ${e.message}`));
  return g.msg?.edit(v).catch((e) => warn(`Битва: ${e.message}`));
}
async function nextRound(g, it = null) {
  if (g.over) return;
  resolve(g);
  const left = alive(g);
  if (left.length <= 1 || g.round >= MAX_ROUNDS) return finish(g, it);
  schedule(g);
  await render(g, it);
}

function newMatch(hostId, hostName, channel) {
  return { host: hostId, units: [], stage: -1, round: 0, choices: new Map(), feed: [], frames: [], token: 0, timer: null, msg: null, channel, lobbyEnds: Date.now() + wait(LOBBY_MS), over: false, sponsor: 0 };
}
function addHuman(g, uid, name) {
  const ci = [...Array(COLORS.length).keys()].find((i) => !g.units.some((u) => u.ci === i));
  g.units.push({ id: `h:${uid}`, uid, name: String(name).slice(0, 16), human: true, ci, color: COLORS[ci], hp: MAX_HP, armor: 0, weapon: 'fists', medkits: 0, alive: true, kills: 0 });
}

async function start(g, it = null) {
  if (g.stage !== -1) return;
  const humans = g.units.filter((u) => u.human);
  if (!humans.length) return cancel(g, it, 'Никто не прыгнул — самолёт улетел пустым ✈️');
  const bots = shuffle(BOT_NAMES).slice(0, Math.max(0, MIN_UNITS - humans.length));
  for (const name of bots) {
    const ci = [...Array(COLORS.length).keys()].find((i) => !g.units.some((u) => u.ci === i));
    g.units.push({ id: `b:${name}`, name, human: false, ci, color: COLORS[ci], hp: MAX_HP, armor: 0, weapon: 'fists', medkits: 0, alive: true, kills: 0 });
  }
  g.map = genMap();
  dropIn(g);
  g.stage = 0;
  g.zone = { cx: (N - 1) / 2, cy: (N - 1) / 2, r: RADII[0] };
  g.next = nextZone(g.zone, RADII[1]);
  g.frames.push(snapshot(g));
  persist(g);
  info(`🪂 Королевская битва: ${humans.length} чел. + ${bots.length} ботов`);
  schedule(g);
  await render(g, it);
}

async function cancel(g, it, text) {
  clearTimeout(g.timer);
  for (const u of g.units.filter((x) => x.human)) addCoins(u.uid, FEE, 'королевская битва: возврат взноса');
  if (g.sponsor) toPurse(g.sponsor, 'битва', 'спонсорство вернулось');
  match = null;
  kv.set('ar7:active', null);
  const v = { embeds: [new EmbedBuilder().setColor(0x2a2a35).setTitle('🪂 Пиксельная королевская битва').setDescription(text)], components: [], attachments: [] };
  if (it) await it.update(v).catch(() => {}); else await g.msg?.edit(v).catch(() => {});
}

async function finish(g, it) {
  g.over = true;
  clearTimeout(g.timer);
  const left = alive(g).sort((a, b) => (b.hp + b.armor) - (a.hp + a.armor) || b.kills - a.kills);
  left.forEach((u, i) => { u.place = 1 + i; });
  const ranked = [...g.units].sort((a, b) => a.place - b.place);
  const winner = ranked[0];
  const bank = pot(g);
  const payouts = new Map();
  for (const u of g.units.filter((x) => x.human)) {
    const n = u.kills * KILL_BONUS + (u === winner ? bank : 0);
    if (n) { addCoins(u.uid, n, u === winner ? 'королевская битва: победа' : 'королевская битва: фраги'); payouts.set(u, n); }
  }
  if (!winner.human && bank) toPurse(bank, 'битва', `победил бот ${winner.name}`);
  const st = kv.get('ar7:stats') || { matches: 0, wins: {}, kills: {} };
  st.matches++;
  if (winner.human) st.wins[winner.uid] = (st.wins[winner.uid] || 0) + 1;
  for (const u of g.units.filter((x) => x.human)) st.kills[u.uid] = (st.kills[u.uid] || 0) + u.kills;
  kv.set('ar7:stats', st);
  const mvp = [...g.units].sort((a, b) => b.kills - a.kills)[0];
  kv.set('ar7:last', { ts: Date.now(), winner: winner.name, human: winner.human, kills: winner.kills, mvp: mvp.kills ? `${mvp.name} (${mvp.kills})` : null, rounds: g.round });
  kv.set('ar7:active', null);
  kv.set('ar7:cd', Date.now() + COOLDOWN);
  info(`🪂 Королевская битва: победил ${winner.name} за ${g.round} раундов`);
  // повтор
  const frames = g.frames.map((s, i) => renderFrame(g, s, i === g.frames.length - 1 ? { banner: [winner.human ? 'ПОБЕДА!' : 'ПОБЕДИЛ БОТ', winner.name] } : {}));
  const delays = frames.map((_, i) => (i === frames.length - 1 ? 600 : 110));
  let replay = null;
  try { replay = rastersToGif(frames, delays, { loop: true }); if (replay.length > 7.5 * 1024 * 1024) replay = null; } catch (e) { warn(`Битва (повтор): ${e.message}`); }
  const lines = ranked.map((u) => `**${u.place}.** ${fmtUnit(u)} — фрагов ${u.kills}${payouts.get(u) ? ` · **+${payouts.get(u)}** ${COIN}` : ''}`);
  const e = new EmbedBuilder().setColor(winner.human ? 0xffd34d : 0x8a8178)
    .setTitle(winner.human ? `🏆 Победа! ${winner.name} — последний выживший!` : `🤖 Победил бот ${winner.name} — банк уходит Клоду`)
    .setDescription(`${winner.human ? `🍗 Победа, победа — время обеда! Банк **${bank}** ${COIN} твой.` : `Люди, соберитесь! Клод забирает **${bank}** ${COIN}.`}\n\n${lines.join('\n')}\n\n-# Раундов: ${g.round}${mvp.kills ? ` · больше всех фрагов: ${mvp.name} (${mvp.kills})` : ''} · ниже — повтор всей катки`)
    .setImage(replay ? 'attachment://replay.gif' : 'attachment://br.png');
  const file = replay ? new AttachmentBuilder(replay, { name: 'replay.gif' }) : new AttachmentBuilder(frames.at(-1).png(), { name: 'br.png' });
  const v = { embeds: [e], components: [], files: [file], attachments: [], allowedMentions: { parse: [] } };
  match = null;
  if (it) await it.update(v).catch(() => g.msg?.edit(v).catch(() => {}));
  else await g.msg?.edit(v).catch((e2) => warn(`Битва: ${e2.message}`));
  g.result = { winner, ranked, bank, payouts, replay };
  return g.result;
}

/* ============================ вход: «го катку» ============================ */
const CALL = /(^|[\s,.!?])(го|гоу|кто|давай|давайте|погнали|пошли)\s+(в\s+|на\s+)?(катк[ау]|батл|рояль|роял|королевск)/i;
export function onMessage(msg, data) {
  if (data.isDM || !CALL.test(data.content || '')) return null;
  if (match) return null;
  if (Date.now() < (kv.get('ar7:cd') || 0)) return null;
  const g = newMatch(data.authorId, data.authorName, msg.channel);
  match = g;
  if (purse() >= 150 && fromPurse(SPONSOR, 'битва', 'спонсор катки')) g.sponsor = SPONSOR;
  persist(g);
  discover('u:7', data.authorId, { channel: msg.channel });
  msg.reply({ content: '✈️ *Кто-то сказал «катка»? Самолёт уже прогревает двигатели…*', ...lobbyView(g), allowedMentions: { parse: [], repliedUser: false } })
    .then((m) => { g.msg = m; })
    .catch((e) => { warn(`Битва: ${e.message}`); if (match === g) { match = null; if (g.sponsor) toPurse(g.sponsor, 'битва', 'спонсорство вернулось'); } });
  timer(g, LOBBY_MS, () => start(g));
  info(`🪂 ${data.authorName} позвал(а) в катку`);
  return { block: true };
}

/* ============================ кнопки ============================ */
export async function onComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('ar7:')) return false;
  const g = match;
  if (!g || (g.msg && it.message?.id && it.message.id !== g.msg.id)) { await eph(it, '🪂 Эта катка уже закончилась. Позови друзей заново: «го катку».'); return true; }
  const [, action, arg] = id.split(':');
  const uid = it.user.id;
  if (g.stage === -1) {
    if (action === 'join') {
      if (unitOf(g, uid)) return eph(it, 'Ты уже в самолёте 🪂'), true;
      if (g.units.length >= MAX_UNITS) return eph(it, 'Самолёт полон.'), true;
      const debt = debtBlock(uid);
      if (debt) return eph(it, debt), true;
      if (!spend(uid, FEE, 'королевская битва: взнос')) return eph(it, `Взнос ${FEE} ${COIN}, а у тебя ${wallet(uid).coins}.`), true;
      addHuman(g, uid, me(it));
      if (!g.host || !unitOf(g, g.host)) g.host = uid;
      persist(g);
      await render(g, it);
      return true;
    }
    if (action === 'leave') {
      const u = unitOf(g, uid);
      if (!u) return eph(it, 'Тебя и так нет в самолёте.'), true;
      g.units = g.units.filter((x) => x !== u);
      addCoins(uid, FEE, 'королевская битва: возврат взноса');
      persist(g);
      if (g.host === uid) g.host = g.units.find((x) => x.human)?.uid || g.host;
      await render(g, it);
      return true;
    }
    if (action === 'start') {
      if (uid !== g.host && unitOf(g, g.host)) return eph(it, '👑 Стартует хост — тот, кто позвал в катку.'), true;
      if (!unitOf(g, uid)) return eph(it, 'Сначала прыгни в самолёт 🪂'), true;
      await start(g, it);
      return true;
    }
    return eph(it, 'Катка ещё не началась — жми «Прыгаю» 🪂'), true;
  }
  const u = unitOf(g, uid);
  if (action === 'me') {
    if (!u) return eph(it, '👀 Ты зритель. В следующий раз прыгай в самолёт!'), true;
    return eph(it, u.alive ? status(g, u) : `☠️ Ты выбыл(а) на месте **${u.place}** (фрагов: ${u.kills}). Смотри, кто победит!`), true;
  }
  if (action === 'a') {
    if (!u) return eph(it, '👀 Ты зритель — в этой катке не участвуешь.'), true;
    if (!u.alive) return eph(it, '☠️ Ты уже выбыл(а).'), true;
    const a = DIRS[arg] ? { t: 'move', dir: arg } : arg === 'fire' ? { t: 'fire' } : arg === 'heal' ? { t: 'heal' } : { t: 'hide' };
    if (a.t === 'heal' && !u.medkits) return eph(it, '🩹 Аптечек нет — ищи ящики с красной полосой.'), true;
    g.choices.set(u.id, a);
    const label = a.t === 'move' ? `${DIRS[arg][2]} шаг` : a.t === 'fire' ? '🔫 огонь' : a.t === 'heal' ? '🩹 аптечка' : '🌿 залечь';
    if (alive(g).filter((x) => x.human).every((x) => g.choices.has(x.id))) {
      await nextRound(g, it);
      return true;
    }
    await it.reply({ content: `✅ Ход на раунд ${g.round + 1}: **${label}** (можно передумать до конца раунда)\n${status(g, u)}`, flags: MessageFlags.Ephemeral }).catch(() => {});
    g.msg?.edit({ embeds: [gameEmbed(g)] }).catch(() => {});
    return true;
  }
  return false;
}

/** После перезапуска бота незаконченная катка пропала — вернуть взносы */
export function recover() {
  const a = kv.get('ar7:active');
  if (!a) return;
  for (const uid of a.humans || []) addCoins(uid, FEE, 'королевская битва: возврат (перезапуск)');
  if (a.sponsor) toPurse(a.sponsor, 'битва', 'спонсорство вернулось');
  kv.set('ar7:active', null);
  info(`🪂 Возвращены взносы за прерванную катку (${(a.humans || []).length} чел.)`);
}

/** Строка в промпт: Клод помнит последнюю катку 2 дня */
export function prompt() {
  const l = kv.get('ar7:last');
  if (!l || Date.now() - l.ts > 2 * 864e5) return '';
  return `\nНЕДАВНЕЕ (${fmtDate(l.ts)}): на сервере была королевская битва — ${l.human ? `победил(а) ${l.winner}` : `победил бот ${l.winner}, и банк достался тебе`}${l.mvp ? `, больше всех фрагов у ${l.mvp}` : ''}. Можешь вспомнить к месту.`;
}

export const __m = { get: () => match, genMap, botAction, resolve, renderFrame, snapshot, newMatch, addHuman, start, nextRound, finish };
