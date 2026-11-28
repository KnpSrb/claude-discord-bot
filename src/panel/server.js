import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  db, DATA_DIR, getUser, allUsers, updateUser, userFacts, addFact, updateFact, deleteFact, clearFacts, totalUserMessages,
} from '../db.js';
import { getSettings, updateSettings, publicSettings, PROVIDERS, resetPersona, DEFAULT_PERSONA } from '../settings.js';
import { getMood, setMood, moodHistory, MOODS } from '../mood.js';
import { relationLabel, maybeExtract, mergeFact } from '../memory.js';
import { ingest, respond, recordBotMessage, messageCounts } from '../brain.js';
import { chat, listModels, modelHealth } from '../ai.js';
import { startAnalyze, analyzeStatus, analyzeEstimate } from '../analyze.js';
import { stats } from '../stats.js';
import { SPRITE_DIR, SPRITE_INFO, AVATAR_PATH, BANNER_PATH } from '../sprites.js';
import { getStatus, getChannels, setAvatar, setBanner, setUsername, botUserId } from '../bot.js';
import { bus, recentLogs, info, warn } from '../logger.js';
import { interactionGraph, topWords } from '../social.js';
import { getLevel, xpFor, userAchievements, leaderboard, ACHIEVEMENTS, tierForLevel } from '../levels.js';
import { buildSummary, postSummary } from '../scheduler.js';
import { getSession, createSession, deleteSession, consumeLoginToken, peekLoginToken, purgeBotSessions, BOT_UA, listSessions, revokeSession } from '../auth.js';
import { usageToday } from '../ai.js';
import { voiceNow, voiceLeaderboard, voiceStats } from '../voice.js';
import { userEvents, deleteEvent } from '../events.js';
import { toxicityInfo, unignore } from '../brain.js';
import { backupDir, listBackups, runBackup, cloudDir, listCloud } from '../backup.js';
import { buildWeekly, postWeekly } from '../scheduler.js';
import { renderMeme } from '../meme.js';
import { listThoughts, getThought, recordThought } from '../thoughts.js';
import { userWrappedPng, renderServerWrapped, serverStats } from '../wrapped.js';
import { wallet, richList, outfitState, refreshOutfit, SHOP } from '../economy.js';
import { ACCESSORIES, getOutfit } from '../sprites.js';
import { allBirthdays, getBirthday } from '../community.js';
import { festive, daysToNewYear } from '../seasonal.js';
import { kv } from '../db.js';
import { economyReport } from '../econstats.js';
import { renderSlotGif, renderWheelGif, renderCoinGif, MACHINES } from '../slots.js';
import { friendCandidates, friendLog, composeFriendMessage, reachOut } from '../friends.js';
import { featureBot, featureCtx } from '../features.js';
import { autoPostStats, autoPostLog, TYPES as AUTOPOST_TYPES } from '../autopost.js';
import { banPanel, banSetConfig, banCheck } from '../banwords.js';
import { renderModGif, modGifCatalog } from '../modgifs.js';
import { chatModPanel, chatModSetConfig, chatModForgive, scanHistory, lastScan, scanDismiss, manualTimeout } from '../chatmod.js';
import { panelState as vmState, panelUtterances as vmUtt, panelTest as vmTest, panelClearStrikes as vmClear, panelSetConfig as vmSet, panelClearJournal as vmClearJournal, panelAsrTest as vmAsrTest } from '../voicemod.js';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');

function panelPassword() {
  if (process.env.PANEL_PASSWORD?.trim()) return process.env.PANEL_PASSWORD.trim();
  const file = path.join(DATA_DIR, 'panel-password.txt');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(6).toString('hex'));
  const pw = fs.readFileSync(file, 'utf8').trim();
  warn(`PANEL_PASSWORD не задан — временный пароль панели: ${pw} (сохранён в data/panel-password.txt)`);
  return pw;
}

const cookie = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]));
const clientIp = (req) => req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || '';
const isHttps = (req) => req.headers['x-forwarded-proto'] === 'https' || req.secure;
function setSid(req, res, sid) {
  res.setHeader('Set-Cookie', `sid=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${90 * 86400}${isHttps(req) ? '; Secure' : ''}`);
}

export function startPanel() {
  const PASSWORD = panelPassword();
  const app = express();
  app.use(express.json({ limit: '12mb' }));
  app.use(express.static(PUBLIC));
  app.use('/sprites', express.static(SPRITE_DIR));
  app.get('/avatar.png', (_, res) => res.sendFile(AVATAR_PATH));
  app.get('/banner.png', (_, res) => res.sendFile(BANNER_PATH));

  const VIEW_PASSWORD = process.env.PANEL_VIEW_PASSWORD?.trim() || '';
  const sessionOf = (req) => (req._session !== undefined ? req._session : (req._session = getSession(cookie(req).sid)));
  const roleOf = (req) => sessionOf(req)?.role;
  const authed = (req) => !!roleOf(req);
  const eq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
  const attempts = new Map();

  // вход по личной ссылке из Discord (/panel).
  // Ссылка одноразовая, поэтому GET её НЕ тратит: Discord (и другие мессенджеры) сами открывают ссылку,
  // чтобы нарисовать превью, и раньше «входили» вместо человека. GET отдаёт страничку, которая сама
  // отправляет POST, — его делает только настоящий браузер.
  const purged = purgeBotSessions();
  if (purged) info(`Панель: удалено сессий предпросмотрщиков ссылок: ${purged}`);
  const page = (body) => `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Вход на сайт Клода</title><meta property="og:title" content="🔑 Вход на сайт Клода"><meta property="og:description" content="Личная ссылка из /panel — открой её сам, и ты на сайте.">
<style>body{font-family:system-ui,sans-serif;background:#17130f;color:#f3ebe1;display:grid;place-items:center;min-height:100vh;margin:0}main{text-align:center;padding:24px;max-width:420px}
button{font:inherit;font-size:18px;padding:12px 28px;border-radius:10px;border:0;background:#d97757;color:#fff;cursor:pointer}img{image-rendering:pixelated;border-radius:16px}</style></head>
<body><main><img src="/avatar.png" width="96" height="96" alt="">${body}</main></body></html>`;
  const expired = () => page('<h1 style="font-size:20px">Ссылка устарела или уже использована</h1><p>Напиши <b>/panel</b> в Discord ещё раз — придёт новая.</p>');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  app.get('/login', (req, res) => {
    if (getSettings().panel?.friendLogin === false) return res.status(403).send('Вход по ссылке выключен');
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    if (!peekLoginToken(req.query.t)) return res.status(401).send(expired());
    res.send(page(`<h1 style="font-size:22px">Входим на сайт Клода…</h1>
<form method="POST" action="/login" id="f"><input type="hidden" name="t" value="${esc(req.query.t)}"><button type="submit">Войти</button></form>
<script>document.getElementById('f').submit()</script>`));
  });
  app.post('/login', express.urlencoded({ extended: false }), (req, res) => {
    if (getSettings().panel?.friendLogin === false) return res.status(403).send('Вход по ссылке выключен');
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    if (BOT_UA.test(req.headers['user-agent'] || '')) return res.status(403).send(expired());
    const t = consumeLoginToken(req.body?.t);
    if (!t) return res.status(401).send(expired());
    const sid = createSession({ role: t.role, userId: t.user_id, name: t.name, method: 'discord', ip: clientIp(req), ua: req.headers['user-agent'] || '' });
    setSid(req, res, sid);
    info(`Панель: ${t.name} вошёл по ссылке из Discord (${t.role === 'admin' ? 'админ' : 'друг'})`);
    res.redirect(303, t.role === 'admin' ? '/#overview' : `/#user/${encodeURIComponent(t.user_id)}`);
  });

  app.post('/api/login', (req, res) => {
    const ip = clientIp(req);
    const a = attempts.get(ip) || { n: 0, t: Date.now() };
    if (Date.now() - a.t > 10 * 60000) { a.n = 0; a.t = Date.now(); }
    if (a.n >= 10) return res.status(429).json({ error: 'Слишком много попыток, подожди 10 минут' });
    const given = String(req.body?.password || '');
    const role = eq(given, PASSWORD) ? 'admin' : VIEW_PASSWORD && eq(given, VIEW_PASSWORD) ? 'viewer' : null;
    if (!role) {
      a.n++; attempts.set(ip, a);
      return res.status(401).json({ error: 'Неверный пароль' });
    }
    const sid = createSession({ role, name: role === 'admin' ? 'Админ (пароль)' : 'Гость (пароль)', ip, ua: req.headers['user-agent'] || '' });
    setSid(req, res, sid);
    res.json({ ok: true });
  });
  app.post('/api/logout', (req, res) => { deleteSession(cookie(req).sid); res.setHeader('Set-Cookie', 'sid=; Path=/; Max-Age=0'); res.json({ ok: true }); });
  app.get('/api/me', (req, res) => {
    const s = sessionOf(req);
    res.json({ authed: !!s, role: s?.role || null, userId: s?.user_id || null, name: s?.name || null });
  });

  app.use('/api', (req, res, next) => (authed(req) ? next() : res.status(401).json({ error: 'Нужен вход' })));
  // режим «только просмотр»: любые изменения запрещены
  app.use('/api', (req, res, next) => (req.method === 'GET' || roleOf(req) === 'admin'
    ? next() : res.status(403).json({ error: 'Режим только для просмотра' })));

  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (e) { res.status(500).json({ error: e.message }); }
  };

  /* ---------- обзор ---------- */
  app.get('/api/overview', wrap(() => ({
    status: getStatus(), mood: getMood(), stats: stats.all(), counts: messageCounts(), logs: recentLogs().slice(-60),
    sprites: SPRITE_INFO, moods: MOODS,
  })));
  app.get('/api/logs', wrap(() => recentLogs()));

  /* ---------- настроение ---------- */
  app.get('/api/mood', wrap(() => getMood()));
  app.post('/api/mood', wrap((req) => setMood(req.body || {})));
  app.get('/api/mood/history', wrap((req) => moodHistory(Number(req.query.hours || 24) * 3.6e6)));

  /* ---------- настройки ---------- */
  app.get('/api/settings', wrap((req) => ({ settings: roleOf(req) === 'admin' ? publicSettings() : { ...publicSettings(), ai: { ...publicSettings().ai, keyPreview: '' } }, providers: PROVIDERS, defaultPersona: DEFAULT_PERSONA })));
  app.post('/api/settings', wrap((req) => {
    const patch = req.body || {};
    if (patch.ai) {
      if (patch.ai.clearKey) patch.ai.apiKey = '';
      else if (!patch.ai.apiKey) delete patch.ai.apiKey;
      delete patch.ai.clearKey; delete patch.ai.hasKey; delete patch.ai.keyPreview; delete patch.ai.backupKeys;
      if (patch.ai.keys) {
        const keys = { ...(getSettings().ai.keys || {}) };
        for (const [p, k] of Object.entries(patch.ai.keys)) if (k === null) delete keys[p]; else if (k) keys[p] = String(k).trim();
        patch.ai.keys = keys;
      }
    }
    updateSettings(patch);
    info('Настройки сохранены');
    return { settings: publicSettings() };
  }));
  app.post('/api/persona/reset', wrap(() => { resetPersona(); return { settings: publicSettings() }; }));
  app.get('/api/models', wrap(async (req) => ({ models: await listModels(req.query.provider) })));
  app.post('/api/ai-test', wrap(async () => {
    const r = await chat([{ role: 'user', content: 'Ответь одним коротким весёлым предложением: ты на связи?' }], { maxTokens: 60 });
    return { ok: true, text: r.text, model: r.model, latency: r.latency };
  }));
  app.get('/api/channels', wrap(() => ({
    discord: getChannels(),
    known: db.prepare(`SELECT channel_id AS id, MAX(channel_name) AS name, COUNT(*) AS n FROM messages GROUP BY channel_id ORDER BY n DESC`).all(),
  })));
  app.post('/api/avatar', wrap(async () => ({ ok: await setAvatar(true) })));
  app.post('/api/banner', wrap(async () => ({ ok: await setBanner(true) })));
  app.post('/api/username', wrap(async (req) => { await setUsername(String(req.body?.name || 'claude')); return { ok: true }; }));

  /* ---------- лимиты, войс, бэкапы, итог недели, мемы ---------- */
  app.get('/api/usage', wrap(() => usageToday()));
  app.get('/api/voice', wrap(() => ({ now: voiceNow(), week: voiceLeaderboard(7), month: voiceLeaderboard(30) })));
  app.delete('/api/events/:id', wrap((req) => { deleteEvent(Number(req.params.id)); return { ok: true }; }));
  app.post('/api/users/:id/unignore', wrap((req) => { unignore(req.params.id); return { ok: true }; }));
  app.get('/api/backups', wrap(() => ({ dir: backupDir(), list: listBackups(), cloud: cloudDir(), cloudList: listCloud() })));
  app.post('/api/backups', wrap(() => runBackup('вручную из панели')));
  app.post('/api/weekly/preview', wrap(async () => (await buildWeekly()) || { empty: true }));
  app.get('/api/autopost', wrap(() => ({ stats: autoPostStats(), log: autoPostLog() })));
  app.post('/api/autopost/now', wrap((req) => { const t = String(req.body?.type || ''); kv.set('autoPost:now', AUTOPOST_TYPES.includes(t) ? t : true); return { ok: true }; }));
  app.post('/api/weekly/send', wrap(async () => ({ ok: await postWeekly() })));
  app.get('/api/meme', (req, res) => {
    const png = renderMeme({ top: String(req.query.top || '').slice(0, 120), bottom: String(req.query.bottom || '').slice(0, 120), mood: String(req.query.mood || 'happy') });
    res.type('png').send(png);
  });

  /* ---------- мысли Клода (только админ) ---------- */
  const adminOnly = (req, res, next) => (roleOf(req) === 'admin' ? next() : res.status(403).json({ error: 'Только для админа' }));
  /* ---------- 🎙️ голосовая модерация (только админ: тут тексты чужой речи) ---------- */
  app.get('/api/voicemod', adminOnly, wrap(() => vmState()));
  app.get('/api/voicemod/utterances', adminOnly, wrap((req) => vmUtt({ filter: String(req.query.filter || 'all'), q: String(req.query.q || '').slice(0, 100), before: Number(req.query.before) || 0, limit: Number(req.query.limit) || 100 })));
  app.post('/api/voicemod/test', adminOnly, wrap((req) => vmTest(String(req.body?.text || '').slice(0, 500), { ai: !!req.body?.ai })));
  app.post('/api/voicemod/config', adminOnly, wrap((req) => vmSet(req.body || {})));
  app.post('/api/voicemod/strikes/:id/clear', adminOnly, wrap((req) => vmClear(String(req.params.id))));
  app.post('/api/voicemod/journal/clear', adminOnly, wrap(() => vmClearJournal()));
  /* ---------- 🎞️ гифки модерации (галерея) ---------- */
  app.get('/api/modgif/catalog', adminOnly, wrap(() => modGifCatalog()));
  app.get('/api/modgif', adminOnly, (req, res) => {
    try {
      const q = req.query, s = (v) => (v ? String(v).slice(0, 40) : undefined);
      const sub = q.sub ? String(q.sub).slice(0, 60).split('|').map((x) => x.trim()).filter(Boolean).slice(0, 2) : undefined;
      const k = Math.max(0, Math.min(10, Number(q.k) || 7));
      const g = renderModGif(s(q.kind) || 'kick', { variant: s(q.variant), style: s(q.style), k, max: 10, level: k || 1, guilty: q.guilty !== '0', sub: sub?.length ? sub : undefined });
      res.set('Cache-Control', 'no-store').set('X-Variant', g.variant).set('X-Style', g.style).type('image/gif').send(g.buf);
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
  app.get('/api/banwords', adminOnly, wrap(() => banPanel()));
  app.post('/api/banwords/config', adminOnly, wrap((req) => banSetConfig(req.body || {})));
  app.post('/api/banwords/test', adminOnly, wrap((req) => banCheck(String(req.body?.text || '').slice(0, 2000))));
  app.get('/api/chatmod', adminOnly, wrap(() => chatModPanel()));
  app.post('/api/chatmod/config', adminOnly, wrap((req) => chatModSetConfig(req.body || {})));
  app.get('/api/chatmod/scan', adminOnly, wrap(() => lastScan()));
  app.post('/api/chatmod/scan', adminOnly, wrap((req) => scanHistory(Number(req.body?.limit) || 250)));
  app.post('/api/chatmod/scan/ok/:id', adminOnly, wrap((req) => scanDismiss(String(req.params.id))));
  app.post('/api/chatmod/timeout', adminOnly, wrap((req) => manualTimeout(String(req.body?.uid || ''), Number(req.body?.minutes) || 60, String(req.body?.reason || 'решение из панели').slice(0, 300))));
  app.post('/api/chatmod/forgive/:id', adminOnly, wrap((req) => chatModForgive(String(req.params.id))));
  app.post('/api/voicemod/asr-test', adminOnly, express.raw({ type: 'application/octet-stream', limit: '12mb' }), wrap((req) => {
    if (!Buffer.isBuffer(req.body) || req.body.length < 1000) throw new Error('Пустая запись');
    return vmAsrTest(req.body, Number(req.query.rate) || 48000);
  }));
  app.get('/api/thoughts', adminOnly, wrap((req) => listThoughts(Math.min(300, Number(req.query.limit) || 100))));
  app.get('/api/thoughts/:id', adminOnly, wrap((req, res) => getThought(Number(req.params.id)) || (res.status(404), { error: 'Нет такой записи' })));

  /* ---------- развлечения: монеты, наряд, ДР, стена славы, Wrapped ---------- */
  app.get('/api/fun', wrap(() => ({
    rich: richList(20),
    outfit: { state: outfitState(), current: getOutfit(), accessories: Object.fromEntries(Object.entries(ACCESSORIES).map(([k, a]) => [k, { slot: a.slot, ru: a.ru, emoji: a.emoji }])) },
    shop: SHOP,
    festive: festive(), daysToNewYear: daysToNewYear(),
    birthdays: allBirthdays(),
    stars: db.prepare('SELECT s.*, u.display_name FROM starboard s LEFT JOIN users u ON u.id = s.author_id ORDER BY s.stars DESC, s.ts DESC LIMIT 20').all(),
    wordle: db.prepare(`SELECT user_id, COUNT(*) AS wins, AVG(json_array_length(guesses)) AS avg FROM wordle WHERE solved = 1 GROUP BY user_id ORDER BY wins DESC LIMIT 10`).all()
      .map((r) => ({ ...r, name: getUser(r.user_id)?.display_name || '?' })),
  })));
  app.post('/api/outfit', wrap((req) => {
    const { slot, item, hours = 24 } = req.body || {};
    if (!['head', 'face', 'neck'].includes(slot)) throw new Error('Неизвестный слот');
    const o = outfitState();
    if (item && ACCESSORIES[item]?.slot === slot) o[slot] = { item, until: Date.now() + Math.min(24 * 30, Number(hours) || 24) * 3.6e6, by: 'panel' };
    else delete o[slot];
    kv.set('outfit', o);
    refreshOutfit();
    return { ok: true, current: getOutfit() };
  }));
  const wrappedCache = new Map();
  app.get('/api/wrapped/server.png', (req, res) => {
    try { res.type('png').send(renderServerWrapped(serverStats(Number(req.query.year) || new Date().getFullYear()))); } catch (e) { res.status(500).send(e.message); }
  });
  app.get('/api/wrapped/:id.png', async (req, res) => {
    try {
      const year = Number(req.query.year) || new Date().getFullYear();
      const key = `${req.params.id}:${year}`;
      const c = wrappedCache.get(key);
      if (c && Date.now() - c.at < 10 * 60e3) return res.type('png').send(c.png);
      const { png } = await userWrappedPng(req.params.id, year);
      wrappedCache.set(key, { png, at: Date.now() });
      res.type('png').send(png);
    } catch (e) { res.status(500).send(e.message); }
  });

  /* ---------- экономика ---------- */
  app.get('/api/economy', wrap((req) => economyReport(Math.min(365, Math.max(7, Number(req.query.days) || 30)))));
  // превью автоматов (финальный кадр) для страницы экономики
  app.get('/api/casino/preview/:game.png', (req, res) => {
    try {
      const g = req.params.game;
      let png;
      if (MACHINES[g]) { const ids = MACHINES[g].symbols.map((x) => x.id); const top = ids[ids.length - 1]; png = renderSlotGif(g, [top, top, top], { bet: 10, win: 0, label: MACHINES[g].name.replace(/^\S+\s/, '') }, { png: true }); }
      else if (g === 'wheel') png = renderWheelGif(10, { bet: 10, win: 100 }, { png: true });
      else if (g === 'coinflip') png = renderCoinGif('heads', { bet: 10, win: 19, choice: 'heads' }, { png: true });
      else return res.status(404).end();
      res.set('Cache-Control', 'max-age=3600').type('png').send(png);
    } catch (e) { res.status(500).send(e.message); }
  });

  /* ---------- Клод сам пишет друзьям ---------- */
  app.get('/api/friends', wrap(() => ({
    candidates: friendCandidates().map((u) => ({ id: u.id, name: u.display_name, affinity: u.affinity, relation: relationLabel(u), ready: u.ready, cooldownLeft: u.cooldownLeft, lastSeen: u.last_seen })),
    log: friendLog(),
  })));
  app.post('/api/friends/:id/preview', wrap(async (req) => composeFriendMessage(req.params.id)));
  app.post('/api/friends/:id/send', wrap(async (req) => {
    const bot = featureBot();
    if (!bot?.isReady()) throw new Error('Бот не подключён к Discord');
    return reachOut(bot, req.params.id, featureCtx());
  }));

  /* ---------- кто заходил в панель ---------- */
  app.get('/api/sessions', wrap((req, res) => {
    if (roleOf(req) !== 'admin') { res.status(403); return { error: 'Только для админа' }; }
    const mine = sessionOf(req)?.sid;
    return listSessions().map((s) => ({ ...s, current: s.id === mine }));
  }));
  app.delete('/api/sessions/:id', wrap((req) => { revokeSession(req.params.id); return { ok: true }; }));

  /* ---------- связи, слова, уровни, сводка ---------- */
  app.get('/api/graph', wrap(() => interactionGraph({ botId: botUserId() })));
  app.get('/api/words', wrap((req) => topWords(req.query.user || null, Math.min(80, Number(req.query.limit) || 50))));
  app.get('/api/leaderboard', wrap(() => leaderboard(50).map((r) => ({ ...r, tier: tierForLevel(r.level), next: xpFor(r.level + 1), cur: xpFor(r.level) }))));
  app.get('/api/achievements', wrap(() => ACHIEVEMENTS.filter((a) => !a.secret || db.prepare('SELECT 1 FROM achievements WHERE code = ?').get(a.code)).map(({ test, ...a }) => ({
    ...a, owners: db.prepare('SELECT COUNT(*) AS n FROM achievements WHERE code = ?').get(a.code).n,
  }))));
  app.post('/api/summary/preview', wrap(async () => {
    const s = await buildSummary({ from: Date.now() - 864e5, to: Date.now(), title: '📰 Что было за последние сутки' });
    if (!s) return { empty: true };
    return { ...s, chart: 'data:image/png;base64,' + s.chart.toString('base64'), gif: '/sprites/' + path.basename(s.gif) };
  }));
  app.post('/api/summary/send', wrap(async () => ({ ok: await postSummary({ last24h: true }) })));

  /* ---------- анализ всего чата ---------- */
  app.get('/api/analyze', wrap((req) => ({
    status: analyzeStatus(),
    estimate: analyzeEstimate({ maxChunks: Number(req.query.chunks) || 3 }),
    models: modelHealth(),
  })));
  app.post('/api/analyze', wrap((req) => startAnalyze({
    fetchHistory: req.body?.fetchHistory !== false,
    maxChunks: Math.max(1, Math.min(10, Number(req.body?.maxChunks) || 3)),
  })));

  /* ---------- пользователи ---------- */
  app.get('/api/users', wrap(() => {
    const total = totalUserMessages() || 1;
    const fc = Object.fromEntries(db.prepare('SELECT user_id, COUNT(*) AS n FROM facts GROUP BY user_id').all().map((r) => [r.user_id, r.n]));
    return allUsers().map((u) => ({ ...u, relation: relationLabel(u), share: u.msg_count / total, facts: fc[u.id] || 0 }));
  }));

  app.get('/api/users/:id', wrap((req, res) => {
    const u = getUser(req.params.id);
    if (!u) { res.status(404); return { error: 'Нет такого пользователя' }; }
    const total = totalUserMessages() || 1;
    const tz = getSettings().personality.timezone;
    const times = db.prepare('SELECT created_at FROM messages WHERE author_id = ? ORDER BY created_at DESC LIMIT 5000').all(u.id);
    const hours = new Array(24).fill(0);
    const fmt = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: tz });
    for (const t of times) hours[Number(fmt.format(new Date(t.created_at))) % 24]++;
    const channels = db.prepare('SELECT MAX(channel_name) AS name, COUNT(*) AS n FROM messages WHERE author_id = ? GROUP BY channel_id ORDER BY n DESC').all(u.id);
    const rank = db.prepare('SELECT COUNT(*) AS r FROM users WHERE msg_count > ?').get(u.msg_count).r + 1;
    const firstTs = db.prepare('SELECT MIN(created_at) AS t FROM messages WHERE is_bot = 0').get().t || u.first_seen;
    const allSince = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE is_bot = 0 AND created_at >= ?').get(u.first_seen).n || 1;
    return {
      user: { ...u, relation: relationLabel(u) },
      level: { ...getLevel(u.id), cur: xpFor(getLevel(u.id).level), next: xpFor(getLevel(u.id).level + 1), tier: tierForLevel(getLevel(u.id).level) },
      achievements: userAchievements(u.id).map(({ test, ...a }) => a),
      voice: voiceStats(u.id, 30),
      events: userEvents(u.id),
      toxicity: toxicityInfo(u.id),
      coins: wallet(u.id),
      birthday: getBirthday(u.id) || null,
      facts: userFacts(u.id),
      total, share: u.msg_count / total, shareSinceJoin: u.msg_count / allSince, rank, usersCount: allUsers().length, firstTs,
      hours, channels,
      affinityLog: db.prepare('SELECT ts, affinity FROM affinity_log WHERE user_id = ? ORDER BY ts DESC LIMIT 300').all(u.id).reverse(),
    };
  }));

  app.get('/api/users/:id/messages', wrap((req) => {
    const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
    const limit = Math.min(Number(req.query.limit) || 40, 200);
    const msgs = db.prepare('SELECT * FROM messages WHERE author_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT ?').all(req.params.id, before, limit);
    const replies = msgs.length ? db.prepare(`SELECT * FROM messages WHERE is_bot = 1 AND reply_to IN (${msgs.map(() => '?').join(',')})`).all(...msgs.map((m) => m.id)) : [];
    const rmap = new Map(replies.map((r) => [r.reply_to, r]));
    // порядковый номер сообщения среди всех сообщений чата
    const pos = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE created_at <= ?');
    return msgs.map((m) => ({ ...m, botReply: rmap.get(m.id) || null, globalIndex: pos.get(m.created_at).n }));
  }));

  app.patch('/api/users/:id', wrap((req) => {
    const b = req.body || {};
    const f = {};
    for (const k of ['summary', 'notes']) if (typeof b[k] === 'string') f[k] = b[k].slice(0, 2000);
    if (typeof b.affinity === 'number') f.affinity = Math.max(-1, Math.min(1, b.affinity));
    if (typeof b.ignored === 'boolean') f.ignored = b.ignored ? 1 : 0;
    return updateUser(req.params.id, f);
  }));
  app.post('/api/users/:id/facts', wrap((req) => ({ id: mergeFact(req.params.id, String(req.body?.fact || ''), 'manual') })));
  app.post('/api/users/:id/extract', wrap(async (req) => { await maybeExtract(req.params.id, true); return { facts: userFacts(req.params.id), user: getUser(req.params.id) }; }));
  app.delete('/api/users/:id/memory', wrap((req) => { clearFacts(req.params.id); updateUser(req.params.id, { summary: '' }); return { ok: true }; }));
  app.delete('/api/users/:id', wrap((req) => {
    const id = req.params.id;
    clearFacts(id);
    db.prepare('DELETE FROM messages WHERE author_id = ?').run(id);
    db.prepare('DELETE FROM affinity_log WHERE user_id = ?').run(id);
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    info(`Удалены все данные пользователя ${id}`);
    return { ok: true };
  }));
  app.patch('/api/facts/:id', wrap((req) => { updateFact(Number(req.params.id), req.body || {}); return { ok: true }; }));
  app.delete('/api/facts/:id', wrap((req) => { deleteFact(Number(req.params.id)); return { ok: true }; }));

  /* ---------- сообщения ---------- */
  app.get('/api/messages', wrap((req) => {
    const where = [], args = [];
    if (req.query.channel) { where.push('channel_id = ?'); args.push(req.query.channel); }
    if (req.query.user) { where.push('author_id = ?'); args.push(req.query.user); }
    if (req.query.q) { where.push('content LIKE ?'); args.push(`%${req.query.q}%`); }
    if (req.query.before) { where.push('created_at < ?'); args.push(Number(req.query.before)); }
    const limit = Math.min(Number(req.query.limit) || 60, 300);
    const rows = db.prepare(`SELECT * FROM messages ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ?`).all(...args, limit);
    return rows.reverse();
  }));
  app.get('/api/messages/:id/context', wrap((req) => {
    const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.id);
    if (!m) return [];
    const n = Math.min(Number(req.query.n) || 6, 30);
    const before = db.prepare('SELECT * FROM messages WHERE channel_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT ?').all(m.channel_id, m.created_at, n).reverse();
    const after = db.prepare('SELECT * FROM messages WHERE channel_id = ? AND created_at > ? ORDER BY created_at ASC LIMIT ?').all(m.channel_id, m.created_at, n);
    return [...before, m, ...after];
  }));

  /* ---------- тест-чат ---------- */
  app.post('/api/test-chat', wrap(async (req) => {
    const name = String(req.body?.name || 'Админ').slice(0, 32);
    const text = String(req.body?.text || '').slice(0, 2000);
    if (!text.trim()) throw new Error('Пустое сообщение');
    const data = {
      id: `panel-${Date.now()}`, channelId: 'panel-test', channelName: 'тест-чат-панели', guildId: null,
      authorId: `panel-${name}`, authorName: name, username: name, content: text, isBot: false, isDM: false,
      replyTo: null, replyToBot: false, mentionsBot: true, mentions: [], createdAt: Date.now(),
      images: (Array.isArray(req.body?.images) ? req.body.images : []).filter((u) => typeof u === 'string' && u.startsWith('data:image/')).slice(0, 3).map((url) => ({ url, name: 'image' })),
    };
    const ing = ingest(data);
    const r = await respond(data, [data], botUserId());
    recordBotMessage({ id: `panel-bot-${Date.now()}`, target: data, text: r.text, image: r.image, botId: botUserId(), botName: getSettings().botName });
    recordThought({ data, batch: [data], res: r, reason: 'Тест-чат в панели' });
    return { text: r.text, image: r.image ? `/sprites/${r.image}.png` : null, react: r.react, meta: r.meta, sentiment: ing.sent };
  }));

  /* ---------- live-события ---------- */
  app.get('/api/events', (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const send = (type) => (data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    const handlers = Object.fromEntries(['log', 'message', 'mood', 'stats', 'status', 'analyze', 'thought'].map((t) => [t, send(t)]));
    let lastMood = 0, lastStats = 0;
    const throttled = {
      ...handlers,
      mood: (d) => { if (Date.now() - lastMood > 1000) { lastMood = Date.now(); handlers.mood(d); } },
      stats: (d) => { if (Date.now() - lastStats > 2000) { lastStats = Date.now(); handlers.stats(d); } },
    };
    for (const [t, h] of Object.entries(throttled)) bus.on(t, h);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clearInterval(ping); for (const [t, h] of Object.entries(throttled)) bus.off(t, h); });
  });

  const port = Number(process.env.PANEL_PORT) || 3000;
  const host = process.env.PANEL_HOST || '127.0.0.1';
  app.listen(port, host, () => info(`Веб-панель: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`));
}
