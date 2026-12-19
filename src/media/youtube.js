const VALID_HOSTS = new Set(['youtube.com', 'youtube-nocookie.com', 'music.youtube.com']);
const VIDEO_ID_RE = /^[\w-]{11}$/;

function normalizeYoutubeHost(urlString) {
  const u = new URL(urlString.trim());
  if (!['https:', 'http:'].includes(u.protocol)) return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  if (host !== 'youtu.be' && !VALID_HOSTS.has(host)) return null;
  return { url: u, host };
}

function parseStartSeconds(u) {
  const raw = u.searchParams.get('t') || u.searchParams.get('start') || '0';
  const start = /^\d+$/.test(raw)
    ? Number(raw)
    : [...raw.matchAll(/(\d+)(h|m|s)/g)].reduce((n, m) => n + Number(m[1]) * ({ h: 3600, m: 60, s: 1 }[m[2]]), 0);
  return Math.min(Number.isFinite(start) ? start : 0, 86400 * 365);
}

export function isValidYoutubeVideoId(id) {
  return VIDEO_ID_RE.test(id || '');
}

export function parseYoutube(value) {
  try {
    const parsed = normalizeYoutubeHost(value);
    if (!parsed) return null;
    const { url: u, host } = parsed;
    let id;
    if (host === 'youtu.be') id = u.pathname.split('/')[1];
    else id = u.pathname === '/watch' ? u.searchParams.get('v') : /^\/(embed|shorts|live)\//.test(u.pathname) ? u.pathname.split('/')[2] : null;
    if (!isValidYoutubeVideoId(id)) return null;
    return { id, start: parseStartSeconds(u) };
  } catch {
    return null;
  }
}
