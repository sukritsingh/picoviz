"""Serialize/deserialize the ``.pvz`` payload — the single source of truth for the schema.

Binary arrays are stored as base64 of little-endian typed arrays. When compression is
"gzip", each buffer is gzip-compressed *before* base64 (the browser decompresses with
the native ``DecompressionStream("gzip")``).
"""

from __future__ import annotations

import base64
import gzip
import json
from typing import Any

import numpy as np

FORMAT_NAME = "picoviz"
FORMAT_VERSION = 1


def encode_buffer(arr: np.ndarray, dtype: str, compress: bool) -> str:
    """Base64-encode a typed array as little-endian ``dtype``, optionally gzipped."""
    a = np.ascontiguousarray(arr, dtype=np.dtype(dtype).newbyteorder("<"))
    raw = a.tobytes()
    if compress:
        raw = gzip.compress(raw, compresslevel=9)
    return base64.b64encode(raw).decode("ascii")


def decode_buffer(b64: str, dtype: str, compressed: bool) -> np.ndarray:
    """Inverse of :func:`encode_buffer`."""
    raw = base64.b64decode(b64)
    if compressed:
        raw = gzip.decompress(raw)
    return np.frombuffer(raw, dtype=np.dtype(dtype).newbyteorder("<"))


def build_payload(
    *,
    topology: dict[str, Any],
    quant,  # QuantizedCoords
    representations: list[dict[str, Any]],
    labels: list[dict[str, Any]],
    view: dict[str, Any],
    meta: dict[str, Any],
    compression: str = "gzip",
) -> dict[str, Any]:
    """Assemble a complete ``.pvz`` payload dict from already-prepared components.

    ``topology`` must provide the raw arrays under private keys prefixed ``_``:
    ``_element`` (uint8), ``_resSeq`` (int32), ``_chainIdx`` (uint8), ``_atomStart``
    (int32), ``_bonds`` (int32 flat pairs), ``_hetatm`` (uint8 bitmask per atom), plus
    plain lists ``names``, ``resName``, ``chains``.
    """
    if compression not in ("none", "gzip"):
        raise ValueError(f"unknown compression {compression!r}")
    gz = compression == "gzip"

    residues = {
        "n": len(topology["resName"]),
        "resSeq": encode_buffer(topology["_resSeq"], "int32", gz),
        "resName": topology["resName"],
        "chain": encode_buffer(topology["_chainIdx"], "uint8", gz),
        "atomStart": encode_buffer(topology["_atomStart"], "int32", gz),
    }
    # Optional ribbon fields: per-residue SS + backbone atom indices.
    if topology.get("_ss") is not None:
        residues["ss"] = encode_buffer(topology["_ss"], "uint8", gz)
    if topology.get("_caIndex") is not None:
        residues["caIndex"] = encode_buffer(topology["_caIndex"], "int32", gz)
    if topology.get("_oIndex") is not None:
        residues["oIndex"] = encode_buffer(topology["_oIndex"], "int32", gz)

    topo_out: dict[str, Any] = {
        "n_atoms": int(topology["_element"].shape[0]),
        "element": encode_buffer(topology["_element"], "uint8", gz),
        "residues": residues,
        "chains": topology["chains"],
        "bonds": encode_buffer(topology["_bonds"], "int32", gz),
        "hetatm": encode_buffer(topology["_hetatm"], "uint8", gz),
    }
    if topology.get("_water") is not None:
        topo_out["water"] = encode_buffer(topology["_water"], "uint8", gz)
    if topology.get("names") is not None:
        topo_out["name"] = topology["names"]

    coords_out = {
        "encoding": "int16",
        "n_frames": quant.n_frames,
        "min": [float(v) for v in quant.minimum],
        "scale": [float(v) for v in quant.scale],
        "data": encode_buffer(quant.data.reshape(-1), "int16", gz),
    }

    return {
        "format": FORMAT_NAME,
        "version": FORMAT_VERSION,
        "meta": meta,
        "compression": compression,
        "topology": topo_out,
        "coords": coords_out,
        "representations": representations,
        "labels": labels,
        "view": view,
    }


def dumps(payload: dict[str, Any]) -> str:
    """Serialize a payload dict to a compact JSON string."""
    return json.dumps(payload, separators=(",", ":"))


def loads(text: str) -> dict[str, Any]:
    """Parse a payload JSON string and validate format/version."""
    payload = json.loads(text)
    if payload.get("format") != FORMAT_NAME:
        raise ValueError(f"not a picoviz payload (format={payload.get('format')!r})")
    if payload.get("version") != FORMAT_VERSION:
        raise ValueError(f"unsupported picoviz version {payload.get('version')!r}")
    return payload


def decode_coords(payload: dict[str, Any]) -> np.ndarray:
    """Reconstruct float64 coordinates (n_frames, n_atoms, 3) from a payload."""
    c = payload["coords"]
    compressed = payload.get("compression") == "gzip"
    q = decode_buffer(c["data"], "int16", compressed).astype(np.float64)
    n_frames = c["n_frames"]
    n_atoms = payload["topology"]["n_atoms"]
    q = q.reshape(n_frames, n_atoms, 3) + 32768
    return q * np.asarray(c["scale"]) + np.asarray(c["min"])
