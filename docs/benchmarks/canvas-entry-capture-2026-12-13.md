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

## Follow-up (2026-12-14): no stand-ins after entry either

### Remaining causes

1. **The gate covered the viewport only.** The rest of the canvas was still being
   captured when the overlay lifted. Zooming out or panning showed stand-ins
   (`loadingProxy`, or `overviewProxy` for uncaptured objects) for tens of seconds.
2. **Capture paused while the camera moved, and a batch waited for its slowest
   object.** `useWarmCapture` mounted the next batch only after every object of the
   current one was captured or 12 s had passed.
3. **Nothing was kept between visits.** Every visit captured all objects again.
4. **New objects showed a stand-in until captured,** for example one added by
   another user.

### Changes

- `gpuObjects/captureCache.js` keeps each capture batch's SVG markup in IndexedDB.
  - Records are keyed by scope: build (`__AGORA_BUILD__`), canvas, theme, locale,
    world size and permission.
  - Each object record keeps its content key: `objectContentView`, with keys sorted
    and position left out.
  - Only objects drawn from themselves alone are kept (text, note, shape, frame,
    table, code, plain link). Runtime objects and remote media are not.
  - At most 120 MB is kept; the least recently used batches go first.
  - Explicit sign-out forgets everything.
- On a visit, captures whose content still matches are restored in one store write
  (`setMany`), straight to the GPU phase.
- The entry gate waits for every drawn, capturable object (`entryTargets`).
  - With more than 1500 such objects, it waits for the viewport only.
  - It gives up after 60 s.
  - Items the board never draws (portfolio settings) are left out.
- While the overlay is up, warm capture runs eager: batches of 64, polled every 150 ms.
- Stragglers time out one by one, and the host is refilled once only stragglers remain.
- After entry, an object in view with no capture at all shows its DOM until its new
  capture is presented (`waitingForCapture`).
  - At most 24 at a time.
  - Never added while the camera moves.
- A theme, locale or permission change clears every capture, so it runs the entry
  gate again.
- `SceneViewModel` marks stand-in representations (`result.standIn`).
  `.canvas-stage.__agoraDiagnostics` exposes the scene, the store and the waiting set
  for measurement.
- The store holds up to 4000 entries / 192 MB of markup (was 1000 / 64 MB).

### Measurement

Same canvas and viewport as above. Scripts: `standins.mjs` and `remote.mjs` (scratchpad).

A stand-in is counted as a scene representation marked `standIn`. The scene holds 279
objects at the opening view and 677 when zoomed out to the whole canvas.

| | before | after |
|---|---|---|
| first visit: overlay lifts | 14.8 s | 21.8 s |
| captured at that moment | 95 of 372 | 372 of 372 |
| stand-ins at open | 60 | 0 |
| stand-ins zoomed out, then +2 s | 277, 277 | 0, 0 |
| second visit (reload): overlay lifts | 15.2 s | 1.8 s (all restored) |
| second visit: stand-ins at open / zoomed out | 60 / 277 | 0 / 0 |

Remote object: B adds a note while A views the whole canvas.

| build | A's states for the note |
|---|---|
| before | stand-in from 0.29 s until its capture |
| after | DOM from 0.23 s, then its capture, presented in place (`dom:both` at 7.9 s); never a stand-in |

Untested in the browser: switching theme or locale after entry, which re-runs the gate.
