/**
 * Подключение новых функций к боту одним местом:
 * команды, кнопки/окна, хук на каждое сообщение, планировщик раз в минуту.
 */
import { economyCommands, onEconomyCommand, earnFromMessage, refreshOutfit, setRoastFn, addCoins, wallet, onEconomyComponent } from './economy.js';
import { autoQuoteTick } from './autoquote.js';
import { autoMemeTick } from './automeme.js';
import { autoPostTick, memeFeedTick } from './autopost.js';
import { autoPollTick } from './autopoll.js';
import { casinoCommands, onCasinoCommand, lotteryTick, snapshotTick } from './casino.js';
import { sentinelCommands, onSentinelCommand, sentinelOnMessage, fairEarning, attachSentinel, sentinelTick, sentinelSlowTick } from './sentinel.js';
import { guardianCommands, onGuardianCommand, onPrivacyButton, attachGuardian, maintenanceTick, maintenance } from './guardian.js';
import { db, kv } from './db.js';
import { memoryTick } from './memory.js';
import { seasonalCommands, onSeasonalCommand, seasonalTick } from './seasonal.js';
import { frostOnMessage } from './frost.js';
import { newYearCommands, onNewYearCommand, onNewYearComponent, newYearTick } from './newyear.js';
import { wrappedCommands, onWrappedCommand, postWrapped } from './wrapped.js';
import { communityCommands, onCommunityCommand, birthdayFromMessage, birthdaysFromFacts, birthdayTick, onReactionAdd as communityReaction } from './community.js';
import { games2Commands, onGames2Command, onGames2Component } from './games2.js';
import { extrasCommands, onExtrasCommand, reminderFromMessage, addReminder, remindersTick } from './extras.js';
import { makeRoast } from './games.js';
import { friendTick, romanceOptOut } from './friends.js';
import { secretCommands, onSecretCommand, onSecretComponent, secretsOnMessage, secretsTick } from './secrets.js';
import { games3Commands, onGames3Command, onGames3Component, crashRecover } from './games3.js';
import { onBjTableCommand, onBjTableComponent, tableRecover, bjTourTick } from './bjtable.js';
import { initModlog, onModlogComponent } from './modlog.js';
import { fishingCommands, onFishingCommand, onFishingComponent } from './fishing.js';
import { bankCommands, onBankCommand, onBankComponent, bankTick } from './bank.js';
import { exchangeCommands, onExchangeCommand, onExchangeComponent, exchangeTick } from './exchange.js';
import { onCardComponent, cardCommands, onCardCommand } from './cards.js';
import { lifeCommands, onLifeCommand, onLifeComponent } from './life.js';
import { stockCommands, onStockCommand, onStockComponent, futuresGroupJson } from './stocks.js';
import { electCommands, onElectCommand } from './elect.js';
import { heistCommands, onHeistCommand, onHeistComponent } from './heist.js';
import './badges.js';
import { chatModOnMessage } from './chatmod.js';
import { voiceModCommands, onVoiceModCommand, attachVoiceMod } from './voicemod.js';
import { wantedTick, onWantedComponent, wantedOnMessage } from './wanted.js';
import { auctionCommands, onAuctionCommand, onAuctionComponent, auctionTick } from './auction.js';
import { mafiaCommands, onMafiaCommand, onMafiaComponent } from './mafia.js';
import { pressCommands, onPressCommand, vestnikTick } from './press.js';
import { hauntOn } from './seasonal.js';
import { seedPurseFromHistory } from './purse.js';
import { inventoryCommands, onInventoryCommand, onInventoryComponent, chatDrop, gifts } from './inventory.js';
import { giftCommands } from './claudegift.js';
import { canvasCommands, onCanvasCommand, onCanvasComponent, canvasTick } from './canvas.js';
import { comicCommands, onComicCommand, makeComic } from './comic.js';
import { courtCommands, onCourtCommand, onCourtComponent, courtTick } from './court.js';
import { weddingCommands, onWeddingCommand, onWeddingComponent, weddingTick, attachWedding } from './wedding.js';
import { attachDemands, demandsTick } from './spousedemands.js';
import { attachEconReport, econReportTick } from './econreport.js';
import { onDramaComponent, dramaTick, attachDrama } from './drama.js';
import { cipherCommands, onCipherCommand, onCipherComponent, cipherTick } from './cipher.js';
import { caseCommands, onCaseCommand, onCaseComponent } from './cases.js';
import { treasuryCommands, onTreasuryCommand, onTreasuryComponent, treasuryTick } from './treasury.js';
import { arcanaCommands, onArcanaCommand, onArcanaComponent, arcanaOnMessage, arcanaTick, initArcana } from './arcana/index.js';
import { ordersCommands, onOrdersCommand, onOrdersComponent } from './orders.js';
import { fundCommands, onFundCommand, onFundComponent } from './fund.js';
import { pokerCommands, onPokerCommand, onPokerComponent, recoverPoker } from './poker/index.js';
import { sourceCommands, onSourceCommand, onSourceComponent, onSourceAutocomplete } from './archive/source.js';
import { onArchiveCommand, onArchiveComponent, archiveOnMessage, archiveReaction, archiveTick, initArchive } from './archive/index.js';
import { warn, error } from './logger.js';
import { hooks } from './hooks.js';

setRoastFn(makeRoast);

import { helpCommands, onHelpCommand, onHelpComponent, setHelpHidden } from './help.js';

export const featureCommands = [
  ...helpCommands, ...economyCommands, ...seasonalCommands, ...newYearCommands, ...wrappedCommands, ...communityCommands, ...games2Commands, ...extrasCommands, ...secretCommands, ...guardianCommands, ...sentinelCommands, ...casinoCommands,
  ...games3Commands, ...fishingCommands, ...bankCommands, ...mafiaCommands, ...pressCommands, ...treasuryCommands, ...inventoryCommands, ...caseCommands, ...arcanaCommands, ...ordersCommands, ...fundCommands, ...pokerCommands, ...sourceCommands,
  ...giftCommands, ...canvasCommands, ...comicCommands, ...courtCommands, ...weddingCommands, ...cipherCommands, ...exchangeCommands, ...cardCommands, ...lifeCommands, ...stockCommands, ...auctionCommands, ...electCommands, ...heistCommands, ...voiceModCommands,
];

// справка не показывает команды тайников (кроме общей таблицы /secrets)
setHelpHidden([...arcanaCommands, ...sourceCommands].map((c) => c.name).filter((n) => n !== 'secrets'));
// фьючерсы — группа внутри /crypto, а не отдельная команда (у Discord лимит 100 команд)
{ const cr = featureCommands.find((c) => c.name === 'crypto'); if (cr) cr.options = [...(cr.options || []), futuresGroupJson]; }

/** Подсказки при вводе параметров команд */
export async function onFeatureAutocomplete(it) {
  if (await gifts.onGiftAutocomplete(it)) return true;
  return onSourceAutocomplete(it);
}

/** Слэш-команды и меню; true — если обработано */
export async function onFeatureCommand(it) {
  for (const h of [onHelpCommand, onEconomyCommand, onSeasonalCommand, onNewYearCommand, onWrappedCommand, onCommunityCommand, onGames2Command, onExtrasCommand, onSecretCommand, onGuardianCommand, onSentinelCommand, onCasinoCommand, onBjTableCommand, onGames3Command, onFishingCommand, onBankCommand, onMafiaCommand, onPressCommand, onTreasuryCommand, onInventoryCommand, onCaseCommand, onArcanaCommand, onOrdersCommand, onFundCommand, onPokerCommand, onArchiveCommand, onSourceCommand, gifts.onGiftCommand, onCanvasCommand, onComicCommand, onCourtCommand, onWeddingCommand, onCipherCommand, onExchangeCommand, onCardCommand, onLifeCommand, onStockCommand, onAuctionCommand, onElectCommand, onHeistCommand, onVoiceModCommand]) {
    if (await h(it, { addCoins })) return true;
  }
  return false;
}

/** Кнопки и модальные окна */
export async function onFeatureComponent(it) {
  if (await onHelpComponent(it)) return true;
  if (await onNewYearComponent(it)) return true;
  if (await onModlogComponent(it)) return true;
  if (await onBjTableComponent(it)) return true;
  if (it.isButton?.() && await onPrivacyButton(it)) return true;
  if (await onArcanaComponent(it)) return true;
  if (await onOrdersComponent(it)) return true;
  if (await onFundComponent(it)) return true;
  if (await onPokerComponent(it)) return true;
  if (await onArchiveComponent(it)) return true;
  if (await onSourceComponent(it)) return true;
  if (await onCanvasComponent(it)) return true;
  if (await onCourtComponent(it)) return true;
  if (await onWeddingComponent(it)) return true;
  if (await onDramaComponent(it)) return true;
  if (await onCipherComponent(it)) return true;
  if (await onExchangeComponent(it)) return true;
  if (await onCardComponent(it)) return true;
  if (await onLifeComponent(it)) return true;
  if (await onStockComponent(it)) return true;
  if (await onAuctionComponent(it)) return true;
  if (await onHeistComponent(it)) return true;
  if (await onWantedComponent(it)) return true;
  return (await onEconomyComponent(it)) || (await onGames2Component(it)) || (await onGames3Component(it)) || (await onFishingComponent(it))
    || (await onBankComponent(it)) || (await onMafiaComponent(it)) || (await onTreasuryComponent(it)) || (await onCaseComponent(it)) || (await onInventoryComponent(it)) || onSecretComponent(it);
}

/** На каждое сообщение человека (после сохранения в базу) */
export function onFeatureMessage(msg, data, { addressed }) {
  try {
    if (data.isBot) return;
    const sentry = sentinelOnMessage(data);
    if (sentry?.block) return sentry;
    const sealed = archiveOnMessage(msg, data);
    if (sealed?.block) return sealed;
    if (fairEarning(data)) { earnFromMessage(data.authorId, data.createdAt); chatDrop(msg, data); }
    secretsOnMessage(msg, data);
    if (fairEarning(data)) frostOnMessage(msg, data);
    chatModOnMessage(msg, data).catch((e) => warn(`Травля Клода: ${e.message}`));
    wantedOnMessage(msg, data);
    romanceOptOut(data);
    if (hauntOn(data.authorId) && Math.random() < 0.5) msg.react('👻').catch(() => {});
    if (birthdayFromMessage(data)) msg.react('🎂').catch(() => {});
    const arcana = arcanaOnMessage(msg, data);
    if (arcana?.block) return arcana;
    const r = reminderFromMessage(data, addressed);
    if (r && addReminder(data.authorId, data.channelId, r.text, r.due)) {
      msg.react('⏰').catch(() => {});
      return { reminder: r };
    }
    if (arcana) return arcana;
    if (sentry) return sentry;
  } catch (e) { warn(`Функции на сообщение: ${e.message}`); }
  return null;
}

export function onReactionAdd(r, u) {
  archiveReaction(r, u).catch(() => {});
  hooks.arcanaReaction?.(r, u);
  return communityReaction(r, u);
}

let bot = null;
let ctx = null;
export function attachFeatures(api, context) {
  bot = api; ctx = context; try { attachVoiceMod(api, context); } catch (e) { warn(`Войс-модерация: ${e.message}`); } attachGuardian(api); attachSentinel(api); attachWedding(api, context); attachDrama(api, context);
  try { initArcana(api, context); } catch (e) { warn(`Тайны: ${e.message}`); }
  try { recoverPoker(api); } catch (e) { warn(`Покер: ${e.message}`); }
  try { initArchive(api, context); } catch (e) { warn(`Архив: ${e.message}`); }
  try { attachDemands(api, context); } catch (e) { warn(`Капризы: ${e.message}`); }
  attachEconReport(api);
  initModlog(api, context).catch((e) => warn(`Журнал модерации: ${e.message}`));
}

export function startFeatures() {
  try { birthdaysFromFacts(); } catch (e) { warn(`ДР из фактов: ${e.message}`); }
  // кошельки всем, кто уже писал: стартовый капитал от накопленного XP
  try { for (const u of db.prepare("SELECT id FROM users WHERE msg_count > 0 AND id NOT LIKE 'panel-%'").all()) wallet(u.id); } catch (e) { warn(`Кошельки: ${e.message}`); }
  try { refreshOutfit(); } catch (e) { error('Наряд Клода', e); }
  try { crashRecover(); } catch (e) { warn(`Краш: ${e.message}`); }
  try { tableRecover(); } catch (e) { warn(`Общий стол: ${e.message}`); }
  try { seedPurseFromHistory(); } catch (e) { warn(`Кошелёк Клода: ${e.message}`); }
  // первая уборка базы сразу, дальше — каждую ночь в 5:00
  if (!kv.get('maintenanceAt')) setTimeout(() => { try { maintenance(); } catch (e) { warn(`Обслуживание: ${e.message}`); } }, 90 * 1000).unref();
  setInterval(async () => {
    try { refreshOutfit(); } catch (e) { warn(`Наряд: ${e.message}`); }
    if (!bot?.isReady()) return;
    await remindersTick(bot.send).catch((e) => warn(`Напоминания: ${e.message}`));
    if (ctx) await courtTick(bot, ctx).catch((e) => warn(`Суд: ${e.message}`));
    // ручной запуск автопоста: kv autoPost:now = true или название вида (fact, riddle, memory…)
    const apNow = kv.get('autoPost:now');
    if (apNow && ctx) { kv.set('autoPost:now', null); await autoPostTick(bot, ctx, { force: true, type: typeof apNow === 'string' ? apNow : null }).catch((e) => warn(`Автопост: ${e.message}`)); }
    // запланированные автопосты: kv autoPost:due = [метки времени]
    const due = kv.get('autoPost:due') || [];
    if (ctx && due.some((t) => t <= Date.now())) {
      kv.set('autoPost:due', due.filter((t) => t > Date.now()));
      await autoPostTick(bot, ctx, { force: true }).catch((e) => warn(`Автопост по расписанию: ${e.message}`));
    }
    // комикс прямо сейчас (kv comic:now): по последним сообщениям основного канала, даже если чат притих
    if (ctx && kv.get('comic:now')) {
      kv.set('comic:now', null);
      try {
        const ch = typeof ctx.mainChannelId === 'function' ? ctx.mainChannelId() : ctx.mainChannelId;
        const c = ch && await makeComic({ client: bot.client?.(), ch, channelName: bot.client?.()?.channels?.cache?.get(ch)?.name || '' });
        if (c) await bot.send(ch, { content: `📺 **${c.title}** · серия #${c.series}`, files: [c.file], allowedMentions: { parse: [] } });
        else warn('Комикс: в канале меньше трёх сообщений');
      } catch (e) { warn(`Комикс: ${e.message}`); }
    }
  }, 20 * 1000).unref();
  setInterval(async () => {
    try { maintenanceTick(); } catch (e) { warn(`Обслуживание: ${e.message}`); }
    if (!bot?.isReady() || !ctx) return;
    await birthdayTick(bot, ctx.mainChannelId).catch((e) => warn(`ДР: ${e.message}`));
    try { snapshotTick(); } catch (e) { warn(`Снимок экономики: ${e.message}`); }
    await lotteryTick(bot, ctx.mainChannelId).catch((e) => warn(`Лотерея: ${e.message}`));
    await bankTick(bot, ctx.mainChannelId).catch((e) => warn(`Банк: ${e.message}`));
    await exchangeTick(bot, ctx.mainChannelId).catch((e) => warn(`Биржа: ${e.message}`));
    await wantedTick(bot, ctx.mainChannelId).catch((e) => warn(`Розыск: ${e.message}`));
    await auctionTick(bot, ctx.mainChannelId).catch((e) => warn(`Аукцион: ${e.message}`));
    await bjTourTick(bot, ctx.mainChannelId).catch((e) => warn(`Турнир: ${e.message}`));
    await vestnikTick(bot, ctx.mainChannelId).catch((e) => warn(`Вестник: ${e.message}`));
    await treasuryTick(bot, ctx.mainChannelId).catch((e) => warn(`Кошелёк Клода: ${e.message}`));
    await sentinelTick().catch((e) => warn(`Часовой: ${e.message}`));
    await secretsTick(bot, ctx).catch((e) => warn(`Секреты: ${e.message}`));
    await arcanaTick(bot, ctx).catch((e) => warn(`Тайны: ${e.message}`));
    await archiveTick().catch((e) => warn(`Архив: ${e.message}`));
    await canvasTick(bot, ctx).catch((e) => warn(`Холст: ${e.message}`));
    await weddingTick().catch((e) => warn(`Свадьба: ${e.message}`));
    await demandsTick().catch((e) => warn(`Капризы: ${e.message}`));
    econReportTick().catch((e) => warn(`Сводка экономики: ${e.message}`)); // свой процесс, не ждём
    await dramaTick().catch((e) => warn(`Сюжеты: ${e.message}`));
    await cipherTick(bot).catch((e) => warn(`Шифровки: ${e.message}`));
    await newYearTick(bot, typeof ctx.mainChannelId === 'function' ? ctx.mainChannelId() : ctx.mainChannelId).catch((e) => warn(`Новый год: ${e.message}`));
    await seasonalTick(bot, { mainChannelId: ctx.mainChannelId, postWrapped: (o) => postWrapped({ ...o, bot }) }).catch((e) => warn(`Сезон: ${e.message}`));
  }, 60 * 1000).unref();
  setInterval(async () => {
    await memoryTick().catch((e) => warn(`Память: ${e.message}`));
    if (!bot?.isReady() || !ctx) return;
    await friendTick(bot, ctx).catch((e) => warn(`Друзья: ${e.message}`));
    await autoQuoteTick(bot).catch((e) => warn(`Автоцитата: ${e.message}`));
    await autoMemeTick(bot).catch((e) => warn(`Автомем: ${e.message}`));
    await sentinelSlowTick().catch(() => {});
    await autoPollTick(bot).catch((e) => warn(`Автоопрос: ${e.message}`));
    await autoPostTick(bot, ctx).catch((e) => warn(`Автопост: ${e.message}`));
    await memeFeedTick(bot).catch((e) => warn(`Лента мемов: ${e.message}`));
  }, 10 * 60 * 1000).unref();
}

export const featureBot = () => bot;
export const featureCtx = () => ctx;
