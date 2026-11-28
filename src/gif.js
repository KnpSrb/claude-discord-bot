// Минимальный кодировщик анимированных GIF (LZW, общая палитра, прозрачность, бесконечный повтор)

function lzw(minCode, data) {
  const clear = 1 << minCode, eoi = clear + 1;
  let codeSize = minCode + 1, next = eoi + 1;
  let dict = new Map();
  const out = [];
  let cur = 0, bits = 0;
  const emit = (code) => {
    cur |= code << bits;
    bits += codeSize;
    while (bits >= 8) { out.push(cur & 255); cur >>>= 8; bits -= 8; }
  };
  emit(clear);
  let prefix = data[0];
  for (let i = 1; i < data.length; i++) {
    const k = data[i];
    const key = (prefix << 8) | k;
    const hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next === 4096) {
      emit(clear);
      dict = new Map();
      codeSize = minCode + 1;
      next = eoi + 1;
    } else {
      if (next >= 1 << codeSize) codeSize++;
      dict.set(key, next++);
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (bits > 0) out.push(cur & 255);
  // разбить на блоки по 255
  const blocks = [];
  for (let i = 0; i < out.length; i += 255) {
    const chunk = out.slice(i, i + 255);
    blocks.push(chunk.length);
    for (const byte of chunk) blocks.push(byte);
  }
  blocks.push(0);
  return blocks;
}

/**
 * @param w,h      размер
 * @param frames   массив Uint8Array (индексы палитры, w*h)
 * @param palette  массив [r,g,b]; индекс 0 — прозрачный
 * @param delays   задержка каждого кадра в сотых секунды (число или массив)
 */
export function encodeGIF(w, h, frames, palette, delays = 10, { loop = true } = {}) {
  let pow = 1;
  while (1 << pow < palette.length) pow++;
  const size = 1 << pow;
  const minCode = Math.max(2, pow);
  const b = [];
  const u16 = (n) => b.push(n & 255, (n >> 8) & 255);
  b.push(...Buffer.from('GIF89a'));
  u16(w); u16(h);
  b.push(0x80 | ((pow - 1) << 4) | (pow - 1), 0, 0);
  for (let i = 0; i < size; i++) b.push(...(palette[i] || [0, 0, 0]));
  if (loop) b.push(0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0'), 0x03, 0x01, 0, 0, 0); // без блока — проиграть один раз
  frames.forEach((f, i) => {
    const d = Array.isArray(delays) ? delays[i] : delays;
    b.push(0x21, 0xf9, 0x04, (2 << 2) | 1); u16(d); b.push(0, 0);   // disposal=2, прозрачность idx 0
    b.push(0x2c); u16(0); u16(0); u16(w); u16(h); b.push(0);
    b.push(minCode);
    for (const byte of lzw(minCode, f)) b.push(byte); // без «...»: на больших кадрах spread упирается в лимит аргументов
  });
  b.push(0x3b);
  return Buffer.from(b);
}
