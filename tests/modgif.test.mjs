// Гифки модерации: все варианты и стили собираются
// Запуск: npm test (на копии базы, без ИИ)
const M = await import(new URL('../src/modgifs.js', import.meta.url).href);
const { STYLES } = await import(new URL('../src/modgif/styles.js', import.meta.url).href);
let bad = 0, n = 0, maxMs = 0, maxKb = 0, maxCol = 0, totalMs = 0;
const colors = (frames) => { const s = new Set(); for (const f of frames) { const b = f.buf; for (let p = 0; p < b.length; p += 4) s.add((b[p] << 16) | (b[p + 1] << 8) | b[p + 2]); } return s.size; };
const check = (kind, variant, style, opts = {}) => {
  try {
    const t0 = Date.now();
    const g = M.renderModGif(kind, { variant, style, sub: ['ЗА СЛОВО: БАНДЕРА', 'НА 10-Й РАЗ - БАН'], k: 7, max: 10, ...opts });
    const ms = Date.now() - t0;
    const col = colors(M.modGifFrames(kind, { variant, style, sub: ['ЗА СЛОВО: БАНДЕРА', 'НА 10-Й РАЗ - БАН'], ...opts }));
    n++; totalMs += ms; maxMs = Math.max(maxMs, ms); maxKb = Math.max(maxKb, g.buf.length / 1024); maxCol = Math.max(maxCol, col);
    if (col > 255) { bad++; console.log(`✗ ${kind}/${variant}/${style}: ${col} цветов (>255)`); }
    if (g.buf.subarray(0, 6).toString() !== 'GIF89a') { bad++; console.log(`✗ ${kind}/${variant}/${style}: не GIF`); }
  } catch (e) { bad++; console.log(`✗ ${kind}/${variant}/${style}: ${e.stack.split('\n').slice(0, 3).join(' | ')}`); }
};
const cat = M.modGifCatalog();
console.log('каталог:', cat.total);
for (const k of cat.kinds) for (const v of k.variants) for (const st of ['classic', 'disco', 'winter']) check(k.id, v.id, st);
for (const st of STYLES) for (const k of cat.kinds) check(k.id, k.variants[(STYLES.indexOf(st) + 3) % k.variants.length].id, st.id);
// крайние значения счётчика и владелец
for (const k of [0, 1, 9, 10]) check('banwarn', 'hearts', 'classic', { k });
check('banwarn', 'bomb', 'gold', { mood: 'thinking', title: 'ТЫ ВЛАДЕЛЕЦ :)' });
console.log(`собрано ${n}: макс ${maxMs} мс (в среднем ${Math.round(totalMs / n)}), макс ${maxKb.toFixed(0)} КБ, макс цветов ${maxCol}`);
console.log(bad ? `${bad} ОШИБОК` : 'всё ок');
process.exit(bad ? 1 : 0);
