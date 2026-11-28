/**
 * Доступ к панели из интернета через Cloudflare Quick Tunnel (бесплатно, без аккаунта и проброса портов).
 * Бот сам запускает cloudflared, ловит адрес вида https://xxxx.trycloudflare.com и записывает его
 * в настройки — /panel всегда выдаёт актуальную ссылку. Адрес меняется при каждом перезапуске,
 * поэтому друзьям лучше входить через /panel, а не по закладке.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getSettings, updateSettings } from './settings.js';
import { info, warn } from './logger.js';

let child = null;
let stopping = false;

function findCloudflared() {
  const candidates = [
    process.env.CLOUDFLARED_PATH,
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe'),
    path.resolve('cloudflared.exe'),
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  // в PATH
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const p = path.join(dir, process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
    if (dir && fs.existsSync(p)) return p;
  }
  return null;
}

export function startTunnel() {
  if (!getSettings().panel?.tunnel) return;
  const bin = findCloudflared();
  if (!bin) { warn('Туннель включён, но cloudflared не найден — сайт доступен только с этого компьютера'); return; }
  const port = Number(process.env.PANEL_PORT) || 3000;
  child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { windowsHide: true });
  const onData = (buf) => {
    const m = String(buf).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (m && getSettings().panel?.publicUrl !== m[0]) {
      updateSettings({ panel: { publicUrl: m[0] } });
      info(`🌐 Сайт доступен из интернета: ${m[0]} (друзья входят через /panel)`);
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('exit', (code) => {
    child = null;
    if (stopping) return;
    warn(`Туннель остановился (код ${code}), перезапуск через 15 с`);
    setTimeout(startTunnel, 15000).unref();
  });
}

/** Перезапустить туннель (после выхода он поднимется сам через 15 с) */
export function restartTunnel() { child?.kill(); }

export function stopTunnel() { stopping = true; child?.kill(); }
process.on('exit', stopTunnel);
