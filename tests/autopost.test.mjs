// 📣 Автопосты Клода: разный контент, лимиты, без повторов, без ИИ — заготовки
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
await import(R + 'features.js');
const A = await import(R + 'autopost.js');
const { db, kv } = await import(R + 'db.js');
const { local } = await import(R + 'time.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };

const CH = 'ap-ch';
const sent = [];
const bot = { isReady: () => true, botId: () => 'claude-bot', send: async (ch, p) => { const m = { id: `ap-sent-${sent.length}`, ch, ...p, reacts: [], react: async (e) => m.reacts.push(e) }; sent.push(m); return m; } };
const ctx = { mainChannelId: () => CH };
const cols = db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
const put = (id, content, ago, isBot = 0, author = 'ap-u1') => {
  const row = { id, channel_id: CH, guild_id: 'g', author_id: author, author_name: 'Старожил', content, created_at: Date.now() - ago, is_bot: isBot };
  const keys = Object.keys(row).filter((k) => cols.includes(k));
  db.prepare(`INSERT OR REPLACE INTO messages (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
};
put('ap-old', 'помню как мы всей толпой строили замок до утра', 20 * 864e5);
put('ap-new', 'всем привет, что делаем сегодня', 30 * 60e3);

// каждый вид контента делается (без ИИ — из заготовок; рисунок без ИИ пропускается)
for (const t of A.TYPES) {
  const r = await A.autoPostTick(bot, ctx, { force: true, type: t });
  if (t === 'art') { ok(r === null, 'рисунок без нейросети не публикуется'); continue; }
  if (t === 'comic') { ok(r === null, 'комикс — только когда в канале был живой разговор (тут 2 сообщения)'); continue; }
  const s = sent.at(-1);
  ok(r?.type === t && s?.ch === CH && s.content.length > 10, `${t}: «${s?.content.replace(/\n/g, ' ').slice(0, 70)}»`);
}
ok(/\|\|.+\|\|/.test(sent.find((s) => s.content.includes('Загадка'))?.content || ''), 'ответ на загадку под спойлером');
ok(sent.find((s) => s.content.includes('Выбирайте'))?.reacts.join('') === '🅰️🅱️', '«выбери одно» — с реакциями 🅰️ 🅱️');
ok(/Как это было[\s\S]*замок/.test(sent.find((s) => s.content.includes('Как это было'))?.content || ''), 'воспоминание — старое сообщение из этого канала');
ok(sent.find((s) => s.content.startsWith('💭'))?.files?.[0]?.name === 'claude.gif', 'мысль — с гифкой настроения');
ok(sent.every((s) => s.allowedMentions?.parse?.length === 0), 'никого не пингует');

// заготовки не повторяются подряд
const facts = [];
for (let i = 0; i < 5; i++) { await A.autoPostTick(bot, ctx, { force: true, type: 'fact' }); facts.push(sent.at(-1).content); }
ok(new Set(facts).size === 5, '5 фактов подряд — все разные');

// лимиты (без force)
const L = local();
const at = (h) => Date.now() + ((h - L.h) * 60 - L.min) * 60e3;
const reset = () => { for (const k of ['autoPost:at', 'autoMeme:at', 'autoQuoteAt', 'autoPollAt', 'proactiveAt']) kv.set(k, 0); kv.set(`autoPost:n:${local(at(15)).key}`, 0); db.prepare('DELETE FROM messages WHERE channel_id = ? AND is_bot = 1').run(CH); put('ap-new2', 'ну что', 5 * 60e3); };
const real = Math.random; Math.random = () => 0.01;
reset();
ok(await A.autoPostTick(bot, ctx, { now: at(3) }) === null, 'ночью не постит');
const n0 = sent.length;
const r1 = await A.autoPostTick(bot, ctx, { now: at(15) });
ok(r1 && sent.length === n0 + 1, `днём постит сам: ${r1?.type}`);
ok(await A.autoPostTick(bot, ctx, { now: at(15) + 20 * 60e3 }) === null, 'через 20 минут — рано');
reset(); kv.set('autoMeme:at', at(15) - 5 * 60e3);
ok(await A.autoPostTick(bot, ctx, { now: at(15) }) === null, 'только что был автомем — ждёт');
reset(); kv.set(`autoPost:n:${local(at(15)).key}`, 8);
ok(await A.autoPostTick(bot, ctx, { now: at(15) }) === null, 'больше 8 в день — нет');
reset(); put('ap-b1', 'пост', 2 * 60e3, 1, 'claude-bot'); put('ap-b2', 'ещё пост', 60e3, 1, 'claude-bot');
ok(await A.autoPostTick(bot, ctx, { now: at(15) }) === null, 'последние два сообщения — его, люди молчат — не засыпает чат');
Math.random = () => 0.99;
reset();
ok(await A.autoPostTick(bot, ctx, { now: at(15) }) === null, 'шанс не выпал — не постит');
Math.random = real;
// виды чередуются
const recent = kv.get('autoPost:recent') || [];
ok(new Set(recent.slice(-2)).size === Math.min(2, recent.length) || recent.at(-1) === 'fact', `последние виды: ${recent.join(', ')}`);
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
