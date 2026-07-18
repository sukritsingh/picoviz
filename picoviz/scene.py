"""Scene description: representations, labels, view, and built-in presets.

A *recipe* is a JSON object with keys ``representations``, ``labels`` and ``view`` that
maps directly onto the payload fields of the same names (see DESIGN.md section 4). Presets
are built-in recipes; ``--select``/``--label`` CLI sugar is parsed into the same dicts.
"""

from __future__ import annotations

import re
from typing import Any

VALID_STYLES = {
    "sphere", "point", "stick", "licorice", "ball+stick", "line", "cartoon", "surface",
}


# Render-quality presets → viewer polygon counts. These affect only browser render cost, NOT
# file size (all geometry is built client-side from coordinates), so higher tiers are "free" on
# disk and suit one-off scicomm figures. `surfaceRes` is the marching-cubes grid spacing (Å).
QUALITY = {
    "low": {"ribbonSubdiv": 6, "ribbonSides": 8, "cylinderSides": 8},
    "medium": {"ribbonSubdiv": 12, "ribbonSides": 12, "cylinderSides": 12},
    "high": {"ribbonSubdiv": 18, "ribbonSides": 16, "cylinderSides": 16, "surfaceRes": 0.7},
    "ultra": {"ribbonSubdiv": 28, "ribbonSides": 20, "cylinderSides": 20, "surfaceRes": 0.5},
}


def render_quality(name: str) -> dict[str, Any]:
    """Return the viewer render settings for a named quality tier."""
    if name not in QUALITY:
        raise ValueError(f"unknown quality {name!r} (choices: {sorted(QUALITY)})")
    return dict(QUALITY[name])


def default_view(background: str = "white") -> dict[str, Any]:
    return {
        "background": background,
        "orientation": None,
        "player": {"autoplay": True, "loop": "forward", "interval": 100},
    }


def preset(name: str) -> dict[str, Any]:
    """Return a built-in recipe by name.

    - ``protein-ligand``: protein cartoon (spectrum) + hetero sticks (greenCarbon).
      Mirrors the menin-revumenib reference (minus the deferred VDW surface).
    - ``trajectory``: protein cartoon (spectrum) + hetero sticks, autoplaying.
    - ``spheres``: protein cartoon + all hetero atoms as spheres.
    """
    if name == "protein-ligand":
        return {
            "representations": [
                {"sel": {"protein": True}, "style": "cartoon", "color": "spectrum"},
                {"sel": {"hetflag": True}, "style": "stick", "color": "greenCarbon", "radius": 0.25},
                {"sel": {"protein": True}, "style": "surface", "color": "gray", "opacity": 0.7},
            ],
            "labels": [],
            "view": default_view(),
        }
    if name == "trajectory":
        v = default_view()
        return {
            "representations": [
                {"sel": {"protein": True}, "style": "cartoon", "color": "spectrum", "radius": 0.3},
                {"sel": {"hetflag": True}, "style": "stick", "color": "greenCarbon", "radius": 0.25},
            ],
            "labels": [],
            "view": v,
        }
    if name == "spheres":
        return {
            "representations": [
                {"sel": {"protein": True}, "style": "cartoon", "color": "spectrum", "radius": 0.3},
                {"sel": {"hetflag": True}, "style": "sphere", "color": "element", "radius": 1.0},
            ],
            "labels": [],
            "view": default_view(),
        }
    raise ValueError(f"unknown preset {name!r} (choices: protein-ligand, trajectory, spheres)")


# value is non-greedy and stops at the next selector keyword (or end of string), so that
# e.g. "resi157chainA" splits into resi=157, chain=A rather than resi="157chainA".
_SEL_TOKEN = re.compile(
    r"(chain|resi|resn|name|element|index)"
    r"([A-Za-z0-9]+?)(?=chain|resi|resn|name|element|index|$)"
)


def parse_select(spec: str) -> dict[str, Any]:
    """Parse ``--select`` sugar like ``chainA=cartoon:spectrum`` or ``resi157chainA=stick``.

    Grammar: ``<selectors>=<style>[:<color>][:<radius>]`` where selectors concatenate
    ``key value`` pairs (``chainA``, ``resi157``, ``resnPHE``, ``hetflag``). A bare
    ``all`` selector matches everything.
    """
    if "=" not in spec:
        raise ValueError(f"--select must be SELECTORS=STYLE[:COLOR[:RADIUS]], got {spec!r}")
    left, right = spec.split("=", 1)
    sel: dict[str, Any] = {}
    left = left.strip()
    if left in ("all", ""):
        sel = {}
    elif left == "hetflag":
        sel = {"hetflag": True}
    elif left == "protein":
        sel = {"protein": True}
    else:
        pos = 0
        while pos < len(left):
            m = _SEL_TOKEN.match(left, pos)
            if not m:
                raise ValueError(f"cannot parse selector near {left[pos:]!r} in {spec!r}")
            key, val = m.group(1), m.group(2)
            sel[key] = int(val) if key in ("resi", "index") and val.isdigit() else val
            pos = m.end()

    parts = right.split(":")
    style = parts[0].strip()
    if style not in VALID_STYLES:
        raise ValueError(f"unknown style {style!r} (choices: {sorted(VALID_STYLES)})")
    rep: dict[str, Any] = {"sel": sel, "style": style}
    if len(parts) > 1 and parts[1]:
        rep["color"] = parts[1].strip()
    if len(parts) > 2 and parts[2]:
        # 3rd field is opacity for surfaces, radius/scale for geometric styles
        rep["opacity" if style == "surface" else "radius"] = float(parts[2])
    return rep


def parse_label(spec: str) -> dict[str, Any]:
    """Parse ``--label`` sugar ``TEXT@x,y,z`` (explicit position) into a label dict."""
    if "@" not in spec:
        raise ValueError(f"--label must be TEXT@x,y,z, got {spec!r}")
    text, pos = spec.split("@", 1)
    try:
        coords = [float(v) for v in pos.split(",")]
    except ValueError as e:
        raise ValueError(f"--label position must be x,y,z floats, got {pos!r}") from e
    if len(coords) != 3:
        raise ValueError(f"--label position needs 3 numbers, got {pos!r}")
    return {
        "text": text,
        "position": coords,
        "fontSize": 18,
        "color": "black",
        "background": "white",
        "backgroundOpacity": 0.8,
    }
