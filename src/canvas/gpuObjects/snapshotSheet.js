import { isConstrainedDevice } from '../deviceProfile.js';

// Objects captured together share one SVG picture. Painting it costs about the same
// for one object as for all of them, so it is painted once per scale and each
// object's raster is cut from that sheet.
const MAX_SHEETS = 4, MAX_PIXELS = 6_000_000, CONSTRAINED_MAX_PIXELS = 900_000, MAX_SIDE = 8192, IDLE_MS = 3000;
const sheets = new Map();
let timer = null;

function release(image) {
  const sheet = sheets.get(image);
  if (!sheet) return;
  sheet.canvas.width = sheet.canvas.height = 1;
  sheets.delete(image);
}

/** The whole picture painted at `ratio`, or null if it must be painted directly. */
function sheetFor(image, ratio) {
  const existing = sheets.get(image);
  if (existing?.ratio === ratio) { sheets.delete(image); sheets.set(image, existing); return existing.canvas; }
  const width = Math.ceil(image.width * ratio), height = Math.ceil(image.height * ratio);
  const pixelLimit = isConstrainedDevice() ? CONSTRAINED_MAX_PIXELS : MAX_PIXELS;
  if (width * height > pixelLimit || Math.max(width, height) > MAX_SIDE) return null;
  release(image);
  while (sheets.size >= MAX_SHEETS) release(sheets.keys().next().value);
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(image, 0, 0, image.width * ratio, image.height * ratio);
  sheets.set(image, { canvas, ratio });
  clearTimeout(timer);
  timer = setTimeout(() => { for (const key of [...sheets.keys()]) release(key); }, IDLE_MS);
  timer?.unref?.();
  return canvas;
}

/** Paint a captured object on a context whose unit is one world pixel and whose
 * origin is the object's top left corner. */
export function drawSnapshot(context, snapshot, ratio, whole, targetWidth = snapshot.width, targetHeight = snapshot.height) {
  const { image, top = 0, pad } = snapshot, width = snapshot.width + pad * 2, height = snapshot.height + pad * 2;
  const scaled = Math.abs(targetWidth - snapshot.width) > 0.5 || Math.abs(targetHeight - snapshot.height) > 0.5;
  if (scaled && snapshot.width > 0 && snapshot.height > 0) {
    const sx = targetWidth / snapshot.width, sy = targetHeight / snapshot.height;
    context.drawImage(image, 0, top, width, height, -pad * sx, -pad * sy, width * sx, height * sy);
    return;
  }
  const shared = image.height > height * 1.5;
  // A sheet is copied pixel for pixel, never resampled.
  const sheet = whole && shared && Number.isInteger(top * ratio) ? sheetFor(image, ratio) : null;
  if (!sheet) { context.drawImage(image, 0, top, width, height, -pad, -pad, width, height); return; }
  const { width: w, height: h } = context.canvas, sw = Math.min(w, sheet.width), sh = Math.min(h, Math.ceil(height * ratio));
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.drawImage(sheet, 0, top * ratio, sw, sh, 0, 0, sw, sh);
  context.restore();
}
