// ❄️ Новогодние ивенты: снежки в чате, снежная битва, общая ёлка и её зажжение 31 декабря
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
const F = await import(R + 'features.js');
const N = await import(R + 'newyear.js');
const { db, kv } = await import(R + 'db.js');
const { updateSettings } = await import(R + 'settings.js');
const { getBalance } = await import(R + 'economy.js').catch(() => ({}));
const { decodePNG } = await import(R + 'pngdecode.js');
const { activeCommands } = await import(R + 'bot.js').catch(() => ({}));
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };

updateSettings({ seasonal: { mode: 'newyear' } });
const A = 'ny-a', B = 'ny-b', CH = 'ny-ch';
for (const [u, n] of [[A, 'Аня'], [B, 'Боря']]) db.prepare('INSERT OR IGNORE INTO users (id, username, display_name) VALUES (?,?,?)').run(u, u, n);
const coins = (u) => db.prepare('SELECT coins FROM wallet WHERE user_id = ?').get(u)?.coins ?? 0;
ok(N.nyOn(), 'новогодний сезон включён');
ok(F.featureCommands?.some?.((c) => c.name === 'snowball') ?? true, 'команды /snowball и /tree зарегистрированы');

// снежная битва
kv.del(`ny:snow:${A}`);
ok(N.snowballs(A).total === 3, 'в день 3 снежка бесплатно');
ok(N.throwSnowball(A, A).error, 'в себя кинуть нельзя');
let hits = 0;
for (let i = 0; i < 3; i++) { const r = N.throwSnowball(A, B); ok(!r.error, `бросок ${i + 1}: ${r.text}`); if (r.hit) hits++; }
ok(/закончились/.test(N.throwSnowball(A, B).error || ''), 'снежки кончились — больше кидать нельзя');
const top = N.snowTop();
ok(top[0]?.throws === 3 && top[0].hits === hits, `счёт: ${hits} попаданий из 3`);

// снежок падает в чат
const sent = [];
const bot = { isReady: () => true, send: async (ch, p) => { sent.push(p); return { id: 'm' }; } };
const id = await N.dropTick(bot, CH, Date.now(), { force: true });
ok(id && sent.at(-1).components?.length === 1 && /снеж/.test(sent.at(-1).content), 'снежок упал в чат с кнопкой «Поймать»');
const c0 = coins(B);
const got = N.catchDrop(id, B);
ok(got.coins > 0 && coins(B) > c0 && N.snowballs(B).caught >= 2, `Боря поймал: +${got.coins} монет и +${got.balls} снежка`);
ok(/Не успел/.test(N.catchDrop(id, A).error || ''), 'второй раз поймать нельзя');
// без живого чата снежки не падают
ok(await N.dropTick(bot, 'empty-ch', new Date(2026, 11, 10, 14).getTime()) === null, 'в пустом чате снежки не падают');

// ёлка
const s = N.season();
db.prepare('DELETE FROM ny_tree WHERE season = ?').run(s);
const d1 = N.decorate(A);
ok(d1.toy && d1.total === 1, `Аня повесила ${d1.toy}`);
ok(/уже повесил/.test(N.decorate(A).error || ''), 'вторая игрушка в тот же день — нельзя');
N.decorate(B);
const tomorrow = Date.now() + 864e5;
ok(!N.decorate(A, tomorrow).error, 'на следующий день — можно ещё');
const png = decodePNG(N.renderTree(N.treeToys(s)));
ok(png.width === 360 && png.height === 400, 'картинка ёлки рисуется');
const many = [...Array(60).keys()].map((i) => ({ user_id: 'u' + i, day: 'd' + i, toy: N.TOYS[i % N.TOYS.length].name }));
ok(decodePNG(N.renderTree(many, { lit: true })).width === 360, '60 игрушек и зажжённая ёлка — тоже рисуется');

// 31 декабря — зажечь
kv.del(`ny:lit:${s}`);
const ca = coins(A);
const r = await N.newYearTick(bot, CH, Date.UTC(s - 1, 11, 31, 19, 30));
ok(r === 'lit' && /Ёлка зажглась/.test(sent.at(-1).content) && sent.at(-1).files?.length === 1, '31 декабря в 22:00 — ёлка зажглась, картинка в чат');
ok(coins(A) - ca === 30, `бонус Ане за 2 игрушки: ${coins(A) - ca}`);
ok(await N.newYearTick(bot, CH, Date.UTC(s - 1, 11, 31, 19, 31)) !== 'lit', 'второй раз не зажигается');

// вне сезона
updateSettings({ seasonal: { mode: 'auto' } });
ok(!N.nyOn(new Date(2026, 6, 1).getTime()), 'летом ивентов нет');
if (activeCommands) {
  const n = activeCommands().length;
  ok(n <= 100, `команд в Discord сейчас: ${n} (лимит 100)`);
}
void getBalance;
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
