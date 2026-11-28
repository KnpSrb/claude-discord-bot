// 🖼️ Автомемы: Клод сам делает мем по оживлённому чату, с лимитами
// Запуск: npm test (на копии базы, без ИИ — текст мема запасной)
const R = new URL('../src/', import.meta.url).href;
await import(R + 'features.js');
const A = await import(R + 'automeme.js');
const { db, kv } = await import(R + 'db.js');
const { local } = await import(R + 'time.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };

const sent = [];
const bot = { isReady: () => true, send: async (ch, p) => { sent.push({ ch, ...p }); return { id: 'm' }; } };
const cols = db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
const now = Date.now();
for (let i = 0; i < 14; i++) {
  const row = { id: `am-${now}-${i}`, channel_id: 'meme-ch', guild_id: 'g', author_id: 'u' + (i % 3), author_name: 'Тест' + (i % 3), content: 'ахаха смотри что ' + i, created_at: now - i * 60e3, is_bot: 0 };
  const keys = Object.keys(row).filter((k) => cols.includes(k));
  db.prepare(`INSERT OR IGNORE INTO messages (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
}
kv.set('autoMeme:at', 0); kv.set(`autoMeme:n:${local().key}`, 0);
const at = (h) => { const L = local(); return Date.now() + ((h - L.h) * 60 - L.min) * 60e3; };
const realRandom = Math.random; Math.random = () => 0.01; // шанс «выпал»
ok(await A.autoMemeTick(bot, { now: at(3) }) === null && !sent.length, 'ночью мемов нет');
const m = await A.autoMemeTick(bot, { now: at(15) });
ok(m && sent.length === 1 && sent[0].ch === 'meme-ch' && /^claude-meme(-\w+)?\.(png|gif)$/.test(sent[0].files?.[0]?.name || ''), `днём — мем в самый живой канал: «${m?.top} / ${m?.bottom}»`);
ok(await A.autoMemeTick(bot, { now: at(15) + 30 * 60e3 }) === null, 'через полчаса — рано (перерыв между мемами)');
kv.set(`autoMeme:n:${local(at(15)).key}`, 99);
ok(await A.autoMemeTick(bot, { now: at(20) }) === null, 'дневной лимит исчерпан — нет');
Math.random = realRandom;
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
