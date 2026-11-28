// Полная проверка игровых автоматов: node scripts/check-casino.mjs
// 1) правила выплат на всех комбинациях, 2) точная отдача, 3) миллион прокрутов реальными функциями,
// 4) частоты символов против весов, 5) симуляция игровых сессий (можно ли уйти в плюс и в минус), 6) джекпот.
import {
  MACHINES, evaluate, exactRtp, spinReels, WHEEL, spinWheel, wheelRtp, COIN_MULT, flipCoin, JACKPOT, coinRtp, COIN_EDGE,
} from '../src/slots.js';
import { newShoe, handValue, dealerPlay, bjOutcome, minesMult, MINES, crashPoint, CRASH } from '../src/games3.js';

const N = Number(process.argv[2]) || 1_000_000;
let problems = 0;
const fail = (msg) => { problems++; console.log('  ❌ ' + msg); };
const pct = (x) => (x * 100).toFixed(2) + '%';

console.log(`\n=== 1. Правила выплат (все комбинации) ===`);
for (const [k, m] of Object.entries(MACHINES)) {
  let n = 0;
  for (const a of m.symbols) for (const b of m.symbols) for (const c of m.symbols) {
    n++;
    const ids = [a.id, b.id, c.id];
    const r = evaluate(k, ids);
    const uniq = new Set(ids).size;
    const pairSym = uniq === 2 ? m.symbols.find((s) => s.id === ids.find((x, i) => ids.indexOf(x) !== i)) : null;
    const want = uniq === 1 ? (a.m3 === 'JP' ? 'jackpot' : a.m3 < 0 ? 'bomb' : 'three') : uniq === 2 ? (pairSym.m2 < 0 ? 'bomb' : 'two') : 'none';
    if (r.kind !== want) fail(`${k} ${ids} → ${r.kind}, ожидалось ${want}`);
    if (r.kind === 'two' || (r.kind === 'bomb' && uniq === 2)) {
      const pairId = ids.find((x, i) => ids.indexOf(x) !== i);
      if (r.sym.id !== pairId) fail(`${k} ${ids}: пара засчитана не тому символу`);
    }
    if (Number.isNaN(r.mult) || (r.mult < 0) !== (r.kind === 'bomb')) fail(`${k} ${ids}: плохой множитель ${r.mult}`);
  }
  console.log(`  ✅ ${m.name}: ${n} комбинаций проверено`);
}

console.log(`\n=== 2–4. Отдача: точно vs ${N.toLocaleString('ru-RU')} реальных прокрутов ===`);
for (const [k, m] of Object.entries(MACHINES)) {
  const ex = exactRtp(k);
  const freq = Object.fromEntries(m.symbols.map((s) => [s.id, 0]));
  let paid = 0, wins = 0, profit = 0, jp = 0, pen = 0;
  for (let i = 0; i < N; i++) {
    const reels = spinReels(k);
    reels.forEach((id) => freq[id]++);
    const r = evaluate(k, reels);
    paid += r.mult;
    if (r.mult > 0 || r.kind === 'jackpot') wins++;
    if (r.mult > 1 || r.kind === 'jackpot') profit++;
    if (r.kind === 'jackpot') jp++;
    if (r.mult < 0) pen++;
  }
  const sim = paid / N;
  const W = m.symbols.reduce((a, s) => a + s.w, 0);
  const maxDev = Math.max(...m.symbols.map((s) => Math.abs(freq[s.id] / (3 * N) - s.w / W)));
  console.log(`  ${m.name}: точно ${pct(ex.rtp)} · симуляция ${pct(sim)} · выигрыш в ${pct(wins / N)} игр · в плюс ${pct(profit / N)} · штраф ${pct(pen / N)} (теор. ${pct(ex.pPenalty)})${ex.pJackpot ? ` · джекпот 1 из ${Math.round(1 / ex.pJackpot)} (выпало ${jp})` : ''} · откл. частот ${pct(maxDev)}`);
  if (Math.abs(sim - ex.rtp) > 0.01) fail(`${k}: симуляция расходится с теорией`);
  if (maxDev > 0.002) fail(`${k}: частоты символов не совпадают с весами`);
  if (ex.rtp >= 1) fail(`${k}: отдача ≥100% — экономика будет раздуваться`);
  if (ex.rtp < 0.85) fail(`${k}: отдача слишком низкая — будет неинтересно`);
}
{
  const ex = wheelRtp();
  const hits = new Array(WHEEL.length).fill(0);
  let paid = 0;
  for (let i = 0; i < N; i++) { const s = spinWheel(); hits[s]++; paid += WHEEL[s].m; }
  const W = WHEEL.reduce((a, s) => a + s.w, 0);
  const maxDev = Math.max(...WHEEL.map((s, i) => Math.abs(hits[i] / N - s.w / W)));
  console.log(`  🎡 Колесо: точно ${pct(ex.rtp)} · симуляция ${pct(paid / N)} · в плюс ${pct(ex.pProfit)} · штраф ${pct(ex.pPenalty)} · ×10 выпало ${hits[WHEEL.findIndex((s) => s.m === 10)]} раз · откл. ${pct(maxDev)}`);
  if (Math.abs(paid / N - ex.rtp) > 0.01 || maxDev > 0.002) fail('колесо: расхождение');
}
{
  let heads = 0, edge = 0;
  for (let i = 0; i < N; i++) { const s = flipCoin(); if (s === 'heads') heads++; if (s === 'edge') edge++; }
  const tails = N - heads - edge;
  console.log(`  🪙 Монетка: орлов ${pct(heads / N)} · решек ${pct(tails / N)} · на ребро ${pct(edge / N)} (теор. ${pct(COIN_EDGE / 1000)}) · отдача ${pct(coinRtp().rtp)}`);
  if (Math.abs(heads - tails) / N > 0.004 || Math.abs(edge / N - COIN_EDGE / 1000) > 0.002) fail('монетка нечестная');
}

console.log('\n=== 5. Игровые сессии: 2000 игроков × 40 игр по 10, старт 400 ===');
const games = {
  ...Object.fromEntries(Object.keys(MACHINES).map((k) => [k, () => { const r = evaluate(k, spinReels(k)); return r.kind === 'jackpot' ? 50 : r.mult; }])),
  wheel: () => WHEEL[spinWheel()].m,
  coinflip: () => { const s = flipCoin(); return s === 'edge' ? -1 : s === 'heads' ? COIN_MULT : 0; },
};
for (const [g, play] of Object.entries(games)) {
  const finals = [];
  for (let p = 0; p < 2000; p++) {
    let bal = 400;
    for (let i = 0; i < 40 && bal >= 10; i++) {
      bal -= 10;
      const w = Math.round(10 * play());
      bal = w < 0 ? bal - Math.min(-w, bal) : bal + w; // штраф — не больше, чем есть
      if (bal < 0) { fail(`${g}: баланс ушёл ниже нуля`); bal = 0; }
    }
    finals.push(bal - 400);
  }
  finals.sort((a, b) => a - b);
  const plus = finals.filter((x) => x > 0).length / finals.length, minus = finals.filter((x) => x < 0).length / finals.length;
  console.log(`  ${g.padEnd(9)} в плюсе ${pct(plus).padStart(7)} · в минусе ${pct(minus).padStart(7)} · медиана ${String(finals[1000]).padStart(5)} · худший ${finals[0]} · лучший +${finals.at(-1)}`);
  if (plus < 0.05) fail(`${g}: почти невозможно уйти в плюс`);
  if (minus < 0.3) fail(`${g}: почти невозможно проиграть — экономика сломается`);
}

console.log(`\n=== 6. Джекпот «Фруктов» на длинной дистанции (${JACKPOT.share * 100}% ставок в банк, старт ${JACKPOT.seed}) ===`);
{
  let pool = JACKPOT.seed, bets = 0, paid = 0, hits = 0;
  const seedOut = JACKPOT.seed;
  for (let i = 0; i < N; i++) {
    bets += 10; pool += 10 * JACKPOT.share;
    const r = evaluate('fruits', spinReels('fruits'));
    if (r.kind === 'jackpot') { paid += Math.floor(pool); pool = seedOut; hits++; } else paid += 10 * r.mult;
  }
  console.log(`  итоговая отдача с джекпотом: ${pct(paid / bets)} · джекпотов: ${hits}`);
  if (paid / bets >= 0.97) fail('с джекпотом отдача слишком высокая (≥97%) — монеты будут раздуваться');
}

console.log('\n=== 7. Блэкджек (2 колоды, дилер до 17, BJ 3:2) ===');
{
  const R = Math.min(N, 400_000);
  // базовая стратегия (упрощённая, без сплита) и «наивная» — добирать до 17
  const basic = (p, up) => {
    const { total, soft } = handValue(p);
    const u = up === 'A' ? 11 : ['J', 'Q', 'K'].includes(up) ? 10 : Number(up);
    if (p.length === 2 && !soft && (total === 11 || (total === 10 && u < 10) || (total === 9 && u >= 3 && u <= 6))) return 'double';
    if (soft) return total >= 19 || (total === 18 && u <= 8) ? 'stand' : 'hit';
    if (total >= 17) return 'stand';
    if (total >= 13) return u <= 6 ? 'stand' : 'hit';
    if (total === 12) return u >= 4 && u <= 6 ? 'stand' : 'hit';
    return 'hit';
  };
  const naive = (p) => (handValue(p).total < 17 ? 'hit' : 'stand');
  for (const [label, strat] of [['базовая стратегия', basic], ['«добираю до 17»', naive]]) {
    let bets = 0, paid = 0, wins = 0;
    for (let i = 0; i < R; i++) {
      const shoe = newShoe();
      const p = [shoe.pop(), shoe.pop()], d = [shoe.pop(), shoe.pop()];
      let bet = 1;
      const bj = handValue(p).total === 21 || handValue(d).total === 21;
      while (!bj && handValue(p).total < 21) {
        const a = strat(p, d[0].slice(0, -1));
        if (a === 'stand') break;
        p.push(shoe.pop());
        if (a === 'double') { bet = 2; break; }
      }
      if (!bj) dealerPlay(d, shoe);
      const o = bjOutcome(p, d);
      bets += bet; paid += bet * o.mult; if (o.mult > 1) wins++;
    }
    console.log(`  ${label}: отдача ${pct(paid / bets)} · выигрышей ${pct(wins / R)} (${R.toLocaleString('ru-RU')} раздач)`);
    if (paid / bets >= 1.01 || paid / bets < 0.85) fail(`блэкджек (${label}): отдача вне 85–101%`);
  }
}

console.log('\n=== 8. Мины (24 клетки, множитель = честный шанс × 0.95) ===');
{
  const R = Math.min(N, 300_000);
  for (const bombs of [1, 3, 5, 10]) {
    const parts = [];
    for (const target of [1, 3, 6]) {
      if (target > MINES.cells - bombs) continue;
      let paid = 0, bet = 100, wins = 0;
      for (let i = 0; i < R; i++) {
        const cells = [...Array(MINES.cells).keys()];
        for (let j = cells.length - 1; j > 0; j--) { const k = Math.floor(Math.random() * (j + 1)); [cells[j], cells[k]] = [cells[k], cells[j]]; }
        const mines = new Set(cells.slice(0, bombs));
        // игрок открывает клетки по порядку 0,1,2… — бомбы расставлены случайно, порядок не важен
        let k = 0, boom = false;
        for (let c = 0; k < target; c++) { if (mines.has(c)) { boom = true; break; } k++; }
        if (!boom) { paid += Math.floor(bet * minesMult(bombs, k)); wins++; }
      }
      parts.push(`до ${target} кл.: ${pct(paid / (R * 100))} (успех ${pct(wins / R)})`);
      // точная отдача по формуле + допуск по случайности: при редком выигрыше с большим множителем разброс большой
      let p = 1;
      for (let i = 0; i < target; i++) p *= (MINES.cells - bombs - i) / (MINES.cells - i);
      const m = minesMult(bombs, target), exact = p * Math.floor(100 * m) / 100;
      const tol = Math.max(0.02, 4 * m * Math.sqrt(p * (1 - p) / R));
      if (Math.abs(exact - MINES.edge) > 0.01) fail(`мины ${bombs}б/${target}кл: точная отдача ${pct(exact)} далеко от ${pct(MINES.edge)}`);
      if (Math.abs(paid / (R * 100) - exact) > tol) fail(`мины ${bombs}б/${target}кл: симуляция ${pct(paid / (R * 100))} далеко от точной ${pct(exact)} (допуск ±${pct(tol)})`);
    }
    console.log(`  ${bombs} бомб(ы): ${parts.join(' · ')} · максимум ×${minesMult(bombs, MINES.cells - bombs)}`);
    if (minesMult(bombs, MINES.cells - bombs) > MINES.cap) fail(`мины: множитель выше потолка ×${MINES.cap}`);
  }
}

console.log(`\n=== 9. Краш (взрыв с шансом ${pct(CRASH.edge)} сразу, потолок ×${CRASH.max}) ===`);
{
  const pts = Array.from({ length: N }, () => crashPoint());
  const instant = pts.filter((x) => x <= 1).length / N;
  const parts = [];
  for (const target of [1.2, 1.5, 2, 3, 5, 10, 25]) {
    let paid = 0;
    for (const cp of pts) if (cp > target) paid += Math.floor(100 * target);
    const rtp = paid / (N * 100);
    parts.push(`×${target}: ${pct(rtp)}`);
    const tol = Math.max(0.02, 4 * Math.sqrt(((1 - CRASH.edge) * target) / N)); // шум растёт с целью
    if (Math.abs(rtp - (1 - CRASH.edge)) > tol) fail(`краш: цель ×${target} даёт ${pct(rtp)}`);
  }
  const sorted = [...pts].sort((a, b) => a - b);
  console.log(`  взрыв сразу: ${pct(instant)} · медиана ×${sorted[N >> 1]} · дошли до ×10: ${pct(pts.filter((x) => x >= 10).length / N)}`);
  console.log(`  отдача при выводе на ${parts.join(' · ')}`);
}

console.log(problems ? `\n❌ Найдено проблем: ${problems}` : '\n✅ Все проверки пройдены');
process.exit(problems ? 1 : 0);
