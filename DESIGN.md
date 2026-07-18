# PicoViz — Design Specification

**PicoViz** is a lightweight toolkit for creating self-contained, web-hostable, interactive
visualizations of molecules, proteins, and molecular-dynamics trajectories. It replaces the
heavy 3DMol.js + jQuery + Bootstrap + d3 stack (and the enormous HTML files it produces) with:

1. A **compact data format** that stores topology once and coordinates as quantized binary.
2. A **small, self-contained WebGL viewer** (`picoviz.js`, no CDN dependencies) that uses the
   browser's native WebGL/Canvas/DecompressionStream instead of a large external library.
3. A **Python CLI** that converts `PDB`, `XTC`, `DCD`, `HDF5`, `TRR`, `NetCDF`, … (anything
   [MDTraj](https://mdtraj.org) can read) into a ready-to-host HTML page or split data file.

The design goal is to reproduce the practical output of Sukrit Singh's `molview` pages
(protein–ligand complexes with labels/colors, and animated trajectories) while producing files
that are **≈10–40× smaller** and **trivially generated from a trajectory** with one command.

---

## 1. Motivation — what's wrong with the status quo

Measured from the real reference files
(`sukritsingh.github.io/static/molview/`):

| File | 3DMol.js HTML size | Frames | Atoms/frame | Why it is big |
|------|-------------------:|-------:|------------:|---------------|
| `menin-revumenib.html` | 594 KB | 1 | 7,310 | Full PDB text (80 B/atom), all H |
| `quick-flip-morph.html` | 14.5 MB | 40 | 4,461 | PDB text **repeated per frame** |
| `dfg-flip.html` | 45.6 MB | 126 | 4,461 | PDB text **repeated per frame** |

The dominant cost is that each trajectory frame is stored as a complete PDB `MODEL` block:
every frame re-encodes atom names, residue names, chain IDs, element columns and `CONECT`
records that never change, and encodes coordinates as fixed-width ASCII decimals (`%8.3f`,
~24 bytes/atom for xyz). Topology is duplicated `n_frames` times.

**Insight:** topology is constant across a trajectory; only coordinates change. Store topology
once; store coordinates as quantized little-endian `int16` (2 bytes/value vs ~8 ASCII), then
optionally gzip. For `dfg-flip`: `126 × 4461 × 3 × 2 B ≈ 3.4 MB` raw → ~1–2 MB gzipped, versus
45.6 MB. Add a ~30 KB viewer (vs. ~1 MB of CDN libraries fetched at runtime) and the page is
both smaller and self-contained (works offline, no third-party availability risk).

---

## 2. Goals and non-goals

### v1 goals
- One-command conversion: `picoviz build traj.xtc --top top.pdb -o out.html`.
- Self-contained HTML (viewer + data inlined) **or** split (`page.html` + `page.pvz` data file).
- Reproduce the *spirit and content* of the reference pages: protein cartoon-like backbone,
  ligand sticks, per-selection colors, atom/residue labels, trajectory playback (play/pause,
  scrub slider, speed, loop modes), click-drag rotate / scroll zoom / right-drag pan.
- Representations: **sphere (VDW/spacefill), stick/licorice, ball+stick, line, backbone tube
  ("cartoon"), and point**. Color schemes: `element`/CPK, `spectrum`, `chain`, solid color,
  and `*Carbon` schemes (color carbons, CPK the rest).
- A declarative selection language mirroring 3DMol (`chain`, `resi`, `resn`, `name`, `element`,
  `hetflag`, `index`, `all`) evaluated **in the browser** so the HTML stays tiny and declarative.
- Deterministic, tested coordinate round-trip within quantization tolerance.

> **Update (v1 shipped):** secondary-structure ribbon cartoons and translucent molecular
> surfaces were subsequently implemented — see [`specs/02-representations.md`](specs/02-representations.md).
> The sections below describe the original v1 plan; the ribbon/surface non-goals no longer apply.

### Non-goals for v1 (documented roadmap, section 9)
- ~~Full secondary-structure ribbon cartoons~~ — **implemented** (Carson–Bugg ribbon, DSSP).
- ~~VDW **molecular surfaces**~~ — **implemented** (browser-side marching cubes). Solvent-excluded
  (rolling-probe) surfaces remain deferred.
- Parsing PyMOL `.pse` sessions. v1 reads structure/trajectory formats via MDTraj; `.pse`
  conversion is a later add-on (extract styles/colors from the session).

---

## 3. Architecture

```
                    ┌─────────────────────────── Python (build time) ──────────────────────────┐
 traj.xtc  ─┐       │  loader (MDTraj)  →  select/style  →  quantize coords  →  serialize .pvz  │
 top.pdb  ──┼──────▶│                                                             │              │
 traj.h5  ──┘       │                                        template ◀──────────┘              │
                    │                                           │                                │
                    └───────────────────────────────────────────┼────────────────────────────────┘
                                                                 ▼
                    self-contained  page.html   (viewer.js + picoviz.css + .pvz all inlined)
                              or    page.html + page.pvz   (split; page fetches the data file)
                                                                 │
                    ┌──────────────────────────── Browser (view time) ──────────────────────────┐
                    │  parse .pvz → (gunzip via DecompressionStream) → typed arrays              │
                    │  evaluate selections → build representation geometry → WebGL render loop   │
                    │  trackball camera · trajectory player · HTML-overlay labels                │
                    └────────────────────────────────────────────────────────────────────────────┘
```

### Components
- `picoviz/loader.py` — read any MDTraj-supported input into `(topology, xyz[n_frames,n_atoms,3])`.
- `picoviz/scene.py` — dataclasses for the scene: `Representation`, `Label`, `View`, `Scene`.
  Parse a JSON/YAML "recipe" or accept CLI flags; provides preset builders.
- `picoviz/quantize.py` — per-axis `int16` fixed-point encode/decode with a global bounding box.
- `picoviz/format.py` — serialize/deserialize the `.pvz` payload (JSON + base64 buffers, optional
  gzip). Single source of truth for the on-disk/embedded schema.
- `picoviz/html.py` — assemble standalone or split HTML from `viewer/picoviz.js`, `picoviz.css`,
  and the payload.
- `picoviz/cli.py` — `picoviz build|inspect|version` (argparse).
- `viewer/picoviz.js` — the runtime (parser, selection engine, WebGL renderer, controls, player).
- `viewer/picoviz.css` — minimal styling for the container, controls, and labels.

---

## 4. The `.pvz` payload schema (v1)

A single JSON object. Binary arrays are base64-encoded little-endian typed arrays. When
`compression == "gzip"`, each base64 field is gzip-compressed **before** base64 (decoded in the
browser with `DecompressionStream("gzip")`, which is natively available in modern browsers).

```jsonc
{
  "format": "picoviz",
  "version": 1,
  "meta": { "title": "Abl DFG-flip", "source": "dfg-flip.xtc", "created": "2026-07-15T..." },
  "compression": "none" | "gzip",

  "topology": {
    "n_atoms": 4461,
    "element": "<base64 uint8[n_atoms]>",     // atomic number per atom
    "name":    ["N","CA","C",...] | "<packed>", // atom names (see note)
    "residues": {
      "n": 461,
      "resSeq":  "<base64 int32[n_res]>",       // author residue number
      "resName": ["GLY","LEU",...],             // 3-letter, deduped via dictionary
      "chain":   "<base64 uint8[n_res]>",       // chain index into chains[]
      "atomStart":"<base64 int32[n_res+1]>"     // CSR: atoms of res r are [start[r], start[r+1])
    },
    "chains": ["A","B"],
    "bonds": "<base64 int32[2*n_bonds]>",       // flat (i,j) pairs, i<j
    "hetatm": "<base64 uint8 bitset[n_atoms]>"  // 1 = HETATM/hetero residue
  },

  "coords": {
    "encoding": "int16",
    "n_frames": 126,
    "min": [x0,y0,z0],          // per-axis global min (Å)
    "scale": [sx,sy,sz],        // real = q*scale + min ; q in [0,65535] mapped from int16
    "data": "<base64 int16[n_frames*n_atoms*3]>"   // interleaved xyz, frame-major
  },

  "representations": [
    { "sel": {"chain":"A"}, "style":"cartoon", "color":"spectrum", "radius":0.3 },
    { "sel": {"chain":"A","resi":157,"resn":"PHE"}, "style":"stick",
      "color":"greenCarbon", "radius":0.25 },
    { "sel": {"hetflag":true}, "style":"stick", "color":"greenCarbon" }
  ],

  "labels": [
    { "text":"PHE157", "position":[12.8,79.5,11.8], "fontSize":22,
      "color":"black", "background":"white", "backgroundOpacity":0.8 }
  ],

  "view": {
    "background": "white",
    "orientation": null | [4x4 column-major],   // optional starting camera (from a PSE/PyMOL later)
    "player": { "autoplay": true, "loop": "forward"|"backAndForth"|"once", "interval": 100 }
  }
}
```

Notes:
- **Atom names**: stored as a JSON string array in v1 for clarity; a follow-up packs them as a
  dictionary + `uint16` indices (names repeat heavily). Names are only needed for `name`
  selections and labels; the converter can drop them (`--no-names`) to shrink further.
- **Elements** stored as atomic number (`uint8`) → CPK color + VDW radius come from a table
  baked into the viewer, not the file.
- **Coordinate precision**: for a 100 Å box, `scale ≈ 100/65535 ≈ 0.0015 Å` — far below MD noise.
- The schema is versioned; the viewer refuses `version` it doesn't understand.

---

## 5. Coordinate quantization

Global bounding box over **all frames** keeps the mapping stable during playback (no per-frame
jitter). For each axis `a`: `min_a = min over all frames/atoms`, `max_a = max`, and
`scale_a = (max_a - min_a) / 65535`. Encode `q = round((x - min_a) / scale_a)` clamped to
`[0, 65535]`, stored as `int16` via `q - 32768` (so the full `uint16` range is used). Decode is
the inverse. Round-trip error is bounded by `scale_a/2` per axis; tests assert
`max_abs_error < scale_a` and typically `< 0.002 Å`.

Rationale for `int16` over `float32`: 2 vs 4 bytes/value halves the raw payload, and quantized
integers gzip dramatically better than IEEE floats (smooth trajectories → small residuals).

---

## 6. The viewer runtime (`picoviz.js`)

Self-contained, no dependencies. Public API:

```js
PicoViz.create(container, payload, options?)  // returns a viewer instance
```

Standalone pages embed the payload as JSON in a `<script type="application/json"
id="picoviz-data">`; split pages pass a URL and the viewer `fetch`es it.

Subsystems:
- **Parser** — validates `format`/`version`, base64-decodes buffers, gunzips if needed, builds
  typed-array views. Reconstructs frame coordinates on demand (`float32` scratch buffer reused).
- **Selection engine** — evaluates a selection dict against topology arrays → atom index list.
  Supported keys: `all`, `chain`, `resi` (int or list), `resn`, `name`, `element`, `hetflag`,
  `index`. Combined with logical AND (matching 3DMol's dict semantics).
- **Representation builders** — turn selected atoms into GPU geometry:
  - `sphere` / `point` — point-sprite **impostors**; fragment shader does ray–sphere, Phong
    shading, and writes `gl_FragDepth` (via `EXT_frag_depth`) for correct inter-primitive
    occlusion (graceful fallback to billboards when unavailable).
  - `stick` / `licorice` / `ball+stick` — **cylinder impostors** (camera-facing quads shaded as
    cylinders) for bonds, plus impostor spheres at atoms/joints.
  - `line` — `gl.LINES`.
  - `cartoon` — Catmull–Rom spline through each chain's Cα atoms, extruded to a tube mesh,
    colored per residue (spectrum/chain/solid).
- **Color** — CPK table by element; `spectrum` interpolates a rainbow along residue order within
  a chain; `chain` assigns a categorical palette; `*Carbon` colors carbons with the scheme's
  hue and CPK-colors everything else; solid CSS colors accepted.
- **Camera / controls** — perspective camera, **trackball**: left-drag rotate, wheel zoom
  (dolly), right/middle-drag or shift-drag pan. `zoomTo` fits the selection.
- **Trajectory player** — updates coordinate buffers per frame; UI: play/pause, scrub slider,
  frame counter, speed, loop mode (`forward` / `backAndForth` / `once`).
- **Labels** — projected 3D → 2D each frame and positioned as absolutely-placed HTML `<div>`s
  (crisp text, no font texture atlas), styled from label spec.

WebGL1 is the baseline (broadest support); `ANGLE_instanced_arrays` and `EXT_frag_depth` are
used when present and degraded gracefully otherwise.

---

## 7. Python CLI

```
picoviz build INPUT [--top TOPOLOGY] [-o OUT.html]
             [--recipe recipe.json | --preset protein-ligand|trajectory|spheres]
             [--select 'chainA=cartoon:spectrum' ...] [--label 'PHE157@resi157chainA']
             [--stride N] [--frames A:B] [--no-water] [--no-hydrogens] [--no-names]
             [--split] [--gzip/--no-gzip] [--background white] [--title STR]
picoviz inspect FILE.pvz           # print schema summary + size breakdown
picoviz version
```

- `INPUT` is any MDTraj-readable structure/trajectory. `--top` supplies topology for
  coordinate-only formats (xtc/dcd/trr/netcdf). PDB/HDF5 carry their own topology.
- **Recipes** are JSON files describing `representations`, `labels`, `view` (section 4). Presets
  are built-in recipes; the reference pages map onto `protein-ligand` and `trajectory`.
- Selection sugar (`--select`) is parsed into selection dicts; anything not expressible on the
  CLI is available via a recipe file.
- Filters (`--no-water`, `--no-hydrogens`, `--stride`, `--frames`) reduce atoms/frames before
  quantization — the biggest additional size lever after the format change.

---

## 8. Testing strategy

Python (pytest):
1. **quantize** — random + fixture coords round-trip within tolerance; bbox edges; single atom;
   single frame; NaN/empty guards.
2. **format** — serialize→deserialize equality for topology arrays, bonds, reps, labels; gzip and
   raw paths; version/format validation; base64 buffer lengths.
3. **loader** — load `tests/data/traj3.pdb` (3-frame, real) → correct `n_frames`, `n_atoms`,
   chains, bonds; `--stride`/`--no-hydrogens` reduce counts as expected.
4. **html** — `build` emits valid HTML that (a) contains the payload or a data-file link,
   (b) inlines the viewer, (c) is **dramatically smaller** than the equivalent 3DMol PDB dump
   (assert trajectory output < 25% of a naive multi-model PDB of the same data).
5. **cli** — argparse wiring, `inspect` output, error on unknown format/missing topology.

JavaScript (node, no DOM/WebGL needed):
6. **selection engine** and **base64/quantize decode** are factored into pure functions in
   `picoviz.core.js` and unit-tested under `tests/js/` with node's built-in test runner — decode
   a payload written by Python and assert coordinates/selections match. This pins the
   Python↔JS contract without a headless GPU.

Manual/E2E: `examples/` are regenerated by `make examples` and opened in a browser (verified via
the in-app browser during development) to confirm rendering, playback, labels, and controls.

Success criterion for v1: regenerate the menin protein–ligand page and a trajectory page from
the same underlying data as the reference, producing self-contained HTML that renders the
equivalent scene and is at least ~5× smaller for the single frame and ~10× smaller for the
trajectory.

---

## 9. Roadmap (post-v1)
- Secondary-structure ribbon cartoon (DSSP via MDTraj → helix/sheet/coil; arrows).
- Molecular surfaces (`addSurface` equivalent) via marching cubes computed at build time and
  shipped as a quantized mesh, or computed lazily in a Web Worker.
- `.pse` import: extract representations, colors, and camera orientation from PyMOL sessions.
- Dictionary-packed atom names; per-frame delta + gzip coordinate codec; optional Draco-like
  mesh compression for surfaces.
- WebGPU renderer path; QR-code + short-URL helper for sharing hosted pages.
```
