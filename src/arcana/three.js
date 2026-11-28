/**
 * 🌟 Ультимативная тайна №3 — владельцу не рассказываем, пусть находят сами.
 *
 * Иногда после шахтёрского кейса в полу появляется трещина (6%; после 25 кейсов без неё — точно).
 * Пролезть может только нашедший. Внизу — 5 этажей, каждый генерируется заново: комнаты, коридоры,
 * туман войны и факел, который догорает. Ходьба кнопками, бой — шаг в монстра.
 * Слизни, летучие мыши, скелеты, големы, призраки; на 5-м этаже — Страж глубин.
 * Сундуки (чем глубже, тем лучше), золото, зелья, масло для факела, скрытые ловушки.
 * Выбраться можно в любой момент — с добычей. Умрёшь — всё найденное останется внизу.
 * Кирки из рюкзака усиливают удар, шляпа удачи — защиту.
 */
import crypto from 'node:crypto';
import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags } from 'discord.js';
import { db, kv } from '../db.js';
import { CATALOG } from '../catalog.js';
import { RARITY } from '../items.js';
import { gain } from '../inventory.js';
import { addCoins, COIN } from '../economy.js';
import { bump } from '../levels.js';
import { holiday } from '../seasonal.js';
import { fmtDate } from '../time.js';
import { Raster } from '../pixel.js';
import { discover, nameOf } from './registry.js';
import { info, warn } from '../logger.js';

const rnd = (n) => crypto.randomInt(n);
const rand01 = () => rnd(1_000_000) / 1_000_000;
const pick = (a) => a[rnd(a.length)];
const me = (it) => it.member?.displayName || it.user.globalName || it.user.username;
const eph = (it, content) => it.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});

export const __t = { fast: false };
const MW = 15, MH = 11, T = 8, K = 4, HUD = 56;
const FLOORS = 5;
const TORCH = 190;
const CRACK_CHANCE = 0.06, PITY = 25;

const MOBS = {
  slime: { ru: 'Слизень', em: '🟢', hp: 4, atk: 1 },
  bat: { ru: 'Летучая мышь', em: '🦇', hp: 3, atk: 2, erratic: true },
  skeleton: { ru: 'Скелет', em: '💀', hp: 7, atk: 2 },
  golem: { ru: 'Голем', em: '🗿', hp: 12, atk: 3, slow: true },
  wraith: { ru: 'Призрак', em: '👻', hp: 9, atk: 3 },
  boss: { ru: 'Страж глубин', em: '👹', hp: 40, atk: 4, boss: true },
};
const FLOOR_MOBS = { 1: ['slime', 'slime', 'bat'], 2: ['slime', 'bat', 'skeleton'], 3: ['bat', 'skeleton', 'golem'], 4: ['skeleton', 'golem', 'wraith'], 5: ['golem', 'wraith', 'skeleton'] };
const CHEST = {
  1: { common: 50, uncommon: 35, rare: 12, epic: 3 },
  2: { common: 30, uncommon: 40, rare: 22, epic: 7, legendary: 1 },
  3: { common: 15, uncommon: 35, rare: 32, epic: 15, legendary: 3 },
  4: { uncommon: 40, rare: 38, epic: 18, legendary: 4 },
  5: { rare: 40, epic: 45, legendary: 15 },
};

/* ============================ трещина после кейса ============================ */
export function crackAfterCase(uid, kind) {
  if (kind !== 'mine') return null;
  const pity = (kv.get(`ar3:pity:${uid}`) || 0) + 1;
  if (pity < PITY && rand01() >= CRACK_CHANCE) { kv.set(`ar3:pity:${uid}`, pity); return null; }
  kv.set(`ar3:pity:${uid}`, 0);
  const token = crypto.randomBytes(4).toString('hex');
  kv.set(`ar3:crack:${uid}`, { token, until: Date.now() + 15 * 60e3 });
  return {
    note: '🕳️ _Под ногами что-то хрустнуло… В полу шахты — трещина. Оттуда тянет холодом._',
    button: new ButtonBuilder().setCustomId(`ar3:in:${uid}:${token}`).setEmoji('🕳️').setLabel('Трещина').setStyle(ButtonStyle.Danger),
  };
}

/* ============================ генерация этажа ============================ */
const I = (x, y) => y * MW + x;
const inb = (x, y) => x >= 0 && y >= 0 && x < MW && y < MH;

function genFloor(depth) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const map = new Uint8Array(MW * MH); // 0 стена, 1 пол, 2 лестница
    const rooms = [];
    const fits = (x, y, w, h) => rooms.every((r) => x + w + 1 <= r.x || r.x + r.w + 1 <= x || y + h + 1 <= r.y || r.y + r.h + 1 <= y);
    if (depth === FLOORS) { const x = MW - 7, y = 1 + rnd(MH - 6); rooms.push({ x, y, w: 6, h: 5 }); } // зал Стража
    for (let t = 0; t < 80 && rooms.length < 7; t++) {
      const w = 3 + rnd(3), h = 3 + rnd(2), x = 1 + rnd(MW - w - 1), y = 1 + rnd(MH - h - 1);
      if (fits(x, y, w, h)) rooms.push({ x, y, w, h });
    }
    if (rooms.length < 4) continue;
    for (const r of rooms) { r.cx = r.x + (r.w >> 1); r.cy = r.y + (r.h >> 1); for (let j = 0; j < r.h; j++) for (let i = 0; i < r.w; i++) map[I(r.x + i, r.y + j)] = 1; }
    rooms.sort((a, b) => a.cx - b.cx);
    const dig = (x, y) => { if (inb(x, y) && x > 0 && y > 0 && x < MW - 1 && y < MH - 1 && !map[I(x, y)]) map[I(x, y)] = 1; };
    for (let i = 1; i < rooms.length; i++) {
      const a = rooms[i - 1], b = rooms[i];
      const hFirst = rnd(2);
      let x = a.cx, y = a.cy;
      if (hFirst) { while (x !== b.cx) { x += Math.sign(b.cx - x); dig(x, y); } while (y !== b.cy) { y += Math.sign(b.cy - y); dig(x, y); } }
      else { while (y !== b.cy) { y += Math.sign(b.cy - y); dig(x, y); } while (x !== b.cx) { x += Math.sign(b.cx - x); dig(x, y); } }
    }
    const start = rooms[0];
    const dist = bfs(map, start.cx, start.cy, () => false);
    const far = rooms.slice(1).sort((a, b) => dist[I(b.cx, b.cy)] - dist[I(a.cx, a.cy)])[0];
    if (dist[I(far.cx, far.cy)] < 8) continue;
    const used = new Set([I(start.cx, start.cy)]);
    const free = () => {
      for (let t = 0; t < 200; t++) {
        const r = rooms[1 + rnd(rooms.length - 1)];
        const x = r.x + rnd(r.w), y = r.y + rnd(r.h);
        if (!used.has(I(x, y)) && map[I(x, y)] === 1) { used.add(I(x, y)); return { x, y }; }
      }
      return null;
    };
    const floor = { map, rooms, start: { x: start.cx, y: start.cy }, mobs: [], items: [], traps: [] };
    if (depth < FLOORS) { map[I(far.cx, far.cy)] = 2; used.add(I(far.cx, far.cy)); }
    else {
      used.add(I(far.cx, far.cy));
      const b = MOBS.boss;
      floor.mobs.push({ type: 'boss', x: far.cx, y: far.cy, hp: b.hp, max: b.hp, atk: b.atk, awake: false, summons: 0 });
    }
    const nMobs = 2 + Math.floor(depth / 2);
    for (let i = 0; i < nMobs; i++) {
      const p = free(); if (!p) break;
      const type = pick(FLOOR_MOBS[depth]), m = MOBS[type];
      floor.mobs.push({ type, ...p, hp: m.hp + depth - 1, max: m.hp + depth - 1, atk: m.atk + Math.floor((depth - 1) / 3), awake: false });
    }
    const add = (kind, n, extra = {}) => { for (let i = 0; i < n; i++) { const p = free(); if (p) floor.items.push({ kind, ...p, ...extra }); } };
    add('chest', depth === FLOORS ? 1 : 1 + rnd(2));
    add('gold', 2 + rnd(2));
    if (rand01() < 0.55) add('potion', 1);
    if (rand01() < 0.35) add('oil', 1);
    // ловушки — в коридорах и комнатах, кроме старта
    for (let i = 0, t = 0; i < 1 + Math.floor(depth / 2) && t < 300; t++) {
      const x = 1 + rnd(MW - 2), y = 1 + rnd(MH - 2);
      if (map[I(x, y)] === 1 && !used.has(I(x, y)) && Math.abs(x - start.cx) + Math.abs(y - start.cy) > 2) { used.add(I(x, y)); floor.traps.push({ x, y, seen: false }); i++; }
    }
    return floor;
  }
  throw new Error('не удалось сгенерировать этаж');
}

/** Расстояния по полу от (x, y); blocked(x, y) — занятые клетки */
function bfs(map, sx, sy, blocked) {
  const d = new Int16Array(MW * MH).fill(-1);
  const q = [[sx, sy]];
  d[I(sx, sy)] = 0;
  while (q.length) {
    const [x, y] = q.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (!inb(nx, ny) || !map[I(nx, ny)] || d[I(nx, ny)] >= 0 || blocked(nx, ny)) continue;
      d[I(nx, ny)] = d[I(x, y)] + 1;
      q.push([nx, ny]);
    }
  }
  return d;
}

/* ============================ забег ============================ */
const runs = new Map(); // uid -> run
const owns = (uid, id) => !!db.prepare('SELECT 1 FROM inv WHERE user_id = ? AND item = ? AND id NOT IN (SELECT inv_id FROM market) LIMIT 1').get(uid, id);

function newRun(uid, name) {
  const atk = 4 + (owns(uid, 'pick_diamond') ? 2 : owns(uid, 'pick_iron') ? 1 : 0);
  const def = owns(uid, 'lucky_hat') ? 1 : 0;
  const run = { uid, name, depth: 1, hp: 30, maxHp: 30, atk, def, potions: 2, torch: TORCH, turn: 0, loot: { coins: 0, items: [] }, log: [], kills: 0, over: null, started: Date.now(), last: Date.now() };
  if (atk > 4) run.log.push(`⛏️ Кирка из рюкзака: удар +${atk - 4}`);
  if (def) run.log.push('🎩 Шляпа удачи: защита +1');
  enterFloor(run, 1);
  return run;
}
function enterFloor(run, depth) {
  const f = genFloor(depth);
  Object.assign(run, { depth, map: f.map, mobs: f.mobs, items: f.items, traps: f.traps, px: f.start.x, py: f.start.y, seen: new Uint8Array(MW * MH) });
  run.log.push(depth === 1 ? '🕳️ Ты спрыгиваешь в трещину. Темно и сыро.' : depth === FLOORS ? '👹 Этаж 5. Где-то впереди тяжело дышит Страж глубин…' : `⏬ Этаж ${depth}. Здесь холоднее.`);
  fov(run);
}

function los(map, x0, y0, x1, y1) {
  let dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), err = dx + dy, x = x0, y = y0;
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  while (x !== x1 || y !== y1) {
    if ((x !== x0 || y !== y0) && !map[I(x, y)]) return false;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
  }
  return true;
}
function fov(run) {
  const R = 4;
  run.vis = new Uint8Array(MW * MH);
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
    const dx = x - run.px, dy = y - run.py;
    if (dx * dx + dy * dy <= R * R + 1 && los(run.map, run.px, run.py, x, y)) { run.vis[I(x, y)] = 1; run.seen[I(x, y)] = 1; }
  }
}
const mobAt = (run, x, y) => run.mobs.find((m) => m.x === x && m.y === y);

function rollChest(depth, boss = false) {
  const w = CHEST[depth];
  const h = holiday();
  const pool = (r) => Object.values(CATALOG).filter((d) => d.rarity === r && !d.hidden && d.cat !== 'box' && d.price > 0 && (!d.season || d.season === h));
  const tot = Object.values(w).reduce((a, b) => a + b, 0);
  let x = rand01() * tot, rar = Object.keys(w)[0];
  for (const [r, v] of Object.entries(w)) { if ((x -= v) < 0) { rar = r; break; } }
  if (boss && rand01() < 0.03) rar = 'mythic';
  const p = rar === 'mythic' ? pool('mythic').sort((a, b) => a.price - b.price).slice(0, 2) : pool(rar);
  return p.length ? pick(p) : null;
}
function takeItem(run, def) {
  if (!def) return;
  run.loot.items.push(def.id);
  run.log.push(`🎁 В сундуке: ${RARITY[def.rarity]?.em || ''} ${def.em} **${def.ru}**`);
}

function pickup(run) {
  const here = run.items.filter((i) => i.x === run.px && i.y === run.py);
  for (const it of here) {
    if (it.kind === 'gold') { const n = (3 + rnd(6)) * run.depth; run.loot.coins += n; run.log.push(`🪙 Горсть монет: +${n}`); }
    if (it.kind === 'chest') takeItem(run, rollChest(run.depth));
    if (it.kind === 'potion') { run.potions++; run.log.push('🧪 Зелье лечения!'); }
    if (it.kind === 'oil') { run.torch += 40; run.log.push('🛢️ Масло для факела: +40'); }
  }
  run.items = run.items.filter((i) => !here.includes(i));
  const trap = run.traps.find((t) => t.x === run.px && t.y === run.py && !t.seen);
  if (trap) {
    trap.seen = true;
    const n = Math.max(1, 2 + rnd(3) + Math.floor(run.depth / 2) - run.def);
    run.hp -= n;
    run.log.push(`🪤 Ловушка! Шипы из пола: −${n}`);
  }
  if (run.map[I(run.px, run.py)] === 2) run.log.push('⏬ Тут лестница вниз — жми «Спуститься».');
}

function hitMob(run, m) {
  let dmg = run.atk + rnd(2);
  const crit = rand01() < 0.12;
  if (crit) dmg *= 2;
  m.hp -= dmg;
  m.awake = true;
  const d = MOBS[m.type];
  if (m.hp > 0) { run.log.push(`🗡️ ${crit ? 'Крит! ' : ''}${d.ru}: −${dmg} (осталось ${m.hp})`); return; }
  run.mobs = run.mobs.filter((x) => x !== m);
  run.kills++;
  if (run.kills % 4 === 0) { run.atk++; run.log.push(`💪 Ты становишься сильнее: удар +1 (теперь ${run.atk})`); }
  if (d.boss) {
    run.bossKilled = true;
    run.log.push('👹 **Страж глубин повержен!** Из-под его панциря выкатывается сундук…');
    takeItem(run, rollChest(FLOORS, true));
    takeItem(run, rollChest(FLOORS, true));
    run.loot.coins += 60;
    run.log.push(`🪙 Сокровищница Стража: +60`);
    return;
  }
  run.log.push(`⚔️ ${crit ? 'Крит! ' : ''}${d.ru} повержен(а)`);
  if (rand01() < 0.3) { const n = (2 + rnd(4)) * run.depth; run.loot.coins += n; run.log.push(`🪙 Выпало ${n}`); }
}

function mobsAct(run) {
  const busy = (x, y) => run.mobs.some((o) => o.x === x && o.y === y) || (x === run.px && y === run.py);
  for (const m of [...run.mobs]) {
    const d = MOBS[m.type];
    const dist = Math.abs(m.x - run.px) + Math.abs(m.y - run.py);
    if (!m.awake) { if (run.vis[I(m.x, m.y)] && dist <= 6) m.awake = true; else continue; }
    if (d.boss && run.turn % 5 === 0) {
      if (dist <= 2) {
        const n = Math.max(1, 3 - run.def);
        run.hp -= n;
        run.log.push(`💥 Страж бьёт по земле! −${n}`);
        continue;
      }
      if (m.summons < 3) {
        const spot = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, b]) => [m.x + a, m.y + b]).find(([x, y]) => run.map[I(x, y)] && !busy(x, y));
        if (spot) { m.summons++; run.mobs.push({ type: 'slime', x: spot[0], y: spot[1], hp: 5, max: 5, atk: 1, awake: true }); run.log.push('👹 Страж призывает слизня!'); continue; }
      }
    }
    if (d.slow && run.turn % 2) continue;
    if (dist === 1) {
      const n = Math.max(0, m.atk + rnd(2) - run.def);
      run.hp -= n;
      run.log.push(`${d.em} ${d.ru} бьёт: ${n ? `−${n}` : 'мимо!'}`);
      continue;
    }
    let step = null;
    if (d.erratic && rand01() < 0.5) {
      const opts = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, b]) => [m.x + a, m.y + b]).filter(([x, y]) => inb(x, y) && run.map[I(x, y)] && !busy(x, y));
      if (opts.length) step = pick(opts);
    } else {
      const dmap = bfs(run.map, run.px, run.py, (x, y) => run.mobs.some((o) => o !== m && o.x === x && o.y === y));
      let best = dmap[I(m.x, m.y)];
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = m.x + a, y = m.y + b;
        if (!inb(x, y) || busy(x, y)) continue;
        const v = dmap[I(x, y)];
        if (v >= 0 && (best < 0 || v < best)) { best = v; step = [x, y]; }
      }
    }
    if (step) { m.x = step[0]; m.y = step[1]; }
  }
}

function endTurn(run) {
  run.turn++;
  run.torch--;
  run.last = Date.now();
  if (run.hp > 0) mobsAct(run);
  fov(run);
  if (run.hp <= 0) return finish(run, 'dead');
  if (run.torch <= 0) { run.log.push('🔥 Факел догорел. На ощупь, растеряв половину добычи, ты выбираешься наверх…'); return finish(run, 'dark'); }
  if (run.torch === 30) run.log.push('🔥 Факел начинает тухнуть…');
  return null;
}

/** Шаг (или удар, если там монстр). false — упёрся в стену, ход не потрачен */
export function move(run, dx, dy) {
  const nx = run.px + dx, ny = run.py + dy;
  if (!inb(nx, ny) || !run.map[I(nx, ny)]) { run.log.push('🧱 Стена.'); return false; }
  const m = mobAt(run, nx, ny);
  if (m) hitMob(run, m); else { run.px = nx; run.py = ny; pickup(run); }
  endTurn(run);
  return true;
}
function drink(run) {
  if (!run.potions) return false;
  run.potions--;
  const before = run.hp;
  run.hp = Math.min(run.maxHp, run.hp + 12);
  run.log.push(`🧪 Глоток зелья: +${run.hp - before}`);
  endTurn(run);
  return true;
}
function descend(run) {
  if (run.map[I(run.px, run.py)] !== 2 || run.depth >= FLOORS) return false;
  run.maxHp += 2;
  run.hp = Math.min(run.maxHp, run.hp + 6);
  enterFloor(run, run.depth + 1);
  run.log.push('😮‍💨 Отдышался(лась) на лестнице: +6 HP, выносливость +2');
  return true;
}

function finish(run, how) {
  if (run.over) return run.over;
  run.over = how;
  runs.delete(run.uid);
  clearTimeout(run.idle);
  const rec = kv.get('ar3:records') || { runs: 0, deaths: 0, bosses: 0, deepest: null };
  rec.runs++;
  if (how === 'dead') {
    rec.deaths++;
    run.log.push(`💀 **Тьма забрала тебя на этаже ${run.depth}.** Всё найденное осталось внизу.`);
    run.granted = { coins: 0, items: [] };
  } else {
    const half = how === 'dark';
    const coins = half ? Math.floor(run.loot.coins / 2) : run.loot.coins;
    const items = half ? run.loot.items.filter((_, i) => i % 2 === 0) : run.loot.items;
    if (coins) addCoins(run.uid, coins, 'подземелье');
    for (const id of items) gain(run.uid, id, { from: 'depths' });
    run.granted = { coins, items };
    if (how === 'idle') run.log.push('💤 Ты задремал(а) у стены… и очнулся(лась) наверху, в шахте. Добыча при тебе.');
    else if (how === 'exit') run.log.push('🏃 Ты выбираешься наверх, к свету.');
  }
  if (run.bossKilled) { rec.bosses++; bump(run.uid, 'depth_boss'); }
  if (!rec.deepest || run.depth > rec.deepest.depth) rec.deepest = { uid: run.uid, name: run.name, depth: run.depth, ts: Date.now() };
  kv.set('ar3:records', rec);
  kv.set('ar3:last', { ts: Date.now(), name: run.name, depth: run.depth, how, boss: !!run.bossKilled, coins: run.granted.coins, items: run.granted.items.length });
  bump(run.uid, 'depth_runs');
  info(`🕳️ ${run.name}: подземелье — ${how}, этаж ${run.depth}, ${run.granted.coins} монет, ${run.granted.items.length} предм.`);
  return how;
}

/* ============================ картинка ============================ */
const SPR = {
  hero: [['...hh...', '..hhhh.f', '..ssss.F', '...ss..t', '.bbbbbbt', '.bbbbb.t', '..b..b..', '.bb..bb.'], { h: '#c9c3bd', s: '#f2d2b0', b: '#d97757', f: '#ffd34d', F: '#ff9f43', t: '#8e5a33' }],
  slime: [['........', '...gg...', '..gggg..', '.gkggkg.', '.gggggg.', 'gggggggg', 'gGgggGgg', '.gggggg.'], { g: '#5ed38a', G: '#3fa86a', k: '#121218' }],
  bat: [['p......p', 'pp....pp', 'ppp..ppp', 'pppppppp', '.pprrpp.', '..pppp..', '...pp...', '........'], { p: '#7a3cff', r: '#ff2b4a' }],
  skeleton: [['..www...', '.wkwkw..', '..www...', '...w....', '.wwwww..', '...w....', '..w.w...', '.w...w..'], { w: '#eee8dc', k: '#121218' }],
  golem: [['.gggggg.', 'gkggggkg', 'gggggggg', '.gggggg.', 'gg.gg.gg', 'gg.gg.gg', '.g.gg.g.', 'gg....gg'], { g: '#8a8178', k: '#ffb03a' }],
  wraith: [['..cccc..', '.cccccc.', '.ckcckc.', '.cccccc.', 'cccccccc', '.cccccc.', 'c.c.c.c.', '........'], { c: '#7ad8f0', k: '#121218' }],
  boss: [['y.yyyy.y', 'rrrrrrrr', 'rwkrrkwr', 'rrrrrrrr', 'rrkkkkrr', '.rrrrrr.', 'rr.rr.rr', 'r..rr..r'], { r: '#c8243a', y: '#ffd34d', k: '#121218', w: '#ffffff' }],
  chest: [['........', '.kkkkkk.', 'kbbbbbbk', 'kbbybbbk', 'kkkkkkkk', 'kbbbbbbk', 'kbbbbbbk', 'kkkkkkkk'], { b: '#8e5a33', y: '#ffd34d', k: '#3a2414' }],
  gold: [['........', '........', '...yy...', '..yYyy..', '.yyyyYy.', 'yyYyyyyy', '........', '........'], { y: '#ffd34d', Y: '#fff2b0' }],
  potion: [['...kk...', '...ww...', '..kwwk..', '.krrrrk.', '.krRrrk.', '.krrrrk.', '..kkkk..', '........'], { k: '#2a2a35', w: '#c9c3bd', r: '#e5484d', R: '#ff9aa0' }],
  oil: [['..kk....', '.kook...', 'koooook.', 'kooOook.', 'koooook.', '.kkkkk..', '........', '........'], { k: '#2a1a10', o: '#6b4226', O: '#c8a060' }],
  trap: [['........', '........', '.s..s..s', '.s..s..s', 'ssssssss', '........', '........', '........'], { s: '#9aa0a6' }],
};
const dim = (hex, f) => {
  const n = parseInt(hex.slice(1), 16);
  return `#${[16, 8, 0].map((s) => Math.round(((n >> s) & 255) * f).toString(16).padStart(2, '0')).join('')}`;
};
const hashXY = (x, y, d) => ((x * 73856093) ^ (y * 19349663) ^ (d * 83492791)) >>> 0;

function renderDepths(run) {
  const W = MW * T * K, H = MH * T * K;
  const r = new Raster(W, H + HUD, '#000000');
  const px = (tx, ty, x, y, c, f = 1) => r.rect((tx * T + x) * K, (ty * T + y) * K, K, K, f === 1 ? c : dim(c, f));
  const sprite = (name, tx, ty, f = 1) => { const [rows, pal] = SPR[name]; rows.forEach((row, y) => [...row].forEach((ch, x) => { if (pal[ch]) px(tx, ty, x, y, pal[ch], f); })); };
  for (let ty = 0; ty < MH; ty++) for (let tx = 0; tx < MW; tx++) {
    if (!run.seen[I(tx, ty)]) continue;
    const f = run.vis[I(tx, ty)] ? 1 : 0.42;
    const v = run.map[I(tx, ty)];
    if (!v) {
      for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
        const mortar = y === 3 || y === 7 || (y < 3 && x === 3) || (y > 3 && y < 7 && x === 7);
        px(tx, ty, x, y, mortar ? '#2a2622' : y === 0 ? '#4f4740' : x === T - 1 ? '#2f2a25' : '#3a3530', f);
      }
      continue;
    }
    const h = hashXY(tx, ty, run.depth);
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) px(tx, ty, x, y, (h >> ((x + y * 3) % 24)) % 11 === 0 ? '#2c2520' : '#1d1814', f);
    if (v === 2) for (let s = 0; s < 4; s++) for (let x = s; x < T - s; x++) { px(tx, ty, x, s * 2, '#6f665d', f); px(tx, ty, x, s * 2 + 1, '#3a3530', f); }
  }
  for (const t of run.traps) if (t.seen && run.seen[I(t.x, t.y)]) sprite('trap', t.x, t.y, run.vis[I(t.x, t.y)] ? 1 : 0.42);
  for (const it of run.items) if (run.seen[I(it.x, it.y)]) sprite(it.kind, it.x, it.y, run.vis[I(it.x, it.y)] ? 1 : 0.42);
  for (const m of run.mobs) if (run.vis[I(m.x, m.y)]) {
    sprite(m.type, m.x, m.y);
    if (m.hp < m.max) { const w = Math.max(1, Math.round((m.hp / m.max) * T)); for (let x = 0; x < w; x++) px(m.x, m.y, x, 0, '#e5484d'); }
  }
  // мягкий свет факела вокруг героя
  sprite('hero', run.px, run.py);
  // HUD
  const y0 = H + 8;
  r.rect(0, H, W, HUD, '#120f0d');
  r.text(`ЭТАЖ ${run.depth}/${FLOORS}`, 10, y0, { k: 2, color: '#ffd34d' });
  const bar = (x, y, w, v, max, col, label) => {
    r.rect(x, y, w, 10, '#2a2420');
    r.rect(x, y, Math.max(0, Math.round((w * Math.max(0, v)) / max)), 10, col);
    r.text(label, x, y + 14, { k: 1, color: '#c9c3bd' });
  };
  bar(150, y0, 120, run.hp, run.maxHp, '#e5484d', `HP ${Math.max(0, run.hp)}/${run.maxHp}`);
  bar(290, y0, 80, Math.min(run.torch, TORCH), TORCH, '#ff9f43', `ФАКЕЛ ${Math.max(0, run.torch)}`);
  r.text(`${run.loot.coins}`, 392, y0, { k: 2, color: '#ffd34d' });
  r.text(`ВЕЩЕЙ ${run.loot.items.length}`, 392, y0 + 20, { k: 1, color: '#c9c3bd' });
  return r.png();
}

/* ============================ сообщение ============================ */
const btn = (id, em, label, style = ButtonStyle.Secondary, disabled = false) => {
  const b = new ButtonBuilder().setCustomId(id).setEmoji(em).setStyle(style).setDisabled(disabled);
  if (label) b.setLabel(label);
  return b;
};
function view(run, edit = false) {
  const over = run.over;
  const color = over === 'dead' ? 0x8e1f24 : over ? 0x3fa86a : 0x1d1814;
  const e = new EmbedBuilder().setColor(color).setTitle(`🕳️ Подземелье — этаж ${run.depth}/${FLOORS}`).setImage('attachment://depths.png');
  const log = run.log.slice(-6).map((l) => `> ${l}`).join('\n');
  let tail = '';
  if (over) {
    const g = run.granted || { coins: 0, items: [] };
    const items = g.items.map((id) => `${CATALOG[id]?.em || ''} ${CATALOG[id]?.ru || id}`).join(', ');
    const rec = kv.get('ar3:records')?.deepest;
    tail = `\n\n**${run.name}** ${over === 'dead' ? 'не вернулся(лась)…' : `выбрался(лась) с этажа ${run.depth}`} · ходов: ${run.turn} · побеждено: ${run.kills}`
      + (over !== 'dead' ? `\n💰 Добыча: **${g.coins}** ${COIN}${items ? ` · ${items}` : ''}` : '')
      + (rec ? `\n-# 🏆 Рекорд сервера: этаж ${rec.depth} (${rec.name})` : '');
  }
  e.setDescription(`${log}${tail}`);
  if (!over) e.setFooter({ text: `❤️ ${run.hp}/${run.maxHp} · 🗡️ ${run.atk} · 🛡️ ${run.def} · 🧪 ${run.potions} · 🔥 ${run.torch} · 🪙 ${run.loot.coins} · 🎒 ${run.loot.items.length}` });
  const rows = over ? [] : [
    new ActionRowBuilder().addComponents(btn('ar3:mv:l', '⬅️'), btn('ar3:mv:u', '⬆️'), btn('ar3:mv:d', '⬇️'), btn('ar3:mv:r', '➡️'), btn('ar3:potion', '🧪', String(run.potions), ButtonStyle.Success, !run.potions || run.hp >= run.maxHp)),
    new ActionRowBuilder().addComponents(
      btn('ar3:down', '⏬', 'Спуститься', ButtonStyle.Primary, run.map[I(run.px, run.py)] !== 2),
      btn('ar3:exit', '🏃', 'Выбраться', ButtonStyle.Danger),
      btn('ar3:help', '❓'),
    ),
  ];
  const payload = { embeds: [e], components: rows, files: [new AttachmentBuilder(renderDepths(run), { name: 'depths.png' })], allowedMentions: { parse: [] } };
  if (edit) payload.attachments = [];
  return payload;
}

function armIdle(run) {
  clearTimeout(run.idle);
  run.idle = setTimeout(() => {
    if (run.over) return;
    finish(run, 'idle');
    run.msg?.edit(view(run, true)).catch(() => {});
  }, __t.fast ? 60 : 10 * 60e3);
  run.idle.unref?.();
}

const HELP = '**🕳️ Как тут выжить**\n⬅️⬆️⬇️➡️ — шаг; шаг в монстра — удар (бывают криты).\n🧪 — зелье (+12 HP). ⏬ — спуститься по лестнице (стоя на ней).\n🏃 — выбраться наверх с добычей. Умрёшь — добыча останется внизу.\n🔥 Факел тратится на каждый ход; догорит — выберешься, растеряв половину.\nСундуки 📦, монеты 🪙, зелья 🧪, масло 🛢️. Ловушки 🪤 не видно, пока не наступишь.\nЧем глубже — тем злее монстры и богаче сундуки. На 5-м этаже ждёт Страж глубин.';

export async function onComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('ar3:')) return false;
  const [, action, a, b] = id.split(':');
  if (action === 'in') {
    if (it.user.id !== a) return eph(it, '🕳️ Трещина слишком узкая — пролезть может только тот, кто её нашёл.'), true;
    const c = kv.get(`ar3:crack:${a}`);
    if (!c || c.token !== b || c.until < Date.now()) return eph(it, '🕳️ Трещина осыпалась. Ищи новую.'), true;
    if (runs.has(a)) return eph(it, 'Ты уже внизу — сначала выберись.'), true;
    kv.set(`ar3:crack:${a}`, null);
    let run;
    try { run = newRun(a, me(it)); } catch (e) { warn(`Подземелье: ${e.message}`); return eph(it, 'Трещина осыпалась у тебя под ногами. Попробуй в другой раз.'), true; }
    runs.set(a, run);
    discover('u:3', a, { channel: it.channel });
    info(`🕳️ ${me(it)} спустился(лась) в подземелье`);
    await it.reply(view(run));
    const msg = await it.fetchReply?.().catch(() => null);
    run.msg = msg; run.msgId = msg?.id || null;
    armIdle(run);
    return true;
  }
  const run = runs.get(it.user.id);
  if (!run || (run.msgId && it.message?.id && it.message.id !== run.msgId)) {
    await eph(it, runs.has(it.user.id) ? 'Это старый спуск — твой текущий ниже в чате.' : '🕳️ Это не твоё подземелье.');
    return true;
  }
  if (action === 'help') return eph(it, HELP), true;
  if (action === 'mv') {
    const [dx, dy] = { l: [-1, 0], r: [1, 0], u: [0, -1], d: [0, 1] }[a] || [0, 0];
    move(run, dx, dy);
  } else if (action === 'potion') {
    if (!drink(run)) return eph(it, 'Зелий нет.'), true;
  } else if (action === 'down') {
    if (!descend(run)) return eph(it, 'Здесь нет лестницы.'), true;
  } else if (action === 'exit') {
    finish(run, 'exit');
  }
  if (!run.over) armIdle(run);
  await it.update(view(run, true)).catch((e) => warn(`Подземелье: ${e.message}`));
  return true;
}

/** Строка в системный промпт: последний спуск */
export function memoryPrompt() {
  const l = kv.get('ar3:last');
  if (!l || Date.now() - l.ts > 2 * 864e5) return '';
  const what = l.how === 'dead' ? `погиб(ла) на этаже ${l.depth}` : l.boss ? 'победил(а) Стража глубин на 5-м этаже' : `выбрался(лась) с этажа ${l.depth} с добычей`;
  return `\nНЕДАВНЕЕ (${fmtDate(l.ts)}): ${l.name} спускался(лась) в подземелье под шахтой и ${what}. Можешь упомянуть к месту.`;
}

export const __runs = runs;
export const __sim = { newRun, move, drink, descend };
export const __gen = genFloor;
