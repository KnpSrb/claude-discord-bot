// 🧱 Магазин материалов: всё для рецептов, покупка, «докупить недостающее», защита от печати монет
// Запуск: npm test (на копии базы, без ИИ)
const R = new URL('../src/', import.meta.url).href;
await import(R + 'features.js');
const I = await import(R + 'inventory.js');
const { CATALOG, RECIPES } = await import(R + 'catalog.js');
const { hooks } = await import(R + 'hooks.js');
const { userItems } = await import(R + 'items.js');
const { addCoins, wallet } = await import(R + 'economy.js');
const { MessageFlags } = await import('discord.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };

const need = new Set(RECIPES.flatMap((r) => Object.keys(r.need)));
ok(I.MATERIALS.length === need.size && I.MATERIALS.every((d) => d && need.has(d.id)), `в продаже всё для крафта: ${need.size} товаров`);
const groups = I.materialGroups();
ok(groups.flatMap((g) => g.items).length === need.size && groups.every((g) => g.items.length > 0 && g.items.length <= 25), `разделы: ${groups.map((g) => g.items.length).join(' + ')} (в меню Discord не больше 25)`);

// экономика: самый дешёвый способ получить вещь (купить или собрать) всегда дороже, чем за неё даст Клод
const real = hooks.shopPriceMult;
for (const [name, mult] of [['обычная цена', 1], ['самая большая скидка', 0.85]]) {
  hooks.shopPriceMult = () => mult;
  const cost = {}; for (const d of I.MATERIALS) cost[d.id] = I.materialPrice(d);
  for (let k = 0; k < 6; k++) for (const r of RECIPES) {
    const c = Object.entries(r.need).reduce((a, [id, n]) => a + cost[id] * n, 0) / r.n;
    if (!(cost[r.out] <= c)) cost[r.out] = c;
  }
  const worth = (d) => (d.use?.open ? Math.max(d.price, I.lootEV(d.use.open)) : d.price);
  const leak = Object.entries(cost).filter(([id, c]) => worth(CATALOG[id]) >= c).map(([id, c]) => `${id}: ${c} → ${Math.round(worth(CATALOG[id]))}`);
  ok(!leak.length, `${name}: скупать, крафтить и продавать невыгодно ${leak.join(', ')}`);
}
hooks.shopPriceMult = () => 1;

// покупка через кнопки
const U = 'mt-user';
const n = (id) => userItems(U).filter((r) => r.item === id).length;
addCoins(U, 5000 - wallet(U).coins, 'тест');
const out = [];
const it = (customId, extra = {}) => ({ customId, user: { id: U, username: 'u' }, message: { flags: { has: (f) => f === MessageFlags.Ephemeral } },
  isStringSelectMenu: () => false, isButton: () => true, update: async (p) => out.push(['update', p]), reply: async (p) => out.push(['reply', p]), followUp: async (p) => out.push(['follow', p]), ...extra });
const last = () => out.at(-1)[1];
const buttons = (v) => v.components.flatMap((c) => c.toJSON().components).filter((c) => c.type === 2);
const cmd = async (commandName) => { await I.onInventoryCommand({ ...it(''), commandName, client: { user: { id: 'bot' } }, options: { getUser: () => null } }); return last(); };
let v = await cmd('materials');
ok(/Магазин материалов/.test(v.embeds[0].data.title) && v.components.length === 4 && v.embeds[0].data.description.length < 4000, '/materials открывается');
await I.onInventoryComponent(it('mt:pick:0', { isStringSelectMenu: () => true, values: ['stick'] }));
v = last(); v.components.map((c) => c.toJSON());
const b10 = buttons(v).find((b) => b.custom_id.startsWith('mt:buy:stick:10:'));
ok(b10 && v.components.length === 5, `товар: кнопки ×1, ×5, ×10 («${b10?.label}»)`);
let c0 = wallet(U).coins;
await I.onInventoryComponent(it(b10.custom_id));
ok(n('stick') === 10 && c0 - wallet(U).coins === I.materialPrice(CATALOG.stick) * 10, `куплено 10 палок за ${c0 - wallet(U).coins}`);

// докупить недостающее и собрать
const idx = RECIPES.findIndex((r) => r.out === 'net'), r = RECIPES[idx];
await I.onInventoryComponent(it('craft:pick:0', { isStringSelectMenu: () => true, values: [String(idx)] }));
const miss = buttons(last()).find((b) => b.custom_id.startsWith('mt:miss:'));
ok(miss && JSON.stringify(I.missingFor(U, r)) === '{"rope":3}', `на верстаке: «${miss?.label}» — палка уже есть, не хватает только верёвок`);
await I.onInventoryComponent(it(miss.custom_id));
ok(!Object.keys(I.missingFor(U, r)).length, 'докупил — всё есть');
await I.onInventoryComponent(it(`craft:do:${idx}`));
ok(n('net') === 1 && n('rope') === 0 && n('stick') === 9, 'сеть собрана, материалы списаны');
c0 = wallet(U).coins;
ok(/Всё нужное/.test(I.buyMaterials(U, {}).error || ''), 'повторное нажатие — ничего лишнего не покупает');

// защита
hooks.shopPriceMult = () => 2;
await I.onInventoryComponent(it(b10.custom_id));
ok(/Цена изменилась/.test(last().content) && wallet(U).coins === c0, 'цена выросла после открытия окна — деньги не списаны');
hooks.shopPriceMult = () => 1;
ok(I.buyMaterials(U, { box_mystic: 1 }).error && I.buyMaterials(U, { stick: -5 }).error && I.buyMaterials(U, { stick: 1.5 }).error && wallet(U).coins === c0, 'чужой товар и неверное количество — отказ');
addCoins(U, 10 - wallet(U).coins, 'тест');
ok(/Не хватает/.test(I.buyMaterials(U, { diamond: 1 }).error || '') && n('diamond') === 0 && wallet(U).coins === 10, 'не хватает монет — отказ, ничего не списано');
v = await cmd('lavka');
ok(buttons(v).some((b) => b.custom_id === 'mt:open'), 'из лавки есть кнопка в магазин материалов');
v = await cmd('craft');
ok(buttons(v).some((b) => b.custom_id === 'mt:open'), 'с верстака есть кнопка в магазин материалов');
hooks.shopPriceMult = real;
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
