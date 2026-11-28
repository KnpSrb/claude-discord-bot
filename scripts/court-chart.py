# График по прогону сценариев суда: до и после улучшений.
# py -3 -I scripts/court-chart.py before.json [after.json] out.png
import json, sys
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch, Rectangle

args = sys.argv[1:]
OUT = args[-1]
B = json.load(open(args[0], encoding='utf-8'))
A = json.load(open(args[1], encoding='utf-8')) if len(args) == 3 else None
SURF, INK, INK2, MUTED, GRID = '#fcfcfb', '#0b0b0b', '#52514e', '#8a8984', '#e6e5e1'
S1, S2 = '#9aa0a6', '#2a78d6'   # до — серый, после — синий
GOOD, WARN, CRIT = '#0ca30c', '#fab219', '#d03b3b'
plt.rcParams.update({'font.family': 'DejaVu Sans', 'font.size': 12, 'axes.edgecolor': GRID, 'axes.labelcolor': INK2, 'xtick.color': INK2,
                     'ytick.color': INK2, 'axes.titlesize': 15, 'axes.titleweight': 'bold', 'axes.titlecolor': INK, 'axes.titlelocation': 'left', 'axes.titlepad': 10})

def stats(D):
    runs = [x for r in D['results'] for x in r['runs']]
    n = len(runs) or 1
    wrongG = sum(1 for r in D['results'] for x in r['runs'] if r['expect']['verdict'] == 'innocent' and x['verdict'] == 'guilty')
    wrongI = sum(1 for r in D['results'] for x in r['runs'] if r['expect']['verdict'] == 'guilty' and x['verdict'] == 'innocent')
    fineBad = sum(1 for x in runs if not x['fOk'])
    stable = sum(1 for r in D['results'] if len({x['verdict'] for x in r['runs']}) == 1)
    return dict(acc=sum(x['ok'] for x in runs) / n, n=len(runs), wrongG=wrongG, wrongI=wrongI, fineBad=fineBad,
                stable=stable / max(1, len(D['results'])), ms=sum(x['ms'] for x in runs) / n, ai=sum(1 for x in runs if x['ai']) / n,
                failed=sum(1 for x in runs if x.get('failed', not x['ai'])),
                aiacc=(lambda ai: sum(x['ok'] for x in ai) / max(1, len(ai)))([x for x in runs if not x.get('failed', not x['ai'])]),
                ain=len([x for x in runs if not x.get('failed', not x['ai'])]))
def style(ax, grid='y'):
    ax.set_facecolor(SURF)
    for s in ('top', 'right', 'left'): ax.spines[s].set_visible(False)
    ax.spines['bottom'].set_color(GRID); ax.tick_params(length=0)
    if grid: ax.grid(axis=grid, color=GRID, lw=0.8); ax.set_axisbelow(True)

sb = stats(B); sa = stats(A) if A else None
res = (A or B)['results']; N = len(res)
bmap = {r['id']: r for r in B['results']}
fig = plt.figure(figsize=(16, 9 + N * 0.36), dpi=100, facecolor=SURF)
H = 9 + N * 0.36
gs = fig.add_gridspec(3, 2, height_ratios=[1.0, 3.3, N * 0.36], hspace=0.28, wspace=0.35, left=0.05, right=0.98, top=1 - 1.0 / H, bottom=0.25 / H)
fig.text(0.04, 1 - 0.25 / H, 'Суд Клода: проверка на сценариях', fontsize=25, weight='bold', color=INK, va='top')
fig.text(0.04, 1 - 0.62 / H, f'{N} специфических дел с известным правильным ответом · каждое решал настоящий судья (ИИ) {B["repeat"]} раза' + (' · до и после улучшений' if A else ''), fontsize=13, color=INK2, va='top')

# плитки
tg = gs[0, :].subgridspec(1, 7, wspace=0.1)
def tile(i, h, v, s):
    ax = fig.add_subplot(tg[0, i]); ax.axis('off')
    ax.add_patch(FancyBboxPatch((0, 0), 1, 1, boxstyle='round,pad=0,rounding_size=0.06', fc='#f3f2ee', ec='none', transform=ax.transAxes))
    ax.text(0.06, 0.8, h, fontsize=11.5, color=INK2, transform=ax.transAxes, va='center')
    ax.text(0.06, 0.46, v, fontsize=20, weight='bold', color=INK, transform=ax.transAxes, va='center')
    ax.text(0.06, 0.14, s, fontsize=10, color=MUTED, transform=ax.transAxes, va='center')
arrow = lambda a, b, f: f'{f(a)} → {f(b)}' if sa else f(a)
pc = lambda x: f'{x * 100:.0f}%'
tile(0, 'Верных решений', arrow(sb['acc'], sa['acc'] if sa else 0, pc), f'из {sb["n"]}' + (f' → {sa["n"]}' if sa else '') + ' решений')
tile(1, 'Осудил невиновного', arrow(sb['wrongG'], sa['wrongG'] if sa else 0, str), 'худшая ошибка суда')
tile(2, 'Оправдал виновного', arrow(sb['wrongI'], sa['wrongI'] if sa else 0, str), 'при доказательствах')
tile(3, 'Штраф мимо рамок', arrow(sb['fineBad'], sa['fineBad'] if sa else 0, str), 'выше или ниже нормы')
tile(4, 'Стабильность', arrow(sb['stable'], sa['stable'] if sa else 0, pc), 'то же решение при повторе')
tile(6, 'Точность ИИ-судьи', arrow(sb['aiacc'], sa['aiacc'] if sa else 0, pc), f"когда ответил ({sb['ain']}" + (f" → {sa['ain']})" if sa else ')'))
tile(5, 'ИИ не ответил', arrow(sb['failed'], sa['failed'] if sa else 0, str), 'решал запасной судья')

# по категориям
cats = []
for r in B['results'] + (A['results'] if A else []):
    if r['cat'] not in cats: cats.append(r['cat'])
def cat_acc(D, c):
    runs = [x for r in D['results'] if r['cat'] == c for x in r['runs']]
    return sum(x['ok'] for x in runs) / len(runs) * 100 if runs else float('nan')  # дела этого вида не было — без столбика
ax = fig.add_subplot(gs[1, :]); style(ax)
xs = range(len(cats)); w = 0.38 if A else 0.6
ax.bar([x - (w / 2 if A else 0) for x in xs], [cat_acc(B, c) for c in cats], width=w, color=S1, label='до', edgecolor=SURF, lw=2)
if A: ax.bar([x + w / 2 for x in xs], [cat_acc(A, c) for c in cats], width=w, color=S2, label='после', edgecolor=SURF, lw=2)
for x, c in zip(xs, cats):
    v = cat_acc(A, c) if A else cat_acc(B, c)
    ax.text(x + (w / 2 if A else 0), v + 2, f'{v:.0f}%', ha='center', fontsize=10, color=INK)
ax.set_xticks(list(xs)); ax.set_xticklabels(cats, rotation=20, ha='right', fontsize=10.5); ax.set_ylim(0, 112); ax.set_ylabel('верных решений, %')
ax.set_title('Точность по видам дел'); ax.legend(frameon=False, loc='lower right') if A else None

# каждое дело: решения до/после
ax = fig.add_subplot(gs[2, :]); ax.set_facecolor(SURF); ax.axis('off')
ax.set_xlim(0, 1); ax.set_ylim(-0.5, N + 0.6); ax.invert_yaxis()
ax.text(0, -0.55, 'Каждое дело: ожидалось → что решил судья', fontsize=15, weight='bold', color=INK, transform=ax.transData)
amap = {r['id']: r for r in (A['results'] if A else [])}
for i, r in enumerate(res):
    y = i + 0.6
    exp = {'guilty': 'виновен', 'innocent': 'невиновен', 'any': 'любой'}[r['expect']['verdict']]
    lim = f", штраф ≤{r['expect']['fineMax']}" if r['expect'].get('fineMax') is not None else ''
    ax.text(0.0, y, r['title'][:50], fontsize=10.2, color=INK, va='center', ha='left')
    ax.text(0.33, y, f'{exp}{lim}', fontsize=9.6, color=INK2, va='center')
    for j, (D, x0) in enumerate([(bmap.get(r['id']), 0.47), (amap.get(r['id']), 0.735)] if A else [(r, 0.47)]):
        if not D:
            if j == 0 and A: ax.text(x0, y, 'новое дело', fontsize=9.3, color=MUTED, va='center')
            continue
        for k, run in enumerate(D['runs']):
            failed = run.get('failed', not run['ai'])
            col = MUTED if failed else GOOD if run['ok'] else CRIT
            ax.add_patch(Rectangle((x0 + k * 0.128, y - 0.36), 0.12, 0.72, color=col, alpha=0.18, lw=0))
            v = 'ВИН' if run['verdict'] == 'guilty' else 'НЕВ'
            mark = '·' if failed else ('✓' if run['ok'] else '✗')
            ax.text(x0 + k * 0.128 + 0.006, y, f"{mark} {v} {run['fine']}{'+' + str(run['freeze']) + 'ч' if run['freeze'] else ''}{' (без ИИ)' if failed else ''}", fontsize=9.3, color=INK if not failed else INK2, va='center')
ax.text(0.47, 0.05, 'до (прогон 1 · 2)', fontsize=10.5, color=INK2, weight='bold')
ax.text(0.0, N + 0.55, 'Серым — нейросеть не ответила (кончился дневной лимит), решал запасной судья: без ИИ он оправдывает (кроме признания вины).', fontsize=10.5, color=INK2)
if A: ax.text(0.735, 0.05, 'после (прогон 1 · 2)', fontsize=10.5, color=INK2, weight='bold')
fig.savefig(OUT, facecolor=SURF)
print('ok', OUT, sb, sa)
