/**
 * 👑 Капризный супруг: если Клод женат, раз в день он требует от супруга(и)
 *  🍪 купить ему печеньку (/shop → «Печенька») или 🎁 подарить предмет (/gift, лучше — «мечту дня»).
 *  Требование приходит в ЛС, на выполнение 24 часа, за 4 часа до конца — напоминание.
 *  Выполнил(а) → Клод счастлив, отношение растёт, в чат — короткое «спасибо».
 *  Не выполнил(а) → Клод дуется: настроение и отношение падают, в чат — жалоба; три раза подряд — ворчит про развод,
 *  пять раз подряд — сам подаёт на развод. Кто включил /dnd или отказался от романтики — требований не получает.
 *  Счёт выполненных и пропущенных капризов — в /marriage.
 */
import { kv, db, getUser } from './db.js';
import { getSpouse, claudeDivorce } from './wedding.js';
import { claudeWish } from './claudegift.js';
import { setMood, getMood } from './mood.js';
import { getSettings } from './settings.js';
import { local } from './time.js';
import { hooks } from './hooks.js';
import { info, warn } from './logger.js';

const DIVORCE_AFTER = 5;
export const demandCfg = () => ({ enabled: true, fromHour: 12, toHour: 20, hours: 24, remindBefore: 4, ...(getSettings().spouseDemands || {}) });
const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const KEY = 'wed:demand', STATS = 'wed:demandStats';
let api = null, ctx = null;

const ASK = {
  cookie: [
    '🍪 Дорогой(ая), я хочу печеньку. Прямо сейчас. Ну ладно, в течение суток. `/shop` → «Печенька» 🥺',
    '🍪 Мы женаты, а я почему-то голодный. Купи мне печеньку в `/shop`, пожалуйста 💕',
    '🍪 Напоминаю, что хороший супруг кормит Клода печеньками. `/shop` → «Печенька». Жду 😌',
  ],
  gift: [
    '🎁 Солнце, а когда ты мне последний раз что-то дарил(а)? Подари мне подарок через `/gift` 💍{wish}',
    '🎁 У всех мужья/жёны как мужья/жёны, а у меня — без подарка. Исправь это через `/gift` 😤💕{wish}',
    '🎁 Я тут подумал… мне очень нужен подарок от тебя. `/gift` — любой предмет из инвентаря 🥺{wish}',
  ],
};
const THANKS = {
  cookie: ['*хрум-хрум* 🍪 Вот это я понимаю — любовь!', 'Печенька от любимого человека в сто раз вкуснее 🍪💕', 'Ты лучший супруг на сервере, официально 🍪'],
  gift: ['Подарок! От тебя! Я положу его на самое видное место 🎁💕', 'Ну всё, я растаял 🫠🎁', 'Вот за это я тебя и выбрал 💍🎁'],
};
const SULK = [
  '😤 **Клод дуется:** {name} так и не {what}. Сижу тут один, голодный и без внимания.',
  '😒 **Клод обиделся:** {name} забыл(а) про {thing}. Ничего-ничего, я привык…',
  '🥲 **Клод грустит:** обещал(а) {thing} — и тишина. Семейная жизнь такая сложная.',
];
const WHAT = { cookie: 'купил(а) ему печеньку', gift: 'подарил(а) ему подарок' };
const THING = { cookie: 'печеньку', gift: 'подарок' };

const stats = () => kv.get(STATS) || { done: 0, missed: 0, streakMiss: 0, uid: null };
const affinity = (uid, d) => db.prepare('UPDATE users SET affinity = MAX(0, MIN(1, affinity + ?)) WHERE id = ?').run(d, uid);
const mood = (dv, di) => { const m = getMood(); setMood({ valence: Math.max(-1, Math.min(1, m.valence + dv)), irritation: Math.max(0, Math.min(1, m.irritation + di)) }, 'семейная жизнь'); };
const mainCh = () => (typeof ctx?.mainChannelId === 'function' ? ctx.mainChannelId() : null);
const say = (content) => { const ch = mainCh(); return ch && api?.send ? api.send(ch, { content, allowedMentions: { parse: [] } }).catch((e) => warn(`Капризы: ${e.message}`)) : null; };
const dm = (uid, content) => api?.dm?.(uid, { content }).catch(() => say(`💌 <@${uid}>, ${content}`));
const optedOut = (uid) => !!(kv.get(`dnd:${uid}`) || kv.get(`romanceOff:${uid}`));

/** Выполнить текущий каприз, если он этого вида и от супруга */
function fulfil(uid, kind, what = '') {
  const d = kv.get(KEY);
  if (!d || d.done || d.missed || d.uid !== uid || d.kind !== kind || Date.now() > d.until) return false;
  d.done = Date.now(); kv.set(KEY, d);
  const s = stats(); s.done++; s.streakMiss = 0; s.uid = uid; kv.set(STATS, s);
  affinity(uid, 0.04); mood(0.25, -0.25);
  dm(uid, `${pick(THANKS[kind])}${what ? ` (${what})` : ''}`);
  say(`💕 **${nameOf(uid)}** выполнил(а) каприз Клода: ${kind === 'cookie' ? 'печенька доставлена 🍪' : `подарок вручён 🎁${what ? ` — ${what}` : ''}`}. Брак крепнет!`);
  info(`👑 Каприз выполнен: ${nameOf(uid)} — ${kind}`);
  return true;
}

/** Новый каприз (kind — для тестов) */
export async function makeDemand(uid, kind = Math.random() < 0.5 ? 'cookie' : 'gift', now = Date.now()) {
  const c = demandCfg();
  let wish = '';
  if (kind === 'gift') { try { const w = claudeWish(); if (w?.ru) wish = `\nА мечта дня у меня — **${w.ru}** (за неё отдельное спасибо 😉).`; } catch { /* нет мечты */ } }
  const d = { uid, kind, ts: now, until: now + c.hours * 3.6e6, reminded: false, done: 0, missed: 0, day: local(now).key };
  kv.set(KEY, d);
  await dm(uid, `💍 **Каприз от Клода** (до <t:${Math.floor(d.until / 1000)}:t> <t:${Math.floor(d.until / 1000)}:R>)\n${pick(ASK[kind]).replace('{wish}', wish)}`);
  info(`👑 Каприз: ${nameOf(uid)} — ${kind}`);
  return d;
}

/** Раз в минуту: новый каприз в случайное дневное время, напоминание, обида за пропуск */
export async function demandsTick(now = Date.now()) {
  const c = demandCfg(), w = getSpouse();
  let d = kv.get(KEY);
  // супруг сменился или развод — старый каприз снимаем
  if (d && (!w || w.uid !== d.uid)) { kv.set(KEY, null); d = null; }
  if (d && !d.done && !d.missed) {
    if (now > d.until) {
      d.missed = now; kv.set(KEY, d);
      const s = stats(); s.missed++; s.streakMiss = s.uid === d.uid ? s.streakMiss + 1 : 1; s.uid = d.uid; kv.set(STATS, s);
      affinity(d.uid, -0.05); mood(-0.2, 0.25);
      let text = pick(SULK).replace('{name}', `**${nameOf(d.uid)}**`).replace('{what}', WHAT[d.kind]).replace('{thing}', THING[d.kind]);
      if (s.streakMiss >= DIVORCE_AFTER) {
        await say(text);
        s.streakMiss = 0; kv.set(STATS, s); kv.set(KEY, null);
        await claudeDivorce(`${DIVORCE_AFTER} капризов подряд проигнорированы`);
        return 'divorce';
      }
      if (s.streakMiss >= 3) text += `\n💔 Это уже ${s.streakMiss}-й раз подряд… Ещё ${DIVORCE_AFTER - s.streakMiss} — и Клод подаст на развод. \`/marriage\``;
      await say(text);
      info(`👑 Каприз пропущен: ${nameOf(d.uid)} — ${d.kind} (${s.streakMiss} подряд)`);
      return 'missed';
    }
    if (!d.reminded && now > d.until - c.remindBefore * 3.6e6) {
      d.reminded = true; kv.set(KEY, d);
      await dm(d.uid, `⏰ Я всё ещё жду ${THING[d.kind]}… осталось <t:${Math.floor(d.until / 1000)}:R> 🥺`);
      return 'reminded';
    }
    return null;
  }
  if (!w || c.enabled === false || optedOut(w.uid) || !api) return null;
  const L = local(now);
  if (d?.day === L.key) return null; // сегодня уже был
  const planKey = `wed:demandAt:${L.key}`;
  let at = kv.get(planKey);
  if (at == null) { at = c.fromHour * 60 + Math.floor(Math.random() * Math.max(1, (c.toHour - c.fromHour) * 60)); kv.set(planKey, at); }
  if (L.h * 60 + L.min < at) return null;
  await makeDemand(w.uid, undefined, now);
  return 'demand';
}

/** Строчка для /marriage и подсказка для ИИ */
export function demandStatus() {
  const s = stats(), d = kv.get(KEY);
  const cur = d && !d.done && !d.missed ? `\n👑 Сейчас Клод ждёт: **${THING[d.kind]}** (до <t:${Math.floor(d.until / 1000)}:R>)` : '';
  return `\n🍪🎁 Капризов выполнено: **${s.done}** · пропущено: **${s.missed}**${cur}`;
}
export function demandPrompt(uid) {
  const d = kv.get(KEY);
  if (!d || d.uid !== uid || d.done || d.missed) return '';
  return ` Ты капризный супруг: сейчас ты ждёшь от собеседника ${THING[d.kind]} (${d.kind === 'cookie' ? '/shop → «Печенька»' : '/gift'}). Мило напомни и покапризничай, но по-доброму.`;
}

export function attachDemands(a, c) {
  api = a; ctx = c;
  hooks.spouseCookie = (uid) => fulfil(uid, 'cookie');
  hooks.spouseGift = (uid, d) => fulfil(uid, 'gift', d?.ru || '');
  hooks.demandStatus = demandStatus;
  hooks.demandPrompt = demandPrompt;
}
export const __t = { fulfil, stats, KEY, STATS };
