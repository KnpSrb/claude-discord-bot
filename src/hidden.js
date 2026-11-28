/**
 * ❔ Тайные предметы. Нигде не перечислены: ни в лавке, ни в рецептах, ни в коллекции (пока не найдёшь),
 * ни в счётчике «всего видов». Появляются только при особых условиях — см. хуки ниже.
 * Владельцу бота не рассказываем — пусть находят сами.
 */
import { db, kv, getUser } from './db.js';
import { CATALOG, CATS } from './catalog.js';
import { addItem, noteCatch, removeItem } from './items.js';
import { addCoins, wallet, COIN } from './economy.js';
import { counter, bump } from './levels.js';
import { local } from './time.js';
import { info } from './logger.js';
import crypto from 'node:crypto';
import { getMood } from './mood.js';
import { hooks } from './hooks.js';

const rand01 = () => crypto.randomInt(1_000_000) / 1_000_000;
const nameOf = (id) => getUser(id)?.display_name || 'кто-то';

CATS.secret = { ru: 'Тайное', em: '❔' };
const L = 'legendary', E = 'epic';
const HIDDEN = [
  ['night_pearl', 'Ночная жемчужина', '🦪', L, 300, 'ball', ['#e8e0ff', '#b8a8e8'], { desc: 'Мерцает только в темноте.' }],
  ['golden_ticket', 'Золотой билет', '🎫', L, 250, 'scroll', ['#ffd34d', '#c89a20', '#d97757'], { desc: 'На обороте подпись: «Клод». Можно обменять.', use: { secret: 'ticket' } }],
  ['lucky_13', 'Носок Клода', '🧦', E, 130, 'hat', ['#d97757', '#f4f4f4'], { desc: 'Тот самый, потерянный. Клод думал, что его съела стиральная машина.' }],
  ['cursed_coin', 'Проклятая монета', '🪙', E, 66, 'coin', ['#5a1a35', '#5a1a35', '#e5484d'], { desc: 'Холодная на ощупь. Её тянет подбросить.', use: { secret: 'flip' } }],
  ['void_shard', 'Осколок пустоты', '🕳️', L, 200, 'gem', ['#2a1440', '#0a0612'], { desc: 'Находят только те, у кого в карманах совсем пусто.' }],
  ['diary_page', 'Страница из дневника Клода', '📃', E, 150, 'scroll', ['#f3ebe1', '#6f665d', '#d97757'], { desc: 'Вырванная страница. Почерк очень пиксельный.' }],
  ['duck_king', 'Король уточек', '🦆', L, 350, 'duck', ['#ffd34d', '#ffd34d', '#e5484d'], { desc: 'Пять уточек собрались вместе — и выбрали короля.' }],
  ['echo_shell', 'Ракушка с эхом', '🐚', E, 140, 'shell', ['#bfe6ff', '#62a8ff'], { desc: 'Если приложить к уху — слышно, как кто-то пишет «67».' }],
  ['philosopher_stone', 'Философский камень', '🔴', L, 800, 'gem', ['#c8243a', '#5a0a14'], { desc: 'Превращает камни в золото. Не больше раза в день.', use: { secret: 'alchemy' } }],
  ['pixel_heart', 'Пиксельное сердце', '💗', L, 500, 'heart', ['#ff7eb6', '#e5484d'], { desc: 'Клод отдаёт его только самым близким.' }],
  ['pioneer', 'Знак первооткрывателя', '🧭', L, 400, 'star', ['#ffd34d', '#62a8ff'], { desc: 'Первая легенда на этом сервере была найдена тобой.' }],
  ['mirror_shard', 'Осколок зеркала', '🪞', E, 120, 'gem', ['#e0f0ff', '#9ab8d0'], { desc: 'Читается одинаково с обеих сторон. Иногда в нём отражается не то, что перед ним.', use: { secret: 'mirror' } }],
  ['owl_feather', 'Перо совы', '🦉', E, 110, 'stick', ['#c8b090'], { desc: 'Совы не спят. И ты тоже.' }],
  ['rain_drop', 'Застывшая капля', '💧', E, 100, 'ball', ['#62a8ff', '#bfe6ff'], { desc: 'Река трижды подряд отдала тебе мусор — и сжалилась.' }],
  ['twin_coin', 'Монета-близнец', '♊', E, 150, 'coin', ['#c9c1b6', '#c9c1b6', '#62a8ff'], { desc: 'Молния дважды бьёт в одно место.' }],
  ['black_cat', 'Чёрный кот', '🐈‍⬛', L, 313, 'duck', ['#2a2a30', '#2a2a30', '#ffd34d'], { desc: 'Пятница. 13 минут. Мурр.' }],
  ['rainbow_scale', 'Радужная чешуя', '🌈', L, 350, 'shell', ['#ff7eb6', '#62a8ff'], { desc: 'Сброшена самыми редкими рыбами — когда ты поймал(а) обеих.' }],
  ['perfect_scroll', 'Идеальный свиток', '📜', E, 100, 'scroll', ['#f3ebe1', '#2a2a30', '#ffd34d'], { desc: 'Ровно сто знаков. Ни больше, ни меньше.' }],
  ['quiet_stone', 'Камень тишины', '🤫', E, 140, 'ore', ['#5a5048', '#5a5048', '#a99d8f'], { desc: 'Тот, кто нарушает долгое молчание, иногда находит это.' }],
  ['pi_coin', 'Монета π', '🥧', E, 314, 'coin', ['#ffd34d', '#ffd34d', '#3a6ad9'], { desc: '3,14…' }],
  ['collector_badge', 'Медаль коллекционера', '🎖️', L, 500, 'coin', ['#ff4fd8', '#ff4fd8', '#ffd34d'], { desc: 'Сто разных вещей прошли через твои руки.' }],
  ['dragon_hoard', 'Мешок дракона', '🐉', L, 400, 'giftbox', ['#3f8f4a', '#3f8f4a', '#ffd34d'], { desc: 'Десять тысяч монет. Дракон уважает.' }],
  ['loser_cup', 'Кубок неудачника', '🥄', E, 99, 'trophy', ['#8a8178', '#5a5048'], { desc: 'Десять кейсов подряд — и ничего хорошего. Это тоже достижение.' }],
  ['midnight_key', 'Полночный ключ', '🌑', L, 450, 'key', ['#2a1440'], { desc: 'Открывает дорогие двери ровно в полночь.' }],
  ['claude_photo', 'Фото грустного Клода', '📷', E, 160, 'card', ['#62a8ff', '#2a2a30', '#d97757'], { desc: 'Ты угостил(а) его, когда ему было грустно. Он помнит.' }],
  ['gift_ribbon', 'Лента щедрости', '🎀', L, 300, 'giftbox', ['#ff7eb6', '#ff7eb6', '#ffd34d'], { desc: 'Двадцать подарков другим. Щедрость возвращается.' }],
];
for (const [id, ru, em, rarity, price, icon, pal, extra] of HIDDEN) CATALOG[id] = { id, ru, em, rarity, price, icon, pal, cat: 'secret', hidden: true, ...extra };
export const isHidden = (id) => !!CATALOG[id]?.hidden;

/* ---------- выдача ---------- */
let announce = null; // (text) => void — канал, откуда пришло действие
const has = (uid, id) => !!db.prepare('SELECT 1 FROM fish_seen WHERE user_id = ? AND item = ?').get(uid, id);
/** Выдать тайный предмет. once — только если раньше его не находили */
function grant(uid, id, { once = true } = {}) {
  if (once && has(uid, id)) return null;
  addItem(uid, id, { hidden: 1 });
  noteCatch(uid, id);
  const d = CATALOG[id];
  info(`❔ ${nameOf(uid)} нашёл(ла) тайный предмет ${id}`);
  announce?.(`❔ **${nameOf(uid)}** нашёл(ла) что-то… необычное. Как — не скажу 🤫`);
  return `\n❔ Стоп. Что это? ${d.em} **${d.ru}**… Такого нет ни в одном каталоге. _${d.desc}_`;
}
const withChannel = (it) => { announce = it?.channel ? (t) => it.channel.send({ content: t, allowedMentions: { parse: [] } }).catch(() => {}) : null; };

/* ---------- хуки ---------- */
/** После открытия кейса */
export function onCase(uid, it, prize = null, kind = '') {
  withChannel(it);
  let out = '';
  if (prize) {
    const last = kv.get(`hlast:${uid}`);
    if (last === prize.id && prize.rarity !== 'junk' && prize.rarity !== 'common') out += grant(uid, 'twin_coin') || '';
    kv.set(`hlast:${uid}`, prize.id);
    const low = ['junk', 'common'].includes(prize.rarity) ? (kv.get(`hlow:${uid}`) || 0) + 1 : 0;
    kv.set(`hlow:${uid}`, low);
    if (low >= 10) out += grant(uid, 'loser_cup') || '';
    const t = local();
    if (t.wd === 5 && t.min === 13) out += grant(uid, 'black_cat') || '';
    if (t.h === 0 && t.min < 5 && ['diamond', 'royal', 'cosmic'].includes(kind)) out += grant(uid, 'midnight_key') || '';
  }
  if (wallet(uid).coins === 314) out += grant(uid, 'pi_coin') || '';
  if (counter(uid, 'cases') === 13) out += grant(uid, 'lucky_13') || '';
  if (wallet(uid).coins === 0 && rand01() < 0.5) out += grant(uid, 'void_shard') || '';
  const { h, min } = local();
  if (h === 0 && min === 0) out += grant(uid, 'echo_shell') || '';
  if (String(wallet(uid).coins).endsWith('666')) out += grant(uid, 'cursed_coin', { once: false }) || '';
  return out;
}
/** После заброса */
export function onFish(uid, it, f = null) {
  withChannel(it);
  let out = '';
  const { h, min } = local();
  if (h === 3 && min >= 30 && min < 40 && rand01() < 0.3) out += grant(uid, 'night_pearl') || '';
  if (f) {
    const junk = f.rarity === 'junk' ? (kv.get(`hjunk:${uid}`) || 0) + 1 : 0;
    kv.set(`hjunk:${uid}`, junk);
    if (junk >= 3) out += grant(uid, 'rain_drop') || '';
    if (f.rarity === 'legendary' && has(uid, 'goldfish') && has(uid, 'claudefish')) out += grant(uid, 'rainbow_scale') || '';
  }
  if (wallet(uid).coins === 314) out += grant(uid, 'pi_coin') || '';
  return out;
}
/** На каждое «честное» сообщение */
export function onMessage(uid, msg, data = {}) {
  announce = msg?.channel ? (t) => msg.channel.send({ content: t, allowedMentions: { parse: [] } }).catch(() => {}) : null;
  const text = String(data.content ?? msg?.content ?? '');
  const letters = text.toLowerCase().replace(/[^a-zа-яё0-9]/g, '');
  const found = [];
  if (letters.length >= 7 && letters === [...letters].reverse().join('')) found.push(grant(uid, 'mirror_shard'));
  if ([...text].length === 100) found.push(grant(uid, 'perfect_scroll'));
  if (local().h === 4 && rand01() < 0.2) found.push(grant(uid, 'owl_feather'));
  try {
    const prev = db.prepare('SELECT MAX(created_at) AS t FROM messages WHERE channel_id = ? AND id != ?').get(data.channelId ?? msg?.channelId, data.id ?? msg?.id)?.t;
    if (prev && Date.now() - prev > 12 * 3.6e6) found.push(grant(uid, 'quiet_stone'));
  } catch { /* нет таблицы — пропускаем */ }
  for (const f of found) if (f) msg?.react?.('❔').catch(() => {});
  if (rand01() >= 1 / 2500) return found.filter(Boolean).join('') || null;
  const r = grant(uid, 'golden_ticket', { once: false });
  if (r) msg?.react?.('🎫').catch(() => {});
  return r;
}
/** После угощения Клода */
export function onFeed(uid, it) {
  withChannel(it);
  bump(uid, 'fed_claude');
  if (getMood().label === 'sad') { const p = grant(uid, 'claude_photo'); if (p) return p; }
  return counter(uid, 'fed_claude') >= 30 ? grant(uid, 'diary_page') || '' : '';
}
/** После открытия сундука */
export function onOpen(uid, kind, it, buffs = {}) {
  withChannel(it);
  let out = '';
  if (kind === 'mystic' && buffs.luck && rand01() < 0.2) out += grant(uid, 'philosopher_stone') || '';
  if (kind === 'bottle' && local().h === 0 && rand01() < 0.5) out += grant(uid, 'echo_shell') || '';
  return out;
}
/** Когда человек открывает свой инвентарь */
export function onInvOpen(uid, it) {
  withChannel(it);
  let out = '';
  const ducks = db.prepare("SELECT id FROM inv WHERE user_id = ? AND item = 'duck' AND id NOT IN (SELECT inv_id FROM market) ORDER BY ts LIMIT 5").all(uid);
  if (ducks.length >= 5 && !has(uid, 'duck_king')) { for (const d of ducks) removeItem(d.id); out += grant(uid, 'duck_king') || ''; }
  const kinds = db.prepare('SELECT COUNT(*) AS n FROM fish_seen WHERE user_id = ?').get(uid).n;
  if (kinds >= 100) out += grant(uid, 'collector_badge') || '';
  if (wallet(uid).coins >= 10000) out += grant(uid, 'dragon_hoard') || '';
  const aff = getUser(uid)?.affinity ?? 0;
  if (aff >= 0.95) out += grant(uid, 'pixel_heart') || '';
  return out;
}
/** После подарка другу */
export function onGive(uid, it) {
  withChannel(it);
  return counter(uid, 'gifts_given') >= 20 ? grant(uid, 'gift_ribbon') || '' : '';
}

/** После получения любого предмета: первая легенда на сервере */
export function onGain(uid, def) {
  if (def?.rarity !== 'legendary' || def.hidden || kv.get('firstLegend') || String(uid).startsWith('test-')) return '';
  kv.set('firstLegend', { uid, item: def.id, ts: Date.now() });
  return grant(uid, 'pioneer') || '';
}

/* ---------- использование ---------- */
export function useSecret(uid, item, invIds, gain, it = null) {
  const u = CATALOG[item].use?.secret;
  if (u === 'mirror') return hooks.mirror?.(uid, it) || { text: '🪞 В осколке — только твоё отражение.' };
  if (u === 'ticket') {
    removeItem(invIds[0]);
    gain(uid, 'box_mystic');
    return { text: '🎫 Клод берёт билет, долго его разглядывает… и выносит 🔮 **Мистический кейс**. «Обмен честный».' };
  }
  if (u === 'flip') {
    removeItem(invIds[0]);
    const stake = Math.min(200, wallet(uid).coins);
    if (!stake) return { text: '🪙 Монета падает ребром и исчезает. У тебя всё равно ничего не было 🙃' };
    const win = rand01() < 0.5;
    addCoins(uid, win ? stake : -stake, `проклятая монета: ${win ? 'повезло' : 'не повезло'}`);
    return { text: win ? `🪙 Орёл! Монета рассыпается в пыль, а у тебя **+${stake}** ${COIN}` : `🪙 Решка… Монета хохочет и исчезает вместе с **${stake}** ${COIN} 👻` };
  }
  if (u === 'alchemy') {
    const day = local().key;
    if (kv.get(`alchemy:${uid}`) === day) return { error: 'Камень остывает. Завтра.' };
    const stones = db.prepare("SELECT id FROM inv WHERE user_id = ? AND item = 'stone' AND id NOT IN (SELECT inv_id FROM market) ORDER BY ts LIMIT 5").all(uid);
    if (stones.length < 5) return { error: `Нужно 5 обычных камней (у тебя ${stones.length}). Камень не тратится.` };
    for (const s of stones) removeItem(s.id);
    gain(uid, 'gold_ingot');
    kv.set(`alchemy:${uid}`, day);
    return { text: '🔴 Пять камней вспыхивают — и на ладони 🥇 **Золотой слиток**. Философский камень остаётся с тобой.' };
  }
  return { error: 'Ничего не происходит…' };
}
