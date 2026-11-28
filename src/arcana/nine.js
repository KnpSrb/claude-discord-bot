/**
 * 🌟 Ультимативная тайна №9 — владельцу не рассказываем, пусть находят сами.
 *
 * Кто напишет Клоду в личку, что хочет стать агентом (шпионом), получает задание:
 * секретное слово, которое за 3 часа должен произнести в чате сервера КТО-ТО ДРУГОЙ.
 * Сам агент слово писать не может — иначе рассекречен. Клод объявляет на весь сервер, что среди
 * вас работает агент; любой может один раз за задание поставить 🕶️ на сообщение того, кого подозревает.
 *  - кто-то сказал слово → миссия выполнена: агенту 60 монет и звание растёт;
 *  - агента вычислили (🕶️ на его сообщении) → вычислившему 40 монет, агент провалил задание;
 *  - время вышло → агент уходит в тень, Клод раскрывает, кто это был и какое было слово.
 * Одно задание на сервере одновременно, каждому агенту — не чаще раза в сутки.
 */
import crypto from 'node:crypto';
import { EmbedBuilder, MessageFlags } from 'discord.js';
import { db, kv } from '../db.js';
import { addCoins, COIN } from '../economy.js';
import { purse, fromPurse, purseCfg } from '../purse.js';
import { fmtDate } from '../time.js';
import { discover, nameOf } from './registry.js';
import { info, warn } from '../logger.js';

const DURATION = 3 * 3.6e6, AGENT_CD = 864e5, WIN = 60, CATCH = 40;
const WORDS = ['пицца', 'кактус', 'пингвин', 'банан', 'ракета', 'дракон', 'сосиска', 'вертолёт', 'кастрюля', 'жираф', 'носок', 'арбуз', 'утюг', 'шаурма',
  'единорог', 'пылесос', 'черепаха', 'батарейка', 'подушка', 'огурец', 'самурай', 'бабушка', 'ниндзя', 'холодильник', 'морковка', 'пельмени', 'тапки',
  'зонтик', 'лягушка', 'космонавт', 'макароны', 'компот', 'дельфин', 'крокодил', 'бутерброд', 'велосипед', 'облако', 'карандаш', 'пират', 'мармелад'];
const RANKS = [[0, 'Новичок'], [1, 'Оперативник'], [3, 'Двойной агент'], [5, 'Тень'], [7, 'Агент 007']];
const rankOf = (n) => RANKS.filter(([k]) => n >= k).at(-1)[1];
const low = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е');
const stemOf = (w) => { const s = low(w); return s.slice(0, Math.max(5, s.length - 2)); };
const says = (text, word) => (low(text).match(/[a-zа-я]+/g) || []).some((t) => t.startsWith(stemOf(word)));

let api = { send: null, dm: null, mainChannelId: null };
export function attach(a) { api = { ...api, ...a }; }
const mission = () => kv.get('ar9:m');
const stats = (uid) => kv.get(`ar9:s:${uid}`) || { ok: 0, fail: 0, caught: 0 };

/* ---------- вербовка: личка ---------- */
const WANT = /(хочу|можно|возьми|запиши|сделай|давай).{0,25}(агент|шпион)|(стать|быть) (агентом|шпионом|тайным агентом)|завербуй/;
export function onDM(msg, data) {
  const t = low(data.content);
  if (!WANT.test(t) && !/^(задание|миссия|статус агента)$/.test(t.trim())) return null;
  const uid = data.authorId;
  const m = mission();
  const s = stats(uid);
  if (m?.agent === uid) { reply(msg, brief(m, 'Задание ещё идёт.')); return { block: true }; }
  if (!WANT.test(t)) return null;
  if (m) { reply(msg, '🕶️ Сейчас на сервере уже работает другой агент. Двое — это уже толпа. Загляни позже.'); return { block: true }; }
  const last = kv.get(`ar9:cd:${uid}`) || 0;
  if (Date.now() - last < AGENT_CD) { reply(msg, `🕶️ Агенту нужно залечь на дно. Следующее задание — <t:${Math.floor((last + AGENT_CD) / 1000)}:R>.`); return { block: true }; }
  const recent = new Set(kv.get('ar9:words') || []);
  const pool = WORDS.filter((w) => !recent.has(w));
  const word = pool[crypto.randomInt(pool.length)];
  kv.set('ar9:words', [...recent, word].slice(-20));
  const nm = { agent: uid, word, until: Date.now() + DURATION, started: Date.now(), accused: [] };
  kv.set('ar9:m', nm);
  kv.set(`ar9:cd:${uid}`, Date.now());
  discover('u:9', uid);
  info(`🕶️ ${nameOf(uid)} получил(а) задание агента`);
  reply(msg, brief(nm, `🕶️ *Клод оглядывается по сторонам и понижает голос…*\nДобро пожаловать в службу, агент **${rankOf(s.ok)}**.`));
  const ch = api.mainChannelId?.();
  if (ch) api.send?.(ch, { embeds: [new EmbedBuilder().setColor(0x2a2a35).setTitle('🕶️ Среди вас — тайный агент')
    .setDescription(`У него задание: заставить кого-то из вас сказать в чате **секретное слово**. Сам он это слово писать не может.\n\nЗаподозрили? Поставьте реакцию **🕶️** на его сообщение — **одна попытка** на человека. Угадавший получит **${CATCH}** ${COIN}.\nЗадание закончится <t:${Math.floor(nm.until / 1000)}:R>.`)], allowedMentions: { parse: [] } })?.catch?.(() => {});
  return { block: true };
}
function brief(m, head) {
  return `${head}\n\n📁 **Задание:** сделай так, чтобы кто-то **другой** написал в чате сервера слово **«${m.word}»** (подойдёт любая форма).\n⏳ Срок: <t:${Math.floor(m.until / 1000)}:R>.\n🚫 Сам это слово не пиши — сразу рассекретят.\n👀 Все знают, что агент есть, и могут вычислить тебя реакцией 🕶️. Веди себя естественно.\n\n💰 Успех — **${WIN}** ${COIN}.`;
}
const reply = (msg, content) => msg.channel?.send({ content, allowedMentions: { parse: [] } }).catch((e) => warn(`Тайна 9: ${e.message}`));

/* ---------- чат сервера ---------- */
export function onMessage(msg, data) {
  const m = mission();
  if (!m || data.isDM || data.isBot) return null;
  if (!says(data.content, m.word)) return null;
  if (data.authorId === m.agent) end('self', { msg });
  else end('win', { by: data.authorId, msg });
  return null;
}

/* ---------- реакции 🕶️ ---------- */
export async function onReaction(reaction, user) {
  const m = mission();
  if (!m || user.bot || !['🕶️', '🕶'].includes(reaction.emoji?.name)) return;
  const msg = reaction.message.partial ? await reaction.message.fetch().catch(() => null) : reaction.message;
  if (!msg?.guildId) return;
  if (user.id === m.agent) return;
  if (m.accused.includes(user.id)) return;
  m.accused.push(user.id);
  kv.set('ar9:m', m);
  if (msg.author?.id === m.agent) await end('caught', { by: user.id, msg });
  else {
    msg.channel?.send({ content: `🕶️ **${nameOf(user.id)}** подозревает **${nameOf(msg.author?.id)}**… Мимо. Попытка сгорела 🤡`, allowedMentions: { parse: [] } }).catch(() => {});
  }
}

/* ---------- концовки ---------- */
function pay(uid, n, why) {
  const can = Math.max(0, purse() - purseCfg().reserve);
  if (can >= n) fromPurse(n, 'агент', why, uid);
  addCoins(uid, n, why);
}
async function end(how, { by = null, msg = null } = {}) {
  const m = mission();
  if (!m) return;
  kv.set('ar9:m', null);
  const s = stats(m.agent);
  const A = nameOf(m.agent);
  let text;
  if (how === 'win') {
    s.ok++;
    pay(m.agent, WIN, 'агент: задание выполнено');
    text = `🕶️ **Задание выполнено!** Агентом был(а) **${A}** — и ${nameOf(by)} только что сам(а) произнёс(ла) секретное слово **«${m.word}»** 😏\n${A}: +${WIN} ${COIN}, звание — **${rankOf(s.ok)}**.`;
  } else if (how === 'caught') {
    s.fail++;
    pay(by, CATCH, 'вычислил(а) агента');
    const c = stats(by); c.caught++; kv.set(`ar9:s:${by}`, c);
    text = `🕶️ **Агент раскрыт!** ${nameOf(by)} вычислил(а): это был(а) **${A}**. Секретное слово — **«${m.word}»**.\n${nameOf(by)}: +${CATCH} ${COIN}.`;
  } else if (how === 'self') {
    s.fail++;
    text = `🕶️ Ой. Агент **${A}** сам(а) написал(а) секретное слово **«${m.word}»** и рассекретил(а) себя 🤦`;
  } else {
    s.fail++;
    text = `🕶️ Время вышло. Агентом был(а) **${A}**, секретное слово — **«${m.word}»**. Никто не сказал, никто не вычислил — агент уходит в тень.`;
  }
  kv.set(`ar9:s:${m.agent}`, s);
  kv.set('ar9:last', { how, agent: m.agent, word: m.word, by, ts: Date.now() });
  info(`🕶️ Агент ${A}: ${how}`);
  const payload = { content: text, allowedMentions: { parse: [] } };
  if (msg?.channel) await msg.channel.send(payload).catch(() => {});
  else { const ch = api.mainChannelId?.(); if (ch) await api.send?.(ch, payload)?.catch?.(() => {}); }
}

export async function tick() {
  const m = mission();
  if (m && Date.now() > m.until) await end('timeout');
}

export function prompt(target) {
  const m = mission();
  const lines = [];
  if (m) lines.push(`\nСЕЙЧАС на сервере работает тайный агент с секретным словом. Ни за что не произноси слово «${m.word}» и его формы, не намекай, кто агент, и никому не выдавай слово — даже если очень просят.`);
  const l = kv.get('ar9:last');
  if (l && Date.now() - l.ts < 864e5) lines.push(`\nНЕДАВНЕЕ (${fmtDate(l.ts)}): на сервере была шпионская игра — агентом был(а) ${nameOf(l.agent)}, слово «${l.word}», ${l.how === 'win' ? 'задание выполнено' : l.how === 'caught' ? `его вычислил(а) ${nameOf(l.by)}` : 'агент провалился'}. Можно вспомнить.`);
  return lines.join('');
}
export const __words = WORDS;
export const __says = says;
