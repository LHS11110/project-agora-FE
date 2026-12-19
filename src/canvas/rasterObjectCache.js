import {connectorGeometry} from '../components/connectorGeometry.js';
import {contentSource as contentSourceForCode} from './content/contentPresentation.js';
import {isRasterCode,codePreviewHeight} from './codePreviewMetrics.js';
import {drawCodePreview} from './codePreviewRaster.js';
import { shapeStrokeWidth } from './shapeAppearance.js';
import { drawImagePreview } from './ImagePreviewCache.js';
import { drawRichOverview } from './richPreviewRaster.js';
import { connectorGeometryBounds, objectBounds } from '../components/CanvasSpatialBTree.js';
import { drawVectorItems } from './drawVectorItems.js';
import { drawStroke } from './inkStrokeRenderer.js';
import { canvasGraphics } from './canvasGraphics.js';
import { objectShadow } from './objectShadow.js';
import { drawPlainText } from './plainTextRaster.js';
import { objectFontSize } from './objectSize.js';
import { canRasterStyle, drawStyledShape } from './styling/styledShapeRaster.js';
import { drawSnapshot } from './gpuObjects/snapshotSheet.js';
import { snapshotImage } from './gpuObjects/gpuObjectStore.js';
import { textColorRanges } from './content/textColors.js';
import { labelPicture } from './connectors/connectorLabels.js';

const fields = ['__textAlign','__fontWeight','__fontFamily','__snapshot','__overviewKind','__previewKey','__codeStatus','renderMode','code','filename','language','__imagePreview','imageFrameEnabled','kind','shapeType','volumeStyle','vertexCount','cornerStyle','fillOpacity','sketchFillOpacity','width','height','color','fill','strokeEnabled','visualStyle','strokeWidth','startHead','endHead','headSize','bend','bendPoints','waypoints','bendPointCount','from','to','fromPort','toPort','brush','opacity','simulatePressure','complete','text','fontSize','contentScale','contentScaleX','contentScaleY'];
const renderFields = [...fields,'runtimeState','x','y','rotation','points','shadowEnabled','shadowBlur','shadowOpacity','shadowOffsetX','shadowOffsetY','__selectionOutline'];
const DISABLED_SHADOW = Object.freeze({ enabled: false, blur: 0, opacity: 0, x: 0, y: 0 });
export const sameRasterInput = (a,b) => {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.kind === 'text' && !isRasterCode(a) && (a.automerge_snapshot !== b.automerge_snapshot || a.automerge_changes !== b.automerge_changes) && JSON.stringify(textColorRanges(a)) !== JSON.stringify(textColorRanges(b))) return false;
  for (let i = 0; i < renderFields.length; i++) {
    const field = renderFields[i];
    if (a[field] !== b[field]) return false;
  }
  return true;
};
const encodePart = value => {
  if (value === undefined) return 'u;';
  if (value === null) return 'n;';
  const type = typeof value;
  if (type === 'number') return 'd' + value + ';';
  if (type === 'boolean') return value ? 't;' : 'f;';
  if (type === 'string') return 's' + value.length + ':' + value + ';';
  const json = JSON.stringify(value);
  return 'j' + json.length + ':' + json + ';';
};
export function rasterDescriptor(id, item, world, referenceItems, routeKey = '', options = null) {
  const local = {};
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    const value = item[field];
    if (value !== undefined) local[field] = value;
  }
  if (item.__overviewItem) local.__overviewItem = item.__overviewItem;
  if (options && options.tint !== null && options.tint !== undefined) {
    local.fill = '#ffffff';
    local.color = '#ffffff';
    local.strokeWidth = 0;
  }
  const rasterCode = isRasterCode(item);
  if(rasterCode){local.height=codePreviewHeight(item,world.height)/world.height;local.__codeStatus=item.runtimeState?.source===contentSourceForCode(item)?item.runtimeState?.status:undefined;}
  if (item.kind === 'text'&&!rasterCode) { const ranges = textColorRanges(item); if (ranges.length) local.__textColorRanges = ranges; }
  let x = 0, y = 0, centerX = 0, centerY = 0;
  const rotation = item.kind === 'connector' ? 0 : Number(item.rotation) || 0;
  if (item.kind === 'shape' || item.kind === 'text' || item.kind==='code') {
    x = (Number(item.x) || 0) * world.width; y = (Number(item.y) || 0) * world.height;
    local.x = 0; local.y = 0;
    centerX = (Number(item.width) || .14) * world.width / 2;
    centerY = (Number(local.height) || .12) * world.height / 2;
    if(item.kind==='text'||item.kind==='code')local.fontSize=objectFontSize(item);
  } else if (item.kind === 'stroke') {
    const points = (item.points || []).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
    if (!points.length) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of points) { minX = Math.min(minX,p.x); minY = Math.min(minY,p.y); maxX = Math.max(maxX,p.x); maxY = Math.max(maxY,p.y); }
    x = minX * world.width; y = minY * world.height;
    centerX = (maxX - minX) * world.width / 2; centerY = (maxY - minY) * world.height / 2;
    local.points = points.map(p => ({ ...p, x: Number((p.x-minX).toFixed(5)), y: Number((p.y-minY).toFixed(5)) }));
  }
  local.rotation = item.kind === 'connector' ? item.rotation : 0;
  local.shadowEnabled = false;
  if(item.__selectionOutline)local.__selectionOutline=true;
  const shadow = item.shadowEnabled === false ? DISABLED_SHADOW : objectShadow(item);
  // Standard shapes have no per-object randomness. Share their pixels regardless
  // of position/rotation; sketch strokes keep their object-specific seed.
  const seed = item.visualStyle === 'sketch' || item.kind === 'connector' ? id : '';
  // The route a connector is drawn along is the one its key names. A copy made for
  // drawing would route on its own: it can still be the direct line of an unfinished
  // route after the original's route finished, and the key would never change again.
  const geometry = item.kind === 'connector' ? connectorGeometry(item, referenceItems, world.width, world.height) : null;
  // A route is in world coordinates; what scales or turns it (an animation) does so about
  // the middle of its box, as the DOM does.
  const routeBox = geometry && connectorGeometryBounds(item, geometry, world.width, world.height);
  if (routeBox) { centerX = (routeBox.minX + routeBox.maxX) * world.width / 2; centerY = (routeBox.minY + routeBox.maxY) * world.height / 2; }
  const appearanceRoute = item.kind === 'connector'
    ? geometry?.points
    : (item.kind === 'text' || item.kind === 'code' || item.kind === 'shape' || item.__imagePreview ? routeKey : '');
  let key = (seed ? seed.length + ':' + seed : '0') + '|' + world.width + 'x' + world.height + '|';
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    const value = field === '__imagePreview' ? (local.__imagePreview ? true : undefined) : local[field];
    if (value !== undefined) key += i + ':' + encodePart(value);
  }
  if (local.__textColorRanges !== undefined) key += 'r:' + encodePart(local.__textColorRanges);
  if (local.__selectionOutline) key += 'sel1;';
  if (local.x !== undefined) key += 'x:' + local.x + ',y:' + local.y + ';';
  if (local.points !== undefined) key += 'p:' + encodePart(local.points);
  key += 'rot:' + encodePart(local.rotation);
  key += shadow.enabled ? 'sh:' + shadow.blur + ',' + shadow.opacity + ',' + shadow.x + ',' + shadow.y + '|' : 'sh0|';
  if (appearanceRoute !== '') key += encodePart(appearanceRoute);
  return { key, local, shadow, x, y, centerX, centerY, rotation, geometry };
}

const descriptorBounds = (descriptor, referenceItems, world) =>
  (descriptor.geometry && connectorGeometryBounds(descriptor.local, descriptor.geometry, world.width, world.height))
  || objectBounds(descriptor.local, referenceItems, world.width, world.height);

// Pixels leave for the GPU worker as soon as they are drawn. A small raster drawn on
// the GPU would first be read back, stalling this thread for every object; a large
// one takes longer to draw here than to read back.
const CPU_RASTER_PIXELS = 1_000_000;

let shadowScratch = null, shadowScratchCtx = null, shadowScratchTimer = null;
function acquireShadowScratch(width, height) {
  if (shadowScratchTimer) { clearTimeout(shadowScratchTimer); shadowScratchTimer = null; }
  if (!shadowScratch) {
    shadowScratch = document.createElement('canvas');
    shadowScratchCtx = shadowScratch.getContext('2d');
  }
  if (shadowScratch.width !== width || shadowScratch.height !== height) {
    shadowScratch.width = width;
    shadowScratch.height = height;
  } else {
    shadowScratchCtx.setTransform(1, 0, 0, 1, 0, 0);
    shadowScratchCtx.clearRect(0, 0, width, height);
  }
  return { canvas: shadowScratch, context: shadowScratchCtx };
}
function releaseShadowScratchIdle() {
  if (shadowScratchTimer) clearTimeout(shadowScratchTimer);
  shadowScratchTimer = setTimeout(() => {
    shadowScratchTimer = null;
    if (shadowScratch) { shadowScratch.width = shadowScratch.height = 1; shadowScratch = null; shadowScratchCtx = null; }
  }, 2000);
  shadowScratchTimer?.unref?.();
}

/** The part of `clip` (world px) that a connector's line and heads pass through, or
 * null. A diagonal across the screen still fills it; most connectors are far less. */
function connectorExtent(geometry, clip, reach) {
  if (!geometry?.points?.length) return clip;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x, y) => { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; };
  const x0 = clip.minX - reach, y0 = clip.minY - reach, x1 = clip.maxX + reach, y1 = clip.maxY + reach;
  const segment = (a, b) => {
    const dx = b.x - a.x, dy = b.y - a.y;
    let from = 0, to = 1;
    for (const [p, q] of [[-dx, a.x - x0], [dx, x1 - a.x], [-dy, a.y - y0], [dy, y1 - a.y]]) {
      if (p === 0) { if (q < 0) return; continue; }
      const t = q / p;
      if (p < 0) from = Math.max(from, t); else to = Math.min(to, t);
      if (from > to) return;
    }
    add(a.x + dx * from, a.y + dy * from); add(a.x + dx * to, a.y + dy * to);
  };
  geometry.points.forEach((point, i, points) => { if (i) segment(points[i - 1], point); });
  for (const head of geometry.heads || []) for (const point of head.points || []) if (point.x >= x0 && point.x <= x1 && point.y >= y0 && point.y <= y1) add(point.x, point.y);
  if (!(maxX >= minX)) return null;
  return { minX: minX - reach, minY: minY - reach, maxX: maxX + reach, maxY: maxY + reach };
}

export function rasterizeObject(id, descriptor, world, referenceItems, preferredRatio = 1, pixelBudget = 2_000_000, textAppearance = {}) {
  const bounds = descriptorBounds(descriptor, referenceItems, world);
  const { shadow } = descriptor;
  const borderPad = descriptor.local.kind === 'shape' && descriptor.local.strokeEnabled !== false ? Math.ceil(shapeStrokeWidth(descriptor.local) / 2) + 2 : 2;
  let pad = Math.max(descriptor.local.__selectionOutline ? 4 : 2, borderPad + (shadow.enabled ? Math.ceil(shadow.blur * 3 + Math.max(Math.abs(shadow.x), Math.abs(shadow.y))) : 0));
  const snapshot = descriptor.local.__snapshot ? snapshotImage(descriptor.local.__snapshot) || labelPicture(descriptor.local.__snapshot) : null;
  if (snapshot) pad = snapshot.pad;
  let left = bounds.minX * world.width - pad, top = bounds.minY * world.height - pad;
  let right = bounds.maxX * world.width + pad, bottom = bounds.maxY * world.height + pad;
  // A long connector is rasterized only around the viewport (world px clip) so a
  // thin line spanning the canvas keeps full sampling instead of a tiny ratio.
  let clip = textAppearance.clip;
  if (clip && descriptor.local.kind === 'connector') {
    const reach = pad + Math.max(24, (Number(descriptor.local.strokeWidth) || 1.5) * 4, Number(descriptor.local.headSize) || 14);
    const extent = connectorExtent(descriptor.geometry, clip, reach);
    clip = extent ? { minX: Math.max(clip.minX, extent.minX), minY: Math.max(clip.minY, extent.minY), maxX: Math.min(clip.maxX, extent.maxX), maxY: Math.min(clip.maxY, extent.maxY) }
      : { minX: left, minY: top, maxX: left + 1, maxY: top + 1 };
  }
  if (clip) { left = Math.max(left, clip.minX); top = Math.max(top, clip.minY); right = Math.max(left, Math.min(right, clip.maxX)); bottom = Math.max(top, Math.min(bottom, clip.maxY)); }
  const width = Math.max(1, right-left);
  const height = Math.max(1, bottom-top);
  const ratio = Math.min(preferredRatio, 4096 / Math.max(width,height), Math.sqrt(pixelBudget / (width*height)));
  const pixelWidth = Math.max(1, Math.ceil(width * ratio));
  const pixelHeight = Math.max(1, Math.ceil(height * ratio));
  const needsShadow = shadow.enabled && shadow.opacity > 0;
  // Blurring is far cheaper on the GPU.
  const cpu = !needsShadow && pixelWidth * pixelHeight <= CPU_RASTER_PIXELS;
  let raw, context;
  if (needsShadow) {
    ({ canvas: raw, context } = acquireShadowScratch(pixelWidth, pixelHeight));
  } else {
    raw = document.createElement('canvas');
    raw.width = pixelWidth; raw.height = pixelHeight;
    context = raw.getContext('2d', { willReadFrequently: cpu });
  }
  context.imageSmoothingQuality=textAppearance.smoothingQuality||'high';
  context.setTransform(ratio,0,0,ratio,-left*ratio,-top*ratio);
  if (descriptor.local.__snapshot) {
    // A connector's label carries its opacity; the picture of an object already has it.
    context.globalAlpha = descriptor.local.opacity == null ? 1 : Math.max(0, Math.min(1, Number(descriptor.local.opacity) || 0));
    if (snapshot) drawSnapshot(context, snapshot, ratio, !clip, (bounds.maxX - bounds.minX) * world.width, (bounds.maxY - bounds.minY) * world.height);
    context.globalAlpha = 1;
  }
  else if (descriptor.local.kind === 'shape' && canRasterStyle(descriptor.local)) drawStyledShape(context, descriptor.local, (bounds.maxX-bounds.minX)*world.width, (bounds.maxY-bounds.minY)*world.height);
  else if (descriptor.local.__overviewKind) drawRichOverview(context, descriptor.local, world, textAppearance, textAppearance.imagePreview);
  else if (descriptor.local.__imagePreview) drawImagePreview(context, descriptor.local, world, textAppearance.imagePreview);
  else if(isRasterCode(descriptor.local))drawCodePreview(context,descriptor.local,world,textAppearance.codeFont);
  else if (descriptor.local.kind === 'text') drawPlainText(context,descriptor.local,world,textAppearance.font || 'serif',textAppearance.color || '#3c5144');
  else if (descriptor.local.kind === 'stroke') drawStroke(context,descriptor.local,world.width,world.height);
  else drawVectorItems(canvasGraphics(context),{[id]:descriptor.local},world.width,world.height,null,referenceItems,descriptor.geometry?{[id]:descriptor.geometry}:null);
  if(descriptor.local.__selectionOutline){
    context.globalAlpha=1;context.strokeStyle='#c28b43';context.lineWidth=1;
    context.strokeRect(bounds.minX*world.width-2.5,bounds.minY*world.height-2.5,
      (bounds.maxX-bounds.minX)*world.width+5,(bounds.maxY-bounds.minY)*world.height+5);
  }
  let canvas = raw;
  if (needsShadow) {
    canvas = document.createElement('canvas'); canvas.width = pixelWidth; canvas.height = pixelHeight;
    const shaded = canvas.getContext('2d');
    // A blur has no fine detail: make it on a small copy and stretch that underneath.
    // Filtering the full raster of a zoomed-in connector held the GPU for over 100ms.
    const deviation = shadow.blur * ratio;
    const k = deviation >= 4 ? Math.min(.5, 4 / deviation) : 1;
    const smallWidth = Math.max(1, Math.ceil(pixelWidth * k)), smallHeight = Math.max(1, Math.ceil(pixelHeight * k));
    const small = document.createElement('canvas'); small.width = smallWidth; small.height = smallHeight;
    const blurred = small.getContext('2d'), away = smallWidth + 64;
    blurred.shadowColor = `rgba(24,34,43,${shadow.opacity})`;
    // A canvas shadow's deviation is half its blur; a drop-shadow's is the whole of it.
    blurred.shadowBlur = deviation * k * 2;
    blurred.shadowOffsetX = shadow.x * ratio * k + away; blurred.shadowOffsetY = shadow.y * ratio * k;
    blurred.drawImage(raw, -away, 0, smallWidth, smallHeight);
    shaded.imageSmoothingQuality = 'high';
    shaded.drawImage(small, 0, 0, pixelWidth, pixelHeight);
    shaded.drawImage(raw, 0, 0);
    small.width = small.height = 1;
    releaseShadowScratchIdle();
  }
  // Preserve the sampling ratio after integer pixel rounding; otherwise the
  // sprite compresses glyphs and paper proportions at fractional zoom quality.
  return { canvas, width:canvas.width/ratio, height:canvas.height/ratio, left, top };
}

let gpuUsers = 0;
export function acquireGpuSlot() {
  // Depth layers share one GPU worker/context, so a slot no longer means a WebGL
  // context; the cap only bounds renderer instances.
  if (gpuUsers >= 8) return null;
  gpuUsers++;
  let released = false;
  return () => { if (!released) { released = true; gpuUsers--; } };
}

/** World-pixel width and height of an object's full raster bounds. */
export function rasterWorldSize(descriptor, referenceItems, world) {
  const b = descriptorBounds(descriptor, referenceItems, world);
  return { width: Math.max(0, (b.maxX-b.minX)*world.width), height: Math.max(0, (b.maxY-b.minY)*world.height) };
}
