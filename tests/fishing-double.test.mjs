// 🪝 Двойной крючок: товар в магазине, две рыбы за заброс — одно сообщение и одна картинка
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
const F = await import(R + 'features.js');
const { SHOP } = await import(R + 'economy.js');
const { addBuff, activeBuffs, setForever, FOREVER, isForever } = await import(R + 'buffs.js');
const { kv, db } = await import(R + 'db.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };

ok(SHOP.doublehook?.kind === 'buff' && SHOP.doublehook.price > 0 && Object.keys(SHOP).length <= 25, `в магазине «${SHOP.doublehook?.name}» за ${SHOP.doublehook?.price}`);
const U = 'fish-dbl-1';
db.prepare('INSERT OR IGNORE INTO users (id, username, display_name) VALUES (?,?,?)').run(U, U, 'Рыбак');
const cast = async () => {
  kv.set(`fish:${U}`, { day: 'x', n: 0, last: 0 });
  const it = { commandName: 'fish', user: { id: U, username: U }, member: { displayName: 'Рыбак' }, channel: { send: async () => {} }, out: [],
    options: { getSubcommand: () => null, getString: () => null, getInteger: () => null, getUser: () => null },
    reply: async (p) => { it.out.push(p); }, deferReply: async () => {}, editReply: async (p) => { it.out.push(p); } };
  ok(await F.onFeatureCommand(it), '/fish обработан');
  return it.out[0];
};
const pngW = (p) => p.files[0].attachment.readUInt32BE(16);
const invN = () => db.prepare('SELECT COUNT(*) n FROM inv WHERE user_id = ?').get(U).n;

let n0 = invN(), r = await cast();
ok(invN() - n0 >= 1 && invN() - n0 <= 2 && pngW(r) === 340, `без крючка: одна рыба, картинка ${pngW(r)} px`);
const until = addBuff(U, 'doublehook', 7 * 24 * 60);
ok(activeBuffs(U).doublehook === until && until - Date.now() > 6.9 * 864e5, 'крючок действует 7 дней');
for (let i = 0; i < 5; i++) {
  n0 = invN(); r = await cast();
  const got = invN() - n0;
  ok(got >= 2 && got <= 3 && pngW(r) === 600 && r.files.length === 1 && /сразу двух/.test(r.content), `с крючком: ${got} предмета, одно сообщение, картинка ${pngW(r)} px — «${r.content.split('\n')[0].slice(0, 70)}…»`);
}
ok(/пробный двойной крючок/.test(r.content), 'пробный крючок — подсказка «навсегда — в /shop»');
setForever(U, 'doublehook'); addBuff(U, 'doublehook', 60);
ok(isForever(U, 'doublehook') && activeBuffs(U).doublehook === FOREVER, 'купленный — навсегда, пробный его не сбивает');
r = await cast(); ok(/двойной крючок навсегда/.test(r.content) && pngW(r) === 600, 'с вечным крючком — две рыбы, «навсегда»');
ok(SHOP.doublehook.forever === true && /Навсегда/.test(SHOP.doublehook.desc), 'в магазине — навсегда');
const sells = r.components[0].components.filter((b) => b.data.custom_id?.startsWith('fish:sell:'));
ok(sells.length >= 1 && sells.length <= 2, `кнопок «Продать»: ${sells.length}`);
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
