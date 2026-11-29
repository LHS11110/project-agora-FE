// Chrome keeps a `will-change: transform` layer at the raster scale it was promoted
// with and never lowers it while only the transform changes. The camera scales the
// DOM world layers, so after zooming out from 100% to 10% Chrome still rasterizes the
// visible area at 100%: 10x the viewport on each axis, ~100x its tile memory. Past the
// GPU tile budget the compositor drops tiles everywhere on the page, which showed as
// blank objects, a broken grid/axis and garbled toolbars and panels at minimum zoom.
//
// Re-rasterizing is forced by removing the hint for a couple of frames. Zooming out is
// corrected during the gesture (each halving), because that is what exhausts memory;
// zooming in only on settle, where a sharper raster is worth one repaint.
export const RASTER_SHRINK_LIMIT = 0.5;
export const RASTER_SETTLE_TOLERANCE = 1.25;

export function needsLayerReraster(rasterScale, scale, settled) {
  if (!(rasterScale > 0) || !(scale > 0) || !Number.isFinite(rasterScale) || !Number.isFinite(scale)) return false;
  const ratio = scale / rasterScale;
  if (ratio <= RASTER_SHRINK_LIMIT) return true;
  return Boolean(settled) && (ratio < 1 / RASTER_SETTLE_TOLERANCE || ratio > RASTER_SETTLE_TOLERANCE);
}
