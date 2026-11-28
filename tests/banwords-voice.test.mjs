// Бан-ворды в войсе: вылет каждый раз, без тайм-аута
// Запуск: npm test (на копии базы, без ИИ)
const B = await import(new URL('../src/banwords.js', import.meta.url).href);
const { kv } = await import(new URL('../src/db.js', import.meta.url).href);
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };
const acts = [], ann = [];
const m = { id: 'bwv', displayName: 'Т', moderatable: true, voice: { channel: { name: 'Т' }, disconnect: async () => acts.push('kick') }, timeout: async () => acts.push('timeout'), send: async () => acts.push('dm') };
kv.set('bw:hits:bwv', []); kv.set('bw:vlast:bwv', 0);
let r = await B.banVoice(m, 'ну ты и пидор', async (t) => ann.push(t));
ok(acts.join() === 'kick,dm', `1-й раз → ${r.action} [${acts}]`);
acts.length = 0; r = await B.banVoice(m, 'хохлы', async (t) => ann.push(t));
ok(!acts.includes('kick'), `тот же кусок фразы через миг → не выкидывает второй раз (${r.note})`);
kv.set('bw:vlast:bwv', 0); acts.length = 0; r = await B.banVoice(m, 'хохлы', async (t) => ann.push(t));
ok(acts.join() === 'kick,dm' && !acts.includes('timeout'), `2-й раз → ${r.action} [${acts}]`);
ok(ann.length === 2, `объявлений в чат: ${ann.length}`);
console.log(bad ? `${bad} ОШИБОК` : 'всё ок'); process.exit(bad ? 1 : 0);
