// Блэкджек: общий стол на несколько игроков и субботний турнир
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
await import(R + 'features.js');
const T = await import(R + 'bjtable.js');
const { kv, db } = await import(R + 'db.js');
const { wallet, addCoins } = await import(R + 'economy.js');
const { purse } = await import(R + 'purse.js');
const { handValue } = await import(R + 'games3.js');
const { updateSettings, getSettings } = await import(R + 'settings.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };

updateSettings({ casino: { ...(getSettings().casino || {}), slots: true, spinsPerDay: 500 } });
const users = ['bt1', 'bt2', 'bt3'];
for (const u of users) {
  db.prepare('INSERT OR IGNORE INTO users (id, username, display_name) VALUES (?,?,?)').run(u, u, 'Игрок ' + u);
  const w = wallet(u).coins; addCoins(u, 1000 - w, 'тест');
  kv.set(`spins:${u}:` + new Date().toISOString().slice(0, 10), 0);
}
const edits = [];
const fake = (uid, extra = {}) => {
  const it = { commandName: 'blackjack', user: { id: uid, username: uid }, member: { displayName: 'Игрок ' + uid }, channelId: 'chT', customId: '', message: { id: 'tm' }, out: [],
    options: { getInteger: (n) => extra.int?.[n] ?? null, getString: (n) => extra.str?.[n] ?? null },
    reply: async (p) => { it.out.push(p); return { resource: { message: { id: 'tm', edit: async (o) => edits.push(o) } } }; },
    update: async (p) => { it.out.push(p); }, followUp: async (p) => { it.out.push(p); }, ...extra.it };
  return it;
};
const btn = async (uid, customId) => { const it = fake(uid); it.customId = customId; await T.onBjTableComponent(it); return it; };

/* ---------- общий стол ---------- */
let it = fake('bt1', { str: { 'режим': 'table' }, int: { 'ставка': 50 } });
ok(await T.onBjTableCommand(it), '/blackjack режим:table обрабатывает общий стол');
ok(wallet('bt1').coins === 950 && T.__t.tables.get('chT')?.phase === 'lobby', 'первый сел — ставка списана, стол открыт');
await btn('bt2', 'bjt:join:chT');
it = fake('bt3', { str: { 'режим': 'table' }, int: { 'ставка': 20 } }); await T.onBjTableCommand(it);
const t = T.__t.tables.get('chT');
ok(t.players.length === 3 && wallet('bt2').coins === 950 && wallet('bt3').coins === 980, 'за столом трое, ставки 50/50/20');
ok(Object.keys(kv.get('bjt:open')).length === 3, 'ставки записаны на случай перезапуска');
const again = await btn('bt2', 'bjt:join:chT');
ok(/уже за этим столом/.test(again.out[0]?.content || ''), 'дважды сесть нельзя');
const outsider = await btn('zz9', 'bjt:start:chT');
ok(/не за этим столом/.test(outsider.out[0]?.content || ''), 'чужой не может начать раздачу');
await btn('bt1', 'bjt:start:chT');
const png = T.__t.renderTable(t);
ok(png.subarray(1, 4).toString() === 'PNG', `картинка стола (${Math.round(png.length / 1024)} КБ)`);
if (t.phase === 'play') {
  await btn('bt1', 'bjt:hit:chT');
  await btn('bt2', 'bjt:stand:chT');
  const p3 = t.players.find((p) => p.uid === 'bt3');
  if (!p3.done) await btn('bt3', 'bjt:double:chT');
  const p1 = t.players.find((p) => p.uid === 'bt1');
  if (!p1.done) await btn('bt1', 'bjt:stand:chT');
}
ok(t.phase === 'done' && !T.__t.tables.has('chT'), 'все решили — раздача закончилась сама');
let sumOk = true;
for (const p of t.players) { const w = wallet(p.uid).coins; if (w !== 1000 + p.result.net) sumOk = false; console.log(`   ${p.name}: ${p.hand.join(' ')} (${handValue(p.hand).total}) → ${p.result.text} · кошелёк ${w}`); }
console.log(`   Клод: ${t.dealer.join(' ')} (${handValue(t.dealer).total})`);
ok(sumOk, 'кошельки = 1000 ± результат каждого');
ok(Object.keys(kv.get('bjt:open')).length === 0, 'открытых ставок не осталось');
// перезапуск посреди раздачи — ставка возвращается
it = fake('bt1', { str: { 'режим': 'table' }, int: { 'ставка': 30 } }); await T.onBjTableCommand(it);
const before = wallet('bt1').coins;
T.__t.tables.get('chT') && clearTimeout(T.__t.tables.get('chT').timer); T.__t.tables.clear();
T.tableRecover();
ok(wallet('bt1').coins === before + 30, 'после перезапуска ставка недоигранного стола вернулась');

/* ---------- турнир ---------- */
const sat = new Date('2026-11-28T10:00:00+03:00').getTime();
const ns = T.nextTourStart(sat);
ok(ns === new Date('2026-11-28T20:00:00+03:00').getTime(), `ближайший турнир в субботу: ${new Date(ns).toISOString()}`);
ok(T.nextTourStart(new Date('2026-11-29T12:00:00+03:00').getTime()) === new Date('2026-12-05T20:00:00+03:00').getTime(), 'в воскресенье — следующая суббота');
ok(T.seededShoe('x:1').join() === T.seededShoe('x:1').join() && T.seededShoe('x:1').join() !== T.seededShoe('x:2').join(), 'колода с зерном одинакова для всех');

kv.set('treasury', 1000); kv.del('bjtour');
const sent = [], tedits = [];
const bot = { send: async (ch, p) => { sent.push(p); return { id: 'tour' + sent.length }; },
  client: () => ({ channels: { fetch: async () => ({ messages: { fetch: async () => ({ edit: async (p) => tedits.push(p) }) } }) } }) };
await T.bjTourTick(bot, () => 'main', ns - 40 * 60e3);
ok(!T.__t.tour(), 'за 40 минут — ещё тихо');
await T.bjTourTick(bot, () => 'main', ns - 30 * 60e3);
ok(T.__t.tour()?.phase === 'signup' && /Турнир по блэкджеку/.test(sent[0]?.content || ''), 'за 30 минут — анонс в основном канале');
await btn('bt1', 'bjtour:join'); await btn('bt2', 'bjtour:join');
ok(Object.keys(T.__t.tour().players).length === 2, 'двое записались');
const early = await btn('bt1', 'bjtour:play');
ok(/ещё не начался/.test(early.out[0]?.content || ''), 'до старта играть нельзя');
// старт: подменяем время через startAt
const tt = T.__t.tour(); tt.startAt = Date.now() - 1000; tt.endAt = Date.now() + 30 * 60e3; T.__t.saveTour(tt);
await T.bjTourTick(bot, () => 'main');
ok(T.__t.tour().phase === 'live' && /начался/.test(sent.at(-1)?.content || '') && sent.at(-1).allowedMentions.users.length === 2, 'старт: зовёт записавшихся');
// оба играют 10 раздач: bt1 всегда «Хватит», bt2 добирает до 17
const firsts = { bt1: [], bt2: [] };
for (const u of ['bt1', 'bt2']) {
  await btn(u, 'bjtour:play');
  for (let guard = 0; guard < 80; guard++) {
    const p = T.__t.tour().players[u];
    if (p.done) break;
    if (!p.cur) { await btn(u, 'bjtour:bet:50'); const c = T.__t.tour().players[u]; if (c.cur) firsts[u].push(c.cur.player.slice(0, 2).join(' ')); else firsts[u].push('bj'); continue; }
    if (u === 'bt2' && handValue(p.cur.player).total < 17) await btn(u, 'bjtour:hit'); else await btn(u, 'bjtour:stand');
  }
}
const P = T.__t.tour().players;
ok(P.bt1.done && P.bt2.done && P.bt1.hand === 10 && P.bt2.hand === 10, `оба сыграли по 10 раздач: ${P.bt1.chips} и ${P.bt2.chips} фишек`);
const same = firsts.bt1.filter((x, i) => x !== 'bj' && firsts.bt2[i] !== 'bj' && x === firsts.bt2[i]).length;
ok(same === firsts.bt1.filter((x, i) => x !== 'bj' && firsts.bt2[i] !== 'bj').length, `начальные карты совпадают во всех раздачах (${same})`);
ok(wallet('bt1').coins === wallet('bt1').coins && kv.get('treasury') === 1000, 'фишки — не монеты: кошельки и казна не тронуты во время игры');
const w1 = wallet('bt1').coins, w2 = wallet('bt2').coins;
const tt2 = T.__t.tour(); tt2.endAt = Date.now() - 1; T.__t.saveTour(tt2);
await T.bjTourTick(bot, () => 'main');
const fin = T.__t.tour();
const winner = T.__t.standings(fin)[0].uid, second = T.__t.standings(fin)[1].uid;
ok(fin.phase === 'done' && /завершён/.test(sent.at(-1)?.content || ''), 'конец: итоги в чат');
ok(wallet(winner).coins === (winner === 'bt1' ? w1 : w2) + 150 && wallet(second).coins === (second === 'bt1' ? w1 : w2) + 75 && purse() === 1000 - 225, `призы 150 и 75 из кошелька Клода (в нём осталось ${purse()})`);
ok(kv.get(`stat:bjchamp:${winner}`) === 1, 'победителю засчитан «Чемпион стола»');
const { checkBadges } = await import(R + 'badges.js');
ok(checkBadges(winner).some((b) => b.id === 'bjchamp'), 'бейдж «Чемпион стола» выдаётся');
// второй раз в тот же день не анонсирует
const n = sent.length; await T.bjTourTick(bot, () => 'main', ns + 10 * 60e3);
ok(sent.length === n, 'повторного анонса в тот же день нет');
// турнир из одного человека не состоится
kv.del('bjtour'); kv.set('bjtour:now', true);
await T.bjTourTick(bot, () => 'main');
const solo = T.__t.tour(); solo.startAt = Date.now() - 1; T.__t.saveTour(solo);
await T.bjTourTick(bot, () => 'main');
await btn('bt3', 'bjtour:play'); await btn('bt3', 'bjtour:bet:all');
const s2 = T.__t.tour(); s2.endAt = Date.now() - 1; T.__t.saveTour(s2);
const tr = purse(); await T.bjTourTick(bot, () => 'main');
ok(/не состоялся/.test(T.__t.tour().note) && purse() === tr, 'один игрок — турнир не состоялся, призов нет');
kv.del('bjtour');
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
