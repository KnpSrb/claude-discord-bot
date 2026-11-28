// 🎞️ Мем-гифки с Клодом: 8 форматов, /meme шаблон, длинные подписи, автомем гифкой
// Запуск: npm test (на копии базы, без ИИ — подписи запасные)
const R = new URL('../src/', import.meta.url).href;
const F = await import(R + 'features.js');
const M = await import(R + 'memegifs.js');
const G = await import(R + 'games.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };
const isGif = (b) => Buffer.isBuffer(b) && b.subarray(0, 6).toString() === 'GIF89a';

ok(M.MEME_TEMPLATES.length >= 8, `шаблонов: ${M.MEME_TEMPLATES.length} (${M.MEME_TEMPLATES.map((t) => t.id).join(', ')})`);
for (const t of M.MEME_TEMPLATES) {
  const g = M.renderMemeGif(t.id);
  const long = M.renderMemeGif(t.id, t.slots.map(() => 'ОЧЕНЬ ДЛИННАЯ ПОДПИСЬ, КОТОРАЯ ТОЧНО НЕ ВЛЕЗЕТ В ОДНУ СТРОКУ И ДАЖЕ В ДВЕ, НО НЕ ДОЛЖНА ЛОМАТЬ КАРТИНКУ'));
  ok(isGif(g) && isGif(long) && g.length < 200 * 1024 && g.readUInt16LE(6) === 320, `${t.name}: ${Math.round(g.length / 1024)} КБ, длинные подписи не ломают`);
}
const fb = await M.chatMemeGif('нет-такого-канала');
ok(M.MEME_TEMPLATES.some((t) => t.id === fb.id) && fb.texts.length >= 1, `без ИИ — запасной мем «${fb.id}»`);

const fake = (str) => {
  const it = { commandName: 'meme', channelId: 'c1', user: { id: 'm1', username: 'm1' }, out: [],
    options: { getString: (n) => str[n] ?? null, getUser: () => null, getInteger: () => null },
    deferReply: async () => {}, reply: async (p) => it.out.push(p), editReply: async (p) => it.out.push(p) };
  return it;
};
let it = fake({ 'шаблон': 'drake', 'текст': 'спать | играть в покер' });
await G.onGameCommand(it);
ok(it.out[0]?.files?.[0]?.name === 'claude-meme-drake.gif', '/meme шаблон:drake текст:«a | b» → гифка');
it = fake({ 'шаблон': 'png', 'текст': 'верх | низ' });
await G.onGameCommand(it);
ok(it.out[0]?.files?.[0]?.name === 'claude-meme.png', '/meme шаблон: «картинка, как раньше» → PNG');

// автомем гифкой
const A = await import(R + 'automeme.js');
const { db } = await import(R + 'db.js');
const cols = db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
for (let i = 0; i < 3; i++) {
  const row = { id: `mg-${Date.now()}-${i}`, channel_id: 'mg-ch', guild_id: 'g', author_id: 'u', author_name: 'Тест', content: 'ха ' + i, created_at: Date.now() - i * 1000, is_bot: 0 };
  const keys = Object.keys(row).filter((k) => cols.includes(k));
  db.prepare(`INSERT OR IGNORE INTO messages (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
}
const sent = [], rnd = Math.random; Math.random = () => 0.01;
await A.autoMemeTick({ isReady: () => true, send: async (ch, p) => sent.push(p) }, { force: true });
Math.random = rnd;
ok(/^claude-meme-\w+\.gif$/.test(sent[0]?.files?.[0]?.name || ''), `автомем гифкой: ${sent[0]?.files?.[0]?.name}`);
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
