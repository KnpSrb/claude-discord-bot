// ⚖️ Суд: кодекс, материалы дела из чата, проверка улики, признание вины, рамки наказаний, рецидив, пустой иск
// Запуск: npm test (на копии базы, без ИИ — судья по запасной логике)
const R = new URL('../src/', import.meta.url).href;
await import(R + 'features.js');
const C = await import(R + 'court.js');
const { db, kv } = await import(R + 'db.js');
const { wallet, addCoins } = await import(R + 'economy.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };

const P = 'ct-p1', D = 'ct-d1', J = 'ct-j1';
for (const [u, n] of [[P, 'Истец'], [D, 'Должник'], [J, 'Присяжный']]) { db.prepare('INSERT OR IGNORE INTO users (id, username, display_name) VALUES (?,?,?)').run(u, u, n); addCoins(u, 500 - wallet(u).coins, 'тест'); }
const cols = db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
const msg = (id, author, name, content, ago, reply = null) => {
  const row = { id, channel_id: 'ct-ch', guild_id: 'g', author_id: author, author_name: name, content, created_at: Date.now() - ago, is_bot: 0, reply_to: reply };
  const keys = Object.keys(row).filter((k) => cols.includes(k));
  db.prepare(`INSERT OR REPLACE INTO messages (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
};
msg('ct-m1', P, 'Истец', 'займи мне 200 монет до пятницы? я верну', 50 * 3.6e6);
msg('ct-m2', D, 'Должник', 'ок, держи 200 монет, верни в пятницу', 49 * 3.6e6, 'ct-m1');
msg('ct-m3', P, 'Истец', `<@${D}> пятница прошла, где мои монеты?`, 5 * 3.6e6);
msg('ct-m4', J, 'Присяжный', 'кто идёт в майн', 3 * 3.6e6);
msg('ct-old', D, 'Должник', 'долг верну потом', 9 * 864e5);

const mats = C.gatherMaterials(P, D, 'не вернул долг 200 монет');
ok(mats.length >= 3 && mats.every((m) => [P, D].includes(m.who)) && !mats.some((m) => m.id === 'ct-old'), `материалы дела: ${mats.length} сообщ. переписки сторон за 3 дня (старое и чужое не попало)`);
ok(mats[0].ts <= mats.at(-1).ts, 'материалы по времени');
const ev = C.verifyEvidence('вот: https://discord.com/channels/1/2/ct-m2'.replace('ct-m2', 'ct-m2'));
ok(ev === null || ev.missing || ev.text, 'ссылка разбирается');
msg('9999000111', D, 'Должник', 'да не верну я ничего ахах', 3600e3);
const ev2 = C.verifyEvidence('https://discord.com/channels/1/2/9999000111');
ok(ev2?.text?.includes('не верну') && ev2.name === 'Должник', `улика-ссылка проверена по базе: «${ev2?.text}»`);
ok(C.verifyEvidence('https://discord.com/channels/1/2/123456789')?.missing === true, 'ссылка на несуществующее — «не найдено»');

// рамки статьи и признание
const base = { verdict: 'guilty', claim: 1000, defendant: D, plaintiff: P };
ok(C.__t.clampPenalty({ ...base, article: 'insult' }, { fine: 900, freezeHours: 24 }).fine === 100, 'ст. 3 «оскорбление»: взыскание не больше 100, даже если иск 1000');
ok(C.__t.clampPenalty({ ...base, article: 'insult' }, { fine: 900, freezeHours: 24 }).freezeHours === 6, 'ст. 3: арест не больше 6 ч');
ok(C.__t.clampPenalty({ ...base, article: 'debt' }, { fine: 900, freezeHours: 0 }).fine === 900, 'ст. 1 «долг»: можно взыскать весь долг');
ok(C.__t.clampPenalty({ ...base, article: 'insult', priors: 3 }, { fine: 900, freezeHours: 24 }).fine === 150, 'рецидив: рамки ×1.5');
const pl = C.__t.clampPenalty({ ...base, article: 'debt', plea: true }, { fine: 900, freezeHours: 10 });
ok(pl.fine === 500 && !pl.freezeHours, 'признание вины: потолок вдвое ниже, без ареста');

// дело с признанием вины — сразу к судье
const sent = [];
C.__t.setApi({ channel: async () => ({ send: async (p) => sent.push(p), messages: { fetch: async () => ({ edit: async () => {} }) } }), dm: async () => {} });
const c = { id: 9901, ch: 'ct-ch', msg: 'x', plaintiff: P, defendant: D, charge: 'не вернул долг 200 монет', claim: 200, article: 'debt', priors: 0, materials: mats, evidence: null, defense: 'Признаю вину', plea: true, phase: 'defense', until: Date.now() + 1e5, votes: {}, fee: 10, created: Date.now() };
C.__t.saveCase(c);
await C.__t.finish(c);
const done = kv.get('court:done:9901');
ok(done?.verdict === 'guilty' && done.penalty?.fine <= 100 && !done.penalty?.freezeHours, `признал вину → виновен, взыскание ${done?.penalty?.fine} из 200 (вдвое мягче), без ареста`);

// без доказательств большинство «виновен» не решает (презумпция невиновности, запасной судья)
const c2 = { id: 9902, ch: 'ct-ch', msg: 'x', plaintiff: P, defendant: D, charge: 'украл мою идею', claim: 0, article: 'other', priors: 0, materials: [], evidence: null, defense: null, phase: 'jury', until: 0, votes: { [J]: 'g' }, fee: 10, created: Date.now() };
C.__t.saveCase(c2);
await C.__t.finish(c2);
ok(kv.get('court:done:9902')?.verdict === 'innocent', 'нет материалов и улик — без ИИ оправдание, даже если присяжный сказал «виновен»');

// статья по тексту и пересмотр с войсом
ok(C.inferArticle('оскорблял меня в голосовом чате') === 'insult' && C.inferArticle('не вернул 200 монет') === 'debt' && C.inferArticle('просто так', 0) === 'other', 'статья определяется по тексту обвинения');
try { db.prepare('INSERT INTO vmod_utt (ts, user_id, user_name, text, verdict, why) VALUES (?,?,?,?,?,?)').run(Date.now() - 2 * 3.6e6, D, 'Должник', 'ты тупой', 'hit', 'обзывательство в адрес собеседника');
  db.prepare('INSERT INTO vmod_utt (ts, user_id, user_name, text) VALUES (?,?,?,?)').run(Date.now() - 2 * 3.6e6 + 60e3, P, 'Истец', 'эй'); } catch (e) { console.log('нет vmod_utt', e.message); }
const c3 = { id: 9903, ch: 'ct-ch', msg: 'x', plaintiff: P, defendant: D, charge: 'оскорблял меня в голосовом чате', claim: 1000, article: 'debt', priors: 0, materials: [], phase: 'done', verdict: 'innocent', votes: {}, fee: 10, created: Date.now() };
kv.set('court:done:9903', c3);
const r3 = await C.__t.retrial(9903, 'тест');
const vm = r3?.materials?.filter((m) => m.voice) || [];
ok(r3?.article === 'insult' && vm.length >= 1 && /истец в это время был в войсе/.test(vm[0].text), `пересмотр: статья «оскорбление», записей войса ${vm.length}: «${vm[0]?.text}»`);
ok(r3?.verdict && r3.retrial === 1 && (r3.penalty?.fine || 0) <= 100 && (r3.verdict === 'innocent' || r3.penalty?.fine), `новое решение: ${r3?.verdict}, взыскание ${r3?.penalty?.fine || 0} (потолок статьи 100)`);
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
