# Real canvas: camera churn and shared multi-object moves (2026-12-13)

Canvas: an exported private canvas (`frelog-canvas-2141.json`, not committed): 678 items,
26 locked frames, 346 markdown texts, 263 styled shapes, 25 connectors, 17 embedded images.
It was loaded into a scratch harness with a mock API and a mock broker. The broker relays only
`cursor`, `laser` and `editor_presence`, like Wall `room.ex`, and drops a resent
`canvas_ops` with the same `client_id:request_count`.

Environment: headless Chromium on SwiftShader (no GPU on this host; the harness reports it as
hardware so WebGL is used). **Frame rate and long-task times are not meaningful here.** Baseline
runs varied 11.5–12.8 fps and 1.1–3.9 s of long tasks with identical inputs. The comparisons
below use only structural counts: render layers, layer instances created, and DOM objects in view.

Builds: `dist-before` = HEAD 9138ebd, `dist-after` = this working tree.

## 1. Camera: objects coming into view were DOM

Zoom sequence: 24 steps out, 30 in, then 4 × (6 out, 6 in), Ctrl+wheel at 30 ms per step.
`timeline.mjs` records every animation frame.

| opened, then idle for | build  | DOM objects in view (max) | render layers (max) | layer instances created | layer-set changes |
|-----------------------|--------|---------------------------|---------------------|-------------------------|-------------------|
| 12 s                  | before | 276–285                   | 6                   | 13–15                   | 16–18             |
| 12 s                  | after  | 269–281                   | 6                   | 8–10                    | 6–12              |
| 40 s                  | before | 229 (3 runs)              | 6                   | 9                       | 5–7               |
| 40 s                  | after  | 50                        | 3                   | 3                       | 4                 |

Causes:

- Objects are captured for the GPU only from their DOM, and only objects mounted in view had DOM
  (`useGpuObjects.js` tick: `scene.querySelectorAll('.canvas-object[data-item-id]')`, after
  `STABLE_MS` 700 + `QUIET_MS` 1200 ms of stillness). Everything that entered the view during
  a zoom or pan was mounted as DOM mid-gesture: up to 285 elements.
- While DOM, those objects are obstacles in `groupByOverlap` (`depthRenderGroups.js`). Vectors
  above them move to new groups, so `CanvasPage.jsx` mounts a new `VectorLayer` that starts
  blank (canvas2d, then GPU). When the objects leave view the group goes away again. This
  showed as 13–15 layer instances and up to 18 layer-set changes in one zoom sequence: the
  flicker and the objects that "jump".
- Objects at the edge of a zoomed view never stayed in view long enough to be captured. Example:
  two texts at depth 278/281 ("57% (창작 43%)", "23분 15초") brought a 1-vector layer back on
  every small zoom-out.

Fix: `src/canvas/gpuObjects/useWarmCapture.js`. Once the in-view capture has finished and the
user has been idle for 1.2 s, objects out of view are mounted 48 at a time, nearest first, in a
hidden `canvas-capture-host` (opacity 0, `inert`, no pointer events, never moved by the camera),
and captured there. The store gets them in phase `gpu` directly (`gpuObjectStore.set(...,
{ offscreen: true })`): no DOM copy is on screen waiting to hand over, so the 5 s confirmation
timeout does not apply. Selected, edited and deliberately-DOM objects (`sceneDomIds`) are never
mounted there. An object whose batch could not capture it waits 5 minutes, or until it changes.

Warm-up on this canvas under SwiftShader (`warm-progress.mjs`): the in-view capture finishes at
about 15 s (it did before too), and the rest of the canvas is captured by about 36 s. The 12 s
row is before warm-up starts, which is why it barely changes.

The 50 DOM objects left at 40 s are mostly styled texts whose fonts cannot be embedded in this
offline harness. Their in-view copies stay DOM in both builds.

Tried and dropped: keeping emptied render groups mounted for 5 s. Empty layers were then
present in most frames, and with up to 16 of them during capture it cost more than it saved.

## 2. Moving several objects

Before:

| restriction | where (HEAD) |
|---|---|
| A press on an object that was not selected only selected it; dragging needed a second press | `useCanvasObjectInteractions.js:114` |
| One locked or unwritable member of a selected frame aborted the whole move | `useCanvasObjectInteractions.js:126` |
| Other people saw a move of more than 12 objects jump instead of animate | `RemoteMoveAnimator.js:2,8` `REMOTE_MOVE_LIMIT` |
| Nothing was shared until release: the broker relays only cursor/laser/presence, and `CanvasBrokerPeers` sent nothing else | `CanvasBrokerPeers.js:48,58,66` |

After: a press on an unselected object selects it and starts moving it after 3 px. Objects
that may not move (locked or unwritable) stay where they are while the rest moves, with the
existing lock toast. A locked frame no longer carries its members. The 12-object limit is
removed.

## 3. Real-time move sharing, minimal payload

The preview rides on the cursor message that already goes out at 30 Hz during a drag, as a
field `m` (`src/canvas/sync/liveMove.js`):

```
{ s: 7, i: [ids…], a: [x, y], d: [dx, dy] }   first message of drag 7
{ s: 7, d: [dx, dy] }                         every later one: about 25 bytes
{ s: 7, d: [dx, dy], e: 1 }                   release (sent at once)
{ s: 7, d: [0, 0], e: 1, c: 1 }               cancelled
```

- The ids go once, in chunks of 1000 (under the broker's 64 KiB relay limit), and again every
  2 s for anyone who joined during the drag. After that, a message carries two numbers in world
  pixels to 0.1 px.
- A viewer positions the first id at `a + d` and moves the rest with it, measured from its own
  server copy. The release commits a translate, and that preview then has nothing left to
  show, whichever of the relay and the commit (separate sockets) arrives first. Objects already
  shown moving are left out of `RemoteMoveAnimator` on commit, so they do not slide in again
  from where they started.
- Reports are eased (60% a frame); the first and the release are shown exactly.
- A peer that may not see every moving object (`canPeerAccessItem`) gets the cursor without `m`.
- Nothing changes on the server or the broker. The preview is never submitted.

Two users, `multidrag.mjs` / `multidrag2.mjs`:

| scenario | before | after |
|---|---|---|
| 1 object, 20 pointer steps | B saw nothing until drop | B followed (849 → 918 → 975 → 1032 → 1049 committed); 33 cursor messages, 2,773 B total including cursor fields |
| marquee of a whole slide (locked frame + 28 objects) | (no live view) | B shows all 28 moving; locked frame stays; one translate op committed; A = B after drop; largest message 1,225 B (the id list) |
| press-drag on an unselected object | selected only | moved |

On this host, B renders at about 6 fps (two software-rendered pages), so B's mid-drag samples
lag behind. The final state matched in every run.

Harness note: before the mock broker deduplicated resent requests, a page slow enough to resend
its flight after 1 s (`ServerCanvasSession.js` tick) got its move applied twice by the mock.
The real broker deduplicates by request count; this was not an app defect.

## Tests

`node --test tests/*.test.js`: 715 pass. New: `tests/liveMove.test.js` (payload size,
chunking, release/cancel, late join, absolute positioning, commit hand-over, peer filtering),
`tests/warmCapture.test.js`. Updated: `tests/remoteMoveAnimator.test.js` (500 objects animate).

## 4. GPU-only drawing

Requested next: objects drawn only by WebGPU/WebGL. Build `dist-gpu` (this working tree).

Rule (`SceneViewModel.update(..., only)`, `CanvasPage.jsx` `paintIds` / `handoverIds`):

- Every object is drawn by the GPU: vectors and images as before, everything else from its
  capture. Captures are taken only in the hidden capture host (`useWarmCapture.js`, nearest to
  the middle of the view first), never from the visible scene.
- Until an object's first capture arrives, the GPU draws a stand-in (`loadingProxy`): its words
  in plain text with the object's alignment, weight and font (`plainTextRaster.js` now takes
  `__textAlign`/`__fontWeight`/`__fontFamily`), a frame's outline, or the overview card.
- An object that changed keeps its last capture on screen, stretched to its new size, until it
  is captured again (`gpuObjectStore.keepStale`, `peek`, `stale`). Edits and resizes no longer
  bring back DOM.
- Selected (up to 64) and pressable objects get an invisible DOM shell (`.gpu-shell`,
  `GpuShellContext`): transparent content, with selection outline, handles and controls still
  working. Shells are never captured and never split render groups.
- The DOM is what shows only for what the GPU cannot draw: an object being edited (and after
  that, until its new capture is on screen), live content (video, running runtimes), a playing
  animation, a labelled connector, and an object whose capture failed. A failure is a real
  capture failure (`gpuObjectStore.failed`), not a timeout. A batch that fails is retried one
  object at a time, so one font that will not embed fails only its own object.
- Frames are now captured too (`canUseGpuObject`). Their border and caption hit testing was
  already on the GPU side (`vectorHitTest.js`).
- Presentation mode (`portfolioViewing`) and a lost or missing GPU still use the DOM, as before.

| | before (HEAD) | GPU-only |
|---|---|---|
| visible DOM objects, 1 s → 45 s after opening | 155 → 12 (frames, styled texts) | 0 at every sample |
| zoomed out, whole canvas in view, 40 s after opening | 166 DOM objects | 0 |
| zoom sequence, opened 12 s before: render layers created / layer-set changes | 13–15 / 16–18 | 1 / 0 |
| zoom sequence, opened 40 s before | 9 / 5–7 | 1 / 0 |
| capture of the whole canvas (SwiftShader) | about 36 s (section 1) | about 30 s |

Checked in GPU-only (`gpu-interact.mjs`, `multidrag2.mjs`): selecting gives one shell with 8
handles and no visible DOM. A bottom-left resize changes x and width, and the picture follows
(242 → 202). Editing shows the text's DOM while typing and the GPU picture with the new text 3 s
after leaving it. Live multi-object drag, the locked frame and press-drag behave as in section 3.

Cost moved from DOM to GPU rasterization. Zoomed out at once to the whole canvas under
SwiftShader, objects never drawn before took up to about 15 s to rasterize; at 4 s about 60 of
677 were still missing. Before, those objects were mounted as DOM instead. With a hardware GPU
this should be much shorter; not measured here.
