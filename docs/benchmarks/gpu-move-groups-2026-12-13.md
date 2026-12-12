# GPU move groups: large shared moves and GPU-played animations (2026-12-13)

Environment: headless Chromium on SwiftShader (no GPU on this host; the harness reports it as
hardware). **Frame times here are software-rendering times, not what a GPU gives.** The tables
compare main-thread script time (CDP `ScriptDuration`), what is mounted as DOM, and what is sent.

Builds: `dist-gpu` = HEAD 297b3bf, `dist-move` = this working tree.
Harness: two pages (A drags, B watches) on a mock API and a mock broker that relays like Wall.

## 1. Moving many objects: cost per drag step

`stress.mjs`: N synthetic shapes; A marquee-selects them all and drags 20–30 steps.

| N (selected)      | build  | A script, drag | B script, drag | A script, commit | B script, commit | live bytes (largest message) |
|-------------------|--------|-----------------|----------------|------------------|------------------|------------------------------|
| 2 000             | before | —               | 2 218 ms       | —                | —                | —                            |
| 10 000            | before | 1 774–2 526 ms  | 10 340–30 625 ms | (in drag)      | (in drag)        | ids in every chunk           |
| 10 000            | after  | 204 ms          | 49 ms          | 486 ms           | 197 ms           | 147 765 (ids sent once)      |
| 50 000 (46 052)   | after  | 302 ms          | 39 ms          | 2 886 ms         | 855 ms           | 3 463 (155)                  |
| 100 000 (92 020)  | after  | 456 ms          | 45 ms          | 6 092 ms         | 1 886 ms         | 3 165 (155)                  |

Before, more than 10 000 selected objects could not be moved at all (see cause 3).
A's drag column includes one-time work at drag start (lock and permission checks, guides,
selection box) and one full manifest export the script itself makes; B's is flat.

Causes found (before):

1. **B re-uploaded every instance on every step.** Each relayed step became item operations;
   the layer saw changed items and re-prepared them. Profile: `bufferSubData` 33 s on B at N=10 000.
2. **A recomputed warm-capture candidates over all items on every render**
   (`pickWarmBatch` 1.2 s at N=10 000).
3. **A translate carries at most 10 000 ids** (`validateTranslation` in the client, the same
   limit in the C++ broker, `ITEM_TRANSLATION_INVALID`). A larger move was refused at drag start.
   `previewObjectMove` also re-validated every id on every step.

What changed:

- **Move groups** (`wgpu/moveGroups.js`). The renderer has 64 groups, each a uniform `vec4`:
  offset, scale and opacity. An object names its group in tint bits 24..29 (ink meshes: in their
  batch count). Moving N objects writes one uniform per frame. A group's offset is
  `target − anchor at the last scene sync`, so a commit needs no handoff: after the next sync
  the offset is 0.
- **Live moves as vectors.** Selections above 10 000 send their bounds and count once and then
  only the offset (`b`, `n`, `d`). Receivers draw a box and an arrow (`MoveVectorOverlay`), not
  every object. Smaller selections send their ids once and move them through a group on B.
- **Commit split** into 10 000-id translates (`splitTranslation`). Ids are validated once at
  drag start; each step checks only dx/dy.
- **Fast path for translated records.** A record whose item changed only x/y has its
  descriptor shifted in the same frame instead of being re-prepared.
- **Warm candidates** kept incrementally from item deltas (`WarmCandidates`).
- **Selections above 300** get a selection box instead of one outline per object.

Drop check (`flash.mjs`, 40 shapes, pixel sampling at the old place after release):
A `000000000000`, B `000000000000`. Nothing is drawn back at the old place.

## 2. Animations and presentations: DOM → GPU

Before, a playing animation forced the object to DOM (WAAPI on the element), and
presentations used no GPU objects at all (`gpuActive = !portfolioViewing`).

Now an animation the GPU can draw (fade, slide-up, slide-left, zoom, pulse, float) is a posed
group: each frame sets its offset, scale and opacity (`portfolio/gpuAnimation.js`), mirroring
the WAAPI keyframes, easing, delay (`fill: backwards`) and loop. Captured objects (markdown
text, notes, …) are captured at rest, because the capture host has no animation context.
Entrances that have not played yet are one group at opacity 0.

Real canvas, presentation of frame `02f471ed…` (35 waiting entrances), Space to play a step
(`present.mjs`):

| build  | DOM objects in view | waiting entrances                | while playing the step          | step script |
|--------|---------------------|----------------------------------|---------------------------------|-------------|
| before | 44                  | 35 DOM elements, hidden          | 21 WAAPI animations             | 500 ms      |
| after  | 0                   | 1 GPU group (opacity 0)          | 15 GPU groups, 21 objects       | 369–433 ms  |

Screenshots before and after the step match the DOM version, except for text anti-aliasing.
One step used 15 groups: each delay or duration setting is its own group, which is why the
renderer has 64 groups and not 16.

## Still DOM, and limits

- Editing UI: the edited object, selection shells (up to 300) and handles; live content
  (video, running runtimes); objects whose capture failed.
- Spin (groups have no rotation); objects revealed by their animation (their resting capture
  is the hidden one); zoom or pulse on a stroke (meshes take offset and opacity only);
  labeled connectors (rich-content label; none on the measured canvas).
- A commit at drop is O(N) once: item snapshots, undo history and the spatial index
  (about 3 s at 50 000 objects here, 6 s at 100 000). The live move itself does not grow with N.
- One commit holds at most 16 MiB of queued operations, about a few hundred thousand ids.
- Loading millions of objects is limited by the page model (SceneViewModel and React are O(N)).
- A loose connector (one end moving) is hidden while more than 2 000 objects are dragged.
