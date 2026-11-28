/**
 * Подробная статистика экономики для панели: всё про монеты, магазин, казино и лотерею.
 */
import { db, getUser } from './db.js';
import { getSettings } from './settings.js';
import { local, tz } from './time.js';
import { economyStats, casinoStats, categoryOf, gini, jackpot, currentLottery } from './casino.js';
import { SHOP } from './economy.js';
import { bankStats } from './bank.js';
import { fishingStats } from './fishing.js';
import { itemDef } from './items.js';
import { treasuryPanel } from './treasury.js';
import { inventoryStats } from './inventory.js';
import { caseStats } from './cases.js';
import { arcanaPanel } from './arcana/index.js';

const nameOf = (id) => (id === 'claude' ? 'Клод' : getUser(id)?.display_name || id);
const dayFmt = () => new Intl.DateTimeFormat('en-CA', { timeZone: tz() });

export function economyReport(days = 30) {
  const since = Date.now() - days * 864e5;
  const df = dayFmt();

  // кошельки и всё по людям
  const people = db.prepare(`SELECT w.user_id, w.coins, w.earned, w.streak, w.last_daily, u.display_name, u.avatar_url
    FROM wallet w JOIN users u ON u.id = w.user_id WHERE u.id NOT LIKE 'panel-%' ORDER BY w.coins DESC`).all();
  const spentBy = Object.fromEntries(db.prepare('SELECT user_id, SUM(-delta) AS s FROM coin_log WHERE delta < 0 GROUP BY user_id').all().map((r) => [r.user_id, r.s]));
  const catBy = {};
  for (const r of db.prepare(`SELECT user_id, ${categoryOf} AS k, SUM(delta) AS net FROM coin_log GROUP BY user_id, k`).all()) (catBy[r.user_id] ||= {})[r.k] = r.net;
  const casinoBy = Object.fromEntries(db.prepare(`SELECT user_id, COUNT(*) AS plays, SUM(bet) AS bets, SUM(win) AS wins, MAX(win - bet) AS best, MIN(win - bet) AS worst
    FROM casino_log GROUP BY user_id`).all().map((r) => [r.user_id, r]));
  const lottoBy = Object.fromEntries(db.prepare('SELECT winner, COUNT(*) AS n, SUM(prize) AS s FROM lottery_history GROUP BY winner').all().map((r) => [r.winner, r]));
  const supply = people.reduce((a, p) => a + p.coins, 0) || 1;
  const users = people.map((p) => ({
    id: p.user_id, name: p.display_name, avatar: p.avatar_url, coins: p.coins, earned: p.earned, spent: spentBy[p.user_id] || 0,
    share: p.coins / supply, streak: p.streak, lastDaily: p.last_daily, cats: catBy[p.user_id] || {},
    casino: casinoBy[p.user_id] ? { ...casinoBy[p.user_id], net: casinoBy[p.user_id].wins - casinoBy[p.user_id].bets } : null,
    lottery: lottoBy[p.user_id] || null,
  }));

  // потоки по дням и категориям
  const flowRows = db.prepare(`SELECT ts, delta, ${categoryOf} AS k FROM coin_log WHERE ts >= ?`).all(since);
  const daysList = [];
  for (let i = days - 1; i >= 0; i--) daysList.push(df.format(new Date(Date.now() - i * 864e5)));
  const daily = Object.fromEntries(daysList.map((d) => [d, { inn: 0, out: 0, cats: {} }]));
  const cats = {};
  for (const r of flowRows) {
    const d = daily[df.format(new Date(r.ts))];
    if (!d) continue;
    if (r.delta > 0) d.inn += r.delta; else d.out -= r.delta;
    d.cats[r.k] = (d.cats[r.k] || 0) + r.delta;
    const c = (cats[r.k] ||= { inn: 0, out: 0, n: 0 });
    if (r.delta > 0) c.inn += r.delta; else c.out -= r.delta;
    c.n++;
  }

  // распределение богатства
  const buckets = [[0, 29, '0–29'], [30, 99, '30–99'], [100, 299, '100–299'], [300, 999, '300–999'], [1000, Infinity, '1000+']]
    .map(([a, b, label]) => ({ label, n: people.filter((p) => p.coins >= a && p.coins <= b).length }));
  // доли: сколько монет у топ-1, топ-20%, нижних 50%
  const sorted = people.map((p) => p.coins).sort((a, b) => b - a);
  const top20 = sorted.slice(0, Math.max(1, Math.ceil(sorted.length * 0.2))).reduce((a, b) => a + b, 0) / supply;
  const bottom50 = sorted.slice(Math.floor(sorted.length / 2)).reduce((a, b) => a + b, 0) / supply;

  // магазин
  const shop = db.prepare(`SELECT reason, COUNT(*) AS n, SUM(-delta) AS s FROM coin_log WHERE delta < 0 AND
    (reason LIKE 'магазин%' OR reason IN ('печенька','цвет ника') OR reason LIKE 'прожарка%') GROUP BY reason`).all();
  const shopAgg = {};
  for (const r of shop) {
    const key = r.reason.startsWith('магазин: ') ? r.reason.slice(9) : r.reason.startsWith('прожарка') ? 'roast' : r.reason === 'печенька' ? 'cookie' : r.reason === 'цвет ника' ? 'color' : r.reason;
    const a = (shopAgg[key] ||= { item: SHOP[key]?.name || key, n: 0, s: 0 });
    a.n += r.n; a.s += r.s;
  }

  // казино
  const casino = casinoStats();
  const recentPlays = db.prepare('SELECT * FROM casino_log ORDER BY id DESC LIMIT 40').all().map((r) => ({ ...r, name: nameOf(r.user_id) }));
  const bigWins = db.prepare('SELECT * FROM casino_log WHERE win > bet ORDER BY (win - bet) DESC LIMIT 10').all().map((r) => ({ ...r, name: nameOf(r.user_id) }));
  const casinoDaily = Object.fromEntries(daysList.map((d) => [d, { bets: 0, wins: 0, plays: 0 }]));
  for (const r of db.prepare('SELECT ts, bet, win FROM casino_log WHERE ts >= ?').all(since)) {
    const d = casinoDaily[df.format(new Date(r.ts))];
    if (d) { d.bets += r.bet; d.wins += r.win; d.plays++; }
  }

  // лотерея
  const lotteryHistory = db.prepare('SELECT * FROM lottery_history ORDER BY ts DESC LIMIT 30').all().map((r) => ({ ...r, name: nameOf(r.winner) }));
  const cur = currentLottery();

  // последние операции
  const recent = db.prepare("SELECT * FROM coin_log WHERE reason != 'сообщения' ORDER BY id DESC LIMIT 80").all().map((r) => ({ ...r, name: nameOf(r.user_id) }));

  // история массы монет: снимки + сейчас
  const snapshots = db.prepare('SELECT * FROM econ_snapshot ORDER BY day').all();
  const now = economyStats(days);

  return {
    days, now, snapshots, daily, cats, users, buckets, top20, bottom50, gini: gini(people.map((p) => p.coins)),
    shop: Object.values(shopAgg).sort((a, b) => b.s - a.s),
    casino, recentPlays, bigWins, casinoDaily, jackpot: jackpot(),
    lottery: { current: { draw: cur.key, pot: cur.pot, players: cur.rows.map((r) => ({ name: nameOf(r.user_id), tickets: r.tickets })) }, history: lotteryHistory },
    recent,
    finance: (() => {
      const b = bankStats(), f = fishingStats();
      const topDep = db.prepare('SELECT user_id, deposit FROM bank WHERE deposit > 0 ORDER BY deposit DESC LIMIT 5').all().map((r) => ({ name: nameOf(r.user_id), v: r.deposit }));
      const debtors = db.prepare('SELECT user_id, loan, loan_due FROM bank WHERE loan > 0 ORDER BY loan DESC').all().map((r) => ({ name: nameOf(r.user_id), v: r.loan, due: r.loan_due, overdue: r.loan_due < Date.now() }));
      const sales = db.prepare('SELECT * FROM market_sales ORDER BY ts DESC LIMIT 10').all().map((s) => ({ seller: nameOf(s.seller), buyer: nameOf(s.buyer), item: itemDef(s.item)?.ru || s.item, em: itemDef(s.item)?.em || '', price: s.price, ts: s.ts }));
      const bets = db.prepare("SELECT * FROM bets WHERE status IN ('pending','active') OR done_ts > ? ORDER BY ts DESC LIMIT 10").all(since).map((x) => ({ a: nameOf(x.a), b: nameOf(x.b), amount: x.amount, topic: x.topic, status: x.status, winner: x.winner ? nameOf(x.winner) : null }));
      const fishTop = db.prepare("SELECT user_id, COUNT(*) AS kinds, SUM(n) AS n FROM fish_seen WHERE item != 'chest' GROUP BY user_id ORDER BY kinds DESC, n DESC LIMIT 5").all().map((r) => ({ name: nameOf(r.user_id), kinds: r.kinds, n: r.n }));
      return { bank: b, fishing: f, topDep, debtors, sales, bets, fishTop, claude: treasuryPanel(), inv: { ...inventoryStats(), cases: caseStats() }, secrets: arcanaPanel() };
    })(),
    settings: { economy: getSettings().economy, casino: getSettings().casino },
    today: local().key,
  };
}
