/** Device capability and platform quirks used to keep Android/tablet rendering
 * transparent and responsive without changing desktop behavior. */

export function isAndroidPlatform(nav = globalThis.navigator) {
  if (!nav) return false;
  if (nav.userAgentData?.platform === 'Android') return true;
  return /\bAndroid\b/i.test(String(nav.userAgent || ''));
}

/** Android Chrome's low-latency SurfaceFlinger overlay drops alpha on
 * `desynchronized: true` transparent 2D canvases, rendering them solid black. */
export function allowDesynchronized2d(nav = globalThis.navigator) {
  return !isAndroidPlatform(nav);
}

/** Tablets, phones, and low-memory touch devices need smaller capture slices
 * and gentler background scheduling so main-thread idle headroom stays healthy. */
export function isConstrainedDevice(nav = globalThis.navigator, win = globalThis.window) {
  if (isAndroidPlatform(nav)) return true;
  if (nav?.userAgentData?.mobile === true) return true;
  if (/iPhone|iPad|iPod|Mobile|Tablet/i.test(String(nav?.userAgent || ''))) return true;
  if (Number.isFinite(nav?.deviceMemory) && nav.deviceMemory > 0 && nav.deviceMemory <= 4) return true;
  try {
    if (win?.matchMedia?.('(pointer: coarse)')?.matches) return true;
  } catch { /* ignore media query failures in non-browser runtimes */ }
  return false;
}

/** Verifies that drawing a cleared transparent GPU bitmap over white keeps the
 * white background intact instead of compositing as opaque black (0, 0, 0). */
export function isTransparentBitmap(bitmap, createCanvas) {
  if (!bitmap || typeof createCanvas !== 'function') return true;
  let probe = null;
  try {
    probe = createCanvas(4, 4);
    const ctx = probe?.getContext?.('2d', { willReadFrequently: true });
    if (!ctx || typeof ctx.getImageData !== 'function') return true;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 4, 4);
    ctx.drawImage(bitmap, 0, 0, 4, 4);
    const data = ctx.getImageData(1, 1, 1, 1)?.data;
    if (!data || data.length < 4) return true;
    return data[0] >= 240 && data[1] >= 240 && data[2] >= 240 && data[3] >= 250;
  } catch {
    return true;
  } finally {
    if (probe) { probe.width = 1; probe.height = 1; }
  }
}

/** Verifies `bitmaprenderer` preserves transparency on a disposable 4x4 canvas
 * before binding the real GPU presentation canvas. Always closes `bitmap`. */
export function verifyBitmapRendererAlpha(bitmap, doc = globalThis.document) {
  if (!bitmap) return true;
  if (typeof doc?.createElement !== 'function') {
    try { bitmap.close?.(); } catch { /* ignore */ }
    return true;
  }
  let target = null;
  try {
    target = doc.createElement('canvas');
    target.width = 4;
    target.height = 4;
    const brc = target.getContext?.('bitmaprenderer', { alpha: true });
    if (!brc || typeof brc.transferFromImageBitmap !== 'function') {
      try { bitmap.close?.(); } catch { /* ignore */ }
      return true;
    }
    brc.transferFromImageBitmap(bitmap);
    return isTransparentBitmap(target, (w, h) => {
      const c = doc.createElement('canvas');
      c.width = w;
      c.height = h;
      return c;
    });
  } catch {
    try { bitmap.close?.(); } catch { /* ignore */ }
    return true;
  } finally {
    if (target) { target.width = 1; target.height = 1; }
  }
}
