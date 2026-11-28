import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';

// Только один Клод за раз: второй экземпляр с тем же токеном отвечал бы дважды
{
  const dir = path.resolve(process.env.DATA_DIR || 'data');
  fs.mkdirSync(dir, { recursive: true });
  const pidFile = path.join(dir, 'bot.pid');
  try {
    const old = Number(fs.readFileSync(pidFile, 'utf8'));
    if (old && old !== process.pid) { process.kill(old, 0); console.error(`Клод уже запущен (PID ${old}). Второй экземпляр не стартую.`); process.exit(0); }
  } catch { /* файла нет или процесс уже мёртв */ }
  fs.writeFileSync(pidFile, String(process.pid));
  const cleanup = () => { try { if (fs.readFileSync(pidFile, 'utf8') === String(process.pid)) fs.unlinkSync(pidFile); } catch { /* */ } };
  process.on('exit', cleanup);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
}
import { generateSprites } from './sprites.js';
import { generateBadges } from './levels.js';
import { startScheduler } from './scheduler.js';
import { startTunnel } from './tunnel.js';
import { startPanel } from './panel/server.js';
import { startBot } from './bot.js';
import { startFeatures } from './features.js';
import { moodTick, pruneMoodLog } from './mood.js';
import { info, warn, error } from './logger.js';
import { apiKey, getSettings } from './settings.js';

generateSprites();
generateBadges();
startScheduler();
startFeatures();

process.on('unhandledRejection', (e) => error('Необработанная ошибка', e));

startPanel();
startTunnel();

setInterval(moodTick, 2 * 60 * 1000).unref();
setInterval(pruneMoodLog, 6 * 3.6e6).unref();

if (!apiKey() && getSettings().ai.provider !== 'ollama') {
  warn('Ключ ИИ не задан — укажи его в .env (AI_API_KEY) или в веб-панели → Настройки');
}

const token = process.env.DISCORD_TOKEN?.trim();
if (!token) {
  warn('DISCORD_TOKEN не задан в .env — работает только веб-панель (можно проверить бота во вкладке «Тест-чат»)');
} else {
  startBot(token).catch((e) => {
    error('Не удалось войти в Discord', e);
    if (/disallowed intents/i.test(e.message)) {
      error('Включи «Message Content Intent» в Developer Portal → Bot → Privileged Gateway Intents');
    }
  });
}

info('claude запускается…');
