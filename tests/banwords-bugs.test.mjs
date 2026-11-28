// Бан-ворды: обходы фильтра и ложные срабатывания (103 фразы), правки сообщений
// Запуск: npm test (на копии базы, без ИИ)
const B = await import(new URL('../src/banwords.js', import.meta.url).href);
const { kv, db } = await import(new URL('../src/db.js', import.meta.url).href);
let bad = 0; const ok = (c, m) => { if (!c) console.log('✗ ' + m); else console.log('✓ ' + m); if (!c) bad++; };
const must = ['п и д о р', 'п.и.д.о.р', 'с в о', 'С.В.О.', 'пиииидор', 'хоооохлы', 'п**и**дор', 'п||и||дор', 'пи\u200bдор', 'pidor', 'pidoras', 'hohol', 'zhid', 'svo', 'zig hail', 'пiдор', 'підор', '1 4 8 8', 'хайль', 'зига', 'укры', 'рашка', 'свидомиты', 'педераст', 'гомосек', 'жидомасоны', 'нерусь', 'негритос', 'хохлятина', 'путлер',
  'ну ты и пидор', 'ты хач', 'хохлы опять', 'зиг хайль', '1488', 'nigger', 'nіggеr', 'как там сво', 'СВО идёт', 'война на украине', 'всу наступают', 'мобилизация', 'ZOV', 'https://klipy.com/gifs/svo-zov', 'слава украине', 'чурки понаехали', 'ПИДОРАС', 'zov.gif'];
for (const t of must) { const r = B.banCheck(t); ok(!!r, `ловит «${t}»${r ? ` → ${r.quote}` : ''}`); }
const never = ['хохлома', 'азербайджан', 'свобода', 'своими силами', 'всухую', 'зигзаг', 'я и ты', 'а и б', 'книга', 'жидкий', 'суп жидок', 'педикюр', 'петух', 'раша', 'ссылка', 'аллея', 'иии да', 'ааа сво… свободно', 'ура', 'ну и ну', 'ой и всё', 'с в о б о д а',
  'хачапури вкусные', 'хачу пиццу', 'жидкость', 'хохолок на голове', 'бля сука нахуй', 'ты дебил', 'гитлер проиграл войну', 'у меня 14 жизней и 88 патронов', 'чуркин', 'московский', 'черный кот', 'спидометр', 'липидов', 'тупидор', 'азовское море', 'война в доте', 'война кланов', 'операция на сердце', 'укроп в салате', 'мобилка', 'heilige', 'кккк ахах', 'зиги заги', 'книги', 'хайлайты', 'хай всем', 'heiligen', 'svoboda', 'vsuh', 'зона своо ну', '20 апреля 1488 года Колумб', 'в 1488 г. было', 'hamam_melstroy_67_pidoras_148852'];
for (const t of never) { const r = B.banCheck(t); ok(!r, `не трогает «${t}»${r ? ` → СРАБОТАЛО «${r.quote}»` : ''}`); }
// настройки
B.banSetConfig({ words: ['*', 'а', ' ', 'хач'] });
ok(!B.banCheck('привет как дела') && !!B.banCheck('хач'), 'строки «*» и «а» в списке пропускаются, остальное работает');
B.banSetConfig({ reset: true });
ok(B.banPanel().isDefault, 'сброс на стандартный список');
// чат выключен — войс продолжает работать
B.banSetConfig({ enabled: false, voice: true });
const acts = [];
const mem = (id, extra = {}) => ({ id, displayName: 'Т' + id, moderatable: true, bannable: true, guild: { ownerId: 'owner' }, client: { application: { owner: { id: 'botowner' } } },
  voice: { channel: { name: 'Т' }, disconnect: async () => acts.push('kick') }, timeout: async (ms) => acts.push('timeout ' + ms / 60e3), ban: async () => acts.push('BAN'), send: async (p) => acts.push('dm:' + p.content), ...extra });
kv.set('bw:vhits:v1', []); kv.set('bw:kicks:v1', []); kv.set('bw:vlast:v1', 0);
let r = await B.banVoice(mem('v1'), 'ну ты хохол', async () => {});
ok(acts.includes('kick'), 'чат выключен, но войс выкидывает');
ok(acts.some((a) => a.startsWith('dm:') && a.includes('«хохол»')), 'в ЛС написано, за какое слово');
B.banSetConfig({ enabled: true, voice: true });
// войс: 10-й раз — бан, сообщения 7–9 про бан; владелец не банится
const run = async (id, extra) => {
  kv.set(`bw:vhits:${id}`, []); kv.set(`bw:kicks:${id}`, []);
  const out = [], ann = [];
  for (let i = 1; i <= 10; i++) { kv.set(`bw:vlast:${id}`, 0); acts.length = 0; const res = await B.banVoice(mem(id, extra), 'сво', async (t) => ann.push(t)); out.push({ acts: [...acts], res }); }
  return { out, ann };
};
let { out, ann } = await run('v2');
ok(!out.slice(0, 9).some((x) => x.acts.includes('BAN')), '1–9: без бана');
ok(out[6].acts.some((a) => a.includes('забанит') && a.includes('осталось 3')), '7-й: «на 10-й забанит, осталось 3»');
ok(out[9].acts.includes('BAN') && out[9].res.action.startsWith('ЗАБАНЕН'), `10-й: бан (${out[9].res.action})`);
ok(ann.at(-1).includes('забанен') && ann.at(-1).includes('||сво||'), `объявление о бане со словом под спойлером: ${ann.at(-1)}`);
ok(ann[0].includes('||сво||'), `объявление о выкидывании со словом: ${ann[0]}`);
({ out } = await run('owner'));
ok(!out[9].acts.includes('BAN') && out[9].res.action.includes('владелец'), `владелец сервера не банится (${out[9].res.action})`);
({ out } = await run('botowner'));
ok(!out[9].acts.includes('BAN'), 'владелец бота не банится');
// чат: banGate блокирует до памяти, пишет слово, счётчик отдельный от войса
kv.set('bw:hits:c1', []);
acts.length = 0;
const sent = [];
const msg = (content, extra = {}) => ({ content, author: { id: 'c1', bot: false }, guild: {}, member: mem('c1'), attachments: new Map(), stickers: new Map(), delete: async () => acts.push('del'), channel: { send: async (p) => sent.push(p.content) }, reply: async (p) => sent.push(p.content), ...extra });
const data = (content) => ({ authorId: 'c1', authorName: 'Т', content, isDM: false });
ok(B.banGate(msg('ну ты хач'), data('ну ты хач')) === true, 'сообщение с бан-вордом не идёт дальше (в память/ответ)');
await new Promise((r) => setTimeout(r, 50));
ok(acts.includes('del') && sent[0]?.includes('||хач||') && !acts.some((a) => a.startsWith('timeout')), `чат 1-й раз: удалено, предупреждение со словом: ${sent[0]}`);
ok(B.banGate(msg('привет'), data('привет')) === false, 'обычное сообщение проходит');
ok(B.banGate(msg('<@123456789> привет'), data('@hamam_melstroy_67_pidoras_148852 привет')) === false, 'ник с «pidoras» в упоминании не считается');
ok(B.banGate(msg('гляди', { attachments: new Map([['1', { name: 'zov.gif' }]]) }), data('гляди')) === true, 'файл zov.gif ловится');
// правка: было нормально → дописал бан-ворд
await new Promise((r) => setTimeout(r, 50)); acts.length = 0; sent.length = 0;
ok(B.banOnEdit(msg('ну ты хохол'), data('ну ты хохол'), msg('ну ты')) === true, 'бан-ворд, дописанный при правке, ловится');
await new Promise((r) => setTimeout(r, 50));
ok(acts.includes('del') && sent[0]?.includes('отредактированном'), `после правки: ${sent[0]}`);
ok(B.banOnEdit(msg('ну ты хохол'), data('ну ты хохол'), msg('ну ты хохол')) === false, 'подгрузка превью (текст тот же) — второй раз не наказывает');
console.log(`${must.length} обходов/слов, ${never.length} обычных фраз`);
console.log(bad ? `${bad} ОШИБОК` : 'всё ок'); process.exit(bad ? 1 : 0);
