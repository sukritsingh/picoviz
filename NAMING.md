# Naming options (request 9)

The project is a **lightweight, self-contained, native-browser molecular viewer for scicomm**.
A good name should suggest *small / light / fast*, be easy to say and spell, and avoid collisions
with existing chemistry tools or file formats.

## Recommended shortlist

| Name | Read | Notes |
|------|------|-------|
| **PicoMol** ⭐ | "pico" = 10⁻¹² (tiny) | Clean, pronounceable, evokes lightweight; no known collision. Top pick. |
| **Molette** | "small molecule" (Fr. diminutive) | Distinctive, elegant, memorable; slightly less obvious. |
| **MolSnap** | quick snapshot / share | Matches the "share a URL/QR" use case; friendly for scicomm. |
| **Featherweight → Feather / FeatherMol** | light as a feather | Nice metaphor, but Apache Arrow's "Feather" format is a mild name collision. |

## Considered, with caveats
- **DotMol** — fun, but risky: `.mol` is the **MDL Molfile** format, so "DotMol" reads as
  "`.mol`" and may be mistaken for a molfile tool. "Dot" also implies point rendering. The
  confusion you worried about is real — I'd avoid it.
- **AeroMol** — "airy/light," but sounds like *aerosol*; slightly off-theme.
- **NanoMol** — "nano" is overused and likely collides with existing projects.
- **MolLite / Molite** — clear ("lite molecular") but generic.
- **WispMol, BreezeMol, GlimMol** — light/ethereal vibes; more whimsical, less descriptive.

## Pico- / Web- themed shortlist (current front-runners)

You leaned toward `Pico…`. Here are 5 refined options with collision checks:

1. **PicoView** ⭐ — "tiny viewer." Short, clean namespace (`pip install picoview`,
   `picoview build`, `PicoView.create`). No unit or legacy-tool collision. **Top pick.**
2. **PicoViz** — pico + visualization; techy and short, no collisions. Slightly less
   molecule-specific than PicoView.
3. **PicoMolView** — most descriptive and unambiguous, but longer to type/say
   (`picomolview`). Good if you want "mol" explicit.
4. **PicoMol** — strongest "tiny molecule" read, **but ⚠️ collides with _picomole_** (10⁻¹² mol),
   an everyday biochemistry unit — likely to confuse a scientific audience.
5. **WebMol** — clear "web molecular viewer," **but ⚠️ an old 1990s Java molecular-viewer applet
   already used the name** (webmol.net); mild legacy collision and dated connotation.

**Recommendation:** **PicoView** (clean, no collisions, emphasizes the "view/share" use case), or
**PicoViz** if you want it snappier. Use **PicoMolView** if you want "mol" spelled out. I'd avoid
**PicoMol** (picomole) and **WebMol** (legacy tool) unless the collisions don't bother you.

*(The `.pvz` payload extension could become `.pv`/`.pvz` to match, or stay `.pvz`.)*

## Earlier general options
**PicoMol** directly communicates "tiny molecular viewer" but see the picomole caveat above.
If you want something more playful, **Molette** or **MolSnap** (below).

## Where a rename would touch the repo
A rename is mostly mechanical find/replace across these surfaces (I can do it in one pass once you
pick a name):

- **Python package**: directory `picoviz/` → `<name>/`; `picoviz/__init__.py` docstring.
- **Packaging**: `pyproject.toml` — `name`, `[project.scripts]` entry (`picoviz = picoviz.cli:main`),
  `[tool.setuptools] packages`, `package-data` path.
- **CLI**: `picoviz/cli.py` — `argparse(prog="picoviz")`, `--version` string.
- **Viewer files**: `viewer/picoviz.js`, `viewer/picoviz.core.js`, `viewer/picoviz.css` → renamed;
  the `require("./picoviz.core.js")` reference inside `picoviz.js`.
- **JS globals / DOM**: `PicoViz`, `PicoVizCore`, `PicoViz.create` (in `picoviz/html.py` bootstrap);
  element ids `picoviz-root`, `picoviz-data`; CSS classes `.picoviz`, `.picoviz-canvas`,
  `.picoviz-labels`, `.picoviz-player`, `.picoviz-btn`, `.picoviz-slider`, `.picoviz-count`,
  `.picoviz-label`, `.picoviz-error`.
- **File format**: `picoviz/format.py` `FORMAT_NAME = "picoviz"`; the `.pvz` extension in
  `picoviz/html.py` (`out.with_suffix(".pvz")`) and `inspect`/docs. (You could keep `.pvz` or
  switch to e.g. `.pmv` for PicoMol.)
- **Build/asset lookup**: `picoviz/html.py` `_VIEWER_DIRS` and asset filenames; `Makefile`.
- **Docs & tests**: `README.md`, `DESIGN.md`, `specs/*.md`, `environment.yml` (env `name`),
  `tests/*` references and the JS `require(".../viewer/picoviz.*")` paths, `tests/js/fixture.json`
  generation.

None of this is deep — it is a rename sweep plus renaming ~4 files. Say the word and I'll apply it
for your chosen name.
