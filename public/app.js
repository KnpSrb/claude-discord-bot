/* claude — веб-панель (vanilla JS) */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pct = (x) => Math.round(x * 100);
const fmtNum = (n) => (n || 0).toLocaleString('ru-RU');
const fmtTime = (ts) => new Date(ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const ago = (ts) => {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'только что';
  if (s < 3600) return `${Math.floor(s / 60)} мин назад`;
  if (s < 86400) return `${Math.floor(s / 3600)} ч назад`;
  return `${Math.floor(s / 86400)} дн назад`;
};
const dur = (ms) => { const h = Math.floor(ms / 3.6e6), m = Math.floor((ms % 3.6e6) / 60000); return h ? `${h} ч ${m} мин` : `${m} мин`; };

function toast(text, ms = 2600) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = text;
  document.body.append(t);
  setTimeout(() => t.remove(), ms);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401 && !path.includes('login')) { showLogin(); throw new Error('Нужен вход'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

const state = { sprites: {}, moods: {}, settings: null, providers: {}, users: [], lastMood: null };

/* ---------------- вход ---------------- */
function showLogin() { $('#app').classList.add('hidden'); $('#login').classList.remove('hidden'); $('#pw').focus(); }
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await api('/api/login', { body: { password: $('#pw').value } }); $('#loginErr').textContent = ''; boot(); }
  catch (err) { $('#loginErr').textContent = err.message; }
});
$('#logout').onclick = async () => { await api('/api/logout', { body: {} }).catch(() => {}); location.reload(); };

/* ---------------- роутер ---------------- */
const views = { overview: renderOverview, mood: renderMood, users: renderUsers, user: renderUser, social: renderSocial, levels: renderLevels, fun: renderFun, economy: renderEconomy, thoughts: renderThoughts, voicemod: renderVoiceMod, log: renderLog, test: () => drawMeme(), settings: renderSettings };
function route() {
  const [page, arg] = (location.hash.slice(1) || 'overview').split('/');
  if (page === 'me') { location.hash = state.userId ? `user/${encodeURIComponent(state.userId)}` : 'overview'; return; }
  let view = views[page] ? page : 'overview';
  if (state.role !== 'admin' && (view === 'test' || view === 'settings' || view === 'thoughts' || view === 'voicemod')) view = 'overview';
  $$('[data-view]').forEach((s) => s.classList.toggle('hidden', s.dataset.view !== view));
  $$('nav a').forEach((a) => a.classList.toggle('active', a.dataset.page === (view === 'user' ? 'users' : view)));
  views[view](arg && decodeURIComponent(arg));
  if (window.innerWidth <= 760) $('nav a.active')?.scrollIntoView({ inline: 'center', block: 'nearest' });
}
window.addEventListener('hashchange', route);

/* ---------------- общие элементы ---------------- */
const AXES = [
  ['valence', 'Радость', -1, 1, 'var(--accent)'],
  ['energy', 'Энергия', 0, 1, 'var(--blue)'],
  ['irritation', 'Раздражение', 0, 1, 'var(--bad)'],
  ['sociability', 'Общительность', 0, 1, 'var(--good)'],
];
function moodBars(m) {
  return AXES.map(([k, l, min, max, col]) => {
    const v = (m[k] - min) / (max - min);
    return `<div class="bar"><span>${l}</span><div class="track"><div class="fill" style="width:${pct(v)}%;background:${col}"></div></div><span class="num">${pct(v)}%</span></div>`;
  }).join('');
}

function applyMood(m) {
  state.lastMood = m;
  const src = `/sprites/${m.label}.png`;
  $('#sideSprite').src = src;
  $('#sideMood').textContent = `${m.emoji} ${m.ru}${m.locked ? ' 🔒' : ''}`;
  if (!$('[data-view=overview]').classList.contains('hidden')) {
    $('#ovSprite').src = src;
    $('#ovMoodName').textContent = `${m.emoji} ${m.ru}`.toUpperCase();
    $('#ovBars').innerHTML = moodBars(m);
    $('#ovReason').textContent = `Последнее: ${m.reason || '—'}${m.locked ? ' · настроение заморожено' : ''}`;
  }
  if (!$('[data-view=mood]').classList.contains('hidden')) {
    $('#mdSprite').src = src;
    $('#mdName').textContent = `${m.emoji} ${m.ru}`.toUpperCase();
    $('#mdReason').textContent = m.reason || '';
    $$('#mdSprites figure').forEach((f) => f.classList.toggle('cur', f.dataset.name === m.label));
  }
}

function setStatus(st) {
  const on = !!st?.online;
  $('#sideDot').classList.toggle('on', on);
  $('#sideStatus').textContent = on ? `${st.tag} · ${st.ping} мс` : 'Discord не подключён';
}

/* ---------------- графики ---------------- */
function lineChart(canvas, rows, hours) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement);
  const col = (v) => css.getPropertyValue(v).trim();
  const pad = { l: 34, r: 8, t: 8, b: 22 };
  const now = Date.now(), from = now - hours * 3.6e6;
  const X = (t) => pad.l + ((t - from) / (now - from)) * (w - pad.l - pad.r);
  const Y = (v) => pad.t + (1 - v) * (h - pad.t - pad.b);
  ctx.font = '11px Inter, sans-serif';
  ctx.fillStyle = col('--muted'); ctx.strokeStyle = col('--line'); ctx.lineWidth = 1;
  for (const v of [0, 0.5, 1]) {
    ctx.beginPath(); ctx.moveTo(pad.l, Y(v)); ctx.lineTo(w - pad.r, Y(v)); ctx.stroke();
    ctx.fillText(`${v * 100}%`, 2, Y(v) + 4);
  }
  const ticks = w < 500 ? 3 : 6;
  for (let i = 0; i <= ticks; i++) {
    const t = from + ((now - from) * i) / ticks;
    const d = new Date(t);
    const lbl = hours > 48 ? d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' }) : d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    ctx.fillText(lbl, Math.min(X(t) - 14, w - 40), h - 5);
  }
  if (!rows.length) { ctx.fillText('Пока нет данных — график появится со временем', pad.l + 10, h / 2); return; }
  const series = [
    ['valence', '--accent', (v) => (v + 1) / 2], ['energy', '--blue', (v) => v],
    ['irritation', '--bad', (v) => v], ['sociability', '--good', (v) => v],
  ];
  for (const [k, c, norm] of series) {
    ctx.strokeStyle = col(c); ctx.lineWidth = 2; ctx.beginPath();
    rows.forEach((r, i) => { const x = X(r.ts), y = Y(norm(r[k])); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
  }
}

function sparkline(canvas, points) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const ctx = canvas.getContext('2d'); ctx.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement);
  ctx.strokeStyle = css.getPropertyValue('--line'); ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
  if (points.length < 2) { ctx.fillStyle = css.getPropertyValue('--muted'); ctx.font = '11px Inter'; ctx.fillText('мало данных', 4, h / 2 - 6); return; }
  const t0 = points[0].ts, t1 = points[points.length - 1].ts || t0 + 1;
  ctx.strokeStyle = css.getPropertyValue('--accent'); ctx.lineWidth = 2; ctx.beginPath();
  points.forEach((p, i) => { const x = ((p.ts - t0) / (t1 - t0 || 1)) * (w - 4) + 2, y = (1 - (p.affinity + 1) / 2) * (h - 4) + 2; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.stroke();
}

/* ---------------- ОБЗОР ---------------- */
async function renderOverview() {
  const d = await api('/api/overview');
  state.sprites = d.sprites; state.moods = d.moods;
  applyMood(d.mood); setStatus(d.status);
  const st = d.status;
  $('#ovBot').innerHTML = st.online ? `
    <div class="row"><img class="ava" src="${esc(st.avatar)}" alt=""><div><b>${esc(st.tag)}</b><div class="hint">в сети ${dur(st.uptime)} · пинг ${st.ping} мс</div></div></div>
    <div class="hint">Серверы: ${st.guilds.map((g) => `<span class="badge">${esc(g.name)} · ${g.members}</span>`).join(' ') || '—'}</div>
    <a class="btn sm" href="${esc(st.invite)}" target="_blank" rel="noopener" style="text-align:center">➕ Пригласить на сервер</a>`
    : `<div><span class="dot"></span>Discord не подключён</div><div class="hint">Укажи <code>DISCORD_TOKEN</code> в файле <code>.env</code> и перезапусти бота. Пока можно поговорить с Клодом во вкладке <a href="#test">Тест-чат</a>.</div>`;
  const s = d.stats, c = d.counts;
  const tiles = [
    ['Сообщений в памяти', c.total], ['Ответов Клода', s.replies], ['Людей знает', c.users], ['Фактов помнит', c.facts],
    ['Запросов к ИИ', s.aiCalls], ['Ошибок ИИ', s.aiErrors], ['Токенов', (s.tokensIn || 0) + (s.tokensOut || 0)], ['Картинок отправил', s.imagesSent],
  ];
  $('#ovTiles').innerHTML = tiles.map(([l, v]) => `<div class="tile"><div class="v">${fmtNum(v)}</div><div class="l">${l}</div></div>`).join('');
  $('#ovLog').innerHTML = '';
  d.logs.forEach(addLog);
  $('#ovUpdated').textContent = 'обновлено ' + new Date().toLocaleTimeString('ru-RU');
  const hist = await api('/api/mood/history?hours=24');
  lineChart($('#ovChart'), hist, 24);
  renderUsage();
}

function addLog(e) {
  const box = $('#ovLog');
  if (!box) return;
  const div = document.createElement('div');
  div.className = e.level;
  div.innerHTML = `<time>${new Date(e.ts).toLocaleTimeString('ru-RU')}</time>${esc(e.msg)}${e.extra && typeof e.extra !== 'object' ? ' — ' + esc(e.extra) : ''}`;
  const stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 20;
  box.append(div);
  while (box.children.length > 200) box.firstChild.remove();
  if (stick) box.scrollTop = box.scrollHeight;
}

/* ---------------- НАСТРОЕНИЕ ---------------- */
const PERS = [
  ['personality.baseValence', 'Базовая радость', -1, 1, 0.05],
  ['personality.baseEnergy', 'Базовая энергия', 0, 1, 0.05],
  ['personality.volatility', 'Эмоциональность (как сильно реагирует)', 0, 1.5, 0.05],
  ['personality.halfLifeMin', 'Как быстро успокаивается, мин (полураспад)', 5, 240, 5],
];
async function renderMood() {
  if (!state.settings) await loadSettings();
  const m = await api('/api/mood');
  $('#mdSliders').innerHTML = AXES.map(([k, l, min, max]) =>
    `<label class="f"><span>${l} <b id="mdv-${k}">${m[k].toFixed(2)}</b></span><input type="range" min="${min}" max="${max}" step="0.01" value="${m[k]}" data-axis="${k}"></label>`).join('');
  $$('#mdSliders input').forEach((i) => i.oninput = () => { $(`#mdv-${i.dataset.axis}`).textContent = Number(i.value).toFixed(2); });
  $('#mdLock').checked = !!m.locked;
  $('#mdPersonality').innerHTML = PERS.map(([p, l, min, max, step]) =>
    `<label class="f"><span>${l} <b data-out="${p}"></b></span><input type="range" min="${min}" max="${max}" step="${step}" data-path="${p}" data-type="num"></label>`).join('');
  fillForm($('[data-view=mood]'));
  $('#mdSprites').innerHTML = Object.entries(state.sprites).map(([n, ru]) =>
    `<figure data-name="${n}"><img class="px" src="/sprites/${n}.gif" alt="${esc(ru)}"><figcaption>${esc(ru)}<br><code>${n}</code></figcaption></figure>`).join('');
  applyMood(m);
  drawMoodHistory();
  drawSchedule(state.settings.personality.schedule || []);
}
async function drawMoodHistory() {
  const h = Number($('#mdHours').value);
  lineChart($('#mdChart'), await api(`/api/mood/history?hours=${h}`), h);
}
$('#mdHours').onchange = drawMoodHistory;
$('#mdApply').onclick = async () => {
  const body = { locked: $('#mdLock').checked };
  $$('#mdSliders input').forEach((i) => body[i.dataset.axis] = Number(i.value));
  applyMood(await api('/api/mood', { body })); toast('Настроение изменено');
};
$('#mdLock').onchange = async () => applyMood(await api('/api/mood', { body: { locked: $('#mdLock').checked } }));
const PRESETS = {
  happy: { valence: 0.85, energy: 0.8, irritation: 0 }, angry: { irritation: 0.85, valence: -0.3 },
  sleepy: { energy: 0.08 }, sad: { valence: -0.75, energy: 0.35 }, reset: { valence: 0.35, energy: 0.6, irritation: 0, sociability: 0.6 },
};
$$('[data-preset]').forEach((b) => b.onclick = async () => { await api('/api/mood', { body: PRESETS[b.dataset.preset] }); renderMood(); });
$('#mdSavePers').onclick = async () => {
  const patch = collectForm($('[data-view=mood]'));
  state.settings = (await api('/api/settings', { body: patch })).settings; toast('Темперамент сохранён');
};

/* ---------------- ПОЛЬЗОВАТЕЛИ ---------------- */
const REL_COLORS = { 'враг': 'var(--bad)', 'недолюбливаешь': '#ff8a65', 'знакомый': 'var(--muted)', 'новенький': 'var(--blue)', 'приятель': 'var(--warn)', 'друг': 'var(--good)', 'лучший друг': 'var(--purple)' };
const avatar = (u) => u.avatar_url ? `<img class="ava" src="${esc(u.avatar_url)}" alt="">` : `<span class="ava" style="display:inline-grid;place-items:center">${esc((u.display_name || '?')[0])}</span>`;
const relBadge = (r) => `<span class="badge" style="color:${REL_COLORS[r] || 'inherit'}">${esc(r)}</span>`;

async function renderUsers() {
  state.users = await api('/api/users');
  drawUsers();
  loadAnalyze();
}

/* анализ всего чата */
const PHASES = { start: 'Запуск…', history: 'Выкачиваю историю из Discord', tone: 'Считаю тон сообщений', ai: 'ИИ читает сообщения людей', done: 'Готово' };
async function loadAnalyze() {
  const d = await api(`/api/analyze?chunks=${$('#anChunks').value}`);
  $('#anEstimate').textContent = `Сейчас в памяти ${d.estimate.users} человек с 5+ сообщениями → примерно ${d.estimate.requests} запросов к ИИ (без учёта истории, которую ещё выкачаем). У бесплатного OpenRouter лимит ~50 запросов в день.`;
  showAnalyze(d.status);
}
$('#anChunks').onchange = loadAnalyze;
function showAnalyze(s) {
  if (!s || !s.phase) return;
  $('#anProgress').classList.remove('hidden');
  $('#anStart').disabled = !!s.running;
  const p = s.phase === 'ai' && s.total ? s.done / s.total : s.phase === 'done' ? 1 : 0.05;
  $('#anFill').style.width = `${pct(p)}%`;
  $('#anPct').textContent = s.phase === 'ai' ? `${s.done}/${s.total}` : `${pct(p)}%`;
  let t = PHASES[s.phase] || s.phase;
  if (s.phase === 'history' && s.history) t += ` — #${s.history.channel}: ${fmtNum(s.history.n)} сообщ., новых всего ${fmtNum(s.history.added)}`;
  if (s.phase === 'ai' && s.current) t += ` — сейчас: ${s.current}`;
  if (s.phase === 'done' && s.history) t += ` · история: просмотрено ${fmtNum(s.history.seen)}, новых ${fmtNum(s.history.added)}`;
  if (s.error) t += ` · ошибка: ${s.error}`;
  $('#anText').textContent = t;
  if (s.phase === 'done' && !s.running && !$('[data-view=users]').classList.contains('hidden')) api('/api/users').then((u) => { state.users = u; drawUsers(); });
}
$('#anStart').onclick = async () => {
  try {
    showAnalyze(await api('/api/analyze', { body: { fetchHistory: $('#anHistory').checked, maxChunks: Number($('#anChunks').value) } }));
  } catch (e) { toast('Ошибка: ' + e.message); }
};
function drawUsers() {
  const q = $('#usSearch').value.toLowerCase();
  const list = state.users.filter((u) => !q || `${u.display_name} ${u.username}`.toLowerCase().includes(q));
  $('#usEmpty').classList.toggle('hidden', list.length > 0);
  $('#usBody').innerHTML = list.map((u) => `<tr data-id="${esc(u.id)}">
    <td>${avatar(u)}<b>${esc(u.display_name)}</b> <span class="hint">@${esc(u.username)}</span>${u.ignored ? ' <span class="badge">игнор</span>' : ''}</td>
    <td>${fmtNum(u.msg_count)}</td>
    <td><span class="share"><i style="width:${Math.min(100, u.share * 100)}%"></i></span>${(u.share * 100).toFixed(1)}%</td>
    <td>${relBadge(u.relation)} <span class="hint">${u.affinity.toFixed(2)}</span></td>
    <td>${u.facts}</td>
    <td class="hint">${ago(u.last_seen)}</td></tr>`).join('');
  $$('#usBody tr').forEach((tr) => tr.onclick = () => location.hash = `user/${encodeURIComponent(tr.dataset.id)}`);
}
$('#usSearch').oninput = drawUsers;

async function renderUser(id) {
  const box = $('#uContent');
  box.innerHTML = '<div class="card">Загрузка…</div>';
  let d;
  try { d = await api(`/api/users/${encodeURIComponent(id)}`); } catch (e) { box.innerHTML = `<div class="card">${esc(e.message)}</div>`; return; }
  const u = d.user;
  const maxH = Math.max(1, ...d.hours);
  box.innerHTML = `
  <div class="card" style="margin-bottom:16px">
    <div class="user-head">
      ${avatar(u)}
      <div style="flex:1;min-width:200px">
        <h2 style="font-size:14px">${esc(u.display_name)}</h2>
        <div class="hint">@${esc(u.username)} · id ${esc(u.id)}</div>
        <div style="margin-top:6px">${relBadge(u.relation)}</div>
      </div>
      <div class="row">
        <label class="check"><input type="checkbox" id="uIgnore" ${u.ignored ? 'checked' : ''}> Не отвечать ему</label>
        <button class="btn sm" id="uExtract">🧠 Обновить память</button>
        <button class="btn sm danger" id="uForget">Забыть факты</button>
        <button class="btn sm danger" id="uDelete">Удалить все данные</button>
      </div>
    </div>
  </div>
  <div class="grid g4" style="margin-bottom:16px">
    <div class="tile"><div class="v">${fmtNum(u.msg_count)}</div><div class="l">сообщений · ${d.rank}-й из ${d.usersCount} по активности</div></div>
    <div class="tile"><div class="v">${(d.share * 100).toFixed(1)}%</div><div class="l">от всех ${fmtNum(d.total)} сообщений чата</div></div>
    <div class="tile"><div class="v">${(d.shareSinceJoin * 100).toFixed(1)}%</div><div class="l">от сообщений с момента, как появился</div></div>
    <div class="tile"><div class="v">${fmtNum(u.bot_replies)}</div><div class="l">ответов Клода ему</div></div>
  </div>
  <div class="grid g3" style="margin-bottom:16px">
    <div class="card">
      <h3>Отношение Клода</h3>
      <label class="f"><span>Симпатия <b id="uAffV">${u.affinity.toFixed(2)}</b></span><input type="range" min="-1" max="1" step="0.01" value="${u.affinity}" id="uAff"></label>
      <canvas id="uAffChart" style="width:100%;height:70px;margin-top:10px"></canvas>
      <div class="hint">Тон его сообщений: ${u.sentiment_avg > 0.1 ? '<span class="sent-pos">позитивный</span>' : u.sentiment_avg < -0.1 ? '<span class="sent-neg">негативный</span>' : 'нейтральный'} (${u.sentiment_avg.toFixed(2)})</div>
      <div class="hint">Впервые: ${new Date(u.first_seen).toLocaleString('ru-RU')}<br>Последний раз: ${ago(u.last_seen)}</div>
    </div>
    <div class="card">
      <h3>Активность по часам</h3>
      <div class="hours">${d.hours.map((n, h) => `<div title="${h}:00 — ${n}" style="height:${(n / maxH) * 100}%"></div>`).join('')}</div>
      <div class="hours-labels">${d.hours.map((_, h) => `<span>${h % 3 ? '' : h}</span>`).join('')}</div>
      <h3 style="margin-top:16px">Каналы</h3>
      <div class="chips">${d.channels.map((c) => `<span class="chip">#${esc(c.name || 'лс')} · ${c.n}</span>`).join('') || '<span class="hint">—</span>'}</div>
    </div>
    <div class="card">
      <h3>Кратко о нём</h3>
      <textarea id="uSummary" placeholder="ИИ заполнит само со временем">${esc(u.summary)}</textarea>
      <h3 style="margin-top:12px">Заметка для Клода</h3>
      <textarea id="uNotes" placeholder="Например: «это мой брат, не подкалывай его про работу»">${esc(u.notes)}</textarea>
      <button class="btn sm primary" id="uSave" style="margin-top:8px">Сохранить</button>
    </div>
  </div>
  <div class="grid g2" style="margin-bottom:16px">
    <div class="card">
      <h3>🪙 Монеты, 🎂 ДР и 🎁 Wrapped</h3>
      <div class="row" style="gap:18px;margin-bottom:10px">
        <div><div style="font-size:22px;font-weight:700">${fmtNum(d.coins?.coins)} 🪙</div><div class="hint">заработано всего ${fmtNum(d.coins?.earned)} · серия /daily ${d.coins?.streak || 0} дн.</div></div>
        <div><div style="font-size:16px;font-weight:600">${d.birthday ? `${d.birthday.day}.${String(d.birthday.month).padStart(2, '0')}${d.birthday.year ? '.' + d.birthday.year : ''}` : '—'}</div><div class="hint">день рождения${d.birthday ? ` (${d.birthday.source === 'manual' ? 'указал сам' : 'Клод узнал из чата'})` : ''}</div></div>
      </div>
      <button class="btn sm" id="uWrapped">🎁 Показать Wrapped ${new Date().getFullYear()}</button>
      <div id="uWrappedOut" style="margin-top:10px"></div>
    </div>
    <div class="card">
      <h3>Уровень</h3>
      <div class="row" style="gap:14px;align-items:center">
        <img class="px" src="/sprites/badge-${d.level.tier}.png" alt="" style="width:56px">
        <div style="flex:1;min-width:160px">
          <div style="font-size:22px;font-weight:700">${d.level.level} уровень</div>
          <div class="bar" style="grid-template-columns:1fr 110px"><div class="track"><div class="fill" style="width:${pct((d.level.xp - d.level.cur) / Math.max(1, d.level.next - d.level.cur))}%"></div></div><span class="num">${d.level.xp - d.level.cur}/${d.level.next - d.level.cur} XP</span></div>
        </div>
      </div>
      <h3 style="margin-top:14px">Ачивки (${d.achievements.length})</h3>
      <div class="ach-chips">${d.achievements.map((a) => `<span class="chip" title="${esc(a.desc)}">${a.emoji} ${esc(a.name)}</span>`).join('') || '<span class="hint">пока нет</span>'}</div>
    </div>
    <div class="card"><h3>Любимые слова</h3><div class="cloud" id="uCloud"><span class="hint">загрузка…</span></div></div>
  </div>
  <div class="grid g3" style="margin-bottom:16px">
    <div class="card">
      <h3>📅 Планы и события</h3>
      <div id="uEvents">${d.events.map((e) => `<div class="list-row" data-eid="${e.id}"><div>${esc(e.text)}<div class="hint">${e.due_at ? new Date(e.due_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) : 'без даты'}${e.asked ? ' · Клод уже спросил' : ''}${e.followup ? ' · «' + esc(e.followup) + '»' : ''}</div></div><button class="btn sm danger" data-del-ev data-admin>✕</button></div>`).join('') || '<div class="hint">Пока нет — Клод запишет, когда человек расскажет о планах.</div>'}</div>
    </div>
    <div class="card">
      <h3>🔊 Войс за месяц</h3>
      ${d.voice.sessions ? `<div style="font-size:22px;font-weight:700">${fmtDurMs(d.voice.totalMs)}</div>
        <div class="hint">${d.voice.sessions} заходов · за неделю ${fmtDurMs(d.voice.weekMs)} · рекорд ${fmtDurMs(d.voice.longestMs)}${d.voice.inVoice ? ' · <b class="sent-pos">сейчас в войсе</b>' : ''}</div>
        <div class="hours" style="height:60px;margin-top:10px">${d.voice.hours.map((m, h) => `<div title="${h}:00 — ${m} мин" style="height:${(m / Math.max(1, ...d.voice.hours)) * 100}%;background:var(--blue)"></div>`).join('')}</div>
        <div class="hint" style="margin-top:8px">Чаще всего с: ${d.voice.mates.map((m) => `${esc(m.name)} (${fmtDurMs(m.ms)})`).join(', ') || '—'}</div>` : '<div class="hint">В войсе пока не замечен (статистика копится с сегодняшнего дня).</div>'}
    </div>
    <div class="card">
      <h3>🛡️ Токсичность</h3>
      <div style="font-size:22px;font-weight:700">${d.toxicity.level}</div>
      <div class="hint">накоплено (затухает за ~30 мин)${d.toxicity.ignoredMin ? ` · <b class="sent-neg">Клод игнорирует его ещё ${d.toxicity.ignoredMin} мин</b>` : ''}</div>
      ${d.toxicity.ignoredMin ? '<button class="btn sm" id="uUnignore" data-admin style="margin-top:10px">Простить и снять игнор</button>' : ''}
    </div>
  </div>
  <div class="grid g2">
    <div class="card">
      <h3>Что Клод помнит (${d.facts.length})</h3>
      <form class="row" id="uAddFact" style="margin-bottom:10px"><input type="text" id="uNewFact" placeholder="Добавить факт…" style="flex:1"><button class="btn sm primary">+</button></form>
      <div id="uFacts">${d.facts.map((f) => `<div class="fact" data-id="${f.id}"><input type="text" value="${esc(f.fact)}"><span class="w" title="вес · источник">${f.weight.toFixed(1)} · ${f.source === 'manual' ? '✍️' : f.source === 'chat' ? '💬' : '🤖'}</span><button class="btn sm danger" data-del>✕</button></div>`).join('') || '<div class="hint">Фактов пока нет — они появятся после нескольких сообщений.</div>'}</div>
    </div>
    <div class="card">
      <h3>История сообщений в общем потоке чата</h3>
      <p class="hint" style="margin-top:-6px">«№» — порядковый номер сообщения среди всех сообщений чата. Нажми «контекст», чтобы увидеть, что писали остальные вокруг.</p>
      <div class="msgs" id="uMsgs"></div>
      <button class="btn sm" id="uMore" style="margin-top:10px">Ещё</button>
    </div>
  </div>`;

  sparkline($('#uAffChart'), d.affinityLog);
  $$('#uEvents [data-del-ev]').forEach((b) => b.onclick = async () => { const row = b.closest('[data-eid]'); await api(`/api/events/${row.dataset.eid}`, { method: 'DELETE' }); row.remove(); });
  $('#uUnignore')?.addEventListener('click', async () => { await api(`/api/users/${encodeURIComponent(u.id)}/unignore`, { body: {} }); toast('Игнор снят'); renderUser(id); });
  api(`/api/words?user=${encodeURIComponent(u.id)}&limit=40`).then((w) => drawCloud($('#uCloud'), w));
  const patch = (body) => api(`/api/users/${encodeURIComponent(u.id)}`, { method: 'PATCH', body });
  $('#uAff').oninput = (e) => $('#uAffV').textContent = Number(e.target.value).toFixed(2);
  $('#uAff').onchange = async (e) => { await patch({ affinity: Number(e.target.value) }); toast('Отношение изменено'); };
  $('#uIgnore').onchange = async (e) => { await patch({ ignored: e.target.checked }); toast(e.target.checked ? 'Клод больше не отвечает ему' : 'Клод снова отвечает ему'); };
  $('#uWrapped').onclick = () => {
    $('#uWrappedOut').innerHTML = '<span class="hint">Клод собирает итоги… (до 30 секунд)</span>';
    const img = new Image();
    img.className = 'px wrapped-img'; img.alt = 'Wrapped';
    img.onload = () => { $('#uWrappedOut').innerHTML = ''; $('#uWrappedOut').append(img); };
    img.onerror = () => { $('#uWrappedOut').innerHTML = '<span class="hint">Не получилось собрать итоги</span>'; };
    img.src = '/api/wrapped/' + encodeURIComponent(u.id) + '.png?t=' + Date.now();
  };
  $('#uSave').onclick = async () => { await patch({ summary: $('#uSummary').value, notes: $('#uNotes').value }); toast('Сохранено'); };
  $('#uExtract').onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = '🧠 Думаю…';
    try { await api(`/api/users/${encodeURIComponent(u.id)}/extract`, { body: {} }); toast('Память обновлена'); renderUser(id); }
    catch (err) { toast('Ошибка: ' + err.message); e.target.disabled = false; e.target.textContent = '🧠 Обновить память'; }
  };
  $('#uForget').onclick = async () => { if (!confirm('Стереть все факты и описание? История сообщений останется.')) return; await api(`/api/users/${encodeURIComponent(u.id)}/memory`, { method: 'DELETE' }); renderUser(id); };
  $('#uDelete').onclick = async () => { if (!confirm('Удалить ВСЕ данные человека: сообщения, факты, статистику? Это необратимо.')) return; await api(`/api/users/${encodeURIComponent(u.id)}`, { method: 'DELETE' }); location.hash = 'users'; };
  $('#uAddFact').onsubmit = async (e) => { e.preventDefault(); const v = $('#uNewFact').value.trim(); if (!v) return; await api(`/api/users/${encodeURIComponent(u.id)}/facts`, { body: { fact: v } }); renderUser(id); };
  $$('#uFacts .fact').forEach((row) => {
    const fid = row.dataset.id;
    $('input', row).onchange = async (e) => { await api(`/api/facts/${fid}`, { method: 'PATCH', body: { fact: e.target.value } }); toast('Факт обновлён'); };
    $('[data-del]', row).onclick = async () => { await api(`/api/facts/${fid}`, { method: 'DELETE' }); row.remove(); };
  });

  let oldest = null;
  const loadMsgs = async () => {
    const list = await api(`/api/users/${encodeURIComponent(u.id)}/messages?limit=30${oldest ? '&before=' + oldest : ''}`);
    if (list.length) oldest = list[list.length - 1].created_at;
    $('#uMore').classList.toggle('hidden', list.length < 30);
    const html = list.map((m) => `
      <div class="msg-wrap">
        ${msgHtml(m, `№${fmtNum(m.globalIndex)} · #${esc(m.channel_name || 'лс')} · <a href="#" data-ctx="${esc(m.id)}">контекст</a>`)}
        ${m.botReply ? msgHtml(m.botReply) : ''}
        <div class="ctx hidden"></div>
      </div>`).join('');
    $('#uMsgs').insertAdjacentHTML('beforeend', html || '<div class="hint">Сообщений нет</div>');
    bindCtx($('#uMsgs'));
  };
  $('#uMore').onclick = loadMsgs;
  loadMsgs();
}

function msgHtml(m, extra = '') {
  const s = m.sentiment || 0;
  const sent = !m.is_bot && Math.abs(s) > 0.15 ? `<span class="${s > 0 ? 'sent-pos' : 'sent-neg'}" title="тональность">${s > 0 ? '▲' : '▼'}${Math.abs(s).toFixed(2)}</span>` : '';
  const ava = m.is_bot ? `<img class="ava px" src="/sprites/${esc(m.mood || 'neutral')}.png" alt="">` : `<span class="ava" style="display:inline-grid;place-items:center">${esc((m.author_name || '?')[0])}</span>`;
  return `<div class="msg ${m.is_bot ? 'bot' : ''}" data-mid="${esc(m.id)}">${ava}<div style="min-width:0">
    <div class="who">${esc(m.author_name)}<time>${fmtTime(m.created_at)}</time> ${sent}</div>
    <div class="txt">${esc(m.content)}</div>
    ${m.image ? `<img class="att px" src="/sprites/${esc(m.image)}.png" alt="">` : ''}
    ${extra ? `<div class="meta">${extra}</div>` : ''}</div></div>`;
}

function bindCtx(root) {
  $$('[data-ctx]', root).forEach((a) => {
    if (a.dataset.bound) return;
    a.dataset.bound = 1;
    a.onclick = async (e) => {
      e.preventDefault();
      const box = $('.ctx', a.closest('.msg-wrap'));
      if (!box.classList.contains('hidden')) { box.classList.add('hidden'); return; }
      const list = await api(`/api/messages/${encodeURIComponent(a.dataset.ctx)}/context?n=6`);
      box.innerHTML = list.map((m) => msgHtml(m)).join('');
      $(`[data-mid="${CSS.escape(a.dataset.ctx)}"]`, box)?.classList.add('focus');
      box.classList.remove('hidden');
    };
  });
}

/* ---------------- ЛОГ ---------------- */
let logOldest = null;
async function renderLog() {
  const ch = await api('/api/channels');
  const sel = $('#lgChannel');
  const cur = sel.value;
  sel.innerHTML = `<option value="">Все каналы</option>` + ch.known.map((c) => `<option value="${esc(c.id)}">#${esc(c.name || 'лс')} (${c.n})</option>`).join('');
  sel.value = cur;
  logOldest = null;
  $('#lgList').innerHTML = '';
  await loadLog(true);
}
async function loadLog(fresh) {
  const q = new URLSearchParams({ limit: 60 });
  if ($('#lgChannel').value) q.set('channel', $('#lgChannel').value);
  if ($('#lgSearch').value.trim()) q.set('q', $('#lgSearch').value.trim());
  if (!fresh && logOldest) q.set('before', logOldest);
  const list = await api('/api/messages?' + q);
  if (list.length) logOldest = list[0].created_at;
  $('#lgMore').classList.toggle('hidden', list.length < 60);
  const html = list.map((m) => msgHtml(m, m.channel_name ? '#' + esc(m.channel_name) : '')).join('');
  if (fresh) { $('#lgList').innerHTML = html || '<div class="hint">Сообщений пока нет</div>'; $('#lgList').lastElementChild?.scrollIntoView({ block: 'nearest' }); }
  else $('#lgList').insertAdjacentHTML('afterbegin', html);
}
$('#lgChannel').onchange = () => { logOldest = null; loadLog(true); };
let lgT; $('#lgSearch').oninput = () => { clearTimeout(lgT); lgT = setTimeout(() => { logOldest = null; loadLog(true); }, 300); };
$('#lgMore').onclick = () => loadLog(false);
function liveMessage(m) {
  if ($('[data-view=log]').classList.contains('hidden') || !$('#lgLive').checked) return;
  if ($('#lgChannel').value && $('#lgChannel').value !== m.channelId) return;
  if ($('#lgSearch').value.trim()) return;
  const row = { id: m.id, author_name: m.authorName, content: m.content, is_bot: m.isBot ? 1 : 0, created_at: m.createdAt, image: m.image, mood: state.lastMood?.label, sentiment: m.sentiment, channel_name: m.channelName };
  $('#lgList').querySelector('.hint')?.remove();
  $('#lgList').insertAdjacentHTML('beforeend', msgHtml(row, row.channel_name ? '#' + esc(row.channel_name) : ''));
  const list = $('#lgList');
  while (list.children.length > 300) list.firstElementChild.remove();
}

/* ---------------- ТЕСТ-ЧАТ ---------------- */
$('#tcForm').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('#tcText').value.trim();
  if (!text) return;
  $('#tcText').value = '';
  const log = $('#tcLog');
  log.insertAdjacentHTML('beforeend', `<div class="bubble me">${esc(text)}${tcImage ? `<img src="${tcImage}" alt="">` : ''}</div>`);
  const wait = document.createElement('div');
  wait.className = 'bubble bot'; wait.textContent = 'печатает…';
  log.append(wait); log.scrollTop = log.scrollHeight;
  try {
    const images = tcImage ? [tcImage] : [];
    tcImage = null; $('#tcAttached').classList.add('hidden');
    const r = await api('/api/test-chat', { body: { text, name: $('#tcName').value, images } });
    wait.innerHTML = `${esc(r.text)}${r.image ? `<img class="px" src="${r.image}" alt="">` : ''}
      <div class="meta">${esc(r.meta.provider || '')}/${esc(r.meta.model)}${r.meta.sawImages ? ' · 👁 видел картинку' : ''} · ${r.meta.latency} мс · настроение: ${esc(r.meta.mood)}${r.react ? ' · реакция ' + esc(r.react) : ''} · тон твоего сообщения ${r.sentiment.score.toFixed(2)}</div>`;
    $('#tcPrompt').textContent = r.meta.prompt.map((m) => `── ${m.role.toUpperCase()} ──\n${m.content}`).join('\n\n');
  } catch (err) {
    wait.innerHTML = `<span class="sent-neg">Ошибка: ${esc(err.message)}</span>`;
  }
  log.scrollTop = log.scrollHeight;
};

/* ---------------- НАСТРОЙКИ ---------------- */
const getPath = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
function setPath(o, p, v) { const ks = p.split('.'); let cur = o; ks.slice(0, -1).forEach((k) => cur = cur[k] ??= {}); cur[ks.at(-1)] = v; }

async function loadSettings() {
  const d = await api('/api/settings');
  state.settings = d.settings; state.providers = d.providers;
  return d;
}
function fillForm(root) {
  $$('[data-path]', root).forEach((el) => {
    const v = getPath(state.settings, el.dataset.path);
    if (el.type === 'checkbox') el.checked = !!v;
    else if (el.dataset.type === 'list') el.value = (v || []).join(', ');
    else el.value = v ?? '';
    const out = $(`[data-out="${el.dataset.path}"]`, root);
    if (out) { out.textContent = el.value; el.oninput = () => out.textContent = el.value; }
  });
}
function collectForm(root) {
  const patch = {};
  $$('[data-path]', root).forEach((el) => {
    let v;
    if (el.type === 'checkbox') v = el.checked;
    else if (el.dataset.type === 'list') v = el.value.split(',').map((s) => s.trim()).filter(Boolean);
    else if (el.dataset.type === 'num') v = Number(el.value);
    else v = el.value;
    setPath(patch, el.dataset.path, v);
  });
  return patch;
}

async function renderSettings() {
  const d = await loadSettings();
  $('#stProvider').innerHTML = Object.entries(d.providers).map(([k, p]) => `<option value="${k}">${esc(p.name)}</option>`).join('');
  fillForm($('[data-view=settings]'));
  updateKeyUi();
  const ch = await api('/api/channels');
  const sel = new Set(state.settings.reply.channels);
  $('#stChannels').innerHTML = ch.discord.length
    ? ch.discord.map((c) => `<span class="chip ${sel.has(c.id) ? 'on' : ''}" data-id="${esc(c.id)}">#${esc(c.name)} <span class="hint">${esc(c.guild)}</span></span>`).join('')
    : '<span class="hint">Каналы появятся, когда бот подключится к Discord.</span>';
  $$('#stChannels .chip').forEach((c) => c.onclick = () => c.classList.toggle('on'));
  renderSessions(); renderBackups(); renderFriends(); renderAutoPost();
  $$('.ch-select').forEach((sel) => {
    const v = getPath(state.settings, sel.dataset.path) || '';
    sel.innerHTML = '<option value="">самый активный канал</option>' + ch.discord.map((c) => `<option value="${esc(c.id)}">#${esc(c.name)}</option>`).join('');
    sel.value = v;
  });
}
function updateKeyUi() {
  const ai = state.settings.ai;
  const bk = ai.backupKeys || {};
  $('#stKeyGemini').textContent = bk.gemini ? '(сохранён)' : '(не задан)';
  $('#stKeyGroq').textContent = bk.groq ? '(сохранён)' : '(не задан)';
  const chain = [`${ai.provider}: ${[ai.model, ...(ai.fallbackModels || [])].join(', ')}`,
    ...(ai.backups || []).filter((b) => b.provider !== ai.provider).map((b) => `${b.provider}${bk[b.provider] ? '' : ' (нет ключа — пропускается)'}: ${b.models.join(', ')}`)];
  $('#stChain').innerHTML = 'Порядок: ' + chain.map((c, i) => `<b>${i + 1}.</b> ${esc(c)}`).join(' → ');
  $('#stKeyState').textContent = ai.hasKey ? `(сохранён: ${ai.keyPreview})` : '(не задан)';
  const p = state.providers[$('#stProvider').value];
  $('#stKeyLink').href = p?.keyUrl || '#';
  $('#stKeyLink').classList.toggle('hidden', !p?.keyUrl);
}
$('#stProvider').onchange = () => {
  const p = state.providers[$('#stProvider').value];
  if (p?.baseUrl) $('[data-path="ai.baseUrl"]').value = p.baseUrl;
  if (p?.model) $('[data-path="ai.model"]').value = p.model;
  $('[data-path="ai.fallbackModels"]').value = (p?.fallback || []).join(', ');
  updateKeyUi();
};
async function saveSettings() {
  const patch = collectForm($('[data-view=settings]'));
  const key = $('#stKey').value.trim();
  if (key) patch.ai.apiKey = key;
  const keys = {};
  if ($('#stGeminiKey').value.trim()) keys.gemini = $('#stGeminiKey').value.trim();
  if ($('#stGroqKey').value.trim()) keys.groq = $('#stGroqKey').value.trim();
  if (Object.keys(keys).length) patch.ai.keys = keys;
  patch.reply.channels = $$('#stChannels .chip.on').map((c) => c.dataset.id);
  if (!$$('#stChannels .chip').length) delete patch.reply.channels;
  state.settings = (await api('/api/settings', { body: patch })).settings;
  $('#stKey').value = ''; $('#stGeminiKey').value = ''; $('#stGroqKey').value = '';
  updateKeyUi();
}
$('#stSave').onclick = async () => { try { await saveSettings(); toast('Настройки сохранены ✓'); } catch (e) { toast('Ошибка: ' + e.message); } };
$('#stLoadModels').onclick = async (e) => {
  e.target.disabled = true;
  try {
    await saveSettings();
    const { models } = await api('/api/models');
    $('#stModels').innerHTML = models.map((m) => `<option value="${esc(m)}">`).join('');
    toast(`Моделей: ${models.length}. Начни вводить название в поле «Модель»`, 4000);
  } catch (err) { toast('Ошибка: ' + err.message, 5000); }
  e.target.disabled = false;
};
$('#stTest').onclick = async (e) => {
  e.target.disabled = true; $('#stTestOut').textContent = 'проверяю…';
  try {
    await saveSettings();
    const r = await api('/api/ai-test', { body: {} });
    $('#stTestOut').innerHTML = `<span class="sent-pos">✓ ${esc(r.model)}, ${r.latency} мс:</span> «${esc(r.text)}»`;
  } catch (err) { $('#stTestOut').innerHTML = `<span class="sent-neg">✕ ${esc(err.message)}</span>`; }
  e.target.disabled = false;
};
$('#stPersonaReset').onclick = async () => {
  if (!confirm('Заменить текущий характер стандартным?')) return;
  state.settings = (await api('/api/persona/reset', { body: {} })).settings;
  fillForm($('[data-view=settings]'));
};
$('#stAvatar').onclick = async () => { try { await api('/api/avatar', { body: {} }); toast('Аватарка установлена 🟧'); } catch (e) { toast('Ошибка: ' + e.message, 5000); } };
$('#stBanner').onclick = async () => { try { await api('/api/banner', { body: {} }); toast('Баннер установлен 🌌'); } catch (e) { toast('Ошибка: ' + e.message, 5000); } };
$('#stUsername').onclick = async () => { try { await api('/api/username', { body: { name: state.settings?.botName || 'Клод' } }); toast('Имя изменено'); } catch (e) { toast('Ошибка: ' + e.message, 5000); } };

/* ---------------- live ---------------- */
let es;
function connectEvents() {
  es?.close();
  es = new EventSource('/api/events');
  es.addEventListener('log', (e) => addLog(JSON.parse(e.data)));
  es.addEventListener('mood', (e) => applyMood(JSON.parse(e.data)));
  es.addEventListener('message', (e) => liveMessage(JSON.parse(e.data)));
  es.addEventListener('status', (e) => setStatus(JSON.parse(e.data)));
  es.addEventListener('analyze', (e) => showAnalyze(JSON.parse(e.data)));
  es.addEventListener('thought', () => { if (!$('[data-view=thoughts]').classList.contains('hidden')) loadThoughtList(); });
  es.addEventListener('stats', () => { if (!$('[data-view=overview]').classList.contains('hidden')) debounceOverview(); });
}
let ovT; const debounceOverview = () => { clearTimeout(ovT); ovT = setTimeout(() => renderOverview().catch(() => {}), 3000); };
let rsT;
window.addEventListener('resize', () => {
  clearTimeout(rsT);
  rsT = setTimeout(() => {
    if ($('#app').classList.contains('hidden')) return;
    if (!$('[data-view=overview]').classList.contains('hidden')) api('/api/mood/history?hours=24').then((h) => lineChart($('#ovChart'), h, 24));
    if (!$('[data-view=mood]').classList.contains('hidden')) drawMoodHistory();
  }, 300);
});

async function boot() {
  const me = await api('/api/me').catch(() => ({}));
  state.role = me.role || 'admin';
  state.userId = me.userId || null;
  state.myName = me.name || null;
  document.body.classList.toggle('viewer', state.role !== 'admin');
  $('#viewerNote').classList.toggle('hidden', state.role === 'admin');
  $('#viewerNote').textContent = state.role === 'friend' ? `👋 ${state.myName || 'друг'} · просмотр` : '👀 Режим просмотра';
  $('#navMe').classList.toggle('hidden', !state.userId);
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  await loadSettings();
  connectEvents();
  route();
  api('/api/overview').then((d) => { state.sprites = d.sprites; applyMood(d.mood); setStatus(d.status); }).catch(() => {});
}

(async () => {
  const me = await api('/api/me').catch(() => ({ authed: false }));
  if (me.authed) boot(); else showLogin();
})();

/* ---------------- облако слов ---------------- */
function drawCloud(box, words) {
  if (!words.length) { box.innerHTML = '<span class="hint">мало сообщений</span>'; return; }
  const max = words[0].n, min = words[words.length - 1].n;
  const sorted = [...words].sort((a, b) => a.word.localeCompare(b.word, 'ru'));
  box.innerHTML = sorted.map((w) => {
    const k = max === min ? 0.5 : (w.n - min) / (max - min);
    return `<span style="font-size:${12 + Math.round(k * 22)}px;opacity:${0.55 + k * 0.45}" title="${w.n} раз">${esc(w.word)}</span>`;
  }).join('');
}

/* ---------------- СВЯЗИ: граф ---------------- */
let graphSim = null;
async function renderSocial() {
  const g = await api('/api/graph');
  api('/api/words?limit=70').then((w) => drawCloud($('#grCloud'), w));
  const byId = Object.fromEntries(g.nodes.map((n) => [n.id, n]));
  const maxW = Math.max(1, ...g.edges.map((e) => e.w));
  $('#grPairs').innerHTML = g.edges.filter((e) => byId[e.a] && byId[e.b]).slice(0, 12).map((e) =>
    `<div class="pair"><span>${esc(byId[e.a].name)} ↔ ${esc(byId[e.b].name)}</span><span class="share" style="width:120px"><i style="width:${pct(e.w / maxW)}%"></i></span><span class="num">${e.w}</span></div>`).join('') || '<div class="hint">Пока мало данных</div>';
  startGraph($('#grCanvas'), g);
  const v = await api('/api/voice');
  $('#vcNow').innerHTML = v.now.length ? v.now.map((x) => `<div class="list-row"><span>🔊 <b>${esc(x.name)}</b> в #${esc(x.channel)}</span><span class="hint">${fmtDurMs(Date.now() - x.since)}</span></div>`).join('') : '<div class="hint">Сейчас никого 🦗</div>';
  const mx = Math.max(1, ...v.week.map((x) => x.ms));
  $('#vcTop').innerHTML = v.week.slice(0, 10).map((x, i) => `<div class="pair"><span>${['🥇', '🥈', '🥉'][i] || i + 1 + '.'} ${esc(x.name)}</span><span class="share" style="width:120px"><i style="width:${pct(x.ms / mx)}%;background:var(--blue)"></i></span><span class="num">${fmtDurMs(x.ms)}</span></div>`).join('') || '<div class="hint">Статистика войса копится с сегодняшнего дня.</div>';
}

function startGraph(canvas, g) {
  if (graphSim) cancelAnimationFrame(graphSim.raf);
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth, H = canvas.clientHeight;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const ctx = canvas.getContext('2d'); ctx.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement);
  const col = (v) => css.getPropertyValue(v).trim();
  const maxMsgs = Math.max(1, ...g.nodes.map((n) => n.msgs));
  const nodes = g.nodes.filter((n) => n.msgs > 0).map((n, i, arr) => {
    const node = {
      ...n, r: 16 + 26 * Math.sqrt(n.msgs / maxMsgs), label: n.name.length > 16 ? n.name.slice(0, 15) + '…' : n.name,
      x: W / 2 + Math.cos((i / arr.length) * Math.PI * 2) * W * 0.3, y: H / 2 + Math.sin((i / arr.length) * Math.PI * 2) * H * 0.3, vx: 0, vy: 0,
    };
    if (n.avatar) {
      // аватарка Discord покрупнее для чёткости; пиксельную аватарку Клода не сглаживаем
      node.img = new Image();
      node.img.src = n.avatar.replace(/\?size=\d+/, '') + (n.avatar.includes('cdn.discordapp.com/avatars') ? '?size=128' : '');
    }
    return node;
  });
  const idx = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const maxW = Math.max(1, ...g.edges.map((e) => e.w));
  const edges = g.edges.filter((e) => idx[e.a] && idx[e.b]).map((e) => ({ ...e, s: idx[e.a], t: idx[e.b], k: e.w / maxW }));
  let drag = null, ticks = 0;
  const step = () => {
    if (ticks++ < 400 || drag) {
      for (const a of nodes) for (const b of nodes) {
        if (a === b) continue;
        const dx = a.x - b.x, dy = a.y - b.y, d2 = Math.max(80, dx * dx + dy * dy);
        const f = 6000 / d2; a.vx += (dx / Math.sqrt(d2)) * f; a.vy += (dy / Math.sqrt(d2)) * f;
      }
      for (const e of edges) {
        const dx = e.t.x - e.s.x, dy = e.t.y - e.s.y, d = Math.max(1, Math.hypot(dx, dy));
        const target = Math.min(W, H) * (0.6 - 0.35 * e.k), f = (d - target) * 0.004 * (0.3 + e.k);
        e.s.vx += (dx / d) * f; e.s.vy += (dy / d) * f; e.t.vx -= (dx / d) * f; e.t.vy -= (dy / d) * f;
      }
      for (const n of nodes) {
        n.vx += (W / 2 - n.x) * 0.002; n.vy += (H / 2 - n.y) * 0.002;
        if (n === drag) continue;
        n.vx *= 0.82; n.vy *= 0.82; n.x += n.vx; n.y += n.vy;
        n.x = Math.max(n.r, Math.min(W - n.r, n.x)); n.y = Math.max(n.r, Math.min(H - n.r, n.y));
      }
    }
    ctx.clearRect(0, 0, W, H);
    for (const e of edges) {
      ctx.strokeStyle = col('--accent'); ctx.globalAlpha = 0.15 + 0.6 * e.k; ctx.lineWidth = 1 + 9 * e.k;
      ctx.beginPath(); ctx.moveTo(e.s.x, e.s.y); ctx.lineTo(e.t.x, e.t.y); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (const n of nodes) {
      // обводка — цвет отношения Клода к человеку
      const ring = n.bot ? col('--accent') : n.affinity > 0.3 ? col('--good') : n.affinity < -0.2 ? col('--bad') : col('--accent2');
      ctx.save();
      ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2); ctx.closePath();
      ctx.fillStyle = col('--card2'); ctx.fill();
      if (n.img?.complete && n.img.naturalWidth) {
        ctx.clip();
        ctx.imageSmoothingEnabled = !n.bot;
        ctx.drawImage(n.img, n.x - n.r, n.y - n.r, n.r * 2, n.r * 2);
      } else {
        ctx.fillStyle = col('--text'); ctx.font = `700 ${Math.round(n.r * 0.8)}px Inter, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText((n.name || '?')[0].toUpperCase(), n.x, n.y + 1);
      }
      ctx.restore();
      ctx.strokeStyle = ring; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = col('--text'); ctx.font = '600 12px Inter, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(n.label, n.x, n.y + n.r + 15);
    }
    graphSim.raf = requestAnimationFrame(step);
  };
  graphSim = { raf: requestAnimationFrame(step) };
  const pos = (ev) => { const b = canvas.getBoundingClientRect(); return [ev.clientX - b.left, ev.clientY - b.top]; };
  canvas.onpointerdown = (ev) => {
    const [x, y] = pos(ev);
    drag = nodes.find((n) => Math.hypot(n.x - x, n.y - y) < n.r + 4) || null;
    if (drag) canvas.setPointerCapture(ev.pointerId);
  };
  canvas.onpointermove = (ev) => { if (!drag) return; const [x, y] = pos(ev); drag.x = x; drag.y = y; ticks = 300; };
  canvas.onpointerup = () => { drag = null; };
}

/* ---------------- УРОВНИ ---------------- */
async function renderLevels() {
  const [rows, ach] = await Promise.all([api('/api/leaderboard'), api('/api/achievements')]);
  const medals = ['🥇', '🥈', '🥉'];
  $('#lvTable').innerHTML = rows.map((r, i) => `<div class="lv-row">
    <b>${medals[i] || i + 1}</b><img class="px" src="/sprites/badge-${r.tier}.png" alt="">
    <div><b>${esc(r.display_name)}</b><div class="hint">ур. ${r.level} · ${fmtNum(r.xp)} XP</div></div>
    <span class="share" style="width:140px"><i style="width:${pct((r.xp - r.cur) / Math.max(1, r.next - r.cur))}%"></i></span></div>`).join('') || '<div class="hint">Пока пусто</div>';
  const TC = { bronze: '#c98a4b', silver: '#c9d1d9', gold: '#ffd34d', ruby: '#e5484d', diamond: '#7fe0ff' };
  $('#lvAch').innerHTML = ach.map((a) => `<div class="ach"><span class="e">${a.emoji}</span>
    <div><b>${esc(a.name)}</b><div class="hint">${esc(a.desc)} · есть у ${a.owners}</div></div>
    <span class="tier" style="color:${TC[a.tier]}">${a.tier}</span></div>`).join('');
}

/* ---------------- тест-чат: картинка ---------------- */
let tcImage = null;
$('#tcFile').onchange = (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const img = new Image();
  img.onload = () => {
    const k = Math.min(1, 768 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k;
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    tcImage = c.toDataURL('image/jpeg', 0.85);
    $('#tcAttached').textContent = '🖼️ картинка прикреплена: ' + f.name;
    $('#tcAttached').classList.remove('hidden');
    URL.revokeObjectURL(img.src);
  };
  img.src = URL.createObjectURL(f);
  e.target.value = '';
};

/* ---------------- сводка ---------------- */
$('#stSumPreview').onclick = async (e) => {
  e.target.disabled = true; $('#stSumOut').innerHTML = '<span class="hint">ИИ пишет сводку… (до минуты)</span>';
  try {
    const s = await api('/api/summary/preview', { body: {} });
    $('#stSumOut').innerHTML = s.empty ? '<span class="hint">За последние сутки слишком мало сообщений</span>' : `
      <div class="card" style="background:var(--bg)">
        <div class="row" style="align-items:flex-start"><img class="px" src="${s.gif}" style="width:64px" alt=""><div style="flex:1;min-width:200px"><b>${esc(s.title)}</b><p style="white-space:pre-wrap">${esc(s.summary)}</p></div></div>
        <div class="grid g2"><div><b>🏆 Самые активные</b><div style="white-space:pre-wrap">${esc(s.top).replace(/\*\*/g, '')}</div></div><div><b>🎭 Настроение</b><div>${esc(s.mood)}</div></div></div>
        ${s.quote ? `<p><b>💬 Фраза дня:</b> ${esc(s.quote)}</p>` : ''}
        <img src="${s.chart}" style="width:100%;border-radius:10px;margin-top:8px" alt="график">
      </div>`;
  } catch (err) { $('#stSumOut').innerHTML = `<span class="sent-neg">Ошибка: ${esc(err.message)}</span>`; }
  e.target.disabled = false;
};
$('#stSumSend').onclick = async (e) => {
  if (!confirm('Отправить сводку за последние 24 часа в Discord прямо сейчас?')) return;
  e.target.disabled = true;
  try { const r = await api('/api/summary/send', { body: {} }); toast(r.ok ? 'Сводка отправлена 📰' : 'Слишком мало сообщений за сутки'); } catch (err) { toast('Ошибка: ' + err.message, 5000); }
  e.target.disabled = false;
};

const fmtDurMs = (ms) => { const h = Math.floor(ms / 3.6e6), m = Math.round((ms % 3.6e6) / 60000); return h ? `${h} ч ${m} мин` : `${m} мин`; };

/* ---------------- лимиты ИИ ---------------- */
async function renderUsage() {
  const list = await api('/api/usage').catch(() => []);
  $('#ovUsage').innerHTML = list.map((p) => {
    const frac = p.limit ? Math.min(1, p.requests / p.limit) : 0;
    const col = frac > 0.85 ? 'var(--bad)' : frac > 0.6 ? 'var(--warn)' : 'var(--good)';
    return `<div class="usage"><b>${esc(p.name)}</b>${p.downForMin ? ` <span class="badge" style="color:var(--bad)">лимит, отдых ${p.downForMin} мин</span>` : ''}
      <div class="bar" style="margin-top:8px"><div class="track"><div class="fill" style="width:${pct(frac)}%;background:${col}"></div></div><span class="num">${p.requests}${p.limit ? '/' + p.limit : ''}</span></div>
      <div class="hint">успешно ${p.ok} · ошибок ${p.errors} · токенов ${fmtNum(p.tokens)}${p.limitHits ? ` · упёрлись в лимит ${p.limitHits}×` : ''}</div>
      <div class="models">${p.models.map((m) => `${esc(m.model)}: ${m.ok}/${m.calls}${m.avgMs ? ` · ~${(m.avgMs / 1000).toFixed(1)} с` : ''}`).join('<br>') || 'за последний час запросов не было'}</div></div>`;
  }).join('') || '<div class="hint">Запросов ещё не было</div>';
}

/* ---------------- расписание настроения ---------------- */
function drawSchedule(list) {
  $('#mdSchedule').innerHTML = `<div class="sched hint"><span>с (час)</span><span>до</span><span>энергия</span><span>радость</span><span>название</span><span></span></div>`
    + list.map((p, i) => `<div class="sched" data-i="${i}">
      <input type="number" min="0" max="23" value="${p.from}" data-k="from"><input type="number" min="1" max="24" value="${p.to}" data-k="to">
      <label class="f"><input type="range" min="-0.5" max="0.5" step="0.05" value="${p.energy || 0}" data-k="energy"><span class="hint">${(p.energy || 0) > 0 ? '+' : ''}${p.energy || 0}</span></label>
      <label class="f"><input type="range" min="-0.5" max="0.5" step="0.05" value="${p.valence || 0}" data-k="valence"><span class="hint">${(p.valence || 0) > 0 ? '+' : ''}${p.valence || 0}</span></label>
      <input type="text" value="${esc(p.name || '')}" data-k="name" placeholder="название">
      <button class="btn sm danger" data-del data-admin>✕</button></div>`).join('');
  $$('#mdSchedule input[type=range]').forEach((inp) => inp.oninput = () => { inp.nextElementSibling.textContent = (inp.value > 0 ? '+' : '') + inp.value; });
  $$('#mdSchedule [data-del]').forEach((b) => b.onclick = () => { const l = collectSchedule(); l.splice(Number(b.closest('[data-i]').dataset.i), 1); drawSchedule(l); });
}
function collectSchedule() {
  return $$('#mdSchedule .sched[data-i]').map((row) => {
    const o = {};
    $$('[data-k]', row).forEach((i) => o[i.dataset.k] = i.type === 'text' ? i.value : Number(i.value));
    return o;
  });
}
$('#mdSchedAdd').onclick = () => drawSchedule([...collectSchedule(), { from: 12, to: 14, energy: 0.1, valence: 0, name: 'новый период' }]);
$('#mdSchedSave').onclick = async () => {
  state.settings = (await api('/api/settings', { body: { personality: { schedule: collectSchedule() } } })).settings;
  toast('Расписание сохранено');
};

/* ---------------- сайт для друзей: сессии ---------------- */
async function renderSessions() {
  const list = await api('/api/sessions').catch(() => []);
  $('#stSessions').innerHTML = list.map((x) => `<div class="list-row" data-sid="${esc(x.id)}">
    <div><b>${esc(x.name || '—')}</b> <span class="badge">${x.role === 'admin' ? 'админ' : x.role === 'friend' ? 'друг' : 'гость'}</span>${x.current ? ' <span class="badge" style="color:var(--good)">это ты</span>' : ''}
    <div class="hint">${x.method === 'discord' ? 'вход через Discord' : 'по паролю'} · был ${ago(x.lastSeen)} · ${esc((x.ua || '').replace(/.*(Chrome|Firefox|Safari|Edg|YaBrowser|OPR)[^ ]*/, '$1').slice(0, 30))}</div></div>
    ${x.current ? '' : '<button class="btn sm danger" data-revoke>Выкинуть</button>'}</div>`).join('') || '<div class="hint">Никого</div>';
  $$('#stSessions [data-revoke]').forEach((b) => b.onclick = async () => { await api(`/api/sessions/${encodeURIComponent(b.closest('[data-sid]').dataset.sid)}`, { method: 'DELETE' }); renderSessions(); });
}

/* ---------------- бэкапы ---------------- */
async function renderBackups() {
  const d = await api('/api/backups').catch(() => ({ list: [] }));
  const cl = d.cloudList || [];
  $('#stBackups').innerHTML = `<div class="hint" style="margin-bottom:6px">Папка: <code>${esc(d.dir || '')}</code></div>`
    + `<div class="hint" style="margin-bottom:6px">☁️ Облако: ${d.cloud ? `<code>${esc(d.cloud)}</code> — копий ${cl.length}${cl[0] ? `, последняя ${ago(cl[0].time)}` : ''}` : 'выключено'}</div>`
    + (d.list.slice(0, 6).map((b) => `<div class="list-row"><span>💾 ${esc(b.name)}</span><span class="hint">${(b.size / 1024 / 1024).toFixed(1)} МБ · ${ago(b.time)}</span></div>`).join('') || '<div class="hint">Копий пока нет</div>');
}
$('#stBackupNow').onclick = async (e) => { e.target.disabled = true; try { await api('/api/backups', { body: {} }); toast('Копия сделана 💾'); renderBackups(); } catch (err) { toast('Ошибка: ' + err.message); } e.target.disabled = false; };

/* ---------------- итог недели ---------------- */
$('#stWeekPreview').onclick = async (e) => {
  e.target.disabled = true; $('#stWeekOut').innerHTML = '<span class="hint">Считаю неделю…</span>';
  try {
    const w = await api('/api/weekly/preview', { body: {} });
    $('#stWeekOut').innerHTML = w.empty ? '<span class="hint">За неделю слишком мало сообщений</span>' : `<div class="card" style="background:var(--bg)"><b>${esc(w.title)}</b><p style="white-space:pre-wrap">${esc(w.description).replace(/\*\*/g, '')}</p>${w.fields.map((f) => `<p><b>${esc(f.name)}</b><br><span style="white-space:pre-wrap">${esc(f.value).replace(/\*\*/g, '')}</span></p>`).join('')}</div>`;
  } catch (err) { $('#stWeekOut').innerHTML = `<span class="sent-neg">Ошибка: ${esc(err.message)}</span>`; }
  e.target.disabled = false;
};
$('#stWeekSend').onclick = async (e) => {
  if (!confirm('Отправить итог недели в Discord прямо сейчас?')) return;
  e.target.disabled = true;
  try { const r = await api('/api/weekly/send', { body: {} }); toast(r.ok ? 'Итог недели отправлен 🗓️' : 'Слишком мало сообщений'); } catch (err) { toast('Ошибка: ' + err.message, 5000); }
  e.target.disabled = false;
};

/* ---------------- мем-генератор ---------------- */
function drawMeme() {
  if (!$('#mmMood').options.length) $('#mmMood').innerHTML = Object.entries(state.sprites || {}).map(([n, ru]) => `<option value="${n}">${esc(ru)}</option>`).join('') || '<option value="happy">весёлый</option>';
  $('#mmImg').src = `/api/meme?top=${encodeURIComponent($('#mmTop').value)}&bottom=${encodeURIComponent($('#mmBottom').value)}&mood=${$('#mmMood').value || 'happy'}`;
}
let mmT;
['#mmTop', '#mmBottom', '#mmMood'].forEach((sel) => $(sel).addEventListener('input', () => { clearTimeout(mmT); mmT = setTimeout(drawMeme, 300); }));


/* ---------------- развлечения ---------------- */
const SLOT_RU = { head: 'Голова', face: 'Лицо', neck: 'Шея' };
async function renderFun() {
  const d = await api('/api/fun');
  $('#funHint').textContent = d.festive ? `🎄 Новогодний режим · до Нового года ${d.daysToNewYear} дн.` : `До Нового года ${d.daysToNewYear} дн. · новогодний режим включится 1 декабря`;
  $('#funSprite').src = `/sprites/${state.lastMood?.label || 'happy'}.gif?t=${Date.now()}`;
  const worn = Object.values(d.outfit.state);
  $('#funOutfit').innerHTML = worn.length
    ? worn.map((w) => `${d.outfit.accessories[w.item]?.emoji || ''} <b>${esc(d.outfit.accessories[w.item]?.ru || w.item)}</b> — ещё ${Math.max(1, Math.ceil((w.until - Date.now()) / 3.6e6))} ч`).join('<br>')
    : (d.festive ? '🎅 Сезонная новогодняя шапка' : 'Без аксессуаров. Друзья покупают их в Discord: /shop и /buy');
  if (state.role === 'admin') {
    const acc = Object.entries(d.outfit.accessories);
    $('#funOutfitAdmin').innerHTML = Object.keys(SLOT_RU).map((slot) => `<label class="f"><span>${SLOT_RU[slot]}</span><select data-slot="${slot}">
      <option value="">— ничего —</option>${acc.filter(([, a]) => a.slot === slot).map(([k, a]) => `<option value="${k}" ${d.outfit.state[slot]?.item === k ? 'selected' : ''}>${a.emoji} ${esc(a.ru)}</option>`).join('')}</select></label>`).join('')
      + '<p class="hint" style="margin:0">Надеть из панели на 24 часа (бесплатно, только админ).</p>';
    $$('#funOutfitAdmin select').forEach((s) => s.onchange = async () => {
      await api('/api/outfit', { body: { slot: s.dataset.slot, item: s.value || null } });
      toast('Наряд обновлён'); renderFun();
    });
  }
  $('#funRich').innerHTML = d.rich.map((r, i) => `<div class="list-row"><span>${['🥇', '🥈', '🥉'][i] || `${i + 1}.`} <a href="#user/${encodeURIComponent(r.user_id)}">${esc(r.display_name)}</a></span><b>${fmtNum(r.coins)} 🪙</b></div>`).join('') || '<span class="hint">Пока ни у кого нет монет</span>';
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  const left = (b) => { let n = new Date(t0.getFullYear(), b.month - 1, b.day); if (n < t0) n = new Date(t0.getFullYear() + 1, b.month - 1, b.day); return Math.round((n - t0) / 864e5); };
  $('#funBdays').innerHTML = d.birthdays.map((b) => ({ ...b, left: left(b) })).sort((x, y) => x.left - y.left)
    .map((b) => `<div class="list-row"><span>${b.left === 0 ? '🎉' : '🎂'} ${esc(b.display_name || '?')}</span><span class="hint">${b.day}.${String(b.month).padStart(2, '0')} · ${b.left === 0 ? 'сегодня!' : `через ${b.left} дн.`}</span></div>`).join('')
    || '<span class="hint">Пока никого. Друзья добавляют свой: /birthday set — или просто пишут в чат «у меня др 12 марта».</span>';
  $('#funStars').innerHTML = d.stars.map((s) => `<div class="list-row" style="align-items:flex-start"><span style="white-space:normal">⭐<b>${s.stars}</b> <b>${esc(s.display_name || '?')}</b>: ${esc((s.content || '[вложение]').slice(0, 140))}</span><a class="hint" target="_blank" href="https://discord.com/channels/${s.guild_id}/${s.channel_id}/${s.msg_id}">→</a></div>`).join('')
    || '<span class="hint">Пока пусто. 3 звезды ⭐ под сообщением — и оно попадает на стену славы.</span>';
  $('#funWordle').innerHTML = d.wordle.map((w, i) => `<div class="list-row"><span>${i + 1}. ${esc(w.name)}</span><span class="hint">${w.wins} побед · ${Number(w.avg).toFixed(1)} попытки</span></div>`).join('') || '<span class="hint">Ещё никто не угадал слово дня — /wordle</span>';
  $('#funShop').innerHTML = Object.values(d.shop).map((s) => `<div class="list-row"><span>${esc(s.name)}</span><b>${s.price} 🪙</b></div>`).join('');
  $('#funWrappedBtn').onclick = () => {
    $('#funWrapped').innerHTML = `<img class="px wrapped-img" alt="Server Wrapped" src="/api/wrapped/server.png?t=${Date.now()}">`;
  };
}

/* ---------------- мысли Клода ---------------- */
state.thoughtId = null;
async function loadThoughtList() {
  const list = await api('/api/thoughts?limit=150');
  $('#thList').innerHTML = list.map((t) => `<div class="th-item ${t.id === state.thoughtId ? 'on' : ''}" data-tid="${t.id}">
      <div class="row" style="justify-content:space-between;gap:6px"><b>${esc(t.author)}</b><span class="hint">${fmtTime(t.ts)} · #${esc(t.channel || '')}</span></div>
      <div class="th-in">${esc(t.input)}</div>
      <div class="th-out">→ ${esc(t.output)}${t.image ? ` 🖼️ ${esc(t.image)}` : ''}</div>
    </div>`).join('') || '<span class="hint">Пока пусто — записи появятся после следующих ответов Клода в Discord.</span>';
  $$('#thList .th-item').forEach((el) => el.onclick = () => showThought(Number(el.dataset.tid)));
}
async function showThought(id) {
  state.thoughtId = id;
  $$('#thList .th-item').forEach((el) => el.classList.toggle('on', Number(el.dataset.tid) === id));
  const t = await api(`/api/thoughts/${id}`);
  const role = { system: '⚙️ Инструкции и память (system)', user: '👤 Чат (user)', assistant: '🤖 Клод раньше (assistant)' };
  const chars = t.prompt.reduce((a, m) => a + m.content.length, 0);
  $('#thView').innerHTML = `
    <h3 style="margin-bottom:6px">${esc(t.author)} · <span class="hint">${new Date(t.ts).toLocaleString('ru-RU')}</span></h3>
    <div class="th-why">🤔 <b>Почему ответил:</b> ${esc(t.reason || '—')}</div>
    <div class="grid g3" style="gap:8px;margin:12px 0">
      <div class="tile"><div class="v" style="font-size:16px">${esc(state.sprites?.[t.mood] || t.mood || '—')}</div><div class="l">настроение</div></div>
      <div class="tile"><div class="v" style="font-size:16px">${(t.latency / 1000).toFixed(1)} с</div><div class="l">думал · ${t.tokens || '?'} токенов</div></div>
      <div class="tile"><div class="v" style="font-size:13px;word-break:break-all">${esc(t.model || '—')}</div><div class="l">${esc(t.provider || '')}${t.extra?.sawImages ? ' · видел картинки' : ''}</div></div>
    </div>
    <h3>📥 Что написали</h3><div class="th-box">${esc(t.input)}</div>
    <h3>📤 Что ответил</h3><div class="th-box out">${esc(t.output)}${t.image ? `<div class="hint">картинка: ${esc(t.image)}</div>` : ''}${t.react ? `<div class="hint">реакция: ${esc(t.react)}</div>` : ''}</div>
    <h3>🧠 Что вспомнил о человеке (${t.facts.length})</h3>
    <div class="chips">${t.facts.map((f) => `<span class="chip">${esc(f)}</span>`).join('') || '<span class="hint">ничего — подходящих фактов не нашлось</span>'}</div>
    <h3 style="margin-top:14px">📜 Весь промпт (${t.prompt.length} сообщ., ${fmtNum(chars)} символов)</h3>
    ${t.prompt.map((m, i) => `<details class="th-msg ${m.role}" ${i === 0 || i === t.prompt.length - 1 ? 'open' : ''}><summary>${role[m.role] || m.role} · ${fmtNum(m.content.length)} симв.</summary><pre>${esc(m.content)}</pre></details>`).join('')}`;
  if (window.innerWidth < 900) $('#thView').scrollIntoView({ behavior: 'smooth' });
}
async function renderThoughts() {
  await loadThoughtList();
  if (state.thoughtId) showThought(state.thoughtId);
  $('#thRefresh').onclick = () => loadThoughtList();
}


/* ---------------- 🎙️ голосовая модерация ---------------- */
state.vm = { timer: null, oldest: 0 };
const VM_ENGINE = { giga: '🗣️ GigaAM v3 (локально)', vosk: '🗣️ Vosk small (локально)', groq: 'Groq Whisper', gemini: 'Gemini — только громкие вспышки' };
const VM_AI = { yes: '🤖 да', no: '🤖 нет', limit: '🤖 лимит', skip: '🤖 пропуск' };
function vmVerdict(r) {
  if (r.verdict === 'hit') return '<span class="vm-v hit">нарушение</span>';
  if (r.verdict === 'grey') return '<span class="vm-v grey">спорно</span>';
  if (!r.text) return '<span class="vm-v none">не распознано</span>';
  return '<span class="vm-v ok">чисто</span>';
}
/** Подсветить в тексте цитату-нарушение (ё/е — как одна буква) */
function vmMark(text, quote) {
  const t = esc(text || '');
  if (!quote) return t || '<span class="hint">—</span>';
  const q = esc(quote).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[её]/g, '[её]');
  try { return t.replace(new RegExp(q, 'i'), (m) => `<mark>${m}</mark>`); } catch { return t; }
}
function vmRow(r) {
  const low = (r.words || []).filter((w) => w.c < 0.55).map((w) => w.w);
  return `<tr class="${r.verdict || ''}">
    <td class="hint" style="white-space:nowrap">${fmtTime(r.ts)}</td>
    <td><b>${esc(r.user_name)}</b><div class="hint">${esc(r.channel || '')}</div></td>
    <td class="vm-text">${vmMark(r.text, r.quote)}${low.length ? `<div class="vm-words">неуверенно: <span class="lo">${esc(low.join(', '))}</span></div>` : ''}${r.note ? `<div class="vm-words">${esc(r.note)}</div>` : ''}</td>
    <td>${vmVerdict(r)}${r.why ? `<div class="hint" style="font-size:11px">${esc(r.why)}</div>` : ''}</td>
    <td class="hint" style="white-space:nowrap">${r.ai ? VM_AI[r.ai] || esc(r.ai) : ''}</td>
    <td style="white-space:nowrap">${r.action ? (r.action === 'warn' ? '⚠️ предупр.' : '🔇 ' + esc(r.action)) : ''}</td>
    <td class="hint" style="white-space:nowrap">${r.sec} с · ${r.ms ?? '?'} мс<div style="font-size:11px">громк. ${r.level ?? '?'} · ${esc(r.engine)}</div></td>
  </tr>`;
}
async function loadVmUtt(append = false) {
  const p = new URLSearchParams({ filter: $('#vmFilter').value, q: $('#vmSearch').value.trim(), limit: 100 });
  if (append && state.vm.oldest) p.set('before', state.vm.oldest);
  const rows = await api('/api/voicemod/utterances?' + p);
  if (rows.length) state.vm.oldest = rows.at(-1).id;
  const head = '<tr><th>Когда</th><th>Кто</th><th>Что сказал</th><th>Вердикт</th><th>ИИ</th><th>Итог</th><th>Звук</th></tr>';
  const html = rows.map(vmRow).join('');
  if (append) $('#vmUtt').insertAdjacentHTML('beforeend', html);
  else $('#vmUtt').innerHTML = head + (html || '<tr><td colspan="7" class="hint">Пока пусто — реплики появятся, когда в войсе кто-то заговорит.</td></tr>');
  $('#vmMore').classList.toggle('hidden', rows.length < 100);
}
async function loadVmState() {
  const d = await api('/api/voicemod');
  const s = d.stats, c = d.config;
  $('#vmTiles').innerHTML = [
    [d.connected ? '🟢 ' + esc(d.channel) : d.listen ? '⚪ ждёт людей' : '🔴 выключено', 'войс'],
    [fmtNum(s.utt) + ` <span class="hint" style="font-size:13px">${Math.round((s.sec || 0) / 60)} мин</span>`, 'реплик сегодня'],
    [`${s.hit} / ${s.grey}`, 'нарушений / спорных'],
    [`${s.ai} <span class="hint" style="font-size:13px">из ${c.aiDaily}</span>`, 'запросов к нейронке'],
  ].map(([v, l]) => `<div class="tile"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('');
  const pm = (ok, t) => `<div class="list-row"><span>${t}</span><b>${ok ? '✅' : '❌'}</b></div>`;
  $('#vmStatus').innerHTML = `<h3>Состояние</h3>
    <div class="list-row"><span>Модерация</span><b>${d.listen ? '🟢 включена' : '🔴 выключена'}</b></div>
    <div class="list-row"><span>Распознавание</span><b>${VM_ENGINE[d.engine] || esc(d.engine)}${VM_ENGINE[d.engine] && ['giga', 'vosk'].includes(d.engine) ? (d.asrReady ? ' · готово' : ' · загрузится при заходе в войс') : ''}</b></div>
    <div class="list-row"><span>Подключение</span><b>${d.connected ? esc(d.status) : '—'}</b></div>
    <div class="list-row"><span>В канале</span><span>${d.inChannel.map(esc).join(', ') || '—'}</span></div>
    <div class="list-row"><span>Прощено нейронкой</span><b>${s.cleared}</b></div>
    <h3 style="margin-top:12px">Права Клода</h3>
    ${pm(d.perms.connect, 'Подключаться к войсу')}${pm(d.perms.move, 'Перемещать участников (кик из войса)')}${pm(d.perms.timeout, 'Отправлять в тайм-аут')}
    ${!d.perms.move || !d.perms.timeout ? '<p class="hint" style="margin-top:6px">Без этих прав работают только предупреждения. Дай их роли Клода в настройках сервера.</p>' : ''}
    <div class="row" style="margin-top:12px"><button class="btn sm ${d.listen ? 'danger' : 'primary'}" id="vmToggle">${d.listen ? 'Выключить' : 'Включить'}</button></div>`;
  $('#vmToggle').onclick = async () => { await api('/api/voicemod/config', { body: { listen: !d.listen } }); toast(d.listen ? 'Выключено' : 'Включено'); loadVmState(); };
  if (!$('#vmCfg').contains(document.activeElement)) { // не перерисовывать форму, пока её редактируют
    $('#vmCfg').innerHTML = `<h3>⚙️ Настройки</h3>
      <div class="form-grid">
        <label>Запросов к нейронке в сутки<input type="number" id="vmAi" min="0" max="500" value="${c.aiDaily}"></label>
        <label>Окно нарушений, ч<input type="number" id="vmWin" min="1" max="168" value="${c.warnWindowH}"></label>
        <label>Тайм-аут за 2-е, мин<input type="number" id="vmT1" min="1" max="1440" value="${c.timeoutMin[1]}"></label>
        <label>Тайм-аут за 3-е и дальше, мин<input type="number" id="vmT2" min="1" max="10080" value="${c.timeoutMin[2]}"></label>
        <label>Движок распознавания<select id="vmAsr"><option value="">авто (лучший)</option>${(d.engines || []).map((e) => `<option value="${e.id}" ${d.asr === e.id ? 'selected' : ''} ${e.available ? '' : 'disabled'}>${esc(e.name)}${e.available ? '' : ' — не установлен'}</option>`).join('')}</select></label>
        <label>Хранить реплики, дней<input type="number" id="vmKeep" min="1" max="30" value="${c.keepDays}"></label>
        <label>Gemini-запасной путь, в сутки<input type="number" id="vmGem" min="0" max="500" value="${c.geminiDaily}"></label>
      </div>
      <label class="check" style="margin-top:8px"><input type="checkbox" id="vmSave" ${c.saveTranscripts ? 'checked' : ''}> Сохранять текст реплик для отладки</label>
      <label class="check"><input type="checkbox" id="vmAnn" ${c.announce ? 'checked' : ''}> Объявлять в чате (заход Клода, отстранения)</label>
      <label class="check"><input type="checkbox" id="vmIl" ${c.illegal ? 'checked' : ''}> 🚫 Выкидывать за незаконное (детская порнография, теракт — сразу из войса, повтор — тайм-аут; остальное — сначала предупреждение)</label>
      <label class="check"><input type="checkbox" id="vmTalk" ${c.talk ? 'checked' : ''}> 🗣️ Клод отвечает голосом на «Клод, …» (голос Windows, ответ дублируется текстом в чат войса)</label>
      <label class="check"><input type="checkbox" id="vmMute" ${c.insultMute ? 'checked' : ''}> 🔇 Мутить за оскорбления (кик из войса + тайм-аут со 2-го раза). Выключено — только предупреждение в ЛС</label>
      <label class="check"><input type="checkbox" id="vmGrey" ${c.greyPunish ? 'checked' : ''}> Наказывать за спорные фразы (после проверки нейронкой)</label>
      <div class="row" style="margin-top:10px"><button class="btn sm primary" id="vmSaveCfg">Сохранить</button><span class="hint">в журнале: ${fmtNum(d.total)} реплик</span></div>`;
    $('#vmSaveCfg').onclick = async () => {
      await api('/api/voicemod/config', { body: { aiDaily: +$('#vmAi').value, warnWindowH: +$('#vmWin').value, timeoutMin: [0, +$('#vmT1').value, +$('#vmT2').value], keepDays: +$('#vmKeep').value, geminiDaily: +$('#vmGem').value, saveTranscripts: $('#vmSave').checked, announce: $('#vmAnn').checked, greyPunish: $('#vmGrey').checked, insultMute: $('#vmMute').checked, talk: $('#vmTalk').checked, illegal: $('#vmIl').checked, asr: $('#vmAsr').value || null } });
      toast('Сохранено'); $('#vmSaveCfg').blur(); loadVmState();
    };
  }
  $('#vmStrikes').innerHTML = d.strikes.map((x) => `<div class="list-row"><span>${esc(x.name)} · <b>${x.n}</b> ${x.n === 1 ? '(предупреждён)' : '(отстранялся)'} <span class="hint">${ago(x.last)}</span></span><button class="btn sm" data-vmclear="${esc(x.uid)}">Простить</button></div>`).join('') || '<span class="hint">Никого — все ведут себя прилично 🙂</span>';
  $$('[data-vmclear]').forEach((b) => b.onclick = async () => { await api(`/api/voicemod/strikes/${encodeURIComponent(b.dataset.vmclear)}/clear`, { body: {} }); toast('Нарушения сброшены'); loadVmState(); });
  $('#vmLog').innerHTML = d.log.map((r) => `<div class="list-row"><span>${esc(r.name)} — ${r.action === 'warn' ? '⚠️ предупреждение' : esc(r.action)}<div class="hint" style="font-size:12px">«${esc((r.text || '').slice(0, 90))}»</div></span><span class="hint">${ago(r.ts)}</span></div>`).join('') || '<span class="hint">Наказаний пока не было</span>';
}
async function renderVoiceMod() {
  state.vm.oldest = 0;
  await Promise.all([loadVmState(), loadVmUtt(), loadChatMod(), initScan(), loadBanwords(), loadModGifs()]).catch((e) => toast(e.message));
  $('#vmRefresh').onclick = () => { loadVmState(); loadVmUtt(); };
  $('#vmFilter').onchange = () => loadVmUtt();
  let t; $('#vmSearch').oninput = () => { clearTimeout(t); t = setTimeout(() => loadVmUtt(), 300); };
  $('#vmMore').onclick = () => loadVmUtt(true);
  $('#vmClearJournal').onclick = async () => { if (!confirm('Удалить все сохранённые реплики? Это нельзя отменить.')) return; await api('/api/voicemod/journal/clear', { body: {} }); toast('Журнал очищен'); loadVmState(); loadVmUtt(); };
  const test = async () => {
    const text = $('#vmTestText').value.trim(); if (!text) return;
    $('#vmTestOut').innerHTML = '<span class="hint">проверяю…</span>';
    const r = await api('/api/voicemod/test', { body: { text, ai: $('#vmTestAi').checked } });
    const v = r.verdict;
    $('#vmTestOut').innerHTML = `${vmVerdict({ verdict: v.level, text })} ${v.quote ? `«<b>${esc(v.quote)}</b>»` : ''} <span class="hint">${esc(v.why || (v.level ? '' : 'не оскорбление'))}${v.score ? ` · вес ${v.score}` : ''}</span>${r.ai !== undefined ? `<div class="hint" style="margin-top:4px">нейронка: ${r.ai === true ? 'оскорбление' : r.ai === false ? 'не оскорбление' : 'не ответила / лимит'} · осталось запросов: ${r.aiLeft}</div>` : ''}`;
  };
  $('#vmTestBtn').onclick = test;
  $('#vmRecBtn').onclick = () => vmRecToggle().catch((e) => toast(e.message));
  $('#vmRecFile').onchange = (e) => vmRecFile(e.target.files[0]);
  $('#vmTestText').onkeydown = (e) => { if (e.key === 'Enter') test(); };
  clearInterval(state.vm.timer);
  state.vm.timer = setInterval(() => {
    if ($('[data-view=voicemod]').classList.contains('hidden')) { clearInterval(state.vm.timer); return; }
    if ($('#vmLive').checked && document.visibilityState === 'visible') {
      loadVmState().catch(() => {});
      loadChatMod().catch(() => {});
      if (!$('#vmSearch').value && $$('#vmUtt tr').length <= 101) loadVmUtt().catch(() => {}); // не сбивать подгруженную историю
    }
  }, 5000);
}

/* ---------------- 🎤 проверка распознавания своим голосом ---------------- */
state.rec = null;
const VM_REC_MAX = 30;
function vmWav(f32, rate) { // Float32 моно → WAV (для прослушивания оригинала)
  const n = f32.length, b = new ArrayBuffer(44 + n * 2), v = new DataView(b);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, f32[i])) * 32767, true);
  return new Blob([b], { type: 'audio/wav' });
}
async function vmRecSend(f32, rate) {
  if (f32.length < rate * 0.4) { $('#vmRecOut').innerHTML = '<span class="hint">Слишком коротко — скажи хотя бы пару слов.</span>'; return; }
  const i16 = new Int16Array(f32.length);
  for (let i = 0; i < f32.length; i++) i16[i] = Math.max(-1, Math.min(1, f32[i])) * 32767;
  $('#vmRecOut').innerHTML = '<span class="hint">Распознаю…</span>';
  const res = await fetch(`/api/voicemod/asr-test?rate=${rate}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: i16.buffer });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) { $('#vmRecOut').innerHTML = `<span class="hint">Ошибка: ${esc(d.error || res.status)}</span>`; return; }
  const orig = URL.createObjectURL(vmWav(f32, rate));
  $('#vmRecOut').innerHTML = `
    <div class="grid g2" style="gap:10px;margin-bottom:10px">
      <div><div class="hint">🎙️ что ты записал (${(f32.length / rate).toFixed(1)} с)</div><audio controls src="${orig}" style="width:100%"></audio></div>
      <div><div class="hint">👂 что получил распознаватель (16 кГц, после обработки)</div><audio controls src="data:audio/wav;base64,${d.wav}" style="width:100%"></audio></div>
    </div>
    <div class="table-wrap"><table><tr><th>Движок</th><th>Распознано</th><th>Вердикт</th><th>Время</th></tr>
    ${d.engines.map((e) => `<tr><td><b>${esc(e.name)}</b>${e.engine === d.current ? ' <span class="chip on" style="font-size:11px">в войсе</span>' : ''}</td>
      <td class="vm-text">${e.error ? `<span class="hint">${esc(e.error)}</span>` : vmMark(e.text, e.verdict?.quote)}${(e.words || []).some((w) => w.c < 0.55) ? `<div class="vm-words">неуверенно: <span class="lo">${esc(e.words.filter((w) => w.c < 0.55).map((w) => w.w).join(', '))}</span></div>` : ''}</td>
      <td>${e.error ? '' : vmVerdict({ verdict: e.verdict?.level, text: e.text })}${e.verdict?.why ? `<div class="hint" style="font-size:11px">${esc(e.verdict.why)}</div>` : ''}</td>
      <td class="hint">${e.ms != null ? `${e.ms} мс` : ''}</td></tr>`).join('')}
    </table></div>`;
}
async function vmRecToggle() {
  if (state.rec) { // стоп
    const r = state.rec; state.rec = null;
    clearInterval(r.timer); r.proc.disconnect(); r.src.disconnect(); r.stream.getTracks().forEach((t) => t.stop());
    const len = r.chunks.reduce((s, c) => s + c.length, 0), f32 = new Float32Array(len);
    let o = 0; for (const c of r.chunks) { f32.set(c, o); o += c.length; }
    await r.ctx.close();
    $('#vmRecBtn').textContent = '🎤 Записать'; $('#vmRecBtn').classList.replace('danger', 'primary'); $('#vmRecLvl').style.width = '0';
    await vmRecSend(f32, r.ctx.sampleRate).catch((e) => { $('#vmRecOut').innerHTML = `<span class="hint">Ошибка: ${esc(e.message)}</span>`; });
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) { toast('Браузер не даёт доступ к микрофону (нужен https или localhost)'); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
  catch (e) { toast('Нет доступа к микрофону: ' + e.message); return; }
  const ctx = new AudioContext(), src = ctx.createMediaStreamSource(stream), proc = ctx.createScriptProcessor(4096, 1, 1);
  const r = { ctx, src, proc, stream, chunks: [], t0: Date.now(), timer: null };
  proc.onaudioprocess = (ev) => {
    const d = ev.inputBuffer.getChannelData(0); r.chunks.push(new Float32Array(d));
    let p = 0; for (let i = 0; i < d.length; i += 16) p = Math.max(p, Math.abs(d[i]));
    $('#vmRecLvl').style.width = Math.min(100, p * 140) + '%';
  };
  src.connect(proc); proc.connect(ctx.destination);
  r.timer = setInterval(() => {
    const s = (Date.now() - r.t0) / 1000;
    $('#vmRecTime').textContent = s.toFixed(1) + ' с';
    if (s >= VM_REC_MAX) vmRecToggle();
  }, 100);
  state.rec = r;
  $('#vmRecBtn').textContent = '⏹ Стоп и распознать'; $('#vmRecBtn').classList.replace('primary', 'danger');
  $('#vmRecOut').innerHTML = '<span class="hint">Говори… (до 30 с)</span>';
}
async function vmRecFile(file) {
  if (!file) return;
  $('#vmRecOut').innerHTML = '<span class="hint">Читаю файл…</span>';
  try {
    const ctx = new AudioContext();
    const ab = await ctx.decodeAudioData(await file.arrayBuffer());
    const ch = ab.getChannelData(0), n = Math.min(ch.length, ab.sampleRate * 60);
    const f32 = new Float32Array(n);
    for (let c = 0; c < ab.numberOfChannels; c++) { const d = ab.getChannelData(c); for (let i = 0; i < n; i++) f32[i] += d[i] / ab.numberOfChannels; }
    await ctx.close();
    await vmRecSend(f32, ab.sampleRate);
  } catch (e) { $('#vmRecOut').innerHTML = `<span class="hint">Не получилось прочитать файл: ${esc(e.message)}</span>`; }
}

/* ---------------- 💬 травля Клода в чате ---------------- */
async function loadChatMod() {
  const d = await api('/api/chatmod');
  const c = d.config;
  if (!$('#cmCard').contains(document.activeElement)) {
    $('#cmCfg').innerHTML = `
      <label class="check"><input type="checkbox" id="cmOn" ${c.enabled ? 'checked' : ''}> Включено</label>
      <div class="form-grid" style="margin-top:8px">
        <label>Очков до предупреждения<input type="number" id="cmWarn" step="0.5" min="1" max="10" value="${c.warnAt}"></label>
        <label>Очков до тайм-аута<input type="number" id="cmTo" step="0.5" min="1.5" max="20" value="${c.timeoutAt}"></label>
        <label>Тайм-ауты за сутки, мин<input type="text" id="cmMins" value="${c.timeoutMin.join(', ')}"></label>
        <label>Проверок нейронкой в сутки<input type="number" id="cmAi" min="0" max="200" value="${c.aiDaily}"></label>
      </div>
      <label class="check" style="margin-top:8px"><input type="checkbox" id="cmMute" ${c.insultMute ? 'checked' : ''}> 🔇 Тайм-аут за травлю Клода. Выключено — только предупреждение</label>
      <label class="check" style="margin-top:8px"><input type="checkbox" id="cmIl" ${c.illegalEnabled ? 'checked' : ''}> 🚫 Тайм-аут за незаконное (детская порнография и теракты — сразу, наркотики, слив данных, взлом, доведение до суицида — после предупреждения)</label>
      <div class="form-grid"><label>Тайм-ауты за незаконное, мин<input type="text" id="cmIlMins" value="${c.illegalMin.join(', ')}"></label></div>
      <div class="row" style="margin-top:10px"><button class="btn sm primary" id="cmSave">Сохранить</button><span class="hint">нейронка сегодня: ${d.aiUsed} из ${c.aiDaily}</span></div>`;
    $('#cmSave').onclick = async () => {
      await api('/api/chatmod/config', { body: { enabled: $('#cmOn').checked, warnAt: +$('#cmWarn').value, timeoutAt: +$('#cmTo').value, aiDaily: +$('#cmAi').value, timeoutMin: $('#cmMins').value.split(/[,\s]+/).filter(Boolean).map(Number), illegalEnabled: $('#cmIl').checked, insultMute: $('#cmMute').checked, illegalMin: $('#cmIlMins').value.split(/[,\s]+/).filter(Boolean).map(Number) } });
      toast('Сохранено'); $('#cmSave').blur(); loadChatMod();
    };
  }
  $('#cmActive').innerHTML = d.active.map((x) => `<div class="list-row"><span>${esc(x.name)} · <b>${x.points}</b> очк.${x.warned ? ' · ⚠️ предупреждён' : ''}${x.timeouts ? ` · 🔇 ${x.timeouts} тайм-аут(а) за сутки` : ''}</span><button class="btn sm" data-cmforgive="${esc(x.uid)}">Простить</button></div>`).join('') || '<span class="hint">Никто не травит Клода 🙂</span>';
  $$('[data-cmforgive]').forEach((b) => b.onclick = async () => { await api(`/api/chatmod/forgive/${encodeURIComponent(b.dataset.cmforgive)}`, { body: {} }); toast('Прощено'); loadChatMod(); });
  $('#cmLog').innerHTML = d.log.map((r) => `<div class="list-row"><span>${esc(r.user_name)} — <b>${esc(r.action)}</b> <span class="hint">(${r.points} очк.)</span><div class="hint" style="font-size:12px">«${esc((r.quote || r.text || '').slice(0, 100))}»${r.note ? ` · ${esc(r.note)}` : ''}</div></span><span class="hint">${ago(r.ts)}</span></div>`).join('') || '<span class="hint">Пока ничего</span>';
}

/* ---------------- 🎞️ гифки в ЛС (галерея) ---------------- */
let mgCat = null;
/** Картинки грузим по одной: каждая рисуется на сервере, так бот не подвисает */
function mgQueue(box) {
  const imgs = [...box.querySelectorAll('img[data-src]')];
  const next = () => { const im = imgs.shift(); if (!im) return; im.onload = im.onerror = next; im.src = im.dataset.src; };
  next();
}
async function loadModGifs() {
  mgCat = await api('/api/modgif/catalog');
  $('#mgTotal').textContent = `Вариантов анимации: ${mgCat.total.variants}, стилей: ${mgCat.total.styles} — всего ${fmtNum(mgCat.total.combos)} комбинаций.`;
  $('#mgKind').innerHTML = mgCat.kinds.map((k) => `<option value="${k.id}">${esc(k.name)} (${k.variants.length})</option>`).join('');
  $('#mgStyle').innerHTML = `<option value="">🎲 любой стиль</option>` + mgCat.styles.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
  const fillV = () => { const k = mgCat.kinds.find((x) => x.id === $('#mgKind').value); $('#mgVariant').innerHTML = `<option value="">🎲 любой вариант</option>` + k.variants.map((v) => `<option value="${v.id}">${esc(v.name)}</option>`).join(''); };
  fillV();
  $('#mgKind').onchange = fillV;
  const url = (o) => '/api/modgif?' + new URLSearchParams({ kind: $('#mgKind').value, sub: $('#mgSub').value, k: $('#mgK').value, t: String(Date.now() + Math.random()), ...o }).toString();
  const card = (src, label) => `<figure style="margin:0;text-align:center"><img data-src="${src}" alt="" width="320" height="240" style="image-rendering:pixelated;border-radius:8px;max-width:100%;background:#111"><figcaption class="hint" style="font-size:12px">${esc(label)}</figcaption></figure>`;
  const grid = (items) => { $('#mgOut').innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px">${items.join('')}</div>`; mgQueue($('#mgOut')); };
  $('#mgShow').onclick = () => grid([card(url({ variant: $('#mgVariant').value, style: $('#mgStyle').value }), 'случайная комбинация')]);
  $('#mgAllV').onclick = () => { const k = mgCat.kinds.find((x) => x.id === $('#mgKind').value); grid(k.variants.map((v) => card(url({ variant: v.id, style: $('#mgStyle').value }), v.name))); };
  $('#mgAllS').onclick = () => grid(mgCat.styles.map((s) => card(url({ variant: $('#mgVariant').value, style: s.id }), s.name)));
  $('#mgShow').click();
}

/* ---------------- 🚫 бан-ворды ---------------- */
async function loadBanwords() {
  const c = await api('/api/banwords');
  $('#bwCfg').innerHTML = `
    <label class="check"><input type="checkbox" id="bwOn" ${c.enabled ? 'checked' : ''}> Следить в текстовом чате (сообщение удаляется; 1-й раз — предупреждение, повтор за сутки — тайм-аут)</label>
    <label class="check"><input type="checkbox" id="bwVoice" ${c.voice ? 'checked' : ''}> Следить в войсе (каждый раз — сразу выкинуть из войса; с ${c.warnAt}-го раза за неделю — в ЛС предупреждение о бане, на ${c.banAt}-й — бан)</label>
    <div class="row" style="margin-top:6px"><span>Тайм-ауты в чате, мин:</span><input id="bwMins" value="${esc(c.timeoutMin.join(', '))}" style="width:120px"></div>
    <div class="hint" style="margin-top:8px">Одно слово или фраза на строку. «*» — любое окончание (например <code>хохл*</code>). Регистр и «ё» не важны, латинские двойники букв (пидoр с латинской o) тоже ловятся. ${c.isDefault ? 'Сейчас стандартный список.' : 'Список изменён вручную.'}</div>
    <textarea id="bwWords" rows="10" style="width:100%;margin-top:6px;font-family:monospace">${esc(c.words.join('\n'))}</textarea>
    <div class="row" style="margin-top:8px">
      <button class="btn sm primary" id="bwSave">💾 Сохранить</button>
      <button class="btn sm" id="bwReset">↺ Стандартный список</button>
      <input id="bwTry" placeholder="проверить фразу…" style="flex:1;min-width:160px"><button class="btn sm" id="bwTryBtn">Проверить</button>
    </div>
    <div id="bwTryOut" class="hint" style="margin-top:6px"></div>`;
  const save = async (extra = {}) => {
    try {
      await api('/api/banwords/config', { body: { enabled: $('#bwOn').checked, voice: $('#bwVoice').checked, timeoutMin: $('#bwMins').value.split(/[,\s]+/).filter(Boolean).map(Number), ...extra } });
      toast('Сохранено'); loadBanwords();
    } catch (e) { toast(e.message); }
  };
  $('#bwSave').onclick = () => save({ words: $('#bwWords').value.split('\n') });
  $('#bwReset').onclick = () => { if (confirm('Вернуть стандартный список?')) save({ reset: true }); };
  $('#bwTryBtn').onclick = async () => {
    const r = await api('/api/banwords/test', { body: { text: $('#bwTry').value } });
    $('#bwTryOut').innerHTML = r ? `🚫 Сработает: «${esc(r.quote)}»` : '✅ Ничего запрещённого';
  };
}

/* ---------------- 🔍 проверка истории чата ---------------- */
function renderScan(s) {
  if (!s) { $('#cmScanOut').innerHTML = '<span class="hint">Ещё не проверяли.</span>'; return; }
  const head = `<div class="hint" style="margin-bottom:8px">Проверено ${fmtNum(s.scanned)} сообщений${s.from ? ` (с ${fmtTime(s.from)})` : ''} · ${ago(s.ts)} · находок: <b>${s.found.length}</b></div>`;
  if (!s.found.length) { $('#cmScanOut').innerHTML = head + '<span class="hint">Ничего запрещённого не нашлось 🙂</span>'; return; }
  $('#cmScanOut').innerHTML = head + `<div class="table-wrap"><table>
    <tr><th>Когда</th><th>Кто</th><th>Что</th><th>Сообщение</th><th></th></tr>
    ${s.found.map((f) => `<tr class="${f.kind === 'illegal' ? 'hit' : 'grey'}">
      <td class="hint" style="white-space:nowrap">${fmtTime(f.ts)}<div style="font-size:11px">#${esc(f.channel || '')}</div></td>
      <td><b>${esc(f.name)}</b></td>
      <td>${f.kind === 'illegal' ? `<span class="vm-v hit">🚫 ${esc(f.what)}</span>${f.severe ? '<div class="hint" style="font-size:11px">тяжёлое</div>' : ''}` : (f.kind === 'ban' ? '<span class="vm-v hit">🚫 бан-ворд</span>' : '<span class="vm-v grey">💬 травля Клода</span>')}</td>
      <td class="vm-text">${vmMark(f.text, f.quote)}</td>
      <td style="white-space:nowrap">
        <select data-scanmin="${esc(f.id)}" style="width:auto">${[[10, '10 мин'], [60, '1 ч'], [180, '3 ч'], [1440, '1 день'], [10080, '7 дней']].map(([m, l]) => `<option value="${m}" ${m === (f.severe ? 1440 : f.kind === 'illegal' ? 60 : 10) ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <button class="btn sm danger" data-scanto="${esc(f.id)}" data-uid="${esc(f.uid)}" data-why="${esc(f.what + ': «' + (f.quote || '').slice(0, 80) + '»')}">🔇 Тайм-аут</button>
        <button class="btn sm" data-scanok="${esc(f.id)}" title="Не нарушение — скрыть">✓ Ок</button>
      </td></tr>`).join('')}
  </table></div>`;
  $$('[data-scanto]').forEach((b) => b.onclick = async () => {
    const mins = +$(`[data-scanmin="${CSS.escape(b.dataset.scanto)}"]`).value;
    if (!confirm(`Выдать тайм-аут на ${mins >= 1440 ? mins / 1440 + ' дн.' : mins >= 60 ? mins / 60 + ' ч' : mins + ' мин'}?`)) return;
    try { const r = await api('/api/chatmod/timeout', { body: { uid: b.dataset.uid, minutes: mins, reason: b.dataset.why } }); toast(`🔇 ${r.name}: тайм-аут выдан`); renderScan(await api(`/api/chatmod/scan/ok/${encodeURIComponent(b.dataset.scanto)}`, { body: {} })); loadChatMod(); }
    catch (e) { toast(e.message, 5000); }
  });
  $$('[data-scanok]').forEach((b) => b.onclick = async () => renderScan(await api(`/api/chatmod/scan/ok/${encodeURIComponent(b.dataset.scanok)}`, { body: {} })));
}
async function initScan() {
  renderScan(await api('/api/chatmod/scan'));
  $('#cmScanBtn').onclick = async () => {
    $('#cmScanOut').innerHTML = '<span class="hint">Проверяю…</span>';
    try { renderScan(await api('/api/chatmod/scan', { body: { limit: +$('#cmScanN').value || 250 } })); } catch (e) { toast(e.message); }
  };
}

/* ---------------- Клод сам постит ---------------- */
async function renderAutoPost() {
  const d = await api('/api/autopost').catch(() => null);
  if (!d) return;
  const max = Math.max(...d.stats.map((s) => s.base * s.mult), 1);
  $('#stAutoPost').innerHTML = `<div class="table-wrap"><table><tr><th>Вид</th><th>Постов оценено</th><th>Средняя отдача</th><th>Вес</th></tr>${d.stats.map((s) => `<tr style="${s.enabled ? '' : 'opacity:.45'}">
    <td>${esc(s.name)}</td><td>${s.posts}</td><td>${s.posts ? s.avg : '—'}</td>
    <td><div style="display:flex;align-items:center;gap:8px"><div style="height:8px;border-radius:4px;background:var(--accent,#d97757);width:${Math.round((s.base * s.mult) / max * 120)}px"></div><span class="hint">${s.mult === 1 ? '' : s.mult > 1 ? '↑ ×' + s.mult : '↓ ×' + s.mult}</span></div></td></tr>`).join('')}</table></div>
    <p class="hint">Отдача = ответы на пост ×3 + реакции ×2 + сообщения в чате за 30 минут после ×0.5. Считается через час после поста; вид, который заходит лучше остальных, выпадает чаще (до ×2.5).</p>`;
  const sel = $('#stApType');
  if (sel.options.length < 2) sel.innerHTML += d.stats.map((s) => `<option value="${esc(s.type)}">${esc(s.name)}</option>`).join('');
  const names = Object.fromEntries(d.stats.map((s) => [s.type, s.name]));
  $('#stApLog').innerHTML = d.log.length ? d.log.map((p) => `<div class="list-row"><span>${esc(names[p.type] || p.type)}${p.topic ? ` <span class="hint">· тема «${esc(p.topic)}»</span>` : ''}</span>
    <span class="hint">${new Date(p.at).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${p.scored ? `отдача ${p.score} (ответов ${p.replies}, реакций ${p.reacts})` : 'оценю через час'}</span></div>`).join('') : '<span class="hint">Пока не было</span>';
}
$('#stApNow').onclick = async () => {
  try { await api('/api/autopost/now', { body: { type: $('#stApType').value } }); $('#stApOut').textContent = 'Клод запостит в течение ~20 секунд'; setTimeout(renderAutoPost, 30000); } catch (e) { $('#stApOut').textContent = e.message; }
};

/* ---------------- Клод пишет друзьям ---------------- */
async function renderFriends() {
  const d = await api('/api/friends').catch(() => null);
  if (!d) return;
  const pts = (x) => Math.round((x + 1) * 50);
  $('#stFriends').innerHTML = d.candidates.length ? d.candidates.map((c) => `<div class="list-row" data-fid="${esc(c.id)}">
      <span><b>${esc(c.name)}</b> <span class="hint">${pts(c.affinity)}/100 · ${esc(c.relation)} · ${c.ready ? '✅ может написать' : c.cooldownLeft ? `пауза ещё ${Math.ceil(c.cooldownLeft / 3.6e6)} ч` : 'сейчас в чате'}</span></span>
      <span class="row"><button class="btn sm" data-fprev>👀 Пример</button><button class="btn sm" data-fsend>💌 Написать сейчас</button></span>
    </div><div class="hint" data-fout="${esc(c.id)}" style="margin:4px 0 8px"></div>`).join('')
    : '<span class="hint">Пока ни к кому отношение не дотягивает до порога. Оно растёт, когда с Клодом общаются по-доброму.</span>';
  $$('#stFriends [data-fprev]').forEach((b) => b.onclick = async () => {
    const id = b.closest('[data-fid]').dataset.fid;
    const out = $(`[data-fout="${CSS.escape(id)}"]`);
    out.textContent = 'Клод придумывает…';
    try { const r = await api(`/api/friends/${encodeURIComponent(id)}/preview`, { body: {} }); out.innerHTML = `<i>Пример (не отправлено):</i> «${esc(r.text)}» · повод: ${esc(r.reason.kind)}`; } catch (e) { out.textContent = e.message; }
  });
  $$('#stFriends [data-fsend]').forEach((b) => b.onclick = async () => {
    const id = b.closest('[data-fid]').dataset.fid;
    if (!confirm('Клод прямо сейчас напишет этому человеку в Discord. Отправить?')) return;
    const out = $(`[data-fout="${CSS.escape(id)}"]`);
    out.textContent = 'Отправляю…';
    try { const r = await api(`/api/friends/${encodeURIComponent(id)}/send`, { body: {} }); out.innerHTML = `✅ Отправлено ${esc(r.where)}: «${esc(r.text)}»`; renderFriends(); } catch (e) { out.textContent = e.message; }
  });
  const why = { event: 'спросил про планы', miss: 'соскучился', fact: 'вспомнил факт', share: 'поделился мыслью', warm: 'тёплые слова', invite: 'позвал в чат' };
  $('#stFriendLog').innerHTML = d.log.map((l) => `<div class="list-row" style="align-items:flex-start"><span style="white-space:normal"><b>${esc(l.name || '?')}</b> <span class="hint">${fmtTime(l.ts)} · ${esc(l.where)} · ${why[l.reason] || l.reason}</span><br>${esc(l.text)}</span></div>`).join('')
    || '<span class="hint">Клод ещё никому не писал сам.</span>';
}

/* ---------------- экономика ---------------- */
const GAME_RU = { 'slots:fruits': '🍒 Фрукты', 'slots:treasure': '💎 Сокровища', 'slots:claude': '🟧 Клод', wheel: '🎡 Колесо', coinflip: '🪙 Монетка', blackjack: '🃏 Блэкджек', mines: '💣 Мины', crash: '🚀 Краш' };
const signed = (n) => (n > 0 ? `+${fmtNum(n)}` : n < 0 ? `−${fmtNum(-n)}` : '0');
const cssVar = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

function prepCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.font = '11px Inter, sans-serif';
  return { ctx, w, h };
}

/** Столбики: series = [{values, color}] рядом; line — линия поверх */
function barChart(canvas, labels, series, { line = null, signedAxis = false } = {}) {
  const { ctx, w, h } = prepCanvas(canvas);
  const padL = 40, padB = 18, padT = 8, ch = h - padB - padT, cw = w - padL - 6;
  const all = series.flatMap((s) => s.values).concat(line?.values || []);
  const max = Math.max(1, ...all.map((v) => Math.abs(v)));
  const minV = signedAxis ? -Math.max(1, ...all.filter((v) => v < 0).map((v) => -v)) : 0;
  const maxV = Math.max(1, ...all);
  const y = (v) => padT + ch - ((v - minV) / (maxV - minV || 1)) * ch;
  ctx.strokeStyle = cssVar('--line'); ctx.fillStyle = cssVar('--muted');
  for (const v of [minV, (minV + maxV) / 2, maxV]) {
    ctx.beginPath(); ctx.moveTo(padL, y(v)); ctx.lineTo(w - 6, y(v)); ctx.stroke();
    ctx.fillText(Math.round(v), 2, y(v) + 4);
  }
  const n = labels.length, slot = cw / n, bw = Math.min(36, Math.max(2, (slot * 0.8) / series.length));
  series.forEach((s, si) => {
    ctx.fillStyle = s.color;
    s.values.forEach((v, i) => {
      const x = padL + i * slot + slot * 0.1 + si * bw;
      const y0 = y(0), y1 = y(v);
      ctx.fillRect(x, Math.min(y0, y1), bw - 1, Math.max(1, Math.abs(y1 - y0)));
    });
  });
  if (line) {
    ctx.strokeStyle = line.color; ctx.lineWidth = 2; ctx.beginPath();
    line.values.forEach((v, i) => { const x = padL + i * slot + slot / 2; i ? ctx.lineTo(x, y(v)) : ctx.moveTo(x, y(v)); });
    ctx.stroke(); ctx.lineWidth = 1;
  }
  ctx.fillStyle = cssVar('--muted');
  const step = Math.ceil(n / 8);
  labels.forEach((l, i) => { if (i % step === 0) ctx.fillText(l, padL + i * slot, h - 4); });
  void max;
}

function hbars(items, { color = 'var(--accent)', fmt = (v) => fmtNum(v) } = {}) {
  const max = Math.max(1, ...items.map((i) => Math.abs(i.v)));
  return items.map((i) => `<div class="hb"><span class="hb-l" title="${esc(i.l)}">${esc(i.l)}</span><div class="hb-t"><div style="width:${(Math.abs(i.v) / max) * 100}%;background:${i.c || color}"></div></div><span class="hb-v">${fmt(i.v)}</span></div>`).join('');
}

async function renderEconomy() {
  const days = Number($('#ecDays').value) || 30;
  $('#ecDays').onchange = renderEconomy;
  $('#ecRefresh').onclick = renderEconomy;
  let d;
  try { d = await api(`/api/economy?days=${days}`); } catch (e) { $('#ecTiles').innerHTML = `<div class="card">${esc(e.message)}</div>`; return; }
  const n = d.now;
  const dayKeys = Object.keys(d.daily);
  const inn = dayKeys.reduce((a, k) => a + d.daily[k].inn, 0), out = dayKeys.reduce((a, k) => a + d.daily[k].out, 0);
  const casinoHouse = d.casino.reduce((a, c) => a + (c.house || 0), 0);
  const tile = (v, l) => `<div class="tile"><div class="v">${v}</div><div class="l">${l}</div></div>`;
  $('#ecTiles').innerHTML = [
    tile(`${fmtNum(n.supply)} 🪙`, `всего монет у ${n.wallets} человек`),
    tile(fmtNum(n.median), 'медиана — у половины меньше'),
    tile(`${n.broke} / ${n.wallets}`, 'на мели (меньше 30)'),
    tile(d.gini.toFixed(2), `неравенство (Джини) · у топ-20% — ${Math.round(d.top20 * 100)}%, у нижней половины — ${Math.round(d.bottom50 * 100)}%`),
    tile(signed(inn), `пришло за ${days} дн.`),
    tile(signed(-out), `ушло за ${days} дн.`),
    tile(`${fmtNum(d.jackpot)} 🪙`, 'джекпот «Фруктов»'),
    tile(signed(casinoHouse), 'казино забрало у игроков (всего)'),
  ].join('');

  const short = (k) => k.slice(8) + '.' + k.slice(5, 7);
  barChart($('#ecFlowChart'), dayKeys.map(short), [
    { values: dayKeys.map((k) => d.daily[k].inn), color: cssVar('--good') },
    { values: dayKeys.map((k) => -d.daily[k].out), color: cssVar('--bad') },
  ], { line: { values: dayKeys.map((k) => d.daily[k].inn - d.daily[k].out), color: cssVar('--warn') }, signedAxis: true });

  const snaps = [...d.snapshots];
  if (!snaps.length || snaps[snaps.length - 1].day !== d.today) snaps.push({ day: d.today, supply: n.supply });
  barChart($('#ecSupplyChart'), snaps.map((s) => short(s.day)), [{ values: snaps.map((s) => s.supply), color: cssVar('--accent') }]);
  $('#ecSupplyHint').textContent = snaps.length < 3 ? 'История копится с сегодняшнего дня — снимок делается раз в сутки.' : `Изменение за период: ${signed(snaps[snaps.length - 1].supply - snaps[0].supply)}`;

  const cats = Object.entries(d.cats).map(([k, c]) => ({ k, ...c, net: c.inn - c.out })).sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
  $('#ecCats').innerHTML = cats.length ? hbars(cats.map((c) => ({ l: `${c.k} (${c.n})`, v: c.net, c: c.net >= 0 ? 'var(--good)' : 'var(--bad)' })), { fmt: signed })
    + '<p class="hint" style="margin-top:8px">Зелёное — источники монет, красное — куда они уходят.</p>' : '<span class="hint">Пока нет операций</span>';
  $('#ecDist').innerHTML = hbars(d.buckets.map((b) => ({ l: b.label, v: b.n })), { color: 'var(--blue)', fmt: (v) => `${v} чел.` })
    + `<p class="hint" style="margin-top:8px">Богатейший держит ${Math.round(n.topShare * 100)}% всех монет.</p>`;
  $('#ecShop').innerHTML = d.shop.length ? hbars(d.shop.map((s) => ({ l: `${s.item} ×${s.n}`, v: s.s })), { color: 'var(--purple)', fmt: (v) => `${fmtNum(v)} 🪙` }) : '<span class="hint">Пока ничего не покупали</span>';

  const maxCoins = Math.max(1, ...d.users.map((u) => u.coins));
  $('#ecUsers').innerHTML = `<tr><th>Кто</th><th>Монеты</th><th>Доля</th><th>Заработал</th><th>Потратил</th><th>Казино</th><th>Магазин</th><th>Лотерея</th><th>Серия</th></tr>`
    + d.users.map((u) => `<tr>
      <td><a href="#user/${encodeURIComponent(u.id)}">${esc(u.name)}</a></td>
      <td><b>${fmtNum(u.coins)}</b><div class="mini-bar"><div style="width:${(u.coins / maxCoins) * 100}%"></div></div></td>
      <td>${(u.share * 100).toFixed(1)}%</td>
      <td>${fmtNum(u.earned)}</td><td>${fmtNum(u.spent)}</td>
      <td>${u.casino ? `<span class="${u.casino.net >= 0 ? 'sent-pos' : 'sent-neg'}">${signed(u.casino.net)}</span> <span class="hint">за ${u.casino.plays} игр</span>` : '<span class="hint">—</span>'}</td>
      <td>${u.cats['магазин'] ? signed(u.cats['магазин']) : '<span class="hint">—</span>'}</td>
      <td>${u.lottery ? `🏆 ${u.lottery.n} (${fmtNum(u.lottery.s)})` : '<span class="hint">—</span>'}</td>
      <td>${u.streak ? `🔥 ${u.streak}` : '<span class="hint">0</span>'}</td></tr>`).join('');

  $('#ecMachines').innerHTML = d.casino.map((c) => `<div class="machine">
      <img class="px" src="/api/casino/preview/${c.game.replace('slots:', '')}.png" alt="">
      <div><b>${esc(GAME_RU[c.game] || c.name)}</b>
        <div class="hint">Теория: <b>${(c.rtp * 100).toFixed(1)}%</b>${c.rtpNote ? ` (${esc(c.rtpNote)})` : ''}</div>
        <div class="hint">Реально: <b>${c.realRtp == null ? '—' : (c.realRtp * 100).toFixed(1) + '%'}</b> за ${fmtNum(c.plays)} игр</div>
        <div class="hint">Выигрыш в ${(c.pWin * 100).toFixed(0)}% игр · в плюс ${(c.pProfit * 100).toFixed(0)}%</div></div></div>`).join('');
  $('#ecCasino').innerHTML = `<tr><th>Игра</th><th>Игр</th><th>Игроков</th><th>Поставлено</th><th>Выиграно</th><th>Отдача: реально / теория</th><th>Казино забрало</th><th>Макс. выигрыш</th></tr>`
    + d.casino.map((c) => `<tr><td>${esc(GAME_RU[c.game] || c.name)}</td><td>${fmtNum(c.plays)}</td><td>${c.players}</td><td>${fmtNum(c.bets)}</td><td>${fmtNum(c.wins)}</td>
      <td>${c.realRtp == null ? '—' : `<b class="${c.realRtp > 1 ? 'sent-neg' : ''}">${(c.realRtp * 100).toFixed(1)}%</b>`} / ${(c.rtp * 100).toFixed(1)}%</td>
      <td>${signed(c.house)}</td><td>${fmtNum(c.best || 0)}</td></tr>`).join('');
  const cd = d.casinoDaily, ck = Object.keys(cd);
  barChart($('#ecCasinoChart'), ck.map(short), [{ values: ck.map((k) => cd[k].bets), color: cssVar('--accent') }, { values: ck.map((k) => cd[k].wins), color: cssVar('--good') }]);
  $('#ecBigWins').innerHTML = d.bigWins.map((w, i) => `<div class="list-row"><span>${i + 1}. <b>${esc(w.name)}</b> · ${esc(GAME_RU[w.game] || w.game)} <span class="hint">${fmtTime(w.ts)} · ставка ${w.bet}</span></span><b class="sent-pos">+${fmtNum(w.win - w.bet)}</b></div>`).join('') || '<span class="hint">Пока никто не выигрывал</span>';

  const L = d.lottery;
  $('#ecLottery').innerHTML = `<div class="list-row"><span>Текущий тираж <b>${esc(L.current.draw)}</b> · банк</span><b>${fmtNum(L.current.pot)} 🪙</b></div>`
    + (L.current.players.map((p) => `<div class="list-row"><span>${esc(p.name)}</span><span class="hint">${p.tickets} 🎟️</span></div>`).join('') || '<div class="hint" style="margin:6px 0">Билетов пока нет</div>')
    + '<h3 style="margin-top:14px">История</h3>'
    + (L.history.map((h) => `<div class="list-row"><span>${esc(h.draw)} · 🏆 <b>${esc(h.name)}</b> <span class="hint">${h.players} чел., ${h.tickets} бил.</span></span><b>+${fmtNum(h.prize)}</b></div>`).join('') || '<span class="hint">Розыгрышей ещё не было (каждый день в 20:00)</span>');
  const Fi = d.finance;
  if (Fi && $('#ecFinance')) {
    const BET_RU = { pending: '⏳ ждёт', active: '🔒 идёт', done: '🏆', refunded: '↩️ возврат', declined: '🙅 отказ' };
    const row = (l, r) => `<div class="list-row"><span>${l}</span><b>${r}</b></div>`;
    const T = Fi.claude, tl = (arr) => arr.map((r) => row(T.sourceRu[r.source] || esc(r.source), `${fmtNum(r.v)} 🪙`)).join('') || '<span class="hint">—</span>';
    $('#ecFinance').innerHTML =
      (T ? '<h3>🟧 Кошелёк Клода</h3>'
        + row('Сейчас у Клода', `${fmtNum(T.balance)} 🪙 <span class="hint">(сегодня потратил ${fmtNum(T.today.spent)} из ${fmtNum(T.today.budget)}; аквариум: ${T.aquarium} шт.)</span>`)
        + row('За всё время', `+${fmtNum(T.total.inc)} / −${fmtNum(T.total.out)} 🪙`)
        + '<div class="hint" style="margin:8px 0 2px">Доходы за неделю</div>' + tl(T.income)
        + '<div class="hint" style="margin:8px 0 2px">Траты за неделю</div>' + tl(T.spend)
        + '<h3 style="margin-top:14px">🏦 Банк</h3>' : '<h3>🏦 Банк</h3>')
      + row('На вкладах', `${fmtNum(Fi.bank.deposits.s)} 🪙 <span class="hint">(${Fi.bank.deposits.n} чел.)</span>`)
      + row('Выдано в долг', `${fmtNum(Fi.bank.loans.s)} 🪙 <span class="hint">(${Fi.bank.loans.n} чел., просрочено: ${Fi.bank.loans.overdue})</span>`)
      + Fi.topDep.map((x) => row(`🐷 ${esc(x.name)}`, `${fmtNum(x.v)} 🪙`)).join('')
      + Fi.debtors.map((x) => row(`${x.overdue ? '🔨' : '💳'} ${esc(x.name)} <span class="hint">${x.overdue ? 'ПРОСРОЧЕН' : 'до ' + fmtTime(x.due)}</span>`, `${fmtNum(x.v)} 🪙`)).join('')
      + '<h3 style="margin-top:14px">🎣 Рыбалка и 🏪 рынок</h3>'
      + row('Поймано всего', `${fmtNum(Fi.fishing.casts)} шт. · в среднем ${Fi.fishing.ev.toFixed(1)} 🪙 за заброс`)
      + row('Рынок', `${Fi.fishing.listings} лотов · продаж ${Fi.fishing.sales.n} на ${fmtNum(Fi.fishing.sales.sum)} 🪙 (комиссия ${fmtNum(Fi.fishing.sales.fee)})`)
      + Fi.fishTop.map((x, i) => row(`${i + 1}. ${esc(x.name)}`, `${x.kinds} видов · ${x.n} шт.`)).join('')
      + (Fi.sales.length ? Fi.sales.map((s) => row(`${s.em} ${esc(s.item)} <span class="hint">${esc(s.seller)} → ${esc(s.buyer)} · ${fmtTime(s.ts)}</span>`, `${fmtNum(s.price)} 🪙`)).join('') : '')
      + (Fi.inv ? '<h3 style="margin-top:14px">🎒 Инвентарь</h3>'
        + row('Предметов у людей', `${fmtNum(Fi.inv.total)} шт. · в каталоге ${Fi.inv.catalog} видов · собрано серий карточек: ${Fi.inv.sets}`)
        + (Fi.inv.cases || []).map((c) => row(esc(c.ru), `${c.price} 🪙 · внутри в среднем ${c.ev.toFixed(0)} (${Math.round(c.ev / c.price * 100)}%)`)).join('')
        + Fi.inv.byCat.map((x) => row(esc(x.cat), `${fmtNum(x.n)} шт.`)).join('')
        + Fi.inv.top.map((x, i) => row(`📖 ${i + 1}. ${esc(x.name)}`, `${x.kinds} видов в коллекции`)).join('') : '')
      + (Fi.secrets ? `<h3 style="margin-top:14px">📜 Таблица тайн · открыто ${Fi.secrets.found} из ${Fi.secrets.total}</h3>`
        + Fi.secrets.sections.map((s) => row(esc(s.ru), `${s.found}/${s.total}`) + s.rows.map((x, i) => (x ? row(`&nbsp;&nbsp;✅ ${esc(x.name)} <span class="hint">${esc(x.by)} · ${fmtTime(x.ts)}${x.uses > 1 ? ` · раз: ${x.uses}` : ''}</span>`, '') : (s.total <= 8 ? row(`&nbsp;&nbsp;🔒 <span class="hint">??? — ещё никто не нашёл</span>`, '') : ''))).join('')).join('') : '')
      + '<h3 style="margin-top:14px">🤝 Пари</h3>'
      + (Fi.bets.map((x) => row(`${BET_RU[x.status] || x.status} ${esc(x.a)} vs ${esc(x.b)} <span class="hint">«${esc(x.topic)}»${x.winner ? ' · победил(а) ' + esc(x.winner) : ''}</span>`, `${fmtNum(x.amount)} 🪙`)).join('') || '<span class="hint">Пари пока не заключали</span>');
  }
  $('#ecPlays').innerHTML = d.recentPlays.map((p) => `<div class="list-row"><span><b>${esc(p.name)}</b> · ${esc(GAME_RU[p.game] || p.game)} <span class="hint">${fmtTime(p.ts)} · ${esc(p.result)}</span></span><span class="${p.win > p.bet ? 'sent-pos' : p.win === p.bet ? '' : 'sent-neg'}">${signed(p.win - p.bet)}</span></div>`).join('') || '<span class="hint">Пока никто не играл</span>';
  $('#ecRecent').innerHTML = d.recent.map((r) => `<div class="list-row"><span><b>${esc(r.name)}</b> · ${esc(r.reason)} <span class="hint">${fmtTime(r.ts)}</span></span><span class="${r.delta > 0 ? 'sent-pos' : 'sent-neg'}">${signed(r.delta)}</span></div>`).join('') || '<span class="hint">Операций пока нет</span>';
}
