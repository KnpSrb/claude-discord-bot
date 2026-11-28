// Бан-ворды в войсе: предупреждения с 7-го вылета и бан на 10-й
// Запуск: npm test (на копии базы, без ИИ)
const B = await import(new URL('../src/banwords.js', import.meta.url).href);
const { kv } = await import(new URL('../src/db.js', import.meta.url).href);
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };
const dms = [];
const m = { id: 'bw7', displayName: 'Т', moderatable: true, voice: { channel: { name: 'Т' }, disconnect: async () => {} }, send: async (p) => dms.push(p.content) };
kv.set('bw:hits:bw7', []); kv.set('bw:kicks:bw7', []);
for (let i = 1; i <= 8; i++) { kv.set('bw:vlast:bw7', 0); await B.banVoice(m, 'сво', async () => {}); }
dms.forEach((d, i) => console.log(`  ${i + 1}: ${d.includes('забанит') ? '⛔ про бан' : d.includes('-й раз — бан') ? '⚠️ скоро' : '—'}`));
ok(!dms.slice(0, 4).some((d) => /бан/.test(d)), '1–4: без слов про бан');
ok(dms[4].includes('На 10-й раз — бан') && dms[5].includes('На 10-й раз — бан') && !dms[4].includes('забанит'), '5–6: мягкое «на 10-й раз — бан»');
ok(dms[6].includes('забанит') && dms[7].includes('забанит'), '7+: «Клод забанит»');
console.log(bad ? `${bad} ОШИБОК` : 'всё ок'); process.exit(bad ? 1 : 0);
