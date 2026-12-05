/**
 * Зимние мелочи на сообщения (только в новогодний сезон). Ничего не объявляется заранее.
 */
import crypto from 'node:crypto';
import { AttachmentBuilder } from 'discord.js';
import { db, kv, getUser } from './db.js';
import { nyOn, season } from './newyear.js';
import { local } from './time.js';
import { Raster } from './pixel.js';
import { addCoins, COIN } from './economy.js';
import { info } from './logger.js';

const rnd = (n) => crypto.randomInt(n);
const nameOf = (id) => getUser(id)?.display_name || getUser(id)?.username || 'кто-то';
const once = (key) => { if (kv.get(key)) return false; kv.set(key, Date.now()); return true; };
const dmOr = async (msg, text) => { try { await msg.author?.send?.(text); } catch { /* закрытая личка — ничего */ } };

/* золотая снежинка: очень редко, не больше двух в день на весь сервер */
function golden(msg, d, L) {
  if (rnd(400)) return null;
  const k = `fr:gold:${L.key}`, n = kv.get(k) || 0;
  if (n >= 2) return null;
  kv.set(k, n + 1);
  const coins = 40 + rnd(41);
  addCoins(d.authorId, coins, 'золотая снежинка');
  msg.react?.('✨').catch(() => {}); msg.react?.('❄️').catch(() => {});
  dmOr(msg, `✨❄️ На твоё сообщение опустилась **золотая снежинка**. Такие падают пару раз в день на весь сервер. +${coins} ${COIN}`);
  return 'golden';
}

/* холодно → какао (раз в день на человека) */
const COLD = /(холодн|замёрз|замерз|мороз|дубак|окоченел)/i;
function cocoa(msg, d, L) {
  if (!COLD.test(d.content || '') || !once(`fr:cocoa:${d.authorId}:${L.key}`)) return null;
  addCoins(d.authorId, 10, 'какао от Клода');
  msg.react?.('☕').catch(() => {});
  return 'cocoa';
}

/* ночная сова: пишешь в 3–5 утра — тихая награда раз за сезон */
function owl(msg, d, L) {
  if (L.h < 3 || L.h >= 5 || !once(`fr:owl:${season()}:${d.authorId}`)) return null;
  addCoins(d.authorId, 50, 'зимняя ночь');
  msg.react?.('🌙').catch(() => {});
  dmOr(msg, `🌙 Пока все спят, за окном тихо падает снег… Держи ${50} ${COIN} — за компанию этой ночью.`);
  return 'owl';
}

/* первое сообщение нового года (с 00:00 до 00:30) */
function firstOfYear(msg, d, L) {
  if (!(L.m === 1 && L.d === 1 && L.h === 0 && L.min < 30) || !once(`fr:first:${L.y}`)) return null;
  addCoins(d.authorId, 200, 'первое сообщение года');
  msg.react?.('🥇').catch(() => {}); msg.react?.('🎆').catch(() => {});
  msg.reply?.({ content: `🎆 **${nameOf(d.authorId)}** — первое сообщение ${L.y} года на сервере! +200 ${COIN}`, allowedMentions: { parse: [] } }).catch(() => {});
  return 'first';
}

/* снеговик: трое разных людей за 10 минут написали «снеговик» */
const SNOWMAN = /снегови/i;
export function renderSnowman(names = []) {
  const W = 240, H = 260, k = 4, r = new Raster(W, H, '#1a2d55');
  for (let i = 0; i < 50; i++) r.rect((i * 97) % W, (i * 53) % (H - 50), 2, 2, '#ffffff');
  r.rect(0, H - 50, W, 50, '#e8f1ff');
  const cx = W / 2;
  const ball = (cy, rad) => { for (let y = -rad; y <= rad; y++) for (let x = -rad; x <= rad; x++) if (x * x + y * y <= rad * rad) r.rect(cx + x * k, cy + y * k, k, k, x * x + y * y > (rad - 1) ** 2 ? '#b8cbe6' : '#ffffff'); };
  ball(H - 50 - 9 * k, 9); ball(H - 50 - 23 * k, 6); ball(H - 50 - 33 * k, 4);
  const hy = H - 50 - 33 * k;
  r.rect(cx - 2 * k, hy - k, k, k, '#111'); r.rect(cx + k, hy - k, k, k, '#111');
  r.rect(cx, hy, 3 * k, k, '#ff8a3d');
  r.rect(cx - 4 * k, hy - 5 * k, 8 * k, k, '#222'); r.rect(cx - 3 * k, hy - 9 * k, 6 * k, 4 * k, '#222');
  r.rect(cx - 5 * k, hy + 3 * k, 10 * k, 2 * k, '#e5484d');
  for (let i = 0; i < 3; i++) r.rect(cx - k / 2, H - 50 - 25 * k + i * 3 * k, k, k, '#111');
  r.text(names.slice(0, 3).join(', ').slice(0, 36), W / 2, H - 32, { k: 1, color: '#284a7a', align: 'center' });
  r.text('СЛЕПИЛИ ВМЕСТЕ', W / 2, H - 18, { k: 2, color: '#284a7a', align: 'center' });
  return r.png();
}
function snowman(msg, d, L) {
  if (!SNOWMAN.test(d.content || '')) return null;
  const k = `fr:sm:${d.channelId}`, now = d.createdAt || Date.now();
  const list = (kv.get(k) || []).filter((x) => now - x.t < 10 * 60e3 && x.u !== d.authorId);
  list.push({ u: d.authorId, t: now });
  kv.set(k, list);
  if (list.length < 3 || kv.get(`fr:smday:${L.key}`)) return null;
  kv.set(`fr:smday:${L.key}`, true); kv.set(k, []);
  for (const x of list) addCoins(x.u, 25, 'слепили снеговика');
  const names = list.map((x) => nameOf(x.u));
  msg.channel?.send?.({ content: `⛄ Вы втроём так часто говорили про снеговика, что он слепился сам! **${names.join(', ')}** — по 25 ${COIN}`, files: [new AttachmentBuilder(renderSnowman(names), { name: 'snowman.png' })], allowedMentions: { parse: [] } }).catch(() => {});
  return 'snowman';
}

/** На каждое сообщение человека; возвращает, что случилось (для логов и тестов) */
export function frostOnMessage(msg, d) {
  if (!d?.authorId || d.isBot || !nyOn(d.createdAt || Date.now())) return null;
  const L = local(d.createdAt || Date.now());
  for (const f of [firstOfYear, snowman, owl, cocoa, golden]) {
    const r = f(msg, d, L);
    if (r) { info(`❄ ${r}: ${nameOf(d.authorId)}`); return r; }
  }
  return null;
}
void db;
