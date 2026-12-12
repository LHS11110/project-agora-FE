# Canvas entry: loading screen held until the view is captured (2026-12-13)

## Symptom

When a canvas opened, most objects in the first view appeared as grey stand-ins
(`loadingProxy` in `SceneViewModel.representation`), then switched one batch at a time
to their real pictures.

## Cause

- With every object drawn on the GPU (`gpuOnly`), an object has no DOM fallback.
- Until its capture arrives (`useWarmCapture.js` → capture host → `gpuObjectStore`), the
  scene draws `loadingProxy`.
- The loading overlay (`CanvasLoadingStatus`) was hidden as soon as the server copy was
  seeded (`hostStatus.editable`).
- At that point no object in view had been captured yet.

## Change

- `src/canvas/gpuObjects/entryCapture.js` counts captures still missing among the objects
  in the viewport (`spatialIndex.query(visibleBounds)`).
- Objects that don't count: those kept as DOM, hidden ones, and those the GPU never
  captures. A refused or failed capture counts as done, because the object falls back
  to its DOM.
- `CanvasPage` keeps the overlay up and the board inert until either:
  - every object in view has its picture; or
  - `ENTRY_MAX_MS` (20 s) has passed.
- The overlay shows progress: "객체를 미리 그리는 중입니다. (done/total)".
- The gate latches, so captures redone later never cover the canvas again.
- Reconnects still show the overlay via `hostStatus.editable`, as before.

## Measurement

| Setup | Value |
|---|---|
| Canvas | `frelog-canvas-2141.json` |
| Viewport | 1800×1100 |
| Renderer | headless Chrome with SwiftShader (capture times are much slower than on a real GPU) |
| Script | `entry.mjs` (scratchpad) |

Method:
1. Poll the overlay every 100 ms.
2. Screenshot the moment it disappears.
3. Screenshot again 30 s later, once everything is captured.
4. Compare the two screenshots: the share of pixels that differ by more than 30 in total
   RGB is the share of the view still showing stand-ins at open.

| Build | Overlay gone at | Pixels differing from settled view |
|---|---|---|
| before (move-groups) | 5.4 s | 4.70 % |
| after | 19.0 s | 0.00 % |

Progress seen on the overlay (after): 0/38 at 4.5 s; then 0/32 once the saved camera was
restored, 5/32 at 10.4 s, 30/32 at 12.2 s, and 32/32 at 19.0 s, when it opened (below the
20 s cap).
