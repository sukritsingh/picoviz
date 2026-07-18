import os

import numpy as np
import pytest

from picoviz import format as fmt
from picoviz import loader, quantize, scene

MENIN = os.path.join(os.path.dirname(__file__), "..", "examples", "data", "menin.pdb")
TRAJ = os.path.join(os.path.dirname(__file__), "data", "traj3.pdb")
_menin = pytest.mark.skipif(not os.path.exists(MENIN), reason="menin fixture missing")
_traj = pytest.mark.skipif(not os.path.exists(TRAJ), reason="traj fixture missing")


@_menin
def test_hetero_classification_detects_ligand():
    # Regression for the ligand bug: MDTraj classifies UNK as protein, so name-based
    # classification must flag it. Previously hetatm.sum() was 0.
    mol = loader.load(MENIN)
    assert mol.hetatm.sum() > 0
    assert "UNK" in set(mol.resName)
    # protein GLY is not hetero
    gly = [r for r in range(len(mol.resName)) if mol.resName[r] == "GLY"][0]
    for i in range(mol.atomStart[gly], mol.atomStart[gly + 1]):
        assert mol.hetatm[i] == 0


@_menin
def test_ligand_has_inferred_bonds():
    mol = loader.load(MENIN)
    het = set(np.nonzero(mol.hetatm == 1)[0].tolist())
    pairs = mol.bonds.reshape(-1, 2)
    lig_bonds = [p for p in pairs if p[0] in het and p[1] in het]
    assert len(lig_bonds) > 10  # revumenib is a connected multi-ring ligand


@_menin
def test_secondary_structure_assigned():
    mol = loader.load(MENIN)
    assert mol.ss.shape[0] == len(mol.resName)
    assert set(np.unique(mol.ss).tolist()) <= {0, 1, 2}
    assert (mol.ss == 1).sum() > 0  # menin is largely helical
    assert (mol.caIndex >= 0).sum() > 0
    assert (mol.oIndex >= 0).sum() > 0


@_traj
def test_backbone_indices_point_to_named_atoms():
    mol = loader.load(TRAJ)
    checked = 0
    for r in range(len(mol.resName)):
        ca = int(mol.caIndex[r])
        if ca >= 0 and mol.names:
            assert mol.names[ca] == "CA"
            checked += 1
    assert checked > 0


@_traj
def test_optional_fields_serialized():
    mol = loader.load(TRAJ)
    payload = fmt.build_payload(
        topology=loader.to_topology_dict(mol),
        quant=quantize.quantize(mol.xyz),
        representations=[], labels=[], view={}, meta={}, compression="gzip",
    )
    res = payload["topology"]["residues"]
    assert "ss" in res and "caIndex" in res and "oIndex" in res
    assert "water" in payload["topology"]
    # round-trip the SS buffer
    ss = fmt.decode_buffer(res["ss"], "uint8", True)
    assert np.array_equal(ss, mol.ss)


def test_surface_select_sugar():
    rep = scene.parse_select("chainA=surface:gray:0.75")
    assert rep["style"] == "surface"
    assert rep["color"] == "gray"
    assert rep["opacity"] == 0.75          # 3rd field is opacity for surfaces
    assert "radius" not in rep


def test_stick_select_still_radius():
    rep = scene.parse_select("chainB=stick:greenCarbon:0.3")
    assert rep["radius"] == 0.3 and "opacity" not in rep


def test_water_classification():
    # synthetic residues through the name sets
    assert "HOH" in loader.WATER
    assert "ALA" in loader.STANDARD_AA
    assert "UNK" not in loader.STANDARD_AA  # ligand, not protein


# --- render-quality (--quality) and spectrum vibrance (--vibrance) ---

def test_render_quality_map():
    assert scene.render_quality("medium")["ribbonSubdiv"] == 12
    ultra = scene.render_quality("ultra")
    assert ultra["ribbonSubdiv"] > scene.render_quality("high")["ribbonSubdiv"]
    assert "surfaceRes" in ultra
    with pytest.raises(ValueError):
        scene.render_quality("bogus")


@_traj
def test_quality_and_vibrance_in_payload(tmp_path):
    from picoviz import cli
    out = tmp_path / "q.html"
    cli.main(["build", TRAJ, "-o", str(out), "--split", "--quality", "high", "--vibrance", "0.6"])
    payload = fmt.loads((tmp_path / "q.pvz").read_text())
    assert payload["view"]["render"]["ribbonSubdiv"] == 18
    assert payload["view"]["render"]["cylinderSides"] == 16
    assert payload["view"]["spectrum"]["saturation"] == 0.6


@_traj
def test_polygon_count_does_not_bloat_file(tmp_path):
    # The headline property of --quality: geometry is built client-side, so raising polygon
    # counts must NOT change the output file size (only browser render cost).
    from picoviz import cli
    low, ultra = tmp_path / "low.html", tmp_path / "ultra.html"
    cli.main(["build", TRAJ, "-o", str(low), "--preset", "trajectory", "--quality", "low"])
    cli.main(["build", TRAJ, "-o", str(ultra), "--preset", "trajectory", "--quality", "ultra"])
    slow, sultra = low.stat().st_size, ultra.stat().st_size
    # sizes differ only by the tiny render-settings dict, well under 1%
    assert abs(slow - sultra) < 0.01 * slow
