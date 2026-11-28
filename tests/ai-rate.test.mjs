// ⏱️ Лимиты моделей: Gemini flash-lite — 20 запросов в минуту и 500 в сутки; фон не трогает запас для ответов людям
// Запуск: npm test (на копии базы, без сети)
const R = new URL('../src/', import.meta.url).href;
const AI = await import(R + 'ai.js');
const { updateSettings } = await import(R + 'settings.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };

ok(AI.__rate.rateRule('gemini/gemini-flash-lite-latest')?.rpm === 20 && AI.__rate.rateRule('gemini/gemini-3.5-flash-lite')?.rpd === 500, 'по умолчанию: flash-lite — 20 в минуту, 500 в сутки');
ok(!AI.__rate.rateRule('groq/llama-3.3-70b-versatile'), 'у других моделей своих правил нет');
updateSettings({ ai: { rateLimits: [{ match: '^test/', rpm: 3, rpd: 10 }] } });
const id = 'test/m1';
ok(AI.rateWait(id) === 0, 'свободно — без ожидания');
for (let i = 0; i < 3; i++) AI.__rate.rateTake(id);
const w = AI.rateWait(id);
ok(w > 50e3 && w <= 60.1e3, `3 запроса за минуту при лимите 3 — ждать ${Math.round(w / 1000)} с`);
for (let i = 0; i < 5; i++) AI.__rate.rateTake(id, Date.now() - 70e3); // старые — вне минутного окна, но в счёт суток
ok(AI.rateWait('test/m2') === 0, 'у каждой модели свой счётчик');
ok(AI.rateWait(id, { reserve: 0.2 }) === Infinity, '8 из 10 за сутки — фоновым задачам уже нельзя (запас 20% — ответам людям)');
AI.__rate.rateTake(id, Date.now() - 70e3); AI.__rate.rateTake(id, Date.now() - 70e3);
ok(AI.rateWait(id) === Infinity, '10 из 10 — суточный лимит, модель пропускается');
const st = AI.rateStatus().find((x) => x.id === id);
ok(st?.today === 10 && st.rpd === 10, `статус для панели: ${st?.today}/${st?.rpd} за сутки, ${st?.lastMinute}/${st?.rpm} за минуту`);
updateSettings({ ai: { rateLimits: null } });
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
