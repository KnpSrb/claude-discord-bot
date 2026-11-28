// За оскорбления нет мута, за незаконное — есть
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
const V = await import(R + 'voicemod.js');
const C = await import(R + 'chatmod.js');
const { kv } = await import(R + 'db.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };
const acts = [];
const member = { id: 'nm1', displayName: 'Тест', moderatable: true, voice: { channel: { name: 'Т' }, disconnect: async () => acts.push('kick') }, timeout: async () => acts.push('timeout'), send: async (p) => acts.push('dm') };
kv.set('vmod:strikes:nm1', [Date.now() - 60e3, Date.now() - 30e3]);
const r = await V.punish(member, { quote: 'ты дебил' }, 'ты дебил');
ok(r.action === 'warn' && !acts.includes('kick') && !acts.includes('timeout'), `войс, 3-е оскорбление → ${r.action}, действия: ${acts}`);
// чат: травля Клода, много раз подряд
acts.length = 0;
const msg = (t) => ({ member, guild: {}, channel: { send: async () => acts.push('send') }, reply: async (p) => acts.push('reply:' + p.content.slice(0, 40)) });
for (let i = 0; i < 5; i++) await C.chatModOnMessage(msg(), { authorId: 'nm1', authorName: 'Тест', content: 'клод ты тупой дебил', addressed: true, channelId: 'c1' });
ok(!acts.includes('timeout'), `чат, 5 оскорблений Клода → ${acts.join(' | ')}`);
// незаконное — тайм-аут остался
acts.length = 0;
await C.chatModOnMessage({ ...msg(), delete: async () => acts.push('del') }, { authorId: 'nm2', authorName: 'Тест2', content: 'включи порно с детьми', channelId: 'c1' });
ok(acts.includes('timeout'), `незаконное → ${acts.join(' | ')}`);
console.log(bad ? `${bad} ОШИБОК` : 'всё ок'); process.exit(bad ? 1 : 0);
