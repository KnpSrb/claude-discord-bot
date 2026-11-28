// Розыск должников: письмо не дошло → плакат
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
await import(R + 'arcana/index.js'); await import(R + 'features.js');
const { db, kv } = await import(R + 'db.js'); const { wallet, addCoins } = await import(R + 'economy.js');
const B = await import(R + 'bank.js'); const WD = await import(R + 'wanted.js'); const fs = await import('node:fs');
let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
for (const u of ['w1', 'w2']) db.prepare('INSERT OR IGNORE INTO users (id, username, display_name) VALUES (?,?,?)').run(u, u, u === 'w1' ? 'Должник' : 'Охотник');
addCoins('w1', -wallet('w1').coins, 't'); kv.set('treasury', 5000);
B.accountOf('w1'); db.prepare("UPDATE bank SET loan = 100, loan_base = 90, loan_due = ?, loan_ts = ?, overdue_noted = 1, frozen_ts = ?, dun_ts = 0 WHERE user_id='w1'").run(Date.now() - 3600e3, Date.now() - 864e5, Date.now());
const sent = [];
const bot = { isReady: () => true, dm: async () => { const e = new Error('Cannot send messages to this user'); e.code = 50007; throw e; }, send: async (ch, p) => { sent.push(p); return { id: 'm' }; } };
// письмо коллектора не доходит → розыск (дергаем хук напрямую, как letter() при ошибке 50007)
for (const h of B.dmHooks) h('w1', false);
ok(kv.get('wanted:w1'), 'ЛС закрыты при просрочке → розыск');
await WD.wantedTick(bot, () => 'CH');
ok(B.accountOf('w1').loan === 115, 'штраф за уклонение +15%: ' + B.accountOf('w1').loan);
const p = sent.at(-1); ok(p?.embeds[0].data.title === '📵 Объявлен розыск!' && p.allowedMentions.users[0] === 'w1' && p.files.length, 'плакат в чат с одним пингом');
fs.mkdirSync((process.env.TEMP || '.') + '/fin', { recursive: true });
fs.writeFileSync((process.env.TEMP || '.') + '/fin/wanted.png', WD.posterPng('w1', 115));
await WD.wantedTick(bot, () => 'CH'); ok(sent.length === 1, 'повтор не раньше чем через сутки');
const it = { customId: 'wanted:hunt:w1', user: { id: 'w2' }, reply: async () => {}, update: async () => {}, followUp: async (q) => console.log('  ', q.content) };
await WD.onWantedComponent(it); ok(kv.get('wanted:w1').hunter === 'w2', 'охотник взял заказ');
const h0 = wallet('w2').coins;
db.prepare("UPDATE bank SET loan = 0, loan_due = 0 WHERE user_id='w1'").run();
await WD.wantedTick(bot, () => 'CH');
ok(!kv.get('wanted:w1') && wallet('w2').coins === h0 + 12 && /Розыск снят/.test(sent.at(-1).content), 'долг закрыт: розыск снят, охотнику 12: ' + sent.at(-1).content);
// настоящий путь: bankTick → letter → ошибка 50007
db.prepare("UPDATE bank SET loan = 100, loan_base = 90, loan_due = ?, overdue_noted = 1, frozen_ts = ?, dun_ts = 0, dun_n = 0 WHERE user_id='w1'").run(Date.now() - 3600e3, Date.now());
const RealH = (await import(R + 'time.js')).local().h;
await B.bankTick(bot, () => 'CH');
ok(RealH < 9 || RealH >= 23 || !!kv.get('wanted:w1'), 'через bankTick: письмо не дошло → розыск');
console.log(fails ? `\n${fails} ПРОВАЛОВ` : '\nвсё ок'); process.exit(fails ? 1 : 0);
