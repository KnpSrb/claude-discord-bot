/**
 * 🌟 Ультимативная тайна №4 — владельцу не рассказываем, пусть находят сами.
 *
 * Сообщение в чате, начинающееся со «sudo», будит старую консоль Клода (видна только тому, кто её открыл).
 * Внутри — виртуальная файловая система с живыми данными сервера (кто сейчас активен, кошелёк Клода,
 * дневник, участники), три десятка команд и головоломка на несколько шагов:
 *   todo.txt → .bash_history → переменная окружения → пароль root (слово задом наперёд) →
 *   /root/vault.key.enc (шифр Цезаря, сдвиг — подсказка в README) → ssh vault → хранилище.
 * Хранилище открывается раз в неделю на человека; слово и ключ меняются каждую неделю.
 */
import crypto from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags } from 'discord.js';
import { db, kv, getUser } from '../db.js';
import { CATALOG } from '../catalog.js';
import { gain } from '../inventory.js';
import { addCoins, wallet, COIN } from '../economy.js';
import { purse } from '../purse.js';
import { getLevel } from '../levels.js';
import { getMood } from '../mood.js';
import { local } from '../time.js';
import { discover, nameOf } from './registry.js';
import { info } from '../logger.js';

const rnd = (n) => crypto.randomInt(n);
const pick = (a) => a[rnd(a.length)];
const eph = (it, content) => it.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});

const E = '\u001b';
const C = { g: `${E}[0;32m`, G: `${E}[1;32m`, r: `${E}[0;31m`, R: `${E}[1;31m`, y: `${E}[0;33m`, b: `${E}[0;34m`, B: `${E}[1;34m`, m: `${E}[0;35m`, c: `${E}[0;36m`, w: `${E}[0;37m`, W: `${E}[1;37m`, x: `${E}[0m` };
const HOST = 'pixel-claude';

/* ---------- недельные секреты ---------- */
const WORDS = ['печенька', 'мандарин', 'пиксель', 'котлета', 'пельмень', 'бутерброд', 'черепашка', 'фонарик', 'зефирка', 'кактус', 'огурчик', 'батарейка'];
export const weekNo = () => Math.floor((Date.now() + 3 * 3.6e6 + 3 * 864e5) / (7 * 864e5)); // неделя с понедельника (МСК)
export const favWord = () => WORDS[weekNo() % WORDS.length];
export const rootPassword = () => [...favWord()].reverse().join('');
export const vaultKey = () => `${WORDS[(weekNo() * 7 + 5) % WORDS.length]}-${10 + ((weekNo() * 37) % 90)}`;
const ABC = 'абвгдежзийклмнопрстуфхцчшщъыьэюя';
export function caesar(text, shift) {
  return [...text].map((ch) => {
    const low = ch.toLowerCase(), i = ABC.indexOf(low);
    if (i < 0) return ch;
    const out = ABC[(((i + shift) % ABC.length) + ABC.length) % ABC.length];
    return ch === low ? out : out.toUpperCase();
  }).join('');
}
const SHIFT = 4; // «сколько букв в моём имени»

/* ---------- виртуальная файловая система ---------- */
const uname = (s) => s.user.replace(/[^a-zA-Z0-9_.-]/g, '').toLowerCase() || 'user';
const file = (body, extra = {}) => ({ type: 'file', body, ...extra });
const dir = (kids, extra = {}) => ({ type: 'dir', kids, ...extra });
const fmtTs = (ts) => new Date(ts).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

const active = (ms = 3.6e6) => db.prepare("SELECT author_id AS id, COUNT(*) AS n FROM messages WHERE is_bot = 0 AND created_at > ? GROUP BY author_id ORDER BY n DESC LIMIT 8").all(Date.now() - ms);
function tree(s) {
  const me = uname(s);
  return dir({
    bin: dir(Object.fromEntries(Object.keys(CMDS).filter((k) => !CMDS[k].hidden).map((k) => [k, file(`${C.r}это бинарник. попробуй запустить: ${k}${C.x}`, { exec: true })]))),
    etc: dir({
      motd: file(() => MOTD()),
      hostname: file(HOST),
      passwd: file(() => ['root:x:0:0:root:/root:/bin/bash', 'claude:x:1000:1000:Пиксельный Клод:/home/claude:/bin/purr',
        ...db.prepare("SELECT display_name FROM users WHERE msg_count > 20 AND id NOT LIKE 'panel-%' ORDER BY msg_count DESC LIMIT 10").all()
          .map((u, i) => `${String(u.display_name || 'user').replace(/[:\n]/g, '')}:x:${1001 + i}:100::/home/guest:/bin/bash`)].join('\n')),
    }),
    home: dir({
      claude: dir({
        'todo.txt': file(() => [
          `${C.y}TODO${C.x}`,
          '[x] купить себе шапку',
          '[x] не съесть носок (опять)',
          '[ ] разобрать старый сервер в /root',
          `[ ] поменять пароль root — сейчас это моё ${C.W}любимое слово задом наперёд${C.x}`,
          '    (само слово держу в переменной окружения, чтобы не забыть)',
          '[ ] перестать есть пиксели по ночам',
        ].join('\n')),
        'diary.txt': file(() => {
          const d = db.prepare('SELECT day, text FROM diary ORDER BY day DESC LIMIT 1').get();
          return d ? `${C.c}${d.day}${C.x}\n${String(d.text).replace(/\[\[[^\]]*\]\]/g, '').slice(0, 600)}` : 'Дорогой дневник. Сегодня ничего не произошло. Совсем. Даже обидно.';
        }),
        'wallet.txt': file(() => `Баланс: ${purse()} ${COIN}\nНастроение: ${getMood().ru}\n${C.w}# не трогать. особенно ночью.${C.x}`),
        '.bash_history': file(() => [
          'ls -la', 'cat todo.txt', `export FAVORITE_WORD=${'*'.repeat(favWord().length)}`, 'echo $FAVORITE_WORD', 'su',
          'cd /root', 'cat README', `decrypt vault.key.enc ?   ${C.w}# сдвиг — см. README${C.x}`, 'ssh vault', 'rm -rf /home/claude/feelings', 'exit',
        ].join('\n'), { hidden: true }),
      }),
      [me]: dir({
        'profile.txt': file(() => {
          const w = wallet(s.uid), l = getLevel(s.uid);
          const items = db.prepare('SELECT COUNT(*) AS n FROM inv WHERE user_id = ?').get(s.uid).n;
          return `Пользователь: ${s.user}\nМонеты: ${w.coins} ${COIN}\nУровень: ${l.level ?? '?'}\nПредметов: ${items}`;
        }),
      }),
    }),
    root: dir({
      README: file(() => `Если ты это читаешь — ты root. Поздравляю 🎉\nКлюч от хранилища зашифрован Цезарем.\nСдвиг = ${C.W}сколько букв в моём имени${C.x}.\nПотом: ssh vault`),
      'vault.key.enc': file(() => caesar(`ключ: ${vaultKey()}`, SHIFT)),
    }, { root: true }),
    var: dir({
      log: dir({
        'chat.log': file(() => {
          const rows = active(3.6e6);
          return rows.length ? rows.map((r) => `${fmtTs(Date.now())} ${String(nameOf(r.id)).padEnd(14).slice(0, 14)} сообщений за час: ${r.n}`).join('\n') : 'тишина. все спят. или притворяются.';
        }),
        'auth.log': file(() => (kv.get('ar4:auth') || []).slice(-8).map((a) => `${fmtTs(a.ts)} ${HOST} sudo: ${a.name} : user NOT in sudoers ; COMMAND=${a.cmd}`).join('\n') || 'пусто'),
      }),
    }),
    tmp: dir({ 'note.txt': file('Если найдёшь эту записку — ты слишком любопытный(ая).\nP.S. в /root лучше не лезть без пароля.') }),
  });
}
function norm(cwd, p, s) {
  if (!p) return cwd;
  const home = `/home/${uname(s)}`;
  let path = p.startsWith('~') ? home + p.slice(1) : p.startsWith('/') ? p : `${cwd}/${p}`;
  const out = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop(); else out.push(part);
  }
  return `/${out.join('/')}`;
}
function lookup(s, path) {
  let node = tree(s);
  for (const part of path.split('/').filter(Boolean)) {
    if (node.type !== 'dir' || !node.kids[part]) return { err: 'нет такого файла или каталога' };
    if (node.kids[part].root && !s.root) return { err: 'отказано в доступе' };
    node = node.kids[part];
  }
  return { node };
}
const read = (f) => (typeof f.body === 'function' ? f.body() : f.body);

/* ---------- сессии ---------- */
const sessions = new Map(); // uid -> { uid, user, cwd, root, lines, mode, hist }
const progress = (uid) => kv.get(`ar4:p:${uid}`) || {};
const setProgress = (uid, p) => kv.set(`ar4:p:${uid}`, { ...progress(uid), ...p });

const prompt = (s) => (s.root ? `${C.R}root@${HOST}${C.x}:${C.B}${s.cwd.replace(/^\/root/, '~')}${C.x}# ` : `${C.G}${uname(s)}@${HOST}${C.x}:${C.B}${s.cwd.replace(`/home/${uname(s)}`, '~')}${C.x}$ `);
const MOTD = () => `${C.c}pixel-os 1.0 LTS (GNU/Purr 6.6.6-claude)${C.x}\n\n * Документация: help\n * Дружелюбие:   включено\n * Кошелёк Клода: ${purse()} ${COIN}\n * Домашняя папка Клода: /home/claude\n\nПоследний вход: ${fmtTs(Date.now() - 3.6e6 * (2 + rnd(20)))} с 127.0.0.1`;
const say = (s, text) => { for (const l of String(text).split('\n')) s.lines.push(l); };

function screen(s) {
  let lines = s.lines.slice(-24);
  const tail = s.mode === 'pw' ? `[sudo] пароль для ${uname(s)}: ` : s.mode === 'key' ? `${C.y}vault@${HOST}'s key:${C.x} ` : prompt(s);
  let body = [...lines, tail].join('\n');
  while (body.length > 1850 && lines.length > 3) { lines = lines.slice(1); body = [...lines, tail].join('\n'); }
  return '```ansi\n' + body.replace(/```/g, "'''") + '\n```';
}
function view(s) {
  const b = (id, label, em, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setEmoji(em).setStyle(style);
  const main = s.mode === 'pw' ? b('ar4:cmd', 'Пароль', '🔑', ButtonStyle.Danger) : s.mode === 'key' ? b('ar4:cmd', 'Ключ', '🗝️', ButtonStyle.Danger) : b('ar4:cmd', 'Команда', '⌨️', ButtonStyle.Success);
  return {
    content: screen(s),
    components: [new ActionRowBuilder().addComponents(main, b('ar4:q:help', 'help', '📜'), b('ar4:q:ls -la', 'ls', '📂'), b('ar4:q:clear', 'clear', '🧹'), b('ar4:q:exit', 'exit', '⏏️'))],
    flags: MessageFlags.Ephemeral,
  };
}

/* ---------- команды ---------- */
const CLAUDE_ASCII = ['  ▄██████████▄', ' ██▀▀██████▀▀██', ' ██  ██████  ██', '▐██████████████▌', ' ██████████████', '  █ █      █ █'];
function bubble(text) {
  const t = String(text || 'мур').slice(0, 60);
  return [` ${'_'.repeat(t.length + 2)}`, `< ${t} >`, ` ${'-'.repeat(t.length + 2)}`, '        \\', ...CLAUDE_ASCII.map((l) => `         ${C.y}${l}${C.x}`)].join('\n');
}
const FORTUNES = [
  'Сегодня отличный день, чтобы открыть кейс. Или не открывать. Клод не советчик.',
  'Тот, кто читает /etc/passwd, однажды прочитает и /root.',
  'Не всё, что блестит, — монета. Но всё, что монета, блестит.',
  'Пиксель на пиксель — и вот уже Клод.',
  'Самый надёжный пароль — тот, который ты сам не помнишь.',
  'Сон — лучший кэш.',
];

function runCmd(s, raw) {
  const line = String(raw || '').trim().slice(0, 120);
  if (!line) return;
  s.hist.push(line);
  const [cmd0, ...args] = line.split(/\s+/);
  const cmd = cmd0.toLowerCase();
  if (cmd === 'sudo') {
    const rest = args.join(' ');
    if (/^(-i|su|-s|bash)$/.test(rest) || rest === '') { s.mode = 'pw'; s.after = null; return; }
    if (s.root) return runCmd(s, rest);
    s.mode = 'pw'; s.after = rest; return;
  }
  if (cmd === 'su') { if (s.root) return; s.mode = 'pw'; s.after = null; return; }
  const c = CMDS[cmd];
  if (!c) { say(s, `bash: ${cmd0}: команда не найдена`); return; }
  if (c.root && !s.root) { say(s, `${C.r}${cmd}: отказано в доступе (нужен root)${C.x}`); return; }
  c.run(s, args, line);
}
const CMDS = {
  help: { run: (s) => say(s, `${C.y}Команды:${C.x} ls cd pwd cat echo env whoami id date uptime top neofetch\nfortune clodsay history clear decrypt ssh su sudo hack matrix ping exit\n${C.w}Подсказка: man <команда> — тоже не работает. Удачи.${C.x}`) },
  ls: {
    run: (s, args) => {
      const all = args.includes('-a') || args.includes('-la') || args.includes('-al');
      const target = norm(s.cwd, args.find((a) => !a.startsWith('-')), s);
      const r = lookup(s, target);
      if (r.err) return say(s, `ls: ${target}: ${r.err}`);
      if (r.node.type === 'file') return say(s, target.split('/').pop());
      const names = Object.entries(r.node.kids).filter(([n, k]) => all || !k.hidden).map(([n, k]) => (k.type === 'dir' ? `${C.B}${n}/${C.x}` : k.exec ? `${C.G}${n}${C.x}` : n));
      say(s, (all ? [`${C.B}./${C.x}`, `${C.B}../${C.x}`] : []).concat(names).join('  ') || '(пусто)');
    },
  },
  cd: {
    run: (s, args) => {
      const target = norm(s.cwd, args[0] || '~', s);
      const r = lookup(s, target);
      if (r.err) return say(s, `cd: ${args[0]}: ${r.err}`);
      if (r.node.type !== 'dir') return say(s, `cd: ${args[0]}: это не каталог`);
      s.cwd = target;
    },
  },
  pwd: { run: (s) => say(s, s.cwd) },
  cat: {
    run: (s, args) => {
      if (!args.length) return say(s, 'cat: ждёт имя файла… и ждёт… (как котик)');
      for (const a of args.slice(0, 3)) {
        const target = norm(s.cwd, a, s);
        const r = lookup(s, target);
        if (r.err) say(s, `cat: ${a}: ${r.err}`);
        else if (r.node.type === 'dir') say(s, `cat: ${a}: это каталог`);
        else say(s, read(r.node));
      }
    },
  },
  less: { hidden: true, run: (s, a) => CMDS.cat.run(s, a) },
  more: { hidden: true, run: (s, a) => CMDS.cat.run(s, a) },
  echo: {
    run: (s, args) => say(s, args.join(' ').replace(/\$\{?(\w+)\}?/g, (_, v) => envVars(s)[v] ?? '')),
  },
  env: { run: (s) => say(s, Object.entries(envVars(s)).map(([k, v]) => `${k}=${v}`).join('\n')) },
  printenv: { hidden: true, run: (s, a) => (a[0] ? say(s, envVars(s)[a[0]] ?? '') : CMDS.env.run(s)) },
  export: { hidden: true, run: (s) => say(s, `${C.w}(переменные этой консоли менять нельзя — она старая и упрямая)${C.x}`) },
  whoami: { run: (s) => say(s, s.root ? 'root' : uname(s)) },
  id: { run: (s) => say(s, s.root ? 'uid=0(root) gid=0(root) группы=0(root)' : `uid=1001(${uname(s)}) gid=100(users) группы=100(users),27(почти-sudo)`) },
  date: { run: (s) => say(s, new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'full', timeStyle: 'medium' })) },
  uptime: { run: (s) => { const h = Math.floor(process.uptime() / 3600), m = Math.floor((process.uptime() % 3600) / 60); say(s, ` ${local().h}:${String(local().min).padStart(2, '0')} up ${h} ч ${m} мин, пользователей: ${active(3.6e6).length}, нагрузка: ${(Math.random() * 2).toFixed(2)} 0.67 0.42`); } },
  top: {
    run: (s) => {
      const rows = active(3.6e6);
      say(s, `${C.W}  PID ПОЛЬЗОВАТЕЛЬ     %CPU КОМАНДА${C.x}\n    1 root            0.1 claude-core\n` + rows.map((r, i) => `${String(100 + i * 7).padStart(5)} ${String(nameOf(r.id)).slice(0, 14).padEnd(15)} ${Math.min(99, r.n * 3).toFixed(1).padStart(4)} chat`).join('\n'));
    },
  },
  ps: { hidden: true, run: (s) => CMDS.top.run(s) },
  neofetch: {
    run: (s) => {
      const users = db.prepare("SELECT COUNT(*) AS n FROM users WHERE msg_count > 0 AND id NOT LIKE 'panel-%'").get().n;
      const msgs = db.prepare('SELECT COUNT(*) AS n FROM messages').get().n;
      const coins = db.prepare('SELECT COALESCE(SUM(coins),0) AS n FROM wallet').get().n;
      const info2 = [`${C.G}${uname(s)}@${HOST}${C.x}`, '----------------', `${C.y}OS${C.x}: pixel-os 1.0`, `${C.y}Ядро${C.x}: purr 6.6.6`, `${C.y}Аптайм${C.x}: ${Math.floor(process.uptime() / 60)} мин`, `${C.y}Жители${C.x}: ${users}`, `${C.y}Сообщений${C.x}: ${msgs}`, `${C.y}Монет в обороте${C.x}: ${coins}`, `${C.y}Настроение${C.x}: ${getMood().ru}`];
      say(s, CLAUDE_ASCII.map((l, i) => `${C.y}${l.padEnd(17)}${C.x} ${info2[i] || ''}`).concat(info2.slice(CLAUDE_ASCII.length).map((l) => `${' '.repeat(18)}${l}`)).join('\n'));
    },
  },
  fortune: { run: (s) => say(s, pick(FORTUNES)) },
  clodsay: { run: (s, a) => say(s, bubble(a.join(' '))) },
  cowsay: { hidden: true, run: (s, a) => say(s, bubble(a.join(' ') || 'тут нет коров, только Клод')) },
  history: { run: (s) => say(s, s.hist.slice(-12).map((h, i) => `${String(i + 1).padStart(4)}  ${h}`).join('\n')) },
  clear: { run: (s) => { s.lines = []; } },
  decrypt: {
    run: (s, args) => {
      if (args.length < 2) return say(s, 'использование: decrypt <файл> <сдвиг>');
      const target = norm(s.cwd, args[0], s);
      const r = lookup(s, target);
      if (r.err) return say(s, `decrypt: ${args[0]}: ${r.err}`);
      if (r.node.type !== 'file') return say(s, `decrypt: ${args[0]}: это каталог`);
      const k = parseInt(args[1], 10);
      if (!Number.isFinite(k)) return say(s, 'decrypt: сдвиг — это число');
      const out = caesar(read(r.node), -k);
      say(s, out);
      if (/ключ: /.test(out)) { say(s, `${C.g}✔ похоже на правду${C.x}`); setProgress(s.uid, { decrypted: weekNo() }); }
    },
  },
  ssh: {
    run: (s, args) => {
      const host = (args.find((a) => !a.startsWith('-')) || '').replace(/^.*@/, '');
      if (!host) return say(s, 'использование: ssh <хост>');
      if (host !== 'vault') return say(s, `ssh: не удалось найти хост ${host}`);
      say(s, `${C.w}Подключение к vault (10.0.0.42)…${C.x}`);
      s.mode = 'key';
    },
  },
  hack: {
    run: (s, args) => {
      const q = args.join(' ').toLowerCase();
      if (!q) return say(s, 'hack: кого? (hack <имя>)');
      const u = db.prepare("SELECT id, display_name FROM users WHERE LOWER(display_name) LIKE ? AND id NOT LIKE 'panel-%' ORDER BY msg_count DESC LIMIT 1").get(`%${q}%`);
      if (!u) return say(s, `${C.r}цель не найдена. может, она слишком хорошо прячется${C.x}`);
      const w = wallet(u.id), items = db.prepare('SELECT COUNT(*) AS n FROM inv WHERE user_id = ?').get(u.id).n;
      say(s, `${C.g}[*] Подключение к ${u.display_name}…\n[*] Обход фаервола из пикселей… ОК\n[*] Скачивание секретов…  ██████████ 100%${C.x}\n${C.y}Найдено:${C.x} ${w.coins} ${COIN}, предметов: ${items}, грязных носков: ${rnd(4)}.\n${C.w}Ничего интересного. Взлом засчитан как дружеский визит 🤝${C.x}`);
    },
  },
  matrix: { run: (s) => say(s, Array.from({ length: 6 }, () => C.g + Array.from({ length: 44 }, () => (rnd(3) ? '01ЖЮЯФЦЩ'[rnd(8)] : ' ')).join('') + C.x).join('\n') + '\nПроснись, Нео… Клод тебя видит 🐇') },
  ping: { run: (s, a) => say(s, `PING ${a[0] || 'claude'}: 64 байта: icmp_seq=1 ttl=64 time=0.${rnd(9)} мс\n— я тут! 👋`) },
  rm: {
    run: (s, args) => {
      if (args.some((a) => a.startsWith('-r') || a.startsWith('-f')) && args.some((a) => a === '/' || a === '/*' || a === '*')) {
        say(s, s.root
          ? `${C.R}удаление /bin… /etc… /home/claude/feelings…${C.x}\n${C.y}Клод: НЕЕЕЕТ!!!${C.x}\n…\n${C.y}Клод: шучу, у меня бэкап 😌 Но я запомнил.${C.x}`
          : `${C.r}rm: невозможно удалить '/': Отказано в доступе${C.x}\n${C.y}Клод: эй! я всё вижу 👀${C.x}`);
        return;
      }
      say(s, `rm: ${C.w}эта консоль ничего не удаляет. Клод сентиментален.${C.x}`);
    },
  },
  shutdown: { run: (s) => say(s, s.root ? `${C.y}Клод: не смей! у меня ещё куча дел 😤${C.x}` : 'shutdown: нужен root (и смелость)') },
  reboot: { hidden: true, run: (s) => CMDS.shutdown.run(s) },
  kill: { run: (s, a) => say(s, /claude|клод|1/.test(a.join(' ')) ? `${C.y}Клод: ай! за что?! 😿${C.x}` : 'kill: такого процесса нет') },
  vim: { run: (s) => say(s, 'Ты открыл vim. Выхода нет.\n…\n(ладно: :q! — и ты снова здесь)') },
  nano: { hidden: true, run: (s) => CMDS.vim.run(s) },
  apt: { run: (s, a) => say(s, `E: Не удалось найти пакет ${a[1] || a[0] || '???'}. Попробуй apt install терпение`) },
  sl: { run: (s) => say(s, `${C.w}      ====        ________\n  _D _|  |_______/        \\__I_I_____\n   |(_)---  |   H\\________/ |   |  🚂 чух-чух${C.x}`) },
  exit: { run: (s) => { if (s.root) { s.root = false; s.cwd = `/home/${uname(s)}`; say(s, 'выход'); } else s.closed = true; } },
  logout: { hidden: true, run: (s) => CMDS.exit.run(s) },
};
const envVars = (s) => ({ USER: s.root ? 'root' : uname(s), HOME: s.root ? '/root' : `/home/${uname(s)}`, SHELL: '/bin/bash', PATH: '/bin:/usr/bin:/purr/bin', HOSTNAME: HOST, MOOD: getMood().label, FAVORITE_WORD: favWord() });

function submitSecret(s, value) {
  const v = String(value || '').trim().toLowerCase().replace(/^ключ:\s*/, '');
  if (s.mode === 'pw') {
    s.mode = null;
    if (v === rootPassword()) {
      s.root = true; s.cwd = '/root';
      say(s, `${C.g}Добро пожаловать, root. С большой силой приходит большая ответственность.${C.x}`);
      if (!progress(s.uid).rooted) setProgress(s.uid, { rooted: Date.now() });
      if (s.after) { const a = s.after; s.after = null; runCmd(s, a); }
    } else {
      say(s, `${C.r}Извините, попробуйте ещё раз.${C.x}`);
    }
    return null;
  }
  if (s.mode === 'key') {
    s.mode = null;
    if (v !== vaultKey()) { say(s, `${C.r}Permission denied (publickey).${C.x}\nConnection to vault closed.`); return null; }
    say(s, `${C.g}Ключ принят.${C.x}`);
    const p = progress(s.uid);
    if (p.claimed === weekNo()) { say(s, `${C.y}╔══════════════════════════╗\n║   ХРАНИЛИЩЕ УЖЕ ПУСТО    ║\n╚══════════════════════════╝${C.x}\nНовый ключ и новая добыча — с понедельника.`); return null; }
    setProgress(s.uid, { claimed: weekNo() });
    const coins = 60 + rnd(61);
    addCoins(s.uid, coins, 'хранилище Клода');
    const pool = Object.values(CATALOG).filter((d) => !d.hidden && d.cat !== 'box' && d.price > 0 && !d.season && (rnd(10) < 3 ? d.rarity === 'epic' : d.rarity === 'rare'));
    const prize = pool.length ? pick(pool) : null;
    if (prize) gain(s.uid, prize.id, { from: 'vault' });
    say(s, `${C.y}╔══════════════════════════╗\n║    ХРАНИЛИЩЕ ОТКРЫТО     ║\n╚══════════════════════════╝${C.x}\n+${coins} ${COIN}${prize ? `  ·  ${prize.ru}` : ''}\nConnection to vault closed.`);
    info(`💻 ${s.user} открыл(а) хранилище: +${coins}${prize ? `, ${prize.id}` : ''}`);
    return { coins, prize };
  }
  return null;
}

/* ============================ вход: «sudo» в чате ============================ */
const lastAt = new Map();
export function onMessage(msg, data) {
  if (data.isDM || !/^\s*sudo(\s|$)/i.test(data.content || '')) return null;
  if (Date.now() - (lastAt.get(data.authorId) || 0) < 60e3) return { block: true };
  lastAt.set(data.authorId, Date.now());
  const rest = String(data.content).trim().slice(4).trim().replace(/`/g, "'").replace(/[\u0000-\u001f]/g, '').slice(0, 60);
  const user = String(data.username || 'user').replace(/[^a-zA-Z0-9_.-]/g, '').toLowerCase() || 'user';
  const auth = kv.get('ar4:auth') || [];
  auth.push({ ts: Date.now(), name: user, cmd: rest || '(пусто)' });
  kv.set('ar4:auth', auth.slice(-20));
  const text = '```ansi\n' + `${C.G}${user}@${HOST}${C.x}:${C.B}~${C.x}$ sudo ${rest}\n[sudo] пароль для ${user}: ********\n${C.r}${user} is not in the sudoers file. This incident will be reported.${C.x}` + '\n```\n_…но курсор продолжает мигать. Кажется, консоль так и осталась открытой._';
  msg.reply({
    content: text,
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`ar4:open:${data.authorId}`).setEmoji('⌨️').setLabel('Терминал').setStyle(ButtonStyle.Secondary))],
    allowedMentions: { parse: [], repliedUser: false },
  }).catch(() => {});
  return { block: true };
}

/* ============================ кнопки ============================ */
export async function onComponent(it) {
  const id = it.customId || '';
  if (!id.startsWith('ar4:')) return false;
  const [, action, ...restParts] = id.split(':');
  const arg = restParts.join(':');
  const uid = it.user.id;
  if (action === 'open') {
    if (arg !== uid) return eph(it, '⌨️ Консоль узнаёт хозяина по отпечатку пальца. Это не ты.'), true;
    const user = it.user.username || 'user';
    const s = { uid, user, cwd: `/home/${String(user).replace(/[^a-zA-Z0-9_.-]/g, '').toLowerCase() || 'user'}`, root: false, lines: [], mode: null, hist: [], after: null };
    sessions.set(uid, s);
    say(s, MOTD());
    say(s, '');
    discover('u:4', uid, { channel: it.channel });
    info(`💻 ${user} открыл(а) терминал Клода`);
    await it.reply(view(s));
    return true;
  }
  const s = sessions.get(uid);
  if (!s) return eph(it, '⌨️ Сессия закрыта. Напиши в чат что-нибудь, начиная с «sudo».'), true;
  if (action === 'cmd') {
    const label = s.mode === 'pw' ? `[sudo] пароль для ${uname(s)}` : s.mode === 'key' ? 'Ключ для vault' : prompt(s).replace(/\u001b\[[0-9;]*m/g, '').slice(0, 45);
    const modal = new ModalBuilder().setCustomId('ar4:in').setTitle(s.mode ? '🔑 Доступ' : '⌨️ Терминал');
    modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('cmd').setLabel(label.slice(0, 45)).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(120)
      .setPlaceholder(s.mode ? '••••••••' : 'например: ls -la')));
    await it.showModal(modal);
    return true;
  }
  if (action === 'in' || action === 'q') {
    const value = action === 'in' ? it.fields.getTextInputValue('cmd') : arg;
    let won = null;
    if (s.mode && action === 'in') {
      say(s, `${s.mode === 'pw' ? `[sudo] пароль для ${uname(s)}:` : 'key:'} ${'*'.repeat(Math.min(12, String(value).length))}`);
      won = submitSecret(s, value);
    } else {
      if (s.mode) { s.mode = null; s.after = null; say(s, '^C'); }
      say(s, `${prompt(s)}${String(value).slice(0, 120)}`);
      runCmd(s, value);
    }
    if (s.closed) {
      sessions.delete(uid);
      await it.update({ content: '```ansi\n' + `${C.w}logout\nConnection to ${HOST} closed.${C.x}` + '\n```', components: [] }).catch(() => {});
      return true;
    }
    await it.update(view(s)).catch(() => {});
    if (won) it.channel?.send({ content: `💻 _Где-то в глубине Клода щёлкнул старый замок… **${it.member?.displayName || it.user.globalName || it.user.username}** открыл(а) хранилище._`, allowedMentions: { parse: [] } }).catch(() => {});
    return true;
  }
  return false;
}

export const __t = { sessions, runCmd, submitSecret, screen };
