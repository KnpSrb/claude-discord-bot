/**
 * 🗣️ Локальное распознавание речи (офлайн, без нейронок в интернете).
 *  giga — GigaAM v3 (Сбер, sherpa-onnx, CTC): основной, точнее на русской разговорной речи.
 *  vosk — Vosk small: запасной, лёгкий, даёт уверенность по каждому слову.
 * Каждый движок — отдельный Python-процесс с моделью в памяти (src/asr/asr_worker.py), куски речи идут по stdin.
 * Движок без модели или падающий слишком часто считается недоступным; asrEngine() выбирает лучший доступный.
 * Плюс подготовка звука: смешать каналы, фильтр нижних частот перед понижением частоты, выравнивание громкости.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSettings } from './settings.js';
import { info, warn } from './logger.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKER = path.join(ROOT, 'src', 'asr', 'asr_worker.py');
export const ENGINES = {
  giga: { name: 'GigaAM v3', dir: path.join(ROOT, 'models', 'sherpa-onnx-nemo-ctc-giga-am-v3-russian-2025-12-16'), file: 'model.int8.onnx' },
  vosk: { name: 'Vosk small', dir: path.join(ROOT, 'models', 'vosk-model-small-ru-0.22'), file: 'am/final.mdl' },
};
export const MODEL_DIR = ENGINES.vosk.dir; // для совместимости

class Worker {
  constructor(engine) { this.engine = engine; this.proc = null; this.ready = false; this.buf = ''; this.seq = 0; this.fails = 0; this.failUntil = 0; this.waiters = []; this.pending = new Map(); }
  available() { const E = ENGINES[this.engine]; return fs.existsSync(path.join(E.dir, E.file)) && fs.existsSync(WORKER) && Date.now() > this.failUntil; }
  start() {
    if (this.proc || !this.available()) return;
    const py = getSettings().voice?.python; // можно указать полный путь к python.exe; иначе — лаунчер «py -3»
    const [cmd, args] = py ? [py, []] : [process.platform === 'win32' ? 'py' : 'python3', process.platform === 'win32' ? ['-3'] : []];
    this.ready = false; this.buf = '';
    const p = spawn(cmd, [...args, WORKER, this.engine, ENGINES[this.engine].dir], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } });
    this.proc = p;
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      this.buf += d;
      for (let i = this.buf.indexOf('\n'); i >= 0; i = this.buf.indexOf('\n')) {
        const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
        let j; try { j = JSON.parse(line); } catch { continue; }
        if (j.ready) { this.ready = true; this.fails = 0; info(`🗣️ ${ENGINES[this.engine].name}: модель загружена, распознаю речь локально`); this.waiters.splice(0).forEach((f) => f(true)); continue; }
        const w = this.pending.get(j.id);
        if (w) { this.pending.delete(j.id); clearTimeout(w.t); w.res(j); }
      }
    });
    let errTail = '';
    p.stderr.setEncoding('utf8');
    p.stderr.on('data', (d) => { errTail = (errTail + d).slice(-400); });
    p.on('error', (e) => warn(`${ENGINES[this.engine].name}: не запустился (${e.message})`));
    p.on('exit', (code) => {
      if (this.proc !== p) return;
      this.proc = null; this.ready = false;
      for (const w of this.pending.values()) { clearTimeout(w.t); w.res(null); }
      this.pending.clear();
      this.waiters.splice(0).forEach((f) => f(false));
      if (++this.fails >= 3) { this.failUntil = Date.now() + 10 * 60e3; this.fails = 0; }
      warn(`${ENGINES[this.engine].name}: процесс завершился (код ${code})${errTail ? `: ${errTail.trim().split('\n').pop()}` : ''}`);
    });
  }
  async recognize(pcm16k) {
    this.start();
    if (!this.proc) return null;
    if (!this.ready && !(await new Promise((r) => { this.waiters.push(r); setTimeout(() => r(this.ready), 90e3); }))) return null;
    const id = (this.seq = (this.seq + 1) % 0x7fffffff);
    const head = Buffer.alloc(8);
    head.writeUInt32LE(pcm16k.length, 0); head.writeUInt32LE(id, 4);
    return new Promise((res) => {
      const t = setTimeout(() => { this.pending.delete(id); res(null); }, 30e3);
      this.pending.set(id, { res, t });
      try { this.proc.stdin.write(Buffer.concat([head, pcm16k])); } catch (e) { clearTimeout(t); this.pending.delete(id); res(null); warn(`${ENGINES[this.engine].name}: ${e.message}`); }
    });
  }
  stop() { try { this.proc?.stdin.end(); this.proc?.kill(); } catch { /* уже нет */ } this.proc = null; this.ready = false; }
}
const workers = Object.fromEntries(Object.keys(ENGINES).map((e) => [e, new Worker(e)]));

/** Какой движок использовать: из настроек (voice.asr), иначе лучший доступный */
export function asrEngine() {
  const want = getSettings().voice?.asr;
  if (want && workers[want]?.available()) return want;
  return ['giga', 'vosk'].find((e) => workers[e].available()) || null;
}
export const asrAvailable = () => !!asrEngine();
export const asrReady = (e = asrEngine()) => !!(e && workers[e].ready);
export const engineAvailable = (e) => !!workers[e]?.available();
/** Распознать PCM 16 кГц моно s16le. Возвращает { text, words: [{w, c}], engine, ms } или null */
export async function recognize(pcm16k, engine = asrEngine()) {
  if (!engine || !workers[engine]) return null;
  const t0 = Date.now();
  const r = await workers[engine].recognize(pcm16k);
  return r ? { ...r, engine, ms: Date.now() - t0 } : null;
}
export function stopAsr() { for (const w of Object.values(workers)) w.stop(); }
/** Заранее поднять модель, чтобы первая реплика не ждала */
export function warmAsr(engine = asrEngine()) { if (engine) workers[engine].start(); }

/* ============================ подготовка звука ============================ */
/** Фильтр нижних частот (окно Хэмминга × sinc), cutoff — доля от частоты дискретизации */
function lowpassTaps(cutoff, n = 63) {
  const taps = new Float32Array(n), m = (n - 1) / 2;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const x = i - m, sinc = x === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x);
    taps[i] = sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (n - 1)));
    sum += taps[i];
  }
  for (let i = 0; i < n; i++) taps[i] /= sum;
  return taps;
}
const TAPS = new Map();
/**
 * Float32 моно с частотой rate → Int16 16 кГц моно (Buffer), с выравниванием громкости.
 * Тихий микрофон усиливается (до ×8), громкий не клиппует.
 */
export function to16k(mono, rate) {
  let x = mono;
  if (rate !== 16000) {
    const k = `${rate}`;
    if (!TAPS.has(k)) TAPS.set(k, lowpassTaps(7600 / rate));
    const taps = TAPS.get(k), n = taps.length, h = (n - 1) / 2;
    const outN = Math.floor((mono.length * 16000) / rate);
    x = new Float32Array(outN);
    const step = rate / 16000;
    for (let i = 0; i < outN; i++) {
      const c = i * step, ci = Math.round(c);
      let s = 0;
      for (let t = 0; t < n; t++) { const j = ci + t - h; if (j >= 0 && j < mono.length) s += mono[j] * taps[t]; }
      x[i] = s;
    }
  }
  // громкость: RMS к ~0.1, не больше ×8 и без перегруза
  let ss = 0, peak = 0;
  for (let i = 0; i < x.length; i++) { ss += x[i] * x[i]; const a = Math.abs(x[i]); if (a > peak) peak = a; }
  const r = Math.sqrt(ss / Math.max(1, x.length));
  const gain = Math.max(1, Math.min(8, r > 0 ? 0.1 / r : 1, peak > 0 ? 0.95 / peak : 1));
  const out = Buffer.alloc(x.length * 2);
  for (let i = 0; i < x.length; i++) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * gain * 32767))), i * 2);
  return out;
}
/** PCM 48 кГц стерео s16le (как из Discord) → Float32 моно */
export function stereo48ToMono(pcm) {
  const n = Math.floor(pcm.length / 4), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (pcm.readInt16LE(i * 4) + pcm.readInt16LE(i * 4 + 2)) / 65536;
  return out;
}
/** Int16 16 кГц моно → WAV (для прослушивания в панели) */
export function wavOf(pcm16k) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm16k.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24);
  h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm16k.length, 40);
  return Buffer.concat([h, pcm16k]);
}
