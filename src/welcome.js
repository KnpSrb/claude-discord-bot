/**
 * 👋 Приветствие новичков: когда Discord пишет системное «X присоединился к серверу»,
 * Клод отвечает на него гифкой и подсказкой про /help. Отдельный интент «участники сервера» не нужен.
 * Выключить: настройки → welcome.enabled = false.
 */
import { modGif } from './modgifs.js';
import { getSettings } from './settings.js';
import { kv } from './db.js';
import { info } from './logger.js';

const LINES = [
  'добро пожаловать! Я Клод — местный пиксельный бот. Пиши мне прямо в чат, а все мои команды — в `/help` 🙂',
  'привет-привет! Я Клод. Тут есть банк, казино, рыбалка, суд и куча игр — всё в `/help`. Заходи в войс, там весело 🎧',
  'с прибытием! Я Клод, местный бот. Начни с `/daily` за монетами и загляни в `/help` 👀',
];

export async function welcomeNewcomer(msg) {
  if (getSettings().welcome?.enabled === false || msg.author?.bot) return false;
  const key = `welcome:${msg.author.id}`;
  if (Date.now() - (kv.get(key) || 0) < 6 * 3600e3) return false; // перезаходы не спамят
  kv.set(key, Date.now());
  const name = msg.member?.displayName || msg.author.globalName || msg.author.username;
  const text = `👋 **${name}**, ${LINES[Math.floor(Math.random() * LINES.length)]}`;
  await msg.reply({ content: text, files: modGif('welcome', { sub: name }), allowedMentions: { parse: [], repliedUser: false } });
  info(`👋 Приветствие: ${name}`);
  return true;
}
