import numpy as np
import pytest

from picoviz import format as fmt
from picoviz import quantize


def _toy_topology(n_atoms=6, n_res=2):
    return {
        "_element": np.array([6, 7, 8, 6, 1, 16], dtype=np.uint8)[:n_atoms],
        "_resSeq": np.arange(1, n_res + 1, dtype=np.int32),
        "_chainIdx": np.zeros(n_res, dtype=np.uint8),
        "_atomStart": np.array([0, 3, 6], dtype=np.int32)[: n_res + 1],
        "_bonds": np.array([0, 1, 1, 2], dtype=np.int32),
        "_hetatm": np.array([0, 0, 0, 1, 1, 1], dtype=np.uint8)[:n_atoms],
        "names": ["N", "CA", "C", "C1", "H", "S"][:n_atoms],
        "resName": ["GLY", "LIG"][:n_res],
        "chains": ["A"],
    }


@pytest.mark.parametrize("compression", ["none", "gzip"])
def test_buffer_roundtrip(compression):
    arr = np.arange(20, dtype=np.int16) - 5
    b64 = fmt.encode_buffer(arr, "int16", compression == "gzip")
    back = fmt.decode_buffer(b64, "int16", compression == "gzip")
    assert np.array_equal(arr, back)


@pytest.mark.parametrize("compression", ["none", "gzip"])
def test_payload_roundtrip(compression):
    topo = _toy_topology()
    xyz = np.random.default_rng(1).uniform(-10, 10, size=(4, 6, 3))
    q = quantize.quantize(xyz)
    payload = fmt.build_payload(
        topology=topo, quant=q, representations=[{"sel": {}, "style": "sphere"}],
        labels=[], view={"background": "white"}, meta={"title": "t"},
        compression=compression,
    )
    text = fmt.dumps(payload)
    parsed = fmt.loads(text)

    assert parsed["topology"]["n_atoms"] == 6
    assert parsed["topology"]["chains"] == ["A"]
    assert parsed["coords"]["n_frames"] == 4

    element = fmt.decode_buffer(parsed["topology"]["element"], "uint8", compression == "gzip")
    assert np.array_equal(element, topo["_element"])

    coords = fmt.decode_coords(parsed)
    assert coords.shape == (4, 6, 3)
    assert np.max(np.abs(coords - xyz)) < 0.01


def test_loads_rejects_foreign_payload():
    with pytest.raises(ValueError):
        fmt.loads('{"format":"3dmol","version":1}')
    with pytest.raises(ValueError):
        fmt.loads('{"format":"picoviz","version":999}')


def test_gzip_smaller_for_realistic_structure():
    # A real molecule is a bonded chain: consecutive atoms are ~1.5 A apart, so quantized
    # coordinates have strong spatial locality that gzip exploits (unlike i.i.d. noise).
    rng = np.random.default_rng(2)
    steps = rng.normal(0, 1.5, size=(500, 3))
    walk = np.cumsum(steps, axis=0)  # random-walk backbone
    xyz = np.broadcast_to(walk, (60, 500, 3)).copy()
    xyz += rng.normal(0, 0.05, size=xyz.shape)  # small per-frame thermal wiggle
    q = quantize.quantize(xyz)
    raw = fmt.encode_buffer(q.data.reshape(-1), "int16", False)
    gz = fmt.encode_buffer(q.data.reshape(-1), "int16", True)
    assert len(gz) < len(raw)
