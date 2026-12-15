// An SVG image cannot load the page's web fonts, so the faces a snapshot uses are
// embedded in it. Only faces the page has already loaded are considered.

let facesPromise = null;
const fontData = new Map();
const unquote = value => String(value || '').replace(/["']/g, '').trim().toLowerCase();

// A Korean family has hundreds of faces with long ranges, and every capture looks at all
// of them: each range is read once.
const parsedRanges = new Map(), rangeKeys = new Map();
function parseRange(value) {
  const known = parsedRanges.get(value);
  if (known) return known;
  const ranges = [];
  for (const part of String(value || '').split(',')) {
    const match = part.trim().match(/^U\+([0-9A-F?]+)(?:-([0-9A-F]+))?$/i);
    if (!match) continue;
    const low = parseInt(match[1].replace(/\?/g, '0'), 16);
    ranges.push([low, match[2] ? parseInt(match[2], 16) : parseInt(match[1].replace(/\?/g, 'F'), 16)]);
  }
  parsedRanges.set(value, ranges);
  return ranges;
}
const rangeKey = value => {
  let key = rangeKeys.get(value);
  if (key === undefined) rangeKeys.set(value, key = parseRange(value).map(range => range.join('-')).join(','));
  return key;
};
const faceKey = (family, weight, style, range) => `${unquote(family)}|${weight || '400'}|${style || 'normal'}|${rangeKey(range)}`;

/** The declared weight CSS font matching selects for a wanted one. */
export function pickWeight(available, wanted) {
  const range = weight => { const parts = String(weight).split(/\s+/).map(part => ({ normal: 400, bold: 700 })[part] ?? Number(part)); return [parts[0], parts[1] ?? parts[0]]; };
  let best = null, score = Infinity;
  for (const weight of available) {
    const [low, high] = range(weight);
    const value = Math.max(low, Math.min(high, wanted)), gap = Math.abs(value - wanted);
    // Light text falls back to lighter faces first, bold text to bolder ones.
    const preferred = wanted >= 400 && wanted <= 500 ? value >= wanted && value <= 500 || value < wanted : wanted < 400 ? value <= wanted : value >= wanted;
    const cost = gap + (preferred ? 0 : 1000);
    if (cost < score) { score = cost; best = weight; }
  }
  return best;
}

function parseFaces(css, base) {
  const faces = [];
  for (const [, body] of css.matchAll(/@font-face\s*{([^}]*)}/g)) {
    const field = name => body.match(new RegExp(`(?:^|;|\\s)${name}\\s*:\\s*([^;]+)`, 'i'))?.[1]?.trim();
    const url = body.match(/url\(\s*["']?([^"')]+)["']?\s*\)/)?.[1];
    if (!field('font-family') || !url) continue;
    faces.push({ family: unquote(field('font-family')), weight: field('font-weight') || '400', style: field('font-style') || 'normal', range: field('unicode-range') || '', url: new URL(url, base).href });
  }
  return faces;
}

/** Every @font-face the document declares, including cross-origin sheets whose
 * rules the CSSOM hides but which may be fetched. */
function documentFaces() {
  return facesPromise ||= Promise.all([...document.styleSheets].map(async sheet => {
    try {
      const css = [...sheet.cssRules].filter(rule => rule instanceof CSSFontFaceRule).map(rule => rule.cssText).join('\n');
      return parseFaces(css, sheet.href || location.href);
    } catch {
      const response = await fetch(sheet.href);
      if (!response.ok) throw new Error('stylesheet unavailable');
      return parseFaces(await response.text(), sheet.href);
    }
  })).then(lists => lists.flat()).catch(error => { facesPromise = null; throw error; });
}

function fontUrl(url) {
  let pending = fontData.get(url);
  if (!pending) {
    pending = fetch(url).then(response => (response.ok ? response.arrayBuffer() : Promise.reject(new Error('font unavailable')))).then(buffer => {
      const bytes = new Uint8Array(buffer); let binary = '';
      for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
      return `data:font/woff2;base64,${btoa(binary)}`;
    });
    pending.catch(() => fontData.delete(url));
    fontData.set(url, pending);
  }
  return pending;
}

/**
 * @font-face rules for text. `used` maps "family list|weight|style" to a Set of code
 * points. Only the weight the browser would pick is embedded: a Korean face is
 * cut into over a hundred files per weight, and parsing unused ones blocks the
 * main thread. Null when a face in use cannot be embedded.
 */
export async function embeddedFonts(used) {
  const loaded = [...document.fonts || []].filter(face => face.status === 'loaded');
  const weights = new Map();
  for (const face of loaded) {
    const family = unquote(face.family);
    if (!weights.has(family)) weights.set(family, new Set());
    weights.get(family).add(face.weight);
  }
  const wanted = new Map();
  for (const face of loaded) {
    const family = unquote(face.family), ranges = parseRange(face.unicodeRange);
    for (const [key, points] of used) {
      const [families, weight, style] = key.split('|');
      if (!families.split(',').some(name => unquote(name) === family)) continue;
      if (face.weight !== pickWeight([...weights.get(family)], Number(weight) || 400)) continue;
      if (face.style !== style && loaded.some(other => other.family === face.family && other.style === style)) continue;
      let hit = !ranges.length;
      for (const point of points) { if (hit) break; hit = ranges.some(([low, high]) => point >= low && point <= high); }
      if (hit) { wanted.set(faceKey(face.family, face.weight, face.style, face.unicodeRange), face); break; }
    }
  }
  if (!wanted.size) return '';
  try {
    const rules = [];
    for (const face of await documentFaces()) {
      const key = faceKey(face.family, face.weight, face.style, face.range);
      if (!wanted.delete(key)) continue;
      rules.push(`@font-face{font-family:"${face.family}";font-weight:${face.weight};font-style:${face.style};${face.range ? `unicode-range:${face.range};` : ''}src:url("${await fontUrl(face.url)}") format("woff2")}`);
    }
    return wanted.size ? null : rules.join('');
  } catch { return null; }
}
