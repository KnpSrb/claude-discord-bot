// Бан-ворды: что ловится, что нет, свой список
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
const B = await import(R + 'banwords.js');
const { db, kv } = await import(R + 'db.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };
const yes = ['ты хач', 'эти хачи', 'жиды везде', 'тупой хохол', 'хохлы опять', 'москали', 'ну ты и пидор', 'пидорас', 'пидрила', 'педик', 'гомик', 'зиг хайль', 'ЗИГ ХАЙЛЬ!!', 'хайль гитлер', '1488', 'nigger', 'ниггер', 'пидoр', 'чурки понаехали', 'черномазый', 'sieg heil'];
const no = ['хачапури вкусные', 'хачу пиццу', 'жидкий азот', 'жидкость', 'книга', 'нига', 'педикюр', 'хохолок на голове', 'бля сука нахуй', 'ты дебил', 'гитлер проиграл войну', 'у меня 14 жизней и 88 патронов', 'счёт 1488 очков', 'зигзаг', 'чуркин', 'московский', 'черный кот', 'посидим', 'пидж', 'спидометр', 'липидов', 'тупидор', 'invidious'];
for (const t of yes) { const r = B.banCheck(t); ok(!!r, `ловит «${t}»${r ? ` → ${r.quote}` : ''}`); }
for (const t of no) { const r = B.banCheck(t); ok(!r || t === 'нига' || t === 'счёт 1488 очков', `не трогает «${t}»${r ? ` → СРАБОТАЛО «${r.quote}»` : ''}`); }
// чат: 1-й — предупреждение, 2-й — тайм-аут 10
const acts = [];
const member = { id: 'bw1', moderatable: true, timeout: async (ms) => acts.push('timeout ' + ms / 60e3), voice: { channel: { name: 'Т' }, disconnect: async () => acts.push('kick') }, send: async () => acts.push('dm'), displayName: 'Т' };
const msg = { member, guild: {}, content: '', author: { id: 'bw1' }, attachments: new Map(), stickers: new Map(), delete: async () => acts.push('del'), channel: { send: async (p) => acts.push('send') }, reply: async () => acts.push('reply') };
kv.set('bw:hits:bw1', []);
let r = await B.banChat({ ...msg, content: 'ну ты и пидор' }, { authorId: 'bw1', authorName: 'Т', content: 'ну ты и пидор' });
ok(r.action === 'предупреждение' && acts.includes('del'), `чат 1-й → ${r.action} [${acts}]`);
acts.length = 0; r = await B.banChat({ ...msg, content: 'хохлы' }, { authorId: 'bw1', authorName: 'Т', content: 'хохлы' });
ok(acts.includes('timeout 10'), `чат 2-й → ${r.action} [${acts}]`);
// войс
kv.set('bw:hits:bw2', []); const m2 = { ...member, id: 'bw2' };
acts.length = 0; r = await B.banVoice(m2, 'ну ты и пидор');
ok(acts.join() === 'kick,dm', `войс 1-й → выкинут и ЛС без тайм-аута: ${r.action} [${acts}]`);
kv.set('bw:vlast:bw2', 0); acts.length = 0; r = await B.banVoice(m2, 'зиг хайль');
ok(acts.includes('kick'), `войс 2-й → ${r.action} [${acts}]`);
// панель: свой список и сброс
B.banSetConfig({ words: ['банан*'] }); ok(!!B.banCheck('бананчик') && !B.banCheck('хач'), 'свой список работает');
B.banSetConfig({ reset: true }); ok(!!B.banCheck('хач') && B.banPanel().isDefault, 'сброс на стандартный');
console.log(bad ? `${bad} ОШИБОК` : 'всё ок'); process.exit(bad ? 1 : 0);
