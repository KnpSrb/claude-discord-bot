/**
 * 📜 /secrets — таблица тайн: всё, что спрятано в боте, и что из этого уже нашли.
 * Закрытые строки — «???». Открываются для всех, когда кто-то на сервере находит тайну впервые.
 * К ультимативным тайнам со временем можно купить подсказку (видна только купившему, монеты — Клоду).
 */
import {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, AttachmentBuilder, MessageFlags,
} from 'discord.js';
import { iconCanvas } from '../catalog.js';
import { RARITY } from '../items.js';
import { spend, wallet, COIN } from '../economy.js';
import { toPurse } from '../purse.js';
import { Raster } from '../pixel.js';
import { tableState, tableTotals, hintState, markHint, ULT_BY, nameOf } from './registry.js';

const eph = (it, content, extra = {}) => it.reply({ content, flags: MessageFlags.Ephemeral, ...extra }).catch(() => {});

export const tableCommands = [
  new SlashCommandBuilder().setName('secrets').setDescription('📜 Таблица тайн: что спрятано в боте и что ещё никто не нашёл'),
].map((c) => c.toJSON());

/* ============================ картинка ============================ */
function renderTable(sections, totals) {
  const W = 480, P = 12;
  const r = new Raster(W, 1200, '#0f0c0a'); // с запасом, обрезается по содержимому в конце
  r.text('ТАБЛИЦА ТАЙН', W / 2, 12, { k: 3, color: '#ffd34d', shadow: '#3a2a10', align: 'center' });
  r.text(`ОТКРЫТО ${totals.found} ИЗ ${totals.total}`, W / 2, 40, { k: 1, color: '#a99d8f', align: 'center' });
  let y = 60;
  const tile = (x, y0, s, row, big = false) => {
    const found = row.found;
    const border = found ? (RARITY[row.rarity]?.color || '#ffd34d') : '#2a2420';
    r.rect(x, y0, s, s, border);
    r.rect(x + 2, y0 + 2, s - 4, s - 4, found ? '#2a2420' : '#15110e');
    if (found) {
      const c = iconCanvas({ icon: row.icon, pal: row.pal });
      const k = Math.max(1, Math.floor((s - 10) / Math.max(c.w, c.h)));
      r.sprite(c, x + Math.floor((s - c.w * k) / 2), y0 + Math.floor((s - c.h * k) / 2), k);
      if (row.mine) r.rect(x + s - 8, y0 + 4, 4, 4, '#5ed38a');
    } else {
      const k = big ? 4 : 2;
      r.text('?', x + s / 2, y0 + Math.floor((s - 7 * k) / 2), { k, color: '#4a443d', align: 'center' });
    }
  };
  for (const s of sections) {
    const f = s.rows.filter((x) => x.found).length;
    r.text(`${s.ru.toUpperCase()} ${f}/${s.rows.length}`, P, y, { k: 1, color: s.key === 'ult' ? '#ffd34d' : '#c9c3bd' });
    y += 14;
    const big = s.key === 'ult';
    const size = big ? 56 : 40, gap = big ? 8 : 6;
    const per = Math.floor((W - 2 * P + gap) / (size + gap));
    s.rows.forEach((row, i) => tile(P + (i % per) * (size + gap), y + Math.floor(i / per) * (size + gap), size, row, big));
    y += Math.ceil(s.rows.length / per) * (size + gap) + 10;
  }
  return r.png(y + 4);
}

/* ============================ текст ============================ */
const when = (ts) => (ts ? `<t:${Math.floor(ts / 1000)}:d>` : '');
function hintLabel(row, uid) {
  const hs = hintState(row.code, uid);
  const open = hs.filter((h) => h.open);
  if (!open.length) return `💡 подсказка через ${hs[0].inDays} дн.`;
  return `💡 ${open.length === hs.length ? 'подсказки открыты' : 'есть подсказка'}`;
}
function embed(sections, totals, uid) {
  const e = new EmbedBuilder().setColor(0xffd34d).setTitle(`📜 Таблица тайн — открыто ${totals.found} из ${totals.total}`)
    .setDescription('Всё, что спрятано в боте. Строка открывается для всех, когда кто-то на сервере находит тайну **впервые**. Как найти — не скажу 🤫')
    .setImage('attachment://secrets.png')
    .setFooter({ text: `Ты лично нашёл(ла): ${totals.mine} из ${totals.total} · зелёная точка на картинке — твоё` });
  for (const s of sections) {
    const f = s.rows.filter((x) => x.found);
    let v;
    if (s.key === 'ult') {
      const line = (x, i, desc) => (x.found
        ? `**${i + 1}.** ✅ ${x.em} **${x.ru}** — первым(ой): **${nameOf(x.by)}** ${when(x.ts)} · раз: ${x.uses}${x.mine ? ' · 🟢 ты тоже' : ''}${desc ? `\n-# ${x.desc}` : ''}`
        : `**${i + 1}.** 🔒 **???** — ещё никто не нашёл · ${hintLabel(x, uid)}`);
      v = s.rows.map((x, i) => line(x, i, true)).join('\n');
      if (v.length > 1024) v = s.rows.map((x, i) => line(x, i, false)).join('\n');
    } else if (s.key === 'fn') {
      v = s.rows.map((x) => (x.found ? `✅ ${x.em} **${x.ru}** (${x.cmd}) — **${nameOf(x.by)}** ${when(x.ts)}${x.mine ? ' 🟢' : ''}` : '🔒 **???**')).join('\n');
    } else if (s.key === 'arc') {
      v = s.rows.map((x) => (x.found
        ? `✅ ${x.em} **${x.ru}** (${x.cmd}) — дело №${x.n} «${x.title}» · **${nameOf(x.by)}** ${when(x.ts)}${x.mine ? ' 🟢' : ''}`
        : `🔒 Дело №${x.n} «${x.title}»${x.clues ? ` · твоих улик: ${x.clues}/${x.of}` : ''}`)).join('\n') + '\n-# Пять запечатанных дел. Ключи — в исходниках бота, искать может каждый: **/source файл: src/archive**.';
    } else if (s.key === 'eco') {
      v = s.rows.map((x) => (x.found ? `✅ ${x.em} **${x.ru}** — **${nameOf(x.by)}** ${when(x.ts)}${x.mine ? ' 🟢' : ''}\n-# ${x.desc}` : '🔒 **???**')).join('\n');
    } else {
      const shown = f.map((x) => `${x.em} **${x.ru}** — ${nameOf(x.by)}${x.mine ? ' 🟢' : ''}`).join('\n');
      const locked = s.rows.length - f.length;
      v = `${shown}${shown ? '\n' : ''}${locked ? `${'🔒'.repeat(Math.min(locked, 12))}${locked > 12 ? ` ещё ${locked}` : ''}` : '🎉 всё найдено!'}`;
    }
    e.addFields({ name: `${s.em} ${s.ru} · ${f.length}/${s.rows.length}`, value: v.slice(0, 1024) || '—' });
  }
  return e;
}

export function tableView(uid, edit = false) {
  const sections = tableState(uid);
  const totals = tableTotals(sections);
  const lockedUlt = sections[0].rows.filter((x) => !x.found);
  const anyHint = lockedUlt.some((x) => hintState(x.code, uid).some((h) => h.open));
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ar0:refresh').setEmoji('🔄').setLabel('Обновить').setStyle(ButtonStyle.Secondary),
    ...(anyHint ? [new ButtonBuilder().setCustomId('ar0:hints').setEmoji('💡').setLabel('Подсказки').setStyle(ButtonStyle.Primary)] : []),
  );
  const payload = { embeds: [embed(sections, totals, uid)], components: [row], files: [new AttachmentBuilder(renderTable(sections, totals), { name: 'secrets.png' })], allowedMentions: { parse: [] } };
  if (edit) payload.attachments = [];
  return payload;
}

/* ============================ подсказки ============================ */
function hintMenu(uid) {
  const sections = tableState(uid);
  const opts = [];
  sections[0].rows.forEach((x, i) => {
    if (x.found) return;
    for (const h of hintState(x.code, uid)) {
      if (!h.open) continue;
      const prevBought = h.level === 1 || hintState(x.code, uid)[h.level - 2].bought;
      opts.push({
        label: `Тайна №${i + 1} — подсказка ${h.level}`,
        value: `${x.code}:${h.level}`,
        emoji: h.bought ? '📖' : '💡',
        description: h.bought ? 'уже куплена — показать ещё раз' : prevBought ? `${h.price} монет (уйдут Клоду)` : 'сначала купи подсказку 1',
      });
    }
  });
  if (!opts.length) return null;
  return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('ar0:hint').setPlaceholder('Какую подсказку?').addOptions(opts.slice(0, 25)));
}

export async function onTableCommand(it) {
  if (it.commandName !== 'secrets') return false;
  await it.reply(tableView(it.user.id));
  return true;
}

export async function onTableComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('ar0:')) return false;
  const uid = it.user.id;
  if (id === 'ar0:refresh') { await it.update(tableView(uid, true)).catch(() => {}); return true; }
  if (id === 'ar0:hints') {
    const menu = hintMenu(uid);
    await eph(it, menu ? `💡 Подсказки к ультимативным тайнам. Видны только тебе, монеты уходят Клоду. У тебя: **${wallet(uid).coins}** ${COIN}` : 'Подсказок пока нет — время ещё не пришло.', menu ? { components: [menu] } : {});
    return true;
  }
  if (id === 'ar0:hint' && it.isStringSelectMenu?.()) {
    const [u, n, lvl] = String(it.values?.[0] || '').split(':');
    const code = `${u}:${n}`, level = Number(lvl);
    const ult = ULT_BY[code];
    const hs = ult && hintState(code, uid);
    const h = hs?.[level - 1];
    if (!h || !h.open) { await eph(it, 'Эта подсказка ещё закрыта.'); return true; }
    const idx = Object.keys(ULT_BY).indexOf(code) + 1;
    if (!h.bought) {
      if (level > 1 && !hs[level - 2].bought) { await eph(it, 'Сначала купи подсказку 1.'); return true; }
      if (!spend(uid, h.price, `подсказка к тайне №${idx}`)) { await eph(it, `Не хватает: подсказка стоит ${h.price} ${COIN}, у тебя ${wallet(uid).coins}.`); return true; }
      toPurse(h.price, 'подсказки', `тайна №${idx}`, uid);
      markHint(code, uid, level);
    }
    await it.update({ content: `💡 **Тайна №${idx}, подсказка ${level}:**\n> _${h.text}_`, components: [hintMenu(uid)].filter(Boolean) }).catch(() => eph(it, `💡 _${h.text}_`));
    return true;
  }
  return false;
}

/** Для веб-панели: только открытые названия */
export function tablePanel() {
  const sections = tableState();
  const totals = tableTotals(sections);
  return {
    ...totals,
    sections: sections.map((s) => ({
      ru: `${s.em} ${s.ru}`, found: s.rows.filter((x) => x.found).length, total: s.rows.length,
      rows: s.rows.map((x) => (x.found ? { name: `${x.em} ${x.ru}`, by: nameOf(x.by), ts: x.ts, uses: x.uses } : null)),
    })),
  };
}
