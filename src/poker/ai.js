/**
 * ♠️ Покер: как думают Клод и боты.
 * Видят только то, что видел бы человек на их месте: свои две карты, общие карты, ставки и банк.
 * Чужие карты и колоду не смотрят.
 *  - сила руки: шанс выиграть (Монте-Карло) один на один и против всех оставшихся
 *  - Клод вдобавок «читает» соперников: кто рейзил до флопа — держит сильные стартовые руки
 *    (насколько сильные — зависит от того, как часто этот человек вообще давит), кто ставит после
 *    флопа — обычно во что-то попал или ловит дро, а кто давит постоянно — чаще блефует
 *  - решение: шансы против цены колла (пот-оддсы), ставки на добор с сильными, иногда блеф и полублеф
 *  - характер (профиль): тайтовость, агрессия, склонность блефовать и «доплачивать»
 */
import { equity, evaluate, catOf, kick, legal, raiseToFor } from './engine.js';

export const PROFILES = {
  claude: { name: 'Клод', tight: 0.55, aggr: 0.62, bluff: 0.1, sticky: 0.18, reads: true },
  shark: { name: 'Акула', tight: 0.55, aggr: 0.8, bluff: 0.18, sticky: 0.22 },
  rock: { name: 'Камень', tight: 0.9, aggr: 0.35, bluff: 0.03, sticky: 0.12 },
  fish: { name: 'Турист', tight: 0.1, aggr: 0.15, bluff: 0.03, sticky: 0.8 },
  maniac: { name: 'Маньяк', tight: 0.05, aggr: 0.95, bluff: 0.35, sticky: 0.45 },
};

/* ---------- стартовые руки: 169 видов от лучшего к худшему (шанс против случайной руки) ---------- */
const ORDER = 'AA KK QQ JJ TT 99 88 AKs 77 AQs AJs AKo ATs AQo AJo 66 KQs A9s ATo KJs A8s A9o KQo KTs A7s 55 A6s QTs KJo A5s QJs K9s A8o KTo A4s A7o A3s K8s K9o A5o QJo Q9s A6o QTo JTs A2s K7s 44 K6s A4o K5s Q8s J9s A3o Q9o K8o A2o JTo K7o K4s K6o 33 T9s K3s Q7s Q6s J9o J8s Q8o K5o Q5s K2s T8s J7s Q4s K4o K3o T9o J8o Q7o Q3s 98s Q6o T7s K2o 22 J6s Q2s Q5o J5s J7o T8o 97s Q4o J4s T6s 98o J3s J2s 87s Q3o T7o J6o 96s J5o T5s Q2o T4s 97o 86s T6o 95s T3s J4o 76s T2s 87o J3o 96o J2o 85s T5o 94s 93s 86o 65s 75s T4o 84s 76o T3o 92s 74s 95o T2o 64s 54s 85o 83s 94o 82s 75o 93o 65o 73s 53s 63s 84o 43s 92o 54o 74o 64o 52s 72s 62s 83o 82o 73o 42s 53o 63o 32s 43o 72o 52o 62o 42o 32o'.split(' ');
const PCT = new Map();
{ let cum = 0; for (const k of ORDER) { cum += k.length === 2 ? 6 : k[2] === 's' ? 4 : 12; PCT.set(k, cum / 1326); } }
const RL = '23456789TJQKA';
export function handClass(c1, c2) {
  let a = c1 >> 2, b = c2 >> 2;
  if (a < b) [a, b] = [b, a];
  return a === b ? RL[a] + RL[b] : RL[a] + RL[b] + ((c1 & 3) === (c2 & 3) ? 's' : 'o');
}
/** Доля рук не хуже этой: AA ≈ 0.005, 72o ≈ 0.99 */
export const pctOf = (c1, c2) => PCT.get(handClass(c1, c2));

function drawy(a, b, board) {
  if (board.length >= 5) return false;
  const all = [a, b, ...board];
  for (const su of [a & 3, b & 3]) if (all.filter((c) => (c & 3) === su).length >= 4) return true; // флеш-дро
  let mask = 0;
  for (const c of all) mask |= 1 << (c >> 2);
  if (mask & (1 << 12)) mask |= 1 << 13; // туз и снизу
  const mine = (1 << (a >> 2)) | (1 << (b >> 2)) | ((a >> 2) === 12 || (b >> 2) === 12 ? 1 << 13 : 0);
  for (let lo = 0; lo <= 9; lo++) { // окно из пяти рангов (с «тузом-единицей»)
    const w = lo === 0 ? ((mask & 0xf) | (mask >> 13 & 1) << 4) : (mask >> (lo - 1)) & 31;
    const wm = lo === 0 ? ((mine & 0xf) | (mine >> 13 & 1) << 4) : (mine >> (lo - 1)) & 31;
    if (wm && (w.toString(2).split('1').length - 1) >= 4) return true; // стрит-дро (в т.ч. гатшот)
  }
  return false;
}

/**
 * Шанс выиграть против соперников с правдоподобными картами.
 * opps: [{ top — доля лучших стартовых рук (1 — любые), need — 0 ничего, 1 попал во что-то или дро, 2 топ-пара и сильнее,
 *          loose — вероятность, что ограничение «попал» не действует (блеф или любитель доплачивать) }]
 */
export function rangeEquity(hole, board, opps, iters = 450, rnd = Math.random) {
  const used = new Set([...hole, ...board]);
  const deck = [];
  for (let c = 0; c < 52; c++) if (!used.has(c)) deck.push(c);
  const need = 5 - board.length;
  const boardCat = board.length >= 3 ? catOf(evaluate(board)) : 0;
  const topBoard = board.length ? Math.max(...board.map((c) => c >> 2)) : -1;
  const fits = (a, b, o, strict) => {
    if (o.top < 1 && pctOf(a, b) > o.top) return false;
    if (!strict || board.length < 3) return true;
    const sc = evaluate([a, b, ...board]), cat = catOf(sc);
    if (o.need >= 2) return (cat >= 2 && cat > boardCat) || (cat === 1 && boardCat === 0 && kick(sc, 0) >= topBoard);
    return cat > boardCat || drawy(a, b, board);
  };
  let won = 0;
  const full = board.slice();
  for (let it = 0; it < iters; it++) {
    let pos = 0;
    const hands = [];
    for (const o of opps) {
      const strict = o.need > 0 && rnd() >= (o.loose || 0);
      let x = -1, y = -1;
      for (let t = 0; t < 30; t++) {
        const n = deck.length - pos;
        const i = pos + Math.floor(rnd() * n);
        let j = pos + Math.floor(rnd() * (n - 1));
        if (j >= i) j++;
        x = i; y = j;
        if (fits(deck[i], deck[j], o, strict)) break;
      }
      // поставить выбранные карты в начало «колоды» этой итерации
      const [hi, lo] = x > y ? [x, y] : [y, x];
      let t = deck[pos]; deck[pos] = deck[lo]; deck[lo] = t;
      const hi2 = hi === pos ? lo : hi;
      t = deck[pos + 1]; deck[pos + 1] = deck[hi2]; deck[hi2] = t;
      hands.push([deck[pos], deck[pos + 1]]);
      pos += 2;
    }
    for (let i = 0; i < need; i++) {
      const j = pos + i + Math.floor(rnd() * (deck.length - pos - i));
      const t = deck[pos + i]; deck[pos + i] = deck[j]; deck[j] = t;
    }
    full.length = board.length;
    for (let i = 0; i < need; i++) full.push(deck[pos + i]);
    const my = evaluate([...hole, ...full]);
    let ties = 0, lose = false;
    for (const [a, b] of hands) {
      const s = evaluate([a, b, ...full]);
      if (s > my) { lose = true; break; }
      if (s === my) ties++;
    }
    if (!lose) won += 1 / (ties + 1);
  }
  return won / iters;
}

/**
 * Клод запоминает манеру соперников за этим столом: как часто человек давит (ставит и рейзит),
 * а не уравнивает или сбрасывает. Звать после каждого хода. Хранится в самом столе (T.reads).
 */
export function observe(T, i, type) {
  const s = T.seats[i];
  if (!s || !['raise', 'call', 'fold', 'allin'].includes(type)) return;
  T.reads ||= {};
  const r = (T.reads[s.id] ||= { a: 0, n: 0 });
  r.n++;
  if (type === 'raise' || type === 'allin') r.a++;
}
/** Доля агрессивных ходов (с осторожной начальной оценкой 25%) */
export const aggression = (T, id) => { const r = T.reads?.[id]; return ((r?.a || 0) + 1.25) / ((r?.n || 0) + 5); };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/** Что, судя по действиям в этой раздаче, может быть у соперника k */
export function rangeOf(T, k) {
  const s = T.seats[k], h = T.hand;
  const ag = aggression(T, s.id);
  const mine = h.log.filter((l) => l.i === k && l.st);
  let top = 1;
  if (mine.some((l) => l.st === 'preflop' && l.k === 'raise')) top = clamp(ag * 1.3, 0.1, 1);
  else if (mine.some((l) => l.st === 'preflop' && l.k === 'call' && l.cb > T.bb)) top = clamp(0.35 + ag, 0.4, 0.8);
  const now = mine.filter((l) => l.st === h.street);
  const raisesNow = now.filter((l) => l.k === 'raise').length;
  const callsNow = now.filter((l) => l.k === 'call').length;
  const reRaised = raisesNow >= 1 && now.some((l) => l.k === 'raise' && h.log.some((m) => m.st === h.street && m.i !== k && m.k === 'raise' && h.log.indexOf(m) < h.log.indexOf(l)));
  let need = 0, loose = 0;
  if (h.street !== 'preflop') {
    if (raisesNow) { need = reRaised || raisesNow >= 2 ? 2 : 1; loose = clamp(ag - 0.12, 0.04, 0.45); }
    else if (callsNow) { need = 1; loose = clamp(0.45 - ag, 0.15, 0.5); }
  }
  return { top, need, loose };
}

/**
 * Решение для места i → { type: fold|check|call|raise, to?, mood }.
 * mood — для реплик: value (сильная рука), bluff, call, check, fold, allin.
 */
export function decide(T, i, rnd = Math.random) {
  const h = T.hand, p = T.seats[i], L = legal(T, i);
  const prof = PROFILES[p.profile] || PROFILES.claude;
  const R = (x) => rnd() < x;
  const between = (a, b) => a + (b - a) * rnd();
  const oppIdx = T.seats.map((s, k) => (k !== i && s?.inHand && !s.folded ? k : -1)).filter((k) => k >= 0);
  const opp = oppIdx.map((k) => T.seats[k]);
  const nOpp = Math.max(1, opp.length);
  const pre = h.street === 'preflop';
  const bb = T.bb, pot = L.pot, toCall = L.callAmt;
  const odds = toCall > 0 ? toCall / (pot + toCall) : 0;
  const e1 = equity(p.cards, h.board, 1, pre ? 500 : 450, rnd);
  const eN = nOpp > 1 ? equity(p.cards, h.board, Math.min(nOpp, 5), 450, rnd) : e1;
  // Клод оценивает руку против того, что у соперников может быть на самом деле
  const eR = prof.reads ? rangeEquity(p.cards, h.board, oppIdx.slice(0, 5).map((k) => rangeOf(T, k)), 450, rnd) : null;
  const tAdj = (prof.tight - 0.5) * 0.08;
  const myChips = p.stack + p.bet;
  const fair = 1 / (nOpp + 1);

  const check = () => ({ type: 'check', mood: 'check' });
  const call = () => (toCall > 0 ? { type: 'call', mood: toCall >= p.stack ? 'allin' : 'call' } : check());
  const fold = () => (toCall > 0 ? { type: 'fold', mood: 'fold' } : check());
  const raiseTo = (to, mood) => {
    if (!L.canRaise) return call();
    to = Math.round(to);
    if (to >= L.maxTo * 0.6) to = L.maxTo; // ставить больше половины стека — значит идти до конца
    to = Math.max(L.minTo, Math.min(L.maxTo, to));
    return { type: 'raise', to, mood: to === L.maxTo ? 'allin' : mood };
  };

  /* ---------- префлоп ---------- */
  if (pre) {
    const raised = h.currentBet > bb;
    const limpers = opp.filter((s) => s.bet === bb && s.acted).length;
    const behind = T.seats.filter((s, k) => k !== i && s?.inHand && !s.folded && !s.allIn && !s.acted).length;
    const late = behind <= 1;
    const premium = 0.74 + tAdj, strong = 0.64 + tAdj + 0.01 * (nOpp - 1), playable = 0.57 + tAdj + 0.012 * (nOpp - 1) - (late ? 0.03 : 0);
    if (!raised) {
      const open = () => raiseTo(bb * between(2.5, 3.2) + limpers * bb, 'value');
      if (e1 >= premium) return R(0.1) && toCall === 0 ? check() : open();
      if (e1 >= strong) return R(0.45 + 0.5 * prof.aggr) ? open() : call();
      if (e1 >= playable) {
        if (late && !limpers && R(prof.aggr * 0.5)) return raiseTo(bb * between(2.2, 2.8), 'value');
        return toCall <= bb ? call() : fold();
      }
      if (toCall === 0) return late && R(prof.bluff * 0.6) ? raiseTo(bb * between(2.2, 3), 'bluff') : check();
      if (toCall <= bb / 2 && e1 >= 0.5 - prof.sticky * 0.1) return call(); // малый блайнд доставляет полблайнда
      if (late && !limpers && R(prof.bluff * 0.5)) return raiseTo(bb * between(2.2, 3), 'bluff');
      return fold();
    }
    // против рейза
    const share = toCall / Math.max(1, myChips);
    const reraises = h.raises; // 1 — обычный рейз, 2+ — уже был перерейз
    if (eR !== null) {
      if (share >= 0.4) return eR >= odds + 0.03 ? call() : fold(); // решение на весь стек
      if (eR >= Math.max(0.58, fair + 0.2) && e1 >= 0.66) return R(0.35 + 0.5 * prof.aggr) || reraises >= 2 ? raiseTo(reraises >= 2 ? L.maxTo : h.currentBet * between(2.8, 3.3), 'value') : call();
      if (eR >= odds + 0.05) return call();
      if (reraises < 2 && share <= 0.1 && late && R(prof.bluff * 0.3)) return raiseTo(h.currentBet * 3, 'bluff');
      return fold();
    }
    if (share >= 0.4) {
      const need = Math.max(odds + 0.03, 0.66 + tAdj - prof.sticky * 0.04);
      return eN >= odds + 0.02 && e1 >= need ? call() : fold();
    }
    if (e1 >= 0.79 + tAdj / 2) return reraises >= 2 && R(0.6) ? raiseTo(L.maxTo, 'value') : raiseTo(h.currentBet * between(2.8, 3.4), 'value');
    if (e1 >= premium) return R(prof.aggr * 0.4) && reraises < 2 ? raiseTo(h.currentBet * 3, 'value') : call();
    if (e1 >= strong + 0.02 * (reraises - 1)) return call();
    if (e1 >= playable && share <= 0.08 && reraises < 2) return R(0.6 + prof.sticky * 0.4) ? call() : fold();
    if (reraises < 2 && share <= 0.1 && R(prof.bluff * 0.25)) return raiseTo(h.currentBet * 3, 'bluff');
    return fold();
  }

  /* ---------- флоп, тёрн, ривер ---------- */
  const pressure = h.aggr >= 0 && h.aggr !== i ? h.raises : 0;
  const adj = eR !== null ? eR - (nOpp > 1 ? 0.02 : 0) : eN - (pressure ? 0.05 + 0.05 * (pressure - 1) : 0) - (nOpp > 1 ? 0.03 : 0);
  const strongT = fair + (0.32 + 0.08 * prof.tight) * (1 - fair);
  const valueT = fair + (0.14 + 0.08 * prof.tight) * (1 - fair);
  const river = h.street === 'river';
  const bet = (frac, mood) => raiseTo(L.currentBet === 0 ? Math.max(bb, pot * frac) : raiseToFor(T, i, frac), mood);

  if (toCall === 0) {
    if (adj >= strongT) return !river && R(0.15) ? check() : bet(between(0.55, 0.85), 'value');
    if (adj >= valueT) return R(0.3 + 0.5 * prof.aggr) ? bet(between(0.4, 0.6), 'value') : check();
    const bluffP = prof.bluff * (nOpp === 1 ? 1.1 : 0.35) * (river ? 0.8 : 1) + (!river && e1 >= 0.3 && nOpp === 1 ? prof.aggr * 0.12 : 0);
    return R(bluffP) ? bet(between(0.5, 0.7), 'bluff') : check();
  }
  const share = toCall / Math.max(1, myChips);
  if (adj >= strongT) return R(0.3 + 0.55 * prof.aggr) ? bet(between(0.75, 1), 'value') : call();
  if (adj >= odds + 0.04 + (share > 0.5 ? 0.06 : 0)) {
    if (adj >= valueT + 0.1 && R(prof.aggr * 0.2)) return bet(0.8, 'value');
    return call();
  }
  if (adj >= odds - 0.07 && share < 0.5 && R(prof.sticky)) return call();
  if (!river && nOpp === 1 && e1 >= 0.25 && share < 0.25 && R(prof.bluff * 0.5)) return bet(between(0.8, 1), 'bluff');
  return fold();
}

/* ---------- реплики Клода ---------- */
const LINES = {
  fold: ['Пас. Не моя раздача.', 'Сбрасываю. Пока что.', 'Ладно, забирай.', 'Не в этот раз.', 'Фолд. Я терпеливый.', 'Отдаю. Запомнил.'],
  check: ['Чек.', 'Посмотрим…', 'Стучу.', 'Пропущу.', 'Чек. Твой ход 🙂'],
  call: ['Колл. Хочу посмотреть.', 'Уравниваю.', 'Не верю. Колл.', 'Ну давай посмотрим.', 'Колл 🙂', 'Интересно… колл.'],
  value: ['Рейз. Проверим твои нервы.', 'Поднимаю.', 'А если так?', 'Добавлю немного.', 'Повышаю 😏', 'Ставлю. Подумай хорошенько.'],
  bluff: ['Рейз. Проверим твои нервы.', 'Поднимаю.', 'А если так?', 'Добавлю немного.', 'Повышаю 😏', 'Ставлю. Подумай хорошенько.'],
  allin: ['Ва-банк. Всё или ничего.', 'Олл-ин 😎', 'Иду на всё.', 'Двигаю всё. Твой ход.', 'Все фишки в центр.'],
  win: ['Хорошая раздача.', 'Спасибо за фишки 😌', 'Так и задумывалось.', 'Читаю тебя как открытую книгу.', 'Это было приятно.'],
  lose: ['Ну ты даёшь.', 'Повезло тебе… в этот раз.', 'Хорошо сыграно 👏', 'Запомню.', 'Ладно-ладно, твоя взяла.'],
  sit: ['Ну, посмотрим, кто кого 😏', 'Раздавайте. Я готов.', 'Надеюсь, вы не против, если я выиграю.', 'Сажусь. Фишки сами себя не выиграют.'],
  rebuy: ['Докупаюсь. Это ещё не конец.', 'Разминка закончилась.', 'Ещё фишек. Я только начал.'],
  leave: ['Всё, я пустой. Хорошо сыграли 🙂', 'На сегодня хватит. Вы опасные люди.'],
};
const pick = (a, rnd = Math.random) => a[Math.floor(rnd() * a.length)];
/** Реплика Клода (или null — промолчит). chance — вероятность заговорить */
export function say(kind, chance = 1, rnd = Math.random) {
  const a = LINES[kind];
  if (!a || rnd() >= chance) return null;
  return pick(a, rnd);
}
