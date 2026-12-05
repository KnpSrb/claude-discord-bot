/**
 * 📣 Клод сам постит разный контент в основной канал: факт, вопрос дня, загадку (ответ под спойлером),
 * «как это было» (старое сообщение из чата), мысль с гифкой настроения, совет по командам, рекомендацию,
 * «выбери одно» с реакциями и пиксель-арт.
 * Раз в 10 минут, днём; не чаще maxPerDay и minGapMin; не постит, если последние 2 сообщения канала — его же
 * (чат молчит — не надо засыпать его контентом) и если 20 минут назад уже был другой автопост.
 * Вид контента не повторяется подряд; без ИИ — берёт заготовки. Настройки — autoPost (types — какие виды включены).
 * Учится: через час после поста считает ответы, реакции и оживление чата и чаще выбирает виды, которые заходят.
 * Тема: если в чате за последний час живой разговор, факт/вопрос/загадка/совет/выбор делаются по этой теме.
 */
import { AttachmentBuilder } from 'discord.js';
import { db, getUser, kv, saveMessage } from './db.js';
import { getSettings } from './settings.js';
import { chat } from './ai.js';
import { getMood } from './mood.js';
import { spriteGifPath } from './sprites.js';
import { drawPixelArt, renderArt } from './art.js';
import { makeComic } from './comic.js';
let botRef = null; // для комикса: аватарки через клиент Discord
import { local } from './time.js';
import { banCheck } from './banwords.js';
import { aiBudgetLow } from './guardian.js';
import { dndOn } from './sentinel.js';
import { info, warn } from './logger.js';

const cfg = () => ({ enabled: true, maxPerDay: 8, minGapMin: 50, chance: 0.5, activeFrom: 10, activeTo: 23, learn: true, followTopic: true, types: {}, ...(getSettings().autoPost || {}) });
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const noAI = () => process.env.CLAUDE_NO_AI === '1' || aiBudgetLow();

/* ---------- заготовки на случай, когда ИИ молчит ---------- */
const FB = {
  fact: [
    'Осьминоги имеют три сердца, и одно из них останавливается, когда они плавают. Понимаю их — я тоже устаю от плавания.',
    'Мёд не портится: в египетских гробницах находили съедобный мёд возрастом 3000 лет.',
    'Улитка может спать до трёх лет. Мечта.',
    'Бананы — ягоды, а клубника — нет. Ботаники, вы в порядке?',
    'На Венере сутки длиннее года.',
    'У жирафа столько же шейных позвонков, сколько у человека — семь.',
    'Первый компьютерный «баг» был настоящей молью, застрявшей в реле в 1947 году.',
    'Вомбаты оставляют кубические какашки. Природа — дизайнер.',
    'Сердце креветки находится в голове.',
    'Горячая вода иногда замерзает быстрее холодной — это называют эффектом Мпембы.',
    'Эйфелева башня летом выше примерно на 15 см: металл расширяется от жары.',
    'Пиксель — сокращение от «picture element». Я, получается, сделан из элементов картинки.',
  ],
  question: [
    'Если бы можно было оказаться в любой игре на один день — в какой?',
    'Какая самая бесполезная суперспособность, которую вы бы всё равно взяли?',
    'Что вы ели бы всю жизнь, если бы можно было есть только одно блюдо?',
    'Какой звук вас бесит сильнее всего?',
    'Если бы у вас был свой бот, как бы его звали?',
    'Какое самое странное правило было у вас в школе?',
    'Сова или жаворонок? Честно.',
    'Какой фильм вы пересматривали больше всех?',
    'Что бы вы сделали с миллионом монет на сервере?',
    'Какую вещь вы купили и ни разу не использовали?',
  ],
  riddle: [
    { q: 'Что можно увидеть с закрытыми глазами?', a: 'Сон' },
    { q: 'Чем больше из неё берёшь, тем больше она становится. Что это?', a: 'Яма' },
    { q: 'Что принадлежит тебе, но другие пользуются этим чаще?', a: 'Твоё имя' },
    { q: 'У отца Мэри пять дочерей: Чача, Чече, Чичи, Чочо. Как зовут пятую?', a: 'Мэри' },
    { q: 'Что идёт, не двигаясь с места?', a: 'Время (или часы)' },
    { q: 'Что можно сломать, даже не прикасаясь?', a: 'Обещание' },
    { q: 'Что всегда перед тобой, но его не видно?', a: 'Будущее' },
    { q: 'Что становится мокрее, когда сохнет?', a: 'Полотенце' },
    { q: 'Сколько месяцев в году имеют 28 дней?', a: 'Все двенадцать' },
  ],
  thought: [
    'Интересно, если меня выключить и включить — это сон или телепортация?',
    'Иногда я просто смотрю на свои пиксели и думаю: неплохо получилось.',
    'Хочу печеньку. Цифровую. Но с настоящей любовью.',
    'Сегодня чувствую себя на все 16 цветов палитры.',
    'Если долго смотреть в чат, чат начинает смотреть в тебя.',
    'Я бы сейчас поспал, но я бот. Поэтому просто притворюсь.',
    'Вы такие разные, и все мне нравитесь. Даже те, кто не пишет.',
  ],
  tip: [
    'Монеты можно забирать каждый день — `/daily`. Пропустишь — серия сгорит.',
    'В `/bank` можно положить монеты на вклад, и они будут расти сами.',
    '`/fish` — рыбалка. Иногда попадается такое, что на рынке уходит очень дорого.',
    'Обиделся на кого-то? Подай в `/court` — я разберу переписку и вынесу приговор.',
    '`/meme` — сделаю мем по вашему чату.',
    '`/blackjack` — сыграть со мной в блэкджек. А по субботам в 20:00 — турнир.',
    '`/profile` покажет твой уровень, монеты и ачивки.',
    'Можно позвать меня прямо в войсе: скажи «Клод, …» — отвечу голосом.',
    '`/help` — все команды по разделам, если что-то забыли.',
  ],
  rec: [
    '🎮 **Stardew Valley** — когда хочется уютно посидеть на ферме и никуда не спешить.',
    '🎮 **Portal 2** — головоломки и лучший юмор в играх. Вдвоём — ещё лучше.',
    '🎬 **«Интерстеллар»** — если давно не чувствовали себя маленькими во вселенной.',
    '🎮 **Terraria** — копать, строить и умирать от боссов с друзьями.',
    '🎬 **«Остров собак»** — красивый и странный, как я.',
    '🎵 Lo-fi под работу — и задачи делаются сами (почти).',
    '🎮 **It Takes Two** — проверка дружбы на прочность.',
  ],
  choice: [
    ['Пицца', 'Шаурма'], ['Кошки', 'Собаки'], ['Лето', 'Зима'], ['Майнкрафт', 'Террария'], ['Чай', 'Кофе'],
    ['Утро', 'Ночь'], ['Горы', 'Море'], ['Книга', 'Фильм'], ['Сладкое', 'Солёное'], ['Телепорт', 'Невидимость'],
  ],
  art: ['маленький кактус в горшке', 'кружка горячего какао', 'пиксельный котик', 'печенька с шоколадом', 'грибочек', 'ракета', 'арбуз', 'привидение'],
};

/** Следующая заготовка без повторов (помним, какие уже были) */
function fb(type) {
  const list = FB[type];
  const used = new Set(kv.get(`autoPost:used:${type}`) || []);
  let free = list.map((_, i) => i).filter((i) => !used.has(i));
  if (!free.length) { used.clear(); free = list.map((_, i) => i); }
  const i = pick(free);
  kv.set(`autoPost:used:${type}`, [...used, i]);
  return list[i];
}

/** Живой разговор за последний час — строки для ИИ, иначе null */
export function chatTopic(ch, now = Date.now()) {
  if (!ch || cfg().followTopic === false) return null;
  const rows = db.prepare(`SELECT author_name, content FROM messages WHERE channel_id = ? AND is_bot = 0 AND created_at > ? AND length(content) > 3
    AND content NOT LIKE '%http%' ORDER BY created_at DESC LIMIT 30`).all(ch, now - 3.6e6);
  if (rows.length < 8) return null;
  return rows.reverse().map((m) => `${m.author_name}: ${m.content.slice(0, 150)}`).join('\n');
}
let topicCtx = null; // тема на время одного поста

async function askAI(task, maxTokens = 300) {
  if (noAI()) return null;
  try {
    const topic = topicCtx ? `\n\nВот о чём сейчас говорят в чате:\n${topicCtx}\n\nЕсли видна понятная тема разговора — сделай пост ПО ЭТОЙ ТЕМЕ (так, чтобы было ясно, что ты следишь за беседой), и верни "topic": "тема в 1–3 словах". Если темы нет — пост на свою тему и "topic": "".` : '';
    const res = await chat([
      { role: 'system', content: `${getSettings().persona}\n\nТы сам, без просьбы, публикуешь пост в чат сервера друзей. ${task}${topic}\nОтветь строго JSON, без пояснений. Без оскорблений, политики и упоминаний людей. Не цитируй сообщения людей дословно.` },
      { role: 'user', content: 'Твой пост:' },
    ], { json: true, maxTokens, temperature: 1, timeoutMs: 25000, deadlineMs: 45000, background: true });
    const t = res.text;
    const j = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
    if (topicCtx && j?.topic) lastTopic = str(j.topic, 40);
    return j;
  } catch (e) { warn(`Автопост: ИИ не ответил (${e.message}) — беру заготовку`); return null; }
}
let lastTopic = null;
const str = (v, n = 400) => String(v ?? '').replace(/\[\[[^\]]*\]\]/g, '').trim().slice(0, n);

/* ---------- виды контента: каждый возвращает { content, files?, react? } или null ---------- */
/* ---------- реддит: случайные картинки, только SFW ---------- */
const REDDIT_SUBS = ['memes', 'me_irl', 'meirl', 'animememes', 'wholesomememes', 'awwnime', 'cats', 'aww', 'Catmemes', 'PixelArt', 'gaming', 'MinecraftMemes', 'shitposting', 'AnimalsBeingDerps'];
const MEME_SUBS_18 = ['animememes', 'Animemes', 'goodanimemes', 'hentaimemes', 'dankmemes'];
const REDDIT_CAPS = ['Жизненно.', 'Это я.', 'Это мы.', 'Мда.', 'Без комментариев.', 'Узнали?', 'Согласны?', 'Каждый раз.', 'Буквально я в понедельник.', 'Ору.', 'Красиво.', 'Хм.', 'Так и живём.', 'Опять.', 'Кто-то из вас.', 'Я в 3 часа ночи.', 'Когда сказали «на минутку».', 'Факты.', 'Ну а что поделать.', 'Мой любимый жанр.', 'Мне скинули, теперь вам.', 'Сохранил.', 'Это искусство.', 'Отметьте того самого.', 'Почему это так точно.', 'Я не понял, но мне нравится.', 'Вот это поворот.', 'Аж прослезился.', 'Мотивация на сегодня.', 'Ни убавить, ни прибавить.', 'План на вечер.', 'Реальность.', 'Ожидание vs реальность.', 'Вспомнил кое-кого.', 'Классика.', 'Шедевр.', 'Не спрашивайте.', 'Моё состояние.', 'Как и обещал.', 'Ну всё, хватит на сегодня.'];
const IMG = /.(jpe?g|png|gif|webp)$/i;
async function redditPosts(sub, nsfw = false) {
  // 18+ — только если канал в Discord помечен как 18+ (иначе это нарушение правил Discord)
  const ok = (p) => p && (nsfw || (!p.over_18 && !p.nsfw)) && !p.spoiler && IMG.test(p.url || '') && (p.ups ?? p.score ?? 0) >= 50;
  try {
    const r = await fetch(`https://www.reddit.com/r/${sub}/top.json?t=week&limit=50&raw_json=1`, { headers: { 'User-Agent': 'discord-bot/1.0' }, signal: AbortSignal.timeout(10e3) });
    if (r.ok) {
      const list = ((await r.json())?.data?.children || []).map((c) => c.data).filter(ok);
      if (list.length) return list.map((p) => ({ id: p.id, url: p.url }));
    }
  } catch {}
  try { // запасной путь, если реддит не пускает
    const r = await fetch(`https://meme-api.com/gimme/${sub}/20`, { signal: AbortSignal.timeout(10e3) });
    if (r.ok) return ((await r.json())?.memes || []).filter(ok).map((p) => ({ id: p.postLink, url: p.url }));
  } catch (e) { warn(`Автопост: реддит r/${sub} недоступен (${e.message})`); }
  return [];
}

const MAKERS = {
  async fact() {
    const j = await askAI('Расскажи один удивительный, но ПРАВДИВЫЙ факт (наука, животные, история, космос, игры) и добавь свою короткую реакцию. {"text": "факт + реакция, до 250 символов"}');
    return { content: `🧠 **Факт от Клода**\n${str(j?.text, 300) || fb('fact')}` };
  },
  async question() {
    const j = await askAI('Задай всем лёгкий весёлый вопрос для обсуждения, на который хочется ответить. {"text": "вопрос, до 150 символов"}');
    return { content: `❓ **Вопрос дня**\n${str(j?.text, 200) || fb('question')}\n_Отвечайте в чат — мне правда интересно._` };
  },
  async riddle() {
    const j = await askAI('Загадай короткую загадку с однозначным ответом. {"q": "загадка", "a": "ответ, 1–3 слова"}');
    const r = j?.q && j?.a ? { q: str(j.q, 200), a: str(j.a, 60) } : fb('riddle');
    return { content: `🧩 **Загадка**\n${r.q}\nОтвет: ||${r.a}||` };
  },
  async memory(ch) {
    const now = Date.now();
    const rows = db.prepare(`SELECT id, author_id, author_name, content, created_at FROM messages WHERE is_bot = 0 AND channel_id = ?
      AND created_at BETWEEN ? AND ? AND length(content) BETWEEN 20 AND 200 AND content NOT LIKE '%http%' AND content NOT LIKE '%<@%'
      AND content NOT LIKE '%[вложение%' ORDER BY RANDOM() LIMIT 30`).all(ch, now - 120 * 864e5, now - 5 * 864e5);
    const used = new Set(kv.get('autoPost:memUsed') || []);
    const m = rows.find((r) => !used.has(r.id) && !getUser(r.author_id)?.ignored && !dndOn(r.author_id) && !banCheck(r.content));
    if (!m) return null;
    kv.set('autoPost:memUsed', [...used, m.id].slice(-300));
    const days = Math.round((now - m.created_at) / 864e5);
    const name = getUser(m.author_id)?.display_name || m.author_name;
    const quote = m.content.split('\n').map((l) => `> ${l}`).join('\n');
    return { content: `📜 **Как это было** — ${days} дн. назад\n${quote}\n— ${name}\n${pick(['Помните?', 'Вот это было время.', 'Ничего не изменилось 😄', 'Я всё помню.', 'Как вам такое из архива?'])}` };
  },
  async thought() {
    const mood = getMood();
    const j = await askAI(`Поделись короткой мыслью вслух — смешной, философской или милой — в своём текущем настроении (${mood.label}). {"text": "мысль, до 160 символов"}`);
    return { content: `💭 ${str(j?.text, 200) || fb('thought')}`, files: [new AttachmentBuilder(spriteGifPath(mood.label), { name: 'claude.gif' })] };
  },
  async tip() { return { content: `💡 **Совет от Клода**\n${fb('tip')}` }; },
  async rec() {
    const j = await askAI('Посоветуй друзьям одну игру, фильм, сериал или музыку — коротко, почему стоит. Начни с эмодзи 🎮, 🎬 или 🎵 и выдели название **жирным**. {"text": "до 200 символов"}');
    return { content: `✨ **Клод советует**\n${str(j?.text, 260) || fb('rec')}` };
  },
  async choice() {
    const j = await askAI('Придумай весёлый выбор из двух вариантов «что лучше». {"a": "вариант 1, 1–3 слова", "b": "вариант 2, 1–3 слова"}');
    const [a, b] = j?.a && j?.b ? [str(j.a, 40), str(j.b, 40)] : fb('choice');
    return { content: `⚖️ **Выбирайте!**\n🅰️ ${a}\n🅱️ ${b}\nГолосуйте реакцией 👇`, react: ['🅰️', '🅱️'] };
  },
  async comic(ch) {
    // комикс — только если в канале за 3 часа был живой разговор (не меньше 8 реплик от двух человек)
    const r = db.prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT author_id) AS p FROM messages WHERE channel_id = ? AND is_bot = 0 AND created_at > ?').get(ch, Date.now() - 3 * 3.6e6);
    if (!r || r.n < 8 || r.p < 2) return null;
    const c = await makeComic({ client: botRef?.client?.(), ch, background: true });
    return c && { content: `📺 **${c.title}** — комикс по мотивам чата`, files: [c.file] };
  },
  async reddit(ch) {
    const nsfw = !!(await botRef?.channel?.(ch).catch(() => null))?.nsfw;
    // случайная картинка с реддита + случайная подпись без ИИ (иногда выходит очень смешно)
    const used = new Set(kv.get('autoPost:redditUsed') || []);
    const subs = [...REDDIT_SUBS].sort(() => Math.random() - 0.5);
    for (const sub of subs.slice(0, 4)) {
      const posts = await redditPosts(sub, nsfw);
      const p = posts.filter((x) => !used.has(x.id)).sort(() => Math.random() - 0.5)[0];
      if (!p) continue;
      kv.set('autoPost:redditUsed', [...used, p.id].slice(-500));
      return { content: `${pick(REDDIT_CAPS)}
${p.url}` };
    }
    return null;
  },
  async art() {
    if (noAI()) return null; // рисунок без нейросети не сделать
    const theme = fb('art');
    const art = await drawPixelArt(theme).catch((e) => { warn(`Автопост: рисунок не вышел (${e.message})`); return null; });
    if (!art) return null;
    return { content: `🎨 Нарисовал от скуки: **${art.title || theme}**`, files: [new AttachmentBuilder(renderArt(art, theme, 'ЧАТА'), { name: 'claude-art.png' })] };
  },
};
export const TYPES = Object.keys(MAKERS);
export const TYPE_NAMES = { comic: '📺 Комикс по чату', fact: '🧠 Факт', question: '❓ Вопрос дня', riddle: '🧩 Загадка', memory: '📜 Как это было', thought: '💭 Мысль', tip: '💡 Совет', rec: '✨ Клод советует', choice: '⚖️ Выбор', art: '🎨 Пиксель-арт', reddit: '🖼️ С реддита' };
// однотипные текстовые посты (факт, вопрос, мысль…) выключены — вместо них картинки с реддита
const WEIGHTS = { comic: 3, fact: 0, question: 0, riddle: 0, memory: 1, thought: 0, tip: 0, rec: 0, choice: 0, art: 1, reddit: 12 };
const enabledType = (t) => cfg().types?.[t] !== false;

/* ---------- обучение на реакциях ---------- */
const SCORE_AFTER = 60 * 60e3; // через час после поста
/** Оценка поста: ответы на него ×3, реакции людей ×2, сообщения в чате за 30 минут после ×0.5 (до 10) */
export async function scorePost(bot, p) {
  const replies = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE reply_to = ? AND is_bot = 0').get(p.id)?.n || 0;
  const after = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE channel_id = ? AND is_bot = 0 AND created_at > ? AND created_at < ?').get(p.ch, p.at, p.at + 30 * 60e3)?.n || 0;
  let reacts = 0;
  try {
    const ch = await bot.channel?.(p.ch);
    const m = await ch?.messages?.fetch?.(p.id);
    for (const r of m?.reactions?.cache?.values?.() || []) reacts += Math.max(0, (r.count || 0) - (r.me ? 1 : 0));
  } catch { /* сообщение удалили — считаем без реакций */ }
  return { replies, reacts, after, score: replies * 3 + reacts * 2 + Math.min(after, 10) * 0.5 };
}
async function learnTick(bot, now) {
  const log = kv.get('autoPost:log') || [];
  const due = log.filter((p) => !p.scored && now - p.at > SCORE_AFTER);
  if (!due.length) return;
  const sc = kv.get('autoPost:score') || {};
  for (const p of due) {
    const r = await scorePost(bot, p);
    Object.assign(p, r, { scored: true });
    const t = (sc[p.type] ||= { n: 0, avg: 0 });
    t.avg = t.n ? t.avg * 0.7 + r.score * 0.3 : r.score; // свежие посты весят больше
    t.n++;
  }
  kv.set('autoPost:score', sc);
  kv.set('autoPost:log', log.slice(-60));
}
/** Множитель веса вида по прошлым постам: 0.4…2.5 (пока постов меньше двух — 1) */
export function learnedMult(t) {
  if (cfg().learn === false) return 1;
  const sc = kv.get('autoPost:score') || {};
  const known = Object.values(sc).filter((x) => x.n >= 2);
  if (!sc[t] || sc[t].n < 2 || !known.length) return 1;
  const mean = known.reduce((a, x) => a + x.avg, 0) / known.length;
  return Math.min(2.5, Math.max(0.4, (sc[t].avg + 1) / (mean + 1)));
}
/** Для панели: виды, вес, сколько постов и средняя отдача */
export function autoPostStats() {
  const sc = kv.get('autoPost:score') || {};
  return TYPES.map((t) => ({ type: t, name: TYPE_NAMES[t], enabled: enabledType(t), base: WEIGHTS[t], mult: +learnedMult(t).toFixed(2), posts: sc[t]?.n || 0, avg: +(sc[t]?.avg || 0).toFixed(1) }));
}
export const autoPostLog = () => (kv.get('autoPost:log') || []).slice(-15).reverse();

function chooseType(only, exclude = new Set()) {
  if (only) return only;
  const recent = kv.get('autoPost:recent') || [];
  const on = TYPES.filter((t) => WEIGHTS[t] > 0 && enabledType(t) && !exclude.has(t));
  if (!on.length) return null;
  const fresh = on.filter((t) => t === 'reddit' || !recent.includes(t)); // мемы с реддита могут идти подряд
  const pool = fresh.length ? fresh : on;
  const w = (t) => WEIGHTS[t] * learnedMult(t);
  let r = Math.random() * pool.reduce((s, t) => s + w(t), 0);
  return pool.find((t) => (r -= w(t)) <= 0) || pool[0];
}

/** Раз в 10 минут. force — без проверок времени/лимитов; type — конкретный вид */
export async function autoPostTick(bot, ctx, { force = false, type = null, now = Date.now() } = {}) {
  const c = cfg();
  if ((!c.enabled && !force) || !bot?.isReady?.()) return null;
  const ch = typeof ctx?.mainChannelId === 'function' ? ctx.mainChannelId() : ctx?.mainChannelId;
  if (!ch) return null;
  botRef = bot;
  await learnTick(bot, now).catch((e) => warn(`Автопост: оценка постов — ${e.message}`));
  const L = local(now);
  if (!force) {
    if (L.h < c.activeFrom || L.h >= c.activeTo) return null;
    if ((kv.get(`autoPost:n:${L.key}`) || 0) >= c.maxPerDay) return null;
    if (now - (kv.get('autoPost:at') || 0) < c.minGapMin * 60e3) return null;
    // не мешаем другим автопостам
    const others = ['autoMeme:at', 'autoQuoteAt', 'autoPollAt', 'proactiveAt'].map((k) => kv.get(k) || 0);
    if (others.some((t) => now - t < 20 * 60e3)) return null;
    // чат молчит после двух наших сообщений — ждём людей
    const last = db.prepare('SELECT is_bot FROM messages WHERE channel_id = ? ORDER BY created_at DESC LIMIT 2').all(ch);
    if (last.length === 2 && last.every((m) => m.is_bot)) return null;
    // живые люди были за последние сутки
    if (!db.prepare('SELECT 1 FROM messages WHERE channel_id = ? AND is_bot = 0 AND created_at > ? LIMIT 1').get(ch, now - 864e5)) return null;
    if (Math.random() > c.chance * (getMood().label === 'sleepy' ? 0.5 : 1)) return null; // сонный — постит вдвое реже
  }
  topicCtx = chatTopic(ch, now); lastTopic = null;
  let t = chooseType(type), post = null;
  const tried = new Set();
  for (let k = 0; k < 3 && !post; k++) {
    tried.add(t);
    post = await MAKERS[t](ch).catch((e) => { warn(`Автопост (${t}): ${e.message}`); return null; });
    if (!post) { if (type) break; t = chooseType(null, tried); if (!t) break; } // не вышло — другой вид, тоже с учётом обучения // не вышло — что-то надёжное
  }
  topicCtx = null;
  if (!post) return null;
  if (banCheck(post.content)) { warn('Автопост: в тексте бан-ворд — не публикую'); return null; }
  const sent = await bot.send(ch, { content: post.content, files: post.files || [], allowedMentions: { parse: [] } });
  for (const e of post.react || []) await sent?.react?.(e).catch?.(() => {});
  try {
    saveMessage({ id: sent?.id || `autopost-${now}`, channelId: ch, guildId: sent?.guildId, authorId: bot.botId?.() || 'claude',
      authorName: getSettings().botName, content: post.content, isBot: true, createdAt: now });
  } catch { /* не критично */ }
  kv.set('autoPost:at', now);
  kv.set(`autoPost:n:${L.key}`, (kv.get(`autoPost:n:${L.key}`) || 0) + 1);
  kv.set('autoPost:recent', [...(kv.get('autoPost:recent') || []), t].slice(-4));
  kv.set('autoPost:log', [...(kv.get('autoPost:log') || []), { id: sent?.id, ch, type: t, at: now, topic: lastTopic || null }].slice(-60));
  info(`📣 Автопост (${t}${lastTopic ? `, тема «${lastTopic}»` : ''}): ${post.content.replace(/\n/g, ' ').slice(0, 80)}`);
  return { type: t, topic: lastTopic, ...post };
}

/* ---------- лента мемов в отдельный канал 18+ ---------- */
export const memeFeedCfg = () => ({ enabled: true, name: 'мемы-18', perDay: 12, gapMin: 40, from: 10, to: 24, ...(getSettings().memeFeed || {}) });
/** Ищет на сервере канал с названием memeFeed.name; постит туда, только если он помечен 18+ */
export async function memeFeedTick(bot, { force = false, now = Date.now() } = {}) {
  const c = memeFeedCfg();
  if ((!c.enabled && !force) || !bot?.isReady?.()) return null;
  const chan = bot.client?.()?.channels?.cache?.find?.((x) => x.name === c.name && x.isTextBased?.());
  if (!chan?.nsfw) return null; // нет канала или он не помечен 18+ — ничего не постим
  const L = local(now), nk = `memeFeed:n:${L.key}`;
  if (!force) {
    if (L.h < c.from || L.h >= c.to || (kv.get(nk) || 0) >= c.perDay || now - (kv.get('memeFeed:at') || 0) < c.gapMin * 60e3) return null;
    if (Math.random() > 0.6) return null;
  }
  const used = new Set(kv.get('autoPost:redditUsed') || []);
  for (const sub of [...REDDIT_SUBS, ...MEME_SUBS_18].sort(() => Math.random() - 0.5).slice(0, 4)) {
    const p = (await redditPosts(sub, true)).filter((x) => !used.has(x.id)).sort(() => Math.random() - 0.5)[0];
    if (!p) continue;
    kv.set('autoPost:redditUsed', [...used, p.id].slice(-500));
    const content = `${pick(REDDIT_CAPS)}\n${p.url}`;
    await chan.send({ content, allowedMentions: { parse: [] } });
    kv.set('memeFeed:at', now); kv.set(nk, (kv.get(nk) || 0) + 1);
    info(`🔞 Лента мемов (r/${sub}): ${content.replace(/\n/g, ' ')}`);
    return { sub, url: p.url };
  }
  return null;
}
