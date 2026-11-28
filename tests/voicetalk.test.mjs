// Клод отвечает голосом в войсе: обращение, озвучка голосом Windows, проигрывание, лимиты
// Запуск: npm test (на копии базы, без ИИ — вместо ответа нейросети звучит запасная фраза)
const R = new URL('../src/', import.meta.url).href;
const V = await import(R + 'voicetalk.js');
const { kv } = await import(R + 'db.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };

const W = (s) => V.parseWake(s)?.rest ?? null;
ok(W('клод расскажи анекдот') === 'расскажи анекдот' && W('Клод, как дела?') === 'как дела?' && W('эй клод') === '' && W('ну клоду привет') === 'привет', 'обращение «Клод, …» распознаётся');
ok(W('клодовый вопрос') === null && W('я говорил клоду') === null && W('приветики') === null, 'без обращения в начале — не реагирует');
ok(V.__t.clean('Привет! 😄 **жирный** [[мысль]] https://x.y') === 'Привет! жирный ссылка', 'из ответа убираются эмодзи, разметка и ссылки');

if (process.platform !== 'win32') { console.log('— пропуск озвучки: голос Windows есть только на Windows'); console.log('ИТОГ: OK'); process.exit(0); }
const pcm = await V.tts.speak('Проверка голоса Клода', 1);
let peak = 0; for (let i = 0; i < pcm.length; i += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)));
ok(pcm.length > 48000 && peak > 1000, `голос Windows озвучивает (${(pcm.length / 192000).toFixed(1)} с, ${V.tts.voice})`);

const rejoins = [], subs = [], posted = [];
const conn = { joinConfig: { guildId: 'g1', selfMute: true }, rejoin: (c) => { rejoins.push(c); conn.joinConfig = c; }, subscribe: (p) => { subs.push(p); return {}; } };
V.__t.setConn((gid) => (gid === 'g1' ? conn : null));
const member = (id) => ({ id, displayName: 'Тест ' + id, user: { bot: false }, guild: { id: 'g1' }, voice: { channel: { send: async (p) => posted.push(p) } } });
kv.del('vtalk:last:vt1'); kv.del('vtalk:last:vt2');
const t0 = Date.now();
ok(await V.maybeTalk(member('vt1'), 'клод как у тебя дела', { guild: { id: 'g1' } }) === true, `ответил голосом (${((Date.now() - t0) / 1000).toFixed(1)} с вместе с проигрыванием)`);
ok(rejoins.some((c) => c.selfMute === false) && subs.length >= 1, 'перед ответом снял «микрофон выключен» и подключил плеер');
ok(/🗣️ \*\*Тест vt1:\*\* как у тебя дела/.test(posted[0]?.content || '') && /🎙️ \*\*Клод:\*\*/.test(posted[0].content), 'ответ продублирован текстом в чат войса');
kv.set('vtalk:last:vt1', Date.now() - 2000); // спросил 2 секунды назад
ok(await V.maybeTalk(member('vt1'), 'клод а ещё', { guild: { id: 'g1' } }) === false, 'кулдаун: сразу второй вопрос не берёт');
ok(await V.maybeTalk(member('vt2'), 'просто болтаем без обращения', { guild: { id: 'g1' } }) === false, 'обычная речь — молчит');
ok(await V.maybeTalk(member('vt2'), 'клод', { guild: { id: 'g1' } }) === true && V.__t.awaiting.has('vt2'), '«Клод» без вопроса → «Да? Слушаю.» и ждёт вопрос');
kv.del('vtalk:last:vt2');
const n = posted.length;
ok(await V.maybeTalk(member('vt2'), 'сколько будет два плюс два', { guild: { id: 'g1' } }) === true && posted.length === n + 1, 'следующая фраза без обращения — это вопрос');
ok(await V.maybeTalk(member('vt3'), 'клод привет', { guild: { id: 'нет-войса' } }) === false, 'Клода нет в войсе — не отвечает');
V.__t.setConn(null);
V.tts.stop();
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
