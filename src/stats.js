import { kv } from './db.js';
import { bus } from './logger.js';

const data = {
  messagesSeen: 0, replies: 0, aiCalls: 0, aiErrors: 0,
  tokensIn: 0, tokensOut: 0, imagesSent: 0, factsLearned: 0,
  ...kv.get('stats', {}),
};
let dirty = false;

export const stats = {
  inc(key) { this.add(key, 1); },
  add(key, n) { data[key] = (data[key] || 0) + n; dirty = true; bus.emit('stats', data); },
  all: () => ({ ...data }),
};

setInterval(() => { if (dirty) { kv.set('stats', data); dirty = false; } }, 15000).unref();
process.on('exit', () => kv.set('stats', data));
