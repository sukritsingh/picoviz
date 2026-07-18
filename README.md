# PicoViz

[![tests](https://github.com/sukritsingh/picoviz/actions/workflows/tests.yml/badge.svg)](https://github.com/sukritsingh/picoviz/actions/workflows/tests.yml)

**Lightweight, self-contained molecular web visualizations from PDB / XTC / DCD / HDF5
trajectories.** One command turns a structure or a trajectory into an interactive HTML page
you can host on GitHub Pages (or anywhere) and share by URL or QR code — no runtime CDN, no
3DMol.js, no jQuery, no bloated multi-megabyte HTML.

```bash
picoviz build trajectory.xtc --top topology.pdb -o trajectory.html
```

## Why

Existing 3DMol.js pages inline a full PDB `MODEL` block **for every frame** — atom names,
residue names, `CONECT` records and ASCII coordinates duplicated `n_frames` times — and fetch
~1 MB of libraries from CDNs at load time. PicoViz stores topology **once** and coordinates as
quantized `int16` (optionally gzipped), and ships a ~30 KB self-contained WebGL viewer.

Measured against the original 3DMol pages this project reproduces:

| Page | 3DMol.js | PicoViz | Reduction |
|------|---------:|--------:|----------:|
| Menin + Revumenib — ribbon + ligand + surface (1 frame, 7,310 atoms) | 594 KB | **177 KB** | 3.4× |
| DFG-flip trajectory — ribbon + sticks (126 frames, 4,461 atoms) | 45.6 MB | **4.6 MB** | 10× |
| DFG-flip spheres — gray ribbon + spheres (126 frames) | 45.6 MB | **4.6 MB** | 10× |

The PicoViz pages are fully **self-contained** (work offline, no third-party dependency) where
the originals need `code.jquery.com`, `maxcdn.bootstrapcdn.com`, `3Dmol.csb.pitt.edu` and
`d3js.org` to be reachable.

## What it renders

- **Ribbon cartoon** — secondary-structure-aware (DSSP): helices and sheets as flat ribbons
  with strand arrowheads, coil as a tube. Assigned once and morphed across a trajectory.
- **Sticks / licorice / ball-and-stick** — bonds as cylinders **capped by a sphere at each atom**
  (PyMOL/3DMol-style rounded joints, no hollow ends); template bonds for standard residues plus
  distance-based inference for ligands/ions (no `CONECT` needed).
- **Spheres / spacefill** — VDW impostor spheres; explicit radius for highlights.
- **Lines** and **points** for large or schematic views.
- **Translucent molecular surfaces** — Gaussian/VDW surface via marching cubes, computed in the
  browser from the coordinates already present (no extra file bytes), drawn with transparency.
- **Colors** — CPK/element, `spectrum` (rainbow by residue), `chain`, any CSS color, and
  `<color>Carbon` schemes (e.g. `greenCarbon` = green carbons, red O, blue N).
- **Trajectory playback** (play/pause, scrub, loop modes) and **labels**.

## Install

**With conda (reproducible, recommended):**

```bash
conda env create -f environment.yml
conda activate picoviz
picoviz --version
```

**With pip:**

```bash
pip install -e .            # needs numpy + mdtraj (scipy recommended for ligand bonding)
```

Requires Python ≥ 3.9. `mdtraj` pulls in `numpy`/`scipy`; `scipy` speeds up ligand-bond
inference (a slower brute-force fallback runs without it). No JavaScript toolchain is needed to
build or view pages — the viewer is plain files shipped inside the package. (Node ≥ 18, included
in the conda env, is only needed to run the JS viewer-contract tests.)

## Quickstart

```bash
# 1. a single structure -> an interactive self-contained page
picoviz build my_protein.pdb -o my_protein.html --preset protein-ligand

# 2. a simulation (coordinates + separate topology) -> an animated page
picoviz build production.xtc --top system.pdb -o run.html --preset trajectory

# 3. open the result in any browser (no server needed for the default inlined output)
open my_protein.html          # macOS  (or just double-click it)
```

Drag to rotate, scroll to zoom, right-drag (or shift-drag) to pan; **on a phone or tablet, drag
with one finger to rotate and pinch (or two-finger drag) to zoom and pan.** Trajectories autoplay
with a scrub slider. To host: commit the `.html` to a GitHub Pages repo (or any static host) and
share the URL or a QR code pointing at it — it stays touch-interactive even when embedded in an
`<iframe>` or inline `<div>` on another page.

## Input and output files

**Inputs** — anything [MDTraj](https://mdtraj.org) reads:
- Self-describing (carry their own topology): `.pdb`, `.h5`/`.hdf5`, `.pdb.gz`.
- Coordinates-only (need `--top` with a `.pdb`/`.prmtop`/`.gro`/…): `.xtc`, `.dcd`, `.trr`,
  `.nc`/`.netcdf`, `.binpos`, `.lammpstrj`.

So a bare structure is `picoviz build model.pdb`; a simulation is
`picoviz build traj.xtc --top topology.pdb`. (PyMOL `.pse` sessions are not yet supported.)

**Outputs**:
- Default: **one self-contained `.html`** file (viewer + data inlined). Open it directly in any
  modern browser, email it, or drop it in a GitHub Pages repo / any static host and share the
  URL or a QR code pointing at it.
- `--split`: a small `.html` + a separate `.pvz` data file (the page `fetch`es the data). Useful
  when hosting many pages that share tooling, or to keep the HTML tiny.

Viewing: drag to rotate, scroll to zoom, right-drag (or shift-drag) to pan. On touch devices,
one-finger drag rotates and a two-finger pinch zooms/pans. Trajectories play automatically with a
scrub slider.

## Usage

```bash
# Protein–ligand complex with a cartoon protein, ligand sticks, and a label
picoviz build complex.pdb -o complex.html \
  --select 'chainA=cartoon:spectrum' \
  --select 'hetflag=stick:greenCarbon:0.3' \
  --label 'Revumenib@61.1,75.5,62.7'

# A trajectory, keeping every 2nd frame and dropping water/hydrogens for size
picoviz build traj.xtc --top top.pdb -o traj.html \
  --preset trajectory --stride 2 --no-water --no-hydrogens

# Split output: a small page + an external .pvz data file
picoviz build traj.h5 -o traj.html --split

# Inspect a produced data file
picoviz inspect traj.pvz
```

### Selection & style syntax

Each `--select` is `SELECTORS=STYLE[:COLOR[:RADIUS|OPACITY]]` (repeatable). Selectors concatenate
`key value` pairs and combine with **AND**; representations are **additive** (like 3DMol's
`addStyle`), so a residue can be in a `cartoon` and a `stick`/`sphere` rep at once.

**Selectors**

| Selector | Matches | Example |
|----------|---------|---------|
| `all` | everything | `all=line` |
| `chainA` | chain A | `chainA=cartoon:spectrum` |
| `resi157` | residue number 157 | `resi157=stick` |
| `resnPHE` | residue name PHE | `resnPHE=sphere` |
| `nameCA` | atom name CA | `nameCA=sphere:blue` |
| `elementC` | element carbon | `elementC=stick:gray` |
| `protein` | standard amino acids | `protein=cartoon:spectrum` |
| `hetflag` | ligands/ions/water (non-protein/nucleic) | `hetflag=stick:greenCarbon` |
| `water` | water only | `water=line` |

Concatenate to intersect: `resi157chainA=stick:greenCarbon:0.3` = PHE-region residue 157 of chain A.

**Styles:** `cartoon` (secondary-structure ribbon), `sphere` (spacefill), `point`, `stick`,
`licorice`, `ball+stick`, `line`, `surface`.

**Colors:** `element`/`cpk`, `spectrum` (rainbow by residue within a chain), `chain`, any CSS
color (`gray`, `#ff8800`, `red`), or a `<color>Carbon` scheme (`greenCarbon`, `orangeCarbon`,
`grayCarbon`, … = that color for carbons, CPK for other elements).

**Third field:** radius (Å) for geometric styles; **opacity** (0–1) for `surface`, e.g.
`chainA=surface:gray:0.7`.

**Labels:** `--label 'TEXT@x,y,z'` places a text label at a 3D position (repeatable).

**Filters** (reduce atoms/frames before building): `--stride N`, `--frames A:B`, `--no-water`,
`--no-hydrogens`, `--no-names`.

### Presets & recipes
`--preset protein-ligand | trajectory | spheres` are built-in recipes. For full control pass a
JSON `--recipe` describing `representations`, `labels`, and `view` (schema in `DESIGN.md` §4).

### Quality & color tuning

- `--quality low | medium | high | ultra` — polygon detail of ribbons, sticks, and surfaces.
  All geometry is built **in the browser**, so higher quality **does not increase file size** —
  it only costs render time. For a one-off scicomm still, `--quality ultra` is essentially free
  on disk (e.g. the menin page is 182,545 B at `medium` vs 182,643 B at `ultra`). Default `medium`.
- `--vibrance 0..1` — saturation of the `spectrum` rainbow (default `0.76`, a touch muted for depth;
  raise toward `0.95` for the older neon look). Hydrogens in `sphere` reps render at 1/3 size so
  heavy atoms dominate.

```bash
# publication-quality single figure (no size penalty)
picoviz build model.pdb -o figure.html --preset protein-ligand --quality ultra --vibrance 0.75
```

## Reproduce the bundled examples

The pages in `examples/` are built entirely from the shipped sources (`examples/data/menin.pdb`
and `examples/data/dfg-flip.h5`) — run `make examples`, or the commands directly:

```bash
# Menin + Revumenib: spectrum ribbon + ligand sticks + translucent gray surface + label
picoviz build examples/data/menin.pdb -o examples/menin-revumenib.html \
  --select 'chainA=cartoon:spectrum' \
  --select 'chainB=stick:greenCarbon:0.3' \
  --select 'chainA=surface:gray:0.7' \
  --label 'Revumenib@61.139,75.479,62.652' --title 'Menin + Revumenib'

# Abl DFG-flip trajectory (126 frames): spectrum ribbon + PHE157 sticks
picoviz build examples/data/dfg-flip.h5 -o examples/dfg-flip.html \
  --select 'chainA=cartoon:spectrum' \
  --select 'resi157chainA=stick:greenCarbon:0.35' \
  --label 'PHE157@12.835,79.457,11.787' --title 'Abl DFG-flip'

# Same trajectory, gray ribbon + PHE157 as green spheres
picoviz build examples/data/dfg-flip.h5 -o examples/dfg-flip-spheres.html \
  --select 'chainA=cartoon:gray' \
  --select 'resi157chainA=sphere:greenCarbon:1.0' \
  --label 'PHE157@12.835,79.457,11.787' --title 'Abl DFG-flip (spheres)'
```

Preview them locally with `make serve` (serves the repo at `http://localhost:8791/examples/`).

## Data format (`.pvz`)

Yes — `.pvz` is PicoViz's on-disk/on-page payload and is **always** used:
- **Default (inlined):** the `.pvz` JSON is embedded in the standalone `.html` inside a
  `<script type="application/json" id="picoviz-data">` block, so the page is fully self-contained.
- **`--split`:** the `.pvz` is written as a separate file that the thin `.html` `fetch`es at load.

It is a versioned JSON object holding the topology once (elements, residues, chains, bonds,
secondary structure, backbone-atom indices) and the trajectory coordinates as gzip'd, base64'd
`int16` fixed-point buffers. Inspect one with `picoviz inspect file.pvz`. Full schema: `DESIGN.md` §4.

## How it works

- `picoviz build` loads any [MDTraj](https://mdtraj.org)-readable input, assigns secondary
  structure (DSSP) and backbone atoms, quantizes coordinates (per-axis `int16` fixed point over
  a global bounding box; round-trip error < 0.002 Å for a 100 Å box), and writes a versioned
  `.pvz` payload plus an HTML page.
- The `viewer/` runtime decodes the payload (base64 + native `DecompressionStream` for gzip),
  evaluates selections in the browser, and renders with a small self-contained WebGL viewer:
  impostor spheres, cylinder sticks, a secondary-structure ribbon, and marching-cubes molecular
  surfaces — plus trackball controls, a trajectory player, and HTML-overlay labels.
- The ribbon is built on **rotation-minimizing frames** with an elliptical cross-section, so it
  is smooth (rounded, no facets), spirals through helices like PyMOL, and — crucially — is
  temporally stable across trajectory frames (no lighting flicker). Meshes use view-aligned
  two-sided lighting; surfaces use two-pass back-to-front transparency.

See [`DESIGN.md`](DESIGN.md) for the full specification and schema, and [`specs/`](specs/) for the
per-feature design notes (ligand rendering; ribbon/spheres/surfaces/color; rendering quality).

## Development

```bash
make examples   # regenerate examples/ from bundled fixtures
make test       # pytest (Python) + node --test (JS contract tests)
make serve      # serve the repo so you can open examples/ in a browser
```

## Status

v1 reproduces the reference protein–ligand and trajectory pages — SS ribbons, ligand sticks,
highlight spheres, translucent surfaces, flexible color, and trajectory playback — with smaller,
self-contained files. Deferred (roadmap in `DESIGN.md`): solvent-excluded (rolling-probe)
surfaces, per-frame DSSP, nucleic-acid cartoons, and PyMOL `.pse` import.

## License

MIT
