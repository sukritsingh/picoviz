import os

import numpy as np
import pytest

from picoviz import loader

DATA = os.path.join(os.path.dirname(__file__), "data", "traj3.pdb")
pytestmark = pytest.mark.skipif(not os.path.exists(DATA), reason="fixture missing")


def test_load_trajectory_pdb():
    mol = loader.load(DATA)
    assert mol.n_frames == 3
    assert mol.n_atoms > 1000
    # CSR residue table is consistent
    assert mol.atomStart[0] == 0
    assert mol.atomStart[-1] == mol.n_atoms
    assert len(mol.resName) == len(mol.resSeq) == len(mol.chainIdx)
    assert mol.xyz.dtype == np.float32
    # coordinates are in Angstrom (protein spans tens of A, not nm)
    span = mol.xyz[0].max(axis=0) - mol.xyz[0].min(axis=0)
    assert span.max() > 15


def test_stride_reduces_frames():
    mol = loader.load(DATA, stride=2)
    assert mol.n_frames == 2  # frames 0 and 2 of 3


def test_no_hydrogens_reduces_atoms():
    full = loader.load(DATA)
    noh = loader.load(DATA, no_hydrogens=True)
    assert noh.n_atoms < full.n_atoms
    assert 1 not in set(noh.element.tolist())  # atomic number 1 == hydrogen


def test_topology_dict_keys():
    mol = loader.load(DATA)
    d = loader.to_topology_dict(mol)
    for k in ("_element", "_resSeq", "_chainIdx", "_atomStart", "_bonds", "_hetatm", "resName", "chains"):
        assert k in d
