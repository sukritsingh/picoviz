# Feature Spec 03 — Rendering quality (smooth ribbons, stable lighting, clean surfaces)

The first ribbon implementation was scientifically correct but visually rough. This spec
records the three quality defects, their root causes, and the fixes, so the outputs read like
PyMOL/3DMol cartoons using only native WebGL.

## Issue A — blocky ribbons

**Symptom:** ribbons looked low-poly and faceted, not smooth.

**Sources (three compounding):**
1. Only 8 spline subdivisions per residue.
2. A **rectangular** cross-section (4 flat faces) → hard corners read as facets.
3. Flat per-face normals → visible shading discontinuities.

**Fix:** 12 subdivisions/residue and an **elliptical** cross-section (12 sides) with smooth
radial normals (the analytic ellipse gradient). Coil is a round tube; helix/sheet are flat
ellipses (rounded edges). Result: smooth, rounded ribbons with no facets.

## Issue B — flickering/stochastic lighting across trajectory frames

**Symptom:** the same residue appeared dark in one frame and bright in the next; whole ribbon
sections changed shading between adjacent frames, looking glitchy.

**Root cause:** the ribbon's orientation ("up" vector) was derived per residue from
`cross(tangent, carbonyl)` with its sign resolved by flip-smoothing against the previous
residue. In an α-helix the peptide plane rotates ~100°/residue — **past** the 90° flip
threshold — so a tiny per-frame coordinate change toggles a residue's sign, and the flip
**propagates to every downstream residue**. Same geometry, opposite face toward the light →
stochastic dark/light flicker.

**Fix:** build the frame with **rotation-minimizing frames** (RMF, double-reflection method,
Wang et al. 2008). RMF is determined by the curve plus one deterministic seed and introduces no
sign decisions, so a small change in the curve yields a small change in the frames — temporally
stable, no flicker. To keep the PyMOL-like helix spiral, an **unwrapped** peptide-plane twist is
layered on for helix residues only (unwrapping tracks the >90°/residue rotation continuously
instead of flipping); coil/sheet keep the RMF orientation, held continuous across SS boundaries.

*Test:* `tests/js/test_render.mjs` asserts RMF normals are unit and ⟂ to their tangents, and
that perturbing the curve by ~0.02 Å changes every frame by < 0.3 rad (no 180° flips) — the
property that was violated before.

## Issue C — dark / glitchy meshes and surfaces

**Symptom:** gray cartoons rendered near-black; the translucent surface looked glitchy, showing
its own interior facets.

**Root causes:**
1. **Two-sided lighting keyed on `gl_FrontFacing`.** The tube meshes don't guarantee a winding
   convention, so visible faces were often "back-facing" and had their normal flipped *away*
   from the viewer → only ambient light → dark. Saturated spectrum colors hid it (a dark red
   still reads as red); a mid-value gray crushed to near-black.
2. **Single-pass transparency** drew the surface's near and far facets in arbitrary order, so
   the interior showed through.

**Fixes:**
1. Orient the normal by the **view direction** (`if (dot(N,V) < 0) N = -N`) — robust two-sided
   lighting independent of winding. Every visible face is now lit correctly.
2. A **key + fill + ambient** light model so mid-value colors (gray cartoons) read bright while
   spectrum stays vivid.
3. **Two-pass transparency** for surfaces: draw front-culled (far) then back-culled (near) faces
   with depth-write off, so a translucent shell blends back-to-front and reads cleanly. Grid
   resolution raised (`maxdim/96`) for a smoother isosurface.

## Acceptance
Verified by screenshots: (a) smooth spiraling helix ribbons and flat strands with no faceting;
(b) adjacent trajectory frames share consistent, even lighting (no flicker); (c) gray cartoons
render as proper light gray; (d) the menin surface reads as a clean frosted shell over the
spectrum ribbon. All Python + JS tests pass.
