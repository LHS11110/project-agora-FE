# Connectors drawn as direct lines instead of their route (2026-12-14)

## Symptom

On canvas 2141 (26 slide frames in rows of five, 25 connectors linking them in
reading order), the five connectors that wrap from the end of one row to the
start of the next were drawn as straight diagonals across the slides. The route
the app computes for them, and uses for hit testing and the spatial index, goes
around through the gap between the rows. The direct line stayed until the page
was reloaded, so connectors that came into view from off screen often showed it.

## Cause

`rasterObjectCache.rasterDescriptor` keyed a connector's raster on the route of
the original item. `rasterizeObject` then drew a copy (`descriptor.local`) and
routed that copy again in `drawVectorItems`, `objectBounds` and `connectorExtent`.

- Routes are shared between copies by `routeSignature`. The copy holds only the
  raster fields, without `label`, `labelMode` or `frameLinkPriority`, so its
  signature differed and it routed on its own.
- A long A* route does not finish within the 4 ms per-task budget. Until it
  finishes, it returns the provisional direct curve and keeps refining in the
  background.
- The original's route finished first, which changed the key and triggered a
  re-raster. That re-raster drew the copy's route, which was still provisional.
  When the copy's route finished later, the key (still built from the original)
  did not change, so the connector was never drawn again.

## Fix

The descriptor keeps the geometry its key was made from (`descriptor.geometry`).
Bounds (`connectorGeometryBounds`), clipping and drawing all use that geometry
(`drawVectorItems(..., geometries)`). A connector is now redrawn exactly when its
route changes. It also no longer routes a second time per raster.

## Measurement

Run headless (SwiftShader) against the mocked API with the exported canvas,
connectors recoloured red, 5 s after each step. Pixels were sampled where the
computed route crosses a screen column and where the direct line does.

| step | before: on route / direct | after: on route / direct |
|---|---|---|
| zoomed out over the deck (5 long connectors) | 0 / 5 | 5 / 0 |
| fresh visit at 100 %, wheel-pan down one row (1) | 0 / 0 (diagonal provisional curve) | 1 / 0 |
| pan down a second row (1) | 0 / 0 | 1 / 0 |
| pan back up (1) | 0 / 0 | 1 / 0 |

Before the fix, the 100 % rows showed a diagonal across the gap and both frames.
That is the provisional curve between the attachment points, so it hit neither
probe. After the fix, the connector runs horizontally through the gap.

Unit tests: `tests/connectorRasterRoute.test.js`.
