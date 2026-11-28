// Разбор JSON от модели: #113, оборванный ответ
// Запуск: npm test (на копии базы, без ИИ)
const { parseJson } = await import(new URL('../src/memory.js', import.meta.url).href);
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };
const j1 = parseJson('{"summary": "x", "facts": [], "drop": [ #12, #15 ], "confirm": [ #113 ], "events": [], "followup": null }');
ok(j1?.confirm?.[0] === 113 && j1.drop.length === 2, '#113 без кавычек');
const j2 = parseJson('Вот: {"summary": "Любит Create", "facts": [{"text": "играет в майн", "importance": 2}], "followup": "ну что, как прошёл д');
ok(j2?.summary === 'Любит Create' && j2.facts.length === 1 && !('followup' in j2), 'оборванная строка — поле отрезано');
const j3 = parseJson('{"summary": "s", "facts": [{"text": "a"}, {"text": "b');
ok(j3?.facts?.length === 1 && j3.facts[0].text === 'a', 'оборванный массив фактов');
const j4 = parseJson('```json\n{"drop": [1, 2,]}\n```');
ok(j4?.drop?.length === 2, 'висячая запятая и ```');
ok(parseJson('совсем не json') === null && parseJson(undefined) === null, 'мусор → null');
const j5 = parseJson('{"text": "в строке } скобка", "x": 1}');
ok(j5?.x === 1, 'скобка внутри строки');
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
