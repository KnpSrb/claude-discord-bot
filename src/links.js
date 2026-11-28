/**
 * Ссылки в сообщениях: YouTube (в т.ч. shorts) — название и автор через oEmbed;
 * остальные сайты — <title>, og:title и og:description из HTML.
 * Не ходит на локальные и приватные адреса; кэш на час; не больше 3 ссылок за раз.
 */
const cache = new Map(); // url -> {at, text}
const URL_RE = /https?:\/\/[^\s<>"')\]]+/gi;

function isPrivateHost(host) {
  return /^(localhost|0\.0\.0\.0|\[?::1\]?)$/i.test(host)
    || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /\.(local|internal|lan)$/i.test(host);
}

const decode = (s = '') => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/\s+/g, ' ').trim();
const meta = (html, name) => {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${name}["']`, 'i');
  const m = html.match(re);
  return m ? decode(m[1] || m[2]) : '';
};

async function youtube(url) {
  const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) return null;
  const j = await res.json();
  const kind = /shorts\//.test(url) ? 'YouTube Shorts' : 'YouTube-видео';
  return `${kind}: «${j.title}» — канал ${j.author_name}`;
}

async function page(url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(6000), redirect: 'follow',
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ClaudeDiscordBot/1.0; link preview)', 'Accept-Language': 'ru,en;q=0.8' },
  });
  if (!res.ok) return null;
  const type = res.headers.get('content-type') || '';
  if (type.startsWith('image/')) return 'картинка по ссылке';
  if (!type.includes('html')) return null;
  // читаем не больше ~400 КБ
  const reader = res.body.getReader();
  let html = '', size = 0;
  while (size < 400_000) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    html += new TextDecoder().decode(value);
    if (/<\/head>/i.test(html)) break;
  }
  reader.cancel().catch(() => {});
  const title = meta(html, 'og:title') || decode(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || '');
  const desc = meta(html, 'og:description') || meta(html, 'description');
  const site = meta(html, 'og:site_name') || new URL(url).hostname.replace(/^www\./, '');
  if (!title && !desc) return null;
  return `${site}: «${title.slice(0, 150)}»${desc ? ' — ' + desc.slice(0, 220) : ''}`;
}

export async function describeLinks(text) {
  const urls = [...new Set((text || '').match(URL_RE) || [])].slice(0, 3);
  const out = [];
  for (const raw of urls) {
    let u;
    try { u = new URL(raw); } catch { continue; }
    if (isPrivateHost(u.hostname)) continue;
    const hit = cache.get(u.href);
    if (hit && Date.now() - hit.at < 3600e3) { if (hit.text) out.push(hit.text); continue; }
    let textOut = null;
    try {
      textOut = /(^|\.)(youtube\.com|youtu\.be)$/i.test(u.hostname) ? await youtube(u.href) : await page(u.href);
    } catch { /* ссылка не открылась — просто без описания */ }
    cache.set(u.href, { at: Date.now(), text: textOut });
    if (cache.size > 300) cache.delete(cache.keys().next().value);
    if (textOut) out.push(textOut);
  }
  return out;
}
