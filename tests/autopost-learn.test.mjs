// 📈 Автопосты учатся на реакциях, подхватывают тему чата, слушаются переключателей видов
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
await import(R + 'features.js');
const A = await import(R + 'autopost.js');
const { db, kv } = await import(R + 'db.js');
const { updateSettings } = await import(R + 'settings.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };

const CH = 'apl-ch';
// реддит без сети: подставной ответ
let rn = 0; globalThis.fetch = async () => ({ ok: true, json: async () => ({ data: { children: [...Array(50)].map(() => ({ data: { id: 'rd' + rn++, url: `https://i.redd.it/x${rn}.png`, ups: 999 } })) } }) });
const cols = db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
const put = (id, content, ts, { isBot = 0, author = 'apl-u1', reply = null } = {}) => {
  const row = { id, channel_id: CH, guild_id: 'g', author_id: author, author_name: 'Игрок', content, created_at: ts, is_bot: isBot, reply_to: reply };
  const keys = Object.keys(row).filter((k) => cols.includes(k));
  db.prepare(`INSERT OR REPLACE INTO messages (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
};
const now = Date.now();
// реакции: загадки заходят (ответы + реакции), факты — тишина
const reacts = {};
const bot = {
  isReady: () => true, botId: () => 'apl-bot',
  send: async (ch, p) => ({ id: `apl-s-${Math.random()}`, react: async () => {}, ...p }),
  channel: async () => ({ messages: { fetch: async (id) => ({ reactions: { cache: new Map((reacts[id] || []).map((n, i) => [i, { count: n, me: i === 0 }])) } }) } }),
};
kv.set('autoPost:score', {}); kv.set('autoPost:recent', []);
const log = [];
for (let i = 0; i < 3; i++) {
  const at = now - (5 + i) * 3.6e6;
  log.push({ id: `apl-r${i}`, ch: CH, type: 'reddit', at }); reacts[`apl-r${i}`] = [4, 2];
  put(`apl-r${i}-ans1`, 'ответ: эхо?', at + 60e3, { reply: `apl-r${i}` }); put(`apl-r${i}-ans2`, 'точно эхо', at + 120e3, { reply: `apl-r${i}`, author: 'apl-u2' });
  log.push({ id: `apl-f${i}`, ch: CH, type: 'memory', at: at - 2 * 3.6e6 });
}
kv.set('autoPost:log', log);
const s1 = await A.scorePost(bot, log[0]);
ok(s1.replies === 2 && s1.reacts === 5 && s1.score >= 16, `оценка загадки: ответов ${s1.replies}, реакций ${s1.reacts} (своя реакция Клода не считается), отдача ${s1.score}`);
put('apl-h0', 'всем привет', now - 5 * 60e3);
await A.autoPostTick(bot, { mainChannelId: () => CH }, { force: true, type: 'tip' }); // внутри — оценка постов старше часа
const mr = A.learnedMult('reddit'), mf = A.learnedMult('memory');
ok(mr > 1 && mf < 1, `после обучения: реддит ×${mr.toFixed(2)}, воспоминания ×${mf.toFixed(2)}`);
ok((kv.get('autoPost:log') || []).filter((p) => p.scored).length >= 6, 'все старые посты оценены');
const st = A.autoPostStats();
ok(st.find((x) => x.type === 'reddit').posts === 3 && st.length === A.TYPES.length, 'статистика для панели: 3 оценённых поста с реддита');
// выбор с учётом обучения: загадок заметно больше, чем фактов
kv.set('autoPost:recent', []);
const real = Math.random; let seed = 1; Math.random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const cnt = { reddit: 0, memory: 0, fact: 0, thought: 0 };
for (let i = 0; i < 400; i++) { kv.set('autoPost:recent', []); const r = await A.autoPostTick(bot, { mainChannelId: () => CH }, { force: true }); if (r?.type in cnt) cnt[r.type]++; }
Math.random = real;
ok(cnt.reddit > cnt.memory * 2 && cnt.fact === 0 && cnt.thought === 0, `из 400 постов: реддит ${cnt.reddit}, воспоминаний ${cnt.memory}, однотипных фраз ${cnt.fact + cnt.thought}`);

// тема чата
ok(A.chatTopic(CH, now) === null, 'мало сообщений за час — темы нет');
for (let i = 0; i < 10; i++) put(`apl-t${i}`, `кто играет в майнкрафт, я построил ферму ${i}`, now - i * 3 * 60e3);
const t = A.chatTopic(CH, now);
ok(t && /майнкрафт/.test(t) && t.split('\n').length >= 10, 'живой разговор за час — тема передаётся нейросети');
updateSettings({ autoPost: { followTopic: false } });
ok(A.chatTopic(CH, now) === null, 'переключатель «подхватывать тему» выключен — не подхватывает');
updateSettings({ autoPost: { followTopic: true } });

// переключатели видов
updateSettings({ autoPost: { types: { reddit: false } } });
const seen = new Set();
for (let i = 0; i < 40; i++) { kv.set('autoPost:recent', []); const r = await A.autoPostTick(bot, { mainChannelId: () => CH }, { force: true }); if (r) seen.add(r.type); }
ok(!seen.has('reddit'), `выключенные виды не постятся; были: ${[...seen].join(', ')}`);
updateSettings({ autoPost: { types: { reddit: true } } });
// лента мемов: только в канал «мемы-18» и только если он помечен 18+
const feed = [];
const fb = (nsfw) => ({ isReady: () => true, client: () => ({ channels: { cache: [{ name: 'мемы-18', nsfw, isTextBased: () => true, send: async (p) => feed.push(p) }] } }) });
ok(await A.memeFeedTick(fb(false), { force: true }) === null && !feed.length, 'канал не помечен 18+ — лента молчит');
ok((await A.memeFeedTick(fb(true), { force: true }))?.url && /i.redd.it/.test(feed.at(-1)?.content), 'канал 18+ — мем отправлен');
ok(await A.memeFeedTick({ isReady: () => true, client: () => ({ channels: { cache: [] } }) }, { force: true }) === null, 'канала нет — ничего');
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
