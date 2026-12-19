import { embeddedFonts } from './fontEmbed.js';
import { STATIC_FRAME, pageBackground, staticFrameObstacle } from '../content/staticHtml.js';

// Turns a rendered canvas object into a self-contained SVG image. The GPU layer
// rasterizes that image at whatever resolution the zoom needs, so text and lines
// stay as sharp as the DOM they were captured from.

const XHTML = 'http://www.w3.org/1999/xhtml';
const SVG = 'http://www.w3.org/2000/svg';
const MAX_ELEMENTS = 1500;
const MAX_SOURCE = 6_000_000;

// Content that plays, runs or accepts input on its own cannot be a still image.
const LIVE_CONTENT = 'video,audio,iframe:not([data-static-html]),object,embed,.xterm,.monaco-editor,[contenteditable="true"],:focus';

const INHERITED = ['color', 'font-family', 'font-size', 'font-style', 'font-weight', 'font-stretch', 'font-variant-numeric', 'font-variant-caps', 'font-feature-settings', 'font-variation-settings', 'font-optical-sizing', 'font-kerning', 'letter-spacing', 'line-height', 'text-align', 'text-indent', 'text-transform', 'text-shadow', 'text-rendering', 'text-wrap', 'white-space', 'word-break', 'overflow-wrap', 'word-spacing', 'tab-size', 'visibility', 'list-style-type', 'list-style-position', 'border-collapse', 'border-spacing', 'caption-side', 'direction', 'writing-mode', 'quotes', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'text-anchor', 'dominant-baseline', 'color-scheme', '-webkit-text-stroke-width', '-webkit-text-stroke-color', '-webkit-text-fill-color', '-webkit-font-smoothing', 'font-synthesis-weight', 'font-synthesis-style', 'font-synthesis-small-caps', 'marker-start', 'marker-end', 'accent-color'];
// Values every element starts with; only differences are written out.
const INITIAL = {
  display: 'inline', position: 'static', float: 'none', clear: 'none', 'z-index': 'auto', top: 'auto', right: 'auto', bottom: 'auto', left: 'auto',
  'margin-top': '0px', 'margin-right': '0px', 'margin-bottom': '0px', 'margin-left': '0px',
  'padding-top': '0px', 'padding-right': '0px', 'padding-bottom': '0px', 'padding-left': '0px',
  'min-width': 'auto', 'min-height': 'auto', 'max-width': 'none', 'max-height': 'none', width: 'auto', height: 'auto',
  'border-top-left-radius': '0px', 'border-top-right-radius': '0px', 'border-bottom-left-radius': '0px', 'border-bottom-right-radius': '0px',
  'background-color': 'rgba(0, 0, 0, 0)', 'background-image': 'none', 'background-size': 'auto', 'background-position': '0% 0%', 'background-repeat': 'repeat', 'background-clip': 'border-box', '-webkit-background-clip': 'border-box', 'background-origin': 'padding-box', 'background-blend-mode': 'normal',
  'box-shadow': 'none', filter: 'none', opacity: '1', transform: 'none', rotate: 'none', scale: 'none', translate: 'none', 'mix-blend-mode': 'normal', 'clip-path': 'none',
  'mask-image': 'none', 'overflow-x': 'visible', 'overflow-y': 'visible', 'text-overflow': 'clip', 'vertical-align': 'baseline', 'text-decoration-line': 'none',
  'flex-direction': 'row', 'flex-wrap': 'nowrap', 'flex-grow': '0', 'flex-shrink': '1', 'flex-basis': 'auto', 'justify-content': 'normal', 'align-items': 'normal', 'align-content': 'normal', 'align-self': 'auto', 'justify-self': 'auto', 'justify-items': 'normal', order: '0', 'row-gap': 'normal', 'column-gap': 'normal',
  'grid-template-columns': 'none', 'grid-template-rows': 'none', 'grid-template-areas': 'none', 'grid-auto-flow': 'row', 'grid-auto-rows': 'auto', 'grid-auto-columns': 'auto', 'grid-column-start': 'auto', 'grid-column-end': 'auto', 'grid-row-start': 'auto', 'grid-row-end': 'auto',
  'table-layout': 'auto', 'object-fit': 'fill', 'object-position': '50% 50%', appearance: 'none', 'box-sizing': 'content-box', 'aspect-ratio': 'auto', 'column-count': 'auto', content: 'normal',
  '-webkit-line-clamp': 'none', '-webkit-box-orient': 'horizontal', 'stop-color': 'rgb(0, 0, 0)', 'stop-opacity': '1', 'vector-effect': 'none', 'paint-order': 'normal',
};
const INITIAL_ENTRIES = Object.entries(INITIAL);
const SIDES = ['top', 'right', 'bottom', 'left'];
// Elements whose user-agent style differs from the initial value need it stated.
const ALWAYS = ['display', 'box-sizing', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'background-color', 'appearance', 'text-decoration-line'];
const ALWAYS_SET = new Set(ALWAYS);
const UA_STYLED = new Set(['p', 'ul', 'ol', 'li', 'dl', 'dd', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'blockquote', 'figure', 'hr', 'button', 'input', 'select', 'textarea', 'fieldset', 'legend', 'table', 'th', 'td', 'a', 'mark', 'details', 'summary', 'progress', 'meter', 'img', 'svg', 'u', 's', 'del', 'ins']);
const FORM = new Set(['button', 'input', 'select', 'textarea', 'progress', 'meter']);
// The browser draws a border on these itself: one the page removed has to be removed in the copy.
const UA_BORDERED = new Set([...FORM, 'fieldset', 'hr']);

function declarations(computed, parentInherited, tag, isRoot) {
  const out = [];
  const uaStyled = UA_STYLED.has(tag);
  const inherited = new Array(INHERITED.length);
  for (let i = 0; i < INHERITED.length; i++) {
    const name = INHERITED[i];
    const value = computed.getPropertyValue(name);
    inherited[i] = value;
    if (value && (isRoot || uaStyled || value !== parentInherited?.[i])) out.push(`${name}:${value}`);
  }
  for (let i = 0; i < INITIAL_ENTRIES.length; i++) {
    const [name, initial] = INITIAL_ENTRIES[i];
    const value = computed.getPropertyValue(name);
    // An image cannot scroll: show the visible part without scrollbars.
    if ((name === 'overflow-x' || name === 'overflow-y') && /auto|scroll/.test(value)) { out.push(`${name}:hidden`); continue; }
    if (value && (value !== initial || (uaStyled && ALWAYS_SET.has(name)))) out.push(`${name}:${value}`);
  }
  if (computed.textDecorationLine !== 'none') out.push(`text-decoration-style:${computed.textDecorationStyle};text-decoration-color:${computed.textDecorationColor};text-underline-offset:${computed.textUnderlineOffset};text-decoration-thickness:${computed.textDecorationThickness}`);
  for (let i = 0; i < SIDES.length; i++) {
    const side = SIDES[i];
    const style = computed.getPropertyValue(`border-${side}-style`);
    if (style !== 'none') out.push(`border-${side}:${computed.getPropertyValue(`border-${side}-width`)} ${style} ${computed.getPropertyValue(`border-${side}-color`)}`);
    else if (UA_BORDERED.has(tag)) out.push(`border-${side}:none`);
  }
  if (computed.outlineStyle !== 'none') out.push(`outline:${computed.outlineWidth} ${computed.outlineStyle} ${computed.outlineColor};outline-offset:${computed.outlineOffset}`);
  if (computed.transform !== 'none' || computed.rotate !== 'none' || computed.scale !== 'none') out.push(`transform-origin:${computed.transformOrigin}`);
  return { out, inherited };
}

const resources = new Map();
/** Data URL of an image resource, or null if it may not be read. */
function dataUrl(url) {
  if (/^data:/i.test(url)) return Promise.resolve(url);
  let pending = resources.get(url);
  if (!pending) {
    pending = fetch(url).then(response => (response.ok ? response.blob() : Promise.reject(new Error('unavailable')))).then(blob => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result); reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    })).catch(() => null);
    resources.set(url, pending);
    if (resources.size > 64) resources.delete(resources.keys().next().value);
  }
  return pending;
}
async function inlineUrls(css) {
  const urls = [...new Set([...css.matchAll(/url\("([^"]+)"\)/g)].map(match => match[1]).filter(url => !url.startsWith('#') && !url.startsWith('data:')))];
  for (const url of urls) {
    if (url.startsWith(location.href.split('#')[0] + '#')) { css = css.split(`url("${url}")`).join(`url("${url.slice(url.indexOf('#'))}")`); continue; }
    const inlined = await dataUrl(url);
    if (!inlined) return null;
    css = css.split(`url("${url}")`).join(`url("${inlined}")`);
  }
  return css;
}

// Work done before letting others have the main thread.
const SLICE_MS = 6;
const SETTLE_STEP_MS = 40, SETTLE_LIMIT_MS = 2000;
const PROBE_SIZE = 64;
let probe = null;
function fingerprint(image) {
  if (!probe) { const canvas = document.createElement('canvas'); canvas.width = canvas.height = PROBE_SIZE; probe = canvas.getContext('2d', { willReadFrequently: true }); }
  probe.clearRect(0, 0, PROBE_SIZE, PROBE_SIZE);
  probe.drawImage(image, 0, 0, PROBE_SIZE, PROBE_SIZE);
  const pixels = new Uint32Array(probe.getImageData(0, 0, PROBE_SIZE, PROBE_SIZE).data.buffer);
  let hash = 2166136261;
  for (let i = 0; i < pixels.length; i++) hash = Math.imul(hash ^ pixels[i], 16777619);
  return hash;
}
/** Fonts inside an SVG image load after the image itself, with no event to wait for:
 * text is absent until then. Give data-URL fonts a brief initial turn, then wait
 * for consecutive samples to draw the same. */
async function settled(image, pause) {
  const start = performance.now();
  await new Promise(resolve => setTimeout(resolve, SETTLE_STEP_MS));
  await pause();
  let last = fingerprint(image), same = 0;
  while (performance.now() - start < SETTLE_LIMIT_MS) {
    await new Promise(resolve => setTimeout(resolve, SETTLE_STEP_MS));
    await pause();
    const next = fingerprint(image);
    same = next === last ? same + 1 : 0;
    last = next;
    if (same >= 2) return true;
  }
  return false;
}

const scrollsOrClips = computed => /auto|scroll|hidden|clip/.test(`${computed.overflowX} ${computed.overflowY}`);
const overlap = (clip, box) => (clip ? { left: Math.max(clip.left, box.left), top: Math.max(clip.top, box.top), right: Math.min(clip.right, box.right), bottom: Math.min(clip.bottom, box.bottom) } : box);
// Screen pixels around a clipped area still copied (borders, rounding).
const CLIP_SLACK = 8;
const outside = (clip, box) => box.bottom < clip.top - CLIP_SLACK || box.top > clip.bottom + CLIP_SLACK || box.right < clip.left - CLIP_SLACK || box.left > clip.right + CLIP_SLACK;
const isLarge = element => element.getElementsByTagName('*').length > MAX_ELEMENTS;
/**
 * Whether what a large element shows fits in a capture. A long table in a scroll area has
 * thousands of cells of which a few dozen are in sight; the rest are not copied (see `clone`).
 */
function fitsClipped(element) {
  let count = 0;
  const visit = (node, clip) => {
    if (++count > MAX_ELEMENTS) return false;
    if (clip && outside(clip, node.getBoundingClientRect())) return true;
    const inner = node.firstElementChild && scrollsOrClips(getComputedStyle(node)) ? overlap(clip, node.getBoundingClientRect()) : clip;
    for (let child = node.firstElementChild; child; child = child.nextElementSibling) if (!visit(child, inner)) return false;
    return true;
  };
  return visit(element, null);
}

/** Why an element cannot be captured now, or null. */
export function snapshotObstacle(element) {
  if (!element?.isConnected || !(element.offsetWidth > 0 && element.offsetHeight > 0)) return 'unmeasured';
  if (element.matches(LIVE_CONTENT) || element.querySelector(LIVE_CONTENT)) return 'live';
  for (const frame of element.querySelectorAll(STATIC_FRAME)) { const obstacle = staticFrameObstacle(frame, MAX_ELEMENTS); if (obstacle) return obstacle; }
  if (isLarge(element) && !fitsClipped(element)) return 'large';
  for (const image of element.querySelectorAll('img')) if (!image.complete) return 'loading';
  for (const animation of element.getAnimations?.({ subtree: true }) || []) if (animation.playState === 'running') return 'animated';
  return null;
}

/** Exact subpixel border-box dimensions of `element` from computed layout style,
 * avoiding integer `offsetWidth`/`offsetHeight` truncation against fractional `%` boxes. */
function borderBoxSize(element, computed) {
  let width = parseFloat(computed.width), height = parseFloat(computed.height);
  if (Number.isFinite(width) && width > 0 && computed.boxSizing !== 'border-box') {
    width += (parseFloat(computed.paddingLeft) || 0) + (parseFloat(computed.paddingRight) || 0)
      + (parseFloat(computed.borderLeftWidth) || 0) + (parseFloat(computed.borderRightWidth) || 0);
  }
  if (Number.isFinite(height) && height > 0 && computed.boxSizing !== 'border-box') {
    height += (parseFloat(computed.paddingTop) || 0) + (parseFloat(computed.paddingBottom) || 0)
      + (parseFloat(computed.borderTopWidth) || 0) + (parseFloat(computed.borderBottomWidth) || 0);
  }
  return {
    width: Number.isFinite(width) && width > 0 ? width : element.offsetWidth,
    height: Number.isFinite(height) && height > 0 ? height : element.offsetHeight,
  };
}

/** A detached copy of `element` with its styles, images and text spelled out, or null
 * when its content may not be copied. Adds the text it draws to `fonts`. */
async function copyElement(element, pad, fonts, prefix, slice, prechecked = false) {
  if (prechecked) {
    if (!element?.isConnected || !(element.offsetWidth > 0 && element.offsetHeight > 0)) return null;
  } else if (snapshotObstacle(element)) return null;
  const rootStyle = getComputedStyle(element);
  const { width, height } = borderBoxSize(element, rootStyle);
  const matrix = rootStyle.transform === 'none' ? null : new DOMMatrixReadOnly(rootStyle.transform);
  const rotation = (matrix ? Math.atan2(matrix.b, matrix.a) * 180 / Math.PI : 0) + (parseFloat(rootStyle.rotate) || 0);
  const pseudoRules = [], pending = [];
  const useFont = (style, text) => {
    if (!text) return;
    const key = `${style.fontFamily}|${style.fontWeight}|${style.fontStyle.startsWith('oblique') ? 'italic' : style.fontStyle}`;
    let points = fonts.get(key);
    if (!points) fonts.set(key, points = new Set());
    for (const character of text) points.add(character.codePointAt(0));
  };
  let blurred = false, count = 0, detached = false;
  // Only what is in sight of a large element is copied (fitsClipped).
  const clipping = isLarge(element);

  const clone = async (node, parentStyle, parentInherited, isRoot, clip = null) => {
    if (blurred || detached) return null;
    if (node.nodeType === Node.TEXT_NODE) { if (parentStyle) useFont(parentStyle, node.nodeValue); return document.createTextNode(node.nodeValue); }
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    if (!isRoot && (++slice.checked & 7) === 0 && performance.now() - slice.start >= slice.budgetMs) {
      await slice.pause();
      slice.start = performance.now();
      if (!element.isConnected || !node.isConnected) { detached = true; return null; }
    }
    const computed = getComputedStyle(node);
    if (!isRoot && computed.display === 'none' && node.namespaceURI !== SVG) return null;
    if (computed.backdropFilter && computed.backdropFilter !== 'none') { blurred = true; return null; }
    const isSvg = node.namespaceURI === SVG;
    // The page of a static frame (staticHtml.js) becomes plain boxes in its place.
    const page = node.localName === 'iframe' ? node.contentDocument : null;
    const tag = !isSvg && ['iframe', 'html', 'body'].includes(node.localName) ? 'div' : node.localName;
    // Out of sight in a scroll area: its box stays (the layout depends on it), its content goes.
    const unseen = clip && !isRoot && outside(clip, node.getBoundingClientRect());
    const inner = clipping && !unseen && scrollsOrClips(computed) ? overlap(clip, node.getBoundingClientRect()) : clip;
    const swatch = tag === 'input' && node.type === 'color';
    let copy;
    if (swatch) copy = document.createElementNS(XHTML, 'span');
    else if (tag === 'canvas') {
      copy = document.createElementNS(XHTML, 'img');
      copy.setAttribute('src', node.toDataURL());
    } else {
      copy = document.createElementNS(isSvg ? SVG : XHTML, tag);
      for (const { name, value } of node.attributes) {
        // Styles are stated explicitly; handlers and identity mean nothing in an image.
        if (/^(class|style|src|srcset|on.*|data-.*|aria-.*|tabindex|contenteditable|autofocus|loading|href|srcdoc|sandbox|referrerpolicy)$/i.test(name) && !(isSvg && /href$/.test(name))) continue;
        try { copy.setAttribute(name, value); } catch { /* invalid XML name */ }
      }
      if (tag === 'img' && (node.currentSrc || node.src)) pending.push(dataUrl(node.currentSrc || node.src).then(url => { if (!url) return false; copy.setAttribute('src', url); return true; }));
      if (tag === 'input') { copy.setAttribute('value', node.value); if (node.checked) copy.setAttribute('checked', ''); else copy.removeAttribute('checked'); }
      if (tag === 'option') { if (node.selected) copy.setAttribute('selected', ''); else copy.removeAttribute('selected'); }
      if (tag === 'progress') copy.setAttribute('value', String(node.value));
    }
    const { out: css, inherited } = declarations(computed, parentInherited, tag, isRoot);
    // Hiding scrollbars on a border-box scroll container widens its inner content box by
    // the scrollbar gutter; preserve that gutter as padding so text and flex items stay
    // pixel-aligned between WebGPU and DOM.
    if (!isSvg && computed.boxSizing === 'border-box') {
      if (/auto|scroll/.test(computed.overflowY)) {
        const sbW = node.offsetWidth - node.clientWidth - (parseFloat(computed.borderLeftWidth) || 0) - (parseFloat(computed.borderRightWidth) || 0);
        if (sbW > 0.5) {
          const side = computed.direction === 'rtl' ? 'padding-left' : 'padding-right';
          const base = parseFloat(computed.getPropertyValue(side)) || 0;
          css.push(`${side}:${base + sbW}px`);
        }
      }
      if (/auto|scroll/.test(computed.overflowX)) {
        const sbH = node.offsetHeight - node.clientHeight - (parseFloat(computed.borderTopWidth) || 0) - (parseFloat(computed.borderBottomWidth) || 0);
        if (sbH > 0.5) {
          const base = parseFloat(computed.paddingBottom) || 0;
          css.push(`padding-bottom:${base + sbH}px`);
        }
      }
    }
    if (tag === 'input' || tag === 'textarea') useFont(computed, node.value || node.placeholder);
    // Fractional widths round differently inside an image: text on one line stays there.
    if (!isSvg && node.childElementCount === 0 && node.firstChild && /^(normal|pre-wrap|break-spaces)$/.test(computed.whiteSpace)) {
      const line = parseFloat(computed.lineHeight) || parseFloat(computed.fontSize) * 1.3;
      const inner = node.offsetHeight - parseFloat(computed.paddingTop) - parseFloat(computed.paddingBottom) - parseFloat(computed.borderTopWidth) - parseFloat(computed.borderBottomWidth);
      if (inner > 0 && inner < line * 1.5) css.push(`white-space:${computed.whiteSpace === 'normal' ? 'nowrap' : 'pre'}`);
    }
    if (swatch) {
      // Themed color wells show their value; the native widget ignores that inside an image.
      const well = getComputedStyle(node, '::-webkit-color-swatch');
      css.push(`background-color:${node.value}`, 'background-clip:content-box', `border-radius:${well.borderRadius !== '0px' ? well.borderRadius : computed.borderRadius}`);
    }
    if (page) {
      const background = pageBackground(page);
      if (!background) { blurred = true; return null; }
      css.push('position:relative', 'overflow:hidden', 'contain:layout', ...background);
    }
    if (tag === 'canvas') css.push(`width:${computed.width}`, `height:${computed.height}`);
    if (isRoot) css.push(`position:absolute`, `left:${pad}px`, `top:${pad}px`, 'right:auto', 'bottom:auto', `width:${computed.width}`, `height:${computed.height}`, 'min-width:0', 'min-height:0', 'max-width:none', 'max-height:none', 'margin:0', 'transform:none', 'rotate:none', 'transition:none');
    const text = css.join(';');
    if (/url\("/.test(text)) pending.push(inlineUrls(text).then(value => { if (value === null) return false; copy.setAttribute('style', value); return true; }));
    else copy.setAttribute('style', text);
    if (!isSvg) {
      for (const pseudo of ['::before', '::after', '::marker']) {
        if (pseudo === '::marker' && tag !== 'li') continue;
        const style = getComputedStyle(node, pseudo);
        if (pseudo !== '::marker' && (style.content === 'none' || style.content === 'normal')) continue;
        useFont(style, style.content);
        const name = `${prefix}p${count}`;
        const rule = pseudo === '::marker' ? `color:${style.color};font-size:${style.fontSize};font-weight:${style.fontWeight}` : declarations(style, inherited, 'span', true).out.join(';');
        copy.classList.add(name);
        pseudoRules.push(`.${name}${pseudo}{${rule}}`);
      }
    }
    if ((tag === 'input' || tag === 'textarea') && !node.value && node.placeholder) {
      const hint = getComputedStyle(node, '::placeholder'), name = `${prefix}h${count}`;
      copy.classList.add(name);
      pseudoRules.push(`.${name}::placeholder{color:${hint.color};-webkit-text-fill-color:${hint.webkitTextFillColor};opacity:${hint.opacity}}`);
    }
    count++;
    if (unseen) return copy;
    if (page) {
      const content = await clone(page.documentElement, null, null, false);
      if (blurred || detached) return null;
      if (content) copy.appendChild(content);
      return copy;
    }
    if (tag === 'textarea') copy.textContent = node.value;
    else if (tag !== 'canvas') {
      const children = Array.from(node.childNodes);
      for (let i = 0; i < children.length; i++) {
        const next = await clone(children[i], computed, inherited, false, inner);
        if (blurred || detached) return null;
        if (next) copy.appendChild(next);
      }
      // A scrolled area shows its current position.
      if (!isSvg && (node.scrollTop || node.scrollLeft) && copy.firstElementChild) {
        const shift = document.createElementNS(XHTML, 'div');
        shift.setAttribute('style', `transform:translate(${-node.scrollLeft}px,${-node.scrollTop}px)`);
        shift.append(...copy.childNodes); copy.appendChild(shift);
      }
    }
    return copy;
  };

  const body = await clone(element, null, null, true);
  // A backdrop blur samples whatever lies underneath, which an image cannot hold.
  if (blurred || detached || !body) return null;
  if (!(await Promise.all(pending)).every(Boolean)) return null;
  const rules = pseudoRules.length ? await inlineUrls(pseudoRules.join('')) : '';
  if (rules === null) return null;
  return { element, body, rules, width, height, pad, rotation };
}

const ENCODE_CHARS = 131_072;
/** `encodeURIComponent(text)`, pausing in between: a batch holds megabytes of fonts. */
export async function encodeInSlices(text, pause = async () => {}, sliceMs = SLICE_MS) {
  const parts = [];
  let sliceStart = performance.now();
  for (let at = 0; at < text.length;) {
    let end = Math.min(text.length, at + ENCODE_CHARS);
    // Never between the halves of a surrogate pair.
    if (end < text.length && text.charCodeAt(end - 1) >= 0xd800 && text.charCodeAt(end - 1) <= 0xdbff) end++;
    parts.push(encodeURIComponent(text.slice(at, end)));
    at = end;
    if (at < text.length && performance.now() - sliceStart > sliceMs) { await pause(); sliceStart = performance.now(); }
  }
  return parts.join('');
}

/**
 * Capture canvas objects (inside the unscaled world layer) into one picture, so
 * that they share its fonts and its loading cost.
 *
 * Resolves to one entry per target, null where it could not be captured. Each
 * holds the shared `image` (and its SVG `source`, kept by captureCache.js), the
 * `top` of its own area in it, and its box
 * `width`/`height` surrounded by `pad` world pixels, without its rotation.
 * `pause` is awaited between the expensive steps.
 */
export async function snapshotElements(targets, pause = async () => {}, options = {}) {
  const fonts = new Map(), copies = [];
  const sliceMs = Math.max(2, Number(options.sliceMs) || SLICE_MS);
  const prechecked = Boolean(options.prechecked);
  const slice = { start: performance.now(), budgetMs: sliceMs, pause, checked: 0 };
  for (const [index, { element, pad }] of targets.entries()) {
    copies.push(await copyElement(element, pad, fonts, `o${index}`, slice, prechecked).catch(() => null));
    if (performance.now() - slice.start >= slice.budgetMs) { await pause(); slice.start = performance.now(); }
  }
  await pause();
  const faces = await embeddedFonts(fonts);
  await pause();
  const results = targets.map(() => null), used = copies.filter(Boolean);
  if (faces === null || !used.length) return results;
  let top = 0, width = 0;
  const wrapper = document.createElementNS(XHTML, 'div');
  const rules = used.map(copy => copy.rules).join('');
  if (rules) { const style = document.createElementNS(XHTML, 'style'); style.textContent = rules; wrapper.appendChild(style); }
  for (const copy of used) {
    const area = document.createElementNS(XHTML, 'div');
    const areaWidth = Math.ceil(copy.width) + copy.pad * 2;
    const areaHeight = Math.ceil(copy.height) + copy.pad * 2;
    copy.top = top;
    area.setAttribute('style', `position:absolute;left:0;top:${top}px;width:${areaWidth}px;height:${areaHeight}px;overflow:hidden`);
    area.appendChild(copy.body); wrapper.appendChild(area);
    // Multiples of 8 stay whole pixels at every raster scale (snapshotSheet.js).
    top += Math.ceil(areaHeight / 8) * 8; width = Math.max(width, areaWidth);
  }
  wrapper.setAttribute('style', `position:relative;width:${width}px;height:${top}px;margin:0;overflow:hidden`);
  // Control characters are legal in the DOM but not in XML.
  // eslint-disable-next-line no-control-regex
  const markup = new XMLSerializer().serializeToString(wrapper).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
  // The fonts are by far the largest part: they skip the serializer.
  const fontStyle = faces ? `<style xmlns="${XHTML}">${/[&<]/.test(faces) ? faces.replace(/&/g, '&amp;').replace(/</g, '&lt;') : faces}</style>` : '';
  if (fontStyle.length + markup.length > MAX_SOURCE) return results;
  const source = `<svg xmlns="${SVG}" width="${width}" height="${top}" viewBox="0 0 ${width} ${top}"><foreignObject x="0" y="0" width="${width}" height="${top}">${fontStyle}${markup}</foreignObject></svg>`;
  const url = `data:image/svg+xml;charset=utf-8,${await encodeInSlices(source, pause, sliceMs)}`;
  // Loading the image parses its markup and fonts on this thread.
  await pause();
  const image = new Image(width, top);
  image.src = url;
  try { await image.decode(); } catch { return results; }
  if (faces && !(await settled(image, pause))) return results;
  const bytes = Math.ceil(source.length / used.length);
  copies.forEach((copy, index) => { if (copy) results[index] = { image, source, top: copy.top, width: copy.width, height: copy.height, pad: copy.pad, rotation: copy.rotation, bytes }; });
  return results;
}

let readable;
/** Whether this browser lets a canvas holding an SVG of HTML be read back. Without
 * that the pixels cannot reach the GPU and objects stay in the DOM. */
export function canSnapshot() {
  return readable ||= (async () => {
    try {
      const image = new Image(4, 4);
      image.src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="${SVG}" width="4" height="4"><foreignObject width="4" height="4"><div xmlns="${XHTML}" style="width:4px;height:4px;background:rgb(255,0,0)"></div></foreignObject></svg>`)}`;
      await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 4;
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
      return context.getImageData(1, 1, 1, 1).data[0] > 200;
    } catch { return false; }
  })();
}
