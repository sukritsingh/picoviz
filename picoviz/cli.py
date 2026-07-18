"""``picoviz`` command-line interface: build | inspect | version."""

from __future__ import annotations

import argparse
import datetime as _dt
import json
import os
import sys
from pathlib import Path

from . import __version__, format as fmt, html, loader, quantize, scene


def _parse_frames(value: str | None) -> tuple[int | None, int | None] | None:
    if not value:
        return None
    if ":" not in value:
        raise argparse.ArgumentTypeError("--frames must be A:B (either side may be empty)")
    lo, hi = value.split(":", 1)
    return (int(lo) if lo else None, int(hi) if hi else None)


def _build_recipe(args) -> dict:
    if args.recipe:
        recipe = json.loads(Path(args.recipe).read_text())
        recipe.setdefault("representations", [])
        recipe.setdefault("labels", [])
        recipe.setdefault("view", scene.default_view(args.background))
    elif args.preset:
        recipe = scene.preset(args.preset)
    else:
        recipe = {"representations": [], "labels": [], "view": scene.default_view(args.background)}

    for spec in args.select or []:
        recipe["representations"].append(scene.parse_select(spec))
    for spec in args.label or []:
        recipe["labels"].append(scene.parse_label(spec))
    if not recipe["representations"]:
        # A sensible default so a bare `build` still shows something.
        recipe["representations"] = [
            {"sel": {"protein": True}, "style": "cartoon", "color": "spectrum"},
            {"sel": {"hetflag": True}, "style": "stick", "color": "greenCarbon"},
        ]
    recipe["view"]["background"] = args.background
    if getattr(args, "quality", None):
        recipe["view"]["render"] = scene.render_quality(args.quality)
    if getattr(args, "vibrance", None) is not None:
        recipe["view"]["spectrum"] = {"saturation": args.vibrance}
    return recipe


def cmd_build(args) -> int:
    mol = loader.load(
        args.input,
        top=args.top,
        stride=args.stride,
        frames=_parse_frames(args.frames),
        no_water=args.no_water,
        no_hydrogens=args.no_hydrogens,
        keep_names=not args.no_names,
    )
    quant = quantize.quantize(mol.xyz)
    err = quantize.max_error(mol.xyz, quant)
    recipe = _build_recipe(args)

    meta = {
        "title": args.title or Path(args.input).stem,
        "source": os.path.basename(args.input),
        "created": _dt.datetime.now(_dt.timezone.utc).isoformat(timespec="seconds"),
    }
    payload = fmt.build_payload(
        topology=loader.to_topology_dict(mol),
        quant=quant,
        representations=recipe["representations"],
        labels=recipe["labels"],
        view=recipe["view"],
        meta=meta,
        compression="none" if args.no_gzip else "gzip",
    )

    out = args.output or (Path(args.input).with_suffix(".html").name)
    written = html.write_output(payload, out, meta["title"], split=args.split)

    total = sum(os.path.getsize(p) for p in written)
    print(f"PicoViz: {mol.n_frames} frame(s), {mol.n_atoms} atoms, quant error {err:.4f} A")
    for p in written:
        print(f"  wrote {p} ({os.path.getsize(p):,} bytes)")
    print(f"  total {total:,} bytes")
    return 0


def cmd_inspect(args) -> int:
    payload = fmt.loads(Path(args.file).read_text())
    topo = payload["topology"]
    coords = payload["coords"]
    print(f"format {payload['format']} v{payload['version']}  compression={payload['compression']}")
    print(f"title:  {payload['meta'].get('title')}")
    print(f"atoms:  {topo['n_atoms']}   residues: {topo['residues']['n']}   chains: {topo['chains']}")
    print(f"frames: {coords['n_frames']}   encoding: {coords['encoding']}")
    print(f"reps:   {len(payload['representations'])}   labels: {len(payload['labels'])}")
    size = len(json.dumps(payload))
    print(f"payload JSON: {size:,} bytes")
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="picoviz", description="Lightweight molecular web viewer builder")
    p.add_argument("--version", action="version", version=f"picoviz {__version__}")
    sub = p.add_subparsers(dest="cmd", required=True)

    b = sub.add_parser("build", help="convert a structure/trajectory to a viewer HTML page")
    b.add_argument("input", help="structure or trajectory (pdb/xtc/dcd/h5/trr/nc/...)")
    b.add_argument("--top", help="topology file for coordinate-only trajectories")
    b.add_argument("-o", "--output", help="output .html path (default: <input>.html)")
    b.add_argument("--recipe", help="JSON recipe file (representations/labels/view)")
    b.add_argument("--preset", choices=["protein-ligand", "trajectory", "spheres"])
    b.add_argument("--select", action="append", help="SELECTORS=STYLE[:COLOR[:RADIUS]] (repeatable)")
    b.add_argument("--label", action="append", help="TEXT@x,y,z (repeatable)")
    b.add_argument("--stride", type=int, default=1, help="keep every Nth frame")
    b.add_argument("--frames", help="frame range A:B")
    b.add_argument("--no-water", action="store_true")
    b.add_argument("--no-hydrogens", action="store_true")
    b.add_argument("--no-names", action="store_true", help="drop atom names (smaller file)")
    b.add_argument("--split", action="store_true", help="write page + separate .pvz data file")
    b.add_argument("--no-gzip", action="store_true", help="disable gzip of binary buffers")
    b.add_argument("--background", default="white")
    b.add_argument("--quality", choices=["low", "medium", "high", "ultra"],
                   help="polygon detail (no file-size cost; default medium=12)")
    b.add_argument("--vibrance", type=float,
                   help="spectrum color saturation 0-1 (default 0.8; lower = more muted)")
    b.add_argument("--title")
    b.set_defaults(func=cmd_build)

    i = sub.add_parser("inspect", help="summarize an .pvz payload or page")
    i.add_argument("file", help=".pvz file to inspect")
    i.set_defaults(func=cmd_inspect)

    return p


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return args.func(args)
    except (ValueError, OSError) as e:
        print(f"picoviz: error: {e}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
