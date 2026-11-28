/**
 * 🧊 Коллекторская служба Клода: письма в ЛС должникам с просроченным кредитом.
 * Каждое письмо — со зловещей пиксельной гифкой, нарисованной кодом под этого должника (с его суммой долга).
 *   freeze — счета заморожены (первое письмо);
 *   eyes / knock / glitch — напоминания по кругу, раз в несколько часов, всё мрачнее;
 *   seize  — арестованный вклад списан в счёт долга;
 *   thaw   — долг погашен, счета разморожены.
 * Логика просрочки и заморозки — в bank.js, здесь только картинки и тексты.
 */
import { AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { Raster, rastersToGif, rgb } from './pixel.js';
import { spriteCanvas } from './sprites.js';

const COIN = '🪙';
const W = 320, H = 200;
const RED = '#e5484d', RED_D = '#8e1f24', BLOOD = '#5a0f14';

/** Детерминированный шум 0..1 — гифка одинаковая при каждом рендере, без хаотичного мерцания */
function hash(a, b, c = 0) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
let CAPTURE = false; // для тестов: вернуть кадры вместо GIF
const finish = (frames, delays) => (CAPTURE ? frames : rastersToGif(frames, delays, { loop: true }));
const leftX = (s, k) => Math.round(W / 2 - Raster.textWidth(s, k) / 2);

/** Спрайт Клода в другой палитре (силуэт с горящими глазами и т.п.) */
function recolor(name, map) {
  const c = spriteCanvas(name, { bare: true });
  return { w: c.w, h: c.h, get: (x, y) => { const v = c.get(x, y); return v ? map(v) : null; } };
}
const EYE = new Set(['#1c1310', '#ffffff']);
const silhouette = (name) => recolor(name, (v) => (EYE.has(v) ? '#ff2a2a' : '#1d0f0f'));
const bloodClaude = (name) => recolor(name, (v) => {
  if (EYE.has(v)) return v === '#ffffff' ? '#ffb0b0' : '#ff2a2a';
  const [r, g, b] = rgb(v);
  const l = (r + g + b) / 3;
  const q = (x) => Math.max(0, Math.min(255, Math.round(x / 16) * 16)).toString(16).padStart(2, '0');
  return `#${q(l * 0.75 + 30)}${q(l * 0.12)}${q(l * 0.14)}`;
});

/** Затемнить растр (умножить яркость) */
function dim(r, k) { for (let i = 0; i < r.buf.length; i += 4) { r.buf[i] = r.buf[i] * k | 0; r.buf[i + 1] = r.buf[i + 1] * k | 0; r.buf[i + 2] = r.buf[i + 2] * k | 0; } }
/** Сдвинуть полосу строк по горизонтали (глитч) */
function shiftBand(r, y0, h, dx) {
  for (let y = Math.max(0, y0); y < Math.min(r.h, y0 + h); y++) {
    const row = r.buf.slice(y * r.w * 4, (y + 1) * r.w * 4);
    const s = ((dx % r.w) + r.w) % r.w;
    r.buf.set(row.subarray((r.w - s) * 4), y * r.w * 4);
    r.buf.set(row.subarray(0, (r.w - s) * 4), (y * r.w + s) * 4);
  }
}

/* ---------- 🧊 заморозка / ☀️ разморозка ---------- */
function gifFreeze(debt, thaw = false, top = null) {
  const frames = [], delays = [];
  const N = 18;
  const wx = 105, wy = 44, ww = 110, wh = 74;
  for (let f = 0; f < N; f++) {
    const t = thaw ? 1 - f / (N - 1) : f / (N - 1); // сколько льда
    const r = new Raster(W, H, thaw ? '#140e06' : '#070b16');
    // кошелёк с монетами
    for (const [cx, cy] of [[wx + 16, wy - 10], [wx + 34, wy - 15], [wx + 52, wy - 9]]) { r.rect(cx, cy, 15, 15, '#ffd34d'); r.frame(cx, cy, 15, 15, 2, '#b8860b'); }
    r.rect(wx, wy, ww, wh, '#7a4a26'); r.rect(wx, wy, ww, 14, '#94603a'); r.frame(wx, wy, ww, wh, 3, '#3b2210');
    r.rect(wx + ww - 32, wy + 28, 32, 22, '#5a3519'); r.rect(wx + ww - 22, wy + 35, 8, 8, '#ffd34d');
    // лёд нарастает от краёв к центру
    for (let y = wy - 20; y < wy + wh + 8; y += 6) for (let x = wx - 10; x < wx + ww + 10; x += 6) {
      const edge = Math.min(x - (wx - 10), wx + ww + 10 - x, y - (wy - 20), wy + wh + 8 - y) / 60;
      if (hash(x, y) * 0.55 + edge < t * 1.2) {
        const n = hash(x, y, 1);
        r.rect(x, y, 6, 6, n < 0.2 ? '#e6f8ff' : n < 0.6 ? '#9fe3ff' : '#5fb6e0');
      }
    }
    // снег (или искры тепла)
    for (let i = 0; i < 28; i++) {
      const sx = Math.floor(hash(i, 7) * W), sy = Math.floor((hash(i, 9) * H + f * (3 + hash(i, 3) * 5)) % H);
      r.rect(sx, thaw ? H - sy : sy, 2, 2, thaw ? '#ffcf6e' : '#cfefff');
    }
    const head = top || `ДОЛГ: ${debt}`;
    r.text(head, leftX(head, 2), 8, { k: 2, color: thaw ? '#5ed38a' : RED });
    const title = thaw ? 'СЧЕТ РАЗМОРОЖЕН' : 'СЧЕТ ЗАМОРОЖЕН';
    if (thaw ? f >= 6 : f >= 7) r.text(title, leftX(title, 3), 140, { k: 3, color: thaw ? '#ffd34d' : '#9fe3ff', shadow: thaw ? '#5a3a06' : '#10324a' });
    const sub = thaw ? 'ПРИЯТНО ИМЕТЬ С ТОБОЙ ДЕЛО' : 'ВСЕ ТВОЕ ТЕПЕРЬ МОЕ';
    if (f >= 11) r.text(sub, leftX(sub, 2), 174, { k: 2, color: thaw ? '#e8e2d8' : (f % 2 ? RED : RED_D) });
    frames.push(r); delays.push(f === N - 1 ? 300 : 11);
  }
  return finish(frames, delays);
}

/* ---------- 👁️ глаза в темноте ---------- */
function gifEyes(debt) {
  const frames = [], delays = [];
  const msg = 'Я ВИЖУ ТВОЙ ДОЛГ';
  const N = 22;
  const eye = (r, cx, cy, open, glow) => {
    const h = Math.max(3, Math.round(30 * open));
    if (glow) { r.rect(cx - 36, cy - h / 2 - 12, 72, h + 24, '#140305'); r.rect(cx - 30, cy - h / 2 - 7, 60, h + 14, '#2a060a'); }
    r.rect(cx - 24, Math.round(cy - h / 2), 48, h, open > 0.05 ? RED : RED_D);
    if (h > 8) { r.rect(cx - 24, Math.round(cy - h / 2), 48, 3, '#ff8a8a'); r.rect(cx - 3, Math.round(cy - h / 2) + 3, 7, h - 6, '#120000'); } // блик и зрачок-щель
  };
  for (let f = 0; f < N; f++) {
    const r = new Raster(W, H, '#030304');
    const open = f < 7 ? f / 6 : f === 14 || f === 15 ? 0.05 : 1;
    const glow = f >= 7 && f % 4 < 2;
    eye(r, 100, 60, open, glow); eye(r, 220, 60, open, glow);
    const n = Math.min(msg.length, Math.max(0, (f - 5) * 2));
    if (n) r.text(msg.slice(0, n), leftX(msg, 2), 112, { k: 2, color: '#c9c3bd' });
    const d = `${debt} МОНЕТ`;
    if (f >= 16) r.text(d, leftX(d, 3), 146, { k: 3, color: f % 2 ? RED : RED_D });
    frames.push(r); delays.push(f === N - 1 ? 260 : 10);
  }
  return finish(frames, delays);
}

/* ---------- 🚪 тук-тук ---------- */
function gifKnock(debt) {
  const frames = [], delays = [];
  const N = 24;
  const dx0 = 115, dy0 = 34, dw = 90, dh = 136;
  const shadow = silhouette('angry');
  const knocks = [[30, 46], [222, 80], [40, 112]];
  for (let f = 0; f < N; f++) {
    const r = new Raster(W, H, '#0d0a0a');
    r.rect(0, dy0 + dh, W, H - dy0 - dh, '#191212'); // пол
    r.rect(dx0 - 6, dy0 - 6, dw + 12, dh + 6, '#2a1c14'); // наличник
    const shake = f < 11 && f % 3 === 1 ? (f % 2 ? 3 : -3) : 0;
    const gap = f < 12 ? 0 : Math.min(72, (f - 12) * 12);
    r.rect(dx0, dy0, dw, dh, '#000000');
    if (gap >= 24) r.sprite(shadow, dx0 + 6, dy0 + 54, 3);
    const pw = dw - gap;
    if (pw > 0) {
      r.rect(dx0 + shake, dy0, pw, dh, '#4a2a16');
      if (pw > 30) { r.frame(dx0 + shake + 10, dy0 + 12, pw - 20, 46, 2, '#3a1f0f'); r.frame(dx0 + shake + 10, dy0 + 72, pw - 20, 50, 2, '#3a1f0f'); }
      if (pw > 14) r.rect(dx0 + shake + pw - 12, dy0 + 66, 6, 6, '#c9a227');
    }
    knocks.forEach(([x, y], i) => { if (f >= 1 + i * 3 && f < 13) r.text('ТУК', x, y, { k: 3, color: f === 1 + i * 3 ? '#ffffff' : '#7a7a86' }); });
    r.text(`ДОЛГ ${debt}`, 8, 8, { k: 2, color: '#6f655b' });
    if (f >= 15) r.text('КОЛЛЕКТОР КЛОДА', leftX('КОЛЛЕКТОР КЛОДА', 2), 182, { k: 2, color: f % 2 ? RED : RED_D });
    frames.push(r); delays.push(f < 12 ? (f % 3 === 1 ? 14 : 9) : f === N - 1 ? 280 : 10);
  }
  return finish(frames, delays);
}

/* ---------- 🩸 сломанный Клод ---------- */
function gifGlitch(debt) {
  const frames = [], delays = [];
  const N = 16;
  const claude = bloodClaude('angry');
  const msg = `ВЕРНИ ${debt}`;
  for (let f = 0; f < N; f++) {
    const r = new Raster(W, H, '#080606');
    r.sprite(claude, 82, 4, 6);
    for (let y = 0; y < H; y += 3) r.rect(0, y, W, 1, '#000000'); // строки развёртки
    if (f % 4 !== 3) for (let i = 0; i < 3; i++) shiftBand(r, Math.floor(hash(f, i) * 150), 4 + Math.floor(hash(f, i, 1) * 10), Math.round((hash(f, i, 2) - 0.5) * 44));
    r.text(msg, leftX(msg, 4), 160, { k: 4, color: f % 3 ? RED : '#ff9a9a', shadow: BLOOD });
    if (f === 5 || f === 11) dim(r, 0.3);
    frames.push(r); delays.push(f === 5 || f === 11 ? 6 : f === N - 1 ? 220 : 9);
  }
  return finish(frames, delays);
}

/* ---------- 🔨 вклад списан ---------- */
function gifSeize(paid) {
  const frames = [], delays = [];
  const N = 18;
  const px = 110, py = 92, pw = 96, ph = 58;
  const coins = Array.from({ length: 9 }, (_, i) => [hash(i, 1) * 2 - 1, 0.6 + hash(i, 2)]);
  for (let f = 0; f < N; f++) {
    const hit = f >= 7;
    const r = new Raster(W, H, f === 7 ? '#ffffff' : '#0c0808');
    // свинья-копилка
    r.rect(px, py, pw, ph, '#f2a29a'); r.rect(px + pw - 4, py + 18, 16, 18, '#e57f7a'); r.rect(px + pw + 4, py + 23, 3, 3, '#7a2a2a'); r.rect(px + pw + 4, py + 29, 3, 3, '#7a2a2a');
    r.rect(px + 14, py - 8, 14, 10, '#e57f7a'); r.rect(px + pw - 26, py + 10, 6, 6, '#1c1310');
    for (const lx of [px + 10, px + 30, px + pw - 36, px + pw - 16]) r.rect(lx, py + ph, 10, 12, '#d98a82');
    r.rect(px + 36, py + 4, 24, 4, '#7a2a2a'); // прорезь
    if (hit) for (let i = 0; i < 7; i++) r.rect(px + 30 + i * 6, py + 8 + (i % 2) * 10, 4, 22, '#2a0a0a'); // трещина
    // молоток
    const hy = hit ? py - 26 - (f - 7) * 16 : Math.round(-30 + f * 12); // удар — и молоток улетает вверх
    r.rect(px + 30, hy, 44, 26, '#8e8e9c'); r.frame(px + 30, hy, 44, 26, 2, '#4a4a56');
    r.rect(px + 74, hy + 9, 70, 8, '#6b4423');
    // монеты разлетаются к Клоду
    if (hit) coins.forEach(([vx, vy], i) => {
      const t = f - 7;
      const cx = px + 48 + vx * t * 12 + t * t * 1.6, cy = py + 10 - vy * t * 14 + t * t * 2;
      if (cy < H) { r.rect(cx, cy, 10, 10, '#ffd34d'); r.frame(cx, cy, 10, 10, 2, '#b8860b'); }
    });
    if (f >= 9) r.text('ВКЛАД СПИСАН', leftX('ВКЛАД СПИСАН', 3), 14, { k: 3, color: RED, shadow: BLOOD });
    if (f >= 12) r.text(`-${paid} МОНЕТ`, leftX(`-${paid} МОНЕТ`, 2), 44, { k: 2, color: '#ffd34d' });
    frames.push(r); delays.push(f === 7 ? 5 : f === N - 1 ? 280 : 9);
  }
  return finish(frames, delays);
}

export const DUN_KINDS = ['eyes', 'knock', 'glitch'];
export function renderDunGif(kind, n) {
  switch (kind) {
    case 'freeze': return gifFreeze(n);
    case 'thaw': return gifFreeze(n, true);
    case 'court': return gifFreeze(n, false, `ПО РЕШЕНИЮ СУДА: ${n} Ч`);
    case 'courtthaw': return gifFreeze(n, true, 'АРЕСТ СНЯТ');
    case 'eyes': return gifEyes(n);
    case 'knock': return gifKnock(n);
    case 'glitch': return gifGlitch(n);
    case 'seize': return gifSeize(n);
    default: return gifEyes(n);
  }
}

/* ---------- письма ---------- */
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const LINES = {
  eyes: [
    (d) => `👁️ Я всё вижу. **${d}** ${COIN}. Каждую монетку, которую ты зарабатываешь, я забираю. Может, проще вернуть сразу?`,
    (d) => `👁️ Думал(а), я забуду? Я бот. Я никогда ничего не забываю. Долг: **${d}** ${COIN}.`,
    (d) => `👁️ Не оборачивайся. Это всего лишь я и твой долг — **${d}** ${COIN}.`,
  ],
  knock: [
    (d, h) => `🚪 *Тук. Тук. Тук.*\nКоллекторская служба Клода. Долг: **${d}** ${COIN}, просрочка — ${h} ч. Открывай /bank.`,
    (d) => `🚪 Я снова у твоей двери. Счета всё ещё заморожены. **${d}** ${COIN} сами себя не вернут.`,
  ],
  glitch: [
    (d) => `🩸 В̷Е̷Р̷Н̷И̷ ̷Д̷О̷Л̷Г̷. **${d}** ${COIN}. Чем дольше тянешь, тем страшнее гифки 🙂`,
    (d, h) => `📉 ${h} ч просрочки. Мне не нужны извинения — мне нужны **${d}** ${COIN}.`,
  ],
};

const dunRow = (deposit) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId('bank:repay').setLabel('Вернуть с кошелька').setEmoji('✅').setStyle(ButtonStyle.Danger),
  ...(deposit > 0 ? [new ButtonBuilder().setCustomId('bank:paydep').setLabel(`Погасить со вклада (${deposit})`).setEmoji('🐷').setStyle(ButtonStyle.Secondary)] : []),
  new ButtonBuilder().setCustomId('bank:open').setLabel('Банк').setEmoji('🏦').setStyle(ButtonStyle.Secondary),
);
const file = (kind, n) => new AttachmentBuilder(renderDunGif(kind, n), { name: `collector-${kind}.gif` });

/** Первое письмо: счета заморожены */
export function freezeLetter(a, { penaltyPct, seizeHours }) {
  return {
    content: `🧊 **Твои счета заморожены.**\nСрок по кредиту вышел. Долг вырос до **${a.loan}** ${COIN} (+${penaltyPct}% за просрочку).\n\n`
      + '• казино, кейсы, рынок, переводы, пари и подарки вещей — закрыты;\n'
      + `• вклад арестован, проценты не идут${a.deposit > 0 ? ` — **через ${seizeHours} ч** спишу его в счёт долга` : ''};\n`
      + '• всё, что придёт тебе на кошелёк, сразу уходит в счёт долга.\n\nВерни — и я всё разморожу. Я подожду. Недолго.',
    files: [file('freeze', a.loan)],
    components: [dunRow(a.deposit)],
  };
}
/** Напоминание n (1, 2, 3…): гифки по кругу */
export function dunLetter(a, n) {
  const kind = DUN_KINDS[(n - 1) % DUN_KINDS.length];
  const h = Math.max(1, Math.floor((Date.now() - a.loan_due) / 3.6e6));
  return { content: pick(LINES[kind])(a.loan, h), files: [file(kind, a.loan)], components: [dunRow(a.deposit)], kind };
}
export function seizeLetter(paid, left) {
  return {
    content: `🔨 **Взыскание в счёт долга** (вклад, срочные вклады, крипта по рынку): −${paid} ${COIN}.${left > 0 ? ` Осталось: **${left}** ${COIN}. Я продолжаю ждать.` : ' Долг закрыт.'}`,
    files: [file('seize', paid)],
    components: left > 0 ? [dunRow(0)] : [],
  };
}
export function thawLetter() {
  return {
    content: `☀️ **Счета разморожены.** Долг погашен: казино, рынок, переводы и вклад снова твои. Приятно иметь с тобой дело 🤝\n-# Но я запомню.`,
    files: [file('thaw', 0)],
  };
}

/** ⚖️ Суд заморозил счета на hours часов */
export function courtFreezeLetter(caseId, hours, until) {
  return {
    content: `⚖️🧊 **По решению Суда Клода (дело №${caseId}) твои счета заморожены на ${hours} ч** — до <t:${Math.floor(until / 1000)}:f>.\n\n`
      + '• казино, кейсы, рынок, переводы, пари и подарки вещей — закрыты;\n'
      + '• вклад: ни положить, ни снять, кредит не взять.\n\nОтсидишь — разморожу сам. Суд Клода не шутит. Ну, почти.',
    files: [file('court', hours)],
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('bank:open').setLabel('Банк').setEmoji('🏦').setStyle(ButtonStyle.Secondary))],
  };
}
export function courtThawLetter(caseId) {
  return { content: `☀️ **Арест по делу №${caseId} снят** — счета снова твои. Веди себя хорошо 😇`, files: [file('courtthaw', 0)] };
}
/** ⚖️ Судебное взыскание: что откуда списано */
export function courtSeizeLetter(caseId, amount, to, parts) {
  const p = [];
  if (parts.wallet) p.push(`с кошелька **${parts.wallet}**`);
  if (parts.deposit) p.push(`со вклада **${parts.deposit}**`);
  if (parts.terms) p.push(`со срочных вкладов **${parts.terms}**`);
  if (parts.crypto) p.push(`продана твоя крипта на **${parts.crypto}**`);
  if (parts.loan) p.push(`в принудительный кредит **${parts.loan.owe}** (вернуть до <t:${Math.floor(parts.loan.due / 1000)}:f>)`);
  return {
    content: `⚖️🔨 **Судебное взыскание по делу №${caseId}:** ${amount} ${COIN} в пользу **${to}**.\nСписано: ${p.join(', ') || '—'}.${parts.loan ? '\nНе вернёшь кредит в срок — счета заморожу, а коллекторы напишут сюда 🧊' : ''}`,
    files: [file('seize', amount)],
  };
}

/** Для тестов: кадры гифки (растры) */
export const __t = { frames(kind, n) { CAPTURE = true; try { return renderDunGif(kind, n); } finally { CAPTURE = false; } } };
