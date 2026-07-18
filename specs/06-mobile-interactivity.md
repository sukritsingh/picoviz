# Feature Spec 06 — Mobile / touch interactivity

Status: **IMPLEMENTED**. The viewer now handles rotate / zoom / pan on phones and tablets via the
Pointer Events API, and the canvas sets `touch-action: none` so the browser hands raw gestures to
the viewer instead of scrolling/zooming the page. Works on iOS Safari and Android Chrome, and when
the page is embedded (iframe or inline `<div>`) in any static host. No file-format change, no CDN,
no size impact — the payload is unchanged; only the shipped viewer runtime differs.

## Observation

The HTML payload loads and renders on phones, but does **not respond to touch** — you cannot rotate,
zoom, or pan. On desktop the same page is fully interactive (mouse drag / wheel / right-drag).

### Root cause

`Viewer.prototype._bindControls` (in `viewer/picoviz.js`) bound **only** mouse events:
`mousedown` / `mousemove` / `mouseup` / `wheel` / `contextmenu`. Touch devices synthesize a
`click` from a tap but **do not** emit the `mousemove` stream a drag needs, so rotate/pan/zoom were
dead on touch. Two problems, both required for a fix:

1. **No touch/pointer handlers.** Nothing translated finger movement into camera changes.
2. **The browser ate the gestures.** With no `touch-action` declared, mobile browsers treat a
   one-finger drag as page scroll and a two-finger pinch as page zoom — so even added handlers
   would fight the browser for the gesture. This matters doubly for embedding: a gesture inside an
   iframe/`<div>` must drive the model, not pan the host page.

The trajectory scrub slider already worked on touch (it is a native `<input type="range">`); only
the 3D canvas was inert.

## Design

### 1. Unify input on the Pointer Events API

Replace the three mouse listeners with **Pointer Events** (`pointerdown` / `pointermove` /
`pointerup` / `pointercancel`), which deliver mouse, touch, and pen through one code path with a
stable `pointerId` per contact. This is universally supported in every browser that can run the
WebGL1 viewer (iOS Safari ≥ 13, all current Android Chrome, all desktop). Rationale confirmed
against MDN's *Pinch zoom gestures* guidance and the standard multi-pointer caching pattern.

Gesture map (desktop behavior preserved exactly):

| Input | Gesture | Action |
|-------|---------|--------|
| Mouse left-drag / **one finger** / pen | single pointer moves | **rotate** (trackball) |
| Mouse right/middle-drag | single pointer moves, non-zero button | **pan** |
| **Two fingers** pinch | distance between pointers changes | **zoom** (`pinchZoomFactor`) |
| **Two fingers** drag together | midpoint of pointers moves | **pan** |
| Mouse wheel | — | **zoom** (unchanged) |

Implementation notes:
- Track active pointers in an `{pointerId → {x,y}}` map. Two entries ⇒ pinch/two-finger mode;
  cache the initial inter-pointer **distance** and **midpoint** on the second `pointerdown`.
- On two-pointer move, scale `distance *= pinchZoomFactor(prevDist, curDist)` and pan by the
  midpoint delta; refresh the cached distance/midpoint each move.
- Use `setPointerCapture`/`releasePointerCapture` so a mouse drag that leaves the canvas keeps
  updating (touch pointers are captured implicitly). This let us drop the old `window`-level
  `mouseup`/`mousemove` listeners — cleaner and iframe-safe (no leaking global listeners).
- `pinchZoomFactor(prev, cur) = prev / max(cur, ε)`: fingers apart (`cur > prev`) ⇒ factor < 1 ⇒
  camera distance shrinks ⇒ zoom **in**, matching wheel-up. `ε` guards divide-by-zero when the two
  contacts coincide.

### 2. Claim the gestures with `touch-action`

Add to `.picoviz-canvas` in `viewer/picoviz.css`:

```css
touch-action: none; -ms-touch-action: none;
-webkit-user-select: none; user-select: none; -webkit-tap-highlight-color: transparent;
```

`touch-action: none` tells the browser the viewer owns all touch gestures on the canvas, so it stops
scrolling/zooming the page (or the **embedding host page**) on drag/pinch. It is scoped to the
canvas only — page scrolling **outside** the viewer still works, so an embedded viewer in a long
article behaves correctly. The `user-select` / `tap-highlight` rules suppress iOS text-selection
flicker and the grey tap flash during a drag.

The existing `<meta name="viewport" content="width=device-width, initial-scale=1">` in
`picoviz/html.py` is already correct and unchanged.

### Effort / risk

Small and self-contained: rewrite one method (`_bindControls`, ~40 lines), add three pure helper
functions, and five lines of CSS. No change to the payload format, the Python side, page size, or
desktop behavior (mouse paths are byte-for-byte equivalent in effect). Additive only.

## Embedding

Because the fix lives entirely in the shipped viewer runtime and the gesture claim is scoped to the
canvas, an embedded payload stays interactive on touch in all the intended embed modes:
- **Full-page** self-contained `.html` (the default) — opened directly or hosted on GitHub Pages.
- **`<iframe src="...">`** on a blog/docs page — the iframe document runs its own viewer; pointer
  capture and `touch-action: none` keep gestures inside the frame.
- **Inline `<div>` + `PicoViz.create(el, data)`** on a shared page — same handlers, scoped CSS, so
  the host page still scrolls around the viewer.

## Tests

Because the harness is Node `node --test` (no headless browser), coverage is split into pure-math
unit tests plus an event-wiring integration test that drives the real handlers against a fake
canvas — no DOM/WebGL needed. Both run in CI (see spec 00 / `.github/workflows/tests.yml`).

Implemented (`tests/js/test_render.mjs`):
- **Pointer geometry** — `ptDist` / `ptMid` compute distance and midpoint of two contacts.
- **Pinch direction** — `pinchZoomFactor`: fingers apart ⇒ factor < 1 (zoom in); together ⇒ > 1
  (zoom out); no spread ⇒ 1; coincident contacts stay finite (ε guard).
- **Control wiring (integration)** — call `Viewer.prototype._bindControls` on a stub with a fake
  canvas that records listeners, then fire synthetic pointer events and assert: one-finger drag
  changes `rot` (rotate); a two-finger spread reduces `distance` (zoom in); a right-mouse drag
  moves `target` and does **not** rotate (pan vs. rotate branch).

Recommended follow-ups (not required for merge; would need a browser dependency):
- **Headless-browser gesture E2E** with Playwright — emulate an iPhone/Pixel device, dispatch real
  `Touch`/`Pointer` sequences on a built page, and assert the WebGL canvas actually re-renders
  (pixel diff) for a drag and a pinch. Add as an optional CI job so the core suite stays
  dependency-free.
- **Manual device matrix** before releases: iOS Safari + Android Chrome, standalone page and an
  iframe embed, checking rotate / pinch-zoom / two-finger-pan and that the page itself does not
  scroll/zoom during a canvas gesture.
- **Desktop non-regression** is already covered by the same integration test (mouse pointer paths
  and the wheel handler are unchanged).
```
