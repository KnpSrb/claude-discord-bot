/**
 * Кастомные пиксельные гифки для ЛС модерации. Каждый раз — случайная комбинация «вариант анимации × стиль».
 *  kick     — выкинули из войса (12 вариантов)
 *  ban      — бан (11)
 *  banwarn  — «почти бан», счётчик k/max (10)
 *  insult   — не обзывайся (10)
 *  illegal  — так нельзя (10)
 * Стилей — 24 (src/modgif/styles.js). opts: { sub, title, k, max, mood, variant, style }.
 * modGif(kind, opts) → [AttachmentBuilder]; при ошибке — обычная гифка-эмоция Клода.
 */
import { AttachmentBuilder } from 'discord.js';
import { rastersToGif } from './pixel.js';
import { spriteGifPath } from './sprites.js';
import { warn } from './logger.js';
import { styledFrame, finish, resetSprites } from './modgif/core.js';
import { STYLES } from './modgif/styles.js';
import { KICK } from './modgif/kick.js';
import { BAN_SCENES } from './modgif/ban.js';
import { WARN } from './modgif/warn.js';
import { INSULT } from './modgif/insult.js';
import { ILLEGAL } from './modgif/illegal.js';

export const SCENES = { kick: KICK, ban: BAN_SCENES, banwarn: WARN, insult: INSULT, illegal: ILLEGAL };
export const KIND_NAMES = { kick: 'Выкинули из войса', ban: 'Бан', banwarn: 'Почти бан (k/10)', insult: 'Не обзывайся', illegal: 'Так нельзя' };
const TITLES = {
  kick: ['ВЫКИНУТ ИЗ ВОЙСА!', 'ВОН ИЗ ВОЙСА!', 'ВЫЛЕТ!', 'ПОКА-ПОКА!'],
  ban: ['ЗАБАНЕН!', 'БАН!', 'ДО СВИДАНИЯ!'],
  banwarn: ['ПОЧТИ БАН!', 'ОСТОРОЖНО!', 'ПОСЛЕДНИЙ ШАНС!'],
  insult: ['НЕ ОБЗЫВАЙСЯ!', 'ПОЛЕГЧЕ!', 'БЕЗ ОСКОРБЛЕНИЙ!'],
  illegal: ['ТАК НЕЛЬЗЯ!', 'СТОП!', 'ЗАПРЕЩЕНО!'],
};
const MOOD = { kick: 'angry', ban: 'angry', banwarn: 'shocked', insult: 'sad', illegal: 'shocked' };
const DEFAULT_SUB = { insult: 'ДАВАЙ ПО-ДОБРОМУ :)' };

// случайно, но не тот же, что в прошлый раз
const last = new Map();
function pick(list, key) {
  if (list.length === 1) return list[0];
  let x;
  do x = list[Math.floor(Math.random() * list.length)]; while ((x.id ?? x) === last.get(key));
  last.set(key, x.id ?? x);
  return x;
}

const cache = new Map();
/** Собрать гифку → { buf, kind, variant, style, title } */
export function renderModGif(kind, opts = {}) {
  const list = SCENES[kind] ? SCENES[kind] : (kind = 'kick', KICK);
  const sc = list.find((s) => s.id === opts.variant) || pick(list, `v:${kind}`);
  const S = STYLES.find((s) => s.id === opts.style) || pick(STYLES, 'style');
  const title = opts.title || pick(TITLES[kind], `t:${kind}`);
  const sub = opts.sub ?? sc.sub ?? DEFAULT_SUB[kind] ?? null;
  const o = { k: 7, max: 10, ...opts };
  const key = [kind, sc.id, S.id, title, JSON.stringify(sub), o.k, o.max, o.mood].join('|');
  if (cache.has(key)) return { ...cache.get(key) };
  resetSprites();
  const c = { S, o, mood: opts.mood || sc.mood || MOOD[kind] };
  const n = sc.n || 12, frames = [], delays = [];
  for (let f = 0; f < n; f++) {
    const r = styledFrame(S, f);
    sc.draw(r, f, c);
    finish(r, S, f, title, sub);
    frames.push(r);
    delays.push(sc.delay ? sc.delay(f, n) : f === n - 1 ? 80 : 10);
  }
  const res = { buf: rastersToGif(frames, delays, { loop: true }), kind, variant: sc.id, style: S.id, title };
  cache.set(key, res);
  if (cache.size > 48) cache.delete(cache.keys().next().value);
  return { ...res };
}
/** Вложение для files: случайная кастомная гифка; если что-то сломалось — обычная гифка-эмоция Клода */
export function modGif(kind, opts = {}) {
  try {
    const { buf, variant, style } = renderModGif(kind, opts);
    return [new AttachmentBuilder(buf, { name: `claude-${kind}-${variant}-${style}.gif` })];
  } catch (e) {
    warn(`Гифка модерации (${kind}): ${e.message}`);
    const mood = opts.mood || MOOD[kind] || 'neutral';
    return [new AttachmentBuilder(spriteGifPath(mood), { name: `claude-${mood}.gif` })];
  }
}
/** Кадры (для превью и проверок) */
export function modGifFrames(kind, opts = {}) {
  const sc = (SCENES[kind] || KICK).find((s) => s.id === opts.variant) || (SCENES[kind] || KICK)[0];
  const S = STYLES.find((s) => s.id === opts.style) || STYLES[0];
  resetSprites();
  const c = { S, o: { k: 7, max: 10, ...opts }, mood: opts.mood || sc.mood || MOOD[kind] };
  return Array.from({ length: sc.n || 12 }, (_, f) => { const r = styledFrame(S, f); sc.draw(r, f, c); finish(r, S, f, opts.title || TITLES[kind]?.[0], opts.sub ?? sc.sub ?? DEFAULT_SUB[kind]); return r; });
}
/** Каталог для панели */
export function modGifCatalog() {
  const kinds = Object.entries(SCENES).map(([id, list]) => ({ id, name: KIND_NAMES[id], variants: list.map((s) => ({ id: s.id, name: s.name })) }));
  const variants = kinds.reduce((n, k) => n + k.variants.length, 0);
  return { kinds, styles: STYLES.map((s) => ({ id: s.id, name: s.name })), total: { variants, styles: STYLES.length, combos: variants * STYLES.length } };
}
