"""Coordinate quantization: per-axis int16 fixed-point with a global bounding box.

Storing MD coordinates as int16 (2 bytes) instead of float32 (4 bytes) or ASCII
(~8 bytes) halves the raw payload and — because quantized integers of a smooth
trajectory have small high bits — compresses far better under gzip.

The mapping is stable across all frames (one global bounding box) so that playback
does not jitter. For an axis with extent ``E`` the precision is ``E / 65535``; for a
100 A box that is ~0.0015 A, well below MD thermal noise.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

UINT16_MAX = 65535
INT16_OFFSET = 32768  # map uint16 [0, 65535] <-> int16 [-32768, 32767]


@dataclass
class QuantizedCoords:
    """Container for quantized coordinates and the parameters to decode them."""

    data: np.ndarray  # int16, shape (n_frames, n_atoms, 3)
    minimum: np.ndarray  # float64, shape (3,)
    scale: np.ndarray  # float64, shape (3,)

    @property
    def n_frames(self) -> int:
        return int(self.data.shape[0])

    @property
    def n_atoms(self) -> int:
        return int(self.data.shape[1])


def quantize(xyz: np.ndarray) -> QuantizedCoords:
    """Quantize ``xyz`` (n_frames, n_atoms, 3) in Angstrom to int16 fixed point."""
    xyz = np.asarray(xyz, dtype=np.float64)
    if xyz.ndim != 3 or xyz.shape[2] != 3:
        raise ValueError(f"expected xyz shape (n_frames, n_atoms, 3), got {xyz.shape}")
    if not np.isfinite(xyz).all():
        raise ValueError("coordinates contain non-finite values (NaN/Inf)")

    flat = xyz.reshape(-1, 3)
    minimum = flat.min(axis=0)
    maximum = flat.max(axis=0)
    extent = maximum - minimum
    # Avoid divide-by-zero for degenerate (flat) axes; such an axis maps everything to 0.
    scale = np.where(extent > 0, extent / UINT16_MAX, 1.0)

    q = np.round((xyz - minimum) / scale)
    np.clip(q, 0, UINT16_MAX, out=q)
    data = (q - INT16_OFFSET).astype(np.int16)
    return QuantizedCoords(data=data, minimum=minimum, scale=scale)


def dequantize(coords: QuantizedCoords) -> np.ndarray:
    """Inverse of :func:`quantize`; returns float64 (n_frames, n_atoms, 3)."""
    q = coords.data.astype(np.float64) + INT16_OFFSET
    return q * coords.scale + coords.minimum


def max_error(xyz: np.ndarray, coords: QuantizedCoords) -> float:
    """Maximum absolute per-coordinate round-trip error, in Angstrom."""
    return float(np.max(np.abs(np.asarray(xyz, dtype=np.float64) - dequantize(coords))))
