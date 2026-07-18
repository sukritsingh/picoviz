# Feature Spec 04 — PyMOL/3DMol-style sticks

Status: **IMPLEMENTED** (the LOW-effort capsule approach). A joint/cap sphere is added at every
stick atom via `stickJointSpheres`, exempted from the hydrogen 1/3 rule via the `joint` tag, and
cylinder facets are configurable (default 12, `--quality`). The GPU cylinder-impostor alternative
remains unimplemented (not needed).

## Problem

The current `stick`/`licorice` rendering builds an 8-sided triangulated cylinder for each bond
half (atom→midpoint, midpoint→atom, split-colored). It has **no end caps and no atom spheres**,
so:
- Bond ends and tube openings look **hollow**.
- At atoms where several bonds meet, the half-cylinders don't blend → visible gaps/facets at
  junctions.

## How PyMOL / 3DMol.js do it

Both render sticks as **cylinders plus a sphere at each atom whose radius equals the stick
radius**. The atom spheres:
- fill the junction where multiple cylinders meet (smooth, rounded joints),
- cap terminal bond ends (rounded, not hollow),
giving the familiar "capsule" stick look. (3DMol's `Cylinder` also supports explicit end caps;
PyMOL uses the sphere-at-atom approach.)

## Proposed fix (LOW effort — recommended)

Reuse PicoViz's existing **impostor sphere** pipeline (already ray-traced, high quality):

1. In `_buildStatic`, for `stick`/`licorice` reps, add an impostor sphere at **every** stick
   atom with `radius = stick radius` (not just lone atoms as today). This produces rounded
   capsule joints and end caps — the PyMOL look — with no new shader code.
2. **Exclude these stick-joint spheres from the hydrogen 1/3-size rule** (Spec 01/§req-1): joint
   spheres must match the cylinder radius, so tag them (e.g. `{joint:true}`) and skip the H
   scaling for tagged spheres. (Sphere/point/ball+stick reps keep the H scaling.)
3. Optionally raise the cylinder facet count 8 → 12 for smoother thick sticks (client-side only,
   **no file-size cost** — see Spec 05).

Estimated change: ~10–15 lines in `_buildStatic` (+ a `joint` flag threaded into the H-scaling
loop). No format change, no new shaders, no payload-size impact.

## Alternative (HIGHER effort — optional, not needed)

GPU **cylinder impostors**: draw a camera-facing quad per bond and ray-trace the cylinder in a
fragment shader (like the sphere impostors), for perfectly smooth, resolution-independent sticks
matching 3DMol exactly. Cost: a new vertex/fragment shader pair (~60–80 lines) plus per-bond
billboard setup and `gl_FragDepth` for correct occlusion. This is the "purist" match but the
capsule approach above is visually equivalent for typical stick radii, so it is not required for
v1.

## Tests
- Node: a `stick` rep produces one joint sphere per stick atom at the stick radius; joint spheres
  are not shrunk for hydrogens while `sphere`-rep hydrogens are.
- Visual: ligand sticks show rounded joints and caps (no hollow ends); compare against the
  reference menin ligand.

## Recommendation
Implement the LOW-effort capsule fix (items 1–3). It is a clear, contained change that directly
removes the "hollow" appearance and matches PyMOL/3DMol sticks. Await approval per the request.
