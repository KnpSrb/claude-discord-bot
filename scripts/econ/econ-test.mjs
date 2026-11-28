// Тест экономики: проверки, симуляции крипты и банков, разбор «что не так» и данные для графика.
// node scripts/econ/econ-test.mjs <папка>  →  <папка>/econ-data.json (график — econ-chart.py). Еженедельный отчёт — src/econreport.js
import fs from 'node:fs';
const R = new URL('../../src/', import.meta.url).href;
const { db, kv } = await import(R + 'db.js');
const E = await import(R + 'econstats.js');
const X = await import(R + 'exchange.js');
const B = await import(R + 'bank.js');
const { purse } = await import(R + 'purse.js');
const { local } = await import(R + 'time.js');
const OUT = process.argv[2];

const checks = [];
const check = (group, name, status, detail) => checks.push({ group, name, status, detail });
const now = Date.now(), DAY = 864e5;
const dayKey = (ts) => local(ts).key;

/* ---------- 1. целостность ---------- */
const wallets = db.prepare("SELECT user_id, coins FROM wallet WHERE user_id != 'claude'").all();
const neg = wallets.filter((w) => w.coins < 0);
check('Кошельки', 'нет отрицательных балансов', neg.length ? 'fail' : 'ok', neg.length ? `${neg.length} в минусе` : `${wallets.length} кошельков`);
const logSum = new Map(db.prepare("SELECT user_id, SUM(delta) s FROM coin_log GROUP BY user_id").all().map((r) => [r.user_id, r.s]));
const mism = wallets.filter((w) => Math.abs((logSum.get(w.user_id) || 0) - w.coins) > 0);
check('Кошельки', 'журнал монет сходится с балансами', mism.length ? 'warn' : 'ok', mism.length ? `не сходится у ${mism.length} из ${wallets.length} (стартовый капитал до журнала)` : 'всё сходится');
const bank = db.prepare('SELECT * FROM bank').all();
const badBank = bank.filter((a) => a.deposit < 0 || a.loan < 0);
check('Банк', 'вклады и кредиты не отрицательные', badBank.length ? 'fail' : 'ok', `${bank.filter((a) => a.deposit > 0).length} вкладов, ${bank.filter((a) => a.loan > 0).length} кредитов`);
const overdue = bank.filter((a) => a.loan > 0 && a.loan_due && a.loan_due < now);
check('Банк', 'просроченные кредиты', overdue.length ? 'warn' : 'ok', overdue.length ? `${overdue.length} просрочено` : 'нет');
const cards = db.prepare('SELECT * FROM cards WHERE closed IS NULL OR closed = 0').all();
check('Банк', 'долги по картам не отрицательные', cards.some((c) => c.debt < 0) ? 'fail' : 'ok', `${cards.length} карт`);
const P = purse();
const tSum = db.prepare('SELECT SUM(delta) s FROM treasury_log').get().s || 0;
check('Кошелёк Клода', 'баланс не отрицательный', P >= 0 ? 'ok' : 'fail', `${P} монет`);
check('Кошелёк Клода', 'журнал сходится с балансом', Math.abs(tSum - P) <= 1 ? 'ok' : 'warn', `журнал ${tSum}, баланс ${P}`);
const prices = Object.fromEntries(Object.keys(X.COINS).map((id) => [id, X.price(id)]));
check('Крипта', 'все курсы положительные', Object.values(prices).every((p) => p > 0) ? 'ok' : 'fail', Object.entries(prices).map(([k, v]) => `${k} ${X.fmtP(v)}`).join(', '));
check('Крипта', 'стейблкоин ICE около 1', Math.abs(prices.ICE - 1) < 0.1 ? 'ok' : 'warn', `ICE = ${prices.ICE.toFixed(3)}`);
const holds = db.prepare('SELECT * FROM cx_hold').all();
check('Крипта', 'нет отрицательных остатков', holds.every((h) => h.qty >= 0) ? 'ok' : 'fail', `${holds.filter((h) => h.qty > 1e-9).length} позиций`);

/* ---------- 2. деньги во времени ---------- */
const supplyNow = wallets.reduce((s, w) => s + w.coins, 0);
const logRows = db.prepare("SELECT ts, delta FROM coin_log WHERE user_id != 'claude' ORDER BY ts").all();
const tRows = db.prepare('SELECT ts, delta FROM treasury_log ORDER BY ts').all();
const first = Math.min(logRows[0]?.ts ?? now, tRows[0]?.ts ?? now);
const series = [];
for (let t = first - (first % DAY) + DAY; t <= now + DAY; t += DAY) {
  const end = Math.min(t, now);
  const after = logRows.filter((r) => r.ts > end).reduce((s, r) => s + r.delta, 0);
  const tAfter = tRows.filter((r) => r.ts > end).reduce((s, r) => s + r.delta, 0);
  series.push({ ts: end, day: dayKey(end - 1), wallets: supplyNow - after, purse: P - tAfter });
}
const week = series.slice(-8);
const perDay = week.length > 1 ? (week.at(-1).wallets - week[0].wallets) / (week.length - 1) : 0;
const proj = Array.from({ length: 31 }, (_, i) => ({ ts: now + i * DAY, wallets: Math.max(0, supplyNow + perDay * i) }));
const deposits = bank.reduce((s, a) => s + (a.deposit || 0), 0), loans = bank.reduce((s, a) => s + (a.loan || 0), 0);
const cryptoValue = holds.reduce((s, h) => s + h.qty * (prices[h.coin] || 0), 0);
check('Деньги', 'рост денег в кошельках за неделю', Math.abs(perDay) < supplyNow * 0.1 ? 'ok' : 'warn', `${perDay >= 0 ? '+' : ''}${perDay.toFixed(0)} монет в день при ${supplyNow} в обороте`);

/* ---------- 3. потоки за 30 дней ---------- */
const rep = E.economyReport(30);
const flows = rep.now.flows.map((f) => ({ k: f.k, inn: f.inn, out: f.out, net: f.inn - f.out }));

/* ---------- 4. казино: теория, симуляция, реальность ---------- */
const sim = fs.existsSync(OUT + '/casino-sim.json') ? JSON.parse(fs.readFileSync(OUT + '/casino-sim.json', 'utf8')) : {};
const casino = rep.casino.map((c) => ({ game: c.game, name: c.name.replace(/^\S+\s/, ''), theory: c.rtp, sim: sim[c.game] ?? null, real: c.realRtp ?? null, plays: c.plays || 0 }));
for (const c of casino) check('Казино', `${c.name}: отдача меньше 100%`, (c.sim ?? c.theory) < 1 ? 'ok' : 'fail', `теория ${(c.theory * 100).toFixed(1)}%${c.sim ? `, симуляция ${(c.sim * 100).toFixed(1)}%` : ''}`);

/* ---------- 5. крипта: история и 300 сценариев на 30 дней ---------- */
const { NEWS, STEP } = X.__t;
const st = kv.get('cx:state');
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const crypto = {};
for (const [id, C] of Object.entries(X.COINS)) {
  const hist = db.prepare('SELECT ts, p FROM cx_price WHERE coin = ? ORDER BY ts').all(id).filter((r, i, a) => i % 12 === 0 || i === a.length - 1);
  const N = 300, STEPS = Math.round(30 * DAY / STEP), perD = Math.round(DAY / STEP);
  const daily = Array.from({ length: 31 }, () => []);
  let minEver = Infinity, rug = 0;
  for (let n = 0; n < N; n++) {
    let lp = st.c[id].lp, la = st.c[id].la, rugged = false;
    daily[0].push(Math.exp(lp));
    for (let s = 1; s <= STEPS; s++) {
      la += C.drift + C.avol * gauss();
      lp += C.rev * (la - lp) + C.vol * gauss();
      if (Math.random() < C.ev) {
        let r = Math.random(), e = NEWS[id][0];
        for (const it of NEWS[id]) { if (r < it.p) { e = it; break; } r -= it.p; }
        const k = e.k[0] + Math.random() * (e.k[1] - e.k[0]);
        lp += Math.log(1 + k);
        if (k < -0.4) { la += Math.log(1 + k) * 0.7; rugged = true; }
      }
      lp = Math.max(Math.log(0.001), lp);
      minEver = Math.min(minEver, Math.exp(lp) / C.base);
      if (s % perD === 0) daily[s / perD].push(Math.exp(lp));
    }
    if (rugged) rug++;
  }
  const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const fan = daily.map((a, d) => ({ d, p5: q(a, 0.05), p25: q(a, 0.25), p50: q(a, 0.5), p75: q(a, 0.75), p95: q(a, 0.95) }));
  crypto[id] = { name: C.name, base: C.base, now: prices[id], hist, fan, rugShare: rug / N, minEver };
  const end = fan[30];
  const ok = C.stable ? end.p5 > 0.85 && end.p95 < 1.15 : end.p50 > C.base * 0.3 && end.p50 < C.base * 3;
  check('Крипта', `${C.name}: через 30 дней без обвала и улёта`, ok ? 'ok' : 'warn',
    `медиана ${X.fmtP(end.p50)} (сейчас ${X.fmtP(prices[id])}), 90% сценариев ${X.fmtP(end.p5)}–${X.fmtP(end.p95)}${NEWS[id].some((x) => x.k[1] < -0.4) ? `, раг-пулл в ${(rug / N * 100).toFixed(0)}% сценариев` : ''}`);
}

/* ---------- 6. банки: вклад 1000 на 30 дней ---------- */
const keyMul = B.keyRate() / 0.01;
const bankSim = [];
for (const [id, b] of Object.entries(B.BANKS)) {
  const t = { ...B.bankCfg(), ...b.terms };
  const runs = [];
  for (let n = 0; n < 2000; n++) {
    let v = 1000;
    for (let d = 0; d < 30; d++) {
      let r = id === 'fortune' ? (Math.floor(Math.random() * 15) - 4) / 200 : typeof t.rate === 'function' ? t.rate() : t.rate;
      if (b.keyLinked) r *= keyMul;
      if (t.purrFrom && v >= t.purrFrom) r += t.purr * (b.keyLinked ? keyMul : 1);
      v += Math.min(v, t.depositCap) * r;
      if (t.upkeep) v -= t.upkeep;
      if (t.raidChance && Math.random() < t.raidChance) v -= v * t.raidCut;
    }
    runs.push(v);
  }
  runs.sort((a, c) => a - c);
  bankSim.push({ id, name: b.name.replace(/^.*«|».*$/g, '').replace(/^Банк /, ''), emoji: b.emoji, p5: runs[100], p50: runs[1000], p95: runs[1900], random: id === 'fortune' || id === 'pirate' });
}
const interestPerDay = bank.reduce((s, a) => {
  const b = B.BANKS[a.bank_id] || B.BANKS.claude, t = { ...B.bankCfg(), ...b.terms };
  let r = id => 0; r = typeof t.rate === 'function' ? 0.015 : t.rate;
  if (b.keyLinked) r *= keyMul;
  return s + Math.min(a.deposit || 0, t.depositCap) * r;
}, 0);
const best = bankSim.filter((b) => !b.random).sort((a, c) => c.p50 - a.p50)[0];
check('Банк', 'проценты по вкладам не печатают деньги быстрее заработка', interestPerDay < Math.max(30, supplyNow * 0.05) ? 'ok' : 'warn',
  `вклады ${deposits} → ~${interestPerDay.toFixed(0)} монет процентов в день; лучший вклад «${best.name}» 1000 → ${best.p50.toFixed(0)} за 30 дней`);

/* ---------- 7. разбор: что не так и что делать ---------- */
const NOT_EMISSION = new Set(['банк', 'переводы']); // перекладывание денег, а не печать/сжигание
const wk = E.economyReport(7);
const wIn = wk.now.flows.filter((x) => !NOT_EMISSION.has(x.k)).reduce((a, x) => a + x.inn, 0);
const wOut = wk.now.flows.filter((x) => !NOT_EMISSION.has(x.k)).reduce((a, x) => a + x.out, 0);
const named = (x) => !NOT_EMISSION.has(x.k) && x.k !== 'прочее';
const topSrc = [...wk.now.flows].filter(named).sort((a, b) => b.inn - a.inn)[0];
const topSink = [...wk.now.flows].filter(named).sort((a, b) => b.out - a.out)[0];
const total = supplyNow + deposits;
const ago7 = series.length > 7 ? series[series.length - 8] : series[0];
const deps7 = deposits; // истории вкладов нет — считаем их неизменными
const total7 = (ago7?.wallets ?? supplyNow) + deps7;
const growth7 = total7 > 0 ? total / total7 - 1 : 0;
const problems = [];
const prob = (level, title, detail, fix) => problems.push({ level, title, detail, fix });
if (growth7 > 0.15) prob('bad', 'Деньги печатаются слишком быстро', `за неделю денег стало больше на ${(growth7 * 100).toFixed(0)}%`, 'снизить проценты по вкладам и /daily, поднять цены в магазине');
else if (growth7 > 0.05) prob('warn', 'Заметная инфляция', `+${(growth7 * 100).toFixed(0)}% денег за неделю`, 'следить; если продолжится — урезать главный источник монет');
if (wOut > 0 && wIn / wOut > 1.5) prob(wIn / wOut > 2.5 ? 'bad' : 'warn', 'Монеты приходят быстрее, чем сгорают', `за неделю пришло ${wIn}, сгорело ${wOut} (в ${(wIn / wOut).toFixed(1)} раза больше)`, 'добавить стоки: дорогие товары, налоги, ставки с комиссией');
if (wIn > 0 && interestPerDay * 7 > wIn * 0.25) prob('bad', 'Вклады — печатный станок', `проценты дают ~${interestPerDay.toFixed(0)} монет в день — ${Math.round(interestPerDay * 7 / wIn * 100)}% всего прихода`, 'снизить ставки вкладов в 3–5 раз или ограничить сумму с процентами');
else if (deposits > 0) prob('info', 'Вклады', `${deposits} монет на вкладах, проценты ~${interestPerDay.toFixed(0)} в день`, '');
for (const c of casino) if (c.real != null && c.plays >= 100 && c.real > 1) prob('bad', `Казино: «${c.name}» отдаёт больше 100%`, `реально ${(c.real * 100).toFixed(0)}% за ${c.plays} игр`, 'проверить выплаты этой игры');
for (const [id, c] of Object.entries(crypto)) {
  const end = c.fan.at(-1).p50 / c.now;
  if (!X.COINS[id].stable && end < 0.3) prob('bad', `Крипта: ${c.name} падает к нулю`, `через 30 дней медиана ${X.fmtP(c.fan.at(-1).p50)} (сейчас ${X.fmtP(c.now)})${c.rugShare > 0.5 ? `, раг-пулл в ${Math.round(c.rugShare * 100)}% сценариев` : ''}`, 'сделать так, чтобы монета восстанавливалась после обвалов');
  else if (end > 1.6) prob('warn', `Крипта: ${c.name} растёт слишком быстро`, `медиана через 30 дней ×${end.toFixed(2)}`, 'держатели получают монеты из воздуха — уменьшить рост');
}
if (rep.now.gini > 0.6) prob('warn', 'Сильное неравенство', `индекс Джини ${rep.now.gini.toFixed(2)}`, 'бонусы новичкам и тем, у кого мало денег');
if (rep.now.broke >= Math.max(3, wallets.length / 2)) prob('warn', 'Много людей почти без денег', `${rep.now.broke} из ${wallets.length}`, 'им сложно играть — поддержка через /daily для бедных');
if (P < 100) prob('warn', 'Кошелёк Клода почти пуст', `${P} монет`, 'Клоду нечем платить призы и подарки');
else if (P > total * 2) prob('warn', 'Клод копит слишком много', `${P} монет — больше, чем у всех игроков`, 'поднять долю трат Клода');
if (topSrc && wIn > 0 && topSrc.inn / wIn > 0.5) prob('info', `Главный источник монет — «${topSrc.k}»`, `${Math.round(topSrc.inn / wIn * 100)}% всего прихода за неделю`, '');
const summary = { total, growth7, wIn, wOut, topSrc: topSrc?.k, topSink: topSink?.k, interestPerDay, holders: holds.filter((h) => h.qty > 1e-9).length };

fs.writeFileSync(OUT + '/econ-data.json', JSON.stringify({
  problems, summary,
  now, tiles: { supply: supplyNow, deposits, loans, purse: P, cryptoValue: Math.round(cryptoValue), gini: rep.now.gini, broke: rep.now.broke, wallets: wallets.length, keyRate: B.keyRate(), jackpot: rep.now.jackpot, perDay },
  series, proj, flows, casino, crypto, bankSim, checks, purseIncome: rep.finance?.claude?.income || [], purseSpend: rep.finance?.claude?.spend || [],
}));
const by = (s) => checks.filter((c) => c.status === s).length;
console.log(`проверок: ${checks.length} · ок ${by('ok')} · внимание ${by('warn')} · ошибки ${by('fail')}`);
for (const c of checks) console.log(`${c.status === 'ok' ? '✓' : c.status === 'warn' ? '!' : '✗'} [${c.group}] ${c.name} — ${c.detail}`);
process.exit(0);
