/**
 * ♠️ /poker — техасский холдем за столом прямо в канале.
 *  - Ставки: 1/2 и 5/10 на монеты (бай-ин из кошелька; «Встать» — фишки возвращаются монетами)
 *    или «на фишки» — бесплатно, просто поиграть.
 *  - До 6 мест. Клода можно позвать за стол: он играет на свой кошелёк (на фишках — бесплатно),
 *    запоминает манеру соперников и иногда комментирует. На фишках можно добавить ботов с характером.
 *  - Свои карты — кнопка «🃏 Мои карты» (видишь только ты): комбинация, шанс на победу и кнопки хода.
 *  - На ход 45 секунд, потом автоматически чек или фолд; два пропуска подряд — «отошёл».
 *  - Рейк 5% с выигрыша (не больше 10 больших блайндов) — в кошелёк Клода. На фишках рейка нет.
 *  - Стол сохраняется в базе после каждого хода: если бот перезапустится, недоигранная раздача
 *    отменяется и все фишки возвращаются в кошельки.
 */
import {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, AttachmentBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, escapeMarkdown,
} from 'discord.js';
import { kv } from '../db.js';
import { getSettings } from '../settings.js';
import { wallet, addCoins, spend, COIN, debtBlock } from '../economy.js';
import { purse, toPurse, fromPurse, purseCfg } from '../purse.js';
import { hooks } from '../hooks.js';
import { local } from '../time.js';
import * as E from './engine.js';
import { decide, observe, PROFILES, say } from './ai.js';
import { renderTable, renderHand, renderRules } from './render.js';
import { info, warn } from '../logger.js';

export const __t = { fast: false, turnMs: 150 };
// для тестов: короткие паузы — почти мгновенно, долгие (простой стола, отошёл) — как есть
const wait = (ms) => (__t.fast && ms <= 60000 ? Math.min(ms, 10) : ms);
const turnMs = () => (__t.fast ? __t.turnMs : pokerCfg().turnSec * 1000);

export const pokerCfg = () => ({
  enabled: true, turnSec: 45, rake: 0.05, rakeCapBB: 10, claudeShare: 0.2, claudeDayLoss: 0.3, maxTables: 3,
  ...(getSettings().poker || {}),
});
export const STAKES = {
  low: { ru: '1/2', coins: true, sb: 1, bb: 2, minBuy: 20, maxBuy: 200, def: 60 },
  high: { ru: '5/10', coins: true, sb: 5, bb: 10, minBuy: 100, maxBuy: 1000, def: 300 },
  fun: { ru: 'на фишки', coins: false, sb: 10, bb: 20, minBuy: 1000, maxBuy: 1000, def: 1000 },
};
const PREF = { human: [0, 5, 1, 4, 2, 3], claude: [3, 2, 4, 1, 5, 0], bot: [2, 4, 1, 3, 5, 0] };
const BOTS = ['shark', 'rock', 'fish', 'maniac'];
const BOT_DESC = { shark: 'играет жёстко и умно', rock: 'ждёт только сильных карт', fish: 'любит посмотреть флоп с чем угодно', maniac: 'ставит всегда и много' };
const IDLE_MS = 10 * 60e3, BUST_MS = 3 * 60e3, SITOUT_MS = 5 * 60e3, VIEW_MS = 14 * 60e3;

const tables = new Map(); // channelId → стол (обычный объект, сохраняется в базе)
const RT = new Map(); // channelId → { channel, msg, timer, token, queue, views }
const save = () => kv.set('pk:tables', Object.fromEntries(tables));
const nm = (s) => escapeMarkdown(String(s ?? '?'));
const nameOf = (it) => (it.member?.displayName || it.user.globalName || it.user.username || 'игрок').slice(0, 32);
const chipWord = (T) => (T.coins ? COIN : 'фишек');
const plural = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c);
async function eph(it, content, extra = {}) {
  const p = { content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] }, ...extra };
  return (it.deferred || it.replied ? it.followUp(p) : it.reply(p)).catch(() => {});
}
const sendable = ({ attachments, ...rest }) => rest;

/* ============================ стол и очередь ============================ */
function open(channel, stakes) {
  const st = STAKES[stakes], c = pokerCfg();
  const T = E.createTable({
    id: channel.id, stakes, coins: st.coins, sb: st.sb, bb: st.bb, minBuy: st.minBuy, maxBuy: st.maxBuy,
    rake: st.coins ? { rate: c.rake, cap: c.rakeCapBB * st.bb } : { rate: 0, cap: 0 },
  });
  Object.assign(T, { session: {}, notes: [], reads: {}, mood: 'cool', nextAt: 0, deadline: 0 });
  tables.set(T.id, T);
  RT.set(T.id, { channel, msg: null, timer: null, token: 0, queue: Promise.resolve(), views: new Map() });
  info(`♠️ Покер: открыт стол ${st.ru} в #${channel.name || channel.id}`);
  return T;
}
/** Всё, что меняет стол, — строго по очереди */
function run(T, fn) {
  const rt = RT.get(T.id);
  if (!rt) return Promise.resolve();
  const p = rt.queue.then(() => (tables.get(T.id) === T ? fn() : null)).catch((e) => warn(`Покер: ${e.stack || e.message}`));
  rt.queue = p;
  return p;
}
function timer(T, ms, fn, exact = false) {
  const rt = RT.get(T.id);
  if (!rt) return;
  clearTimeout(rt.timer);
  const tok = ++rt.token;
  rt.timer = setTimeout(() => { if (tables.get(T.id) === T && rt.token === tok) run(T, fn); }, exact ? ms : wait(ms));
  rt.timer.unref?.();
}
const sess = (T, s) => (T.session[s.id] ||= { name: s.name, kind: s.kind, in: 0, out: 0 });
function note(T, t) { T.notes.push({ t, ts: Date.now() }); if (T.notes.length > 6) T.notes.shift(); }

/* ============================ кошелёк Клода ============================ */
function claudeDay() {
  const key = local().key;
  let d = kv.get('pk:claudeDay');
  if (d?.day !== key) { d = { day: key, start: purse(), net: 0 }; kv.set('pk:claudeDay', d); }
  return d;
}
function claudeDayAdd(n) { const d = claudeDay(); d.net += n; kv.set('pk:claudeDay', d); }
function claudeOnTables() {
  let n = 0;
  for (const T of tables.values()) if (T.coins) T.seats.forEach((s, i) => { if (s?.kind === 'claude') n += s.stack + (E.inLiveHand(T, i) ? s.total : 0); });
  return n;
}
/** Сколько Клод проиграл в покер сегодня (с учётом фишек, что лежат перед ним на столах) */
export const claudeLostToday = () => Math.max(0, -(claudeDay().net + claudeOnTables()));
const claudeLossCap = () => Math.max(60, Math.floor(claudeDay().start * pokerCfg().claudeDayLoss));
function claudeBuyIn(T) {
  if (!T.coins) return T.maxBuy;
  const left = claudeLossCap() - claudeLostToday();
  const humans = T.seats.filter((s) => s?.kind === 'human').map((s) => s.stack);
  const want = Math.min(T.maxBuy, Math.max(STAKES[T.stakes].def, ...humans));
  const avail = Math.floor(Math.max(0, purse() - purseCfg().reserve) * pokerCfg().claudeShare);
  const amt = Math.min(want, avail, left);
  return amt >= T.minBuy ? amt : 0;
}
function seatClaude(T) {
  const amt = claudeBuyIn(T);
  if (!amt || !T.seats.some((s) => !s)) return null;
  if (T.coins) { if (!fromPurse(amt, 'покер', 'Клод сел за стол')) return null; claudeDayAdd(-amt); }
  const i = E.sit(T, { id: 'claude', name: 'Клод', kind: 'claude', profile: 'claude', stack: amt }, PREF.claude);
  sess(T, T.seats[i]).in += amt;
  return T.seats[i];
}
/** Забрать фишки со стола: человеку — монетами в кошелёк, Клоду — в его кошелёк */
function cashOut(T, i, why = '') {
  const s = T.seats[i];
  if (!s || s.stack <= 0) return 0;
  const n = s.stack;
  s.stack = 0; s.cashed += n;
  sess(T, s).out += n;
  if (T.coins) {
    if (s.kind === 'human') addCoins(s.id, n, 'покер: кэш-аут');
    else if (s.kind === 'claude') { toPurse(n, 'покер', why || 'Клод встал из-за стола'); claudeDayAdd(n); }
  }
  return n;
}

/* ============================ ход игры ============================ */
const canDeal = (T) => E.playable(T) >= 2 && T.seats.some((s) => s?.kind === 'human' && E.canPlay(s));

/** Что дальше: ждать хода, раздавать улицу, начинать новую раздачу или закрываться. Потом — обновить стол */
async function step(T, it = null, quiet = false) {
  if (tables.get(T.id) !== T) return;
  const h = T.hand;
  if (h?.phase === 'bet') {
    const p = T.seats[h.toAct];
    if (p.kind === 'human') {
      if (p.sitOut || p.leaving) { T.deadline = 0; timer(T, 1200, () => autoMove(T, h.no, h.seq, false)); }
      else { const ms = turnMs(); T.deadline = Date.now() + ms; timer(T, ms, () => autoMove(T, h.no, h.seq, true), true); }
    } else {
      T.deadline = 0;
      const humansIn = T.seats.some((s) => s?.kind === 'human' && s.inHand && !s.folded && !s.leaving);
      timer(T, humansIn ? 1300 + Math.random() * 2000 : 900, () => aiMove(T, h.no, h.seq));
    }
  } else if (h?.phase === 'deal') {
    if (E.actors(T).length >= 2) { E.dealNext(T); return step(T, it, quiet); } // торговля продолжается — улица сразу
    T.deadline = 0;
    timer(T, 1700, () => { E.dealNext(T); return afterChange(T); }); // все в олл-ине — открываем по одной улице
  } else {
    T.deadline = 0;
    tidy(T);
    if (!T.seats.some((s) => s?.kind === 'human')) return closeTable(T, 'Все встали из-за стола.');
    if (canDeal(T)) {
      if (!(T.nextAt > Date.now())) {
        const pause = !h ? 5000 : h.result?.showdown ? 9000 : 4500;
        T.nextAt = Date.now() + wait(pause);
        timer(T, pause, () => newHand(T));
      }
    } else {
      T.nextAt = 0;
      timer(T, IDLE_MS, () => closeTable(T, 'За столом давно никто не играет — закрываю.'));
    }
  }
  save();
  if (!quiet) await refresh(T, it);
}

async function newHand(T) {
  T.nextAt = 0;
  tidy(T);
  if (!T.seats.some((s) => s?.kind === 'human')) return closeTable(T, 'Все встали из-за стола.');
  if (!canDeal(T)) return step(T);
  T.notes = T.notes.filter((n) => Date.now() - n.ts < 20000);
  E.startHand(T);
  // если стол уехал вверх под сообщениями — переложить его вниз
  const rt = RT.get(T.id);
  if (rt?.msg && rt.channel?.lastMessageId && rt.channel.lastMessageId !== rt.msg.id) {
    const old = rt.msg;
    rt.msg = null;
    old.delete().catch(() => {});
  }
  return step(T);
}

async function afterChange(T, it = null) {
  if (T.hand?.phase === 'end' && !T.hand.done) handEnd(T);
  return step(T, it);
}

/** Время вышло (или игрок отошёл/уходит): чек, если можно, иначе фолд */
async function autoMove(T, no, seq, timedOut) {
  const h = T.hand;
  if (!h || h.no !== no || h.seq !== seq || h.phase !== 'bet') return;
  const i = h.toAct, p = T.seats[i];
  if (p.kind !== 'human') return;
  E.act(T, i, E.legal(T, i).canCheck ? 'check' : 'fold');
  if (timedOut) {
    const last = h.log[h.log.length - 1];
    if (last?.i === i) last.t += ' ⏰';
    p.timeouts++;
    if (p.timeouts >= 2 && !p.sitOut) {
      p.sitOut = true; p.sitOutAt = Date.now();
      note(T, `💤 ${nm(p.name)} отошёл(-ла) от стола — «Сесть», чтобы вернуться`);
    }
  }
  return afterChange(T);
}

async function aiMove(T, no, seq) {
  const h = T.hand;
  if (!h || h.no !== no || h.seq !== seq || h.phase !== 'bet') return;
  const i = h.toAct, p = T.seats[i];
  if (p.kind === 'human') return;
  let d;
  try { d = decide(T, i); } catch (e) { warn(`Покер (ИИ): ${e.message}`); d = { type: 'check', mood: 'check' }; }
  let r = E.act(T, i, d.type, d.to);
  if (!r.ok) r = E.act(T, i, E.legal(T, i).canCheck ? 'check' : 'fold');
  const entry = h.log[h.log.length - 1];
  if (entry?.i === i) {
    observe(T, i, entry.k);
    if (p.kind === 'claude') {
      const line = say(d.mood, d.mood === 'allin' ? 0.8 : d.mood === 'fold' || d.mood === 'check' ? 0.15 : 0.35);
      if (line) entry.say = line;
    }
  }
  return afterChange(T);
}

/** Раздача закончилась: рейк Клоду, статистика, реакция Клода */
function handEnd(T) {
  const h = T.hand;
  h.done = true;
  const r = h.result;
  if (T.coins && r.rake) toPurse(r.rake, 'покер', `рейк, раздача #${h.no}`);
  let best = null;
  for (const [k, net] of Object.entries(r.net)) {
    const i = Number(k), s = T.seats[i];
    if (!s) continue;
    if (s.kind !== 'bot') {
      const key = `pk:st:${s.id}`;
      const st = kv.get(key) || { hands: 0, won: 0, net: 0, biggest: 0, best: 0 };
      st.hands++;
      if (net > 0) { st.won++; st.biggest = Math.max(st.biggest, net); }
      if (T.coins) st.net += net;
      if (r.showdown && r.scores[i] > st.best) st.best = r.scores[i];
      kv.set(key, st);
    }
    if (net > 0 && (!best || net > best.net)) best = { i, net };
  }
  const ci = E.seatOf(T, 'claude');
  if (ci >= 0 && r.net[ci]) {
    const n = r.net[ci];
    T.mood = n > 0 ? 'happy' : n <= -T.bb * 10 ? 'sad' : 'cool';
    const line = say(n > 0 ? 'win' : 'lose', Math.abs(n) >= T.bb * 15 ? 0.9 : r.showdown ? 0.4 : 0);
    if (line) h.log.push({ i: ci, n: 'Клод', k: 'talk', t: line });
  } else if (ci >= 0) T.mood = 'cool';
  const first = resultLines(T)[0];
  T.prev = first ? { no: h.no, t: first.replace(/^🏆 /, '') } : null;
  const pot = E.potTotal(T);
  if (best && pot >= T.bb * 20) {
    const w = T.seats[best.i];
    kv.set('pk:last', { ts: Date.now(), text: `${w.name} выиграл(а) банк ${pot} ${T.coins ? 'монет' : 'фишек'}${r.showdown && r.scores[best.i] !== undefined ? ` (${E.handName(r.scores[best.i])})` : ''} за столом ${STAKES[T.stakes].ru}` });
    if (pot >= T.bb * 50) info(`♠️ Покер: ${w.name} выиграл(а) банк ${pot} (${STAKES[T.stakes].ru}, раздача #${h.no})`);
  }
}

/** Между раздачами: ушедшим — фишки в кошелёк, проигравшимся — докупка или выход, долго отошедшим — выход */
function tidy(T) {
  const now = Date.now();
  T.seats.forEach((s, i) => {
    if (!s) return;
    if (s.leaving) { cashOut(T, i); E.unseat(T, i); return; }
    if (s.stack > 0) s.bustAt = 0;
    if (s.kind === 'claude' && s.stack <= 0) {
      const amt = claudeBuyIn(T);
      if (amt && (!T.coins || fromPurse(amt, 'покер', 'Клод докупил фишки'))) {
        if (T.coins) claudeDayAdd(-amt);
        s.stack = amt; s.bought += amt; sess(T, s).in += amt;
        note(T, `🟧 Клод докупает ${amt} — «${say('rebuy')}»`);
      } else { note(T, `🟧 Клод встаёт: «${say('leave')}»`); E.unseat(T, i); }
      return;
    }
    if (s.kind === 'bot' && s.stack <= 0) {
      if ((s.rebuys || 0) < 2) { s.stack = T.maxBuy; s.rebuys = (s.rebuys || 0) + 1; sess(T, s).in += T.maxBuy; note(T, `🤖 ${nm(s.name)} докупается`); }
      else { note(T, `🤖 ${nm(s.name)} проигрался и уходит`); E.unseat(T, i); }
      return;
    }
    if (s.kind !== 'human') return;
    if (s.stack <= 0) {
      if (!s.bustAt) s.bustAt = now;
      else if (now - s.bustAt > BUST_MS) { note(T, `🚪 ${nm(s.name)} без фишек — место освободилось`); E.unseat(T, i); }
      return;
    }
    if (s.sitOut) {
      if (!s.sitOutAt) s.sitOutAt = now;
      if (now - s.sitOutAt > SITOUT_MS) {
        const n = cashOut(T, i);
        note(T, `🚪 ${nm(s.name)} отошёл(-ла) надолго — встаёт из-за стола${T.coins && n ? ` (+${n} ${COIN})` : ''}`);
        E.unseat(T, i);
      }
    }
  });
}

async function closeTable(T, why) {
  const rt = RT.get(T.id);
  if (rt) { clearTimeout(rt.timer); rt.token++; }
  if (T.hand && T.hand.phase !== 'end') for (const s of T.seats) if (s?.inHand) { s.stack += s.total; s.total = 0; } // недоигранная раздача — ставки назад
  T.seats.forEach((s, i) => { if (s) cashOut(T, i, 'стол закрылся'); });
  tables.delete(T.id);
  RT.delete(T.id);
  save();
  const lines = Object.values(T.session).map((x) => {
    const net = x.out - x.in;
    return `${net > 0 ? '📈' : net < 0 ? '📉' : '➖'} **${nm(x.name)}**: ${net > 0 ? '+' : ''}${net}`;
  });
  const e = new EmbedBuilder().setColor(0x2a2a35).setTitle('♠️ Покер — стол закрыт')
    .setDescription(`${why}\n\n${lines.length ? `**Итоги** (${T.coins ? 'монеты' : 'фишки'}):\n${lines.join('\n')}\n\n` : ''}-# Сыграно раздач: ${T.handNo} · новый стол — \`/poker\``);
  const v = { content: '', embeds: [e], components: [], files: [], attachments: [], allowedMentions: { parse: [] } };
  if (rt?.msg) await rt.msg.edit(v).catch(() => {});
  else if (rt?.channel) await rt.channel.send(sendable(v)).catch(() => {});
  for (const pv of rt?.views.values() || []) pv.it.editReply({ content: '♠️ Стол закрыт.', embeds: [], components: [], files: [], attachments: [] }).catch(() => {});
  info(`♠️ Покер: стол ${STAKES[T.stakes].ru} закрыт — ${why} (раздач: ${T.handNo})`);
}

/* ============================ вид стола ============================ */
function fmtLog(l) {
  if (l.k === 'street') return `🂠 **${l.t}**`;
  if (l.k === 'talk') return `💬 **${nm(l.n)}**: *«${l.t}»*`;
  return `▸ **${nm(l.n)}**: ${l.t}${l.say ? ` — *«${l.say}»*` : ''}`;
}
function resultLines(T) {
  const r = T.hand.result, out = [];
  const real = r.pots.filter((p) => p.amount - (p.ret || 0) > 0 && p.winners?.length);
  real.forEach((p, k) => {
    const names = p.winners.map((w) => `**${nm(T.seats[w]?.name)}**`).join(' и ');
    const label = real.length > 1 ? (k === 0 ? 'основной банк' : 'побочный банк') : 'банк';
    const hand = r.showdown && p.elig.length > 1 ? ` — ${E.handName(r.scores[p.winners[0]])}` : '';
    out.push(`🏆 ${names} ${p.winners.length > 1 ? 'делят' : 'забирает'} ${label} **${p.amount - (p.ret || 0)}**${hand}`);
  });
  if (r.showdown) for (const i of r.shown) { const s = T.seats[i]; if (s) out.push(`-# ${nm(s.name)}: ${E.cardsStr(s.cards)} — ${E.handName(r.scores[i])}`); }
  if (r.rake) out.push(`-# Рейк ${r.rake} ${COIN} — в кошелёк Клода`);
  return out;
}
function playersList(T) {
  const h = T.hand, live = h && h.phase !== 'end';
  return T.seats.map((s, i) => {
    if (!s) return null;
    const icon = s.kind === 'claude' ? '🟧' : s.kind === 'bot' ? '🤖' : '👤';
    const tags = [];
    if (h && T.button === i) tags.push('🔘');
    if (h?.phase === 'bet' && h.toAct === i) tags.push('◀️ **ходит**');
    if (live && s.inHand) { if (s.folded) tags.push('пас'); else if (s.allIn) tags.push('💥 ва-банк'); else if (s.bet) tags.push(`ставка ${s.bet}`); }
    else if (live && s.stack > 0 && !s.sitOut) tags.push('ждёт раздачи');
    if (s.sitOut) tags.push('💤 отошёл');
    if (s.leaving) tags.push('уходит');
    if (s.stack <= 0 && !(live && s.inHand)) tags.push('без фишек');
    return `${icon} **${nm(s.name)}** — ${s.stack}${tags.length ? ` · ${tags.join(' · ')}` : ''}`;
  }).filter(Boolean).join('\n');
}

function actionRows(T, i) {
  const h = T.hand, L = E.legal(T, i), p = T.seats[i];
  const id = (x) => `pk:a:${h.seq}:${x}`;
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(id('f')).setLabel('Фолд').setStyle(ButtonStyle.Danger),
    L.canCheck
      ? new ButtonBuilder().setCustomId(id('k')).setLabel('Чек').setStyle(ButtonStyle.Success)
      : new ButtonBuilder().setCustomId(id('c')).setLabel(L.callAmt >= p.stack ? `Колл ${L.callAmt} (ва-банк)` : `Колл ${L.callAmt}`).setStyle(ButtonStyle.Success),
  );
  if (!L.canRaise) return [row];
  row.addComponents(
    new ButtonBuilder().setCustomId(id('m')).setLabel(h.currentBet ? 'Рейз…' : 'Ставка…').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(id('a')).setLabel(`Ва-банк ${L.maxTo}`).setStyle(ButtonStyle.Danger),
  );
  const opts = [];
  const add = (to, label) => { if (to >= L.minTo && to < L.maxTo && !opts.some((o) => o.to === to)) opts.push({ to, label }); };
  add(L.minTo, `${h.currentBet ? 'Рейз до' : 'Ставка'} ${L.minTo}`);
  const half = E.raiseToFor(T, i, 0.5), full = E.raiseToFor(T, i, 1);
  add(half, `½ банка → ${half}`);
  add(full, `Банк → ${full}`);
  const rows = [row];
  if (opts.length) rows.push(new ActionRowBuilder().addComponents(opts.map((o) => new ButtonBuilder().setCustomId(id(`r:${o.to}`)).setLabel(o.label).setStyle(ButtonStyle.Secondary))));
  return rows;
}
function tableRow(T) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('pk:me').setLabel('Мои карты').setEmoji('🃏').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('pk:sit').setLabel('Сесть').setEmoji('🪑').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('pk:leave').setLabel('Встать').setEmoji('🚪').setStyle(ButtonStyle.Secondary),
  );
  const free = T.seats.some((s) => !s);
  if (free && E.seatOf(T, 'claude') < 0) row.addComponents(new ButtonBuilder().setCustomId('pk:claude').setLabel('Позвать Клода').setEmoji('🟧').setStyle(ButtonStyle.Secondary));
  else if (free && !T.coins) row.addComponents(new ButtonBuilder().setCustomId('pk:bot').setLabel('Бот').setEmoji('🤖').setStyle(ButtonStyle.Secondary));
  row.addComponents(new ButtonBuilder().setCustomId('pk:rules').setLabel('Правила').setEmoji('📖').setStyle(ButtonStyle.Secondary));
  return row;
}
function publicRows(T) {
  const h = T.hand;
  const p = h?.phase === 'bet' ? T.seats[h.toAct] : null;
  return [...(p?.kind === 'human' && !p.sitOut && !p.leaving ? actionRows(T, h.toAct) : []), tableRow(T)];
}

export function publicView(T) {
  const h = T.hand, st = STAKES[T.stakes];
  const center = h ? null : T.nextAt > Date.now() ? 'СКОРО РАЗДАЧА' : 'ЖДЁМ ИГРОКОВ';
  const png = renderTable(T, { mood: T.mood, center });
  const lines = [];
  if (h) {
    if (h.phase !== 'end' && T.prev?.no === h.no - 1) lines.push(`-# Прошлая раздача: ${T.prev.t}`);
    lines.push(`**Раздача #${h.no}** · ${h.phase === 'end' ? 'итог' : E.STREET_RU[h.street]} · банк **${E.potTotal(T)}** ${chipWord(T)}`);
    if (h.board.length) lines.push(`На столе: ${E.cardsStr(h.board)}`);
    const log = h.log.filter((l) => l.k !== 'blinds').slice(-7);
    if (log.length) lines.push('', ...log.map(fmtLog));
    if (h.phase === 'end') lines.push('', ...resultLines(T));
  } else if (E.playable(T) < 2) lines.push('Ждём игроков: нужно хотя бы двое. Жми **«Сесть»** или **«Позвать Клода»** 🟧');
  const notes = T.notes.slice(-3);
  if (notes.length) lines.push('', ...notes.map((n) => `-# ${n.t}`));
  if (h?.phase === 'bet') {
    const p = T.seats[h.toAct], L = E.legal(T, h.toAct);
    lines.push('', p.kind === 'human'
      ? `⏳ Ход: **${nm(p.name)}** — ${L.toCall ? `колл ${L.callAmt}` : 'можно чек'}${T.deadline ? ` · <t:${Math.ceil(T.deadline / 1000)}:R>` : ''}`
      : `⏳ **${nm(p.name)}** думает…`);
  } else if (h?.phase === 'deal') lines.push('', '🃏 Ставок больше не будет — открываем карты до конца…');
  else if (T.nextAt > Date.now()) lines.push('', `⏱️ Следующая раздача <t:${Math.ceil(T.nextAt / 1000)}:R>`);
  const e = new EmbedBuilder()
    .setColor(h?.phase === 'end' ? 0xffd34d : 0x1d6b45)
    .setTitle(`♠️ Покер · ${T.coins ? `блайнды ${st.ru} ${COIN}` : 'на фишки — бесплатно'}`)
    .setDescription(lines.join('\n').slice(0, 4000) || '​')
    .addFields({ name: `Игроки (${T.seats.filter(Boolean).length}/${T.seats.length})`, value: playersList(T).slice(0, 1024) || '—' })
    .setImage('attachment://poker.png')
    .setFooter({ text: `🃏 «Мои карты» — твои карты, шансы и кнопки хода · на ход ${pokerCfg().turnSec} сек${T.coins ? ` · рейк ${Math.round(T.rake.rate * 100)}% с выигрыша (до ${T.rake.cap}) — Клоду` : ''}` });
  return { content: '', embeds: [e], files: [new AttachmentBuilder(png, { name: 'poker.png' })], attachments: [], components: publicRows(T), allowedMentions: { parse: [] } };
}

const viewKey = (T, i) => {
  const h = T.hand, s = T.seats[i];
  return [T.handNo, h?.street, h?.phase, h?.board.length, h?.phase === 'bet' && h.toAct === i ? h.seq : '-', s.stack, s.folded, s.inHand, s.sitOut].join(':');
};
/** Личное окно игрока: его карты, комбинация, шанс и (если его ход) кнопки */
export function privateView(T, i) {
  const s = T.seats[i], h = T.hand;
  const lines = [];
  const files = [];
  if (h && s.inHand) {
    const known = [...s.cards, ...h.board];
    lines.push(`🃏 **Твои карты:** ${E.cardsStr(s.cards)}${h.board.length ? ` · на столе: ${E.cardsStr(h.board)}` : ''}`);
    if (s.folded) lines.push('Ты сбросил(а) карты в этой раздаче.');
    else {
      lines.push(`Комбинация: **${E.handName(E.evaluate(known))}**`);
      if (h.phase !== 'end') {
        const nOpp = T.seats.filter((x, k) => k !== i && x?.inHand && !x.folded).length;
        const eq = E.equity(s.cards, h.board, Math.min(nOpp, 5), 1500);
        lines.push(`Шанс выиграть ≈ **${Math.round(eq * 100)}%** против ${nOpp} ${plural(nOpp, 'соперника', 'соперников', 'соперников')}`);
        lines.push('-# шанс считается против случайных карт — ставки соперников он не учитывает');
      } else {
        const net = h.result?.net[i] || 0;
        lines.push(net > 0 ? `🏆 Ты выиграл(а) **+${net}** ${chipWord(T)}!` : net < 0 ? `Раздача проиграна: ${net}` : 'При своих.');
      }
    }
    const best = !s.folded && known.length >= 5 ? E.bestFive(known).five : null;
    files.push(new AttachmentBuilder(renderHand(s.cards, h.board, best), { name: 'hand.png' }));
  } else lines.push(h ? 'Ты за столом — карты будут в следующей раздаче.' : 'Ты за столом. Раздача начнётся, когда соберутся хотя бы двое.');
  lines.push(`Стек: **${s.stack}** ${chipWord(T)}${s.sitOut ? ' · 💤 ты отошёл(-ла) — «Сесть», чтобы вернуться' : ''}`);
  let components = [];
  if (h?.phase === 'bet' && h.toAct === i && !s.sitOut) {
    const L = E.legal(T, i);
    lines.push('', `▶️ **Твой ход!** ${L.toCall ? `Чтобы остаться в игре — колл ${L.callAmt}.` : 'Можно чекнуть.'}${T.deadline ? ` Время — <t:${Math.ceil(T.deadline / 1000)}:R>` : ''}`);
    components = actionRows(T, i);
  }
  const st = kv.get(`pk:st:${s.id}`);
  if (st?.hands) lines.push(`-# Твой покер: раздач ${st.hands} · выиграно ${st.won}${st.best ? ` · лучшая рука: ${E.handName(st.best)}` : ''}${st.net ? ` · на монеты ${st.net > 0 ? '+' : ''}${st.net} ${COIN}` : ''}`);
  return { content: lines.join('\n'), embeds: [], files, attachments: [], components, allowedMentions: { parse: [] } };
}

/** Обновить стол в канале и личные окна тех, у кого они открыты */
async function refresh(T, it = null) {
  const rt = RT.get(T.id);
  if (!rt || tables.get(T.id) !== T) return;
  const v = publicView(T);
  if (rt.msg) {
    try { await rt.msg.edit(v); } catch (e) {
      if ([10003, 10008].includes(e.code)) rt.msg = null; else warn(`Покер (стол): ${e.message}`);
    }
  }
  if (!rt.msg && rt.channel) rt.msg = await rt.channel.send(sendable(v)).catch((e) => { warn(`Покер (стол): ${e.message}`); return null; });
  // кто нажал кнопку в своём личном окне — окно обновляется через его свежее нажатие (оно живёт ещё 15 минут)
  if (it?.message?.flags?.has?.(MessageFlags.Ephemeral)) rt.views.set(it.user.id, { it, ts: Date.now(), key: null, p: rt.views.get(it.user.id)?.p });
  for (const [uid, pv] of rt.views) {
    const i = E.seatOf(T, uid);
    if (i < 0 || Date.now() - pv.ts > VIEW_MS) { rt.views.delete(uid); continue; }
    const key = viewKey(T, i);
    if (pv.key === key) continue;
    pv.key = key;
    const view = privateView(T, i);
    pv.p = (pv.p || Promise.resolve()).then(() => pv.it.editReply(view)).catch(() => { if (rt.views.get(uid) === pv) rt.views.delete(uid); });
  }
}

/* ============================ кнопки и окна ============================ */
const RULES_TEXT = [
  '**♠️ Техасский холдем — коротко**',
  '• Каждому — 2 карты втёмную. На стол по очереди выкладывают 5 общих: **флоп** (3), **тёрн** (1), **ривер** (1).',
  '• Твоя рука — лучшие 5 карт из своих двух и пяти общих. Какая комбинация сильнее — на картинке.',
  '• Перед раздачей двое ставят обязательные **блайнды**; кнопка дилера 🔘 ходит по кругу.',
  '• На каждой улице по кругу: **фолд** (сбросить), **чек** (пропустить), **колл** (уравнять), **рейз** (поднять), **ва-банк** (всё).',
  '• Банк забирает лучшая рука на вскрытии — или последний, кто не сбросил. Если кому-то не хватило на колл, делаются побочные банки.',
  '• 🃏 **«Мои карты»** — твои карты (видишь только ты), комбинация и шанс на победу. Оттуда же можно ходить.',
  `• На ход — ${pokerCfg().turnSec} сек, потом автоматически чек или фолд. Два пропуска подряд — «отошёл».`,
  '• На монеты: бай-ин из кошелька, «Встать» — фишки возвращаются монетами. Рейк 5% с выигрыша (не больше 10 больших блайндов) — в кошелёк Клода.',
  '• 🟧 Клод играет на свой кошелёк и запоминает, кто как играет. Обыграешь — его монеты твои.',
].join('\n');

const buyInModal = (customId, min, max, def, title) => new ModalBuilder().setCustomId(customId).setTitle(title).addComponents(
  new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('amt').setLabel(`Сколько монет взять (${min}–${max})`)
    .setStyle(TextInputStyle.Short).setRequired(true).setValue(String(def)).setMaxLength(7)),
);
const num = (v) => parseInt(String(v ?? '').replace(/[^\d]/g, ''), 10);

export async function onPokerComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('pk:')) return false;
  const [, kind, a, b, c] = id.split(':');
  if (kind === 'rules') {
    await it.reply({ content: RULES_TEXT, files: [new AttachmentBuilder(renderRules(), { name: 'rules.png' })], flags: MessageFlags.Ephemeral });
    return true;
  }
  if (kind === 'B' && a === 'new') { await onCreateModal(it, b); return true; }
  const T = tables.get(it.channelId);
  if (!T) { await eph(it, '♠️ Этот стол уже закрыт. Новый — `/poker`.'); return true; }
  const rt = RT.get(T.id);
  rt.channel ||= it.channel;
  const fromEph = !!it.message?.flags?.has?.(MessageFlags.Ephemeral);
  if (!fromEph && it.message && rt.msg && it.message.id !== rt.msg.id && kind !== 'B' && kind !== 'R') {
    await eph(it, '♠️ Это старое сообщение стола — актуальный стол ниже ↓');
    return true;
  }
  switch (kind) {
    case 'me': await showMine(T, it); return true;
    case 'sit': await sitButton(T, it); return true;
    case 'B': await buyModal(T, it); return true;
    case 'leave': await leave(T, it); return true;
    case 'claude': await inviteClaude(T, it); return true;
    case 'bot': await addBot(T, it); return true;
    case 'a': await actionButton(T, it, Number(a), b, c); return true;
    case 'R': await raiseModal(T, it, Number(a)); return true;
    default: return false;
  }
}

async function showMine(T, it) {
  const i = E.seatOf(T, it.user.id);
  if (i < 0) return eph(it, '👀 Ты не за столом. Жми **«Сесть»**, чтобы играть.');
  await it.reply({ ...sendable(privateView(T, i)), flags: MessageFlags.Ephemeral });
  RT.get(T.id)?.views.set(it.user.id, { it, ts: Date.now(), key: viewKey(T, i) });
}

async function sitButton(T, it) {
  const uid = it.user.id;
  const i = E.seatOf(T, uid);
  const s = i >= 0 ? T.seats[i] : null;
  if (s?.sitOut) {
    await it.deferUpdate().catch(() => {});
    return run(T, async () => {
      s.sitOut = false; s.sitOutAt = 0; s.timeouts = 0;
      note(T, `👋 ${nm(s.name)} вернулся(-лась) за стол`);
      await step(T);
    });
  }
  if (!s && !T.seats.some((x) => !x)) return eph(it, 'Мест нет — за столом уже шестеро.');
  if (s && E.inLiveHand(T, i) && !s.folded) return eph(it, 'Докупиться можно между раздачами (или после фолда).');
  if (!T.coins) {
    if (s && s.stack >= T.maxBuy) return eph(it, `У тебя уже ${s.stack} фишек — это максимум.`);
    await it.deferUpdate().catch(() => {});
    return run(T, async () => {
      const k = E.seatOf(T, uid);
      if (k >= 0) {
        const x = T.seats[k], add = T.maxBuy - x.stack;
        if (add <= 0 || (E.inLiveHand(T, k) && !x.folded)) return;
        x.stack += add; x.bought += add; x.bustAt = 0; sess(T, x).in += add;
        note(T, `🎲 ${nm(x.name)} берёт ещё фишек`);
      } else {
        if (!T.seats.some((x) => !x)) return eph(it, 'Мест нет.');
        const n = E.sit(T, { id: uid, name: nameOf(it), stack: T.maxBuy }, PREF.human);
        sess(T, T.seats[n]).in += T.maxBuy;
        note(T, `🪑 ${nm(T.seats[n].name)} садится за стол`);
      }
      await step(T);
    });
  }
  const min = s ? Math.max(1, T.minBuy - s.stack) : T.minBuy;
  const max = s ? T.maxBuy - s.stack : T.maxBuy;
  if (max < min) return eph(it, `У тебя за столом уже ${s.stack} ${COIN} — это максимум.`);
  const debt = debtBlock(uid);
  if (debt) return eph(it, debt);
  const have = wallet(uid).coins;
  if (have < min) return eph(it, `Нужно хотя бы ${min} ${COIN}, а у тебя ${have}. Можно сыграть бесплатно: \`/poker ставки: на фишки\` 🎲`);
  const def = Math.max(min, Math.min(max, have, s ? max : STAKES[T.stakes].def));
  return it.showModal(buyInModal('pk:B:sit', min, max, def, s ? 'Докупить фишки' : 'Сесть за стол'));
}

async function buyModal(T, it) {
  const uid = it.user.id;
  const amt = num(it.fields.getTextInputValue('amt'));
  await it.deferUpdate().catch(() => {});
  return run(T, async () => {
    const i = E.seatOf(T, uid);
    const s = i >= 0 ? T.seats[i] : null;
    const min = s ? Math.max(1, T.minBuy - s.stack) : T.minBuy, max = s ? T.maxBuy - s.stack : T.maxBuy;
    if (!(amt >= min && amt <= max)) return eph(it, max < min ? 'У тебя уже максимум фишек за этим столом.' : `Бай-ин — от ${min} до ${max} ${COIN}.`);
    if (s && E.inLiveHand(T, i) && !s.folded) return eph(it, 'Докупиться можно между раздачами (или после фолда).');
    if (!s && !T.seats.some((x) => !x)) return eph(it, 'Пока ты думал(а), места кончились 😅');
    const debt = debtBlock(uid);
    if (debt) return eph(it, debt);
    if (!spend(uid, amt, 'покер: бай-ин')) return eph(it, `Не хватает: у тебя ${wallet(uid).coins} ${COIN}.`);
    if (s) { s.stack += amt; s.bought += amt; s.bustAt = 0; sess(T, s).in += amt; note(T, `💰 ${nm(s.name)} докупает ${amt} ${COIN}`); }
    else {
      const k = E.sit(T, { id: uid, name: nameOf(it), stack: amt }, PREF.human);
      sess(T, T.seats[k]).in += amt;
      note(T, `🪑 ${nm(T.seats[k].name)} садится за стол (${amt} ${COIN})`);
    }
    await step(T);
  });
}

async function leave(T, it) {
  const uid = it.user.id;
  if (E.seatOf(T, uid) < 0) return eph(it, 'Тебя и так нет за столом.');
  await it.deferUpdate().catch(() => {});
  return run(T, async () => {
    const i = E.seatOf(T, uid);
    if (i < 0) return;
    const s = T.seats[i];
    s.leaving = true;
    if (E.inLiveHand(T, i) && !s.folded) E.foldOut(T, i, 'встаёт из-за стола');
    const n = cashOut(T, i);
    const still = E.inLiveHand(T, i) && !s.folded; // в олл-ине рука доигрывается
    if (!E.inLiveHand(T, i)) E.unseat(T, i);
    RT.get(T.id)?.views.delete(uid);
    note(T, `🚪 ${nm(s.name)} встаёт из-за стола${T.coins && n ? ` (+${n} ${COIN} в кошелёк)` : ''}`);
    await eph(it, `🚪 Ты встал(а) из-за стола.${T.coins ? ` В кошелёк: **+${n}** ${COIN}.` : ''}${still ? ' Твой олл-ин доиграется — выигрыш придёт после раздачи.' : ''}`);
    await afterChange(T);
  });
}

async function inviteClaude(T, it) {
  if (E.seatOf(T, 'claude') >= 0) return eph(it, '🟧 Клод уже за столом.');
  if (!T.seats.some((s) => !s)) return eph(it, 'Мест нет.');
  await it.deferUpdate().catch(() => {});
  return run(T, async () => {
    if (E.seatOf(T, 'claude') >= 0) return;
    const s = seatClaude(T);
    if (!s) {
      return eph(it, !T.seats.some((x) => !x) ? 'Мест нет.' : claudeLostToday() >= claudeLossCap()
        ? '🟧 Клод: «На сегодня я своё уже проиграл. Завтра — реванш!»'
        : `🟧 Клод: «В кошельке маловато, чтобы садиться за ${STAKES[T.stakes].ru}». Попробуй стол поменьше или на фишки.`);
    }
    note(T, `🟧 Клод садится за стол (${s.stack} ${chipWord(T)}) — «${say('sit')}»`);
    await step(T);
  });
}

async function addBot(T, it) {
  if (T.coins) return eph(it, 'Боты играют только на фишки.');
  if (!T.seats.some((s) => !s)) return eph(it, 'Мест нет.');
  await it.deferUpdate().catch(() => {});
  return run(T, async () => {
    const used = new Set(T.seats.filter(Boolean).map((s) => s.profile));
    const key = BOTS.find((k) => !used.has(k));
    if (!key || !T.seats.some((s) => !s)) return eph(it, 'Больше ботов не поместится.');
    const k = E.sit(T, { id: `bot:${key}`, name: PROFILES[key].name, kind: 'bot', profile: key, stack: T.maxBuy }, PREF.bot);
    sess(T, T.seats[k]).in += T.maxBuy;
    note(T, `🤖 За стол садится ${PROFILES[key].name} — ${BOT_DESC[key]}`);
    await step(T);
  });
}

async function actionButton(T, it, seq, kind, amt) {
  const uid = it.user.id, i = E.seatOf(T, uid), h = T.hand;
  if (i < 0) return eph(it, '👀 Ты не за столом.');
  if (!h || h.phase !== 'bet' || h.toAct !== i) return eph(it, 'Сейчас не твой ход.');
  if (seq !== h.seq) return eph(it, 'Эта кнопка устарела — на столе уже другое 🙂');
  if (kind === 'm') {
    const L = E.legal(T, i);
    if (!L.canRaise) return eph(it, 'Рейзить сейчас нельзя.');
    return it.showModal(new ModalBuilder().setCustomId(`pk:R:${seq}`).setTitle(h.currentBet ? 'Рейз' : 'Ставка').addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('to').setLabel(`Сколько всего поставить (${L.minTo}–${L.maxTo})`)
        .setStyle(TextInputStyle.Short).setRequired(true).setValue(String(L.minTo)).setMaxLength(7)),
    ));
  }
  await it.deferUpdate().catch(() => {});
  return run(T, () => humanAct(T, it, uid, seq, kind, num(amt) || 0));
}
async function raiseModal(T, it, seq) {
  const to = num(it.fields.getTextInputValue('to')) || 0;
  await it.deferUpdate().catch(() => {});
  return run(T, () => humanAct(T, it, it.user.id, seq, 'r', to));
}
async function humanAct(T, it, uid, seq, kind, amt) {
  const h = T.hand, i = E.seatOf(T, uid);
  if (i < 0 || !h || h.phase !== 'bet' || h.toAct !== i) return eph(it, 'Сейчас не твой ход.');
  if (seq !== h.seq) return eph(it, 'Эта кнопка устарела — на столе уже другое 🙂');
  const type = { f: 'fold', k: 'check', c: 'call', r: 'raise', a: 'allin' }[kind];
  if (!type) return null;
  const r = E.act(T, i, type, amt);
  if (!r.ok) return eph(it, r.err === 'min' ? `Можно от ${r.min} до ${r.max}.` : r.err === 'check' ? 'Чек нельзя — есть ставка.' : 'Так сейчас нельзя.');
  const entry = h.log[h.log.length - 1];
  if (entry?.i === i) observe(T, i, entry.k);
  T.seats[i].timeouts = 0;
  return afterChange(T, it);
}

/* ============================ /poker ============================ */
export const pokerCommands = [
  new SlashCommandBuilder().setName('poker').setDescription('♠️ Покер (техасский холдем) — с друзьями и Клодом прямо в канале')
    .addStringOption((o) => o.setName('ставки').setDescription('На что играем (по умолчанию 1/2 монеты)').setRequired(false).addChoices(
      { name: '🪙 1/2 — бай-ин 20–200 монет', value: 'low' },
      { name: '💰 5/10 — бай-ин 100–1000 монет', value: 'high' },
      { name: '🎲 На фишки — бесплатно, просто поиграть', value: 'fun' },
    )),
].map((c) => c.toJSON());

export async function onPokerCommand(it) {
  if (it.commandName !== 'poker') return false;
  const c = pokerCfg();
  if (c.enabled === false) { await eph(it, 'Покер выключен 🙃'); return true; }
  if (!it.inGuild?.() || !it.channel) { await eph(it, '♠️ Покер — только на сервере.'); return true; }
  const T = tables.get(it.channelId);
  if (T) {
    await eph(it, '♠️ Стол уже открыт в этом канале — переложил его вниз ↓');
    run(T, async () => {
      const rt = RT.get(T.id);
      rt.channel = it.channel;
      if (rt.msg) { const old = rt.msg; rt.msg = null; old.delete().catch(() => {}); }
      await refresh(T);
    });
    return true;
  }
  if (tables.size >= c.maxTables) { await eph(it, `Уже открыто столов: ${tables.size} — это максимум. Присоединяйся к одному из них.`); return true; }
  const key = STAKES[it.options.getString('ставки')] ? it.options.getString('ставки') : 'low';
  const st = STAKES[key];
  if (st.coins) {
    const debt = debtBlock(it.user.id);
    if (debt) { await eph(it, debt); return true; }
    const have = wallet(it.user.id).coins;
    if (have < st.minBuy) { await eph(it, `Для стола ${st.ru} нужно хотя бы ${st.minBuy} ${COIN}, а у тебя ${have}. Сыграй бесплатно: \`/poker ставки: на фишки\` 🎲`); return true; }
    await it.showModal(buyInModal(`pk:B:new:${key}`, st.minBuy, st.maxBuy, Math.min(have, st.def), `Новый стол ${st.ru}`));
    return true;
  }
  await createAndSeat(it, key, st.def);
  return true;
}

async function onCreateModal(it, key) {
  const st = STAKES[key];
  if (!st) return;
  const amt = num(it.fields.getTextInputValue('amt'));
  if (tables.get(it.channelId)) return eph(it, '♠️ Пока ты думал(а), здесь уже открыли стол — жми на нём «Сесть».');
  if (tables.size >= pokerCfg().maxTables) return eph(it, 'Столов уже максимум — присоединяйся к открытому.');
  if (!(amt >= st.minBuy && amt <= st.maxBuy)) return eph(it, `Бай-ин — от ${st.minBuy} до ${st.maxBuy} ${COIN}.`);
  const debt = debtBlock(it.user.id);
  if (debt) return eph(it, debt);
  if (wallet(it.user.id).coins < amt) return eph(it, `Не хватает: у тебя ${wallet(it.user.id).coins} ${COIN}.`);
  return createAndSeat(it, key, amt);
}

async function createAndSeat(it, key, amt) {
  const st = STAKES[key];
  if (st.coins && !spend(it.user.id, amt, 'покер: бай-ин')) return eph(it, `Не хватает: у тебя ${wallet(it.user.id).coins} ${COIN}.`);
  const T = open(it.channel, key);
  const k = E.sit(T, { id: it.user.id, name: nameOf(it), stack: amt }, PREF.human);
  sess(T, T.seats[k]).in += amt;
  note(T, `🪑 ${nm(T.seats[k].name)} открывает стол${st.coins ? ` (${amt} ${COIN})` : ''}`);
  await run(T, () => step(T, null, true));
  try {
    const resp = await it.reply({ ...sendable(publicView(T)), withResponse: true });
    const rt = RT.get(T.id);
    if (rt) rt.msg = resp.resource?.message || null;
  } catch (e) {
    warn(`Покер: ${e.message}`);
    run(T, () => refresh(T));
  }
}

/* ============================ перезапуск и промпт ============================ */
/** После перезапуска бота: недоигранная раздача отменяется, все фишки — обратно в кошельки */
export function recoverPoker(api) {
  const saved = kv.get('pk:tables') || {};
  for (const [chId, T] of Object.entries(saved)) {
    try {
      const live = !!(T.hand && T.hand.phase !== 'end');
      const back = [];
      for (const s of T.seats || []) {
        if (!s) continue;
        const n = (s.stack || 0) + (live && s.inHand ? s.total || 0 : 0);
        if (T.coins && n > 0) {
          if (s.kind === 'human') addCoins(s.id, n, 'покер: возврат (перезапуск)');
          else if (s.kind === 'claude') { toPurse(n, 'покер', 'стол закрыт перезапуском'); claudeDayAdd(n); }
        }
        if (s.kind !== 'bot' && n > 0) back.push(`${s.name} — ${n}`);
      }
      info(`♠️ Покер: стол в ${chId} закрыт после перезапуска${back.length ? ` (${back.join(', ')})` : ''}`);
      api?.send?.(chId, {
        content: `♠️ Бот перезапускался — покерный стол закрыт${live ? ', недоигранная раздача отменена' : ''}.${T.coins && back.length ? ` Фишки вернулись в кошельки: ${back.join(', ')} ${COIN}.` : ''} Новый стол — \`/poker\`.`,
        allowedMentions: { parse: [] },
      }).catch(() => {});
    } catch (e) { warn(`Покер (восстановление): ${e.message}`); }
  }
  kv.set('pk:tables', {});
}

/** Строка в промпт Клода: идёт ли покер в этом канале и чем закончилась недавняя крупная раздача */
hooks.pokerPrompt = (target) => {
  const parts = [];
  const T = tables.get(target?.channelId);
  if (T) {
    const ci = E.seatOf(T, 'claude');
    const others = T.seats.filter((s) => s && s.kind !== 'claude').map((s) => `${s.name} (${s.stack})`).join(', ');
    parts.push(ci >= 0
      ? `СЕЙЧАС В ЭТОМ КАНАЛЕ ты играешь в покер (${T.coins ? `на монеты, блайнды ${STAKES[T.stakes].ru}` : 'на фишки'}): у тебя ${T.seats[ci].stack}, за столом ${others || 'никого'}. Свои карты не называй и чужие не угадывай — это покер; подначивать соперников можно.`
      : `СЕЙЧАС В ЭТОМ КАНАЛЕ идёт покер (${others}). Ты не за столом — позвать тебя можно кнопкой «Позвать Клода».`);
  }
  const last = kv.get('pk:last');
  if (last && Date.now() - last.ts < 864e5) parts.push(`НЕДАВНО В ПОКЕРЕ: ${last.text}.`);
  return parts.length ? `\n${parts.join('\n')}` : '';
};

export const __m = { tables, RT, step, newHand, aiMove, autoMove, closeTable, refresh, open, seatClaude, claudeBuyIn, cashOut };
