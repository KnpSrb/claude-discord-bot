/**
 * 📺 Комикс по чату: Клод превращает живую переписку в страницу пиксельного комикса — как в манге.
 *  • Шапка: название серии, номер, «нарисовал / Клод».
 *  • 4 кадра разной ширины: место действия (улица, комната, природа, ночь, игровой мир, космос),
 *    чиби-персонажи с лицом по эмоции (у каждого своя причёска и одежда, аватарка — значок на табличке),
 *    облачка с хвостиком к говорящему, плашка рассказчика, крупный план с фоном по эмоции и звуком, панчлайн Клода.
 *  • Кадры появляются по очереди (GIF), в конце страница остаётся целиком.
 * Команды: /comic — по последним сообщениям; ПКМ по сообщению → «Комикс Клода» — заканчивается этим сообщением.
 * Автопосты: вид «comic». Нейросеть выбирает момент, сокращает реплики, место и эмоции; без неё — последние реплики.
 */
import { AttachmentBuilder, SlashCommandBuilder, ContextMenuCommandBuilder, ApplicationCommandType, MessageFlags } from 'discord.js';
import { db, getUser, kv } from './db.js';
import { getSettings } from './settings.js';
import { chat } from './ai.js';
import { SPRITE_NAMES } from './sprites.js';
import { renderComic } from './comicart.js';
import { decodePNG } from './pngdecode.js';
import { hash, fmtDate } from './time.js';
import { aiCommandLimit } from './guardian.js';
import { info, warn } from './logger.js';

/* ============================ сценарий ============================ */
const SCENES = ['street', 'room', 'nature', 'night', 'game', 'space'];
const EMOTIONS = ['neutral', 'happy', 'surprised', 'angry', 'sad', 'love', 'sweat', 'question'];
const CLAUDE_LINES = [
  'И ЭТО ВСЁ ПОПАДЁТ В ИСТОРИЮ СЕРВЕРА.', 'Я ПРОСТО БОТ, НО ДАЖЕ Я ЭТО ЗАПОМНИЛ.', 'ПРОДОЛЖЕНИЕ СЛЕДУЕТ...',
  'А Я ВСЁ ЭТО ЗАСКРИНИЛ.', 'КАЖДЫЙ ДЕНЬ ОДНО И ТО ЖЕ. ОБОЖАЮ.', 'ЛУЧШИЙ СЕРИАЛ — ЭТОТ ЧАТ.',
];
const CAPTIONS = ['ТЕМ ВРЕМЕНЕМ В ЧАТЕ...', 'ОБЫЧНЫЙ ДЕНЬ НА СЕРВЕРЕ...', 'А НАЧИНАЛОСЬ ВСЁ НЕВИННО...', 'В ЭТО ЖЕ ВРЕМЯ...'];

const nameOf = (uid, fallback) => getUser(uid)?.display_name || fallback || 'кто-то';
const clean = (s) => String(s || '').replace(/<@!?([\w-]+)>/g, (_, u) => '@' + nameOf(u)).replace(/<a?:(\w+):\d+>/g, '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();

/** Последние реплики людей в канале (до момента before) */
export function pickMessages(ch, { before = Date.now(), limit = 40 } = {}) {
  return db.prepare(`SELECT id, author_id, author_name, content, created_at FROM messages WHERE channel_id = ? AND is_bot = 0 AND created_at <= ?
    AND length(content) >= 2 ORDER BY created_at DESC LIMIT ?`).all(ch, before, limit)
    .reverse().map((m) => ({ ...m, text: clean(m.content), name: nameOf(m.author_id, m.author_name) })).filter((m) => m.text.length >= 2);
}

/** Место действия по словам переписки (когда нейросеть молчит) */
export function guessScene(text) {
  const t = String(text).toLowerCase();
  if (/майн|minecraft|роблокс|террари|блок|крафт|катк|дот|кс\b|игр|фортнайт|валорант/.test(t)) return 'game';
  if (/ноч|спать|сплю|сон|поздно|луна|звёзд|звезд/.test(t)) return 'night';
  if (/космос|планет|ракет|марс|галакт/.test(t)) return 'space';
  if (/лес|дач|рыб|природ|гриб|озер|море|поход/.test(t)) return 'nature';
  if (/улиц|школ|магаз|гуля|город|автобус|дорог/.test(t)) return 'street';
  return 'room';
}
/** Эмоция по тексту реплики */
export function guessEmotion(text) {
  const t = String(text);
  if (/люблю|❤|обожаю|мил/i.test(t)) return 'love';
  if (/бесит|блин|ужас|задолбал|капец|злой|аргх/i.test(t)) return 'angry';
  if (/\(\(|грустн|жаль|печаль/i.test(t)) return 'sad';
  if (/ха(ха)+|лол|xd|ору|\)\)/i.test(t)) return 'happy';
  if (/!\?|\?!|что\?!|чего\?|серьёзно|серьезно|офигеть|вау/i.test(t) || /!{2,}/.test(t)) return 'surprised';
  if (/\?/.test(t)) return 'question';
  return 'neutral';
}
const SFX = { surprised: 'БА-ДУМ!', angry: 'ГРРР!', happy: 'ХА-ХА!', love: 'ТУК-ТУК', sad: 'ЭХ...', question: 'А?!', sweat: 'ГУЛП', neutral: '' };

/** Сценарий: 3 реплики + слово Клода, место действия, эмоции, подпись рассказчика, звук */
export async function scriptComic(msgs, { background = false } = {}) {
  if (msgs.length < 3) return null;
  const all = msgs.map((m) => m.text).join(' ');
  try {
    if (process.env.CLAUDE_NO_AI === '1') throw new Error('без ИИ');
    const res = await chat([
      { role: 'system', content: `${getSettings().persona}\n\nТы рисуешь страницу комикса из 4 кадров по переписке друзей. Выбери самый смешной/живой момент — три реплики подряд или почти подряд, лучше от разных людей. Реплики можно сократить до 70 символов, сохранив смысл и слова автора (не выдумывай за людей). Четвёртый кадр — твоя короткая смешная реакция-панчлайн (до 70 символов). Без оскорблений.
Ответь строго JSON: {"title": "название серии, 2–5 слов", "scene": "одно из: ${SCENES.join(', ')} — где это могло бы происходить",
"caption": "подпись рассказчика к первому кадру, до 40 символов (например «Тем временем в чате...»)",
"panels": [{"i": номер сообщения, "text": "реплика", "emotion": "одно из: ${EMOTIONS.join(', ')}"}, ×3],
"sfx": "звук для третьего кадра, 1–2 слова капсом (БАМ!, ШОК!, ХРЯСЬ) или пусто",
"claude": "твой панчлайн", "mood": "одно из: ${SPRITE_NAMES.join(', ')}"}` },
      { role: 'user', content: msgs.map((m, i) => `${i}. ${m.name}: ${m.text.slice(0, 200)}`).join('\n') },
    ], { json: true, maxTokens: 600, temperature: 0.9, timeoutMs: 25000, deadlineMs: 50000, background });
    const t = res.text, j = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
    const panels = (j.panels || []).filter((p) => Number.isInteger(p.i) && msgs[p.i]).slice(0, 3).map((p) => {
      const text = clean(p.text || msgs[p.i].text).slice(0, 90) || msgs[p.i].text.slice(0, 90);
      return { uid: msgs[p.i].author_id, name: msgs[p.i].name, text, emotion: EMOTIONS.includes(p.emotion) ? p.emotion : guessEmotion(text) };
    });
    if (panels.length === 3 && j.claude) {
      return {
        title: clean(j.title).slice(0, 40) || 'Серия из жизни сервера', panels, claude: clean(j.claude).slice(0, 90),
        mood: SPRITE_NAMES.includes(j.mood) ? j.mood : 'happy', scene: SCENES.includes(j.scene) ? j.scene : guessScene(all),
        caption: clean(j.caption).slice(0, 44) || CAPTIONS[0], sfx: clean(j.sfx).slice(0, 12) || SFX[panels[2].emotion], ai: true,
      };
    }
  } catch (e) { if (!/без ИИ/.test(e.message)) warn(`Комикс: нейросеть не помогла (${e.message}) — беру последние реплики`); }
  const last = msgs.slice(-3), h = hash(last.map((m) => m.id).join());
  const panels = last.map((m) => ({ uid: m.author_id, name: m.name, text: m.text.slice(0, 90), emotion: guessEmotion(m.text) }));
  return { title: 'Серия из жизни сервера', panels, claude: CLAUDE_LINES[h % CLAUDE_LINES.length], mood: 'happy', scene: guessScene(all), caption: CAPTIONS[h % CAPTIONS.length], sfx: SFX[panels[2].emotion], ai: false };
}

/* ============================ аватарки ============================ */
const AV = 16;
const avCache = new Map(); // uid -> { at, canvas }
const q4 = (v) => Math.min(255, Math.round(v / 85) * 85); // 4 уровня на канал — пиксельный вид и мало цветов для GIF
const hex = (r, g, b) => '#' + [r, g, b].map((v) => q4(v).toString(16).padStart(2, '0')).join('');

/** Аватарка 16×16 из картинки RGBA (усреднение блоков) */
export function pixelize({ width, height, rgba }) {
  const px = new Array(AV * AV).fill(null);
  for (let y = 0; y < AV; y++) for (let x = 0; x < AV; x++) {
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    const x0 = Math.floor(x * width / AV), x1 = Math.max(x0 + 1, Math.floor((x + 1) * width / AV));
    const y0 = Math.floor(y * height / AV), y1 = Math.max(y0 + 1, Math.floor((y + 1) * height / AV));
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
      const d = (j * width + i) * 4, al = rgba[d + 3] / 255;
      r += rgba[d] * al; g += rgba[d + 1] * al; b += rgba[d + 2] * al; a += al; n++;
    }
    if (a / n > 0.5) px[y * AV + x] = hex(r / a, g / a, b / a);
  }
  return { w: AV, h: AV, get: (x, y) => px[y * AV + x] };
}
/** Запасная аватарка: симметричный пиксельный узор по id */
export function identicon(uid) {
  const h = hash(uid), h2 = hash(uid + '!');
  const col = hex(80 + (h & 127), 80 + ((h >> 7) & 127), 80 + ((h >> 14) & 127)), bg = hex(30 + (h2 & 31), 30 + ((h2 >> 5) & 31), 40 + ((h2 >> 10) & 31));
  const px = new Array(AV * AV).fill(bg);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) {
    if ((hash(uid + y * 4 + x) & 3) === 0) continue;
    for (const xx of [x, 7 - x]) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) px[(y * 2 + dy) * AV + xx * 2 + dx] = col;
  }
  return { w: AV, h: AV, get: (x, y) => px[y * AV + x] };
}
async function avatarOf(client, uid) {
  const c = avCache.get(uid);
  if (c && Date.now() - c.at < 6 * 3.6e6) return c.canvas;
  let canvas = null;
  try {
    const u = await client?.users?.fetch?.(uid);
    const url = u?.displayAvatarURL?.({ extension: 'png', size: 64, forceStatic: true });
    if (url) {
      const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (r.ok) canvas = pixelize(decodePNG(Buffer.from(await r.arrayBuffer())));
    }
  } catch (e) { warn(`Комикс: аватарка ${uid} — ${e.message}`); }
  canvas ||= identicon(uid);
  avCache.set(uid, { at: Date.now(), canvas });
  return canvas;
}
/** Цвет одежды: самый «цветной» частый цвет аватарки, иначе — по id */
/* Рисование — в comicart.js (чиби-персонажи, места действия, вёрстка страницы) */
export { renderComic };

/** Собрать комикс по каналу. before — до какого момента брать переписку */
export async function makeComic({ client, ch, channelName = '', before = Date.now(), background = false } = {}) {
  const msgs = pickMessages(ch, { before });
  const s = await scriptComic(msgs, { background });
  if (!s) return null;
  for (const p of s.panels) p.av = await avatarOf(client, p.uid);
  const series = (kv.get('comic:n') || 0) + 1;
  kv.set('comic:n', series);
  const { gif } = renderComic(s, { footer: `${channelName ? '#' + channelName + ' - ' : ''}${fmtDate(before)}`, series });
  info(`📺 Комикс #${series} «${s.title}» (${s.scene})${s.ai ? '' : ' (без ИИ)'}`);
  return { ...s, series, file: new AttachmentBuilder(gif, { name: 'claude-comic.gif' }) };
}

/* ============================ команды ============================ */
export const comicCommands = [
  new SlashCommandBuilder().setName('comic').setDescription('📺 Клод нарисует комикс по последним сообщениям чата').toJSON(),
  new ContextMenuCommandBuilder().setName('Комикс Клода').setType(ApplicationCommandType.Message).toJSON(),
];

export async function onComicCommand(it) {
  const menu = it.isMessageContextMenuCommand?.() && it.commandName === 'Комикс Клода';
  if (!menu && it.commandName !== 'comic') return false;
  const lim = aiCommandLimit({ commandName: 'comic', user: it.user });
  if (lim) { await it.reply({ content: lim, flags: MessageFlags.Ephemeral }); return true; }
  await it.deferReply();
  try {
    const before = menu ? it.targetMessage.createdTimestamp + 1 : Date.now();
    const c = await makeComic({ client: it.client, ch: it.channelId, channelName: it.channel?.name || '', before });
    if (!c) { await it.editReply('📺 Для комикса нужно хотя бы три сообщения в этом канале — поболтайте, и я нарисую 🙂'); return true; }
    await it.editReply({ content: `📺 **${c.title}** · серия #${c.series}`, files: [c.file], allowedMentions: { parse: [] } });
  } catch (e) {
    warn(`Комикс: ${e.message}`);
    await it.editReply('📺 Не получилось нарисовать комикс — попробуй ещё раз чуть позже.').catch(() => {});
  }
  return true;
}
