// Капризный супруг: Клод требует печеньки и подарки, радуется и дуется
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
await import(R + 'features.js');
const S = await import(R + 'spousedemands.js');
const { kv, db } = await import(R + 'db.js');
const { hooks } = await import(R + 'hooks.js');
const { local } = await import(R + 'time.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };

const U = 'sp-test-1';
db.prepare('INSERT OR IGNORE INTO users (id, username, display_name) VALUES (?,?,?)').run(U, U, 'Супруг');
db.prepare('UPDATE users SET affinity = 0.7 WHERE id = ?').run(U);
kv.set('wed:spouse', { uid: U, ts: Date.now() - 3 * 864e5, guests: [] });
kv.set(S.__t.KEY, null); kv.set(S.__t.STATS, null); kv.del(`dnd:${U}`);
const dms = [], posts = [];
const fakeApi = { dm: async (uid, p) => dms.push({ uid, ...p }), send: async (ch, p) => posts.push(p) };
S.attachDemands(fakeApi, { mainChannelId: () => 'main' });
(await import(new URL('../src/wedding.js', import.meta.url).href)).attachWedding(fakeApi, { mainChannelId: () => 'main' });
const aff = () => db.prepare('SELECT affinity FROM users WHERE id = ?').get(U).affinity;

// время каприза: днём, в запланированную минуту
const day = new Date(); const at = (h, m = 0) => { const L = local(); return Date.now() + ((h - L.h) * 60 + (m - L.min)) * 60e3; };
kv.set(`wed:demandAt:${local().key}`, 15 * 60);
ok(await S.demandsTick(at(11)) === null, 'до назначенного часа — тишина');
ok(await S.demandsTick(at(15, 1)) === 'demand' && dms.at(-1)?.uid === U && /Каприз от Клода/.test(dms.at(-1).content), `в 15:00 каприз в ЛС: «${dms.at(-1)?.content.split('\n')[1]?.slice(0, 50)}…»`);
ok(await S.demandsTick(at(16)) === null, 'второго каприза в тот же день нет');

// выполнение: печенька или подарок — смотря что просил
let d = kv.get(S.__t.KEY);
const a0 = aff();
if (d.kind === 'cookie') { hooks.spouseGift(U, { ru: 'камень' }); ok(!kv.get(S.__t.KEY).done, 'подарок вместо печеньки не засчитан'); hooks.spouseCookie(U); }
else { hooks.spouseCookie(U); ok(!kv.get(S.__t.KEY).done, 'печенька вместо подарка не засчитана'); hooks.spouseGift(U, { ru: 'ракушка' }); }
d = kv.get(S.__t.KEY);
ok(d.done && aff() > a0 && /выполнил\(а\) каприз/.test(posts.at(-1)?.content || ''), `выполнил(а): отношение ${a0.toFixed(2)} → ${aff().toFixed(2)}, в чате «спасибо»`);
ok(S.__t.stats().done === 1 && /выполнено: \*\*1\*\*/.test(S.demandStatus()), 'счёт в /marriage');

// чужая печенька не считается
await S.makeDemand(U, 'cookie');
ok(hooks.spouseCookie('кто-то-другой') === false && !kv.get(S.__t.KEY).done, 'печенька от другого человека не засчитана');
ok(S.demandPrompt(U).includes('печеньку'), 'Клод в разговоре знает, что ждёт печеньку');

// напоминание и обида; три пропуска подряд — разговор о разводе
d = kv.get(S.__t.KEY);
ok(await S.demandsTick(d.until - 3 * 3.6e6) === 'reminded' && /всё ещё жду/.test(dms.at(-1).content), 'за 4 часа — напоминание');
const a1 = aff();
ok(await S.demandsTick(d.until + 1000) === 'missed' && aff() < a1 && /Клод (дуется|обиделся|грустит)/.test(posts.at(-1).content), 'не успел(а): Клод дуется в чате, отношение падает');
for (let i = 0; i < 2; i++) { const x = await S.makeDemand(U, 'gift'); await S.demandsTick(x.until + 1000); }
ok(S.__t.stats().streakMiss === 3 && /на развод/.test(posts.at(-1).content) && kv.get('wed:spouse')?.uid === U, '3 пропуска подряд — предупреждает о разводе, но пока женат');
const wedBefore = kv.get('wed:spouse');
let last; for (let i = 0; i < 2; i++) { const x = await S.makeDemand(U, 'gift'); last = await S.demandsTick(x.until + 1000); }
ok(last === 'divorce' && kv.get('wed:spouse') === null && /подал на развод/.test(posts.at(-1).content) && kv.get(`wed:no:${U}`) > Date.now(), '5 пропусков подряд — Клод сам подаёт на развод');
kv.set('wed:spouse', wedBefore); kv.del(`wed:no:${U}`);

// /dnd — без капризов; развод — каприз снимается
kv.set(S.__t.KEY, null); kv.set(`dnd:${U}`, true); kv.set(`wed:demandAt:${local().key}`, 0);
const n = dms.length; await S.demandsTick(at(23, 59));
ok(dms.length === n, '/dnd — капризов нет');
kv.del(`dnd:${U}`);
await S.makeDemand(U, 'cookie'); kv.set('wed:spouse', null); await S.demandsTick();
ok(kv.get(S.__t.KEY) === null, 'развод — каприз снят');
kv.set(S.__t.STATS, null); void day;
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
