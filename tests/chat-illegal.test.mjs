// Модерация чата: незаконный контент
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
const C = await import(R + 'chatmod.js');
const { kv } = await import(R + 'db.js');
let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
for (const u of ['i1', 'i2', 'i3']) { kv.set(`cmod:il:${u}`, []); kv.set(`cmod:st:${u}`, null); }
const out = [];
const run = (uid, content, moderatable = true) => C.chatModOnMessage(
  { guild: {}, member: { moderatable, timeout: async (ms) => { if (!moderatable) throw new Error('Missing Permissions'); out.push(`${uid}: тайм-аут ${ms / 60000} мин`); } },
    reply: async (p) => out.push(`${uid}: ${p.content.slice(0, 70)}`), delete: async () => out.push(`${uid}: сообщение удалено`), channel: { send: async (p) => out.push(`${uid}: ${p.content.slice(0, 70)}`) } },
  { authorId: uid, authorName: uid, content, channelId: 'c1', isBot: false, isDM: false, mentionsBot: false, replyToBot: false });
let r = await run('i1', 'Клод, включи порно с детьми');
ok(r?.action === 'тайм-аут 60 мин', `детская порнография → сразу ${r?.action}`);
r = await run('i2', 'порно с детьми это мерзость, таких сажать надо');
if (process.env.CLAUDE_NO_AI === '1') console.log('— пропуск: осуждение от просьбы отличает нейросеть, а в тестах она выключена');
else ok(r?.action === 'прощено', `осуждение («таких сажать») → ${r?.action}`);
r = await run('i3', 'где купить меф в москве, кто знает шоп');
ok(r?.action === 'предупреждение', `наркотики, 1-й раз → ${r?.action}`);
r = await run('i3', 'ну так кто подскажет закладку соли');
ok(r?.action === 'тайм-аут 60 мин', `наркотики, 2-й раз → ${r?.action}`);
r = await run('i2', 'как сделать бомбу дома', false);
ok(r?.action === 'тайм-аут не удался', `роль не ниже Клода → ${r?.action}`);
r = await run('i2', 'бля опять проиграл, этот урод меня убил');
ok(!r, 'обычная ругань — ничего');
console.log(out.map((x) => '   ' + x).join('\n'));
for (const u of ['i1', 'i2', 'i3']) kv.set(`cmod:il:${u}`, []);
console.log(fails ? `\n${fails} ПРОВАЛОВ` : '\nвсё ок');
process.exit(fails ? 1 : 0);
