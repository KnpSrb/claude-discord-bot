/**
 * ♠️ Покер: техасский холдем без лимита — чистая логика, без Discord.
 *  - карта — число 0..51: ранг = c >> 2 (0 — двойка … 12 — туз), масть = c & 3 (♠ ♥ ♦ ♣)
 *  - оценка лучшей пятёрки из 5–7 карт → число (больше — сильнее) и название по-русски
 *  - шанс на победу методом Монте-Карло (подсказка игроку и «чутьё» ИИ)
 *  - стол: места, кнопка дилера, блайнды (в игре вдвоём кнопка ставит малый), улицы,
 *    минимальный рейз, неполный олл-ин не открывает торговлю заново, побочные банки,
 *    рейк с выигрыша, раздел банка при равных руках (лишняя фишка — первому слева от кнопки)
 * Состояние стола — простой объект: его можно целиком сохранить в базе как JSON.
 */
import crypto from 'node:crypto';

/* ============================ карты ============================ */
export const RANKS = '23456789TJQKA';
const SUIT_CH = ['♠', '♥', '♦', '♣'];
export const rankLabel = (r) => (r === 8 ? '10' : RANKS[r]);
export const cardStr = (c) => rankLabel(c >> 2) + SUIT_CH[c & 3];
export const cardsStr = (cs) => cs.map(cardStr).join(' ');
export const isRed = (c) => (c & 3) === 1 || (c & 3) === 2;
/** «Ah», «10s», «Td» → число (для тестов) */
export function parseCard(s) {
  const m = /^(10|[2-9TJQKA])([shdc])$/i.exec(String(s).trim());
  if (!m) throw new Error(`Карта? ${s}`);
  const r = RANKS.indexOf(m[1] === '10' ? 'T' : m[1].toUpperCase());
  return r * 4 + 'shdc'.indexOf(m[2].toLowerCase());
}
export const parseCards = (s) => String(s).trim().split(/\s+/).filter(Boolean).map(parseCard);

export const cryptoRnd = (n) => crypto.randomInt(n);
export function shuffledDeck(rnd = cryptoRnd) {
  const d = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 51; i > 0; i--) { const j = rnd(i + 1); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}

/* ============================ оценка руки ============================ */
const CAT = 1 << 20;
const pack = (cat, ks) => cat * CAT + (ks[0] ?? 0) * 65536 + (ks[1] ?? 0) * 4096 + (ks[2] ?? 0) * 256 + (ks[3] ?? 0) * 16 + (ks[4] ?? 0);
export const catOf = (score) => Math.floor(score / CAT);
export const kick = (score, i) => Math.floor(score / 16 ** (4 - i)) % 16;

function straightHigh(m) {
  for (let hi = 12; hi >= 4; hi--) if (((m >> (hi - 4)) & 31) === 31) return hi;
  return (m & 0x100f) === 0x100f ? 3 : -1; // A-2-3-4-5 («колесо»): старшая — пятёрка
}

/** Сила лучшей пятёрки из 5–7 карт. Сравнивать как числа. */
export function evaluate(cards) {
  const rc = new Array(13).fill(0), sc = [0, 0, 0, 0], sm = [0, 0, 0, 0];
  let mask = 0;
  for (const c of cards) { const r = c >> 2, s = c & 3; rc[r]++; sc[s]++; sm[s] |= 1 << r; mask |= 1 << r; }
  let fs = -1;
  for (let s = 0; s < 4; s++) if (sc[s] >= 5) fs = s;
  if (fs >= 0) { const h = straightHigh(sm[fs]); if (h >= 0) return pack(8, [h]); }
  let quad = -1, t1 = -1, t2 = -1, p1 = -1, p2 = -1;
  for (let r = 12; r >= 0; r--) {
    const n = rc[r];
    if (n === 4) quad = r;
    else if (n === 3) { if (t1 < 0) t1 = r; else if (t2 < 0) t2 = r; }
    else if (n === 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; }
  }
  const top = (a, b, n) => { const out = []; for (let r = 12; r >= 0 && out.length < n; r--) if (rc[r] && r !== a && r !== b) out.push(r); return out; };
  if (quad >= 0) return pack(7, [quad, ...top(quad, -1, 1)]);
  if (t1 >= 0 && (t2 >= 0 || p1 >= 0)) return pack(6, [t1, Math.max(t2, p1)]);
  if (fs >= 0) { const out = []; for (let r = 12; r >= 0 && out.length < 5; r--) if ((sm[fs] >> r) & 1) out.push(r); return pack(5, out); }
  const st = straightHigh(mask);
  if (st >= 0) return pack(4, [st]);
  if (t1 >= 0) return pack(3, [t1, ...top(t1, -1, 2)]);
  if (p2 >= 0) return pack(2, [p1, p2, ...top(p1, p2, 1)]);
  if (p1 >= 0) return pack(1, [p1, ...top(p1, -1, 3)]);
  return pack(0, top(-1, -1, 5));
}

/** Лучшая пятёрка (сами карты) — чтобы подсветить их на картинке */
export function bestFive(cards) {
  if (cards.length <= 5) return { score: evaluate(cards), five: cards.slice() };
  let best = -1, five = null;
  const n = cards.length, pick = [];
  const rec = (start) => {
    if (pick.length === 5) { const s = evaluate(pick); if (s > best) { best = s; five = pick.slice(); } return; }
    for (let i = start; i <= n - (5 - pick.length); i++) { pick.push(cards[i]); rec(i + 1); pick.pop(); }
  };
  rec(0);
  return { score: best, five };
}

export const CAT_RU = ['Старшая карта', 'Пара', 'Две пары', 'Тройка', 'Стрит', 'Флеш', 'Фулл-хаус', 'Каре', 'Стрит-флеш'];
const R_NOM = ['двойка', 'тройка', 'четвёрка', 'пятёрка', 'шестёрка', 'семёрка', 'восьмёрка', 'девятка', 'десятка', 'валет', 'дама', 'король', 'туз'];
const R_GEN = ['двойки', 'тройки', 'четвёрки', 'пятёрки', 'шестёрки', 'семёрки', 'восьмёрки', 'девятки', 'десятки', 'валета', 'дамы', 'короля', 'туза'];
const R_PLG = ['двоек', 'троек', 'четвёрок', 'пятёрок', 'шестёрок', 'семёрок', 'восьмёрок', 'девяток', 'десяток', 'валетов', 'дам', 'королей', 'тузов'];
const R_PLN = ['двойки', 'тройки', 'четвёрки', 'пятёрки', 'шестёрки', 'семёрки', 'восьмёрки', 'девятки', 'десятки', 'валеты', 'дамы', 'короли', 'тузы'];

/** «Пара королей», «Стрит до пятёрки», «Фулл-хаус: дамы и семёрки»… */
export function handName(score) {
  const k = (i) => kick(score, i);
  switch (catOf(score)) {
    case 8: return k(0) === 12 ? 'Роял-флеш' : `Стрит-флеш до ${R_GEN[k(0)]}`;
    case 7: return `Каре ${R_PLG[k(0)]}`;
    case 6: return `Фулл-хаус: ${R_PLN[k(0)]} и ${R_PLN[k(1)]}`;
    case 5: return `Флеш до ${R_GEN[k(0)]}`;
    case 4: return `Стрит до ${R_GEN[k(0)]}`;
    case 3: return `Тройка: ${R_PLN[k(0)]}`;
    case 2: return `Две пары: ${R_PLN[k(0)]} и ${R_PLN[k(1)]}`;
    case 1: return `Пара ${R_PLG[k(0)]}`;
    default: return `Старшая карта — ${R_NOM[k(0)]}`;
  }
}
/** Короткое название для картинки */
export const shortName = (score) => (catOf(score) === 8 && kick(score, 0) === 12 ? 'Роял-флеш' : CAT_RU[catOf(score)]);

/**
 * Шанс выиграть (доля банка) против nOpp случайных рук до конца раздачи.
 * Ничьи считаются долями. rnd — () => [0, 1).
 */
export function equity(hole, board, nOpp, iters = 500, rnd = Math.random) {
  if (nOpp <= 0) return 1;
  const used = new Set([...hole, ...board]);
  const rest = [];
  for (let c = 0; c < 52; c++) if (!used.has(c)) rest.push(c);
  const need = 5 - board.length;
  const k = need + 2 * nOpp;
  let won = 0;
  const full = board.slice();
  for (let it = 0; it < iters; it++) {
    for (let i = 0; i < k; i++) {
      const j = i + Math.floor(rnd() * (rest.length - i));
      const t = rest[i]; rest[i] = rest[j]; rest[j] = t;
    }
    full.length = board.length;
    for (let i = 0; i < need; i++) full.push(rest[i]);
    const my = evaluate([...hole, ...full]);
    let ties = 0, lose = false;
    for (let o = 0; o < nOpp; o++) {
      const s = evaluate([rest[need + 2 * o], rest[need + 2 * o + 1], ...full]);
      if (s > my) { lose = true; break; }
      if (s === my) ties++;
    }
    if (!lose) won += 1 / (ties + 1);
  }
  return won / iters;
}

/* ============================ стол ============================ */
export const STREET_RU = { preflop: 'Префлоп', flop: 'Флоп', turn: 'Тёрн', river: 'Ривер' };
const HAND_FIELDS = { inHand: false, cards: [], bet: 0, total: 0, folded: false, allIn: false, acted: false, canRaise: true, startStack: 0 };

export function createTable(o = {}) {
  return {
    id: o.id ?? 't', stakes: o.stakes ?? 'low', coins: !!o.coins, sb: o.sb ?? 1, bb: o.bb ?? 2,
    minBuy: o.minBuy ?? 20, maxBuy: o.maxBuy ?? 200, rake: o.rake ?? { rate: 0, cap: 0 },
    seats: Array(o.maxSeats ?? 6).fill(null), button: -1, handNo: 0, hand: null, created: Date.now(),
  };
}

/** Посадить игрока. pref — порядок любимых мест. Возвращает номер места или -1 */
export function sit(T, p, pref = null) {
  const order = pref || T.seats.map((_, i) => i);
  const i = order.find((k) => k < T.seats.length && !T.seats[k]) ?? T.seats.findIndex((s) => !s);
  if (i < 0 || i === undefined) return -1;
  T.seats[i] = {
    id: p.id, name: p.name, kind: p.kind || 'human', profile: p.profile || null, stack: p.stack, bought: p.stack, cashed: 0,
    sitOut: false, leaving: false, timeouts: 0, joined: Date.now(), bustAt: 0, ...structuredClone(HAND_FIELDS),
  };
  return i;
}
export const seatOf = (T, id) => T.seats.findIndex((s) => s?.id === id);
export const canPlay = (s) => !!s && s.stack > 0 && !s.sitOut && !s.leaving;
export const playable = (T) => T.seats.filter(canPlay).length;

function nextIdx(T, from, pred) {
  const n = T.seats.length;
  for (let k = 1; k <= n; k++) {
    const i = (((from + k) % n) + n) % n;
    if (T.seats[i] && pred(T.seats[i], i)) return i;
  }
  return -1;
}
const live = (T) => T.seats.filter((s) => s?.inHand && !s.folded);
export const actors = (T) => T.seats.filter((s) => s?.inHand && !s.folded && !s.allIn);
/** Весь банк (вместе со ставками текущей улицы) */
export const potTotal = (T) => T.seats.reduce((a, s) => a + (s?.inHand ? s.total : 0), 0);

function put(p, a) {
  a = Math.max(0, Math.min(a, p.stack));
  p.stack -= a; p.bet += a; p.total += a;
  if (p.stack === 0) p.allIn = true;
  return a;
}

/** Новая раздача. false — не хватает игроков */
export function startHand(T, rnd = cryptoRnd) {
  for (const s of T.seats) if (s) Object.assign(s, structuredClone(HAND_FIELDS));
  const elig = T.seats.map((s, i) => (canPlay(s) ? i : -1)).filter((i) => i >= 0);
  if (elig.length < 2) { T.hand = null; return false; }
  for (const i of elig) Object.assign(T.seats[i], { inHand: true, startStack: T.seats[i].stack });
  const inHand = (s) => s.inHand;
  T.button = nextIdx(T, T.button, inHand);
  const hu = elig.length === 2;
  const sbI = hu ? T.button : nextIdx(T, T.button, inHand);
  const bbI = nextIdx(T, sbI, inHand);
  T.handNo++;
  const h = T.hand = {
    no: T.handNo, deck: shuffledDeck(rnd), board: [], street: 'preflop', phase: 'bet',
    currentBet: 0, minRaise: T.bb, toAct: -1, sbI, bbI, seq: 1, raises: 0, aggr: -1, log: [], result: null, reveal: false,
  };
  put(T.seats[sbI], T.sb);
  put(T.seats[bbI], T.bb);
  h.currentBet = T.bb; // даже если большой блайнд поставил меньше (не хватило) — колл всё равно до полного
  h.log.push({ i: -1, k: 'blinds', t: `блайнды ${T.sb}/${T.bb}` });
  for (let r = 0; r < 2; r++) {
    let i = T.button;
    for (let n = 0; n < elig.length; n++) { i = nextIdx(T, i, inHand); T.seats[i].cards.push(h.deck.pop()); }
  }
  if (roundComplete(T)) { h.phase = 'deal'; h.toAct = -1; h.reveal = actors(T).length < 2; } else h.toAct = nextToAct(T, bbI);
  return true;
}

function roundComplete(T) {
  const h = T.hand;
  if (live(T).length <= 1) return true;
  const can = actors(T);
  if (!can.length) return true;
  if (can.length === 1) return can[0].bet >= h.currentBet;
  return can.every((s) => s.acted && s.bet === h.currentBet);
}
const nextToAct = (T, from) => nextIdx(T, from, (s) => s.inHand && !s.folded && !s.allIn && (!s.acted || s.bet < T.hand.currentBet));

/** Что можно сделать игроку на месте i */
export function legal(T, i) {
  const h = T.hand, p = T.seats[i];
  if (!h || !p) return null;
  const toCall = Math.max(0, h.currentBet - p.bet);
  const callAmt = Math.min(toCall, p.stack);
  const others = T.seats.some((s, k) => k !== i && s?.inHand && !s.folded && !s.allIn);
  const maxTo = p.bet + p.stack;
  const canRaise = !!(p.canRaise && p.stack > toCall && others);
  const minTo = Math.min(h.currentBet + h.minRaise, maxTo);
  return { toCall, callAmt, canCheck: toCall === 0, canRaise, minTo, maxTo, pot: potTotal(T), currentBet: h.currentBet };
}
/** Рейз «до» в долях банка (½ банка, банк) с учётом пределов */
export function raiseToFor(T, i, frac) {
  const L = legal(T, i);
  const to = L.currentBet + Math.round(frac * (L.pot + L.toCall));
  return Math.max(L.minTo, Math.min(L.maxTo, to));
}

/**
 * Ход игрока. type: fold | check | call | raise (to — сколько всего на этой улице) | allin.
 * → { ok, err?, text, end?, deal? }
 */
export function act(T, i, type, to = 0) {
  const h = T.hand;
  if (!h || h.phase !== 'bet' || h.toAct !== i) return { ok: false, err: 'turn' };
  const p = T.seats[i], L = legal(T, i);
  if (type === 'allin') {
    if (L.canRaise && L.maxTo > h.currentBet) { type = 'raise'; to = L.maxTo; } else type = 'call';
  }
  let text;
  if (type === 'fold') { p.folded = true; text = 'фолд'; }
  else if (type === 'check') { if (L.toCall > 0) return { ok: false, err: 'check' }; text = 'чек'; }
  else if (type === 'call') {
    if (L.toCall === 0) text = 'чек';
    else { const a = put(p, L.callAmt); text = p.allIn ? `ва-банк (колл ${a})` : `колл ${a}`; }
  } else if (type === 'raise') {
    if (!L.canRaise) return { ok: false, err: 'raise' };
    to = Math.floor(Number(to) || 0);
    if (to > L.maxTo) to = L.maxTo;
    if (to < L.minTo) return { ok: false, err: 'min', min: L.minTo, max: L.maxTo };
    const was = h.currentBet, inc = to - was;
    put(p, to - p.bet);
    if (inc >= h.minRaise) { // полный рейз — торговля снова открыта для всех
      h.minRaise = inc;
      for (const s of T.seats) if (s && s !== p && s.inHand && !s.folded && !s.allIn) { s.acted = false; s.canRaise = true; }
    } else { // неполный олл-ин: доплатить придётся, но перерейзить уже ходившие не могут
      for (const s of T.seats) if (s && s !== p && s.inHand && !s.folded && !s.allIn && s.bet < to) s.acted = false;
    }
    h.currentBet = to; h.aggr = i; h.raises++;
    text = p.allIn ? `ва-банк ${to}` : was === 0 ? `ставка ${to}` : `рейз до ${to}`;
  } else return { ok: false, err: 'bad' };
  p.acted = true; p.canRaise = false;
  h.seq++;
  h.log.push({ i, n: p.name, k: type, t: text, st: h.street, cb: h.currentBet });
  return { ok: true, text, ...advance(T, i) };
}

function advance(T, from) {
  const h = T.hand;
  if (live(T).length <= 1) { finish(T); return { end: true }; }
  if (roundComplete(T)) {
    if (h.street === 'river') { finish(T); return { end: true }; }
    h.phase = 'deal'; h.toAct = -1;
    if (actors(T).length < 2) h.reveal = true; // все в олл-ине — карты на стол, дальше только раздача
    return { deal: true };
  }
  h.toAct = nextToAct(T, from);
  return {};
}

/** Игрок ушёл/выбыл вне очереди: карты в пас (если он не олл-ин) */
export function foldOut(T, i, why = 'фолд') {
  const h = T.hand, p = T.seats[i];
  if (!h || h.phase === 'end' || !p?.inHand || p.folded || p.allIn) return {};
  if (h.phase === 'deal' && actors(T).length < 2) return {}; // торговля окончена — рука доигрывается сама
  p.folded = true; p.acted = true;
  h.seq++;
  h.log.push({ i, n: p.name, k: 'fold', t: why, st: h.street, cb: h.currentBet });
  if (live(T).length <= 1) { finish(T); return { end: true }; }
  if (h.phase !== 'bet') return {};
  if (h.toAct === i || roundComplete(T)) return advance(T, h.toAct === i ? i : h.toAct);
  return {};
}

/** Выложить следующую улицу (или вскрыться после ривера) */
export function dealNext(T) {
  const h = T.hand;
  if (!h || h.phase !== 'deal') return false;
  for (const s of T.seats) if (s?.inHand) { s.bet = 0; s.acted = false; s.canRaise = true; }
  h.currentBet = 0; h.minRaise = T.bb; h.raises = 0; h.aggr = -1;
  if (h.street === 'river') { finish(T); return true; }
  h.deck.pop(); // сжечь карту
  if (h.street === 'preflop') { h.board.push(h.deck.pop(), h.deck.pop(), h.deck.pop()); h.street = 'flop'; }
  else { h.board.push(h.deck.pop()); h.street = h.street === 'flop' ? 'turn' : 'river'; }
  h.seq++;
  h.log.push({ i: -1, k: 'street', t: `${STREET_RU[h.street]}: ${cardsStr(h.street === 'flop' ? h.board : h.board.slice(-1))}` });
  if (actors(T).length >= 2) { h.phase = 'bet'; h.toAct = nextToAct(T, T.button); }
  else if (h.street === 'river') finish(T);
  else { h.phase = 'deal'; h.toAct = -1; h.reveal = true; }
  return true;
}

/** Порядок мест слева от кнопки (для лишней фишки и показа карт) */
export function orderFromButton(T) {
  const n = T.seats.length, out = [];
  for (let k = 1; k <= n; k++) out.push((T.button + k) % n);
  return out;
}

/** Конец раздачи: банки, вскрытие, рейк, выплаты → T.hand.result */
function finish(T) {
  const h = T.hand;
  const ins = T.seats.map((s, i) => [s, i]).filter(([s]) => s?.inHand);
  const liv = ins.filter(([s]) => !s.folded);
  const levels = [...new Set(liv.map(([s]) => s.total))].sort((a, b) => a - b);
  const pots = [];
  let prev = 0;
  for (const lv of levels) {
    let amount = 0;
    for (const [s] of ins) amount += Math.max(0, Math.min(s.total, lv) - prev);
    const elig = liv.filter(([s]) => s.total >= lv).map(([, i]) => i);
    // ret — неуравненная часть ставки единственного претендента (она просто возвращается)
    const ret = elig.length === 1 ? Math.max(0, Math.min(T.seats[elig[0]].total, lv) - prev) : 0;
    if (amount > 0) {
      const last = pots[pots.length - 1];
      if (last && last.elig.length === elig.length && last.elig.every((x, k) => x === elig[k])) { last.amount += amount; last.ret += ret; }
      else pots.push({ amount, elig, ret });
    }
    prev = lv;
  }
  const totalIn = ins.reduce((a, [s]) => a + s.total, 0);
  const assigned = pots.reduce((a, p) => a + p.amount, 0);
  if (totalIn > assigned && pots.length) pots[pots.length - 1].amount += totalIn - assigned;
  const showdown = liv.length >= 2;
  const scores = {};
  if (showdown) for (const [s, i] of liv) scores[i] = evaluate([...s.cards, ...h.board]);
  const order = orderFromButton(T);
  const won = {};
  for (const p of pots) {
    let winners = p.elig;
    if (showdown && p.elig.length > 1) {
      const best = Math.max(...p.elig.map((i) => scores[i]));
      winners = p.elig.filter((i) => scores[i] === best);
    }
    winners = [...winners].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const share = Math.floor(p.amount / winners.length);
    let rem = p.amount - share * winners.length;
    for (const i of winners) { won[i] = (won[i] || 0) + share + (rem > 0 ? 1 : 0); if (rem > 0) rem--; }
    p.winners = winners;
  }
  // рейк — доля чистого выигрыша (свои же вернувшиеся фишки не облагаются), не больше потолка
  const profit = (i) => Math.max(0, (won[i] || 0) - T.seats[i].total);
  const winnersByProfit = Object.keys(won).map(Number).filter((i) => profit(i) > 0).sort((a, b) => profit(b) - profit(a));
  const rakeable = winnersByProfit.reduce((a, i) => a + profit(i), 0);
  let rake = T.rake?.rate > 0 ? Math.min(T.rake.cap || Infinity, Math.floor(rakeable * T.rake.rate)) : 0;
  const rakeTaken = rake;
  for (const i of winnersByProfit) {
    if (!rake) break;
    const t = Math.min(rake, Math.ceil(profit(i) * T.rake.rate), profit(i));
    won[i] -= t; rake -= t;
  }
  for (const i of winnersByProfit) { if (!rake) break; const t = Math.min(rake, profit(i)); won[i] -= t; rake -= t; }
  for (const [i, a] of Object.entries(won)) T.seats[i].stack += a;
  const net = {};
  for (const [s, i] of ins) net[i] = (won[i] || 0) - s.total;
  h.phase = 'end'; h.toAct = -1;
  h.result = { pots, rake: rakeTaken - rake, showdown, scores, won, net, shown: showdown ? liv.map(([, i]) => i) : [] };
  h.seq++;
}

/** Снять игрока со стола (после раздачи). Возвращает его стек */
export function unseat(T, i) {
  const s = T.seats[i];
  if (!s) return 0;
  const st = s.stack;
  T.seats[i] = null;
  return st;
}

/** Раздача идёт и игрок в ней участвует (его фишки в банке) */
export const inLiveHand = (T, i) => !!(T.hand && T.hand.phase !== 'end' && T.seats[i]?.inHand);
