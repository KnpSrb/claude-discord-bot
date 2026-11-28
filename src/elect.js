/**
 * 🗳️ Выборы главы ЦБ Клода — раз в месяц.
 *  1-го числа в 12:00 — регистрация кандидатов (2 дня, взнос 100, с 3 уровня), потом голосование (2 дня), потом итоги.
 *  Кандидат выбирает курс: 🦅 ястреб (ставку чаще повышают), 🕊️ голубь (чаще снижают), ⚖️ центрист (чаще держат).
 *  Глава ЦБ: курс влияет на решения совета директоров (раз в 3 дня), один внеочередной указ ±0.25% за срок,
 *  зарплата 25 монет в день из кошелька Клода, бейдж «Глава ЦБ». Голосовать — с 20 сообщений на сервере, за себя нельзя.
 */
import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { db, kv, getUser } from './db.js';
import { spend, addCoins, wallet, COIN, debtBlock } from './economy.js';
import { toPurse, fromPurse } from './purse.js';
import { getLevel } from './levels.js';
import { info } from './logger.js';
import { local } from './time.js';
import { tickHooks, viewExtras, keyBias, keyNudge, keyRate, pctStr } from './bank.js';

const nameOf = (id) => getUser(id)?.display_name || 'кто-то';
const eph = (it, content) => it.reply({ content, flags: MessageFlags.Ephemeral });
const REG_MS = 2 * 864e5, VOTE_MS = 2 * 864e5, FEE = 100, SALARY = 25;
export const STANCES = {
  hawk: { name: 'Ястреб', emoji: '🦅', about: 'ставку чаще повышают: вклады доходнее, кредиты дороже', bias: { up: 0.55, down: 0.15 } },
  dove: { name: 'Голубь', emoji: '🕊️', about: 'ставку чаще снижают: кредиты дешевле', bias: { up: 0.15, down: 0.55 } },
  center: { name: 'Центрист', emoji: '⚖️', about: 'ставку чаще держат на месте', bias: { up: 0.2, down: 0.2 } },
};
const cur = () => kv.get('elect:cur');
export const head = () => kv.get('elect:head');
keyBias.f = () => { const h = head(); return h ? { ...STANCES[h.stance].bias, who: h.uid } : null; };

function startElection(now = Date.now()) {
  const e = { id: local(now).key.slice(0, 7), start: now, regEnd: now + REG_MS, voteEnd: now + REG_MS + VOTE_MS, cands: {}, votes: {}, announced: {} };
  kv.set('elect:cur', e);
  info(`🗳️ Выборы главы ЦБ: старт ${e.id}`);
  return e;
}
const phase = (e, now = Date.now()) => (!e || e.done ? 'none' : now < e.regEnd ? 'reg' : now < e.voteEnd ? 'vote' : 'count');

function run(uid, stance, slogan) {
  const e = cur();
  if (phase(e) !== 'reg') return 'Сейчас регистрация закрыта. Выборы — каждый месяц с 1-го числа';
  if (e.cands[uid]) return 'Ты уже в бюллетене 🙂';
  if (Object.keys(e.cands).length >= 6) return 'В бюллетене уже 6 кандидатов';
  if (getLevel(uid).level < 3) return 'Баллотироваться — с 3 уровня';
  const b = debtBlock(uid); if (b) return b;
  if (!spend(uid, FEE, 'банк: избирательный взнос')) return `Избирательный взнос — ${FEE} ${COIN}, у тебя ${wallet(uid).coins}`;
  toPurse(FEE, 'выборы', 'избирательный взнос', uid);
  e.cands[uid] = { stance, slogan: (slogan || '').replace(/https?:\/\/\S+|@/g, '').slice(0, 80) };
  kv.set('elect:cur', e);
  return `🗳️ Ты в бюллетене! Курс: ${STANCES[stance].emoji} **${STANCES[stance].name}**${e.cands[uid].slogan ? ` · «${e.cands[uid].slogan}»` : ''}. Голосование начнётся <t:${Math.floor(e.regEnd / 1000)}:R> — агитируй!`;
}
function vote(uid, cand) {
  const e = cur();
  if (phase(e) !== 'vote') return phase(e) === 'reg' ? `Голосование начнётся <t:${Math.floor(e.regEnd / 1000)}:R>` : 'Сейчас голосования нет';
  if (!e.cands[cand]) return 'Этого человека нет в бюллетене';
  if (cand === uid) return 'За себя голосовать нельзя 🙂';
  if ((getUser(uid)?.msg_count || 0) < 20) return 'Голосуют те, у кого хотя бы 20 сообщений на сервере';
  const was = e.votes[uid];
  e.votes[uid] = cand;
  kv.set('elect:cur', e);
  kv.set(`stat:voted:${uid}`, (kv.get(`stat:voted:${uid}`) || 0) + (was ? 0 : 1));
  return `🗳️ Голос ${was ? 'изменён' : 'принят'}: **${nameOf(cand)}** ${STANCES[e.cands[cand].stance].emoji}. Тайна голосования соблюдена 🤫`;
}
function decree(uid, dir) {
  const h = head();
  if (!h || h.uid !== uid) return 'Указы подписывает только глава ЦБ';
  if (h.decrees >= 1) return 'Внеочередной указ уже был в этом сроке';
  const { old, r } = keyNudge(dir);
  if (old === r) return 'Ставка уже на пределе';
  h.decrees = 1; kv.set('elect:head', h);
  kv.set('elect:decree', { uid, old, r, ts: Date.now() }); // объявит тик
  return `🖋️ Указ подписан: ключевая ставка ${pctStr(old)} → **${pctStr(r)}** в день`;
}
function tally(e) {
  const t = {};
  for (const c of Object.keys(e.cands)) t[c] = 0;
  for (const c of Object.values(e.votes)) if (t[c] !== undefined) t[c]++;
  return Object.entries(t).sort((a, b) => b[1] - a[1] || Math.random() - 0.5);
}

function statusView() {
  const e = cur(), h = head(), ph = phase(e);
  const lines = [];
  lines.push(h ? `👑 Глава ЦБ: **${nameOf(h.uid)}** ${STANCES[h.stance].emoji} ${STANCES[h.stance].name} (до следующих выборов)${h.decrees ? '' : ' · указ ещё не использован'}` : '👑 Глава ЦБ: Клод (врио) ⚖️');
  lines.push(`🏛️ Ключевая ставка: **${pctStr(keyRate())}** в день`);
  if (ph === 'reg') lines.push(`\n📝 **Регистрация** до <t:${Math.floor(e.regEnd / 1000)}:f> — \`/elect баллотироваться\` (взнос ${FEE}, с 3 уровня)`);
  if (ph === 'vote') lines.push(`\n🗳️ **Голосование** до <t:${Math.floor(e.voteEnd / 1000)}:f> — \`/elect голосовать\`. Проголосовало: ${Object.keys(e.votes).length}`);
  if (ph === 'none') lines.push('\nСледующие выборы — 1-го числа в 12:00');
  if (e && ph !== 'none') lines.push(Object.entries(e.cands).map(([u, c]) => `${STANCES[c.stance].emoji} **${nameOf(u)}** — ${STANCES[c.stance].name}${c.slogan ? `: «${c.slogan}»` : ''}`).join('\n') || '_кандидатов пока нет_');
  const emb = new EmbedBuilder().setColor(0x2f6fb0).setTitle('🗳️ Выборы главы ЦБ Клода').setDescription(lines.join('\n'))
    .addFields({ name: 'Курсы', value: Object.values(STANCES).map((s) => `${s.emoji} **${s.name}** — ${s.about}`).join('\n') })
    .setFooter({ text: `Глава ЦБ: влияет на заседания, 1 внеочередной указ за срок, зарплата ${SALARY}/день` });
  return { embeds: [emb], allowedMentions: { parse: [] } };
}

tickHooks.push(async (bot, say) => {
  const now = Date.now(), t = local(now);
  let e = cur();
  if (!kv.get('elect:boot')) { kv.set('elect:boot', 1); if (!e) e = startElection(now); }
  else if (t.d === 1 && t.h >= 12 && (!e || (e.done && e.id !== t.key.slice(0, 7)))) e = startElection(now);
  if (!e) return;
  const ph = phase(e, now);
  if (ph === 'reg' && !e.announced.reg) {
    e.announced.reg = 1; kv.set('elect:cur', e);
    await say(`🗳️ **Выборы главы ЦБ Клода!** Открыта регистрация кандидатов до <t:${Math.floor(e.regEnd / 1000)}:f>.\nГлава ЦБ влияет на ключевую ставку: 🦅 ястреб — повышает, 🕊️ голубь — снижает, ⚖️ центрист — держит. Плюс внеочередной указ и зарплата ${SALARY} ${COIN}/день.\nБаллотироваться: \`/elect баллотироваться\` (взнос ${FEE}, с 3 уровня)`);
  }
  if (ph === 'vote' && !e.announced.vote) {
    e.announced.vote = 1; kv.set('elect:cur', e);
    const c = Object.entries(e.cands);
    if (c.length) await say(`🗳️ **Голосование открыто** до <t:${Math.floor(e.voteEnd / 1000)}:f>! Кандидаты:\n${c.map(([u, x]) => `${STANCES[x.stance].emoji} **${nameOf(u)}** — ${STANCES[x.stance].name}${x.slogan ? `: «${x.slogan}»` : ''}`).join('\n')}\nГолосуй: \`/elect голосовать\``);
  }
  if (ph === 'count') {
    e.done = 1; kv.set('elect:cur', e);
    const res = tally(e);
    if (!res.length) { await say('🗳️ На выборы главы ЦБ никто не пришёл 🦗 Клод остаётся врио ещё на месяц ⚖️'); kv.set('elect:head', null); return; }
    const [win, n] = res[0];
    const h = { uid: win, stance: e.cands[win].stance, since: now, decrees: 0, paid: '' };
    kv.set('elect:head', h);
    kv.set(`stat:ceo:${win}`, (kv.get(`stat:ceo:${win}`) || 0) + 1);
    info(`🗳️ Глава ЦБ: ${nameOf(win)} (${n} голосов)`);
    await say(`🏛️ **Итоги выборов!** Новый глава ЦБ Клода — **${nameOf(win)}** ${STANCES[h.stance].emoji} ${STANCES[h.stance].name} (${n} гол.)\n${res.map(([u, v]) => `${nameOf(u)} — ${v}`).join(' · ')}\nТеперь курс ${STANCES[h.stance].name.toLowerCase()}а влияет на ключевую ставку. Поздравляем! 🎉`);
    bot?.dm?.(win, { content: `🏛️ Ты избран(а) главой ЦБ Клода! Зарплата ${SALARY} ${COIN}/день, и один внеочередной указ: \`/elect указ\` — поднять или снизить ставку на 0.25%.` }).catch(() => {});
  }
  const d = kv.get('elect:decree');
  if (d) { kv.set('elect:decree', null); await say(`🖋️ **Внеочередной указ главы ЦБ ${nameOf(d.uid)}:** ключевая ставка ${d.r > d.old ? 'повышена' : 'снижена'} с ${pctStr(d.old)} до **${pctStr(d.r)}** в день!`); }
  const h = head();
  if (h && h.paid !== t.key && t.h >= 10) {
    h.paid = t.key; kv.set('elect:head', h);
    if (fromPurse(SALARY, 'выборы', 'зарплата главы ЦБ', h.uid)) addCoins(h.uid, SALARY, 'зарплата: глава ЦБ');
  }
});
viewExtras.push(() => { const h = head(); return { name: '👑 Глава ЦБ', value: h ? `${nameOf(h.uid)} ${STANCES[h.stance].emoji}` : 'Клод (врио) ⚖️', inline: true }; });

export const electCommands = [
  new SlashCommandBuilder().setName('elect').setDescription('🗳️ Выборы главы ЦБ: кандидаты, голосование, указы')
    .addSubcommand((s) => s.setName('статус').setDescription('Кто глава ЦБ, кандидаты, сроки'))
    .addSubcommand((s) => s.setName('баллотироваться').setDescription(`Выдвинуться (взнос ${FEE})`)
      .addStringOption((o) => o.setName('курс').setDescription('Твоя политика').setRequired(true).addChoices(...Object.entries(STANCES).map(([k, s]) => ({ name: `${s.emoji} ${s.name} — ${s.about}`.slice(0, 100), value: k }))))
      .addStringOption((o) => o.setName('лозунг').setDescription('Предвыборный лозунг').setRequired(false).setMaxLength(80)))
    .addSubcommand((s) => s.setName('голосовать').setDescription('Отдать голос').addUserOption((o) => o.setName('кандидат').setDescription('За кого').setRequired(true)))
    .addSubcommand((s) => s.setName('указ').setDescription('Только для главы ЦБ: внеочередное решение по ставке')
      .addStringOption((o) => o.setName('ставка').setDescription('Что сделать').setRequired(true).addChoices({ name: '⬆️ Повысить на 0.25%', value: 'up' }, { name: '⬇️ Снизить на 0.25%', value: 'down' }))),
].map((c) => c.toJSON());
export async function onElectCommand(it) {
  if (it.commandName !== 'elect') return false;
  const uid = it.user.id, sub = it.options.getSubcommand(false);
  if (sub === 'баллотироваться') await eph(it, run(uid, it.options.getString('курс'), it.options.getString('лозунг')));
  else if (sub === 'голосовать') await eph(it, vote(uid, it.options.getUser('кандидат').id));
  else if (sub === 'указ') await eph(it, decree(uid, it.options.getString('ставка') === 'up' ? 1 : -1));
  else await it.reply(statusView());
  return true;
}
export function electPrompt() {
  const h = head(), e = cur(), ph = phase(e);
  return ` Глава ЦБ Клода: ${h ? `${nameOf(h.uid)} (${STANCES[h.stance].name})` : 'Клод, врио'}.${ph === 'reg' ? ' Идёт регистрация кандидатов на выборы (/elect).' : ph === 'vote' ? ` Идёт голосование за главу ЦБ (/elect), кандидаты: ${Object.keys(e.cands).map(nameOf).join(', ')}.` : ''}`;
}
export const __t = { startElection, run, vote, decree, tally, phase };
