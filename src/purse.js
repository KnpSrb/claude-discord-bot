/**
 * 🟧 Кошелёк Клода — учёт. Сюда идут комиссии (рынок, пари, проценты по кредитам), доля проигрышей в казино,
 * выручка магазина, валентинки и хэллоуинские пакости. Тратит он их сам — см. treasury.js.
 * Из этого же кошелька банк выдаёт кредиты (bank.js): выдал — минус, вернули — плюс.
 * Модуль без зависимостей от экономики, чтобы его могли звать все (без циклических импортов).
 */
import { db, kv } from './db.js';
import { getSettings, updateSettings } from './settings.js';

db.exec(`
CREATE TABLE IF NOT EXISTS treasury_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, delta INTEGER, source TEXT, note TEXT, user_id TEXT);
CREATE INDEX IF NOT EXISTS idx_treasury_ts ON treasury_log(ts);
`);

export const purseCfg = () => ({
  enabled: true,
  casinoShare: 0.1, // какую долю проигранного в казино забирает Клод (остальное сгорает)
  shopShare: 1, // выручка магазина (кейсы и лавка идут целиком)
  spendRate: 0.5, // дневной бюджет трат — доля кошелька (раньше 0.3: Клод слишком копил)
  reserve: 50, // неприкосновенный запас
  tipMax: 50, // сколько максимум может подкинуть в разговоре
  gifts: true, selfShopping: true, collector: true, giveaways: true, jackpot: true,
  ...(getSettings().treasury || {}),
});

// разово (2026-11-21): Клод слишком копил — поднять долю трат и чаевые в уже сохранённых настройках
if (!kv.get('mig:spend05')) {
  const t = getSettings().treasury || {};
  if ((t.spendRate ?? 0.3) < 0.5 || (t.tipMax ?? 25) < 50) updateSettings({ treasury: { spendRate: Math.max(0.5, t.spendRate ?? 0), tipMax: Math.max(50, t.tipMax ?? 0) } });
  kv.set('mig:spend05', Date.now());
}

export const purse = () => Math.floor(kv.get('treasury') || 0);

/** Положить в кошелёк Клода. n может быть дробным (доля казино) — копится до целых */
export function toPurse(n, source, note = '', userId = null) {
  if (!(n > 0) || purseCfg().enabled === false) return 0;
  const raw = (kv.get('treasuryFrac') || 0) + n;
  const whole = Math.floor(raw);
  kv.set('treasuryFrac', raw - whole);
  if (!whole) return 0;
  kv.set('treasury', purse() + whole);
  db.prepare('INSERT INTO treasury_log (ts, delta, source, note, user_id) VALUES (?,?,?,?,?)').run(Date.now(), whole, source, note, userId);
  return whole;
}

/** Потратить из кошелька Клода. false — не хватает */
export function fromPurse(n, source, note = '', userId = null) {
  n = Math.floor(n);
  if (!(n > 0) || purse() < n) return false;
  kv.set('treasury', purse() - n);
  db.prepare('INSERT INTO treasury_log (ts, delta, source, note, user_id) VALUES (?,?,?,?,?)').run(Date.now(), -n, source, note, userId);
  return true;
}

/** Доходы и траты по источникам за период */
export function purseStats(days = 7) {
  const since = Date.now() - days * 864e5;
  const by = db.prepare('SELECT source, SUM(CASE WHEN delta > 0 THEN delta ELSE 0 END) AS inc, SUM(CASE WHEN delta < 0 THEN -delta ELSE 0 END) AS out, COUNT(*) AS n FROM treasury_log WHERE ts > ? GROUP BY source ORDER BY inc + out DESC').all(since);
  const recentSpend = db.prepare('SELECT * FROM treasury_log WHERE delta < 0 ORDER BY ts DESC LIMIT 8').all();
  const total = db.prepare('SELECT COALESCE(SUM(CASE WHEN delta > 0 THEN delta END),0) AS inc, COALESCE(SUM(CASE WHEN delta < 0 THEN -delta END),0) AS out FROM treasury_log').get();
  return { balance: purse(), days, income: by.filter((r) => r.inc > 0).map((r) => ({ source: r.source, v: r.inc })), spend: by.filter((r) => r.out > 0).map((r) => ({ source: r.source, v: r.out })), recentSpend, total };
}

/** Один раз при первом запуске: Клоду зачисляется то, что он заработал бы раньше (магазин, доля казино, комиссии) */
export function seedPurseFromHistory() {
  if (kv.get('treasurySeeded')) return 0;
  kv.set('treasurySeeded', Date.now());
  const q = (sql) => { try { return db.prepare(sql).get().s || 0; } catch { return 0; } };
  const c = purseCfg();
  const shop = q("SELECT COALESCE(SUM(-delta),0) AS s FROM coin_log WHERE reason LIKE 'магазин:%' OR reason IN ('печенька','цвет ника','валентинка') OR reason LIKE 'прожарка%'");
  const casino = q('SELECT COALESCE(SUM(MAX(bet - win, 0)),0) AS s FROM casino_log') * c.casinoShare;
  const fees = q('SELECT COALESCE(SUM(fee),0) AS s FROM market_sales');
  return toPurse(shop * c.shopShare + casino + fees, 'старт', 'заработанное до появления кошелька');
}
