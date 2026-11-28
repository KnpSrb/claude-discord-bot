/**
 * 💹 Тайная экономика — три скрытые механики, найденные из анализа экономики. Владельцу не рассказываем.
 *
 *  1. Робин Гуд. Когда самый богатый из активных срывает в казино куш (чистыми от 100), а у кого-то из активных
 *     почти пусто, из кустов выскакивает Робин Гуд и перекладывает 10% выигрыша (5–40) самому бедному.
 *     Сглаживает неравенство и качели казино. Не чаще раза в 6 часов.
 *  2. Цепочка добра. Если тот, кому перевели монеты, в течение 2 часов сам переводит дальше новому человеку,
 *     получается цепочка. От трёх человек Клод докидывает каждому участнику 20% от самого маленького перевода
 *     (3–25) — и ещё раз за каждое новое звено, до пяти человек. Разгоняет оборот монет.
 *  3. Клад Клода. Когда у Клода копятся монеты, он закапывает часть (8%, до 150) в одном из каналов.
 *     Обрывки карты по одному в сутки появляются в /treasury: слово-пароль (анаграммой), канал и час.
 *     Кто первым напишет пароль в нужном канале в нужный час — забирает клад. Не нашли за 7 дней — Клод
 *     выкапывает его обратно. Возвращает в оборот деньги, застрявшие в кошельке Клода.
 */
import crypto from 'node:crypto';
import { db, kv, getUser } from '../db.js';
import { addCoins, wallet, COIN } from '../economy.js';
import { purse, toPurse, fromPurse } from '../purse.js';
import { local } from '../time.js';
import { discover, nameOf, isTestId, out } from './registry.js';
import { info, warn } from '../logger.js';

const rnd = (n) => crypto.randomInt(n);
const pick = (a) => a[rnd(a.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const say = (channel, content) => {
  const p = { content, allowedMentions: { parse: [] } };
  const r = channel?.send ? channel.send(p) : out.send?.(p);
  Promise.resolve(r).catch((e) => warn(`Тайная экономика: ${e.message}`));
};
/** Для проверок: подменить час */
export const __t = { hour: null };
const hour = () => __t.hour ?? local().h;

/** Активные люди: писали за 3 дня */
function actives() {
  const since = Date.now() - 3 * 864e5;
  return db.prepare("SELECT id FROM users WHERE last_seen > ? AND msg_count > 5 AND ignored = 0 AND id NOT LIKE 'panel-%' AND id != 'claude'").all(since)
    .map((r) => r.id).filter((id) => !isTestId(id)).map((id) => ({ id, coins: wallet(id).coins }));
}

/* ============================ 1. Робин Гуд ============================ */
export function onCasino(uid, game, bet, win, it) {
  const net = win - bet;
  if (net < 100 || isTestId(uid)) return null;
  if (Date.now() - (kv.get('eco:robin') || 0) < 6 * 3.6e6) return null;
  const act = actives();
  const me = wallet(uid).coins;
  if (act.some((a) => a.id !== uid && a.coins > me)) return null; // он не самый богатый
  const poor = act.filter((a) => a.id !== uid && a.coins < 40).sort((a, b) => a.coins - b.coins)[0];
  if (!poor) return null;
  const n = clamp(Math.floor(net * 0.1), 5, 40);
  addCoins(uid, -n, 'Робин Гуд: богатым поменьше');
  addCoins(poor.id, n, 'Робин Гуд: бедным побольше');
  kv.set('eco:robin', Date.now());
  discover('e:robin', poor.id, { channel: it?.channel });
  info(`🏹 Робин Гуд: ${nameOf(uid)} −${n} → ${nameOf(poor.id)}`);
  say(it?.channel, `🏹 *Из кустов выскакивает Робин Гуд!* «Богатым — поменьше, бедным — побольше!»\nУ **${nameOf(uid)}** из выигрыша −${n} ${COIN} → **${nameOf(poor.id)}** +${n} ${COIN}`);
  return n;
}

/* ============================ 2. Цепочка добра ============================ */
const CHAIN_TTL = 2 * 3.6e6;
export function onTransfer(from, to, n, it) {
  if (n < 10 || isTestId(from) || isTestId(to)) return null;
  const now = Date.now();
  let links = (kv.get('eco:chains') || []).filter((l) => now - l.ts < CHAIN_TTL);
  // продолжает ли перевод чью-то цепочку: монеты пришли к from недавно и to — новый человек
  const prev = links.filter((l) => l.to === from && !l.used && !l.people.includes(to)).sort((a, b) => b.people.length - a.people.length)[0];
  let link;
  if (prev) {
    prev.used = true;
    link = { to, people: [...prev.people, to], min: Math.min(prev.min, n), ts: now, paid: prev.paid };
  } else {
    link = { to, people: [from, to], min: n, ts: now, paid: 0 };
  }
  links.push(link);
  let bonus = 0;
  if (link.people.length >= 3 && link.people.length <= 5 && link.paid < link.people.length) {
    const each = clamp(Math.floor(link.min * 0.2), 3, 25);
    const day = local().key;
    // не ферма: каждый получает бонус цепочки не чаще раза в день
    const fresh = link.people.filter((u) => kv.get(`eco:chainDay:${u}`) !== day);
    if (fresh.length && purse() >= each * fresh.length + 50) {
      for (const u of fresh) { fromPurse(each, 'добро', 'цепочка добра', u); addCoins(u, each, 'цепочка добра'); kv.set(`eco:chainDay:${u}`, day); }
      bonus = each;
      discover('e:chain', to, { channel: it?.channel });
      info(`🔗 Цепочка добра: ${link.people.map(nameOf).join(' → ')} (+${each} × ${fresh.length})`);
      say(it?.channel, `🔗 **Цепочка добра!** ${link.people.map((u) => `**${nameOf(u)}**`).join(' → ')}\nКлод растроган до пикселей и докидывает по **${each}** ${COIN} из своего кошелька: ${fresh.map((u) => nameOf(u)).join(', ')} 🧡`);
    }
    link.paid = link.people.length;
  }
  kv.set('eco:chains', links.slice(-40));
  return bonus || null;
}

/* ============================ 3. Клад Клода ============================ */
const WORDS = ['ананас', 'компас', 'ракушка', 'бублик', 'фонарик', 'пеликан', 'ириска', 'тромбон', 'кактус', 'шестерёнка', 'жираф', 'мармелад', 'парашют', 'барабан'];
const norm = (t) => String(t || '').toLowerCase().replace(/ё/g, 'е');
const scramble = (w) => { for (let t = 0; t < 20; t++) { const a = [...w]; for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } if (a.join('') !== w) return a.join(''); } return [...w].reverse().join(''); };
const treasure = () => kv.get('eco:treasure');

function bury() {
  if (purse() < 400) return null;
  const since = Date.now() - 3 * 864e5;
  const chans = db.prepare('SELECT channel_id AS id, channel_name AS name, COUNT(*) AS n FROM messages WHERE is_bot = 0 AND guild_id IS NOT NULL AND channel_name IS NOT NULL AND created_at > ? GROUP BY channel_id ORDER BY n DESC LIMIT 3').all(since);
  if (!chans.length) return null;
  const ch = pick(chans);
  const amount = Math.min(150, Math.floor(purse() * 0.08));
  if (amount < 20 || !fromPurse(amount, 'клад', `#${ch.name}`)) return null;
  const word = pick(WORDS);
  const t = { amount, channelId: ch.id, channelName: ch.name, hour: 12 + rnd(11), word, anagram: scramble(norm(word)).toUpperCase(), buried: Date.now(), found: null };
  kv.set('eco:treasure', t);
  info(`🗺️ Клод закопал клад: ${amount} монет`);
  return t;
}

/** Обрывки карты для /treasury */
export function treasuryLines() {
  const t = treasure();
  if (!t || t.found) return null;
  const days = (Date.now() - t.buried) / 864e5;
  const bits = [`слово-пароль спрятано в буквах **${t.anagram.split('').join(' ')}**`];
  if (days >= 1) bits.push(`копать в канале **#${t.channelName}**`);
  if (days >= 2) bits.push(`с **${t.hour}:00** до **${t.hour}:59**`);
  return `🗺️ _В кошельке валяется обрывок карты…_ ${bits.join(' · ')}${bits.length < 3 ? ' · _остальное, кажется, оторвано_' : ''}`;
}

/** Сообщение в чате: не выкрикнул ли кто пароль в нужном месте и в нужный час */
export function onMessage(msg, data) {
  const t = treasure();
  if (!t || t.found || data.isDM || data.channelId !== t.channelId || hour() !== t.hour) return null;
  if (!norm(data.content).includes(norm(t.word))) return null;
  if (isTestId(data.authorId)) return null;
  t.found = { uid: data.authorId, ts: Date.now() };
  kv.set('eco:treasure', t);
  kv.set('eco:treasureNext', Date.now() + 2 * 864e5);
  addCoins(data.authorId, t.amount, 'клад Клода');
  discover('e:treasure', data.authorId, { channel: msg.channel });
  info(`🗺️ ${data.authorName} откопал(а) клад Клода: +${t.amount}`);
  msg.react?.('💰').catch(() => {});
  say(msg.channel, `💰 **${data.authorName}** выкрикивает «${t.word}» — и лопата звякает о сундук!\n**Клад Клода найден:** +${t.amount} ${COIN}. Клод: «Эй! Я его так хорошо закопал…» 😤`);
  return { block: true };
}

/** Раз в минуту: закопать новый клад или выкопать старый */
export function tick() {
  const t = treasure();
  if (t && !t.found && Date.now() - t.buried > 7 * 864e5) {
    toPurse(t.amount, 'клад', 'никто не нашёл — выкопал обратно');
    kv.set('eco:treasure', { ...t, found: { uid: 'claude', ts: Date.now() } });
    kv.set('eco:treasureNext', Date.now() + 864e5);
    info('🗺️ Клад никто не нашёл — Клод выкопал его обратно');
    return;
  }
  if ((!t || t.found) && Date.now() >= (kv.get('eco:treasureNext') || 0)) bury();
}

/** Строка в промпт: если спрашивают про клад — Клод знает, что закопал его */
export function prompt(batch = []) {
  const t = treasure();
  if (!t || t.found) return '';
  const text = batch.map((b) => b.content || '').join(' ');
  if (!/клад|сокровищ|карт[аеуы]|закопал/i.test(text)) return '';
  return '\nТАЙНА: ты закопал на сервере клад из своих монет. Если спрашивают — загадочно намекни, что обрывки карты валяются в твоём кошельке, но где именно клад, не говори.';
}
