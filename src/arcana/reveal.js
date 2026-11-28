/**
 * 🔓 Тайна дня. Каждый день в 12:00 Клод раскрывает всему серверу одну ещё не найденную тайну:
 * пишет в главный канал, что это и как её найти, и открывает её строку в /secrets (как «Клод — раскрыл для всех»).
 * Порядок: ультимативные → тайная экономика → секретные ачивки → тайные предметы. Архив не трогаем:
 * его функции открывает тот, кто первым раскроет дело.
 * Раскрыть прямо сейчас: kv 'reveal:now' = true (подхватит ближайшая минута).
 */
import { EmbedBuilder } from 'discord.js';
import { db, kv } from '../db.js';
import { local } from '../time.js';
import { tableState, ULT_BY } from './registry.js';
import { info, warn } from '../logger.js';

const HOUR = 12;
const CLAUDE = 'claude';

/* Как найти тайные предметы (условия из hidden.js и других модулей) */
const ITEM_HOW = {
  night_pearl: 'Закинь удочку (/fish) с 3:30 до 3:39 ночи — шанс 30%.',
  golden_ticket: 'Шанс 1 к 2500 на любое сообщение в чате. У Клода его можно обменять на мистический кейс.',
  lucky_13: 'Открой свой 13-й кейс.',
  cursed_coin: 'Сделай так, чтобы после кейса баланс заканчивался на 666. Монету можно подбросить: ставка до 200, 50 на 50.',
  void_shard: 'Открой кейс, оставшись совсем без монет, — шанс 50%.',
  diary_page: 'Угости Клода едой 30 раз.',
  duck_king: 'Собери 5 уточек и открой /inv — они выберут короля.',
  echo_shell: 'Открой кейс ровно в 0:00 — или бутылку с запиской в полночь.',
  philosopher_stone: 'Открой мистический сундук под зельем удачи — шанс 20%. Раз в день превращает 5 камней в золотой слиток.',
  pixel_heart: 'Стань Клоду самым близким другом (отношение 0.95 и выше) и открой /inv.',
  pioneer: 'Достаётся тому, кто первым на сервере найдёт легендарный предмет.',
  mirror_shard: 'Напиши в чат палиндром от 7 букв — фразу, которая читается одинаково с обеих сторон.',
  owl_feather: 'Пиши в чат в 4 часа ночи — шанс 20%.',
  rain_drop: 'Вылови на рыбалке мусор 3 раза подряд.',
  twin_coin: 'Выбей из кейсов один и тот же приз (лучше «обычного») два раза подряд.',
  black_cat: 'Открой кейс в пятницу, когда на часах :13 минут.',
  rainbow_scale: 'Поймай легендарную рыбу, когда в коллекции уже есть золотая рыбка и рыба-Клод.',
  perfect_scroll: 'Напиши сообщение ровно из 100 символов.',
  quiet_stone: 'Напиши первым в канале, где 12 часов никто не писал.',
  pi_coin: 'Сделай так, чтобы после кейса или рыбалки на балансе было ровно 314.',
  collector_badge: 'Собери 100 разных вещей в коллекции и открой /inv.',
  dragon_hoard: 'Накопи 10 000 монет и открой /inv.',
  loser_cup: 'Открой 10 кейсов подряд, в которых не выпадет ничего лучше «обычного».',
  midnight_key: 'Открой алмазный, королевский или космический кейс с 0:00 до 0:04.',
  claude_photo: 'Угости Клода едой, когда ему грустно (настроение — /mood).',
  gift_ribbon: 'Подари друзьям 20 вещей.',
  leviathan_scale: 'Нанеси больше всех урона Левиафану.',
};

/* Как сработать тайной экономике (см. eco.js) */
const ECO_HOW = {
  'e:robin': 'Срабатывает само: когда самый богатый из активных выигрывает в казино от 100 чистыми, а у кого-то почти пусто, часть выигрыша (5–40) уходит самому бедному. Не чаще раза в 6 часов.',
  'e:chain': 'Получил монеты переводом (/give) — в течение 2 часов переведи дальше новому человеку. С трёх человек в цепочке Клод докидывает каждому, и ещё раз за каждое новое звено.',
  'e:treasure': 'Следи за /treasury: по обрывку карты в день — слово-пароль анаграммой, канал и час. Первый, кто напишет пароль в этом канале в этот час, забирает клад. Через 7 дней Клод выкапывает его обратно.',
};

/** Следующая нераскрытая тайна по порядку (или null) */
export function nextSecret() {
  const st = tableState();
  for (const key of ['ult', 'eco', 'ach', 'item']) {
    const s = st.find((x) => x.key === key);
    const row = s?.rows.find((r) => !r.found);
    if (!row) continue;
    let how = '';
    if (key === 'ult') how = ULT_BY[row.code]?.hints?.at(-1)?.text || '';
    else if (key === 'eco') how = ECO_HOW[row.code] || '';
    else if (key === 'ach') how = `${row.desc}. Награда — 100 монет.`;
    else if (key === 'item') how = ITEM_HOW[row.item] || '';
    return { key, section: `${s.em} ${s.ru}`, row, how };
  }
  return null;
}
const leftCount = () => tableState().filter((s) => ['ult', 'eco', 'ach', 'item'].includes(s.key)).reduce((a, s) => a + s.rows.filter((r) => !r.found).length, 0);

/** Открыть строку в таблице тайн как «Клод — раскрыл для всех» */
function open(n) {
  const now = Date.now();
  if (n.key === 'ult' || n.key === 'eco') db.prepare('INSERT OR IGNORE INTO discoveries (code, user_id, ts, uses) VALUES (?,?,?,0)').run(n.row.code, CLAUDE, now);
  else if (n.key === 'ach') db.prepare('INSERT OR IGNORE INTO achievements (user_id, code, ts) VALUES (?,?,?)').run(CLAUDE, n.row.code.slice(2), now);
  else if (n.key === 'item') db.prepare('INSERT OR IGNORE INTO fish_seen (user_id, item, n, best, first_ts) VALUES (?,?,1,0,?)').run(CLAUDE, n.row.item, now);
}

export async function revealOne(send, channelId) {
  const n = nextSecret();
  if (!n || !send || !channelId) return null;
  open(n);
  const left = leftCount();
  const e = new EmbedBuilder().setColor(0x7fe0ff).setTitle('🔓 Тайна дня раскрыта!')
    .setDescription([
      `-# ${n.section}`,
      `# ${n.row.em} ${n.row.ru}`,
      n.row.desc ? `_${n.row.desc}_` : '',
      '',
      n.how ? `**Как найти:** ${n.how}` : '',
    ].filter((x) => x !== '').join('\n'))
    .setFooter({ text: left ? `Каждый день в ${HOUR}:00 Клод раскрывает ещё одну. Нераскрытых осталось: ${left} — найдите их раньше 🤫` : 'Это была последняя тайна. Таблица /secrets раскрыта целиком!' });
  await send(channelId, { embeds: [e], allowedMentions: { parse: [] } });
  const log = kv.get('reveal:log') || [];
  log.push({ code: n.row.code, ts: Date.now() });
  kv.set('reveal:log', log.slice(-200));
  info(`🔓 Тайна дня: ${n.row.code}`);
  return n.row.code;
}

/** Раз в минуту: в 12:00 — тайна дня; по флагу reveal:now — сразу */
export async function revealTick(bot, ctx) {
  if (!bot?.isReady?.()) return;
  const ch = typeof ctx?.mainChannelId === 'function' ? ctx.mainChannelId() : null;
  if (!ch) return;
  if (kv.get('reveal:now')) {
    kv.set('reveal:now', null);
    await revealOne(bot.send, ch).catch((e) => warn(`Тайна дня: ${e.message}`));
    return;
  }
  const t = local();
  if (t.h === HOUR && kv.get('reveal:day') !== t.key) {
    kv.set('reveal:day', t.key);
    await revealOne(bot.send, ch).catch((e) => warn(`Тайна дня: ${e.message}`));
  }
}
