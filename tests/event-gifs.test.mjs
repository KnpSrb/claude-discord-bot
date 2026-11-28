// Праздничные гифки: приветствие, уровень, дуэль, приговор, день рождения
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
const M = await import(R + 'modgifs.js');
const { welcomeNewcomer } = await import(R + 'welcome.js');
const { kv } = await import(R + 'db.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };
const isGif = (b) => Buffer.isBuffer(b) && b.subarray(0, 6).toString() === 'GIF89a';

for (const kind of ['welcome', 'levelup', 'duel', 'verdict', 'birthday']) {
  const vs = M.SCENES[kind];
  let max = 0;
  for (const v of vs) { const g = M.renderModGif(kind, { variant: v.id, level: 12, guilty: true, sub: 'NIK_CAT' }); if (!isGif(g.buf)) throw new Error(kind + v.id); max = Math.max(max, g.buf.length); }
  ok(vs.length >= 4 && max < 200 * 1024, `${M.KIND_NAMES[kind]}: ${vs.length} вариантов, до ${Math.round(max / 1024)} КБ`);
}
const styles = new Set();
for (let i = 0; i < 60; i++) styles.add(M.renderModGif('welcome', { sub: 'X' + i }).style);
ok(!styles.has('police') && !styles.has('court') && styles.size > 8, `приветствие не бывает «полицейским» или «судом» (стилей: ${styles.size})`);
const a = M.renderModGif('verdict', { seed: 'case:7:v', guilty: true }), b = M.renderModGif('verdict', { seed: 'case:7:v', guilty: true });
ok(a.variant === b.variant && a.style === b.style && a.title === b.title, `приговор по делу всегда одинаковый: ${a.variant}/${a.style}`);
const free = M.renderModGif('verdict', { seed: 'case:8:v', guilty: false });
ok(/ОПРАВДАН|НЕВИНОВЕН/.test(free.title), `оправдательный приговор: «${free.title}»`);
ok(/ВИНОВЕН/.test(a.title) && !/НЕ/.test(a.title), `обвинительный: «${a.title}»`);
const att = M.modGif('duel', { sub: ['NIK_CAT', '+20 XP'] });
ok(att[0]?.name?.startsWith('claude-duel-') && isGif(att[0].attachment), `дуэль: вложение ${att[0]?.name}`);

// приветствие на системное сообщение «присоединился»
const replies = [];
const msg = (id) => ({ author: { id, username: 'новичок', bot: false }, member: { displayName: 'Новичок' }, reply: async (p) => replies.push(p) });
kv.del('welcome:nw1');
ok(await welcomeNewcomer(msg('nw1')) === true && /добро пожаловать|привет|с прибытием/i.test(replies[0]?.content || '') && /\/help/.test(replies[0].content), 'новичка приветствует с подсказкой про /help');
ok(replies[0].files[0]?.name?.startsWith('claude-welcome-') && replies[0].allowedMentions.parse.length === 0, 'с гифкой и без пинга');
ok(await welcomeNewcomer(msg('nw1')) === false && replies.length === 1, 'перезашёл через минуту — второй раз не приветствует');
kv.del('welcome:nw1');
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
