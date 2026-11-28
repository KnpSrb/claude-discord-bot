/**
 * Каталог предметов инвентаря (кроме рыбы и купонов — они в items.js).
 * У каждого предмета: категория, редкость, цена у Клода, пиксельная иконка (шаблон + 3 цвета),
 * откуда берётся (dig / drop / shop — веса) и что делает (use).
 */

/* ---------- иконки: шаблоны. k — контур (темнее основного), a — основной, b — второй, c — акцент, w — блик ---------- */
export const ICONS = {
  gem: ['...kkkk...', '..kwaaak..', '.kwaaaaak.', 'kaaaaaaabk', '.kaaaaabk.', '..kaaabk..', '...kabk...', '....kk....'],
  ore: ['...kkkk....', '..kbbbbkk..', '.kbcbbbbbk.', 'kbbbbbcbbbk', 'kbbcbbbbbbk', 'kbbbbbbcbbk', '.kkbbcbbkk.', '...kkkkk...'],
  ingot: ['...kkkkkkk.', '..kwaaaaak.', '.kaaaaaaabk', 'kkkkkkkkbbk', 'kaaaaaaakbk', 'kbbbbbbbkk.', 'kkkkkkkkk..'],
  coin: ['..kkkk..', '.kaaaak.', 'kawccaak', 'kacaacak', 'kacaacak', 'kaaccaak', '.kaaaak.', '..kkkk..'],
  bottle: ['...kk...', '...bb...', '..kbbk..', '..kwak..', '.kaaaak.', 'kawaaaak', 'kaaacaak', 'kaaaaaak', '.kaaaak.', '..kkkk..'],
  box: ['.kkkkkkkkkk.', 'kaaaaaaaaaak', 'kawaaaaaaaak', 'kkkkkcckkkkk', 'kbbbbccbbbbk', 'kbbbbbbbbbbk', 'kbbbbbbbbbbk', 'kkkkkkkkkkkk'],
  card: ['kkkkkkkk', 'kwwwwwwk', 'kwaaaawk', 'kwabbawk', 'kwabbawk', 'kwaaaawk', 'kwwccwwk', 'kwwwwwwk', 'kkkkkkkk'],
  fruit: ['....c...', '...c....', '.kkkkkk.', 'kawaaaak', 'kwaaaaak', 'kaaaaaak', 'kaaaaabk', '.kaaabk.', '..kkkk..'],
  loaf: ['..kkkkkk..', '.kaaaaaak.', 'kawbawbaak', 'kaaaaaaaak', 'kbbbbbbbbk', '.kkkkkkkk.'],
  cup: ['.c..c...', '..c..c..', 'kkkkkk..', 'kaaaakkk', 'kbbbbk.k', 'kbbbbk.k', 'kbbbbkkk', 'kbbbbk..', '.kkkk...'],
  flower: ['..a.a..', '.aacaa.', '..aaa..', '...b...', '.b.b...', '..bbb..', '...b...', '...b...'],
  stick: ['kk......', 'kak.....', '.kak....', '..kak...', '...kak..', '....kak.', '.....kak', '......kk'],
  bone: ['kk....', 'kak...', '.kak..', '..kak.', '...kak', '....kk'].map((r) => r.padEnd(8, '.')),
  pick: ['.kkkkkk.', 'kaaaaaak', 'k.kbbk.k', '...kbk..', '...kbk..', '...kbk..', '...kbk..', '...kkk..'],
  rod: ['.......kk', '......kbk', '.....kbk.', '....kbk.c', '...kbk..c', '..kbk...c', '.kak....c', 'kak.....a', 'kk.......'],
  trophy: ['kkkkkkkkkk', 'kaawaaaaak', 'kaawaaaaak', '.kaaaaaak.', '..kaaaak..', '...kaak...', '...kbbk...', '..kbbbbk..', '.kkkkkkkk.'],
  key: ['.kkk......', 'kawak.....', 'kaaakkkkkk', 'kaaaaaaaak', '.kkkkakkak', '.....k..k.'],
  scroll: ['.kkkkkkk.', 'kaaaaaaak', 'kabbbbbak', 'kaaaaaaak', 'kabbbbaak', 'kaaaaaaak', 'kabbbcbak', 'kkkkkkkkk'],
  heart: ['.kk...kk.', 'kwak.kaak', 'kaaakaaak', 'kaaaaaaak', '.kaaaaak.', '..kaaak..', '...kak...', '....k....'],
  star: ['....k....', '...kak...', 'kkkkaakkk', 'kaawaaaak', '.kaaaaak.', '..kaaak..', '.kaakaak.', 'kakk.kkak', 'kk.....kk'],
  plant: ['..c.c.c..', '.ccccccc.', '..ccccc..', '...c.c...', '.kkkkkkk.', '.kaaaaak.', '..kaaak..', '..kkkkk..'],
  gadget: ['kkkkkkk', 'kbbbbbk', 'kbcccbk', 'kbcwcbk', 'kbcccbk', 'kbbbbbk', 'kbbabbk', 'kkkkkkk'],
  ring: ['...kck...', '..kcwck..', '...kck...', '.kkkkkkk.', 'ka.....ak', 'ka.....ak', 'ka.....ak', '.kaaaaak.', '..kkkkk..'],
  ball: ['..kkkk..', '.kwaaak.', 'kwaaaaak', 'kaaabaak', 'kaabaaak', 'kaaaaabk', '.kaaabk.', '..kkkk..'],
  shell: ['..kkkkk..', '.kaaaaak.', 'kaakkkaak', 'kakaaakak', 'kakakaaak', 'kaakkaaak', '.kaaaaak.', '..kkkkk..'],
  giftbox: ['..c...c..', '...c.c...', 'kkkkckkkk', 'kaaacaaak', 'kccccccck', 'kaaacaaak', 'kaaacaaak', 'kkkkkkkkk'],
  plank: ['kkkkkkkkkkk', 'kaaaaaaaaak', 'kabbbaaabbk', 'kaaaaaaaaak', 'kkkkkkkkkkk'],
  gear: ['.k.kk.k.', 'kakaakak', '.kaaaak.', 'kaakkaak', 'kaakkaak', '.kaaaak.', 'kakaakak', '.k.kk.k.'],
  lamp: ['...kk...', '..kaak..', '..kwak..', '.kaaaak.', '.kacaak.', '.kaaaak.', '..kbbk..', '.kbbbbk.', '.kkkkkk.'],
  duck: ['...kkk....', '..kaaak...', '..kawakcc.', '...kaakk..', 'kk.kaaak..', 'kakaaaaak.', '.kaaaaaak.', '..kkkkkk..'],
  bowl: ['.c..c..c.', '..c..c...', 'kkkkkkkkk', 'kbbbbbbbk', 'kaaaaaaak', '.kaaaaak.', '..kkkkk..'],
  hat: ['...kkkk...', '..kaaaak..', '..kaaaak..', '..kbbbbk..', 'kkkaaaakkk', 'kaaaaaaaak', 'kkkkkkkkkk'],
};

const darken = (hex, f = 0.45) => {
  const n = parseInt(hex.slice(1), 16);
  const ch = (s) => Math.round(((n >> s) & 255) * f);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
};
/** Холст иконки для Raster.sprite */
export function iconCanvas(def, { silhouette = false } = {}) {
  const rows = ICONS[def.icon] || ICONS.ball;
  const [a, b = a, c = '#ffffff'] = def.pal || ['#c9c1b6'];
  const map = { k: darken(a), a, b, c, w: '#fffbe8' };
  const h = rows.length, w = Math.max(...rows.map((r) => r.length));
  return { w, h, get: (x, y) => { const ch = rows[y]?.[x]; if (!ch || ch === '.' || !map[ch]) return null; return silhouette ? '#2b241e' : map[ch]; } };
}

/* ---------- категории ---------- */
export const CATS = {
  mat: { ru: 'Материалы', em: '🧱' },
  ore: { ru: 'Руда и камни', em: '⛏️' },
  gem: { ru: 'Самоцветы', em: '💎' },
  art: { ru: 'Находки', em: '🏺' },
  food: { ru: 'Еда', em: '🍔' },
  potion: { ru: 'Зелья', em: '🧪' },
  box: { ru: 'Сундуки', em: '📦' },
  card: { ru: 'Карточки', em: '🃏' },
  gift: { ru: 'Подарки', em: '🎁' },
  tool: { ru: 'Инструменты', em: '🛠️' },
  decor: { ru: 'Декор и трофеи', em: '🏆' },
  fish: { ru: 'Рыба', em: '🐟' },
  voucher: { ru: 'Купоны', em: '🎩' },
  treasure: { ru: 'Сокровища', em: '💠' },
};

/*
 * Поля: [id, ru, em, rarity, price, icon, pal, extra]
 *  extra.dig / extra.drop — вес в шахтёрском кейсе и кейсе кладоискателя / в случайных находках в чате
 *  extra.use — действие: {xp}, {buff, min}, {charge}, {open}, …
 *  extra.shop — продаётся в лавке Клода
 */
const C = 'common', U = 'uncommon', R = 'rare', E = 'epic', L = 'legendary', J = 'junk';
const RAW = {
  mat: [
    ['stick', 'Палка', '🪵', C, 2, 'stick', ['#8e5a33'], { dig: 10, drop: 8 }],
    ['rope', 'Верёвка', '🪢', C, 4, 'ball', ['#c9a46a', '#8e6a3a'], { drop: 3 }],
    ['plank', 'Доска', '🪵', C, 5, 'plank', ['#b8834a', '#8e5a33'], {}],
    ['nail', 'Гвоздь', '🔩', C, 2, 'stick', ['#9aa0a6'], { dig: 6, drop: 4 }],
    ['cloth', 'Ткань', '🧵', C, 4, 'plank', ['#a77bff', '#7a52d0'], { drop: 3 }],
    ['string', 'Леска', '🧶', C, 3, 'ball', ['#e8e4dc', '#b8b0a4'], { drop: 5 }],
    ['tape', 'Изолента', '🎞️', C, 3, 'ball', ['#3a6ad9', '#1d3a8a'], { drop: 3 }],
    ['glass', 'Стекло', '🔷', U, 7, 'gem', ['#bfe6ff', '#8ac6f0'], {}],
    ['spring', 'Пружина', '🌀', U, 6, 'shell', ['#9aa0a6'], { dig: 3, drop: 2 }],
    ['gear', 'Шестерёнка', '⚙️', U, 8, 'gear', ['#9aa0a6'], { dig: 3, drop: 2 }],
    ['battery', 'Батарейка', '🔋', U, 9, 'gadget', ['#ffd34d', '#2a2a30', '#5ed38a'], { dig: 2, drop: 2 }],
    ['leather', 'Кожа', '🟫', U, 7, 'plank', ['#8e5a33', '#6b4226'], { drop: 2 }],
    ['feather', 'Перо', '🪶', U, 6, 'stick', ['#f4f4f4'], { drop: 3 }],
    ['slime', 'Слизь', '🟢', U, 6, 'ball', ['#5ed38a', '#2f9a5a'], { dig: 4, drop: 2 }],
    ['stardust', 'Звёздная пыль', '✨', E, 60, 'star', ['#c9b6ff', '#a77bff'], { dig: 0.3, drop: 0.2 }],
    ['snowflake', 'Снежинка', '❄️', U, 6, 'star', ['#e0f4ff', '#a8d8f0'], { season: 'newyear', drop: 4 }],
  ],
  ore: [
    ['stone', 'Камень', '🪨', J, 1, 'ore', ['#8a8178', '#8a8178', '#6f665d'], { dig: 22 }],
    ['clay', 'Глина', '🟤', C, 2, 'ore', ['#b0704a', '#b0704a', '#8e5a33'], { dig: 10 }],
    ['coal', 'Уголь', '⚫', C, 3, 'ore', ['#3a3a40', '#4a4a50', '#1d1d22'], { dig: 14 }],
    ['copper', 'Медная руда', '🟠', C, 5, 'ore', ['#8a8178', '#8a8178', '#e5732e'], { dig: 10 }],
    ['iron', 'Железная руда', '🔘', U, 8, 'ore', ['#8a8178', '#8a8178', '#d8c8b8'], { dig: 7 }],
    ['silver', 'Серебряная руда', '⚪', U, 14, 'ore', ['#8a8178', '#8a8178', '#eef2f4'], { dig: 3.5 }],
    ['gold_ore', 'Золотая руда', '🟡', R, 25, 'ore', ['#8a8178', '#8a8178', '#ffd34d'], { dig: 2 }],
    ['iron_ingot', 'Железный слиток', '🧱', U, 30, 'ingot', ['#c8ccd0', '#8a9096'], {}],
    ['gold_ingot', 'Золотой слиток', '🥇', R, 85, 'ingot', ['#ffd34d', '#c89a20'], {}],
    ['obsidian', 'Обсидиан', '⬛', R, 30, 'gem', ['#4a2a6a', '#2a1440'], { dig: 1.4 }],
    ['meteorite', 'Метеорит', '☄️', E, 140, 'ore', ['#3a2a2a', '#3a2a2a', '#ff6a2e'], { dig: 0.3 }],
    ['glowstone', 'Светящийся камень', '☢️', E, 120, 'ore', ['#2a3a2a', '#2a3a2a', '#7dff8a'], { dig: 0.35 }],
  ],
  gem: [
    ['quartz', 'Кварц', '🤍', C, 8, 'gem', ['#f4f0ff', '#d0c8e8'], { dig: 5 }],
    ['amber', 'Янтарь', '🟧', U, 20, 'gem', ['#ffb03a', '#d07a10'], { dig: 2 }],
    ['amethyst', 'Аметист', '💜', U, 18, 'gem', ['#a77bff', '#7a52d0'], { dig: 2.2 }],
    ['topaz', 'Топаз', '💛', U, 20, 'gem', ['#ffd34d', '#e0a820'], { dig: 2 }],
    ['emerald', 'Изумруд', '💚', R, 45, 'gem', ['#3fcf6a', '#1f8f44'], { dig: 0.9 }],
    ['sapphire', 'Сапфир', '💙', R, 50, 'gem', ['#3a6ad9', '#1d3a8a'], { dig: 0.8 }],
    ['ruby', 'Рубин', '❤️', R, 55, 'gem', ['#e5484d', '#9a1a20'], { dig: 0.75 }],
    ['opal', 'Опал', '🤍', E, 110, 'gem', ['#e0f0ff', '#ffb0e0'], { dig: 0.25 }],
    ['diamond', 'Алмаз', '💎', E, 160, 'gem', ['#bff4ff', '#7ad8f0'], { dig: 0.18 }],
    ['pixelgem', 'Пиксельный кристалл', '🔶', L, 500, 'gem', ['#d97757', '#ff9f43'], { dig: 0.03 }],
  ],
  art: [
    ['shard', 'Черепок', '🏺', J, 1, 'shell', ['#b0704a'], { dig: 8 }],
    ['bottlecap', 'Крышка от бутылки', '⭕', J, 1, 'coin', ['#d93a3a', '#d93a3a', '#f4f4f4'], { dig: 6, drop: 4 }],
    ['shell', 'Ракушка', '🐚', C, 4, 'shell', ['#f6d0c0', '#e0a890'], { dig: 4 }],
    ['oldcoin', 'Старинная монета', '🪙', U, 15, 'coin', ['#c8833a', '#c8833a', '#8e5a20'], { dig: 3 }],
    ['arrowhead', 'Наконечник стрелы', '🏹', U, 12, 'gem', ['#6f665d', '#4a4440'], { dig: 2.5 }],
    ['cassette', 'Кассета', '📼', U, 10, 'gadget', ['#2a2a30', '#2a2a30', '#d93a3a'], { dig: 2, drop: 1 }],
    ['floppy', 'Дискета', '💾', U, 10, 'card', ['#3a6ad9', '#9aa0a6', '#f4f4f4'], { dig: 2, drop: 1 }],
    ['nokia', 'Кнопочный телефон', '📱', U, 18, 'gadget', ['#3a4a5a', '#3a4a5a', '#9ad86a'], { dig: 1.5 }],
    ['rusty_key', 'Ржавый ключ', '🗝️', U, 6, 'key', ['#a8603a'], { dig: 2 }],
    ['tsarcoin', 'Царский червонец', '🪙', R, 60, 'coin', ['#ffd34d', '#ffd34d', '#c89a20'], { dig: 0.6 }],
    ['vase', 'Древняя ваза', '🏺', R, 45, 'bottle', ['#d07a3a', '#8e4a20', '#2a1e17'], { dig: 0.7 }],
    ['ammonite', 'Аммонит', '🐚', R, 40, 'shell', ['#c8b090', '#8e7a5a'], { dig: 0.8 }],
    ['trilobite', 'Трилобит', '🪲', R, 50, 'shell', ['#8a7a6a', '#5a4a3a'], { dig: 0.6 }],
    ['treasure_map', 'Карта сокровищ', '🗺️', R, 20, 'scroll', ['#e8d39a', '#a8842e', '#d93a3a'], { dig: 0.8, use: { open: 'map' } }],
    ['gameboy', 'Старая консоль', '🎮', R, 70, 'gadget', ['#c9c1b6', '#c9c1b6', '#6a8a3a'], { dig: 0.4 }],
    ['dino_bone', 'Кость динозавра', '🦴', E, 130, 'bone', ['#f0e8d8'], { dig: 0.25 }],
    ['statuette', 'Золотая статуэтка', '🗿', E, 150, 'trophy', ['#ffd34d', '#8e5a20'], { dig: 0.2 }],
    ['amber_bug', 'Янтарь с комаром', '🦟', L, 450, 'gem', ['#ffb03a', '#2a1e17'], { dig: 0.03 }],
    ['ufo_part', 'Обломок НЛО', '🛸', L, 600, 'gear', ['#7dff8a', '#3a8a4a'], { dig: 0.02 }],
  ],
  food: [
    ['apple', 'Яблоко', '🍎', C, 3, 'fruit', ['#e5484d', '#9a1a20', '#3f8f4a'], { drop: 6, use: { xp: 5 } }],
    ['banana', 'Банан', '🍌', C, 3, 'fruit', ['#ffe066', '#d0a820', '#6b4a32'], { drop: 4, use: { xp: 5 } }],
    ['carrot', 'Морковка', '🥕', C, 2, 'fruit', ['#ff8c1a', '#c45f00', '#3f8f4a'], { dig: 2, drop: 3, use: { xp: 4 } }],
    ['bread', 'Хлеб', '🍞', C, 3, 'loaf', ['#d8a85a', '#b8834a'], { drop: 5, use: { xp: 5 }, shop: 1 }],
    ['cheese', 'Сыр', '🧀', C, 4, 'loaf', ['#ffd34d', '#e0a820'], { drop: 4, use: { xp: 6 } }],
    ['egg', 'Яйцо', '🥚', C, 3, 'ball', ['#f4efe4', '#e0d6c4', '#ffffff'], { drop: 3, use: { xp: 5 }, shop: 1, desc: 'Обычное куриное яйцо. Наверное.' }],
    ['cookie', 'Печенька', '🍪', C, 4, 'coin', ['#c8833a', '#c8833a', '#4a2a10'], { drop: 5, use: { xp: 6 }, shop: 1 }],
    ['tea', 'Чай', '🍵', C, 3, 'cup', ['#f4f4f4', '#8ab060', '#c9c1b6'], { drop: 4, use: { xp: 4 } }],
    ['coffee', 'Кофе', '☕', C, 5, 'cup', ['#f4f4f4', '#6b4226', '#c9c1b6'], { drop: 4, use: { xp: 4, buff: 'haste', min: 30 }, shop: 1 }],
    ['mandarin', 'Мандарин', '🍊', C, 3, 'fruit', ['#ff9f1a', '#d07a00', '#3f8f4a'], { season: 'newyear', drop: 6, use: { xp: 6 } }],
    ['candy', 'Конфета', '🍬', C, 3, 'ball', ['#ff7eb6', '#f4f4f4'], { season: 'halloween', drop: 6, use: { xp: 6 } }],
    ['icecream', 'Мороженое', '🍦', U, 7, 'cup', ['#ffe8f0', '#e8c8a0', '#ff7eb6'], { drop: 2, use: { xp: 10 } }],
    ['donut', 'Пончик', '🍩', U, 8, 'ball', ['#ff7eb6', '#c8833a'], { drop: 2, use: { xp: 12 } }],
    ['pizza', 'Пицца', '🍕', U, 10, 'loaf', ['#ffd34d', '#d93a3a'], { drop: 1.5, use: { xp: 15 } }],
    ['burger', 'Бургер', '🍔', U, 10, 'loaf', ['#d8a85a', '#6b4226'], { drop: 1.5, use: { xp: 15 } }],
    ['shawarma', 'Шаурма', '🌯', U, 9, 'loaf', ['#e8d39a', '#8e5a33'], { drop: 1.5, use: { xp: 14 } }],
    ['pelmeni', 'Пельмени', '🥟', U, 9, 'bowl', ['#f4f0e8', '#3a6ad9', '#e0e0e0'], { drop: 1.5, use: { xp: 14 } }],
    ['sushi', 'Суши', '🍣', U, 12, 'loaf', ['#f4f4f4', '#ff8c6a'], { drop: 1.2, use: { xp: 16 } }],
    ['ramen', 'Рамен', '🍜', U, 12, 'bowl', ['#ffd38a', '#d93a3a', '#e0e0e0'], { drop: 1.2, use: { xp: 16 } }],
    ['energy', 'Энергетик', '🥤', U, 12, 'bottle', ['#5ed38a', '#2a2a30', '#ffd34d'], { drop: 1, use: { xp: 5, reset: true }, shop: 1 }],
    ['pumpkin_pie', 'Тыквенный пирог', '🥧', U, 10, 'loaf', ['#ff8c1a', '#c8833a'], { season: 'halloween', drop: 2, use: { xp: 18 } }],
    ['borsch', 'Борщ', '🍲', R, 25, 'bowl', ['#c8243a', '#f4f4f4', '#f4f4f4'], { drop: 0.5, use: { xp: 35 } }],
    ['cake', 'Торт', '🎂', R, 30, 'loaf', ['#ffb0d0', '#f4f4f4'], { drop: 0.4, use: { xp: 40 } }],
    ['golden_apple', 'Золотое яблоко', '🍏', E, 140, 'fruit', ['#ffd34d', '#c89a20', '#3f8f4a'], { dig: 0.08, use: { xp: 250 } }],
  ],
  potion: [
    ['p_mystery', 'Странное зелье', '❓', U, 15, 'bottle', ['#8a6aff', '#c9c1b6', '#5ed38a'], { drop: 0.8, use: { mystery: true }, shop: 1 }],
    ['p_haste', 'Зелье скорости', '⚡', U, 25, 'bottle', ['#ffd34d', '#c9c1b6', '#f4f4f4'], { use: { buff: 'haste', min: 90 }, shop: 1 }],
    ['p_luck', 'Зелье удачи', '🍀', R, 40, 'bottle', ['#3fcf6a', '#c9c1b6', '#f4f4f4'], { use: { buff: 'luck', min: 60 }, shop: 1 }],
    ['p_greed', 'Зелье жадности', '💰', R, 45, 'bottle', ['#ffb03a', '#c9c1b6', '#ffd34d'], { use: { buff: 'greed', min: 60 }, shop: 1 }],
    ['p_wisdom', 'Зелье мудрости', '📘', R, 40, 'bottle', ['#3a6ad9', '#c9c1b6', '#bfe6ff'], { use: { xp: 120 }, shop: 1 }],
    ['p_magnet', 'Магнит находок', '🧲', R, 35, 'bottle', ['#d93a3a', '#c9c1b6', '#9aa0a6'], { use: { buff: 'magnet', min: 120 }, shop: 1 }],
    ['p_shield', 'Страховка казино', '🛡️', R, 50, 'bottle', ['#62a8ff', '#c9c1b6', '#f4f4f4'], { use: { charge: 'shield', n: 1 }, shop: 1 }],
    ['p_love', 'Любовное зелье', '💘', R, 40, 'bottle', ['#ff7eb6', '#c9c1b6', '#f4f4f4'], { use: { love: 0.05 } }],
    ['p_compass', 'Компас кладоискателя', '🧭', E, 80, 'coin', ['#c9c1b6', '#c9c1b6', '#d93a3a'], { use: { charge: 'compass', n: 1 } }],
    ['p_clover', 'Четырёхлистный клевер', '☘️', E, 90, 'flower', ['#3fcf6a', '#2f7a3a', '#9af0a0'], { dig: 0.1, use: { buff: 'luck', min: 180 } }],
  ],
  box: [
    ['box_wood', 'Деревянный ящик', '📦', C, 0, 'box', ['#b8834a', '#8e5a33', '#9aa0a6'], { dig: 1.2, drop: 1, use: { open: 'wood' }, shop: 1 }],
    ['gift_box', 'Подарочная коробка', '🎁', U, 0, 'giftbox', ['#e5484d', '#e5484d', '#ffd34d'], { drop: 0.6, use: { open: 'gift' }, shop: 1 }],
    ['pack_cards', 'Пак карточек', '🃏', U, 0, 'card', ['#d97757', '#ffd34d', '#2a2a30'], { drop: 0.8, use: { open: 'cards' }, shop: 1 }],
    ['bottle_msg', 'Бутылка с запиской', '🍾', U, 0, 'bottle', ['#7ab0a0', '#8e5a33', '#f4f4f4'], { use: { open: 'bottle' } }],
    ['box_iron', 'Железный сундук', '🧰', R, 0, 'box', ['#9aa0a6', '#5a6066', '#ffd34d'], { dig: 0.35, use: { open: 'iron' }, shop: 1 }],
    ['parcel', 'Посылка от Клода', '📮', R, 0, 'giftbox', ['#d97757', '#d97757', '#f4f4f4'], { use: { open: 'parcel' } }],
    ['capsule', 'Капсула времени', '⏳', E, 0, 'bottle', ['#c9c1b6', '#5a6066', '#62a8ff'], { dig: 0.15, use: { open: 'capsule' } }],
    ['box_gold', 'Золотой сундук', '💰', E, 0, 'box', ['#ffd34d', '#c89a20', '#e5484d'], { dig: 0.06, use: { open: 'gold' } }],
    ['box_mystic', 'Мистический кейс', '🔮', L, 0, 'box', ['#a77bff', '#4a2a6a', '#7dff8a'], { use: { open: 'mystic' } }],
  ],
  gift: [
    ['tulip', 'Тюльпан', '🌷', C, 5, 'flower', ['#ff7eb6', '#3f8f4a', '#ffd34d'], { drop: 2, gift: true }],
    ['chocolate', 'Шоколадка', '🍫', C, 6, 'plank', ['#6b4226', '#4a2a10'], { drop: 2, gift: true, use: { xp: 8 } }],
    ['balloon', 'Воздушный шарик', '🎈', C, 4, 'ball', ['#e5484d', '#b82a30'], { drop: 2, gift: true }],
    ['postcard', 'Открытка', '💌', C, 3, 'scroll', ['#ffe0ec', '#ff7eb6', '#e5484d'], { drop: 2, gift: true, shop: 1 }],
    ['rose', 'Роза', '🌹', U, 8, 'flower', ['#e5484d', '#3f8f4a', '#ffd34d'], { drop: 1, gift: true, shop: 1 }],
    ['candle', 'Ароматная свеча', '🕯️', U, 8, 'lamp', ['#f4f0e8', '#c9c1b6', '#ffb03a'], { drop: 1, gift: true }],
    ['bouquet', 'Букет', '💐', R, 35, 'flower', ['#ff7eb6', '#3f8f4a', '#ffd34d'], { gift: true }],
    ['teddy', 'Плюшевый мишка', '🧸', R, 35, 'ball', ['#b8834a', '#8e5a33'], { gift: true, shop: 1 }],
    ['perfume', 'Духи', '🌸', R, 40, 'bottle', ['#ffb0d0', '#ffd34d', '#f4f4f4'], { gift: true }],
    ['ring_gift', 'Кольцо с алмазом', '💍', E, 260, 'ring', ['#ffd34d', '#ffd34d', '#bff4ff'], { gift: true }],
  ],
  tool: [
    ['net', 'Сачок', '🥅', U, 20, 'rod', ['#c9a46a', '#8e5a33', '#e8e4dc'], { passive: 'Рыбалка: +2 заброса в день' }],
    ['rod_bamboo', 'Бамбуковая удочка', '🎣', U, 15, 'rod', ['#c8b060', '#a08a40', '#e8e4dc'], { passive: 'Рыбалка: ожидание −20%' }],
    ['rod_carbon', 'Карбоновая удочка', '🎣', R, 110, 'rod', ['#3a3a40', '#2a2a30', '#62a8ff'], { passive: 'Рыбалка: ожидание −35%, удача ×1.2' }],
    ['rod_gold', 'Золотая удочка', '🎣', L, 450, 'rod', ['#ffd34d', '#c89a20', '#f4f4f4'], { passive: 'Рыбалка: ожидание −50%, удача ×1.5' }],
    ['shovel', 'Лопата', '🪏', C, 12, 'pick', ['#9aa0a6', '#8e5a33'], { shop: 1, passive: 'Кейсы: удача ×1.1' }],
    ['pick_iron', 'Стальная кирка', '⛏️', R, 100, 'pick', ['#c8ccd0', '#8e5a33'], { passive: 'Кейсы: удача ×1.2' }],
    ['pick_diamond', 'Алмазная кирка', '⛏️', L, 400, 'pick', ['#7ad8f0', '#8e5a33'], { passive: 'Кейсы: удача ×1.35' }],
    ['detector', 'Металлоискатель', '📡', E, 90, 'gadget', ['#5a6066', '#3a3a40', '#ffd34d'], { passive: 'Кейсы: два бесплатных кейса в день вместо одного' }],
    ['lucky_hat', 'Шляпа удачи', '🎩', E, 120, 'hat', ['#3fcf6a', '#ffd34d'], { passive: 'Удача ×1.25 на рыбалке и в кейсах' }],
  ],
  decor: [
    ['dice', 'Игральные кости', '🎲', C, 4, 'gadget', ['#f4f4f4', '#f4f4f4', '#2a2a30'], { drop: 1.5 }],
    ['duck', 'Резиновая уточка', '🦆', C, 5, 'duck', ['#ffd34d', '#ffd34d', '#ff8c1a'], { drop: 1.5 }],
    ['cactus', 'Кактус в горшке', '🌵', C, 6, 'plant', ['#c8603a', '#c8603a', '#3f8f4a'], { drop: 1 }],
    ['garland', 'Гирлянда', '💡', U, 10, 'star', ['#ffd34d', '#e5484d'], { drop: 0.6 }],
    ['ficus', 'Фикус', '🪴', U, 12, 'plant', ['#d8d0c4', '#d8d0c4', '#2f7a3a'], { drop: 0.6 }],
    ['poster', 'Плакат с Клодом', '🖼️', U, 12, 'scroll', ['#f3ebe1', '#d97757', '#2a2a30'], { drop: 0.6 }],
    ['globe', 'Глобус', '🌍', U, 15, 'ball', ['#3a6ad9', '#3fcf6a'], { drop: 0.4 }],
    ['medal', 'Медаль', '🏅', R, 55, 'coin', ['#eef2f4', '#eef2f4', '#3a6ad9'], {}],
    ['snowglobe', 'Снежный шар', '🔮', R, 75, 'ball', ['#bfe6ff', '#f4f4f4'], {}],
    ['lavalamp', 'Лава-лампа', '🫧', R, 45, 'lamp', ['#ff6a2e', '#5a3aa0', '#ffd34d'], {}],
    ['toy_crown', 'Игрушечная корона', '👑', R, 40, 'trophy', ['#ffd34d', '#e5484d'], { drop: 0.15 }],
    ['disco', 'Диско-шар', '🪩', E, 110, 'ball', ['#d8e0e8', '#a77bff'], {}],
    ['trophy_cup', 'Кубок', '🏆', E, 200, 'trophy', ['#ffd34d', '#8e5a33'], {}],
    ['plush_claude', 'Плюшевый Клод', '🧸', E, 200, 'ball', ['#d97757', '#b85d40'], {}],
    ['figurine', 'Пиксельная фигурка Клода', '🟧', L, 900, 'trophy', ['#d97757', '#ffd34d'], {}],
  ],
};

/* мифические сокровища — только из ультра-кейсов */
const M = 'mythic';
RAW.treasure = [
  ['black_diamond', 'Чёрный бриллиант', '🖤', M, 1800, 'gem', ['#3a2a4a', '#120a1a']],
  ['time_crystal', 'Кристалл времени', '⏳', M, 2200, 'gem', ['#7dfff0', '#3a9aa0']],
  ['dragon_egg', 'Яйцо дракона', '🥚', M, 2600, 'ball', ['#c8243a', '#ffd34d']],
  ['server_key', 'Ключ от сервера', '🗝️', M, 3000, 'key', ['#ff4fd8']],
  ['golden_claude', 'Золотой Клод', '🏆', M, 3800, 'trophy', ['#ffd34d', '#d97757']],
  ['star_heart', 'Сердце звезды', '🌟', M, 4500, 'star', ['#fff2b0', '#ff9f43']],
  ['pixel_throne', 'Пиксельный трон', '🪑', M, 6000, 'trophy', ['#a77bff', '#ffd34d']],
  ['claude_crown', 'Корона Клода', '👑', M, 9000, 'hat', ['#ff4fd8', '#ffd34d']],
];

/* карточки: 4 серии по 6 */
export const CARD_SETS = {
  mood: { ru: 'Эмоции Клода', em: '🟧', reward: 300, pal: '#d97757', cards: ['Радость', 'Злость', 'Сонный', 'Шок', 'Любовь', 'Вечеринка'] },
  space: { ru: 'Космос', em: '🌌', reward: 400, pal: '#3a2a8a', cards: ['Луна', 'Марс', 'Сатурн', 'Комета', 'Галактика', 'Чёрная дыра'] },
  beasts: { ru: 'Звери', em: '🐾', reward: 500, pal: '#3f8f4a', cards: ['Кот', 'Пёс', 'Енот', 'Капибара', 'Аксолотль', 'Дракон'] },
  server: { ru: 'Легенды сервера', em: '👑', reward: 600, pal: '#c89a20', cards: ['Молчун', 'Флудер', 'Мемолог', 'Ночной житель', 'Модератор', 'Основатель'] },
};
const CARD_RAR = [[C, 4, 10], [C, 4, 10], [U, 10, 5], [U, 10, 5], [R, 30, 2], [E, 80, 0.6]]; // редкость, цена, вес в паке
const SYMBOLS = ['#ffd34d', '#e5484d', '#62a8ff', '#5ed38a', '#ff7eb6', '#a77bff'];
RAW.card = Object.entries(CARD_SETS).flatMap(([set, s]) => s.cards.map((name, i) => [
  `card_${set}_${i + 1}`, `Карточка «${name}»`, '🃏', CARD_RAR[i][0], CARD_RAR[i][1], 'card', [s.pal, SYMBOLS[i], s.pal], { set, pack: CARD_RAR[i][2] },
]));

export const CATALOG = {};
for (const [cat, list] of Object.entries(RAW)) {
  for (const [id, ru, em, rarity, price, icon, pal, extra = {}] of list) CATALOG[id] = { id, ru, em, rarity, price, icon, pal, cat, ...extra };
}

/* ---------- крафт ---------- */
export const RECIPES = [
  // заготовки
  { out: 'plank', n: 1, need: { stick: 3 } },
  { out: 'rope', n: 1, need: { string: 3 } },
  { out: 'glass', n: 1, need: { quartz: 1, coal: 1 } },
  { out: 'iron_ingot', n: 1, need: { iron: 3, coal: 2 } },
  { out: 'gold_ingot', n: 1, need: { gold_ore: 3, coal: 2 } },
  // инструменты
  { out: 'rod_bamboo', n: 1, need: { stick: 3, string: 2 } },
  { out: 'net', n: 1, need: { rope: 3, stick: 1 } },
  { out: 'shovel', n: 1, need: { stick: 2, iron: 1 } },
  { out: 'rod_carbon', n: 1, need: { rod_bamboo: 1, iron_ingot: 2, string: 3, tape: 1 } },
  { out: 'pick_iron', n: 1, need: { shovel: 1, iron_ingot: 2, stick: 2 } },
  { out: 'detector', n: 1, need: { battery: 2, gear: 2, nokia: 1 } },
  { out: 'lucky_hat', n: 1, need: { cloth: 4, feather: 2, emerald: 1 } },
  { out: 'rod_gold', n: 1, need: { rod_carbon: 1, gold_ingot: 2, diamond: 1 } },
  { out: 'pick_diamond', n: 1, need: { pick_iron: 1, diamond: 1, gold_ingot: 1 } },
  // зелья
  { out: 'p_haste', n: 1, need: { slime: 1, coffee: 1, spring: 1 } },
  { out: 'p_luck', n: 1, need: { slime: 2, feather: 1, quartz: 1 } },
  { out: 'p_greed', n: 1, need: { slime: 1, oldcoin: 1, copper: 2 } },
  { out: 'p_magnet', n: 1, need: { slime: 1, iron_ingot: 1 } },
  { out: 'p_shield', n: 1, need: { slime: 1, iron_ingot: 1, tape: 1 } },
  { out: 'p_compass', n: 1, need: { glass: 1, iron_ingot: 1, arrowhead: 1 } },
  { out: 'p_love', n: 1, need: { slime: 1, rose: 2 } },
  // еда
  { out: 'cake', n: 1, need: { bread: 1, cookie: 2, apple: 1, cheese: 1 } },
  { out: 'pizza', n: 1, need: { bread: 1, cheese: 1, carrot: 1 } },
  { out: 'golden_apple', n: 1, need: { apple: 1, gold_ingot: 1 } },
  // декор и подарки
  { out: 'box_wood', n: 1, need: { plank: 2, nail: 3 } },
  { out: 'bouquet', n: 1, need: { rose: 2, tulip: 2, rope: 1 } },
  { out: 'lavalamp', n: 1, need: { glass: 2, slime: 1, battery: 1 } },
  { out: 'medal', n: 1, need: { silver: 3, cloth: 1 } },
  { out: 'snowglobe', n: 1, need: { glass: 3, stardust: 1 } },
  { out: 'disco', n: 1, need: { glass: 4, silver: 3, battery: 1 } },
  { out: 'trophy_cup', n: 1, need: { gold_ingot: 2, plank: 1 } },
  { out: 'ring_gift', n: 1, need: { gold_ingot: 1, diamond: 1 } },
  { out: 'figurine', n: 1, need: { pixelgem: 1, plush_claude: 1 } },
];
