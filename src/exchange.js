/**
 * 💱 Криптобиржа Клода — внутриигровая крипта за пиксель-монеты. Работает круглосуточно, как настоящая.
 *  Монеты: 🟧 CLC Клодкоин (основная), 🐶 PXD ПиксельДог (мем-коин: пампы и раг-пуллы), 🐟 FSH Рыбкоин,
 *          🧊 ICE АйсДоллар (стейблкоин ≈ 1 монета), 🐱 MEOW Котокоин, ⛏️ ORE Рудкоин (цифровое золото),
 *          🌙 MOON Лунакоин (огромные пампы и дампы, но всегда возвращается), 🍪 CKE Печенька (растёт, когда Клода угощают).
 *  Цена: каждые 5 минут — случайное блуждание (лог-цена) с возвратом к «справедливой» цене, которая сама медленно гуляет.
 *  Сделки двигают цену (стакан): купил на C монет → получаешь q = L·ln(1 + C/(p·L)), цена × e^(q/L); продажа — зеркально.
 *  Такой рынок не зависит от пути: купить-продать кусками выгоднее не выйдет, а комиссия 1% (Клоду) съедает «качели».
 *  Новости: редкие события (похвала Клода, хайп, раг-пулл, депег) — объявление в общий чат с графиком.
 *  /crypto рынок — котировки и графики; /crypto портфель — твои монеты и прибыль; /crypto перевод — отправить другу (газ 0.5%).
 *  Должникам с замороженными счетами покупать и переводить нельзя (продавать можно — деньги уйдут в долг).
 *  Суд и коллекторы при взыскании продают крипту должника по рынку (liquidate).
 */
import {
  SlashCommandBuilder, EmbedBuilder, MessageFlags, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { db, kv, getUser } from './db.js';
import { wallet, addCoins, COIN, debtBlock } from './economy.js';
import { toPurse } from './purse.js';
import { Raster } from './pixel.js';
import { info, warn } from './logger.js';
import { hooks } from './hooks.js';
import { getSettings } from './settings.js';
import { local } from './time.js';

db.exec(`
CREATE TABLE IF NOT EXISTS cx_price (coin TEXT, ts INTEGER, p REAL);
CREATE INDEX IF NOT EXISTS idx_cx_price ON cx_price(coin, ts);
CREATE TABLE IF NOT EXISTS cx_hold (user_id TEXT, coin TEXT, qty REAL DEFAULT 0, cost REAL DEFAULT 0, PRIMARY KEY (user_id, coin));
CREATE TABLE IF NOT EXISTS cx_tx (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, coin TEXT, side TEXT, qty REAL, coins INTEGER, price REAL, note TEXT, ts INTEGER);
`);

const STEP = 5 * 60e3;
export const FEE = 0.01, GAS = 0.005;
/** vol — шаг лог-цены за 5 мин, rev — сила возврата к справедливой цене, avol — блуждание справедливой цены, L — глубина рынка (в монетах-токенах) */
export const COINS = {
  CLC: { name: 'Клодкоин', emoji: '🟧', color: '#ff8a1f', base: 100, vol: 0.004, rev: 0.003, avol: 0.0012, drift: 0.00001, L: 1500, ev: 1 / 450,
    about: 'Монета самого Клода. Растёт, когда Клод в духе.' },
  PXD: { name: 'ПиксельДог', emoji: '🐶', color: '#ffd34d', base: 5, vol: 0.012, rev: 0.002, avol: 0.003, drift: 0, L: 20000, ev: 1 / 300,
    about: 'Мем-коин. Летает на хайпе, иногда разработчики сбегают.' },
  FSH: { name: 'Рыбкоин', emoji: '🐟', color: '#62a8ff', base: 20, vol: 0.006, rev: 0.004, avol: 0.0015, drift: 0.000005, L: 5000, ev: 1 / 500,
    about: 'Пахнет рыбой и стабильностью. Почти.' },
  ICE: { name: 'АйсДоллар', emoji: '🧊', color: '#9fe3ff', base: 1, vol: 0.0004, rev: 0.12, avol: 0, drift: 0, L: 1e6, ev: 1 / 2000, stable: true,
    about: 'Стейблкоин: держит курс около 1 монеты. Тихая гавань (обычно).' },
  MEOW: { name: 'Котокоин', emoji: '🐱', color: '#ff9ad5', base: 10, vol: 0.007, rev: 0.003, avol: 0.0015, drift: 0.0000015, L: 6000, ev: 1 / 600,
    about: 'Котики правят интернетом. Растёт от мемов с котами, падает, когда кот роняет кружку.' },
  ORE: { name: 'Рудкоин', emoji: '⛏️', color: '#c9a66b', base: 50, vol: 0.0025, rev: 0.004, avol: 0.0008, drift: 0.000002, L: 8000, ev: 1 / 900,
    about: 'Цифровое золото шахтёров: медленно, надёжно, немного скучно. Для тех, кто копит.' },
  MOON: { name: 'Лунакоин', emoji: '🌙', color: '#a77bff', base: 0.5, vol: 0.012, rev: 0.004, avol: 0.002, drift: 0, L: 60000, ev: 1 / 500,
    about: 'Летит на Луну или в канаву — третьего не дано. Пампы в разы, но всегда возвращается к своей цене.' },
  CKE: { name: 'Печенька', emoji: '🍪', color: '#e8a84c', base: 2, vol: 0.005, rev: 0.003, avol: 0.0012, drift: 0.0000025, L: 15000, ev: 1 / 700,
    about: 'Любимая валюта Клода. Каждая печенька из магазина чуть поднимает курс.' },
};
const IDS = Object.keys(COINS);
const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const eph = (it, content) => it.reply({ content, flags: MessageFlags.Ephemeral });
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
export const fmtP = (p) => (p >= 100 ? p.toFixed(1) : p >= 1 ? p.toFixed(2) : p.toFixed(4));
const fmtQ = (q) => (q >= 100 ? q.toFixed(2) : q >= 1 ? q.toFixed(3) : q.toFixed(5)).replace(/\.?0+$/, '') || '0';
const sgn = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;
/** Модификаторы комиссии (например, Black-карта): (uid) → множитель */
export const feeMods = [];
const feeOf = (uid) => FEE * feeMods.reduce((m, f) => m * (f(uid) ?? 1), 1);

/* ============================ цены ============================ */
function state() {
  let s = kv.get('cx:state');
  if (!s) {
    s = { ts: Date.now() - 3 * 864e5, c: {} };
    for (const id of IDS) s.c[id] = { lp: Math.log(COINS[id].base), la: Math.log(COINS[id].base) };
    kv.set('cx:state', s);
    simulate(s, Math.floor((Date.now() - s.ts) / STEP), null); // история за 3 дня, чтобы графики не были пустыми
    kv.set('cx:state', s);
  }
  const fresh = IDS.filter((id) => !s.c[id]);
  if (fresh.length) {
    const tmp = { ts: s.ts - 3 * 864e5, c: {} };
    for (const id of fresh) tmp.c[id] = { lp: Math.log(COINS[id].base), la: Math.log(COINS[id].base) };
    simulate(tmp, Math.floor((s.ts - tmp.ts) / STEP), null, fresh);
    for (const id of fresh) s.c[id] = tmp.c[id];
    kv.set('cx:state', s);
    info(`💱 Новые монеты на бирже: ${fresh.join(', ')}`);
  }
  return s;
}
/** Толкнуть курс на k (0.015 = +1.5%) — например, печенька из магазина */
export function nudge(id, k) { const s = state(); if (!s.c[id]) return; s.c[id].lp += Math.log(1 + k); save(s); }
hooks.cookieBought = () => nudge('CKE', 0.015);
const save = (s) => kv.set('cx:state', s);
export const price = (id) => Math.exp(state().c[id].lp);
export function priceAt(id, ts) {
  const r = db.prepare('SELECT p FROM cx_price WHERE coin = ? AND ts <= ? ORDER BY ts DESC LIMIT 1').get(id, ts);
  return r?.p ?? db.prepare('SELECT p FROM cx_price WHERE coin = ? ORDER BY ts LIMIT 1').get(id)?.p ?? price(id);
}
export const change24 = (id) => price(id) / priceAt(id, Date.now() - 864e5) - 1;

const NEWS = {
  CLC: [
    { p: 0.6, k: [0.06, 0.15], t: 'Клод похвалил Клодкоин в чате — инвесторы в восторге' },
    { p: 0.4, k: [-0.12, -0.05], t: 'Клод потратил кошелёк на шляпы — держатели Клодкоина нервничают' },
  ],
  PXD: [
    { p: 0.55, k: [0.5, 1.5], t: 'ПиксельДог залетел в тренды: «to the moon» 🚀' },
    { p: 0.3, k: [-0.35, -0.15], t: 'Кит слил мешок ПиксельДога' },
    { p: 0.15, k: [-0.75, -0.5], t: 'Раг-пулл! Разработчики ПиксельДога ушли в закат с ликвидностью', rug: true },
  ],
  FSH: [
    { p: 0.5, k: [0.05, 0.12], t: 'Рыбный сезон: улов на сервере растёт' },
    { p: 0.5, k: [-0.1, -0.04], t: 'Рыба не клюёт — Рыбкоин проседает' },
  ],
  ICE: [{ p: 1, k: [-0.06, -0.03], t: 'Депег! АйсДоллар оторвался от монеты (но обычно возвращается)' }],
  MEOW: [
    { p: 0.5, k: [0.06, 0.18], t: 'Кот Клода снова в трендах — Котокоин мурчит' },
    { p: 0.5, k: [-0.15, -0.05], t: 'Кот уронил кружку с биржевого стола — Котокоин падает' },
  ],
  ORE: [
    { p: 0.5, k: [0.04, 0.1], t: 'Шахту завалило — руды мало, Рудкоин дорожает' },
    { p: 0.5, k: [-0.08, -0.03], t: 'Шахтёры нашли новую жилу — Рудкоин чуть дешевеет' },
  ],
  MOON: [
    { p: 0.45, k: [0.8, 2], t: 'Лунакоин летит на Луну! 🚀🌕' },
    { p: 0.55, k: [-0.4, -0.25], t: 'Лунакоин упал в канаву (но обычно выбирается)' },
  ],
  CKE: [
    { p: 0.6, k: [0.05, 0.15], t: 'Клода завалили печеньками — Печенька в цене' },
    { p: 0.4, k: [-0.12, -0.04], t: 'Клод сел на диету — Печенька дешевеет' },
  ],
};
/** n шагов рынка. news — куда складывать события (или null) */
function simulate(s, n, news, ids = IDS) {
  n = Math.min(n, 3 * 288 + 1);
  const ins = db.prepare('INSERT INTO cx_price (coin, ts, p) VALUES (?,?,?)');
  for (let i = 0; i < n; i++) {
    s.ts += STEP;
    for (const id of ids) {
      const C = COINS[id], x = s.c[id];
      x.la += C.drift + C.avol * gauss();
      x.lp += C.rev * (x.la - x.lp) + C.vol * gauss();
      if (news && Math.random() < C.ev) {
        let r = Math.random(), e = NEWS[id][0];
        for (const it of NEWS[id]) { if (r < it.p) { e = it; break; } r -= it.p; }
        const k = e.k[0] + Math.random() * (e.k[1] - e.k[0]);
        x.lp += Math.log(1 + k);
        if (e.rug) x.la += Math.log(1 + k) * 0.7; // раг-пулл: справедливая цена тоже падает
        news.push({ id, k, t: e.t });
      }
      x.lp = Math.max(Math.log(0.001), x.lp);
      ins.run(id, s.ts, Math.exp(x.lp));
    }
  }
}

/* ============================ сделки ============================ */
const hold = (uid, id) => db.prepare('SELECT * FROM cx_hold WHERE user_id = ? AND coin = ?').get(uid, id) || { qty: 0, cost: 0 };
export const holdings = (uid) => db.prepare('SELECT * FROM cx_hold WHERE user_id = ? AND qty > 1e-9').all(uid);
export const portfolioValue = (uid) => holdings(uid).reduce((s, h) => s + h.qty * price(h.coin), 0);
function setHold(uid, id, qty, cost) {
  db.prepare('INSERT INTO cx_hold (user_id, coin, qty, cost) VALUES (?,?,?,?) ON CONFLICT(user_id, coin) DO UPDATE SET qty = excluded.qty, cost = excluded.cost').run(uid, id, Math.max(0, qty), Math.max(0, cost));
}
const tx = (uid, id, side, qty, coins, p, note = '') => db.prepare('INSERT INTO cx_tx (user_id, coin, side, qty, coins, price, note, ts) VALUES (?,?,?,?,?,?,?,?)').run(uid, id, side, qty, coins, p, note, Date.now());
function move(id, dq) { const s = state(); s.c[id].lp += dq / COINS[id].L; save(s); }

/** Купить на coins монет (уже проверено, что они есть). Возвращает { qty, fee, p0, p1 } */
function buyRaw(uid, id, coins, note = '') {
  const C = COINS[id], p0 = price(id);
  const fee = Math.max(1, Math.ceil(coins * feeOf(uid) - 1e-9));
  const net = coins - fee;
  if (net <= 0) return null;
  const qty = C.L * Math.log(1 + net / (p0 * C.L));
  move(id, qty);
  const h = hold(uid, id);
  setHold(uid, id, h.qty + qty, h.cost + coins);
  toPurse(fee, 'биржа', `${id}: комиссия`, uid);
  tx(uid, id, 'buy', qty, coins, p0, note);
  return { qty, fee, p0, p1: price(id) };
}
/** Сколько монет (до комиссии) даст продажа qty */
const grossFor = (id, qty) => price(id) * COINS[id].L * (1 - Math.exp(-qty / COINS[id].L));
/** Продать qty (не больше, чем есть). Монеты НЕ зачисляются — возвращает { coins, fee, qty }. exact — продаём ровно на столько монет на руки */
function sellRaw(uid, id, qty, note = '', exact = 0) {
  const h = hold(uid, id);
  const capped = qty >= h.qty;
  qty = Math.min(qty, h.qty);
  if (!(qty > 1e-9)) return null;
  const p0 = price(id);
  const gross = grossFor(id, qty);
  const coins = exact && !capped ? exact : Math.max(0, Math.floor(gross * (1 - feeOf(uid)) + 1e-9));
  const fee = Math.max(0, gross - coins); // дробная часть копится в кошельке Клода
  move(id, -qty);
  setHold(uid, id, h.qty - qty, h.qty > 0 ? h.cost * (1 - qty / h.qty) : 0);
  toPurse(fee, 'биржа', `${id}: комиссия`, uid);
  tx(uid, id, 'sell', qty, coins, p0, note);
  return { coins, fee, qty, p0, p1: price(id) };
}
/** Сколько токенов продать, чтобы получить net монет на руки */
function qtyForNet(uid, id, net) {
  const C = COINS[id], gross = net / (1 - feeOf(uid));
  const x = 1 - gross / (price(id) * C.L);
  return x <= 0 ? Infinity : -C.L * Math.log(x);
}

export function buy(uid, id, coins) {
  const blocked = debtBlock(uid);
  if (blocked) return blocked;
  if (!COINS[id]) return 'Нет такой монеты';
  coins = Math.floor(coins);
  if (coins < 2) return 'Минимум 2 монеты';
  if (wallet(uid).coins < coins) return `Не хватает: у тебя ${wallet(uid).coins} ${COIN}`;
  addCoins(uid, -coins, `биржа: покупка ${id}`);
  const r = buyRaw(uid, id, coins);
  if (!r) { addCoins(uid, coins, 'биржа: возврат'); return 'Слишком мало для сделки'; }
  info(`💱 ${nameOf(uid)} купил(а) ${fmtQ(r.qty)} ${id} на ${coins}`);
  return `${COINS[id].emoji} Куплено **${fmtQ(r.qty)} ${id}** за **${coins}** ${COIN} (комиссия ${r.fee}). Средняя цена ${fmtP((coins - r.fee) / r.qty)}, курс теперь ${fmtP(r.p1)}`;
}
/** Продать на net монет (0 — всё) */
export function sell(uid, id, net) {
  if (!COINS[id]) return 'Нет такой монеты';
  const h = hold(uid, id);
  if (!(h.qty > 1e-9)) return `У тебя нет ${id}`;
  const qty = net > 0 ? Math.min(h.qty, qtyForNet(uid, id, net)) : h.qty;
  const r = sellRaw(uid, id, qty, '', net > 0 ? net : 0);
  if (!r) return 'Нечего продавать';
  addCoins(uid, r.coins, `биржа: продажа ${id}`);
  info(`💱 ${nameOf(uid)} продал(а) ${fmtQ(r.qty)} ${id} за ${r.coins}`);
  return `${COINS[id].emoji} Продано **${fmtQ(r.qty)} ${id}** → **${r.coins}** ${COIN} (комиссия ${Math.round(r.fee * 10) / 10}). Курс теперь ${fmtP(r.p1)}`;
}
/** Перевод крипты другу (газ 0.5% — сгорает в пользу Клода по курсу) */
export function transfer(uid, to, id, qty) {
  const blocked = debtBlock(uid);
  if (blocked) return blocked;
  if (!COINS[id]) return 'Нет такой монеты';
  const h = hold(uid, id);
  qty = Math.min(qty, h.qty);
  if (!(qty > 1e-9)) return `У тебя нет ${id}`;
  const gas = qty * GAS, got = qty - gas;
  setHold(uid, id, h.qty - qty, h.cost * (1 - qty / h.qty));
  const t = hold(to, id);
  setHold(to, id, t.qty + got, t.cost + got * price(id));
  toPurse(gas * price(id), 'биржа', `${id}: газ перевода`, uid);
  tx(uid, id, 'send', qty, 0, price(id), `→ ${to}`); tx(to, id, 'recv', got, 0, price(id), `← ${uid}`);
  info(`💱 ${nameOf(uid)} → ${nameOf(to)}: ${fmtQ(got)} ${id}`);
  return `📤 Отправлено **${fmtQ(got)} ${id}** → ${nameOf(to)} (газ ${fmtQ(gas)} ${id})`;
}
/** Зачислить токены без сделки (кэшбэк крипто-картой): за value монет по курсу */
export function grantTokens(uid, id, value, note = '') {
  const qty = value / price(id);
  const h = hold(uid, id);
  setHold(uid, id, h.qty + qty, h.cost + value);
  tx(uid, id, 'grant', qty, 0, price(id), note);
  return qty;
}
/**
 * Принудительная продажа (суд, коллекторы): продать крипту, чтобы набрать need монет. Монеты не зачисляются —
 * возвращает { coins, sold: [{ id, qty, coins }] }.
 */
export function liquidate(uid, need, note = 'взыскание') {
  const out = { coins: 0, sold: [] };
  const hs = holdings(uid).sort((a, b) => b.qty * price(b.coin) - a.qty * price(a.coin));
  for (const h of hs) {
    const left = need - out.coins;
    if (left <= 0) break;
    const r = sellRaw(uid, h.coin, Math.min(h.qty, qtyForNet(uid, h.coin, left)), note, left);
    if (!r) continue;
    out.coins += r.coins;
    out.sold.push({ id: h.coin, qty: r.qty, coins: r.coins });
  }
  if (out.coins > 0) info(`💱 Принудительная продажа крипты ${nameOf(uid)}: ${out.coins} (${note})`);
  return out;
}

/* ============================ графики ============================ */
function series(id, hours) {
  const rows = db.prepare('SELECT ts, p FROM cx_price WHERE coin = ? AND ts >= ? ORDER BY ts').all(id, Date.now() - hours * 3.6e6);
  rows.push({ ts: Date.now(), p: price(id) });
  return rows;
}
function line(r, x0, y0, x1, y1, c, t = 2) {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let i = 0; i <= n; i++) r.rect(Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), t, t, c);
}
function panel(r, id, x, y, w, h, hours, big = false) {
  const C = COINS[id];
  const s = series(id, hours);
  const ps = s.map((v) => v.p);
  let lo = Math.min(...ps), hi = Math.max(...ps);
  if (hi - lo < hi * 0.002) { hi *= 1.001; lo *= 0.999; }
  const ch = ps.at(-1) / ps[0] - 1;
  const up = ch >= 0, col = up ? '#5ed38a' : '#e5484d';
  r.rect(x, y, w, h, '#1f1914');
  r.frame(x, y, w, h, 1, '#3a3027');
  const k = big ? 2 : 1;
  r.text(`${id} ${C.name}`, x + 8, y + 7, { k, color: C.color });
  r.text(fmtP(ps.at(-1)), x + w - 8, y + 7, { k, color: '#f3ebe1', align: 'right' });
  r.text(`${sgn(ch)} ЗА ${hours >= 48 ? `${Math.round(hours / 24)} ДН` : `${hours} Ч`}`, x + w - 8, y + 9 + 8 * k, { k: 1, color: col, align: 'right' });
  const gx = x + 8, gy = y + 22 + 8 * k, gw = w - 16, gh = h - (30 + 8 * k);
  for (let i = 1; i < 4; i++) r.rect(gx, gy + Math.round((gh * i) / 4), gw, 1, '#2c241d');
  const t0 = s[0].ts, t1 = s.at(-1).ts || t0 + 1;
  const X = (ts) => gx + Math.round(((ts - t0) / Math.max(1, t1 - t0)) * (gw - 2));
  const Y = (p) => gy + gh - 2 - Math.round(((p - lo) / (hi - lo)) * (gh - 2));
  // заливка под линией
  for (let i = 0; i < s.length; i++) { const xx = X(s[i].ts), yy = Y(s[i].p); r.rect(xx, yy, 2, gy + gh - yy, up ? '#1d3326' : '#3a1a1c'); }
  for (let i = 1; i < s.length; i++) line(r, X(s[i - 1].ts), Y(s[i - 1].p), X(s[i].ts), Y(s[i].p), col, big ? 2 : 2);
  r.text(fmtP(hi), gx + 2, gy + 2, { k: 1, color: '#6f655b' });
  r.text(fmtP(lo), gx + 2, gy + gh - 9, { k: 1, color: '#6f655b' });
}
/** Все монеты на одной картинке; hours — за какой срок графики (24 — сутки, 168 — неделя) */
export function marketPng(hours = 24) {
  const rows = Math.ceil(IDS.length / 2);
  const W = 640, H = 30 + rows * 174 + 2, r = new Raster(W, H, '#14100c');
  r.text(hours >= 48 ? `КРИПТОБИРЖА КЛОДА · ${Math.round(hours / 24)} ДНЕЙ` : 'КРИПТОБИРЖА КЛОДА', W / 2, 8, { k: 2, color: '#ffd34d', align: 'center', shadow: '#000000' });
  IDS.forEach((id, i) => panel(r, id, 8 + (i % 2) * 316, 30 + Math.floor(i / 2) * 174, 308, 168, hours));
  return r.png();
}
export function coinPng(id, hours = 24) {
  const W = 640, H = 300, r = new Raster(W, H, '#14100c');
  panel(r, id, 6, 6, W - 12, H - 12, hours, true);
  return r.png();
}

/* ============================ вид ============================ */
function marketView() {
  const e = new EmbedBuilder().setColor(0xffd34d).setTitle('💱 Криптобиржа Клода')
    .setDescription(IDS.map((id) => `${COINS[id].emoji} **${id}** ${COINS[id].name} — **${fmtP(price(id))}** ${COIN} (${sgn(change24(id))} за 24 ч)`).join('\n')
      + `\n\n_Комиссия ${FEE * 100}% за сделку, перевод — газ ${GAS * 100}%. Работает 24/7. Крупные сделки двигают курс._`)
    .setImage('attachment://market.png');
  const row = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('cx:coin').setPlaceholder('📈 Монета: график, купить, продать')
    .addOptions(IDS.map((id) => ({ label: `${id} — ${COINS[id].name}`, value: id, emoji: COINS[id].emoji, description: COINS[id].about.slice(0, 100) }))));
  const row2 = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('cx:pf').setLabel('Мой портфель').setEmoji('💼').setStyle(ButtonStyle.Primary));
  return { embeds: [e], components: [row, row2], files: [new AttachmentBuilder(marketPng(), { name: 'market.png' })] };
}
function coinView(uid, id, hours = 24) {
  const C = COINS[id], h = hold(uid, id), p = price(id);
  const e = new EmbedBuilder().setColor(parseInt(C.color.slice(1), 16)).setTitle(`${C.emoji} ${id} · ${C.name}`)
    .setDescription(`_${C.about}_\nКурс: **${fmtP(p)}** ${COIN} · 24 ч: **${sgn(change24(id))}** · 7 дн: **${sgn(p / priceAt(id, Date.now() - 7 * 864e5) - 1)}**`)
    .addFields(
      { name: '💼 У тебя', value: h.qty > 1e-9 ? `**${fmtQ(h.qty)} ${id}** ≈ ${Math.floor(h.qty * p)} ${COIN}\nприбыль: ${sgn(h.cost ? (h.qty * p) / h.cost - 1 : 0)}` : 'пусто', inline: true },
      { name: '💰 Кошелёк', value: `**${wallet(uid).coins}** ${COIN}`, inline: true },
    )
    .setImage('attachment://coin.png');
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`cx:buy:${id}`).setLabel('Купить').setEmoji('🟢').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`cx:sell:${id}`).setLabel('Продать').setEmoji('🔴').setStyle(ButtonStyle.Danger).setDisabled(!(h.qty > 1e-9)),
    new ButtonBuilder().setCustomId(`cx:ch:${id}:${hours === 24 ? 168 : 24}`).setLabel(hours === 24 ? 'График за неделю' : 'График за сутки').setEmoji('📊').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('cx:pf').setLabel('Портфель').setEmoji('💼').setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [e], components: [row], files: [new AttachmentBuilder(coinPng(id, hours), { name: 'coin.png' })], flags: MessageFlags.Ephemeral };
}
function portfolioView(uid) {
  const hs = holdings(uid);
  let total = 0, cost = 0;
  const lines = hs.map((h) => {
    const v = h.qty * price(h.coin); total += v; cost += h.cost;
    return `${COINS[h.coin].emoji} **${fmtQ(h.qty)} ${h.coin}** ≈ ${Math.floor(v)} ${COIN} · ${sgn(h.cost ? v / h.cost - 1 : 0)}`;
  });
  const last = db.prepare('SELECT * FROM cx_tx WHERE user_id = ? ORDER BY ts DESC LIMIT 5').all(uid);
  const SIDE = { buy: '🟢 купил', sell: '🔴 продал', send: '📤 отправил', recv: '📥 получил', grant: '🎁 кэшбэк' };
  const e = new EmbedBuilder().setColor(0x62a8ff).setTitle('💼 Криптопортфель')
    .setDescription(lines.length ? `${lines.join('\n')}\n\n**Итого:** ≈ ${Math.floor(total)} ${COIN} · вложено ${Math.floor(cost)} · ${sgn(cost ? total / cost - 1 : 0)}` : 'Пусто. Загляни на рынок: /crypto рынок')
    .addFields({ name: 'Последние операции', value: last.length ? last.map((t) => `${SIDE[t.side] || t.side} ${fmtQ(t.qty)} ${t.coin}${t.coins ? ` · ${t.coins} ${COIN}` : ''} <t:${Math.floor(t.ts / 1000)}:R>`).join('\n') : '—' });
  return { embeds: [e], flags: MessageFlags.Ephemeral };
}

/* ============================ тик и новости ============================ */
export async function exchangeTick(bot, mainChannelId) {
  const s = state();
  const n = Math.floor((Date.now() - s.ts) / STEP);
  if (n < 1) return;
  const news = [];
  simulate(s, n, n <= 3 ? news : null); // после долгого простоя — без новостей задним числом
  save(s);
  if (Math.random() < 0.02) db.prepare('DELETE FROM cx_price WHERE ts < ?').run(Date.now() - 8 * 864e5);
  for (const nw of news) {
    info(`💱 Новость: ${nw.t} (${nw.id} ${sgn(nw.k)})`);
    const ch = mainChannelId?.();
    if (!ch || !bot?.isReady?.()) continue;
    const dk = `cx:news:${local().key}`, posted = kv.get(dk) || 0;
    if (posted >= (getSettings().exchange?.newsPerDay ?? 4) && Math.abs(nw.k) < 0.4) continue; // мелкие новости сверх лимита — только в лог
    kv.set(dk, posted + 1);
    await bot.send(ch, {
      content: `📰 **Крипто-новости:** ${nw.t}\n${COINS[nw.id].emoji} **${nw.id}** ${sgn(nw.k)} → **${fmtP(price(nw.id))}** ${COIN} · /crypto рынок`,
      files: [new AttachmentBuilder(coinPng(nw.id, 24), { name: 'coin.png' })],
      allowedMentions: { parse: [] },
    }).catch((e) => warn(`Биржа: ${e.message}`));
  }
}

/** Для системного промпта Клода */
export function exchangePrompt(uid) {
  const t = `\nТВОЯ КРИПТОБИРЖА (/crypto): ${IDS.map((id) => `${id} ${COINS[id].name} ${fmtP(price(id))} (${sgn(change24(id))} за сутки)`).join(', ')}. Это игровая крипта за пиксель-монеты; комиссия 1% идёт тебе.`;
  const hs = uid ? holdings(uid) : [];
  return t + (hs.length ? ` У собеседника: ${hs.map((h) => `${fmtQ(h.qty)} ${h.coin}`).join(', ')} (≈ ${Math.floor(portfolioValue(uid))} монет).` : '') + ' Можешь шутить про «to the moon», но не обещай рост.';
}

/* ============================ команды ============================ */
export const exchangeCommands = [
  new SlashCommandBuilder().setName('crypto').setDescription('💱 Криптобиржа Клода: курсы, графики, покупка и продажа')
    .addSubcommand((s) => s.setName('рынок').setDescription('Котировки и графики всех монет'))
    .addSubcommand((s) => s.setName('портфель').setDescription('Твоя крипта и прибыль'))
    .addSubcommand((s) => s.setName('перевод').setDescription(`Отправить крипту другу (газ ${GAS * 100}%)`)
      .addUserOption((o) => o.setName('кому').setDescription('Получатель').setRequired(true))
      .addStringOption((o) => o.setName('монета').setDescription('Какую').setRequired(true).addChoices(...IDS.map((id) => ({ name: `${id} — ${COINS[id].name}`, value: id }))))
      .addNumberOption((o) => o.setName('количество').setDescription('Сколько токенов').setRequired(true).setMinValue(0.00001))),
].map((c) => c.toJSON());

export async function onExchangeCommand(it) {
  if (it.commandName !== 'crypto') return false;
  if (it.options.getSubcommandGroup(false)) return false; // «фьючерсы» обрабатывает stocks.js
  const sub = it.options.getSubcommand(false);
  if (sub === 'портфель') await it.reply(portfolioView(it.user.id));
  else if (sub === 'перевод') {
    const to = it.options.getUser('кому');
    if (to.bot || to.id === it.user.id) await eph(it, 'Переводить можно только другому человеку 🙂');
    else await eph(it, transfer(it.user.id, to.id, it.options.getString('монета'), it.options.getNumber('количество')));
  } else await it.reply(marketView());
  return true;
}

const amountModal = (id, title, label, hint) => new ModalBuilder().setCustomId(id).setTitle(title)
  .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('n').setLabel(label).setPlaceholder(hint).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(9)));
const parseN = (it) => parseInt(String(it.fields.getTextInputValue('n')).replace(/\D/g, ''), 10) || 0;

export async function onExchangeComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('cx:')) return false;
  const uid = it.user.id;
  const [, act, coin, arg] = id.split(':');
  if (act === 'coin' && it.isStringSelectMenu()) await it.reply(coinView(uid, it.values[0]));
  else if (act === 'pf') await it.reply(portfolioView(uid));
  else if (act === 'ch') await it.update(coinView(uid, coin, Number(arg) || 24));
  else if (act === 'buy' && it.isButton()) await it.showModal(amountModal(`cx:buym:${coin}`, `🟢 Купить ${coin}`, 'На сколько монет?', `кошелёк ${wallet(uid).coins}, курс ${fmtP(price(coin))}`));
  else if (act === 'sell' && it.isButton()) await it.showModal(amountModal(`cx:sellm:${coin}`, `🔴 Продать ${coin}`, 'Сколько монет получить? (0 — продать всё)', `у тебя ≈ ${Math.floor(hold(uid, coin).qty * price(coin))} монет в ${coin}`));
  else if (act === 'buym') await eph(it, buy(uid, coin, parseN(it)));
  else if (act === 'sellm') await eph(it, sell(uid, coin, parseN(it)));
  else return false;
  return true;
}

export const __t = { state, simulate, buyRaw, sellRaw, hold, qtyForNet, NEWS, STEP };
