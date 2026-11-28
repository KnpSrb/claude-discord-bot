# Дашборд «Экономика Клода — полный тест» одной картинкой (светлая тема, читается с телефона)
import json, sys, re, datetime as dt
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch

D = json.load(open(sys.argv[1], encoding='utf-8'))
OUT = sys.argv[2]

SURF, INK, INK2, MUTED, GRID = '#fcfcfb', '#0b0b0b', '#52514e', '#8a8984', '#e6e5e1'
S1, S2, S3 = '#2a78d6', '#eb6834', '#1baf7a'          # категориальные слоты 1–3
NEG, NEU = '#e34948', '#c9c8c3'                       # расходящаяся пара: синий ↔ красный
GOOD, WARN, CRIT = '#0ca30c', '#fab219', '#d03b3b'    # статусы (только с иконкой и подписью)
plt.rcParams.update({'font.family': 'DejaVu Sans', 'font.size': 12, 'axes.edgecolor': GRID, 'axes.labelcolor': INK2,
                     'xtick.color': INK2, 'ytick.color': INK2, 'axes.titlesize': 15, 'axes.titleweight': 'bold',
                     'axes.titlecolor': INK, 'axes.titlelocation': 'left', 'axes.titlepad': 10})
emo = re.compile(r'[^\w\s«»().,:%+\-–—/№!?]', re.U)
clean = lambda s: emo.sub('', s).strip()
now = D['now']
days = lambda ts: (ts - now) / 864e5
def style(ax, grid='y'):
    ax.set_facecolor(SURF)
    for s in ('top', 'right', 'left'): ax.spines[s].set_visible(False)
    ax.spines['bottom'].set_color(GRID)
    ax.tick_params(length=0)
    if grid: ax.grid(axis=grid, color=GRID, lw=0.8); ax.set_axisbelow(True)

fig = plt.figure(figsize=(16, 26), dpi=100, facecolor=SURF)
gs = fig.add_gridspec(6, 4, height_ratios=[0.85, 2.3, 2.1, 4.3, 2.2, 2.7], hspace=0.72, wspace=0.55,
                      left=0.1, right=0.97, top=0.945, bottom=0.02)
T = D['tiles']; C = D['checks']
ok = sum(c['status'] == 'ok' for c in C); wn = sum(c['status'] == 'warn' for c in C); fl = sum(c['status'] == 'fail' for c in C)
fig.text(0.1, 0.985, 'Экономика Клода — полный тест', fontsize=26, weight='bold', color=INK, va='top')
date = dt.datetime.fromtimestamp(now / 1000).strftime('%d.%m.%Y %H:%M')
fig.text(0.1, 0.968, f'{date} · {len(C)} проверок: ✓ {ok} в норме · ! {wn} внимание · ✗ {fl} ошибок · {'казино — 1 000 000 игр, ' if any(g.get('sim') for g in D['casino']) else ''}крипта — 300 сценариев на 30 дней',
         fontsize=13, color=INK2, va='top')

# ---------- плитки ----------
tiles = [('В кошельках', f"{T['supply']:,}".replace(',', ' '), f"{T['wallets']} игроков"),
         ('Во вкладах', f"{T['deposits']:,}".replace(',', ' '), f"кредитов: {T['loans']}"),
         ('Кошелёк Клода', f"{T['purse']:,}".replace(',', ' '), f"джекпот {T['jackpot']}"),
         ('Крипта у игроков', f"{T['cryptoValue']:,}".replace(',', ' '), 'по текущим курсам'),
         ('Неравенство', f"{T['gini']:.2f}", f"Джини · {T['broke']} почти без денег"),
         ('Ключевая ставка', f"{T['keyRate'] * 100:.2f}%", 'в день')]
tg = gs[0, :].subgridspec(1, 6, wspace=0.12)
for i, (h, v, s) in enumerate(tiles):
    ax = fig.add_subplot(tg[0, i]); ax.axis('off')
    ax.add_patch(FancyBboxPatch((0, 0), 1, 1, boxstyle='round,pad=0,rounding_size=0.06', fc='#f3f2ee', ec='none', transform=ax.transAxes))
    ax.text(0.08, 0.8, h, fontsize=12, color=INK2, transform=ax.transAxes, va='center')
    ax.text(0.08, 0.47, v, fontsize=22, weight='bold', color=INK, transform=ax.transAxes, va='center')
    ax.text(0.08, 0.15, s, fontsize=10.5, color=MUTED, transform=ax.transAxes, va='center')

# ---------- деньги во времени ----------
ax = fig.add_subplot(gs[1, :2]); style(ax)
xs = [days(p['ts']) for p in D['series']]
ax.plot(xs, [p['wallets'] for p in D['series']], color=S1, lw=2.2, marker='o', ms=5, label='в кошельках игроков')
ax.plot(xs, [p['purse'] for p in D['series']], color=S2, lw=2.2, marker='o', ms=5, label='кошелёк Клода')
px = [days(p['ts']) for p in D['proj']]
ax.plot(px, [p['wallets'] for p in D['proj']], color=S1, lw=2, ls=(0, (4, 3)), label='прогноз, если как последнюю неделю')
ax.axvline(0, color=MUTED, lw=1, ls=':'); ax.text(0.4, 60, 'сегодня', color=MUTED, fontsize=10, va='bottom')
ax.text(px[-1], D['proj'][-1]['wallets'] + 60, f"{D['proj'][-1]['wallets']:.0f}", color=INK, fontsize=11, va='bottom', ha='right')
ax.text(xs[-1], D['series'][-1]['purse'], f"  {D['series'][-1]['purse']}", color=INK, fontsize=11, va='bottom')
ax.set_title('Деньги в игре: история и прогноз на 30 дней'); ax.set_xlabel('дни от сегодня'); ax.set_ylabel('монет')
ax.set_ylim(bottom=0); ax.legend(frameon=False, loc='upper right', fontsize=11)
ax.text(0, -0.26, f"Сейчас в кошельки прибывает {T['perDay']:+.0f} монет в день — инфляция мягкая.", transform=ax.transAxes, fontsize=11, color=INK2)

# ---------- потоки ----------
ax = fig.add_subplot(gs[1, 2:]); style(ax, 'x')
F = sorted(D['flows'], key=lambda f: f['net'])
ax.barh([f['k'] for f in F], [f['net'] for f in F], color=[S1 if f['net'] > 0 else NEG if f['net'] < 0 else NEU for f in F], height=0.66, edgecolor=SURF, lw=2)
for i, f in enumerate(F):
    ax.text(f['net'] + (12 if f['net'] >= 0 else -12), i, f"{f['net']:+}", va='center', ha='left' if f['net'] >= 0 else 'right', fontsize=10.5, color=INK)
lim = max(abs(f['net']) for f in F) * 1.3; ax.set_xlim(-lim, lim); ax.axvline(0, color=INK2, lw=1)
ax.set_title('Куда уходят и откуда берутся монеты (30 дней)'); ax.set_xlabel('чистый поток, монет')
ax.text(0.0, -0.26, 'синее — монеты пришли игрокам, красное — ушли из кошельков', transform=ax.transAxes, fontsize=11, color=INK2)

# ---------- казино ----------
ax = fig.add_subplot(gs[2, :]); style(ax)
G = D['casino']; xs = range(len(G))
ax.axhline(100, color=INK2, lw=1, ls='--'); ax.text(-0.4, 101.5, '100% — казино в ноль', ha='left', fontsize=10, color=INK2)
ax.scatter(xs, [g['theory'] * 100 for g in G], s=130, facecolors=SURF, edgecolors=S1, linewidths=2.2, zorder=3, label='по формуле')
sg = [(i, g['sim']) for i, g in enumerate(G) if g.get('sim')]
if sg: ax.scatter([i for i, _ in sg], [v * 100 for _, v in sg], s=70, color=S2, edgecolors=SURF, linewidths=1.5, zorder=4, label='симуляция 1 000 000 игр')
for i, g in enumerate(G):
    if g['real'] is None: continue
    r = min(g['real'] * 100, 118)
    ax.scatter([i], [max(r, 2)], marker='D', s=70, color=S3, edgecolors=SURF, linewidths=1.5, zorder=4, label='у вас на сервере' if i == 0 else None)
    ax.text(i + 0.12, max(r, 2), f"{g['real'] * 100:.0f}% · {g['plays']} игр", fontsize=10, color=INK2, va='center')
ax.set_xticks(list(xs)); ax.set_xticklabels([clean(g['name']) for g in G], fontsize=12)
ax.set_ylim(0, 120); ax.set_ylabel('отдача игрокам, %')
ax.set_title('Казино: сколько из каждых 100 монет ставок возвращается игрокам')
ax.legend(frameon=False, loc='upper right', ncol=3, fontsize=11)
ax.text(0, -0.26, 'Все игры в пользу казино, как задумано. Реальные цифры прыгают, потому что игр пока мало (блэкджек — 80 раздач).', transform=ax.transAxes, fontsize=11, color=INK2)

# ---------- крипта ----------
cg = gs[3, :].subgridspec(2, 4, wspace=0.28, hspace=0.55)
for i, (cid, c) in enumerate(D['crypto'].items()):
    ax = fig.add_subplot(cg[i // 4, i % 4]); style(ax)
    hx = [days(h['ts']) for h in c['hist']]; hy = [h['p'] for h in c['hist']]
    fx = [f['d'] for f in c['fan']]
    ax.fill_between(fx, [f['p5'] for f in c['fan']], [f['p95'] for f in c['fan']], color=S1, alpha=0.12, lw=0, label='90% сценариев')
    ax.fill_between(fx, [f['p25'] for f in c['fan']], [f['p75'] for f in c['fan']], color=S1, alpha=0.25, lw=0, label='половина сценариев')
    ax.plot(fx, [f['p50'] for f in c['fan']], color=S1, lw=2, ls=(0, (4, 3)), label='медиана')
    ax.plot(hx, hy, color=INK, lw=1.6, label='история')
    ax.axvline(0, color=MUTED, lw=1, ls=':')
    ax.set_title(f"{clean(c['name'])} ({cid})", fontsize=13.5)
    end = c['fan'][-1]['p50']; chg = (end / c['now'] - 1) * 100
    ax.text(0.03, 0.95, f"сейчас {c['now']:.3g}\nчерез 30 дн. ≈ {end:.3g} ({chg:+.0f}%)", transform=ax.transAxes, fontsize=10.5, color=INK, va='top')
    if c['rugShare'] > 0.5: ax.text(0.03, 0.06, f"раг-пулл в {c['rugShare'] * 100:.0f}% сценариев", transform=ax.transAxes, fontsize=10.5, color=CRIT, weight='bold')
    ax.set_xlabel('дни')
    if cid == 'ICE': ax.set_ylim(0.95, 1.05)
    else: ax.set_ylim(bottom=0)
    if i == 0: ax.set_ylabel('курс, монет'); first = ax
    last = ax
pos = first.get_position()
fig.text(0.1, pos.y1 + 0.027, 'Крипта: история и 300 смоделированных сценариев на 30 дней вперёд', fontsize=15, weight='bold', color=INK)
h, l = first.get_legend_handles_labels()
last.legend(h, l, loc='lower right', ncol=1, frameon=False, fontsize=10.5)

# ---------- банки ----------
ax = fig.add_subplot(gs[4, :2]); style(ax, 'x')
Bk = sorted(D['bankSim'], key=lambda b: b['p50'])
ys = range(len(Bk))
for y, b in zip(ys, Bk):
    if b['random']: ax.plot([b['p5'], b['p95']], [y, y], color=S1, lw=2, alpha=0.6, solid_capstyle='round')
    ax.scatter([b['p50']], [y], s=80, color=S1, edgecolors=SURF, linewidths=1.5, zorder=3)
    ax.text(b['p95' if b['random'] else 'p50'] + 25, y, f"{b['p50']:.0f}" + (f"  ({b['p5']:.0f}–{b['p95']:.0f})" if b['random'] else ''), va='center', fontsize=10.5, color=INK)
ax.axvline(1000, color=INK2, lw=1, ls='--'); ax.text(1008, 0.5, 'вложили 1000', fontsize=10, color=INK2, va='center')
SHORT = {'claude': 'Банк Клода', 'fortune': 'Фортуна', 'pirate': 'Чёрная метка', 'sloth': 'Ленивец', 'cat': 'Котобанк', 'swiss': 'Пикселен', 'neo': 'Клод.Онлайн', 'mattress': 'Под матрасом'}
ax.set_yticks(list(ys)); ax.set_yticklabels([SHORT.get(b['id'], b['id']) for b in Bk], fontsize=11.5)
ax.set_xlim(min(b['p5'] for b in Bk) * 0.9, max(b['p95'] for b in Bk) * 1.15)
ax.set_title('Банки: что станет с вкладом 1000 за 30 дней'); ax.set_xlabel('монет через 30 дней (у «Фортуны» и пиратов — разброс 90% сценариев)')

ax = fig.add_subplot(gs[4, 2:]); style(ax, 'x')
inc = {x['source']: x['v'] for x in D['purseIncome']}; sp = {x['source']: x['v'] for x in D['purseSpend']}
keys = sorted(set(inc) | set(sp), key=lambda k: inc.get(k, 0) + sp.get(k, 0))[-8:]
ys = range(len(keys))
ax.barh([y + 0.2 for y in ys], [inc.get(k, 0) for k in keys], height=0.38, color=S1, edgecolor=SURF, lw=1.5, label='доход Клода')
ax.barh([y - 0.2 for y in ys], [sp.get(k, 0) for k in keys], height=0.38, color=S2, edgecolor=SURF, lw=1.5, label='траты Клода')
for y, k in zip(ys, keys):
    if inc.get(k): ax.text(inc[k] + 15, y + 0.2, str(inc[k]), va='center', fontsize=10, color=INK)
    if sp.get(k): ax.text(sp[k] + 15, y - 0.2, str(sp[k]), va='center', fontsize=10, color=INK)
ax.set_yticks(list(ys)); ax.set_yticklabels(keys, fontsize=11.5)
ax.set_title('Кошелёк Клода за 7 дней'); ax.set_xlabel('монет'); ax.legend(frameon=False, loc='lower right', fontsize=11)
ax.set_xlim(0, max(list(inc.values()) + list(sp.values())) * 1.18)

# ---------- проверки ----------
ax = fig.add_subplot(gs[5, :]); ax.axis('off')
ax.text(0, 1.0, 'Проверки', fontsize=15, weight='bold', color=INK, transform=ax.transAxes, va='top')
warns = [c for c in C if c['status'] != 'ok']
oks = [c for c in C if c['status'] == 'ok' and c['group'] != 'Казино']
icon = {'ok': ('✓', GOOD), 'warn': ('!', '#b07800'), 'fail': ('✗', CRIT)}
y = 0.84
for c in warns:
    ic, cc = icon[c['status']]
    ax.text(0, y, ic, fontsize=13, weight='bold', color=cc, transform=ax.transAxes, va='top')
    ax.text(0.018, y, f"{c['group']}: {c['name']} — {c['detail']}", fontsize=11, color=INK, transform=ax.transAxes, va='top', wrap=True)
    y -= 0.1
per = (len(oks) + 1) // 2
for j, c in enumerate(oks):
    x = 0 if j < per else 0.5; yy = y - 0.03 - (j % per) * 0.09
    ax.text(x, yy, '✓', fontsize=12, weight='bold', color=GOOD, transform=ax.transAxes, va='top')
    ax.text(x + 0.018, yy, f"{c['group']}: {c['name']}", fontsize=10.5, color=INK2, transform=ax.transAxes, va='top')
ax.text(0, -0.08, f"+ {sum(c['group'] == 'Казино' for c in C)} проверок казино: у всех игр отдача ниже 100% — см. график выше.", fontsize=10.5, color=INK2, transform=ax.transAxes, va='top')

fig.savefig(OUT, facecolor=SURF)
print('ok', OUT)
