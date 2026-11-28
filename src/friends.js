/**
 * Клод сам пишет друзьям.
 * Если отношение к человеку хорошее (по умолчанию от «приятеля»), Клод иногда пишет ему первым —
 * в личку (или в чат с упоминанием, если личка закрыта): соскучился, спросить про планы,
 * вспомнить что-то общее, поделиться мыслью. Чем лучше отношение — тем чаще.
 * Ограничения: тихие часы, не чаще раза в N часов одному человеку, не больше M сообщений в день всем.
 */
import { db, getUser, kv, userFacts, saveMessage } from './db.js';
import { getSettings } from './settings.js';
import { chat } from './ai.js';
import { getMood, moodPrompt } from './mood.js';
import { relationLabel } from './memory.js';
import { parseTags } from './brain.js';
import { openEvents, markEventAsked } from './events.js';
import { local } from './time.js';
import { spriteGifPath } from './sprites.js';
import { info, warn } from './logger.js';
import { AttachmentBuilder } from 'discord.js';
import { redactSecrets, aiBudgetLow } from './guardian.js';
import { dndOn } from './sentinel.js';

const cfg = () => ({
  enabled: true, minAffinity: 0.2, mode: 'dm', style: 'romantic', cooldownHours: 48, maxPerDay: 3, activeFrom: 12, activeTo: 22, chance: 1,
  ...(getSettings().friendChat || {}),
});

const lastTo = (id) => kv.get(`friendMsg:${id}`) || 0;

/** Кому сейчас можно написать (с весами) */
export function friendCandidates() {
  const c = cfg();
  const now = Date.now();
  return db.prepare(`SELECT * FROM users WHERE affinity >= ? AND ignored = 0 AND id NOT LIKE 'panel-%' AND msg_count >= 10
    AND last_seen > ? ORDER BY affinity DESC`).all(c.minAffinity, now - 14 * 864e5)
    .filter((u) => !dndOn(u.id))
    .map((u) => {
      const sinceSeen = (now - u.last_seen) / 3.6e6;
      const cooldownLeft = Math.max(0, c.cooldownHours * 3.6e6 - (now - lastTo(u.id)));
      return { ...u, sinceSeenH: sinceSeen, cooldownLeft, ready: cooldownLeft === 0 && sinceSeen > 0.5 };
    });
}

function pickReason(u, events) {
  const due = events.find((e) => e.due_at && e.due_at < Date.now() && !e.asked);
  if (due) return { kind: 'event', event: due, text: `спросить, как прошло: «${due.text}»${due.followup ? ` (например: «${due.followup}»)` : ''}` };
  if (u.sinceSeenH > 72) return { kind: 'miss', text: `ты соскучился — он не появлялся в чате ${Math.round(u.sinceSeenH / 24)} дн.` };
  const r = Math.random();
  if (r < 0.35) return { kind: 'fact', text: 'вспомнил что-то из того, что о нём знаешь, — спроси или пошути про это' };
  if (r < 0.6) return { kind: 'share', text: 'хочешь поделиться с ним мыслью, мини-историей или вопросом «на подумать», который ему зайдёт по интересам' };
  if (r < 0.8) return { kind: 'warm', text: 'просто хочешь сказать что-то тёплое: что ценишь его, вспомнить смешной момент из чата' };
  return { kind: 'invite', text: 'зовёшь его в чат/войс или предлагаешь движ по его интересам' };
}

/* ---------- романтичный тон в личке ---------- */
const ROMANCE = `СТИЛЬ ЛИЧКИ: с этим человеком ты в личке нежный и романтичный — как влюблённый пиксельный Клод.
Милые комплименты, «скучал», тёплые слова, лёгкий шуточный флирт, сердечки 💕🥺, можно смущаться.
Строго: никакой пошлости, сексуального подтекста и откровенных тем; без ревности, собственничества, давления и обид, если ответили сухо.
Если человек показывает, что ему неловко или неприятно, — сразу переходи на обычный дружеский тон.`;

const romanceOff = (userId) => !!kv.get(`romanceOff:${userId}`);

/** Включать ли романтику для этого человека в личке */
export function romanceFor(userId) {
  const c = cfg();
  if (c.style !== 'romantic' || romanceOff(userId)) return false;
  const u = getUser(userId);
  return !!u && (u.affinity ?? 0) >= c.minAffinity;
}
export const romancePrompt = (userId) => (romanceFor(userId) ? `
${ROMANCE}` : '');

/** «не надо», «хватит», «стоп» в личке — Клод перестаёт флиртовать с этим человеком; «вернись» — снова можно */
export function romanceOptOut(data) {
  if (!data.isDM) return null;
  const t = String(data.content || '').toLowerCase().replace(/ё/g, 'е');
  if (/(хватит|не надо|перестань|прекрати|стоп|фу|кринж|не флирт|без романтик)/.test(t) && romanceFor(data.authorId)) {
    kv.set(`romanceOff:${data.authorId}`, Date.now());
    info(`💔 ${data.authorName} попросил без романтики — Клод общается с ним по-дружески`);
    return 'off';
  }
  if (/(флиртуй|будь романтичн|верни романтик|скучаю по романтик)/.test(t) && romanceOff(data.authorId)) {
    kv.set(`romanceOff:${data.authorId}`, null);
    return 'on';
  }
  return null;
}

/** Сгенерировать личное сообщение другу */
export async function composeFriendMessage(userId) {
  const u = getUser(userId);
  if (!u) throw new Error('Нет такого человека');
  const events = openEvents(userId);
  const reason = pickReason({ ...u, sinceSeenH: (Date.now() - u.last_seen) / 3.6e6 }, events);
  const facts = userFacts(userId).sort(() => Math.random() - 0.5).slice(0, 6).map((f) => f.fact);
  const recent = db.prepare('SELECT content FROM messages WHERE author_id = ? AND is_bot = 0 ORDER BY created_at DESC LIMIT 8').all(userId).reverse();
  const sys = `${getSettings().persona}\n\n${moodPrompt()}\n\nТы сам, первым, пишешь личное сообщение другу — ${u.display_name}. Ты к нему относишься: ${relationLabel(u)}, поэтому тебе захотелось написать.
Повод: ${reason.text}.
Пиши как друг в личке: 1–3 коротких предложения, естественно, по имени или без, без «привет, это Клод-бот», без объяснений, почему пишешь. Можно в конце метку [[img:ИМЯ]] с эмоцией.`
    + (cfg().mode !== 'channel' ? romancePrompt(userId) : '');
  const res = await chat([
    { role: 'system', content: sys },
    { role: 'user', content: `Что ты о нём знаешь:\n${facts.map((f) => '- ' + f).join('\n') || '—'}${u.summary ? `\nКратко: ${u.summary}` : ''}\nЕго последние сообщения в чате:\n${recent.map((m) => '- ' + (m.content || '').slice(0, 150)).join('\n') || '—'}\n\nТвоё сообщение ему:` },
  ], { maxTokens: 300, temperature: 1, timeoutMs: 25000, deadlineMs: 50000 });
  const { text, tags } = parseTags(res.text);
  const clean = redactSecrets(text.trim().replace(/^["«]|["»]$/g, ''));
  if (!clean) throw new Error('пустой ответ');
  return { text: clean, img: tags.img, reason };
}

/** Отправить: в личку, если не вышло — в чат с упоминанием */
export async function reachOut(bot, userId, { mainChannelId } = {}) {
  const c = cfg();
  const msg = await composeFriendMessage(userId);
  const files = msg.img ? [new AttachmentBuilder(spriteGifPath(msg.img), { name: `claude-${msg.img}.gif` })] : [];
  let sent = null, where = '';
  if (c.mode !== 'channel') {
    sent = await bot.dm(userId, { content: msg.text, files }).catch(() => null);
    where = 'в личку';
  }
  if (!sent && c.mode !== 'dm-only') {
    const ch = mainChannelId?.();
    if (ch) {
      sent = await bot.send(ch, { content: `<@${userId}> ${msg.text}`, files, allowedMentions: { users: [userId] } }).catch(() => null);
      where = 'в чат';
    }
  }
  if (!sent) throw new Error('не удалось отправить ни в личку, ни в чат');
  saveMessage({ id: sent.id, channelId: sent.channelId, channelName: sent.channel?.name || null, guildId: sent.guildId || null,
    authorId: sent.author.id, authorName: getSettings().botName, content: msg.text, isBot: true, createdAt: Date.now(), image: msg.img, mood: getMood().label });
  kv.set(`friendMsg:${userId}`, Date.now());
  const day = local().key;
  const cnt = kv.get('friendMsgDay') || {};
  kv.set('friendMsgDay', { [day]: (cnt[day] || 0) + 1 });
  kv.set('friendMsgLast', Date.now());
  const log = kv.get('friendMsgLog') || [];
  log.unshift({ ts: Date.now(), userId, name: getUser(userId)?.display_name, text: msg.text, where, reason: msg.reason.kind });
  kv.set('friendMsgLog', log.slice(0, 30));
  if (msg.reason.kind === 'event') markEventAsked(msg.reason.event.id);
  info(`💌 Клод сам написал ${getUser(userId)?.display_name} ${where}: ${msg.text.slice(0, 80)}`);
  return { ...msg, where };
}

/** Раз в 10 минут: решить, не написать ли кому-нибудь */
export async function friendTick(bot, ctx) {
  const c = cfg();
  if (!c.enabled || !bot?.isReady() || aiBudgetLow()) return;
  const now = local();
  if (now.h < c.activeFrom || now.h >= c.activeTo) return;
  if ((kv.get('friendMsgDay') || {})[now.key] >= c.maxPerDay) return;
  if (Date.now() - (kv.get('friendMsgLast') || 0) < 2 * 3.6e6) return; // не чаще раза в 2 часа вообще
  const mood = getMood();
  if (['sleepy', 'angry', 'sad'].includes(mood.label)) return;
  const ready = friendCandidates().filter((u) => u.ready);
  if (!ready.length) return;
  // шанс за тик: при ~6 тиках в час и отношении «друг» — примерно раз в день-два
  for (const u of ready.sort(() => Math.random() - 0.5)) {
    const p = 0.012 * c.chance * (0.5 + mood.sociability) * (1 + Math.max(0, u.affinity) * 3) * (u.sinceSeenH > 48 ? 1.8 : 1);
    if (Math.random() < p) {
      await reachOut(bot, u.id, ctx).catch((e) => warn(`Не удалось написать другу: ${e.message}`));
      return;
    }
  }
}

export const friendLog = () => kv.get('friendMsgLog') || [];
