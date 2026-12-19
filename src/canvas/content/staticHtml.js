import { HTML_PREVIEW_STYLE, stripSandboxedExternalTags } from './htmlPreviewDocument.js';

// HTML objects that are only a picture.
//
// An HTML object runs in an iframe of another origin, which nothing outside can read, so
// the GPU cannot draw it. A page that cannot change or react (no script, no controls, no
// links, nothing loaded or animated) does not need that frame: it is shown in one without
// scripts that the page may read, and captured like any other object (domSnapshot.js).
// When in doubt it is not static and stays the live frame.

const MAX_SOURCE = 200_000;
const ACTIVE = new RegExp([
  // Runs, loads, plays, or takes input.
  '<\\s*(?:script|iframe|frame|frameset|object|embed|applet|portal|video|audio|source|track|canvas|link|base|form|input|button|select|textarea|option|details|dialog|marquee|animate\\w*|set|use|image|foreignobject|template|slot|a)\\b',
  '[\\s"\'/]on[a-z]+\\s*=', 'javascript:', '\\bcontenteditable\\b', '\\b(?:srcset|poster|autofocus|popover|tabindex|usemap|ping)\\b',
  // Any address that is not data.
  '\\b(?:src|href|background|data|action)\\s*=\\s*["\']?\\s*(?!["\']?\\s*data:)[^\\s"\'>]', 'url\\(\\s*["\']?\\s*(?!data:)[^\\s)"\']', '@import', '@font-face', 'image-set\\(',
  // Styles that move, or answer the pointer.
  '\\banimation\\b', '@keyframes', '\\banimation-', '\\btransition\\b', ':(?:hover|active|focus|target)\\b', '\\bresize\\s*:',
  // Escapes could hide any of these in a style.
  '\\\\[0-9a-f]',
].join('|'), 'i');

const SAFE_META_TAG = /^<\s*meta(?:\s+(?:charset\s*=\s*(?:["'][^"']*["']|[^\s>]+)|name\s*=\s*["']?(?:viewport|description|author|color-scheme)["']?|content\s*=\s*["'][^"']*["']))+\s*\/?>$/i;
const hasUnsafeMeta = text => {
  const tags = text.match(/<\s*meta\b[^>]*>/gi);
  return Boolean(tags && tags.some(tag => !SAFE_META_TAG.test(tag)));
};

const stripComments = text => text
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (_, attrs, css) => `<style${attrs}>${css.replace(/\/\*[\s\S]*?\*\//g, ' ')}</style>`);

const cache = new Map();
/** Whether `source` is a page that only shows something. */
export function isStaticHtml(source) {
  const text = String(source ?? '');
  if (!text.trim() || text.length > MAX_SOURCE) return false;
  let value = cache.get(text);
  if (value === undefined) {
    const cleaned = stripComments(text);
    value = !ACTIVE.test(cleaned) && !hasUnsafeMeta(cleaned);
    cache.set(text, value);
    if (cache.size > 200) cache.delete(cache.keys().next().value);
  }
  return value;
}

/** Whether nothing connected to the object changes its page (WebAssetsContext.js). */
export const hasNoAssets = assets => !assets?.css?.length && !assets?.js?.length && !Object.keys(assets?.values || {}).length;

/** The page for a frame with `sandbox="allow-same-origin"`: no scripts, and nothing is loaded. */
export const staticHtmlDocument = source => `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">${HTML_PREVIEW_STYLE}${stripSandboxedExternalTags(source)}`;

/** Marks a frame the capture may read. */
export const STATIC_FRAME = 'iframe[data-static-html]';

/**
 * Why a static frame cannot be captured now: 'busy' while it loads; 'live' when it scrolls
 * or is larger than `maxElements`: then it has to be used, not only seen. Else null.
 */
export function staticFrameObstacle(frame, maxElements) {
  let page = null;
  try { page = frame.contentDocument; } catch { return 'live'; }
  if (!page || page.URL !== 'about:srcdoc' || page.readyState !== 'complete' || !page.body) return 'busy';
  if ([...page.images].some(image => !image.complete)) return 'busy';
  if (page.getElementsByTagName('*').length > maxElements) return 'live';
  const root = page.scrollingElement || page.documentElement;
  if (root.scrollHeight > root.clientHeight + 1 || root.scrollWidth > root.clientWidth + 1) return 'live';
  return null;
}

/**
 * Styles that paint what the root of a page paints behind all of it: the background of
 * `html`, or of `body` when `html` has none. Null when that cannot be stated for a box.
 */
export function pageBackground(page, styleOf = getComputedStyle) {
  const empty = style => style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.backgroundImage === 'none';
  const html = styleOf(page.documentElement), source = empty(html) ? styleOf(page.body) : html;
  const out = source.backgroundColor === 'rgba(0, 0, 0, 0)' ? [] : [`background-color:${source.backgroundColor}`];
  if (source.backgroundImage !== 'none') {
    // Laid out over the box of `html`, then repeated over the page.
    if (source.backgroundSize !== 'auto' || source.backgroundPosition !== '0% 0%' || source.backgroundRepeat !== 'repeat' || source.backgroundAttachment !== 'scroll' || !/^(?:repeating-)?(?:linear|radial|conic)-gradient\(/.test(source.backgroundImage)) return null;
    const box = page.documentElement.getBoundingClientRect();
    out.push(`background-image:${source.backgroundImage}`, `background-size:${box.width}px ${box.height}px`, `background-position:${box.left}px ${box.top}px`);
  }
  return out;
}
