/**
 * 🌟 Ультимативная тайна №8 — владельцу не рассказываем, пусть находят сами.
 *
 * Глубокой ночью (0:00–3:59), когда луна почти полная (освещённость ≥ 85%), заброс удочки с шансом 25%
 * цепляет что-то огромное — из воды поднимается Левиафан. Это рейд на весь сервер прямо в канале:
 *  - у босса общий запас здоровья (зависит от того, сколько людей было в чате за сутки), 12 минут на бой;
 *  - кнопки: ⚔️ удар, 🛡️ щит (копится для всей команды), 💉 лечение самого раненого, 🎣 гарпун;
 *  - каждые 40 с Левиафан бьёт хвостом по 1–3 недавним бойцам; на нуле здоровья боец выбывает, пока его не вылечат;
 *  - с 60% он уходит под воду после каждого удара — пока кто-то не вытащит его гарпуном, удары мимо;
 *  - с 25% — ярость: бьёт чаще и больнее.
 * Победа: общий котёл монет делится по урону, лучшему бойцу — Чешуя Левиафана. Снова — не раньше чем через 3 дня.
 */
import crypto from 'node:crypto';
import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags } from 'discord.js';
import { db, kv } from '../db.js';
import { CATALOG } from '../catalog.js';
import { addItem, noteCatch } from '../items.js';
import { addCoins, COIN } from '../economy.js';
import { local, fmtDate } from '../time.js';
import { Raster } from '../pixel.js';
import { discover, nameOf } from './registry.js';
import { info, warn } from '../logger.js';

export const __t = { fast: false };
const rnd = (a, b) => a + crypto.randomInt(b - a + 1);
const eph = (it, content) => (it.deferred || it.replied ? it.followUp({ content, flags: MessageFlags.Ephemeral }) : it.reply({ content, flags: MessageFlags.Ephemeral })).catch(() => {});
const DURATION = 12 * 60e3, STRIKE = 40e3, RAGE_STRIKE = 25e3, ACT_CD = 6e3, HARPOON_CD = 30e3, COOLDOWN = 3 * 864e5;

CATALOG.leviathan_scale = { id: 'leviathan_scale', ru: 'Чешуя Левиафана', em: '🐉', rarity: 'legendary', price: 600, icon: 'shell', pal: ['#1d6a7a', '#0a2a35'], cat: 'secret', hidden: true, desc: 'Тёплая, хотя пролежала в ледяной воде тысячу лет.' };

/* ---------- луна ---------- */
export function moonLight(ts = Date.now()) {
  const P = 29.530588853 * 864e5, ref = Date.UTC(2000, 0, 6, 18, 14);
  const ph = (((ts - ref) % P) + P) % P / P;
  return (1 - Math.cos(2 * Math.PI * ph)) / 2;
}

/* ---------- состояние ---------- */
let raid = null;
const fighters = () => Object.values(raid?.p || {});

function activeCount() {
  return db.prepare("SELECT COUNT(DISTINCT author_id) AS n FROM messages WHERE is_bot = 0 AND created_at > ? AND guild_id IS NOT NULL").get(Date.now() - 864e5).n || 1;
}

/** Хук после каждого заброса удочки: вернуть текст, если что-то клюнуло */
export function onCast(uid, it) {
  if (raid || Date.now() < (kv.get('ar8:cd') || 0)) return '';
  const h = local().h;
  if (!(h >= 0 && h < 4) || moonLight() < 0.85 || crypto.randomInt(100) >= 25) return '';
  setTimeout(() => summon(uid, it.channel).catch((e) => warn(`Тайна 8: ${e.message}`)), 1500).unref?.();
  return '\n🌕 …леска натягивается так, что удочка трещит. Это не рыба. **Это что-то огромное.**';
}

export async function summon(uid, channel) {
  if (raid || !channel?.send) return false;
  const hp = Math.min(2500, 500 + 250 * activeCount());
  raid = { by: uid, hp, max: hp, until: Date.now() + DURATION, shield: 0, under: false, phase: 1, p: {}, log: ['🌊 Вода вскипает. Из глубины поднимается **Левиафан**!'], started: Date.now(), ch: channel.id };
  kv.set('ar8:raid', { ch: channel.id, ts: Date.now() });
  discover('u:8', uid, { channel });
  info(`🐋 ${nameOf(uid)} поднял(а) Левиафана`);
  raid.msg = await channel.send({ content: '🌕 **Полнолуние. Тревога всем, кто не спит!**', ...view(true), allowedMentions: { parse: [] } });
  raid.timer = setInterval(() => strike().catch((e) => warn(`Тайна 8: ${e.message}`)), __t.fast ? 50 : 1000);
  raid.timer.unref?.();
  raid.nextStrike = Date.now() + STRIKE;
  return true;
}

/* ---------- картинка ---------- */
function render(r) {
  const W = 400, H = 210;
  const img = new Raster(W, H, '#0a1426');
  for (let i = 0; i < 40; i++) img.rect((i * 89) % W, (i * 47) % 110, 2, 2, '#8aa0c0');
  img.rect(320, 22, 34, 34, '#f4efd0'); img.rect(326, 28, 8, 8, '#d8d2b0');
  const rage = r.phase === 3;
  const body = rage ? '#7a1a2a' : '#1d6a7a', dark = rage ? '#4a0a14' : '#0a3a45';
  if (!r.under) {
    // шея и голова
    for (let i = 0; i < 14; i++) { const x = 90 + i * 9, y = 150 - Math.sin(i / 4) * 70; img.rect(x, y, 22, 22, body); img.rect(x + 4, y + 16, 14, 6, dark); }
    img.rect(214, 64, 56, 34, body); img.rect(262, 76, 22, 14, body); img.rect(230, 70, 8, 8, rage ? '#ffd34d' : '#ff2b4a'); img.rect(270, 88, 14, 3, '#f4f4f4');
    for (let i = 0; i < 5; i++) img.rect(218 + i * 9, 58, 5, 8, dark);
    // хвост
    for (let i = 0; i < 6; i++) img.rect(40 + i * 8, 160 - i * 6, 14, 14, body);
  } else {
    img.text('...', W / 2, 140, { k: 3, color: '#3a6a8a', align: 'center' });
  }
  for (let y = 168; y < H; y += 6) img.rect(0, y, W, 6, y % 12 ? '#123a5a' : '#0f2f4a');
  for (let x = 0; x < W; x += 24) img.rect(x + ((x / 24) % 2) * 8, 166, 12, 3, '#5a8ab0');
  // полоска здоровья
  img.rect(20, 186, W - 40, 12, '#2a1a1a');
  img.rect(20, 186, Math.round((W - 40) * Math.max(0, r.hp) / r.max), 12, rage ? '#ff4f4f' : '#5ed38a');
  img.text('ЛЕВИАФАН', W / 2, 172, { k: 1, color: '#ffffff', align: 'center' });
  return img.png();
}

/* ---------- вид ---------- */
const bar = (v, max, n = 16) => '█'.repeat(Math.round((v / max) * n)) + '░'.repeat(n - Math.round((v / max) * n));
function view(withImage = false) {
  const r = raid;
  const left = Math.max(0, Math.ceil((r.until - Date.now()) / 1000));
  const fs = fighters().sort((a, b) => b.dmg - a.dmg);
  const e = new EmbedBuilder().setColor(r.phase === 3 ? 0xff4f4f : r.phase === 2 ? 0x3a9aa0 : 0x1d6a7a)
    .setTitle(`🐋 Левиафан · ${r.phase === 3 ? '🔥 ЯРОСТЬ' : r.phase === 2 ? '🌊 уходит на глубину' : 'поднялся из глубины'}`)
    .setDescription([
      `**${Math.max(0, r.hp)} / ${r.max}** \`${bar(Math.max(0, r.hp), r.max)}\``,
      `⏳ осталось **${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}** · 🛡️ щит команды: **${r.shield}**${r.under ? ' · 🫧 **он под водой — нужен гарпун!**' : ''}`,
      '',
      ...r.log.slice(-6),
    ].join('\n'))
    .addFields({ name: `⚔️ Бойцы (${fs.length})`, value: fs.slice(0, 10).map((f) => `${f.hp <= 0 ? '💀' : '❤️'} ${nameOf(f.uid)} — ${Math.max(0, f.hp)} ❤ · урон ${f.dmg}`).join('\n') || 'жми ⚔️, чтобы вступить в бой' })
    .setImage('attachment://leviathan.png')
    .setFooter({ text: 'Удар — каждые 6 с · гарпун — раз в 30 с · Левиафан бьёт хвостом каждые 40 с' });
  const comps = [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ar8:hit').setLabel('Удар').setEmoji('⚔️').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('ar8:shield').setLabel('Щит').setEmoji('🛡️').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('ar8:heal').setLabel('Лечить').setEmoji('💉').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('ar8:harpoon').setLabel('Гарпун').setEmoji('🎣').setStyle(ButtonStyle.Secondary),
  )];
  return { embeds: [e], components: comps, ...(withImage ? { files: [new AttachmentBuilder(render(r), { name: 'leviathan.png' })], attachments: [] } : {}) };
}

/* ---------- обновление сообщения не чаще раза в 2 с ---------- */
let pending = null, lastEdit = 0, needImage = false;
function flush(img = false) {
  if (!raid?.msg) return;
  needImage ||= img;
  if (pending) return;
  const wait = Math.max(0, 2000 - (Date.now() - lastEdit));
  pending = setTimeout(async () => {
    pending = null; lastEdit = Date.now();
    const withImg = needImage; needImage = false;
    if (raid?.msg) await raid.msg.edit(view(withImg)).catch((e) => warn(`Тайна 8: ${e.message}`));
  }, __t.fast ? 0 : wait);
  pending.unref?.();
}

function setPhase() {
  const r = raid;
  const ph = r.hp <= r.max * 0.25 ? 3 : r.hp <= r.max * 0.6 ? 2 : 1;
  if (ph > r.phase) {
    r.phase = ph;
    r.log.push(ph === 2 ? '🌊 **Левиафан ранен и уходит на глубину после каждого удара!** Вытаскивайте его гарпуном.' : '🔥 **ЯРОСТЬ!** Левиафан бьёт чаще и больнее!');
    flush(true);
  }
}

/* ---------- удар босса (проверка раз в секунду) ---------- */
async function strike() {
  const r = raid;
  if (!r) return;
  if (r.hp <= 0) return finish(true);
  if (Date.now() > r.until) return finish(false);
  if (Date.now() < r.nextStrike) return;
  r.nextStrike = Date.now() + (r.phase === 3 ? RAGE_STRIKE : STRIKE);
  const recent = fighters().filter((f) => f.hp > 0 && Date.now() - f.last < 120e3);
  if (!recent.length) { r.log.push('🐋 Левиафан бьёт хвостом по пустой воде…'); flush(); return; }
  const n = Math.min(recent.length, rnd(1, 3));
  const hits = [];
  for (const f of recent.sort(() => Math.random() - 0.5).slice(0, n)) {
    let d = rnd(18, 30) * (r.phase === 3 ? 1.5 : 1);
    const absorbed = Math.min(r.shield, d);
    r.shield -= absorbed; d = Math.round(d - absorbed);
    f.hp -= d;
    hits.push(`${nameOf(f.uid)} −${d}${f.hp <= 0 ? ' 💀' : ''}`);
  }
  r.log.push(`🐋 Удар хвостом: ${hits.join(', ')}`);
  if (r.phase >= 2) r.under = true;
  if (fighters().length && fighters().every((f) => f.hp <= 0)) return finish(false);
  flush(r.phase >= 2);
}

async function finish(win) {
  const r = raid;
  if (!r || r.done) return;
  r.done = true;
  clearInterval(r.timer);
  raid = null;
  kv.set('ar8:raid', null);
  kv.set('ar8:cd', Date.now() + COOLDOWN);
  const fs = Object.values(r.p).sort((a, b) => b.dmg - a.dmg);
  let text;
  if (win) {
    const pool = 100 + 40 * fs.length;
    const total = fs.reduce((a, f) => a + f.dmg, 0) || 1;
    const lines = fs.map((f) => { const c = Math.max(10, Math.round((pool * f.dmg) / total)); addCoins(f.uid, c, 'Левиафан: доля добычи'); return `${nameOf(f.uid)} — урон ${f.dmg}, **+${c}** ${COIN}`; });
    if (fs[0]) { addItem(fs[0].uid, 'leviathan_scale', { hidden: 1 }); noteCatch(fs[0].uid, 'leviathan_scale'); }
    text = `🏆 **Левиафан повержен!** Тело чудовища медленно уходит на дно.\n${lines.join('\n')}${fs[0] ? `\n\n🐉 **${nameOf(fs[0].uid)}** достаётся **Чешуя Левиафана**.` : ''}`;
  } else {
    text = `🌊 Левиафан ${fs.length && fs.every((f) => f.hp <= 0) ? 'разметал всех бойцов' : 'устал ждать'} и ушёл в глубину. Осталось ${Math.max(0, r.hp)} / ${r.max}. Луна ещё вернётся…`;
  }
  kv.set('ar8:last', { win, ts: Date.now(), names: fs.slice(0, 3).map((f) => nameOf(f.uid)), by: nameOf(r.by) });
  info(`🐋 Левиафан: ${win ? 'победа' : 'ушёл'} (${fs.length} бойцов)`);
  if (pending) { clearTimeout(pending); pending = null; }
  await r.msg?.edit({ components: [], embeds: [new EmbedBuilder().setColor(win ? 0xffd34d : 0x1d6a7a).setTitle(win ? '🐋 Рейд окончен — ПОБЕДА' : '🐋 Рейд окончен').setDescription(text)], attachments: [] }).catch(() => {});
}

/* ---------- кнопки ---------- */
export async function onComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('ar8:')) return false;
  const r = raid;
  if (!r || (r.msg && it.message?.id !== r.msg.id)) { await eph(it, '🌊 Вода спокойна. Левиафан ушёл.'); return true; }
  const uid = it.user.id;
  const f = r.p[uid] ||= { uid, hp: 100, dmg: 0, last: 0, act: 0, harp: 0 };
  const now = Date.now();
  const act = id.slice(4);
  if (f.hp <= 0 && act !== 'heal') { await eph(it, '💀 Ты выбыл(а) — пусть кто-нибудь тебя вылечит (💉).'); return true; }
  if (now - f.act < ACT_CD) { await eph(it, `⏳ Переводишь дух… ещё ${Math.ceil((ACT_CD - (now - f.act)) / 1000)} с`); return true; }
  if (act === 'harpoon' && now - f.harp < HARPOON_CD) { await eph(it, `🎣 Гарпун перезаряжается — ${Math.ceil((HARPOON_CD - (now - f.harp)) / 1000)} с`); return true; }
  await it.deferUpdate().catch(() => {});
  f.act = now; f.last = now;
  const who = nameOf(uid);
  if (act === 'hit') {
    if (r.under) r.log.push(`🫧 ${who} бьёт по воде — Левиафан под водой!`);
    else {
      const crit = crypto.randomInt(100) < 10;
      const d = rnd(8, 16) * (crit ? 2 : 1);
      r.hp -= d; f.dmg += d;
      r.log.push(`⚔️ ${who} −${d}${crit ? ' 💥 крит!' : ''}`);
    }
  } else if (act === 'shield') {
    r.shield = Math.min(60, r.shield + 8);
    r.log.push(`🛡️ ${who} поднимает щит (команда: ${r.shield})`);
  } else if (act === 'heal') {
    const target = fighters().filter((x) => x.hp < 100).sort((a, b) => a.hp - b.hp)[0];
    if (!target) r.log.push(`💉 ${who} готов(а) лечить, но все целы`);
    else if (target.uid === uid && f.hp <= 0) { r.log.push(`💀 ${who} не может вылечить себя сам(а)`); }
    else { const h = target.uid === uid ? 15 : 35; target.hp = Math.min(100, Math.max(target.hp, 0) + h); r.log.push(`💉 ${who} лечит ${nameOf(target.uid)} +${h}`); }
  } else if (act === 'harpoon') {
    f.harp = now;
    const d = rnd(15, 25);
    r.hp -= d; f.dmg += d;
    const was = r.under; r.under = false;
    r.log.push(`🎣 ${who} всаживает гарпун −${d}${was ? ' — и **вытаскивает Левиафана из воды!**' : ''}`);
  }
  setPhase();
  if (r.hp <= 0) await finish(true);
  else flush(act === 'harpoon');
  return true;
}

/* ---------- память и восстановление ---------- */
export function prompt() {
  if (raid) return '\nПРЯМО СЕЙЧАС: в чате идёт рейд на Левиафана, морское чудовище. Подбадривай бойцов, если о нём говорят.';
  const l = kv.get('ar8:last');
  if (!l || Date.now() - l.ts > 2 * 864e5) return '';
  return `\nНЕДАВНЕЕ (${fmtDate(l.ts)}): в полнолуние ${l.by} вытащил(а) на удочку Левиафана; ${l.win ? `его победили (${l.names.join(', ')})` : 'он ушёл в глубину непобеждённым'}. Можешь вспомнить к месту.`;
}
export function recover(send) {
  const s = kv.get('ar8:raid');
  if (!s) return;
  kv.set('ar8:raid', null);
  send?.({ content: '🌊 Пока Клод перезагружался, Левиафан ушёл в глубину. Луна ещё вернётся…', allowedMentions: { parse: [] } })?.catch?.(() => {});
}
export const __state = () => raid;
