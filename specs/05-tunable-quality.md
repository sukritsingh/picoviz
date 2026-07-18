# Feature Spec 05 — Tunable color & polygon quality

Status: **IMPLEMENTED**. `--vibrance` sets spectrum saturation (default 0.76, via `view.spectrum`);
`--quality low|medium|high|ultra` sets polygon counts (via `view.render`, default medium=12). A
test asserts low vs ultra output sizes are within 1% (polygons don't bloat the file). Covers
requests 4 (color saturation) and 5 (polygon count).

## Part A — spectrum color saturation (request 4)

### Observation
`spectrum` coloring uses `hsvToRGB(hue, 0.9, 0.95)` — saturation `0.9` is high and reads ~10%
too "neon." The vivid ribbon behind the translucent surface also bleeds through, making the gray
surface look whiter than intended (raising surface opacity to 0.7 already helps; toning the
colors helps further).

### Analysis
This is a **direct 2-number tweak**, not a parameter sweep:
- Lower saturation `0.9 → ~0.8` and value `0.95 → ~0.9` for a slightly deeper, less neon rainbow.
- Effort: trivial. Can be verified in one screenshot iteration.

### Proposed design (make it a setting, default tuned)
Expose in the recipe/`view` and CLI so users choose vividness without editing code:
- `view.spectrum = { saturation: 0.8, value: 0.9 }` (defaults), read by `makeColorFn`'s spectrum
  branch instead of the hard-coded `0.9/0.95`.
- CLI: `--vibrance 0.8` (scales saturation), optional.
- Optional bigger change (not required): offer a perceptually-uniform ramp (viridis/turbo-like)
  as `color: "spectrum-turbo"` for "more depth" than an HSV rainbow. This is a lookup-table add
  (~20 lines), no format impact.

Recommendation: adopt `saturation 0.8 / value 0.9` as the new default and expose the `view.spectrum`
override. Easy, low-risk.

## Part B — polygon count: cost analysis (request 5)

### The key fact: polygons do NOT bloat file size
All geometry — ribbon tubes, stick cylinders, surface meshes — is generated **at runtime in the
browser** from the topology + quantized coordinates in the payload. The `.pvz` payload/HTML
contains **no mesh vertices**. Therefore raising `RIBBON_SUBDIV` (subdivisions/residue),
`RIBBON_SIDES` (cross-section facets), cylinder facets, or surface grid resolution has:

- **File size: zero change.** (Confirmed empirically: going 8 → 12 subdivisions earlier left the
  HTML size essentially unchanged — size is dominated by the coordinate buffer.)
- **Cost: browser CPU (geometry build) + GPU (vertices drawn) only.** Build cost scales ~linearly
  with `SUBDIV × SIDES` per residue; for trajectories it is paid per frame on playback.

### Implication for scicomm
Because these figures are generated one at a time and file size is unaffected, quality can be
raised freely for single-frame figures, and moderately for trajectories (12 → 20 is comfortable
on modern hardware; a static protein can go much higher).

### Proposed design (toggle, default 12)
Make the quality knobs settings rather than constants:
- Recipe/`view.render = { ribbonSubdiv: 12, ribbonSides: 12, cylinderSides: 8, surfaceRes: null }`.
- CLI: `--quality low|medium|high|ultra` mapping to preset (subdiv, sides, surfaceRes) tuples,
  e.g. `high = (16, 16)`, `ultra = (24, 20, cylinderSides 16)`. Default `medium = (12, 12)`.
- The viewer reads these from `payload.view.render` and falls back to the current constants.

Effort: small (~15 lines: thread the values from recipe → payload → `Viewer`, replace the module
constants with instance fields). No format-version bump needed (additive `view.render`).

Recommendation: add `--quality` with `medium` (12) default. Zero size cost; pure upside for
scicomm stills.

## Tests
- Python: `--quality high` sets `view.render.ribbonSubdiv/ribbonSides` in the payload; default is 12.
- Python: assert output HTML size is (near-)identical for `--quality low` vs `ultra` on the same
  input — proving polygons don't bloat the file.
- Node: viewer honors `view.render` overrides (ribbon builder uses the provided subdiv/sides).
