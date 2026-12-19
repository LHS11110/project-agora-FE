import { readObjectStyle, hasAdvancedStyle, buildStrokeDashArray, filtersEqualDefault } from './objectStyleModel.js';
import { objectCornerRadii } from '../objectCorners.js';
import { styleImage } from './styleImages.js';
import { hasCustomShapeRole } from '../shapeRole.js';

const RECTANGLES = new Set(['rectangle', 'square', undefined]);
const FILLS = new Set(['solid', 'linear', 'radial', 'conic', 'image']);

/** Styled rectangles that a canvas paints exactly as their DOM surface would:
 * plain fills, corners and an outline. Shadows, blurs, blends and filters need DOM. */
function rasterStyle(item) {
  if (item?.kind !== 'shape' || hasCustomShapeRole(item) || !RECTANGLES.has(item.shapeType) || item.visualStyle === 'sketch' || !hasAdvancedStyle(item)) return null;
  const style = readObjectStyle(item);
  if (style.effects.some(effect => effect.enabled) || style.blendMode !== 'normal' || !filtersEqualDefault(style.filters) || style.customCss) return null;
  if (style.fills.some(fill => fill.visible && (fill.blendMode !== 'normal' || !FILLS.has(fill.type)))) return null;
  if (style.stroke.enabled && !style.stroke.sides.linked) return null;
  return style;
}
const fillImages = style => style.fills.filter(fill => fill.visible && fill.type === 'image' && fill.url);

/** Whether the GPU can draw this styled item without its DOM. */
export function canRasterStyle(item) {
  if (item?.kind === 'image' && !item.runtimeRole) {
    // A picture whose only styling is its corners: the preview painter rounds them.
    const style = readObjectStyle(item);
    return style.opacity === 1 && !style.explicitFills && !style.explicitEffects && !style.stroke.explicit && style.blendMode === 'normal' && filtersEqualDefault(style.filters) && !style.customCss;
  }
  const style = rasterStyle(item);
  return Boolean(style) && fillImages(style).every(fill => styleImage(fill.url));
}
/** Changes when a fill image of this item becomes available. */
export function styleRasterKey(item) {
  const style = rasterStyle(item);
  if (!style) return '';
  const pending = fillImages(style);
  return pending.length ? `style:${pending.map(fill => (styleImage(fill.url) ? 1 : 0)).join('')}` : '';
}

function gradient(context, fill, w, h) {
  const angle = (fill.angle ?? 0) * Math.PI / 180;
  let result;
  if (fill.type === 'linear') {
    // CSS: 0deg points up, and the line is long enough to reach the corners.
    const dx = Math.sin(angle), dy = -Math.cos(angle), length = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
    result = context.createLinearGradient(w / 2 - dx * length, h / 2 - dy * length, w / 2 + dx * length, h / 2 + dy * length);
  } else if (fill.type === 'radial') result = context.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) / 2);
  else result = context.createConicGradient(angle - Math.PI / 2, w / 2, h / 2);
  for (const stop of fill.stops) result.addColorStop(Math.max(0, Math.min(1, stop.pos / 100)), stop.color);
  return result;
}

function paintImage(context, fill, w, h) {
  const image = styleImage(fill.url);
  if (!image) return;
  const iw = image.naturalWidth, ih = image.naturalHeight;
  if (fill.size !== 'tile') {
    const scale = (fill.size === 'contain' ? Math.min : Math.max)(w / iw, h / ih);
    context.drawImage(image, (w - iw * scale) / 2, (h - ih * scale) / 2, iw * scale, ih * scale);
    return;
  }
  // One tile at the raster's own resolution, so a vector pattern stays sharp.
  const ratio = Math.hypot(context.getTransform().a, context.getTransform().b) || 1;
  const tile = document.createElement('canvas');
  tile.width = Math.max(1, Math.min(1024, Math.round(iw * ratio))); tile.height = Math.max(1, Math.min(1024, Math.round(ih * ratio)));
  tile.getContext('2d').drawImage(image, 0, 0, tile.width, tile.height);
  const pattern = context.createPattern(tile, 'repeat');
  pattern.setTransform(new DOMMatrix([iw / tile.width, 0, 0, ih / tile.height, 0, 0]));
  context.fillStyle = pattern;
  // `background-position: center` aligns a tile's middle with the box's middle.
  const ox = ((w - iw) / 2) % iw, oy = ((h - ih) / 2) % ih;
  context.save(); context.translate(ox, oy); context.fillRect(-ox, -oy, w, h); context.restore();
}

/** Paint the item's box with its top left corner at the origin. */
export function drawStyledShape(context, item, w, h) {
  const style = rasterStyle(item);
  if (!style) return false;
  // A shape's corners are sharp unless it says otherwise (effectiveCornerStyle).
  const radii = style.cornerRadius.explicit || item.cornerStyle === 'rounded' ? objectCornerRadii(item, w, h) : { tl: 0, tr: 0, br: 0, bl: 0 };
  const corners = [radii.tl, radii.tr, radii.br, radii.bl];
  context.save();
  context.globalAlpha = style.opacity;
  context.save();
  context.beginPath(); context.roundRect(0, 0, w, h, corners); context.clip();
  for (const fill of style.fills) {
    if (!fill.visible) continue;
    context.globalAlpha = style.opacity * fill.opacity;
    if (fill.type === 'image') paintImage(context, fill, w, h);
    else { context.fillStyle = fill.type === 'solid' ? fill.color : gradient(context, fill, w, h); context.fillRect(0, 0, w, h); }
  }
  context.restore();
  const { stroke } = style;
  if (stroke.enabled) {
    const dash = buildStrokeDashArray(stroke);
    const inset = stroke.align === 'inside' ? stroke.width / 2 : stroke.align === 'outside' ? -stroke.width / 2 : 0;
    context.globalAlpha = style.opacity;
    context.strokeStyle = stroke.color; context.lineWidth = stroke.width; context.lineCap = stroke.cap; context.lineJoin = stroke.join;
    context.setLineDash(dash ? dash.split(' ').map(Number) : []);
    context.beginPath();
    context.roundRect(inset, inset, Math.max(0, w - inset * 2), Math.max(0, h - inset * 2), corners.map(radius => (radius ? Math.max(0, radius - inset) : 0)));
    context.stroke();
  }
  context.restore();
  return true;
}
