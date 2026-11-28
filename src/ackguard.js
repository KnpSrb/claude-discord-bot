/**
 * ⏱️ Страховка от «Приложение не ответило».
 * Discord ждёт подтверждения на кнопку или команду 3 секунды. Если обработчик не успевает
 * (или кнопка устарела и её никто не узнал), страховка:
 *  - через ~2 с сама подтверждает взаимодействие (кнопка — тихо, команда — «думает…» только для автора)
 *    и дальше перенаправляет ответ обработчика в правильный метод;
 *  - если обработчик закончил и за эти ~2 с так ничего и не ответил — говорит, что кнопка устарела.
 * Всё это пишется в журнал, чтобы было видно, что именно тормозит.
 */
import { MessageFlags } from 'discord.js';
import { warn, info } from './logger.js';

const LIMIT = 1800;
const isEph = (p) => !!p && typeof p === 'object' && ((Number(p.flags) & MessageFlags.Ephemeral) === MessageFlags.Ephemeral || p.ephemeral === true);
const label = (it) => (it.isChatInputCommand?.() || it.isMessageContextMenuCommand?.() ? `/${it.commandName}` : `кнопка ${it.customId}`);

/** Обернуть взаимодействие. Возвращает finish(), которую надо вызвать после обработчика */
export function guard(it) {
  let acked = false, auto = false, autoP = null;
  const isCommand = !!(it.isChatInputCommand?.() || it.isMessageContextMenuCommand?.());
  const orig = {};
  for (const k of ['reply', 'deferReply', 'update', 'deferUpdate', 'showModal']) if (typeof it[k] === 'function') orig[k] = it[k].bind(it);
  const after = async () => { if (autoP) await autoP.catch(() => {}); };
  let failed = false;
  // подтверждение засчитывается, только если Discord его принял
  const ack = (p) => {
    acked = true;
    return p.catch((e) => { acked = false; failed = true; warn(`⏱️ Discord отклонил ответ на ${label(it)}: ${e.message}`); throw e; });
  };

  it.reply = async (p) => {
    if (!auto) return ack(orig.reply(p));
    await after();
    if (isCommand && !isEph(p)) {
      const m = await it.followUp(p);
      await it.deleteReply().catch(() => {});
      return p?.withResponse ? { resource: { message: m } } : m;
    }
    const m = isCommand ? await it.editReply(p) : await it.followUp(p);
    return p?.withResponse ? { resource: { message: m } } : m;
  };
  it.deferReply = async (p) => { if (!auto) return ack(orig.deferReply(p)); return after(); };
  if (orig.update) it.update = async (p) => { if (!auto) return ack(orig.update(p)); await after(); return it.editReply(p); };
  if (orig.deferUpdate) it.deferUpdate = async (p) => { if (!auto) return ack(orig.deferUpdate(p)); return after(); };
  if (orig.showModal) {
    it.showModal = async (m) => {
      if (!auto) return ack(orig.showModal(m));
      await after();
      return it.followUp({ content: '⌛ Не успел открыть окно — нажми ещё раз.', flags: MessageFlags.Ephemeral }).catch(() => {});
    };
  }

  let done = false;
  const timer = setTimeout(() => {
    if (acked || it.replied || it.deferred) return;
    if (done) {
      // обработчик закончил и ничего не ответил — кнопку никто не узнал
      info(`⌛ Никто не ответил на ${label(it)}`);
      const content = failed ? '😵 Не получилось показать ответ — попробуй ещё раз.' : isCommand ? '😵 Команда не ответила — попробуй ещё раз чуть позже.' : '⌛ Эта кнопка уже не работает: игра закончилась или бот перезапускался. Запусти команду заново.';
      orig.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }
    auto = true;
    warn(`⏱️ ${label(it)} не уложилась в ${LIMIT / 1000} с — подтвердил сам`);
    autoP = (isCommand || !orig.deferUpdate ? orig.deferReply({ flags: MessageFlags.Ephemeral }) : orig.deferUpdate()).catch((e) => warn(`⏱️ Не удалось подтвердить ${label(it)}: ${e.message}`));
  }, LIMIT);
  timer.unref?.();

  return async function finish() {
    done = true;
    if (!auto) return;
    await after();
    if (isCommand && !it.replied) {
      const r = await it.fetchReply().catch(() => null);
      if (r && !r.content && !r.embeds?.length) await it.editReply({ content: '😵 Не получилось — попробуй ещё раз.' }).catch(() => {});
    }
  };
}
