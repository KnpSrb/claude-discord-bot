/**
 * 🚫 Бан-ворды: слуры (национальность, ориентация), нацистские лозунги и вся тема войны на Украине. Обычный мат не трогаем.
 *  • Чат: сообщение удаляется (право «Управлять сообщениями»), 1-й раз за сутки — предупреждение, повтор — тайм-аут
 *    timeoutMin [10, 30, 60] мин. Проверяется ДО того, как Клод запомнит сообщение и ответит на него (banGate в bot.js),
 *    и при редактировании сообщения (banOnEdit).
 *  • Войс: каждый раз — сразу выкинуть из войса. С 7-го выкидывания за неделю — в ЛС предупреждение о бане,
 *    на 10-й — бан на сервере (владельца бота и сервера не баним).
 *  • Во всех сообщениях пишем, за какое слово (в общем чате — под спойлером).
 * Список правится в панели: одно слово/фраза на строку, «*» — любые буквы («хохл*»).
 * Ловим обходы: «п и д о р», «п.и.д.о.р», «пиииидор», «п**и**дор», невидимые символы, латиница-двойники (пидoр), «пiдор».
 */
import { db, kv } from './db.js';
import { getSettings, updateSettings } from './settings.js';
import { info, warn } from './logger.js';
import { modGif } from './modgifs.js';
import { modlog, newReport, reportRow } from './modlog.js';

export const DEFAULT_WORDS = [
  // национальность
  'хач', 'хачи', 'хачей', 'хачам', 'хачами', 'хачом', 'хачик*', 'хачьё', 'хачье', 'хачуган*', 'чурка', 'чурки', 'чурку', 'чуркой', 'чурок', 'чуркам', 'чурками', 'чуркобес*',
  'жид', 'жида', 'жиду', 'жиды', 'жидов', 'жидам', 'жидами', 'жидовк*', 'жидяр*', 'жидовск*', 'жидовня', 'жидовье', 'жидомасон*', 'жидобандер*',
  'чучмек*', 'черномаз*', 'чернозад*', 'чернож*п*', 'узкоглаз*', 'нерусь', 'неруси', 'нерусью', 'негритос*', 'негрил*',
  'хохол', 'хохла', 'хохлу', 'хохлом', 'хохлы', 'хохлов', 'хохлам', 'хохлами', 'хохлушк*', 'хохляц*', 'хохлят*', 'хохлосвин*', 'хохляндия', 'хохляндии', 'москал*', 'кацап*',
  'нигер', 'нигера', 'нигеры', 'нигеров', 'ниггер*', 'нигга', 'нига', 'nigger*', 'nigga*', 'sandnigg*', 'chink', 'chinks', 'kike', 'kikes', 'gook', 'gooks', 'wetback*', 'raghead*', 'towelhead*',
  'hach', 'hachi', 'khach*', 'zhid', 'zhidy', 'zhidov*', 'hohol', 'hohly', 'hohlov', 'khokhol*', 'churka', 'churki', 'moskal*', 'katsap*', 'kacap*',
  // ориентация
  'пидор*', 'пидар*', 'пидр*', 'педик', 'педика', 'педики', 'педиков', 'педрил*', 'педераст*', 'гомик*', 'гомосек*', 'гомосят*', 'заднеприводн*', 'трансух*',
  'faggot*', 'fag', 'fags', 'tranny', 'trannies', 'pidor*', 'pidar*', 'pidr*', 'pedik*', 'gomik*',
  // нацизм
  'зиг хайль', 'зигхайль', 'хайль', 'хайль гитлер', 'слава гитлеру', 'гитлер был прав', 'гитлер прав', 'зиг', 'зига', 'зигу', 'зигой', 'зигани*', 'зиганул*', 'зигануть', 'зигую', 'зигуешь', 'зигует', 'зигуем', 'зигуют', 'зиговать',
  'sieg heil', 'zig hail', 'zig hajl', 'heil', 'heil hitler', 'hail hitler', '1488', '14/88', '14 88', 'white power', 'вайт пауэр', 'белая сила', 'ку клукс клан', 'kkk', 'rahowa',
  // война на Украине — тема под запретом целиком
  'сво', 'svo', 'спецоперац*', 'специальн* военн* операц*', 'военн* операц*', 'войн* на украин*', 'войн* в украин*', 'войн* с украин*', 'войн* за украин*',
  'украинск* войн*', 'войн* с россией', 'войн* россии и украины', 'войн* между россией и украиной', 'вторжени* в украин*', 'ukraine war', 'war in ukraine',
  'всу', 'vsu', 'зсу', 'zsu', 'вэсэу', 'азов', 'азовц*', 'бандеровц*', 'бандеровск*', 'бандеровщин*', 'бандера', 'укропы', 'укропов', 'укропам', 'укры', 'укров', 'украм', 'укрофашист*', 'укронацист*',
  'свидомит*', 'свидомые', 'свидомых', 'свидомым', 'хохлосрач*', 'тероборон*', 'оккупант*', 'денацификац*', 'демилитаризац*',
  'рашист*', 'рашка', 'рашки', 'рашке', 'рашку', 'рашкой', 'русня', 'русню', 'русни', 'русней', 'rusnya', 'rashist*', 'путлер*', 'putler', 'ватник*', 'vatnik*',
  'мобилизац*', 'мобилизов*', 'мобик*', 'чмобик*', 'mobik*', 'своевц*', 'свошник*', 'зетник*', 'z патриот*', 'zov', 'гойда', 'goida', 'gojda', 'ахмат сила', 'чвк вагнер', 'вагнеровц*',
  'русский военный корабль', 'можем повторить', 'донбасс*', 'днр', 'лнр', 'бахмут*', 'авдеевк*', 'мариупол*', 'буча', 'буче', 'бучи', 'крымнаш', 'крым наш',
  'слава украине', 'героям слава', 'слава зсу', 'slava ukraini', 'slava ukraine',
];
const cfg = () => { const s = getSettings().banwords || {}; return { enabled: true, voice: true, timeoutMin: [10, 30, 60], ...s, words: Array.isArray(s.words) ? s.words : DEFAULT_WORDS }; };

/* ============================ поиск ============================ */
let compiled = null, compiledFrom = null;
const esc = (s) => s.replace(/[.+?^${}()|[\]\\/]/g, '\\$&');
// строка «*» или одна буква поймали бы любое сообщение — такие строки пропускаем
const usable = (w) => (w.replace(/[\s*]/g, '').match(/[\p{L}\d]/gu) || []).length >= 2;
function regex() {
  const words = cfg().words;
  if (compiled && compiledFrom === words) return compiled;
  const parts = words.map((w) => String(w).toLowerCase().replace(/ё/g, 'е').trim()).filter((w) => w && usable(w))
    .map((w) => w.split(/\s+/).map((t) => esc(t).replace(/\*/g, '\\p{L}*')).join('[\\s.,!-]*'));
  // «_» считаем частью слова: ники и идентификаторы (hamam_..._pidoras_148852) — не слово
  compiled = parts.length ? new RegExp(`(?<![\\p{L}\\d_])(?:${parts.join('|')})(?![\\p{L}\\d_])`, 'giu') : null;
  compiledFrom = words;
  return compiled;
}
// латиница ↔ кириллица в «смешанных» словах (пидoр с латинской o, nіggеr с кириллицей)
const TO_CYR = { a: 'а', o: 'о', e: 'е', p: 'р', c: 'с', x: 'х', y: 'у', k: 'к', m: 'м', t: 'т', h: 'н', b: 'в', u: 'и', i: 'и', '0': 'о', '1': 'и', '3': 'з' };
const TO_LAT = { а: 'a', о: 'o', е: 'e', р: 'p', с: 'c', х: 'x', у: 'y', к: 'k', м: 'm', т: 't', н: 'h', в: 'b', и: 'i' };
const mixedFix = (t) => t.replace(/[\p{L}\d]+/gu, (w) => {
  if (!/[а-я]/.test(w) || !/[a-z0-9]/.test(w)) return w;
  const cyr = (w.match(/[а-я]/g) || []).length, lat = (w.match(/[a-z]/g) || []).length;
  return cyr >= lat ? w.replace(/[a-z0-9]/g, (ch) => TO_CYR[ch] ?? ch) : w.replace(/[а-я]/g, (ch) => TO_LAT[ch] ?? ch);
});
/** Варианты текста: от «как есть» до полностью нормализованного (каждый следующий включает предыдущие правки) */
function variants(text) {
  const out = [];
  let t = String(text || '').toLowerCase().replace(/ё/g, 'е').replace(/\p{Cf}/gu, '') // невидимые: мягкий перенос, нулевой пробел и т.п.
    .replace(/[іїı]/g, 'и').replace(/є/g, 'е').replace(/ґ/g, 'г');
  out.push(t);
  t = t.replace(/(?<=[\p{L}\d])[*_~|`]+(?=[\p{L}\d])/gu, ''); out.push(t);                  // п**и**дор, п||и||дор
  t = mixedFix(t); out.push(t);                                                                // пидoр (латинская o)
  t = t.replace(/(?<![\p{L}\d])(?:[\p{L}\d][\s.\-_*·|]+){2,}[\p{L}\d](?![\p{L}\d])/gu, (m) => m.replace(/[^\p{L}\d]/gu, '')); out.push(t); // п и д о р, С.В.О.
  // растянутые буквы: только 3+ подряд («пиииидор»); 2 не трогаем, иначе распознанное «своо» (своё) станет «сво»
  t = t.replace(/(\p{L})\1{2,}/gu, '$1'); out.push(t);
  return [...new Set(out)];
}
function findIn(t, re) {
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(t))) {
    // заикание и обрыв слова: «сво… свободно», «хач… хачапури» — не считается
    const next = t.slice(m.index + m[0].length).match(/^[\s.,!?…-]*([\p{L}\d]+)/u)?.[1];
    if (next && next !== m[0] && next.startsWith(m[0])) continue;
    if (/^\d+$/.test(m[0]) && next && /^(год|г$)/.test(next)) continue; // «20 апреля 1488 года» — это год
    return m[0];
  }
  return null;
}
/** Найти бан-ворд в тексте → { quote } или null (переключатели чата/войса здесь не учитываются) */
export function banCheck(text) {
  const re = regex();
  if (!re || !text) return null;
  for (const v of variants(text)) { const q = findIn(v, re); if (q) return { quote: q.replace(/[|*_~`]/g, '').trim() }; }
  return null;
}
const spoiler = (q) => `||${q}||`;

/* ============================ чат ============================ */
const hits = (key, uid) => (kv.get(`${key}:${uid}`) || []).filter((t) => Date.now() - t < 864e5);
const addHit = (key, uid) => { const h = [...hits(key, uid), Date.now()]; kv.set(`${key}:${uid}`, h); return h.length; };
/** Всё, что человек «сказал» сообщением: текст (с сырыми <@id>, чтобы ники в упоминаниях не ловились), файлы, стикеры, пересылки */
function textOf(msg) {
  const parts = [msg.content || ''];
  for (const a of msg.attachments?.values?.() || []) parts.push(a.name || '');
  for (const s of msg.stickers?.values?.() || []) parts.push(s.name || '');
  for (const s of msg.messageSnapshots?.values?.() || []) parts.push(s.content ?? s.message?.content ?? '');
  return parts.join(' ').replace(/<a?:(\w+):\d+>/g, ' $1 ').replace(/<[@#][!&]?\d+>/g, ' ');
}
function logChat(data, quote, action, note) {
  try {
    db.prepare('INSERT INTO cmod_log (user_id, user_name, ts, text, quote, points, action, note) VALUES (?,?,?,?,?,?,?,?)')
      .run(data.authorId, data.authorName, Date.now(), String(data.content || '').slice(0, 300), quote, 0, `бан-ворд: ${action}`, note || null);
  } catch (e) { warn(`Бан-ворды: журнал (${e.message})`); }
}
/**
 * Вызывается в bot.js ДО того, как сообщение попадёт в память Клода, начислит монеты и получит ответ.
 * true — сообщение с бан-вордом: дальше его не обрабатываем.
 */
export function banGate(msg, data) {
  if (cfg().enabled === false || data.isDM || msg.author?.bot) return false;
  const hit = banCheck(textOf(msg));
  if (!hit) return false;
  banChat(msg, data, hit).catch((e) => warn(`Бан-ворды: ${e.message}`));
  return true;
}
/** Отредактированное сообщение: наказываем, только если бан-ворд появился именно при правке */
export function banOnEdit(msg, data, oldMsg) {
  if (cfg().enabled === false || msg.author?.bot || !msg.guild) return false;
  const hit = banCheck(textOf(msg));
  if (!hit) return false;
  const was = oldMsg && !oldMsg.partial ? textOf(oldMsg) : String(db.prepare('SELECT content FROM messages WHERE id = ?').get(msg.id)?.content ?? '').replace(/@\S+/g, ' ');
  if (banCheck(was)) return false; // было и до правки (или подгрузилось превью ссылки)
  banChat(msg, data, hit, { edited: true }).then((r) => { if (r?.deleted) db.prepare('DELETE FROM messages WHERE id = ?').run(msg.id); }).catch((e) => warn(`Бан-ворды: ${e.message}`));
  return true;
}
export async function banChat(msg, data, hit = banCheck(textOf(msg)), { edited = false } = {}) {
  if (!hit) return null;
  const c = cfg(), uid = data.authorId, name = data.authorName;
  const n = addHit('bw:hits', uid);
  const deleted = await msg.delete().then(() => true).catch(() => false);
  const send = (content) => (deleted ? msg.channel.send({ content, allowedMentions: { parse: [] } }) : msg.reply({ content, allowedMentions: { repliedUser: false, parse: [] } })).catch(() => {});
  const where = edited ? ' (в отредактированном сообщении)' : '';
  let action;
  if (n === 1) {
    action = 'предупреждение';
    await send(`🚫 **${name}**, слово ${spoiler(hit.quote)}${where} здесь под запретом${deleted ? ' — сообщение удалено' : ''}. Повтор за сутки — тайм-аут на ${c.timeoutMin[0]} мин.`);
  } else {
    const mins = c.timeoutMin[Math.min(n - 2, c.timeoutMin.length - 1)];
    const ok = await msg.member?.timeout(mins * 60e3, `Клод: бан-ворд в чате («${hit.quote}»)`).then(() => true).catch((e) => { warn(`Бан-ворды: тайм-аут не выдан (${e.message})`); return false; });
    action = ok ? `тайм-аут ${mins} мин` : 'тайм-аут не удался';
    await send(ok ? `🔇 **${name}** получает тайм-аут на **${mins} мин** за бан-ворд ${spoiler(hit.quote)}${where} (${n}-й раз за сутки).`
      : `🚫 **${name}**, бан-ворд ${spoiler(hit.quote)}${where} уже ${n}-й раз за сутки. (Тайм-аут выдать не смог: ${msg.member?.moderatable === false ? 'твоя роль не ниже моей' : 'нет прав'}.)`);
  }
  const note = (deleted ? 'сообщение удалено' : 'не удалил — нет права «Управлять сообщениями»') + (edited ? ' · после правки' : '');
  logChat(data, hit.quote, action, note);
  info(`🚫 Бан-ворд: ${name} — «${hit.quote}» → ${action} (${note})`);
  modlog({ kind: n === 1 ? 'delete' : 'timeout', uid, name, title: `Бан-ворд в чате (${n}-й раз за сутки)`, where: msg.channel?.name ? `#${msg.channel.name}` : 'чат', quote: hit.quote, action: `${action} · ${note}` });
  return { action, note, quote: hit.quote, deleted };
}

/* ============================ войс ============================ */
const BAN_WARN_AT = 7, BAN_AT = 10; // выкидываний из войса за неделю: с 7-го — предупреждение о бане, на 10-м — бан
async function protectedFromBan(member) {
  if (member.id === member.guild?.ownerId) return true;
  try {
    const app = member.client?.application;
    if (app && !app.owner) await app.fetch();
    return member.id === (app?.owner?.ownerId || app?.owner?.id);
  } catch { return false; }
}
/** Войс: каждый раз — выкинуть из войса, 10-й раз за неделю — бан. Возвращает запись для журнала реплик или null */
export async function banVoice(member, text, announce) {
  if (cfg().voice === false) return null;
  const hit = banCheck(text);
  if (!hit) return null;
  const uid = member.id, word = hit.quote;
  // одна фраза могла разрезаться на два куска — не выкидываем дважды за 10 с
  if (Date.now() - (kv.get(`bw:vlast:${uid}`) || 0) < 10e3) return { verdict: 'hit', quote: word, why: '🚫 бан-ворд', note: 'уже выкинут (10 с)' };
  kv.set(`bw:vlast:${uid}`, Date.now());
  const n = addHit('bw:vhits', uid), ch = member.voice?.channel?.name || 'войс';
  const kicked = await member.voice?.disconnect(`Клод: бан-ворд в войсе («${word}»)`).then(() => true).catch((e) => { warn(`Бан-ворды: не смог выкинуть (${e.message})`); return false; });
  let action = kicked ? 'выкинут из войса (бан-ворд)' : `не удалось выкинуть (бан-ворд) — ${member.moderatable === false ? 'роль не ниже роли Клода' : 'нет права «Перемещать участников»'}`;
  const kicks = (kv.get(`bw:kicks:${uid}`) || []).filter((t) => Date.now() - t < 7 * 864e5);
  const kickTs = Date.now();
  if (kicked) { kicks.push(kickTs); kv.set(`bw:kicks:${uid}`, kicks); }
  const where = `войс «${ch}»`;
  const k = kicks.length;
  let report = null;
  const head = `🚫 **Клод выкинул тебя из войса «${ch}»** за слово «${word}» — оно здесь под запретом${n > 1 ? ` (${n}-й раз за сутки)` : ''}.`;

  // 10-й раз за неделю — бан
  if (kicked && k >= BAN_AT) {
    if (await protectedFromBan(member)) {
      action += ` · ${k}-й раз за неделю, но это владелец — не баню`;
      await member.send({ content: `${head}\n\n⛔ Это ${k}-й раз за неделю. Любого другого Клод уже забанил бы.`, files: modGif('banwarn', { k, max: BAN_AT, mood: 'thinking', title: 'ТЫ ВЛАДЕЛЕЦ :)', sub: ['ДРУГОГО УЖЕ ЗАБАНИЛ БЫ', `ЗА СЛОВО: ${word}`] }) }).catch(() => {});
    } else {
      const rid = newReport({ uid, name: member.displayName, word, text, kickTs, banned: true, guildId: member.guild?.id });
      await member.send({ components: [reportRow(rid)], content: `${head}\n\n⛔ **Это ${k}-й раз за неделю. Клод банит тебя на сервере.** Ты много раз был(а) предупреждён(а). Если Клод ослышался — нажми «Это ошибка», владелец проверит.`, files: modGif('ban', { sub: [`${k} РАЗ ЗА НЕДЕЛЮ`, `ПОСЛЕДНЕЕ: ${word}`] }) }).catch(() => {});
      const banned = await member.ban({ reason: `Клод: ${k} выкидываний из войса за бан-ворды за неделю (последнее — «${word}»)`, deleteMessageSeconds: 0 })
        .then(() => true).catch((e) => { warn(`Бан-ворды: бан не выдан (${e.message})`); return false; });
      action = banned ? `ЗАБАНЕН (${k}-й раз за неделю, «${word}»)` : `бан не удался — ${member.bannable === false ? 'роль не ниже роли Клода' : 'нет права «Банить участников»'}`;
      if (banned) {
        kv.set(`bw:kicks:${uid}`, []); kv.set(`bw:vhits:${uid}`, []);
        await announce?.(`⛔ **${member.displayName}** забанен(а): ${k}-й раз за неделю вылетает из войса за бан-ворды (последний — ${spoiler(word)}).`);
      }
      info(`⛔ Бан-ворды: ${member.displayName} — ${action}`);
      modlog({ kind: 'ban', uid, name: member.displayName, title: `Бан: ${k}-й вылет за бан-ворды за неделю`, where, quote: word, text, action, report: rid });
      return { verdict: 'hit', quote: word, why: '🚫 бан-ворд', action };
    }
  } else {
    const banWarn = k >= BAN_WARN_AT
      ? `\n\n⛔ **Это уже ${k}-й раз за неделю.** На ${BAN_AT}-й Клод **забанит** тебя на сервере — осталось ${BAN_AT - k}. Серьёзно, хватит.`
      : k >= BAN_WARN_AT - 2 ? `\n\n⚠️ Ты вылетаешь уже ${k}-й раз за неделю. На ${BAN_AT}-й раз — бан на сервере.` : '';
    const rid = kicked ? newReport({ uid, name: member.displayName, word, text, kickTs, guildId: member.guild?.id }) : null;
    if (rid) report = rid;
    await member.send({ components: rid ? [reportRow(rid)] : [], content: `${head} Возвращайся, но без него 🙂${banWarn}${rid ? '\n-# Клод ослышался? Нажми «Это ошибка» — владелец проверит запись.' : ''}`, files: k >= BAN_WARN_AT ? modGif('banwarn', { k, max: BAN_AT, sub: [`ЗА СЛОВО: ${word}`, `НА ${BAN_AT}-Й РАЗ - БАН`] }) : modGif('kick', { sub: `ЗА СЛОВО: ${word}` }) }).catch(() => {});
    if (k >= BAN_WARN_AT && kicked) info(`⛔ Бан-ворды: ${member.displayName} выкинут ${k}-й раз за неделю — предупреждён о бане`);
  }
  if (kicked) await announce?.(`🚫 **${member.displayName}** выкинут(а) из войса за бан-ворд ${spoiler(word)}${k >= BAN_WARN_AT ? ` (${k}-й раз за неделю, на ${BAN_AT}-й — бан)` : ''}.`);
  info(`🚫 Бан-ворд в войсе: ${member.displayName} — «${word}» → ${action}`);
  modlog({ kind: 'kick', uid, name: member.displayName, title: `Вылет из войса за бан-ворд${kicked ? ` (${k}-й за неделю)` : ''}`, where, quote: word, text, action, report });
  return { verdict: 'hit', quote: word, why: '🚫 бан-ворд', action };
}

/* ============================ панель ============================ */
export function banPanel() {
  const c = cfg();
  return { enabled: c.enabled !== false, voice: c.voice !== false, words: c.words, timeoutMin: c.timeoutMin, isDefault: !Array.isArray(getSettings().banwords?.words), banAt: BAN_AT, warnAt: BAN_WARN_AT };
}
export function banSetConfig(p = {}) {
  const v = {};
  if (typeof p.enabled === 'boolean') v.enabled = p.enabled;
  if (typeof p.voice === 'boolean') v.voice = p.voice;
  if (p.reset === true) v.words = null;
  else if (Array.isArray(p.words)) v.words = [...new Set(p.words.map((w) => String(w).trim().slice(0, 60)).filter((w) => w && usable(w)))].slice(0, 800);
  if (Array.isArray(p.timeoutMin)) v.timeoutMin = p.timeoutMin.slice(0, 3).map((x) => Math.max(1, Math.min(10080, Math.round(Number(x) || 10))));
  updateSettings({ banwords: v });
  compiled = null;
  return banPanel();
}
export function banForgive(uid) { for (const k of ['bw:hits', 'bw:vhits', 'bw:kicks']) kv.set(`${k}:${uid}`, []); return { ok: true }; }
