// Криптобиржа: 8 монет, миграция старого состояния, картинка рынка, сделки, печенька двигает курс
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
const X = await import(R + 'exchange.js');
const { kv, db } = await import(R + 'db.js');
const { hooks } = await import(R + 'hooks.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };

const ids = Object.keys(X.COINS);
ok(ids.length === 8 && ['MEOW', 'ORE', 'MOON', 'CKE'].every((id) => ids.includes(id)), `монет на бирже: ${ids.length} (${ids.join(', ')})`);
ok(ids.every((id) => X.__t.NEWS[id]?.length && Math.abs(X.__t.NEWS[id].reduce((s, n) => s + n.p, 0) - 1) < 1e-9), 'у каждой монеты есть новости, вероятности в сумме 1');
ok(Object.entries(X.__t.NEWS).every(([id, list]) => list.every((n) => !n.rug || id === 'PXD')), 'раг-пулл (навсегда роняет цену) — только у ПиксельДога');

// миграция: старое состояние с 4 монетами
const st = kv.get('cx:state');
const old = { ts: st.ts, c: Object.fromEntries(['CLC', 'PXD', 'FSH', 'ICE'].map((id) => [id, st.c[id]])) };
kv.set('cx:state', old);
db.prepare("DELETE FROM cx_price WHERE coin IN ('MEOW','ORE','MOON','CKE')").run();
const p = X.price('MOON');
const s2 = kv.get('cx:state');
const hist = db.prepare("SELECT COUNT(*) n, MIN(ts) a FROM cx_price WHERE coin = 'MEOW'").get();
ok(ids.every((id) => s2.c[id]) && p > 0, `старое состояние дополнено новыми монетами (MOON = ${X.fmtP(p)})`);
ok(hist.n > 800 && Date.now() - hist.a > 2.9 * 864e5, `у новых монет есть история за 3 дня (${hist.n} точек)`);
ok(Math.abs(s2.c.CLC.lp - old.c.CLC.lp) < 1e-12, 'старые монеты при миграции не сдвинулись');

const png = X.marketPng(168);
ok(png.subarray(1, 4).toString() === 'PNG' && png.readUInt32BE(20) === 728, `картинка рынка на 8 монет (высота ${png.readUInt32BE(20)})`);

// сделки по новой монете
const uid = 'cx-test-1';
const { addCoins, wallet } = await import(R + 'economy.js');
addCoins(uid, 1000 - wallet(uid).coins, 'тест');
const before = X.price('ORE');
const b = X.__t.buyRaw(uid, 'ORE', 500);
ok(b && b.qty > 0 && X.price('ORE') > before, `покупка ORE на 500: ${b.qty.toFixed(3)} шт., курс подрос`);
const sres = X.__t.sellRaw(uid, 'ORE', b.qty);
ok(sres && sres.coins > 470 && sres.coins < 500, `продажа обратно: ${sres.coins} монет (комиссии ~2%)`);
ok(Math.abs(X.price('ORE') - before) / before < 1e-9, 'купил-продал — курс вернулся (рынок не зависит от пути)');

// печенька
const c0 = X.price('CKE');
hooks.cookieBought();
ok(Math.abs(X.price('CKE') / c0 - 1.015) < 1e-9, 'печенька из магазина: CKE +1.5%');

// модель: MOON возвращается к своей цене, а не уходит в ноль (60 дней, 100 сценариев)
const C = X.COINS.MOON, NEWS = X.__t.NEWS.MOON;
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const ends = [];
for (let n = 0; n < 100; n++) {
  let lp = Math.log(C.base), la = lp;
  for (let s = 0; s < 60 * 288; s++) {
    la += C.drift + C.avol * gauss(); lp += C.rev * (la - lp) + C.vol * gauss();
    if (Math.random() < C.ev) { let r = Math.random(), e = NEWS[0]; for (const it of NEWS) { if (r < it.p) { e = it; break; } r -= it.p; } lp += Math.log(1 + e.k[0] + Math.random() * (e.k[1] - e.k[0])); }
  }
  ends.push(Math.exp(lp));
}
ends.sort((a, b2) => a - b2);
const med = ends[50];
ok(med > C.base * 0.3 && med < C.base * 3, `Лунакоин через 60 дней: медиана ${X.fmtP(med)} при старте ${C.base} (не уходит в ноль)`);
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
