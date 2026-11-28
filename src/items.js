/**
 * Предметы и рюкзак: улов с рыбалки и купоны-аксессуары (их можно надеть на Клода, продать или выставить на рынок).
 * Таблица inv — у каждого предмета свой id, чтобы его можно было передать другому человеку через рынок.
 */
import { db } from './db.js';
import { Raster } from './pixel.js';
import { ACCESSORIES } from './sprites.js';
import { CATALOG, iconCanvas } from './catalog.js';

db.exec(`
CREATE TABLE IF NOT EXISTS inv (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, item TEXT, meta TEXT, ts INTEGER);
CREATE INDEX IF NOT EXISTS idx_inv_user ON inv(user_id);
CREATE TABLE IF NOT EXISTS fish_seen (user_id TEXT, item TEXT, n INTEGER DEFAULT 0, best REAL DEFAULT 0, first_ts INTEGER, PRIMARY KEY (user_id, item));
`);

export const RARITY = {
  junk: { ru: 'мусор', color: '#8a8178', em: '🗑️' },
  common: { ru: 'обычная', color: '#c9c1b6', em: '⚪' },
  uncommon: { ru: 'необычная', color: '#5ed38a', em: '🟢' },
  rare: { ru: 'редкая', color: '#62a8ff', em: '🔵' },
  epic: { ru: 'эпическая', color: '#a77bff', em: '🟣' },
  legendary: { ru: 'легендарная', color: '#ffd34d', em: '🟡' },
  mythic: { ru: 'мифическая', color: '#ff4fd8', em: '💠' },
};

// Рыба рисуется по общему шаблону, у каждой — свои цвета (b — тело, d — тёмный контур, s — брюхо, t — хвост)
const FISH_SHAPE = [
  '......dd.......',
  '....dddddd...tt',
  '..ddbbbbbbd.ttt',
  '.dbkwbbbbbbdtt.',
  'dbbbbbbbbbbbtt.',
  '.dsssssssssdtt.',
  '..ddsssssdd.ttt',
  '....dddddd...tt',
  '......dd.......',
];
const LONG_SHAPE = [ // угорь / щука — длинные
  '.....................',
  '..dddddddddddddd...tt',
  '.dkwbbbbbbbbbbbbddttt',
  'dbbbbbbbbbbbbbbbbbtt.',
  '.dssssssssssssssddttt',
  '..dddddddddddddd...tt',
];
const JUNK_ART = {
  boot: { rows: ['..kkkk......', '..kbbk......', '..kbbk......', '..kbbk......', '..kbbbkkkk..', '..kbbbbbbbk.', '..kkkkkkkkk.'], map: { k: '#2a1e17', b: '#6b4a32' } },
  can: { rows: ['.kkkkk.', 'kgggggk', 'krrrrrk', 'kwwwwwk', 'krrrrrk', 'kgggggk', '.kkkkk.'], map: { k: '#2a2a30', g: '#9aa0a6', r: '#d93a3a', w: '#f4f4f4' } },
  weed: { rows: ['..g..g..', '.g..g...', '..g..g..', '.g..g...', '..g.g...', '...gg...', '...g....'], map: { g: '#3f8f4a' } },
  chest: { rows: ['.kkkkkkkk.', 'kbbbbbbbbk', 'kbyyyyyybk', 'kkkkyykkkk', 'kbbbyybbbk', 'kbbbbbbbbk', 'kkkkkkkkkk'], map: { k: '#2a1e17', b: '#8e4a33', y: '#ffd34d' } },
};

// w — вес при забросе (сумма не обязана быть 100), price — цена продаже Клоду, kg — вес рыбы для красоты
export const FISH = [
  { id: 'boot', ru: 'Старый ботинок', em: '🥾', rarity: 'junk', w: 9, price: 1, junk: 'boot' },
  { id: 'can', ru: 'Банка из-под газировки', em: '🥫', rarity: 'junk', w: 7, price: 2, junk: 'can' },
  { id: 'weed', ru: 'Водоросли', em: '🌿', rarity: 'junk', w: 7, price: 1, junk: 'weed' },
  { id: 'crucian', ru: 'Карась', em: '🐟', rarity: 'common', w: 15, price: 5, kg: [0.2, 0.8], col: { b: '#c9a24a', d: '#6b5320', s: '#e8d39a', t: '#a8842e' } },
  { id: 'roach', ru: 'Плотва', em: '🐟', rarity: 'common', w: 13, price: 5, kg: [0.1, 0.5], col: { b: '#b8c4cc', d: '#55626b', s: '#eef2f4', t: '#d9534f' } },
  { id: 'perch', ru: 'Окунь', em: '🐟', rarity: 'common', w: 12, price: 7, kg: [0.2, 1.2], col: { b: '#7fae4a', d: '#2f4a1a', s: '#e8e0a0', t: '#e5732e' } },
  { id: 'ruffe', ru: 'Ёрш', em: '🐟', rarity: 'common', w: 9, price: 6, kg: [0.05, 0.2], col: { b: '#9a8a5a', d: '#433a20', s: '#d8cc9c', t: '#7a6a3a' } },
  { id: 'pike', ru: 'Щука', em: '🐊', rarity: 'uncommon', w: 6, price: 12, kg: [1, 8], long: true, col: { b: '#5f8a3a', d: '#26391a', s: '#d9e0b0', t: '#8a6a2a' } },
  { id: 'zander', ru: 'Судак', em: '🐟', rarity: 'uncommon', w: 5, price: 14, kg: [1, 6], col: { b: '#8f9aa0', d: '#3a4247', s: '#e4e8ea', t: '#6a7478' } },
  { id: 'trout', ru: 'Форель', em: '🐟', rarity: 'uncommon', w: 4.5, price: 16, kg: [0.5, 4], col: { b: '#7ab0c8', d: '#2e4a5a', s: '#ff9fb0', t: '#5a8aa0' } },
  { id: 'catfish', ru: 'Сом', em: '🐋', rarity: 'rare', w: 2.4, price: 35, kg: [5, 60], col: { b: '#4a4a3a', d: '#1d1d16', s: '#a8a890', t: '#3a3a2c' } },
  { id: 'salmon', ru: 'Лосось', em: '🍣', rarity: 'rare', w: 2.4, price: 32, kg: [2, 15], col: { b: '#d77a6a', d: '#5a2a24', s: '#f6c0b0', t: '#b85a4a' } },
  { id: 'eel', ru: 'Угорь', em: '🐍', rarity: 'rare', w: 1.8, price: 40, kg: [0.5, 4], long: true, col: { b: '#3a5a4a', d: '#16261e', s: '#c8d8a0', t: '#2a4a3a' } },
  { id: 'sturgeon', ru: 'Осётр', em: '🦈', rarity: 'epic', w: 0.7, price: 110, kg: [10, 120], long: true, col: { b: '#6a7a8a', d: '#262e36', s: '#d8dde2', t: '#4a5a6a' } },
  { id: 'puffer', ru: 'Рыба-фугу', em: '🐡', rarity: 'epic', w: 0.7, price: 95, kg: [0.3, 2], col: { b: '#e8c84a', d: '#6a5a1a', s: '#fff2c0', t: '#c8a82a' } },
  { id: 'goldfish', ru: 'Золотая рыбка', em: '✨', rarity: 'legendary', w: 0.2, price: 400, kg: [0.1, 0.3], col: { b: '#ffd34d', d: '#9a7110', s: '#fff2b0', t: '#ff9f43' } },
  { id: 'claudefish', ru: 'Клод-рыба', em: '🟧', rarity: 'legendary', w: 0.12, price: 650, kg: [1, 3], col: { b: '#d97757', d: '#5a2a1a', s: '#f0b090', t: '#b85d40' } },
  { id: 'chest', ru: 'Сундук с аксессуаром', em: '🧰', rarity: 'epic', w: 1.1, price: 0, junk: 'chest', chest: true },
];
for (const f of FISH) f.cat = 'fish';
export const FISH_BY_ID = Object.fromEntries(FISH.map((f) => [f.id, f]));

/** Описание любого предмета по коду: рыба 'perch' или купон 'voucher:crown' */
export function itemDef(item) {
  if (item.startsWith('voucher:')) {
    const key = item.slice(8);
    const a = ACCESSORIES[key];
    if (!a) return null;
    return { id: item, ru: `Купон: ${a.ru}`, em: a.emoji, rarity: 'epic', price: 60, voucher: key, cat: 'voucher', desc: 'Можно надеть на Клода на 24 часа' };
  }
  return FISH_BY_ID[item] || CATALOG[item] || null;
}

/* ---------- рюкзак ---------- */
export const addItem = (userId, item, meta = {}) => db.prepare('INSERT INTO inv (user_id, item, meta, ts) VALUES (?,?,?,?)').run(userId, item, JSON.stringify(meta), Date.now()).lastInsertRowid;
export const userItems = (userId) => db.prepare('SELECT * FROM inv WHERE user_id = ? ORDER BY ts DESC').all(userId).map((r) => ({ ...r, meta: JSON.parse(r.meta || '{}'), def: itemDef(r.item) })).filter((r) => r.def);
export const getItem = (id) => { const r = db.prepare('SELECT * FROM inv WHERE id = ?').get(id); return r ? { ...r, meta: JSON.parse(r.meta || '{}'), def: itemDef(r.item) } : null; };
export const removeItem = (id) => db.prepare('DELETE FROM inv WHERE id = ?').run(id).changes > 0;
export const moveItem = (id, toUser) => db.prepare('UPDATE inv SET user_id = ?, ts = ? WHERE id = ?').run(toUser, Date.now(), id);
/** Цена предмета у Клода (вес рыбы чуть влияет: крупная — дороже) */
export function itemValue(row) {
  const d = row.def || itemDef(row.item);
  if (!d) return 0;
  if (d.kg && row.meta?.kg) {
    const [a, b] = d.kg;
    const t = Math.max(0, Math.min(1, (row.meta.kg - a) / (b - a)));
    return Math.max(1, Math.round(d.price * (0.8 + 0.4 * t)));
  }
  return d.price;
}

/* ---------- коллекция ---------- */
export function noteCatch(userId, item, kg = 0) {
  db.prepare(`INSERT INTO fish_seen (user_id, item, n, best, first_ts) VALUES (?,?,1,?,?)
    ON CONFLICT(user_id, item) DO UPDATE SET n = n + 1, best = MAX(best, excluded.best)`).run(userId, item, kg, Date.now());
}
export const seenBy = (userId) => db.prepare('SELECT * FROM fish_seen WHERE user_id = ?').all(userId);

/* ---------- картинки ---------- */
/** Холст предмета: { w, h, get(x,y) } — для Raster.sprite */
export function itemCanvas(item, { silhouette = false } = {}) {
  const d = itemDef(item);
  if (d?.icon) return iconCanvas(d, { silhouette });
  let rows, map;
  if (d?.voucher) {
    rows = ['kkkkkkkkkkkk', 'kyyyyyyyyyyk', 'kyooooooooyk', 'kyoyyyyyyoyk', 'kyoyyyyyyoyk', 'kyooooooooyk', 'kyyyyyyyyyyk', 'kkkkkkkkkkkk'];
    map = { k: '#5a3a10', y: '#ffd34d', o: '#d97757' };
  } else if (d?.junk) ({ rows, map } = JUNK_ART[d.junk]);
  else {
    rows = d?.long ? LONG_SHAPE : FISH_SHAPE;
    map = { ...(d?.col || {}), k: '#111111', w: '#ffffff' };
  }
  const h = rows.length, w = Math.max(...rows.map((r) => r.length));
  return {
    w, h,
    get: (x, y) => {
      const ch = rows[y]?.[x];
      if (!ch || ch === '.' || !map[ch]) return null;
      return silhouette ? '#2b241e' : map[ch];
    },
  };
}

/** Карточка улова */
export function renderCatch(row, { name = '' } = {}) {
  const r = new Raster(340, 230, '#17130f');
  drawCatch(r, row, 0, 340, name);
  return r.png();
}
/** Две рыбы за один заброс (двойной крючок) — на одной картинке рядом */
export function renderCatches(rows, { name = '' } = {}) {
  if (rows.length === 1) return renderCatch(rows[0], { name });
  const W = 300, r = new Raster(W * rows.length, 230, '#17130f');
  rows.forEach((row, i) => drawCatch(r, row, i * W, W, name));
  r.rect(W - 2, 20, 4, 110, '#ffd34d'); // леска между ними
  r.rect(W - 17, 58, 34, 24, '#17130f'); r.frame(W - 17, 58, 34, 24, 2, '#ffd34d');
  r.text('X2', W + 1, 63, { k: 2, color: '#ffd34d', align: 'center' });
  return r.png();
}
function drawCatch(r, row, X, W, name) {
  const d = row.def || itemDef(row.item);
  const R = RARITY[d.rarity];
  const H = 230;
  // вода полосами
  const water = ['#123247', '#143a52', '#17425d', '#1a4a68', '#1d5273'];
  water.forEach((c, i) => r.rect(X + 6, 6 + i * 26, W - 12, 26, c));
  for (let i = 0; i < 14; i++) r.rect(X + 12 + ((i * 53) % (W - 30)), 12 + ((i * 37) % 120), 6, 2, '#2c6d95');
  r.frame(X + 6, 6, W - 12, H - 12, 3, R.color);
  const c = itemCanvas(row.item);
  const k = Math.max(3, Math.min(9, Math.floor(Math.min((W - 60) / c.w, 100 / c.h))));
  r.sprite(c, X + Math.round((W - c.w * k) / 2), 16 + Math.round((110 - c.h * k) / 2), k);
  r.rect(X + 6, 138, W - 12, H - 144, '#26201a');
  r.text(d.ru, X + W / 2, 148, { k: 2, color: R.color, align: 'center' });
  r.text(R.ru, X + W / 2, 170, { k: 1, color: '#a99d8f', align: 'center' });
  const kg = row.meta?.kg ? `${String(row.meta.kg).replace('.', ',')} КГ - ` : '';
  r.text(`${kg}${d.chest ? 'ВНУТРИ АКСЕССУАР' : `ЦЕНА ${itemValue(row)}`}`, X + W / 2, 184, { k: 2, color: '#f3ebe1', align: 'center' });
  if (name) r.text(name, X + W / 2, 206, { k: 1, color: '#a99d8f', align: 'center' });
}

/** Коллекция: все виды, пойманные — в цвете, остальные — силуэтом */
export function renderCollection(userId, name = '') {
  const seen = new Map(seenBy(userId).map((s) => [s.item, s]));
  const list = FISH.filter((f) => !f.chest);
  const cols = 4, cw = 120, chh = 92, pad = 12;
  const W = cols * cw + pad * 2, H = Math.ceil(list.length / cols) * chh + 70;
  const r = new Raster(W, H, '#17130f');
  r.text(`КОЛЛЕКЦИЯ ${name}`.trim(), W / 2, 14, { k: 2, color: '#ffd34d', align: 'center' });
  r.text(`${list.filter((f) => seen.has(f.id)).length} / ${list.length}`, W / 2, 36, { k: 2, color: '#a99d8f', align: 'center' });
  list.forEach((f, i) => {
    const x = pad + (i % cols) * cw, y = 60 + Math.floor(i / cols) * chh;
    const s = seen.get(f.id);
    r.rect(x + 3, y + 3, cw - 6, chh - 6, s ? '#26201a' : '#1d1814');
    r.frame(x + 3, y + 3, cw - 6, chh - 6, 2, s ? RARITY[f.rarity].color : '#2b241e');
    const c = itemCanvas(f.id, { silhouette: !s });
    const k = Math.max(2, Math.min(4, Math.floor(Math.min((cw - 20) / c.w, 48 / c.h))));
    r.sprite(c, x + Math.round((cw - c.w * k) / 2), y + 10 + Math.round((48 - c.h * k) / 2), k);
    r.text(s ? f.ru : '???', x + cw / 2, y + 64, { k: 1, color: s ? '#f3ebe1' : '#5a5048', align: 'center' });
    if (s) r.text(`X${s.n}`, x + cw / 2, y + 76, { k: 1, color: '#a99d8f', align: 'center' });
  });
  return r.png();
}
