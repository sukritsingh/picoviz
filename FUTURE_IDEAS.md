# PicoViz — future feature ideas

A running list of fun/useful things to build **after v1**. These are just ideas — no design specs
and no implementation commitment. Grouped roughly by theme.

## Solvent, environment & context
- **Hydration / solvent box (your idea).** If the input carries a periodic box and/or explicit
  waters, optionally render a translucent **water box** (or a shell of waters around the solute)
  to convey hydration. Must be **toggleable** (a checkbox in the player bar, and a build flag like
  `--solvent box|shell|off`), off by default so it never clutters a figure unless asked. Could show
  the unit-cell wireframe, a faint volumetric "water" fill, or just the O atoms as small dots.
- **Periodic-box wireframe** on its own (unit cell edges) for simulation context.
- **Density / volumetric maps** (e.g. cryo-EM or water density grids) as a translucent isosurface,
  reusing the existing marching-cubes code.

## Representations & surfaces
- **Solvent-excluded surface (SES)** via a rolling-probe algorithm (smoother than the current
  Gaussian/VDW surface) as a `surfaceType` option.
- **Surface coloring** by electrostatic potential, hydrophobicity, or nearest-residue property.
- **Nucleic-acid cartoons** (DNA/RNA ladder + backbone ribbon).
- **Per-frame DSSP** option (SS reassigned each frame) for folding/unfolding trajectories.
- **Property coloring**: by B-factor, per-atom charge, conservation, or a user-supplied per-residue
  scalar (e.g. RMSF) with a colorbar.
- **Colorblind-safe / perceptually-uniform palettes** (viridis/turbo) as spectrum alternatives.

## Interaction & analysis
- **Click-to-measure**: distances, angles, dihedrals between picked atoms, drawn as dashed lines.
- **Atom/residue picking** to add labels or toggle selections interactively.
- **In-viewer representation panel**: show/hide reps, tweak colors/opacity live (a lightweight HTML
  overlay), so a page is explorable without rebuilding.
- **H-bond / contact display** (auto-detected donors/acceptors within a cutoff).
- **Camera bookmarks / preset orientations**, plus reading a starting orientation from a PyMOL
  `.pse` (ties into the deferred `.pse` import).

## Trajectories
- **Frame interpolation / morphing** for smoother playback of sparse trajectories.
- **Chunked/streamed `.pvz`** so very long trajectories load lazily instead of all at once.
- **Overlay/compare** two trajectories or an ensemble (e.g. NMR models) with per-model coloring.
- **Recording**: export the current view/playback to GIF/WebM for slides and social.

## Visual polish
- **Depth cueing / fog** and optional **ambient occlusion (SSAO)** for publication-grade depth.
- **Outline / toon edges** (à la some PyMOL "ray" looks) as a style toggle.
- **Background themes** (white / black / gradient / transparent-PNG export).
- **WebXR / stereo** viewing for VR headsets.

## Sharing & tooling
- **QR-code + short-URL helper** in the CLI (`picoviz share out.html`) to make handout links.
- **Embed snippet generator** (an `<iframe>` or a tiny `<div>` + script tag) for blogs/docs.
- **PyMOL `.pse` import** to reuse existing sessions' reps, colors, and camera.
- **Batch mode**: build many pages + an index gallery from a directory of structures.

## Performance
- **WebGPU renderer path** (fallback to WebGL) for large systems.
- **Instanced sphere/cylinder drawing** (`ANGLE_instanced_arrays`) to cut per-frame CPU work.
- **Dictionary-packed atom names** and per-frame delta coordinate coding for even smaller files.
