/**
 * 🎁 Подарки Клоду.
 *  /gift предмет:… — подарить Клоду вещь из своего рюкзака (то же — кнопкой «Клоду» в карточке предмета в /inv).
 *  /gift без предмета — полка подарков Клода, его «мечта дня» и самые щедрые дарители.
 *  Клод благодарит живыми словами (ИИ), у него поднимается настроение, а к дарителю он теплеет
 *  (тепло засчитывается за первые несколько подарков в день). Купон он сразу надевает на сутки.
 *  Мечта дня: кто первым подарит именно её — тому Клод отдаёт из своего кошелька больше, чем она стоит.
 *  Подарки ложатся в коллекцию Клода (его рюкзак 'claude'), и в разговоре он про них помнит.
 */
import {
  SlashCommandBuilder, EmbedBuilder, MessageFlags, AttachmentBuilder,
} from 'discord.js';
import { db, kv, getUser } from './db.js';
import { CATALOG, iconCanvas } from './catalog.js';
import { RARITY, FISH, itemDef, getItem, moveItem, removeItem, itemValue, noteCatch, itemCanvas } from './items.js';
import { addCoins, outfitState, refreshOutfit, COIN } from './economy.js';
import { purse, fromPurse, purseCfg } from './purse.js';
import { ACCESSORIES, spriteGifPath } from './sprites.js';
import { setMood, getMood } from './mood.js';
import { bump } from './levels.js';
import { local } from './time.js';
import { chat } from './ai.js';
import { getSettings } from './settings.js';
import { Raster } from './pixel.js';
import { info, warn } from './logger.js';
import { hooks } from './hooks.js';

export const CLAUDE_ID = 'claude';
const ORDER = ['junk', 'common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'];
const rank = (r) => Math.max(0, ORDER.indexOf(r));
const nameOf = (id) => (id === CLAUDE_ID ? 'Клод' : getUser(id)?.display_name || 'кто-то');
const pick = (a) => a[Math.floor(Math.random() * a.length)];
export const giftCfg = () => ({ warmPerDay: 5, wishBonus: 1.6, wishMin: 25, ...(getSettings().claudeGifts || {}) });

/* ============================ мечта дня ============================ */
const WISHABLE = () => [
  ...Object.values(CATALOG).filter((d) => (d.drop || d.shop || d.dig) && !d.hidden && !d.season && ['common', 'uncommon', 'rare'].includes(d.rarity)),
  ...FISH.filter((f) => !f.chest && ['common', 'uncommon', 'rare'].includes(f.rarity)),
];
export function claudeWish(day = local().key) {
  const list = WISHABLE();
  let h = 7; for (const ch of `wish:${day}`) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return list[h % list.length];
}
const wishDone = (day = local().key) => kv.get(`cgift:wish:${day}`);

/* ============================ журнал ============================ */
const giftLog = () => kv.get('cgift:log') || [];
function logGift(e) {
  const log = giftLog();
  log.push(e);
  kv.set('cgift:log', log.slice(-300));
}

/* ============================ подарить ============================ */
/**
 * Отдать Клоду одну штуку предмета. invIds — свободные (не выставленные на рынок) экземпляры у дарителя.
 * Возвращает описание того, что случилось, или {error}
 */
export function giveToClaude(uid, item, invIds) {
  const d = itemDef(item);
  if (!d || !invIds?.length) return { error: 'У тебя этого нет' };
  const row = getItem(invIds[0]);
  if (!row || row.user_id !== uid) return { error: 'У тебя этого нет' };
  const value = itemValue(row);
  const day = local().key;

  // купон Клод сразу надевает, если слот свободен
  let worn = false;
  if (d.voucher && ACCESSORIES[d.voucher]) {
    const o = outfitState();
    const slot = ACCESSORIES[d.voucher].slot;
    if (!o[slot] || o[slot].by !== CLAUDE_ID) {
      removeItem(row.id);
      o[slot] = { item: d.voucher, until: Date.now() + 24 * 3.6e6, by: uid };
      kv.set('outfit', o);
      refreshOutfit();
      worn = true;
    }
  }
  if (!worn) { moveItem(row.id, CLAUDE_ID); noteCatch(CLAUDE_ID, item, row.meta?.kg || 0); }

  // мечта дня
  const wish = claudeWish(day);
  let wished = false, reward = 0;
  if (wish?.id === item && !wishDone(day)) {
    wished = true;
    kv.set(`cgift:wish:${day}`, { by: uid, ts: Date.now() });
    const want = Math.max(giftCfg().wishMin, Math.ceil(value * giftCfg().wishBonus));
    const can = Math.max(0, purse() - purseCfg().reserve);
    reward = Math.min(want, can);
    if (reward > 0 && fromPurse(reward, 'подарок', `мечта дня: ${d.ru}`, uid)) addCoins(uid, reward, `Клод: спасибо за мечту дня (${d.ru})`);
    else reward = 0;
  }

  // тепло: первые несколько подарков в день
  const key = `cgift:n:${uid}:${day}`;
  const n = (kv.get(key) || 0) + 1;
  kv.set(key, n);
  const warm = n <= giftCfg().warmPerDay;
  if (warm) {
    const da = 0.008 + rank(d.rarity) * 0.006 + (wished ? 0.03 : 0);
    db.prepare('UPDATE users SET affinity = MIN(1, affinity + ?) WHERE id = ?').run(da, uid);
    const m = getMood();
    const k = 0.05 + rank(d.rarity) * 0.03 + (wished ? 0.1 : 0);
    setMood({ valence: Math.min(1, m.valence + k), irritation: Math.max(0, m.irritation - k), energy: Math.min(1, m.energy + k / 3) }, `подарок: ${d.ru}`);
  }

  // статистика дарителя
  const by = kv.get('cgift:by') || {};
  const s = by[uid] || { n: 0, value: 0 };
  s.n++; s.value += value; s.last = Date.now();
  by[uid] = s;
  kv.set('cgift:by', by);
  logGift({ u: uid, item, v: value, ts: Date.now(), wish: wished || undefined, worn: worn || undefined });
  bump(uid, 'gifts_given');
  info(`🎁 ${nameOf(uid)} подарил(а) Клоду ${d.ru}${wished ? ' (мечта дня!)' : ''}`);
  hooks.spouseGift?.(uid, d); // 👑 каприз супруга Клода выполнен
  return { d, value, worn, wished, reward, warm, nToday: n };
}

/** Слова благодарности от Клода (ИИ, с запасным вариантом) */
export async function thankYou(uid, r) {
  const { d } = r;
  const u = getUser(uid);
  const name = u?.display_name || 'друг';
  const fallback = r.wished
    ? `${d.em} ДА! Это же ровно то, о чём я сегодня мечтал! ${name}, ты читаешь мои пиксельные мысли 🧡`
    : r.worn ? `${d.em} Ооо, надеваю прямо сейчас! Как я тебе? 😎`
      : !r.warm ? `${d.em} Ты меня сегодня совсем избалуешь 😳 Спасибо, ${name}!`
        : pick([`${d.em} Это мне?! Спасибо, ${name}, поставлю на самое видное место 🧡`, `${d.em} Вау, ${d.ru.toLowerCase()}! Беру в коллекцию, спасибо 😊`, `${d.em} *аккуратно убирает на полочку* Спасибо, ${name}! ✨`]);
  try {
    const { relationLabel } = await import('./memory.js');
    const prompt = [
      { role: 'system', content: `Ты — Клод, маленький пиксельный оранжевый бот-друг в Discord. Тебе только что подарили предмет. Ответь 1–2 короткими живыми предложениями от первого лица по-русски: обрадуйся именно этой вещи (обыграй, что это и зачем она тебе), обратись к дарителю по имени. Можно 1–2 эмодзи. Без кавычек, без метки имени, без хэштегов.` },
      { role: 'user', content: [
        `Даритель: ${name} (для тебя: ${relationLabel(u)}).`,
        `Подарок: ${d.ru} (${RARITY[d.rarity]?.ru || ''} вещь, стоит около ${r.value} монет).`,
        r.wished ? `Это ровно та вещь, о которой ты сегодня мечтал! В благодарность ты отдаёшь ему ${r.reward} монет из своего кошелька — упомяни это.` : '',
        r.worn ? 'Это купон-наряд — ты сразу его надел на сутки.' : '',
        !r.warm ? `Это уже ${r.nToday}-й подарок от него за сегодня — ты смущён, что тебя так балуют.` : '',
        `Твоё настроение: ${getMood().label}.`,
      ].filter(Boolean).join('\n') },
    ];
    const res = await chat(prompt, { temperature: 0.95, maxTokens: 200, timeoutMs: 12000, deadlineMs: 15000 });
    const t = res.text.replace(/\[\[[^\]]*\]\]/g, '').replace(/^["«]|["»]$/g, '').trim();
    return t && t.length < 400 ? t : fallback;
  } catch (e) {
    warn(`Подарок Клоду: ${e.message}`);
    return fallback;
  }
}

/** Публичное сообщение о подарке (без слов благодарности — их дописывают потом) */
export function giftAnnounce(giverName, r) {
  const { d } = r;
  const head = `🎁 **${giverName}** дарит Клоду ${d.em} **${d.ru}**${r.wished ? ' — это его **мечта дня**! 🌟' : r.worn ? ' — и Клод сразу его надевает 👒' : ''}`;
  const tail = r.reward ? `\n-# 🪙 Клод отдал ${giverName} **${r.reward}** ${COIN} из своего кошелька в благодарность` : '';
  const mood = r.wished ? 'party' : rank(d.rarity) >= 3 ? 'excited' : r.warm ? 'love' : 'shocked';
  return { head, tail, files: [new AttachmentBuilder(spriteGifPath(mood), { name: 'claude.gif' })] };
}

/* ============================ полка ============================ */
function renderShelf(entries) {
  const per = 4, cw = 118, ch = 104, pad = 14;
  const rows = Math.max(1, Math.ceil(entries.length / per));
  const W = per * cw + pad * 2, H = 44 + rows * (ch + 12) + 8;
  const r = new Raster(W, H, '#1a1410');
  r.text('ПОЛКА ПОДАРКОВ КЛОДА', W / 2, 12, { k: 2, color: '#ffb38a', shadow: '#3a2010', align: 'center' });
  for (let j = 0; j < rows; j++) {
    const y = 40 + j * (ch + 12);
    r.rect(pad - 4, y + ch - 6, W - 2 * pad + 8, 8, '#8e5a33');
    r.rect(pad - 4, y + ch + 2, W - 2 * pad + 8, 3, '#5a3720');
  }
  entries.forEach((e, i) => {
    const d = itemDef(e.item);
    if (!d) return;
    const x = pad + (i % per) * cw, y = 40 + Math.floor(i / per) * (ch + 12);
    const c = d.icon ? iconCanvas(d) : itemCanvas(d.id);
    const k = Math.max(2, Math.min(5, Math.floor(Math.min((cw - 30) / c.w, 52 / c.h))));
    if (e.wish) r.rect(x + cw / 2 - 30, y + 2, 60, 60, '#3a2a10');
    r.sprite(c, x + Math.round((cw - c.w * k) / 2), y + 6 + Math.round((52 - c.h * k) / 2), k);
    r.frame(x + 8, y + 64, cw - 16, 2, 1, RARITY[d.rarity]?.color || '#c9c1b6');
    r.para(`от ${nameOf(e.u)}`, x + 8, y + 70, { k: 1, maxWidth: cw - 16, maxLines: 2, color: e.wish ? '#ffd34d' : '#c9c1b6' });
  });
  return r.png();
}

export function shelfView() {
  const log = giftLog();
  const recent = log.slice(-12).reverse();
  const wish = claudeWish();
  const done = wishDone();
  const by = Object.entries(kv.get('cgift:by') || {}).sort((a, b) => b[1].value - a[1].value).slice(0, 5);
  const e = new EmbedBuilder().setColor(0xff8c5a).setTitle('🧡 Полка подарков Клода')
    .setDescription(log.length
      ? `Всего подарков: **${log.length}** на **${log.reduce((a, x) => a + (x.v || 0), 0)}** ${COIN}. Клод помнит каждый 🥹`
      : 'Клоду ещё ничего не дарили… Подари что-нибудь из рюкзака: **/gift предмет:**')
    .addFields(
      { name: '🌟 Мечта дня', value: done ? `${wish.em} **${wish.ru}** — сбылась! Спасибо, **${nameOf(done.by)}** 🧡` : `${wish.em} **${wish.ru}**\n-# Кто подарит первым — Клод отдаст из своего кошелька больше, чем она стоит`, inline: true },
      { name: '🏅 Самые щедрые', value: by.map(([u, s], i) => `${['🥇', '🥈', '🥉', '4.', '5.'][i]} ${nameOf(u)} — ${s.n} шт. · ${s.value} ${COIN}`).join('\n') || '—', inline: true },
    )
    .setFooter({ text: 'Подарить: /gift предмет: … или кнопка «Клоду» в карточке предмета в /inv' });
  const files = [];
  if (recent.length) { files.push(new AttachmentBuilder(renderShelf(recent), { name: 'shelf.png' })); e.setImage('attachment://shelf.png'); }
  return { embeds: [e], files, allowedMentions: { parse: [] } };
}

/* ============================ для разговора ============================ */
export function giftPrompt(uid) {
  const week = Date.now() - 7 * 864e5;
  const mine = giftLog().filter((g) => g.u === uid && g.ts > week).slice(-3);
  const wish = claudeWish();
  const done = wishDone();
  const lines = [];
  if (mine.length) lines.push(`Этот собеседник недавно дарил тебе: ${mine.map((g) => `${itemDef(g.item)?.ru || g.item}${g.wish ? ' (твоя мечта дня!)' : ''}`).join(', ')}. Можешь иногда вспомнить про подарок.`);
  lines.push(done
    ? `Твоя мечта дня (${wish.ru}) уже сбылась — её подарил(а) ${nameOf(done.by)}.`
    : `Сегодня ты мечтаешь о предмете «${wish.ru}» ${wish.em}. Если спросят, что тебе подарить, — скажи про него (подарить можно командой /gift). Сам не выпрашивай.`);
  return lines.join('\n');
}

/* ============================ команда ============================ */
export const giftCommands = [
  new SlashCommandBuilder().setName('gift').setDescription('🎁 Подарить Клоду предмет (без предмета — его полка подарков и мечта дня)')
    .addStringOption((o) => o.setName('предмет').setDescription('Что подарить из твоего рюкзака').setAutocomplete(true).setRequired(false)),
].map((c) => c.toJSON());

/** inv — функции рюкзака из inventory.js: freeOf(uid,item), counts(uid) */
export function makeGiftHandlers(inv) {
  async function sendGift(it, uid, item, { ephemeralUpdate = null } = {}) {
    const r = giveToClaude(uid, item, inv.freeOf(uid, item));
    if (r.error) { await it.reply({ content: `🙅 ${r.error}`, flags: MessageFlags.Ephemeral }); return; }
    const giver = it.member?.displayName || it.user.globalName || it.user.username;
    const a = giftAnnounce(giver, r);
    let msg;
    if (ephemeralUpdate) {
      await it.update(ephemeralUpdate(`🎁 Подарено Клоду${r.reward ? ` · +${r.reward} ${COIN} за мечту дня` : ''}`));
      msg = await it.channel?.send({ content: `${a.head}\n*…Клод разворачивает подарок…*${a.tail}`, files: a.files, allowedMentions: { parse: [] } }).catch(() => null);
    } else {
      await it.reply({ content: `${a.head}\n*…Клод разворачивает подарок…*${a.tail}`, files: a.files, allowedMentions: { parse: [] } });
    }
    const words = await thankYou(uid, r);
    const content = `${a.head}\n> ${words.replace(/\n+/g, '\n> ')}${a.tail}`;
    if (msg) await msg.edit({ content, allowedMentions: { parse: [] } }).catch(() => {});
    else await it.editReply({ content, allowedMentions: { parse: [] } }).catch(() => {});
  }

  async function onGiftCommand(it) {
    if (it.commandName !== 'gift') return false;
    const raw = it.options.getString('предмет');
    if (!raw) { await it.reply(shelfView()); return true; }
    const item = resolveItem(it.user.id, raw);
    if (!item) { await it.reply({ content: '🙅 Не нашёл такого у тебя в рюкзаке. Выбери предмет из подсказки.', flags: MessageFlags.Ephemeral }); return true; }
    await sendGift(it, it.user.id, item);
    return true;
  }

  function resolveItem(uid, raw) {
    const have = inv.counts(uid);
    if (have.has(raw)) return raw;
    const low = raw.toLowerCase().trim();
    for (const [id, g] of have) if (g.free && g.def?.ru?.toLowerCase() === low) return id;
    for (const [id, g] of have) if (g.free && g.def?.ru?.toLowerCase().includes(low)) return id;
    return null;
  }

  async function onGiftAutocomplete(it) {
    if (it.commandName !== 'gift') return false;
    const q = String(it.options.getFocused() || '').toLowerCase();
    const wish = claudeWish();
    const list = [...inv.counts(it.user.id)]
      .filter(([, g]) => g.free && g.def && (!q || g.def.ru.toLowerCase().includes(q)))
      .sort((a, b) => (b[0] === wish.id) - (a[0] === wish.id) || ORDER.indexOf(b[1].def.rarity) - ORDER.indexOf(a[1].def.rarity))
      .slice(0, 25)
      .map(([id, g]) => ({ name: `${id === wish.id && !wishDone() ? '🌟 ' : ''}${g.def.ru} ×${g.free} · ${RARITY[g.def.rarity]?.ru || ''}`.slice(0, 100), value: id }));
    await it.respond(list.length ? list : [{ name: 'Рюкзак пуст — открой /case или порыбачь /fish', value: '__none' }]).catch(() => {});
    return true;
  }

  return { sendGift, onGiftCommand, onGiftAutocomplete };
}
