// Модерация чата: травля Клода
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
const C = await import(R + 'chatmod.js');
const { kv, db } = await import(R + 'db.js');
const { getSettings } = await import(R + 'settings.js');
let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
kv.set('cmod:st:u1', null); kv.set('cmod:to:u1', []); kv.set('cmod:st:u2', null);
const out = [];
const mk = (uid, content, extra = {}) => ({
  msg: { guild: {}, member: { moderatable: true, timeout: async (ms) => out.push(`тайм-аут ${ms / 60000} мин`) }, reply: async (p) => out.push('ответ: ' + p.content.slice(0, 60)) },
  data: { authorId: uid, authorName: uid === 'u1' ? 'Хейтер' : 'Друг', content, channelId: 'c1', isBot: false, isDM: false, mentionsBot: false, replyToBot: false, ...extra },
});
const run = async (uid, text, extra) => { const { msg, data } = mk(uid, text, extra); return C.chatModOnMessage(msg, data); };
const bn = getSettings().botName || 'claude';
ok(!(await run('u2', 'клод ты лучший, спасибо')), 'похвала — ничего');
ok(!(await run('u2', 'ты дебил', {})), 'оскорбление другу без упоминания Клода — не про травлю Клода');
ok(!(await run('u2', 'бля опять проиграл', { mentionsBot: true })), 'мат-междометие Клоду — не травля');
let r = await run('u1', 'клод тупой');
ok(r?.action === 'учтено' && out.length === 0, `1-е: «клод тупой» → учтено (${r?.points.toFixed(1)} очк.), без реакции`);
r = await run('u1', `@${bn} иди нахуй`, { mentionsBot: true });
ok(r?.action === 'предупреждение' && /хватит травить/.test(out.at(-1)), `2-е: «@Клод иди нахуй» → предупреждение (${r?.points.toFixed(1)} очк.)`);
r = await run('u1', 'тупая железка, ненавижу тебя', { replyToBot: true });
ok(r?.action === 'учтено' && !out.some((x) => x.startsWith('тайм-аут')), `3-е сразу после предупреждения: «тупая железка» → ${r?.action}, без тайм-аута (мута за оскорбления нет)`);
console.log('  ', out);
const p = C.chatModPanel();
ok(p.log.length >= 3 && p.config.enabled, `панель: журнал ${p.log.length}, нейронка сегодня ${p.aiUsed}`);
kv.set('cmod:st:u1', null); kv.set('cmod:to:u1', []);
console.log(fails ? `\n${fails} ПРОВАЛОВ` : '\nвсё ок');
process.exit(fails ? 1 : 0);
