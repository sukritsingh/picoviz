"""Assemble standalone or split HTML pages from the viewer runtime and a payload."""

from __future__ import annotations

import json
import os
from pathlib import Path

# viewer/ lives next to the package root (repo layout) or is installed as package data.
_HERE = Path(__file__).resolve().parent
_VIEWER_DIRS = [_HERE.parent / "viewer", _HERE / "viewer"]


def _viewer_path(name: str) -> Path:
    for d in _VIEWER_DIRS:
        p = d / name
        if p.exists():
            return p
    raise FileNotFoundError(f"viewer asset {name!r} not found in {[str(d) for d in _VIEWER_DIRS]}")


def viewer_js() -> str:
    # picoviz.core.js holds the pure (testable) parser/selection logic; picoviz.js the renderer.
    core = _viewer_path("picoviz.core.js").read_text()
    ui = _viewer_path("picoviz.js").read_text()
    return core + "\n" + ui


def viewer_css() -> str:
    return _viewer_path("picoviz.css").read_text()


_PAGE = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<style>
html,body{{margin:0;height:100%;}}
#picoviz-root{{width:100vw;height:100vh;}}
{css}
</style>
</head>
<body>
<div id="picoviz-root"></div>
{data_block}
<script>
{js}
</script>
<script>
(function(){{
  var root = document.getElementById('picoviz-root');
  {bootstrap}
}})();
</script>
</body>
</html>
"""


def render_standalone(payload: dict, title: str) -> str:
    """Return a single self-contained HTML string (viewer + data inlined)."""
    data_json = json.dumps(payload, separators=(",", ":"))
    data_block = (
        '<script type="application/json" id="picoviz-data">'
        + data_json.replace("</", "<\\/")
        + "</script>"
    )
    bootstrap = (
        "var data = JSON.parse(document.getElementById('picoviz-data').textContent);\n"
        "  PicoViz.create(root, data);"
    )
    return _PAGE.format(
        title=title,
        css=viewer_css(),
        js=viewer_js(),
        data_block=data_block,
        bootstrap=bootstrap,
    )


def render_split(data_url: str, title: str) -> str:
    """Return an HTML string that fetches the payload from ``data_url`` at load time."""
    bootstrap = (
        f"fetch({json.dumps(data_url)}).then(function(r){{return r.json();}})"
        ".then(function(data){ PicoViz.create(root, data); });"
    )
    return _PAGE.format(
        title=title,
        css=viewer_css(),
        js=viewer_js(),
        data_block="",
        bootstrap=bootstrap,
    )


def write_output(
    payload: dict, out_path: str, title: str, split: bool
) -> list[str]:
    """Write the page (and data file if split). Returns the list of paths written."""
    out = Path(out_path)
    written = []
    if split:
        data_path = out.with_suffix(".pvz")
        data_path.write_text(json.dumps(payload, separators=(",", ":")))
        html = render_split(os.path.basename(data_path), title)
        out.write_text(html)
        written = [str(out), str(data_path)]
    else:
        out.write_text(render_standalone(payload, title))
        written = [str(out)]
    return written
