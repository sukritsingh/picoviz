"""Generate tests/js/fixture.json — a deterministic payload for the node core tests.

Kept independent of MDTraj so the JS tests need only Python's stdlib + numpy + picoviz.
Embeds ``_ref_frame0`` (plain float coordinates) so JS can check dequantization.
"""

import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))
from picoviz import format as fmt  # noqa: E402
from picoviz import quantize  # noqa: E402

topo = {
    "_element": np.array([7, 6, 8, 6, 7, 16], dtype=np.uint8),  # N CA O C1 N1 S1
    "_resSeq": np.array([1, 2], dtype=np.int32),
    "_chainIdx": np.array([0, 1], dtype=np.uint8),
    "_atomStart": np.array([0, 3, 6], dtype=np.int32),
    "_bonds": np.array([0, 1, 1, 2, 3, 4], dtype=np.int32),
    "_hetatm": np.array([0, 0, 0, 1, 1, 1], dtype=np.uint8),
    "_water": np.array([0, 0, 0, 0, 0, 0], dtype=np.uint8),
    "_ss": np.array([1, 0], dtype=np.uint8),            # residue 0 helix, 1 coil
    "_caIndex": np.array([1, -1], dtype=np.int32),      # CA of protein residue
    "_oIndex": np.array([2, -1], dtype=np.int32),       # carbonyl O of protein residue
    "names": ["N", "CA", "O", "C1", "N1", "S1"],
    "resName": ["GLY", "LIG"],
    "chains": ["A", "B"],
}

rng = np.random.default_rng(7)
xyz = rng.uniform(-15, 15, size=(2, 6, 3))
q = quantize.quantize(xyz)

payload = fmt.build_payload(
    topology=topo, quant=q,
    representations=[{"sel": {"protein": True}, "style": "cartoon", "color": "spectrum"}],
    labels=[], view={"background": "white", "player": {"autoplay": False}},
    meta={"title": "fixture"}, compression="gzip",
)
payload["_ref_frame0"] = [float(v) for v in xyz[0].reshape(-1)]

out = os.path.join(os.path.dirname(__file__), "fixture.json")
with open(out, "w") as fh:
    json.dump(payload, fh)
print("wrote", out)
