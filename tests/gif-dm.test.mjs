// Гифки прикладываются к ЛС модерации
// Запуск: npm test (на копии базы, без ИИ)
const B = await import(new URL('../src/banwords.js', import.meta.url).href);
const V = await import(new URL('../src/voicemod.js', import.meta.url).href);
const { kv } = await import(new URL('../src/db.js', import.meta.url).href);
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };
const dms = [];
const mem = (id, extra = {}) => ({ id, displayName: 'Т', moderatable: true, bannable: true, guild: { ownerId: 'x' }, client: { application: { owner: { id: 'y' } } },
  voice: { channel: { name: 'Т' }, disconnect: async () => {} }, timeout: async () => {}, ban: async () => {}, send: async (p) => dms.push(p), ...extra });
const gifOf = (p) => { const f = p?.files?.[0]; const a = f?.attachment; return Buffer.isBuffer(a) && a.subarray(0, 6).toString() === 'GIF89a' ? `${f.name} (${Math.round(a.length / 1024)} КБ)` : null; };
kv.set('bw:kicks:g1', []); kv.set('bw:vhits:g1', []);
for (let i = 1; i <= 10; i++) { kv.set('bw:vlast:g1', 0); await B.banVoice(mem('g1'), 'ну ты и бандера', async () => {}); }
ok(gifOf(dms[0])?.startsWith('claude-kick-'), `1-й вылет → ${gifOf(dms[0])}`);
ok(gifOf(dms[6])?.startsWith('claude-banwarn-'), `7-й вылет → ${gifOf(dms[6])}`);
ok(gifOf(dms[9])?.startsWith('claude-ban-') && dms[9].content.includes('банит'), `10-й (бан) → ${gifOf(dms[9])}`);
// владелец на 10-м
dms.length = 0; kv.set('bw:kicks:x', []); kv.set('bw:vhits:x', []);
for (let i = 1; i <= 10; i++) { kv.set('bw:vlast:x', 0); await B.banVoice(mem('x'), 'сво', async () => {}); }
ok(gifOf(dms[9])?.startsWith('claude-banwarn-') && dms[9].content.includes('Любого другого'), `владелец, 10-й → ${gifOf(dms[9])}`);
// оскорбление и незаконное в войсе
dms.length = 0; kv.set('vmod:strikes:g2', []);
await V.punish(mem('g2'), { quote: 'ты дебил' }, 'ты дебил');
ok(gifOf(dms[0])?.startsWith('claude-insult-'), `предупреждение за оскорбление → ${gifOf(dms[0])}`);
dms.length = 0; kv.set('vmod:il:g3', []); kv.set('vmod:illast:g3', 0);
await V.__t.illegalVoice(mem('g3'), 'где купить мефедрон закладкой');
ok(dms.length === 0 || gifOf(dms[0])?.startsWith('claude-illegal-'), `незаконное, предупреждение → ${dms[0] ? gifOf(dms[0]) : 'нейронка простила'}`);
console.log(bad ? `${bad} ОШИБОК` : 'всё ок');
process.exit(bad ? 1 : 0);
