import numpy as np
import pytest

from picoviz import quantize


def test_roundtrip_within_tolerance():
    rng = np.random.default_rng(0)
    xyz = rng.uniform(-50, 50, size=(10, 200, 3)).astype(np.float64)
    q = quantize.quantize(xyz)
    err = quantize.max_error(xyz, q)
    # error is bounded by half the per-axis step
    step = q.scale.max()
    assert err <= step
    assert err < 0.01  # for a 100 A box, precision is ~0.0015 A


def test_dtype_and_shape():
    xyz = np.zeros((3, 5, 3))
    xyz[..., 0] = np.linspace(0, 10, 5)
    q = quantize.quantize(xyz)
    assert q.data.dtype == np.int16
    assert q.data.shape == (3, 5, 3)
    assert q.n_frames == 3 and q.n_atoms == 5


def test_degenerate_axis_does_not_crash():
    # all atoms share the same y and z -> those axes are flat
    xyz = np.zeros((2, 4, 3))
    xyz[..., 0] = [0, 1, 2, 3]
    q = quantize.quantize(xyz)
    back = quantize.dequantize(q)
    assert np.allclose(back[..., 1], 0)
    assert np.allclose(back[..., 2], 0)
    assert quantize.max_error(xyz, q) < 1e-6


def test_single_atom_single_frame():
    xyz = np.array([[[1.23, 4.56, 7.89]]])
    q = quantize.quantize(xyz)
    assert quantize.max_error(xyz, q) < 1e-6


def test_rejects_non_finite():
    xyz = np.zeros((1, 2, 3))
    xyz[0, 0, 0] = np.nan
    with pytest.raises(ValueError):
        quantize.quantize(xyz)


def test_rejects_bad_shape():
    with pytest.raises(ValueError):
        quantize.quantize(np.zeros((5, 3)))
