// /help и список команд: лимит Discord, объединённые команды, праздничные — только в сезон
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
const F = await import(R + 'features.js');
const { gameCommands } = await import(R + 'games.js');
const { hooks } = await import(R + 'hooks.js');
const { commandInSeason } = await import(R + 'seasonal.js');
const H = await import(R + 'help.js');
const { arcanaCommands } = await import(R + 'arcana/index.js');
const { sourceCommands } = await import(R + 'archive/source.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };

const CORE = ['mood', 'memory', 'forget', 'pic'].map((name) => ({ name, description: 'x', type: 1 }));
const all = [...CORE, ...gameCommands, ...F.featureCommands];
const at = (iso) => new Date(iso).getTime();
const activeAt = (ts) => all.filter((c) => commandInSeason(c.name, ts));
hooks.activeCommands = () => activeAt(at('2026-11-28T12:00:00'));
const slashN = (l) => l.filter((c) => !c.type || c.type === 1).length;

const names = all.map((c) => c.name);
ok(new Set(names).size === names.length, `имена команд не повторяются (${names.length})`);
const nov = slashN(activeAt(at('2026-11-28T12:00:00'))), dec = slashN(activeAt(at('2026-12-05T12:00:00')));
ok(nov <= 95 && dec <= 95, `слэш-команд: в ноябре ${nov}, в декабре ${dec} (лимит Discord 100)`);
for (const n of ['reminders', 'futures', 'insure']) ok(!names.includes(n), `/${n} больше не отдельная команда`);
ok(!commandInSeason('advent', at('2026-11-28T12:00:00')) && commandInSeason('advent', at('2026-12-05T12:00:00')), '/advent — только с 1 декабря');
ok(commandInSeason('trick', at('2026-10-30T12:00:00')) && !commandInSeason('trick', at('2026-11-10T12:00:00')), '/trick — только на Хэллоуин');
ok(commandInSeason('valentine', at('2027-02-14T12:00:00')) && !commandInSeason('valentine', at('2027-03-01T12:00:00')), '/valentine — только 10–15 февраля');
ok(commandInSeason('bank', at('2026-07-01T12:00:00')), 'обычные команды видны всегда');

const crypto = all.find((c) => c.name === 'crypto');
const fut = crypto.options.find((o) => o.name === 'фьючерсы');
ok(fut?.type === 2 && fut.options.map((o) => o.name).join() === 'открыть,позиции', '/crypto фьючерсы: открыть, позиции');
const remind = all.find((c) => c.name === 'remind');
ok(remind.options.every((o) => !o.required), '/remind без обязательных параметров (пустой — список)');
// ограничения Discord на описания и варианты
const long = [];
const walk = (o, path) => { if ((o.description || '').length > 100) long.push(path); if ((o.choices || []).length > 25) long.push(path + ' choices'); for (const x of o.options || []) walk(x, path + ' ' + x.name); };
for (const c of all) walk(c, '/' + c.name);
ok(!long.length, `описания ≤ 100 символов, вариантов ≤ 25 ${long.join(', ')}`);

// справка
const hiddenNames = [...arcanaCommands, ...sourceCommands].map((c) => c.name).filter((n) => n !== 'secrets');
for (const s of H.__t.SECTIONS) {
  const v = H.helpView(s.id);
  const d = v.embeds[0].data.description || '';
  ok(d.length > 20 && d.length <= 4096 && v.components[0].components[0].options.length <= 25, `раздел «${s.title}»: ${d.split('\n').filter((l) => l.startsWith('`/')).length} команд`);
  ok(!hiddenNames.some((n) => d.includes('`/' + n + '`')), `«${s.title}»: без команд тайников`);
}
const shown = new Set(H.__t.SECTIONS.flatMap((s) => (H.helpView(s.id).embeds[0].data.description || '').match(/`\/[a-z]+`/g) || []).map((x) => x.slice(2, -1)));
const missing = all.filter((c) => (!c.type || c.type === 1) && commandInSeason(c.name, at('2026-11-28T12:00:00')) && !hiddenNames.includes(c.name) && c.name !== 'help' && !shown.has(c.name)).map((c) => c.name);
ok(!missing.length, `каждая команда есть в справке ${missing.join(', ')}`);
ok(/Сейчас праздничных команд нет/.test(H.helpView('holiday').embeds[0].data.description), 'в ноябре праздничных нет — справка говорит, когда появятся');

// диспетчер: /crypto фьючерсы позиции и пустой /remind
const fake = (commandName, { group = null, sub = null, str = {} } = {}) => {
  const it = { commandName, user: { id: 'help-t1', username: 't' }, channelId: 'c1', deferred: false, replied: false, out: null,
    isChatInputCommand: () => true, isButton: () => false, isStringSelectMenu: () => false,
    options: { getSubcommandGroup: () => group, getSubcommand: () => sub, getString: (n) => str[n] ?? null, getUser: () => null, getInteger: () => null, getNumber: () => null, getBoolean: () => null },
    reply: async (p) => { it.out = p; it.replied = true; }, deferReply: async () => { it.deferred = true; }, editReply: async (p) => { it.out = p; }, followUp: async (p) => { it.out = p; } };
  return it;
};
let it = fake('crypto', { group: 'фьючерсы', sub: 'позиции' });
ok(await F.onFeatureCommand(it) && /позиц/i.test(it.out?.content || ''), `/crypto фьючерсы позиции → «${(it.out?.content || '').slice(0, 40)}»`);
it = fake('remind');
ok(await F.onFeatureCommand(it) && /напомина/i.test(JSON.stringify(it.out || '')), '/remind без параметров → список напоминаний');
it = fake('remind', { str: { 'когда': '2ч' } });
ok(await F.onFeatureCommand(it) && /и «когда», и «что»/.test(it.out?.content || ''), '/remind только с «когда» → подсказка');
it = fake('help', { str: { 'раздел': 'casino' } });
ok(await F.onFeatureCommand(it) && /blackjack/.test(it.out?.embeds?.[0]?.data?.description || ''), '/help раздел: казино');
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
