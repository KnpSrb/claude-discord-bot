/**
 * 🗝️ Тайный слой бота: таблица тайн (/secrets) и ультимативные функции.
 * Что это за функции и как их найти — владельцу не рассказываем (one.js … six.js).
 * Остальной бот о них не знает: события приходят через hooks.js.
 */
import path from 'node:path';
import { hooks } from '../hooks.js';
import { DATA_DIR, kv } from '../db.js';
import { SOURCE_RU } from '../treasury.js';
import { backfill, discover, launchedAt, ULT, isFound, tableState, tableTotals, out } from './registry.js';
import { tableCommands, onTableCommand, onTableComponent, tablePanel } from './table.js';
import * as One from './one.js';
import * as Two from './two.js';
import * as Three from './three.js';
import * as Four from './four.js';
import * as Five from './five.js';
import * as Six from './six.js';
import * as Seven from './seven.js';
import * as Eight from './eight.js';
import * as Nine from './nine.js';
import * as Ten from './ten.js';
import { revealTick } from './reveal.js';
import * as Eco from './eco.js';
import { warn } from '../logger.js';

Object.assign(SOURCE_RU, { ограбление: '🕵️ ночная пропажа', штраф: '🚔 штрафы', тьма: '🌑 нашёл в кошельке', подсказки: '💡 подсказки к тайнам', питомцы: '🐾 приют для питомцев', битва: '🪂 королевская битва', добро: '🧡 растрогался', клад: '🗺️ что-то закопал', агент: '🕶️ тайная служба', сделка: '😈 тёмные сделки' });

/* ---------- подписки на события остального бота ---------- */
hooks.treasuryView = (it) => {
  const a = One.treasuryView(it), map = Eco.treasuryLines();
  if (!a && !map) return null;
  return { line: [a?.line, map].filter(Boolean).join('\n'), row: a?.row || null };
};
hooks.casinoSettled = (uid, game, bet, win, it) => { try { Eco.onCasino(uid, game, bet, win, it); } catch (e) { warn(`Тайная экономика: ${e.message}`); } };
hooks.transferred = (from, to, n, it) => { try { Eco.onTransfer(from, to, n, it); } catch (e) { warn(`Тайная экономика: ${e.message}`); } };
hooks.caseOpened = (uid, kind) => Three.crackAfterCase(uid, kind);
hooks.mirror = (uid, it) => Two.mirror(uid, it);
hooks.used = (code, it) => discover(code, it.user.id, { channel: it.channel });
hooks.prompt = (target, batch) => arcanaPrompt(target, batch);
hooks.sprite = (name) => Two.sprite(name);
hooks.presence = () => Two.presence();
hooks.noTips = () => Two.shadowActive();
hooks.feed = (uid, item, it, ids) => Five.onFeed(uid, item, it, ids);
hooks.invButton = (uid) => Five.invButton(uid);
hooks.fishCast = (uid, it) => { try { return Eight.onCast(uid, it); } catch (e) { warn(`Тайна 8: ${e.message}`); return ''; } };
hooks.arcanaReaction = (r, u) => Nine.onReaction(r, u).catch((e) => warn(`Тайна 9: ${e.message}`));

export const arcanaCommands = tableCommands;
export const onArcanaCommand = (it) => onTableCommand(it);
const ROUTES = { 'ar0:': onTableComponent, 'ar1:': One.onComponent, 'ar3:': Three.onComponent, 'ar4:': Four.onComponent, 'ar5:': Five.onComponent, 'ar6:': Six.onComponent, 'ar7:': Seven.onComponent, 'ar8:': Eight.onComponent, 'arT:': Ten.onComponent };
export async function onArcanaComponent(it) {
  const id = it.customId || '';
  const fn = ROUTES[id.slice(0, 4)];
  return fn ? fn(it) : false;
}

/** На каждое сообщение человека. Возвращает доп. указания для бота или null */
export function arcanaOnMessage(msg, data) {
  if (data.isBot) return null;
  try {
    if (data.isDM) return Ten.onDM(msg, data) || Nine.onDM(msg, data) || Six.onMessage(msg, data);
    for (const fn of [Ten.onMessage, Nine.onMessage, Two.onMessage, Eco.onMessage, Four.onMessage, Six.onMessage, Seven.onMessage]) {
      const r = fn(msg, data);
      if (r) return r;
    }
    const clue = One.chatClue(data.content || '');
    if (clue) return { forceReply: true, systemExtra: `\n${clue}`, reason: 'заговорили о сейфе Клода' };
  } catch (e) { warn(`Тайны: ${e.message}`); }
  return null;
}

/** Легенды: если спрашивают о секретах — Клод может туманно намекнуть на ещё не найденное */
function lorePrompt(batch = []) {
  const text = batch.map((b) => b.content || '').join(' ');
  if (!/секрет|тайн|легенд|страшилк|пасхалк|загадк/i.test(text)) return '';
  const locked = ULT.filter((u) => !isFound(u.code));
  if (!locked.length) return '';
  const u = locked[Math.floor(Math.random() * locked.length)];
  return `\nЛЕГЕНДЫ СЕРВЕРА: если тебя спрашивают о секретах, тайнах или легендах — можешь туманно, одной фразой упомянуть легенду: ${u.lore}. Не объясняй, как именно это найти, и не перечисляй другие тайны. Список всех тайн — /secrets.`;
}
export function arcanaPrompt(target, batch) {
  try {
    return [Two.prompt(), One.memoryPrompt(), Three.memoryPrompt(), Five.prompt(target?.authorId), Six.prompt(), Seven.prompt(), Eight.prompt(), Nine.prompt(target), Ten.prompt(target), Eco.prompt(batch), lorePrompt(batch)].filter(Boolean).join('');
  } catch (e) { warn(`Тайны (промпт): ${e.message}`); return ''; }
}

/** Раз в минуту */
let ticks = 0;
export async function arcanaTick(bot, ctx) {
  ticks++;
  await One.tick(bot?.send).catch((e) => warn(`Тайна 1: ${e.message}`));
  await Two.tick().catch((e) => warn(`Тайна 2: ${e.message}`));
  await Six.tick(bot?.send, ctx?.mainChannelId).catch((e) => warn(`Тайна 6: ${e.message}`));
  try { Eco.tick(); } catch (e) { warn(`Тайная экономика: ${e.message}`); }
  await Nine.tick().catch((e) => warn(`Тайна 9: ${e.message}`));
  await Ten.tick().catch((e) => warn(`Тайна 10: ${e.message}`));
  await revealTick(bot, ctx).catch((e) => warn(`Тайна дня: ${e.message}`));
  if (ticks % 5 === 1 && bot) await Five.tick({ dm: bot.dm, send: bot.send, mainChannelId: ctx?.mainChannelId }).catch((e) => warn(`Тайна 5: ${e.message}`));
  if (!kv.get('arcanaComplete')) {
    const t = tableTotals(tableState());
    if (t.total && t.found === t.total) {
      kv.set('arcanaComplete', Date.now());
      const ch = ctx?.mainChannelId?.();
      if (ch) await bot.send(ch, { content: `🏆 **Таблица тайн заполнена целиком!** Сервер нашёл всё, что было спрятано в боте — все ${t.total}. Клод снимает шляпу 🎩`, allowedMentions: { parse: [] } }).catch(() => {});
    }
  }
}

/** При запуске: доступ к боту и разовый перенос старых находок */
export function initArcana(api, ctx) {
  for (const u of ULT) launchedAt(u.code);
  try { Seven.recover(); } catch (e) { warn(`Битва: ${e.message}`); }
  try { backfill(path.join(DATA_DIR, 'bot.log')); } catch (e) { warn(`Таблица тайн: ${e.message}`); }
  out.send = (payload) => { const ch = ctx?.mainChannelId?.(); return ch ? api.send(ch, payload) : Promise.resolve(); };
  Two.attach({ send: api.send, getNick: api.getNick, setNick: api.setNick });
  Nine.attach({ send: api.send, dm: api.dm, mainChannelId: ctx?.mainChannelId });
  Ten.attach({ dm: api.dm });
  try { Eight.recover(out.send); } catch (e) { warn(`Тайна 8: ${e.message}`); }
}

export { tablePanel as arcanaPanel };
