# Feature Spec 02 — Representations: ribbon cartoon, spheres, surfaces, color

The current "cartoon" is a plain backbone tube — not scientifically meaningful. A shipped v1
that reproduces minimal_molview/3DMol must render **secondary-structure ribbons**, **spheres**,
and **translucent molecular surfaces**, with **flexible coloring** (e.g. the gray cartoon +
green-carbon spheres of `dfg-flip-spheres.html`).

Reference styling to reproduce (measured from the live pages):
- `menin-revumenib`: `chain A` cartoon spectrum + `chain B` stick greenCarbon + translucent
  **gray VDW surface** on chain A + label.
- `dfg-flip-spheres`: `chain A` cartoon **gray** + PHE157 **spheres** greenCarbon (r=1.0) +
  hetflag sticks + label, animated over 126 frames.

## 1. Secondary-structure ribbon cartoon

### Approach (Carson–Bugg ribbon, the standard PyMOL/3DMol method)
Secondary structure is assigned **once** (frame 0) in Python via `mdtraj.compute_dssp(simplified)`
→ per residue `H` (helix), `E` (sheet), `C` (coil). SS is stored in the topology (`ss`: uint8
0/1/2) so the browser rebuilds ribbon geometry each frame from moving coordinates while the
H/E/C assignment stays fixed (standard for trajectory viewers; stable and cheap).

Per protein residue we also store the atom indices of **CA** and the carbonyl **O**
(`caIndex`, `oIndex`, int32, −1 if absent) so the viewer can build oriented ribbon frames
without atom-name lookups.

Browser-side geometry (in `picoviz.js`), per chain:
1. Guide points = CA positions. For residue *i* compute the Carson–Bugg frame:
   `a = CA[i+1] − CA[i]`, `b = O[i] − CA[i]`, side `d = normalize(cross(a,b))`,
   normal `n = normalize(cross(d,a))`. Flip `d_i` so `dot(d_i, d_{i-1}) > 0` (prevents ribbon
   twist), **except** across strand residues where the natural pleat is kept if it improves
   stability (v1: always flip-smooth — simpler, still correct-looking).
2. Catmull–Rom spline the CA points **and** the (flip-corrected) `d` vectors; subdivide
   `SUBDIV` (=8) samples per residue for smoothness.
3. At each sample emit a rectangular cross-section whose half-width `w` and half-thickness `t`
   depend on the SS of the nearest residue:
   - coil/turn: `w = t = 0.25` Å (a thin rounded tube, 6-gon cross-section).
   - helix:     `w = 1.1`, `t = 0.22` Å (flat ribbon).
   - sheet:     `w = 1.2`, `t = 0.22` Å (flat ribbon) with an **arrowhead**: over the final
     residue of each strand, widen to `w = 1.7` then taper to `0` at the tip.
4. Emit triangles for top, bottom, and the two side faces of each segment with per-vertex
   normals (so lighting shows the flat faces). Color per residue via the color function.

Deliverable: `viewer` builds a proper ribbon; the old tube becomes the coil cross-section, so a
loop-only protein still looks like a tube.

### Why assign SS once
Per-frame DSSP is expensive and makes ribbons "pop" between helix/coil during playback. Fixed
assignment with moving coordinates is what MDsrv/NGL/VMD do for trajectory cartoons.

## 2. Spheres (VDW / spacefill)

Already rendered as impostor points; formalize:
- `sphere`: radius = element VDW (from table) × `scale` (default 1.0), or explicit `radius`.
- `point`: small fixed radius (fast, for large systems).
- Honor `opacity` (see transparency, §4).
- Colors: full scheme support (§3). `dfg-flip-spheres` = `{resi157}=sphere:greenCarbon:1.0`.

## 3. Color flexibility

Generalize the color function (`picoviz.js`) so any of these are accepted per representation:
- `element` / `cpk` — CPK by element (default).
- solid CSS color — `gray`, `white`, `#ff8800`, `rgb(...)` (parsed via a canvas probe).
- `spectrum` — rainbow along residue order within each chain.
- `chain` — categorical palette by chain.
- **`<name>Carbon`** — generalize the hard-coded set: parse the prefix as a CSS color, color
  carbons with it and CPK-color all other elements. Covers `greenCarbon`, `orangeCarbon`,
  `whiteCarbon`, `cyanCarbon`, `grayCarbon`, `yellowCarbon`, `magentaCarbon`, … with one rule.
  This directly yields the "green carbons, red oxygens, blue nitrogens" ligand look.

## 4. Translucent molecular surfaces

The menin page overlays a translucent gray VDW surface on the protein.

### Approach — marching cubes in the browser (no extra payload bytes)
The surface is computed **in the viewer** from atom coordinates already present, so files stay
small and the surface tracks the displayed frame.

- Build a uniform density grid over the selected atoms' bounding box + `pad` (3 Å), spacing
  `res` (default 0.8–1.0 Å; auto-coarsened for large selections to bound cost).
- Density field (3DMol "VDW"/Gaussian style): `ρ(x) = Σ_i exp(−k · (|x−x_i|/vdw_i)²)`,
  evaluated with a uniform-grid atom hash so each sample only sums nearby atoms. Iso-surface at
  a fixed threshold gives a smooth "blobby" molecular surface (union-of-spheres in the limit).
- Standard **marching cubes** (full 256-entry edge/triangle tables) → vertices + gradient
  normals (central differences of ρ).
- Vertex color: solid (default) or nearest-atom color (KD-lookup on the grid hash) for
  scheme-colored surfaces. v1 ships solid + nearest-atom.
- Render **last**, with `opacity < 1`: `gl.enable(BLEND)`, `blendFunc(SRC_ALPHA, ONE_MINUS_SRC_ALPHA)`,
  depth **test on, write off**, and (optionally) cull front faces then back faces in two passes
  for cleaner translucency. v1: single pass, no depth write — good enough for a light overlay.

### Cost control
Surfaces are heavy for trajectories (recompute per frame). v1 policy:
- Single-frame input: compute once.
- Trajectory: compute for the **current** frame, recomputed on frame change but **only if**
  the selection is below `SURFACE_ATOM_LIMIT` (default 6000) and grid cells below a cap;
  otherwise compute once on frame 0 and hold it static (documented). Playback stays responsive.

Representation: `{sel, style:"surface", color:"gray", opacity:0.75, surfaceType:"VDW",
resolution:0.9}`.

## 5. Data-format additions (`.pvz`)

Add to `topology`:
- `ss`: base64 uint8 per residue (0 coil / 1 helix / 2 sheet).
- `caIndex`, `oIndex`: base64 int32 per residue (backbone atom indices, −1 if none).
- `water`: base64 uint8 bitset per atom.
Version stays `1` (additive, older-optional fields); the viewer treats missing fields as
"no SS / no water" and falls back to the tube.

## Tests

Python:
- SS arrays present, length == n_res, values ⊂ {0,1,2}; menin has a mix of H/E/C.
- `caIndex`/`oIndex` point at atoms named `CA`/`O` where present; −1 for the ligand.
- water bit set for HOH; hetflag ⊇ water.
- Surface reps validated at build time only for parameters (mesh is browser-side); assert the
  rep is passed through to the payload with its `opacity`/`surfaceType`.

Node (`test_core` + new `test_render_helpers`):
- Color function: `greenCarbon` → carbon green, oxygen CPK red; solid `gray` for all;
  `spectrum` varies across residues; `chain` differs between chains.
- Ribbon frame math: Carson–Bugg `d`/`n` orthonormal to `a`; flip-smoothing keeps
  `dot(d_i,d_{i-1})>0`.
- Marching cubes: on a single-atom Gaussian, produces a closed mesh (triangle count > 0, all
  vertices within `pad` of the atom); on two overlapping atoms, one connected component.

Browser E2E (screenshots): reproduce (a) menin cartoon-spectrum + ligand sticks + gray
translucent surface + label; (b) dfg-flip-spheres gray cartoon + green PHE157 spheres over the
full 126-frame trajectory.

## Non-goals (still deferred)
- Solvent-excluded surface (SES/SASA rolling-probe) — v1 ships the Gaussian/VDW surface.
- Per-frame DSSP reassignment. `.pse` import. Nucleic-acid cartoons (ladder/cartoon for DNA/RNA).
