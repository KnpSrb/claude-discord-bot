// 📺 Комикс по чату: декодер PNG, пиксельные аватарки, сценарий без ИИ, GIF, /comic и «Комикс Клода», автопост
// Запуск: npm test (на копии базы, без ИИ)
import fs from 'node:fs';
const R = new URL('../src/', import.meta.url).href;
await import(R + 'features.js');
const C = await import(R + 'comic.js');
const A = await import(R + 'autopost.js');
const { decodePNG } = await import(R + 'pngdecode.js');
const { encodePNG } = await import(R + 'png.js');
const { db } = await import(R + 'db.js');
let bad = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) bad++; };

// декодер PNG: туда-обратно и настоящая картинка проекта
const w = 7, h = 5, rgba = new Uint8Array(w * h * 4).map((_, i) => (i * 37) & 255);
const back = decodePNG(encodePNG(w, h, rgba));
ok(back.width === w && back.height === h && back.rgba.every((v, i) => v === rgba[i]), 'PNG: закодировал и раскодировал — пиксель в пиксель');
const av = decodePNG(fs.readFileSync(new URL('../assets/avatar.png', import.meta.url)));
ok(av.width > 0 && av.rgba.length === av.width * av.height * 4, `аватарка Клода раскодирована: ${av.width}×${av.height}`);
let threw = false; try { decodePNG(Buffer.from('not a png')); } catch { threw = true; }
ok(threw, 'не PNG — ошибка, а не мусор');
const px = C.pixelize(av);
let colors = new Set(); for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) colors.add(px.get(x, y));
ok(px.w === 16 && colors.size > 3 && colors.size < 120, `пиксельная аватарка 16×16, цветов ${colors.size}`);
const i1 = C.identicon('u1'), i2 = C.identicon('u1'), i3 = C.identicon('u2');
ok(i1.get(3, 3) === i2.get(3, 3) && [...Array(256).keys()].some((k) => i1.get(k % 16, k >> 4) !== i3.get(k % 16, k >> 4)), 'запасная аватарка: у одного id всегда одинаковая, у разных — разные');

// переписка
const CH = 'comic-ch', cols = db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
const put = (id, author, name, content, ago) => {
  const row = { id, channel_id: CH, guild_id: 'g', author_id: author, author_name: name, content, created_at: Date.now() - ago, is_bot: 0 };
  const keys = Object.keys(row).filter((k) => cols.includes(k));
  db.prepare(`INSERT OR REPLACE INTO messages (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
};
for (const [u, n] of [['cm-a', 'Аня'], ['cm-b', 'Боря']]) db.prepare('INSERT OR IGNORE INTO users (id, username, display_name) VALUES (?,?,?)').run(u, u, n);
put('cm1', 'cm-a', 'Аня', 'кто идёт в майн?', 10 * 60e3);
put('cm2', 'cm-b', 'Боря', '<@cm-a> ночь на дворе https://example.com', 9 * 60e3);
ok(C.pickMessages(CH).length === 2, 'пока 2 сообщения');
ok(await C.scriptComic(C.pickMessages(CH)) === null, 'меньше трёх реплик — комикса нет');
put('cm3', 'cm-a', 'Аня', 'ну тогда я одна пойду', 8 * 60e3);
const msgs = C.pickMessages(CH);
ok(msgs[1].text === '@Аня ночь на дворе', `упоминание стало именем, ссылка убрана: «${msgs[1].text}»`);
const s = await C.scriptComic(msgs);
ok(s && s.panels.length === 3 && s.claude && !s.ai && s.panels.map((p) => p.name).join() === 'Аня,Боря,Аня', 'без ИИ: три последние реплики и панчлайн Клода');

// отрисовка
for (const p of s.panels) p.av = C.identicon(p.uid);
const r = C.renderComic(s, { footer: '#тест' });
const gif = r.gif;
ok(gif.slice(0, 6).toString() === 'GIF89a' && gif.length < 3e6, `GIF ${Math.round(gif.length / 1024)} КБ`);
const frames = gif.toString('latin1').split('\x21\xf9\x04').length - 1;
ok(frames === 5, `кадры появляются по очереди: ${frames} кадров (пустой + 4)`);
ok(decodePNG(r.png).width === 720, 'статичная версия — 720 px в ширину');
ok(C.guessScene('го в майн ночью') === 'game' && C.guessScene('пошли гулять по улице') === 'street' && C.guessScene('просто так') === 'room', 'место действия по словам переписки');
ok(C.guessEmotion('что?!') === 'surprised' && C.guessEmotion('ахахах лол') === 'happy' && C.guessEmotion('бесит') === 'angry', 'эмоция по тексту реплики');
ok(s.scene && s.caption && s.panels.every((p) => p.emotion), `сценарий без ИИ: место «${s.scene}», подпись «${s.caption}»`);
// палитра GIF: не больше 255 цветов (размер палитры записан в заголовке)
ok((gif[10] & 0x80) && 2 ** ((gif[10] & 7) + 1) <= 256, 'палитра GIF в пределах 256 цветов');

// рисунок: персонажи
const Art = await import(R + 'comicart.js');
const l1 = Art.lookOf('1255913040474406923'), l1b = Art.lookOf('1255913040474406923');
ok(JSON.stringify(l1) === JSON.stringify(l1b), 'внешность одного человека всегда одинаковая');
const looks = [...Array(60).keys()].map((i) => Art.lookOf('user' + i));
ok(new Set(looks.map((l) => l.style)).size >= 6 && new Set(looks.map((l) => l.outfit)).size === 4 && new Set(looks.map((l) => l.hair[0])).size >= 6, 'у разных людей разные причёски, одежда и цвет волос');
const red = { w: 16, h: 16, get: () => '#ff0000' }, blue = { w: 16, h: 16, get: () => '#0040ff' };
ok(Art.lookOf('x', red).shirt[0] === '#e0524d' && Art.lookOf('x', blue).shirt[0] === '#4a7fd9', 'цвет одежды — в тон аватарке (красная → красная, синяя → синяя)');
const face = (e) => { const P = Art.buildChar(l1, { emotion: e }); let k = ''; for (let y = 8; y < 18; y++) for (let x = 6; x < 22; x++) k += P.get(x, y) || '.'; return k; };
const faces = ['neutral', 'happy', 'surprised', 'angry', 'sad', 'love', 'sweat', 'question'].map(face);
ok(new Set(faces).size === 8, 'у всех 8 эмоций разные лица');
const P0 = Art.buildChar(l1);
ok(P0.w === 30 && P0.h === 38 && P0.get(10, 36) === Art.INK && !P0.get(10, 37), 'персонаж 30×38 с контуром, стоит на нижней строке');
const ls = Art.lookOf('x', null, { style: 'short' });
ok(Art.buildChar(ls, { pose: 'wave' }).get(23, 9) === ls.skin[0] && Art.buildChar(ls).get(23, 9) !== ls.skin[0], 'поза «машет рукой» поднимает руку');
const sheet = decodePNG(Art.renderCharSheet(['a', 'b']));
ok(sheet.width > 600 && sheet.height > 200, `лист персонажей рисуется: ${sheet.width}×${sheet.height}`);
for (const scene of Art.SCENE_NAMES) {
  const rr = C.renderComic({ ...s, scene, panels: s.panels.map((p, i) => ({ ...p, emotion: ['happy', 'question', 'sad'][i] })) }, { footer: '#тест' });
  if (decodePNG(rr.png).width !== 720) ok(false, `место «${scene}» не нарисовалось`);
}
ok(true, `все места действия рисуются: ${Art.SCENE_NAMES.join(', ')}`);

// команда /comic и пункт меню
const replies = [];
const it = (extra) => ({ commandName: 'comic', user: { id: 'cm-a' }, channelId: CH, channel: { name: 'тест' }, client: {}, isMessageContextMenuCommand: () => false,
  deferReply: async () => {}, editReply: async (p) => replies.push(p), reply: async (p) => replies.push(p), ...extra });
ok(await C.onComicCommand(it()) === true && replies.at(-1)?.files?.[0]?.name === 'claude-comic.gif', '/comic — комикс в чат');
ok(await C.onComicCommand({ ...it(), commandName: 'Комикс Клода', isMessageContextMenuCommand: () => true, targetMessage: { createdTimestamp: Date.now() - 8.5 * 60e3 } }) === true
  && /три сообщения/.test(replies.at(-1)), '«Комикс Клода» по раннему сообщению — до него только 2 реплики, честно говорит');
ok(await C.onComicCommand({ ...it(), commandName: 'ping' }) === false, 'чужие команды не трогает');

// автопост-комикс: нужен живой разговор
const sent = [];
const bot = { isReady: () => true, botId: () => 'b', client: () => ({}), send: async (ch, p) => { sent.push(p); return { id: 'x', react: async () => {} }; } };
ok(await A.autoPostTick(bot, { mainChannelId: () => CH }, { force: true, type: 'comic' }) === null, 'автопост: 3 реплики — мало для комикса');
for (let i = 0; i < 6; i++) put(`cm-x${i}`, i % 2 ? 'cm-a' : 'cm-b', i % 2 ? 'Аня' : 'Боря', `реплика номер ${i}`, (7 - i) * 60e3);
const ap = await A.autoPostTick(bot, { mainChannelId: () => CH }, { force: true, type: 'comic' });
ok(ap?.type === 'comic' && sent.at(-1)?.files?.[0]?.name === 'claude-comic.gif', `автопост: «${sent.at(-1)?.content}»`);
console.log(bad ? `ИТОГ: ${bad} ОШИБОК` : 'ИТОГ: OK');
process.exit(bad ? 1 : 0);
