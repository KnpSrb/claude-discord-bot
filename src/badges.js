/**
 * 🏅 Достижения и бейджи на банковских картах. Получены один раз — остаются навсегда.
 * Рисуются медальками на карте (до 6 самых редких) и списком в «Мои карты». Новый бейдж — письмо в ЛС.
 */
import { db, kv } from './db.js';
import { warn, info } from './logger.js';
import { scoreOf, tickHooks } from './bank.js';
import { cardDecor, cardsExtras, decorKey, activeCards } from './cards.js';

const st = (k, uid) => kv.get(`stat:${k}:${uid}`) || 0;
const one = (sql, ...a) => { try { return db.prepare(sql).get(...a); } catch { return null; } };
/** rare — чем больше, тем почётнее (порядок на карте) */
export const BADGES = [
  { id: 'score850', emoji: '💯', name: 'Кредитный рейтинг 850', glyph: '850', col: '#ffd34d', rare: 10, test: (u) => Math.max(scoreOf(u), st('maxscore', u)) >= 850 },
  { id: 'ceo', emoji: '🏛️', name: 'Глава ЦБ', glyph: 'ЦБ', col: '#4c8bf5', rare: 9, test: (u) => st('ceo', u) > 0 },
  { id: 'freeze3', emoji: '🧊', name: 'Пережил 3 заморозки', glyph: 'x3', col: '#8fd3ff', rare: 7, test: (u) => st('freeze', u) >= 3 },
  { id: 'castle', emoji: '🏰', name: 'Владелец замка или острова', glyph: 'З', col: '#c79bff', rare: 8, test: (u) => !!one("SELECT 1 FROM estate WHERE user_id = ? AND type IN ('castle','island')", u) },
  { id: 'bjchamp', emoji: '🏆', name: 'Чемпион стола: выиграл турнир по блэкджеку', glyph: '21', col: '#ffd34d', rare: 8, test: (u) => st('bjchamp', u) > 0 },
  { id: 'heist', emoji: '🦹', name: 'Ограбил банк', glyph: '$', col: '#2fbf71', rare: 8, test: (u) => st('heistwin', u) > 0 },
  { id: 'magnate', emoji: '🏪', name: 'Магнат: 3 бизнеса', glyph: 'М', col: '#e8833a', rare: 6, test: (u) => (one('SELECT COUNT(*) AS n FROM biz WHERE user_id = ?', u)?.n || 0) >= 3 },
  { id: 'ipo', emoji: '📈', name: 'Вышел на IPO', glyph: 'IPO', col: '#5ed38a', rare: 5, test: (u) => !!one('SELECT 1 FROM st_list WHERE uid = ?', u) },
  { id: 'worker', emoji: '🛠️', name: 'Трудоголик: 30 смен', glyph: '30', col: '#f5a524', rare: 5, test: (u) => (one('SELECT shifts FROM job WHERE user_id = ?', u)?.shifts || 0) >= 30 },
  { id: 'score750', emoji: '📊', name: 'Отличная кредитная история', glyph: 'A+', col: '#a3e635', rare: 4, test: (u) => Math.max(scoreOf(u), st('maxscore', u)) >= 750 },
  { id: 'cashback', emoji: '💰', name: 'Кэшбэк-мастер: 500 монет кэшбэка', glyph: 'CB', col: '#ffe08a', rare: 4, test: (u) => (one('SELECT SUM(cb_total) AS s FROM cards WHERE user_id = ?', u)?.s || 0) >= 500 },
  { id: 'payer', emoji: '💸', name: '10 переводов по карте', glyph: '10', col: '#22b8cf', rare: 3, test: (u) => (one('SELECT COUNT(*) AS n FROM card_tx WHERE from_uid = ?', u)?.n || 0) >= 10 },
  { id: 'collector', emoji: '💳', name: 'Коллекционер: 4 карты', glyph: '4', col: '#ff7eb6', rare: 3, test: (u) => activeCards(u).length >= 4 },
  { id: 'liq', emoji: '💥', name: 'Ликвидирован на бирже', glyph: '!', col: '#e5484d', rare: 2, test: (u) => st('liq', u) > 0 },
  { id: 'taxpayer', emoji: '🧾', name: 'Честный налогоплательщик: 4 декларации', glyph: 'НП', col: '#9b7bd4', rare: 3, test: (u) => st('filed', u) >= 4 },
  { id: 'voter', emoji: '🗳️', name: 'Голосовал на выборах', glyph: 'V', col: '#7fb3ff', rare: 1, test: (u) => st('voted', u) > 0 },
  { id: 'dodge', emoji: '📵', name: 'Заблокировал коллектора', glyph: 'SOS', col: '#c0392b', rare: 2, test: (u) => st('dodge', u) > 0 },
  { id: 'jailbird', emoji: '⛓️', name: 'Осуждён за ограбление', glyph: 'Ж', col: '#8a8a8a', rare: 2, test: (u) => st('heistfail', u) > 0 },
];
const BY = Object.fromEntries(BADGES.map((b) => [b.id, b]));
export const badgesOf = (uid) => (kv.get(`badges:${uid}`) || []).filter((x) => BY[x.id]);
/** Проверить и выдать новые. Возвращает список новых бейджей */
export function checkBadges(uid) {
  const have = badgesOf(uid), ids = new Set(have.map((x) => x.id)), fresh = [];
  for (const b of BADGES) {
    if (ids.has(b.id)) continue;
    let ok = false;
    try { ok = b.test(uid); } catch (e) { warn(`Бейдж ${b.id}: ${e.message}`); }
    if (ok) { have.push({ id: b.id, ts: Date.now() }); fresh.push(b); }
  }
  if (fresh.length) { kv.set(`badges:${uid}`, have); info(`🏅 ${uid}: ${fresh.map((b) => b.name).join(', ')}`); }
  return fresh;
}
const top = (uid) => badgesOf(uid).map((x) => BY[x.id]).sort((a, b) => b.rare - a.rare).slice(0, 6);

function disc(r, cx, cy, rad, col) {
  for (let dy = -rad; dy <= rad; dy++) { const dx = Math.floor(Math.sqrt(rad * rad - dy * dy)); r.rect(cx - dx, cy + dy, dx * 2, 1, col); }
}
cardDecor.push((r, ox, oy, c) => {
  const bs = top(c.user_id);
  bs.forEach((b, i) => {
    const cx = ox + 428 - 32 - i * 26, cy = oy + 58;
    disc(r, cx, cy + 1, 11, '#000000'); disc(r, cx, cy, 11, '#1a1410'); disc(r, cx, cy, 9, b.col);
    r.text(b.glyph, cx, cy - 3, { k: 1, color: '#14100c', align: 'center' });
  });
});
decorKey.f = (c) => top(c.user_id).map((b) => b.id).join(',');
cardsExtras.push((uid) => {
  checkBadges(uid);
  const have = badgesOf(uid);
  return { name: `🏅 Бейджи (${have.length}/${BADGES.length})`, value: have.length ? have.map((x) => `${BY[x.id].emoji} ${BY[x.id].name}`).join('\n') : '_пока нет — например, 💯 «Кредитный рейтинг 850» или 🧊 «Пережил 3 заморозки». Лучшие бейджи рисуются прямо на карте_', inline: false };
});

let last = 0;
tickHooks.push(async (bot) => {
  if (Date.now() - last < 10 * 60e3) return;
  last = Date.now();
  const uids = db.prepare("SELECT user_id FROM bank UNION SELECT user_id FROM cards WHERE closed = 0 UNION SELECT user_id FROM job UNION SELECT user_id FROM biz").all().map((r) => r.user_id);
  for (const uid of uids) {
    const fresh = checkBadges(uid);
    if (fresh.length && bot?.dm) await bot.dm(uid, { content: `🏅 **Новый бейдж!** ${fresh.map((b) => `${b.emoji} **${b.name}**`).join(', ')}\nОн уже на твоей карте — /bank → «Мои карты» ✨` }).catch(() => {});
  }
});
export function badgesPrompt(uid) {
  const have = uid ? badgesOf(uid) : [];
  return have.length ? ` Бейджи собеседника: ${have.map((x) => BY[x.id].name).join(', ')}.` : '';
}
export const __t = { top };
