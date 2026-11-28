// Журнал модерации в закрытом канале и кнопка «Это ошибка» после вылета за бан-ворд
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
const L = await import(R + 'modlog.js');
const B = await import(R + 'banwords.js');
const { kv } = await import(R + 'db.js');
const { getSettings, updateSettings } = await import(R + 'settings.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };
const tick = () => new Promise((r) => setTimeout(r, 60));

updateSettings({ modlog: { enabled: true, channelId: '' } }); kv.del('modlog:created');
const posts = [], dms = [], unbanned = [], created = [];
const cache = new Map();
const guild = {
  id: 'g1', ownerId: 'own1', roles: { everyone: { id: 'ev' } }, members: { me: { id: 'bot' }, fetchMe: async () => ({ id: 'bot' }) },
  channels: { cache, fetch: async (id) => cache.get(id) || null,
    create: async (o) => { const ch = { id: 'ml' + (created.length + 1), name: o.name, send: async (p) => posts.push(p) }; created.push(o); cache.set(ch.id, ch); return ch; } },
  bans: { remove: async (uid) => unbanned.push(uid) },
  systemChannel: { createInvite: async () => ({ url: 'https://discord.gg/claude-test' }) },
};
const api = { channel: async () => ({ guild }), ownerId: async () => 'own1', dm: async (uid, p) => dms.push({ uid, ...p }), client: () => ({ guilds: { fetch: async () => guild } }) };
L.__t.setApi(api, { mainChannelId: () => 'main' });

const ch = await L.ensureModlogChannel(guild);
const ow = created[0]?.permissionOverwrites || [];
ok(ch && created.length === 1 && getSettings().modlog.channelId === ch.id, 'закрытый канал создан один раз и запомнен');
ok(ow.some((o) => o.id === 'ev' && o.deny?.length) && ow.some((o) => o.id === 'own1') && !ow.some((o) => o.id === 'ev' && o.allow), 'всем закрыт, владельцу и Клоду открыт');
await L.ensureModlogChannel(guild);
ok(created.length === 1, 'второй раз не создаёт');

// вылет за бан-ворд → ЛС с кнопкой и запись в журнал с «Простить»
const sent = [];
const mem = (id, extra = {}) => ({ id, displayName: 'Тест ' + id, moderatable: true, bannable: true, guild: { id: 'g1', ownerId: 'own1' }, client: { application: { owner: { id: 'own1' } } },
  voice: { channel: { name: 'Болталка' }, disconnect: async () => {} }, ban: async () => {}, send: async (p) => sent.push(p), ...extra });
kv.set('bw:kicks:ml1', []); kv.set('bw:vhits:ml1', []); kv.set('bw:vlast:ml1', 0);
await B.banVoice(mem('ml1'), 'ну это своё дело бандера', async () => {});
await tick();
const btnId = sent[0]?.components?.[0]?.components?.[0]?.data?.custom_id || '';
ok(/^bwfp:\w+$/.test(btnId), `в ЛС после вылета есть кнопка «Это ошибка» (${btnId})`);
const entry = posts.find((p) => p.embeds?.[0]?.data?.title?.includes('Вылет из войса'));
ok(entry && /Болталка/.test(entry.embeds[0].data.description) && /\|\|бандера\|\|/.test(entry.embeds[0].data.description), 'в журнале: кто, где и слово под спойлером');
ok(entry?.components?.[0]?.components?.map((c) => c.data.custom_id).join().includes('bwok:'), 'под записью — «Простить» / «Оставить»');

const press = async (uid, customId) => { const it = { user: { id: uid }, customId, isButton: () => true, out: [], reply: async (p) => it.out.push(p), update: async (p) => it.out.push(p), followUp: async (p) => it.out.push(p) }; ok(await L.onModlogComponent(it), `кнопка ${customId.split(':')[0]} обработана`); return it; };
let it = await press('чужой', btnId);
ok(/не твой/.test(it.out[0]?.content || ''), 'чужой не может жаловаться за другого');
it = await press('ml1', btnId);
ok(dms.some((d) => d.uid === 'own1' && d.embeds?.[0]?.data?.title?.includes('ошибка')), 'владельцу ушла жалоба с распознанной фразой');
ok(posts.some((p) => p.embeds?.[0]?.data?.title?.includes('Жалоба')), 'жалоба есть и в журнале');
it = await press('ml1', btnId);
ok(/уже отправлена/.test(it.out[0]?.content || ''), 'второй раз ту же жалобу не шлёт');
const rid = btnId.split(':')[1];
it = await press('ml1', `bwok:${rid}`);
ok(/только владелец/.test(it.out[0]?.content || ''), 'простить может только владелец');
const before = (kv.get('bw:kicks:ml1') || []).length;
it = await press('own1', `bwok:${rid}`);
ok((kv.get('bw:kicks:ml1') || []).length === before - 1, `вылет снят из счётчика (${before} → ${before - 1})`);
ok(dms.some((d) => d.uid === 'ml1' && /не считается/.test(d.content || '')), 'человеку пришло «вылет не считается»');
ok(posts.some((p) => p.embeds?.[0]?.data?.title?.includes('прощён')), 'в журнале отмечено прощение');

// 10-й вылет → бан → «это ошибка» → разбан с приглашением
sent.length = 0;
kv.set('bw:kicks:ml2', Array.from({ length: 9 }, (_, i) => Date.now() - (i + 1) * 3600e3)); kv.set('bw:vhits:ml2', []); kv.set('bw:vlast:ml2', 0);
let bannedFlag = false;
await B.banVoice(mem('ml2', { ban: async () => { bannedFlag = true; } }), 'сво', async () => {});
await tick();
const banBtn = sent.find((p) => /банит/.test(p.content || ''))?.components?.[0]?.components?.[0]?.data?.custom_id;
ok(bannedFlag && /^bwfp:/.test(banBtn || ''), '10-й вылет: бан, в ЛС кнопка «Это ошибка»');
await press('ml2', banBtn);
await press('own1', `bwok:${banBtn.split(':')[1]}`);
ok(unbanned.includes('ml2') && dms.some((d) => d.uid === 'ml2' && /discord\.gg\/claude-test/.test(d.content || '')), 'простили бан → разбан и приглашение в ЛС');

// «Оставить»
sent.length = 0; kv.set('bw:vlast:ml3', 0);
await B.banVoice(mem('ml3'), 'бандера', async () => {}); await tick();
const b3 = sent[0].components[0].components[0].data.custom_id.split(':')[1];
await press('ml3', `bwfp:${b3}`);
const k3 = (kv.get('bw:kicks:ml3') || []).length;
await press('own1', `bwno:${b3}`);
ok((kv.get('bw:kicks:ml3') || []).length === k3 && dms.some((d) => d.uid === 'ml3' && /остаётся/.test(d.content || '')), '«Оставить»: вылет остаётся, человеку сказано');

// чат: бан-ворд → запись в журнал
const msg = { member: { moderatable: true, timeout: async () => {} }, guild: {}, content: 'ну ты хач', author: { id: 'ml4' }, attachments: new Map(), stickers: new Map(), channel: { name: 'основной', send: async () => {} }, delete: async () => {}, reply: async () => {} };
kv.set('bw:hits:ml4', []);
await B.banChat(msg, { authorId: 'ml4', authorName: 'Чат', content: 'ну ты хач' }); await tick();
ok(posts.some((p) => p.embeds?.[0]?.data?.title?.includes('Бан-ворд в чате') && /#основной/.test(p.embeds[0].data.description)), 'бан-ворд в чате тоже в журнале');

// канал удалили руками — Клод его не пересоздаёт
cache.clear();
const again = await L.ensureModlogChannel(guild);
ok(!again && created.length === 1, 'удалённый вручную канал не пересоздаётся');
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
