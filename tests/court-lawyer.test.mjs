// 👔 Суд: адвокат защиты — найм, гонорар, речь, возврат денег, кто не может быть адвокатом
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
await import(R + 'features.js');
const C = await import(R + 'court.js');
const { db } = await import(R + 'db.js');
const { wallet, addCoins } = await import(R + 'economy.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };

const P = 'cl-p', D = 'cl-d', L = 'cl-l', L2 = 'cl-l2';
for (const [u, n] of [[P, 'Истец'], [D, 'Обвиняемый'], [L, 'Адвокат'], [L2, 'Адвокат2']]) { db.prepare('INSERT OR IGNORE INTO users (id, username, display_name) VALUES (?,?,?)').run(u, u, n); addCoins(u, 300 - wallet(u).coins, 'тест'); }
C.__t.setApi({ channel: async () => ({ send: async () => ({ id: 'x' }), messages: { fetch: async () => ({ edit: async () => {} }) } }), dm: async () => {} });
const replies = [];
const hire = (by, lawyer, fee, isBot = false) => C.__t.hireLawyer({ user: { id: by }, options: { getUser: () => ({ id: lawyer, bot: isBot }), getInteger: () => fee }, reply: async (p) => replies.push(p), client: {} });
const modal = (cid, uid, text) => C.onCourtComponent({ customId: `ct:lawm:${cid}`, user: { id: uid }, isButton: () => false, isModalSubmit: () => true, fields: { getTextInputValue: () => text }, message: null, reply: async (p) => replies.push(p) });
const mk = (id) => { const c = { id, ch: 'cl-ch', msg: 'm', plaintiff: P, defendant: D, charge: 'назвал меня глупым', claim: 50, article: 'insult', priors: 0, materials: [], evidence: null, defense: null, phase: 'defense', until: Date.now() + 60e3, votes: {}, fee: 10, created: Date.now() }; C.__t.saveCase(c); return c; };

// без дела
await hire(D, L, 30);
ok(/никто не судит/.test(replies.at(-1)?.content || ''), 'нанять адвоката можно только когда тебя судят');
mk(9801);
for (const [who, txt] of [[D, 'Сам себе'], [P, 'истца'], ['bot', 'Боты']]) {
  await hire(D, who, 30, who === 'bot');
  ok(new RegExp(txt).test(replies.at(-1)?.content || ''), `нельзя нанять: ${txt}`);
}
const d0 = wallet(D).coins, l0 = wallet(L).coins;
await hire(D, L, 30);
let c = C.__t.cases()[9801];
ok(c.lawyer?.uid === L && wallet(D).coins === d0 - 30 && c.until >= Date.now() + 3.5 * 60e3, `нанят за 30 — деньги у суда, время защиты продлено`);
ok(/тебя наняли адвокатом/.test(replies.at(-1)?.content || ''), 'адвокату пришёл вызов');
await hire(D, L2, 30);
ok(/уже есть адвокат/.test(replies.at(-1)?.content || ''), 'второго адвоката не нанять');
const fields = C.__t.view(c).embeds[0].data.fields.map((f) => f.name + ' ' + f.value).join('\n');
const btns = JSON.stringify(C.__t.view(c).components);
ok(/Адвокат защиты/.test(fields) && /готовит речь/.test(fields) && /ct:law:9801/.test(btns), 'в деле видно адвоката и кнопку «Речь адвоката»');
// обвиняемый высказался — суд ждёт адвоката
c.defense = 'я не говорил'; C.__t.saveCase(c);
await modal(9801, L2, 'чужая речь');
ok(!C.__t.cases()[9801].lawyer.speech, 'речь может сказать только нанятый адвокат');
await modal(9801, L, 'Ваша честь, в материалах нет ни слова «глупый».');
c = C.__t.cases()[9801];
ok(c.lawyer.speech && wallet(L).coins === l0 + 30, `речь принята, гонорар 30 у адвоката`);
ok(c.phase === 'jury', 'обвиняемый и адвокат высказались — дело к присяжным');

// адвокат не выступил — деньги назад
mk(9802);
const d1 = wallet(D).coins;
await hire(D, L, 40);
c = C.__t.cases()[9802];
C.__t.toJury(c); C.__t.saveCase(c);
ok(wallet(D).coins === d1 && c.lawyer.refunded, 'адвокат не успел — гонорар вернулся обвиняемому');
await modal(9802, L, 'поздно');
ok(!C.__t.cases()[9802].lawyer.speech, 'после окончания защиты речь не принимается');

// признание вины — гонорар назад
mk(9803);
const d2 = wallet(D).coins;
await hire(D, L, 25);
await C.onCourtComponent({ customId: 'ct:plea:9803', user: { id: D }, isButton: () => true, isModalSubmit: () => false, update: async () => {}, reply: async () => {} });
ok(wallet(D).coins === d2, 'признал вину — адвокат не нужен, гонорар вернулся');
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
