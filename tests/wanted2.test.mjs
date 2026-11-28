// Розыск должников: охотники и снятие розыска
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
await import(R + 'arcana/index.js'); await import(R + 'features.js');
const { db, kv } = await import(R + 'db.js'); const { wallet, addCoins } = await import(R + 'economy.js');
const B = await import(R + 'bank.js'); const WD = await import(R + 'wanted.js');
let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
for (const u of ['w1', 'w2', 'w3']) db.prepare('INSERT OR IGNORE INTO users (id, username, display_name) VALUES (?,?,?)').run(u, u, { w1: 'Лев', w2: 'Маша', w3: 'Петя' }[u]);
kv.set('treasury', 5000);
B.accountOf('w1'); db.prepare("UPDATE bank SET loan = 100, loan_due = ?, overdue_noted = 1, frozen_ts = ? WHERE user_id='w1'").run(Date.now() - 3600e3, Date.now());
for (const h of B.dmHooks) h('w1', false);
let blocked = true; const sent = [];
const bot = { isReady: () => true, dm: async () => { if (blocked) { const e = new Error('x'); e.code = 50007; throw e; } }, send: async (c, p) => { sent.push(p); return {}; } };
await WD.wantedTick(bot, () => 'CH');
ok(/пинганите/.test(sent[0].embeds[0].data.description), 'в плакате призыв пинговать');
const reacts = []; const msg = { react: async (e) => reacts.push(e) };
const m2 = wallet('w2').coins, m3 = wallet('w3').coins;
WD.wantedOnMessage(msg, { authorId: 'w2', content: '<@w1> разбань клода уже!', mentions: ['w1'] });
WD.wantedOnMessage(msg, { authorId: 'w2', content: '<@w1> ну разбань', mentions: ['w1'] });
WD.wantedOnMessage(msg, { authorId: 'w3', content: '<@w1> привет', mentions: ['w1'] });
WD.wantedOnMessage(msg, { authorId: 'w3', content: '<@w1> верни долг клоду', mentions: ['w1'] });
WD.wantedOnMessage(msg, { authorId: 'w1', content: '<@w1> разбань', mentions: ['w1'] });
ok(wallet('w2').coins === m2 + 5 && wallet('w3').coins === m3 + 5, 'по +5 за просьбу, один раз на человека, без просьбы — ничего');
ok(reacts.includes('🎯'), 'реакция на сообщение');
blocked = false; const w = kv.get('wanted:w1'); w.probe = 0; kv.set('wanted:w1', w);
await WD.wantedTick(bot, () => 'CH');
ok(wallet('w2').coins === m2 + 15 && /разбанил/.test(sent.at(-1).content), 'разбанил → всем просившим ещё +10: ' + sent.at(-1).content);
console.log(fails ? `\n${fails} ПРОВАЛОВ` : '\nвсё ок'); process.exit(fails ? 1 : 0);
