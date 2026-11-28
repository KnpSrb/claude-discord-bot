/**
 * Эффекты зелий и инструментов. Без зависимостей от экономики — его зовут рыбалка, казино, монеты за сообщения.
 *  kv buff:<uid> = { luck: until, haste: until, greed: until, magnet: until, shield: зарядов, compass: зарядов }
 *  Инструменты действуют, пока лежат в инвентаре (берётся лучший).
 */
import { db, kv } from './db.js';

export const BUFF_RU = {
  doublehook: '🪝 Двойной крючок (две рыбы за заброс)',
  luck: '🍀 Удача (редкое ×2)', haste: '⚡ Скорость (ожидание рыбалки ×0.5)', greed: '💰 Жадность (монеты за сообщения ×2)',
  magnet: '🧲 Магнит (находки в чате ×3)', shield: '🛡️ Страховка казино', compass: '🧭 Компас (следующий кейс — только редкое)',
};
const get = (uid) => kv.get(`buff:${uid}`) || {};
export function activeBuffs(uid) {
  const b = get(uid), now = Date.now(), out = {};
  for (const [k, v] of Object.entries(b)) {
    if (['shield', 'compass'].includes(k)) { if (v > 0) out[k] = v; } else if (v > now) out[k] = v;
  }
  return out;
}
export const hasBuff = (uid, key) => !!activeBuffs(uid)[key];
/** «Навсегда» — срок, до которого бафф не кончится (2100 год) */
export const FOREVER = 4102444800000;
export const isForever = (uid, key) => (get(uid)[key] || 0) >= FOREVER;
export function setForever(uid, key) { const b = get(uid); b[key] = FOREVER; kv.set(`buff:${uid}`, b); return FOREVER; }
export function addBuff(uid, key, minutes) {
  const b = get(uid);
  if ((b[key] || 0) >= FOREVER) return b[key]; // уже навсегда
  b[key] = Math.max(b[key] || 0, Date.now()) + minutes * 60e3; // повторное зелье продлевает
  kv.set(`buff:${uid}`, b);
  return b[key];
}
export function addCharge(uid, key, n = 1) { const b = get(uid); b[key] = (b[key] > 0 ? b[key] : 0) + n; kv.set(`buff:${uid}`, b); return b[key]; }
export function useCharge(uid, key) {
  const b = get(uid);
  if (!(b[key] > 0)) return false;
  b[key] -= 1;
  kv.set(`buff:${uid}`, b);
  return true;
}

const owns = (uid, ids) => new Set(db.prepare(`SELECT DISTINCT item FROM inv WHERE user_id = ? AND item IN (${ids.map(() => '?').join(',')})`).all(uid, ...ids).map((r) => r.item));

/** Множители для рыбалки и кейсов: { cd — множитель ожидания, luck — множитель редкого, extra — доп. попыток в день, finds — множитель находок } */
export function gearFor(uid, kind) {
  const o = owns(uid, ['rod_bamboo', 'rod_carbon', 'rod_gold', 'net', 'shovel', 'pick_iron', 'pick_diamond', 'detector', 'lucky_hat']);
  let cd = 1, luck = 1, extra = 0, finds = 1;
  if (kind === 'fish') {
    if (o.has('rod_gold')) { cd = 0.5; luck = 1.5; } else if (o.has('rod_carbon')) { cd = 0.65; luck = 1.2; } else if (o.has('rod_bamboo')) cd = 0.8;
    if (o.has('net')) extra = 2;
  } else {
    // кейсы: кирки дают удачу, металлоискатель — второй бесплатный кейс
    luck = o.has('pick_diamond') ? 1.35 : o.has('pick_iron') ? 1.2 : o.has('shovel') ? 1.1 : 1;
    if (o.has('detector')) extra = 1;
  }
  if (o.has('lucky_hat')) luck *= 1.25;
  const b = activeBuffs(uid);
  if (b.luck) luck *= 2;
  if (b.haste) cd *= 0.5;
  return { cd, luck, extra, finds };
}
