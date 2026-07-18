import os

import pytest

from picoviz import cli, scene

DATA = os.path.join(os.path.dirname(__file__), "data", "traj3.pdb")
pytestmark = pytest.mark.skipif(not os.path.exists(DATA), reason="fixture missing")


def test_parse_select_sugar():
    rep = scene.parse_select("chainA=cartoon:spectrum")
    assert rep == {"sel": {"chain": "A"}, "style": "cartoon", "color": "spectrum"}
    rep2 = scene.parse_select("resi157chainA=stick:greenCarbon:0.3")
    assert rep2["sel"] == {"resi": 157, "chain": "A"}
    assert rep2["style"] == "stick" and rep2["radius"] == 0.3
    assert scene.parse_select("hetflag=sphere")["sel"] == {"hetflag": True}
    assert scene.parse_select("all=line")["sel"] == {}


def test_parse_select_rejects_bad_style():
    with pytest.raises(ValueError):
        scene.parse_select("chainA=wobble")


def test_parse_label_sugar():
    lb = scene.parse_label("PHE157@12.8,79.5,11.8")
    assert lb["text"] == "PHE157"
    assert lb["position"] == [12.8, 79.5, 11.8]


def test_build_standalone_html(tmp_path):
    out = tmp_path / "traj.html"
    rc = cli.main(["build", DATA, "-o", str(out), "--preset", "trajectory"])
    assert rc == 0
    assert out.exists()
    html = out.read_text()
    assert "PicoViz.create" in html
    assert 'id="picoviz-data"' in html
    # self-contained: viewer inlined, no external <script src=> / CDN references
    assert "<script src=" not in html
    assert 'src="http' not in html
    assert "3dmol.csb.pitt.edu" not in html
    assert "code.jquery.com" not in html


def test_build_is_much_smaller_than_multimodel_pdb(tmp_path):
    out = tmp_path / "traj.html"
    cli.main(["build", DATA, "-o", str(out), "--preset", "trajectory"])
    nmv_html = out.stat().st_size
    naive_pdb = os.path.getsize(DATA)  # a 3DMol page embeds ~this much PDB text verbatim
    # our whole self-contained page (viewer + data) should beat the raw multi-model PDB text
    assert nmv_html < 0.5 * naive_pdb


def test_split_output(tmp_path):
    out = tmp_path / "traj.html"
    cli.main(["build", DATA, "-o", str(out), "--preset", "trajectory", "--split"])
    assert out.exists()
    assert (tmp_path / "traj.pvz").exists()
    assert "fetch(" in out.read_text()


def test_inspect(tmp_path, capsys):
    data = tmp_path / "t.pvz"
    out = tmp_path / "t.html"
    cli.main(["build", DATA, "-o", str(out), "--preset", "trajectory", "--split"])
    cli.main(["inspect", str(tmp_path / "t.pvz")])
    captured = capsys.readouterr().out
    assert "frames:" in captured and "atoms:" in captured


def test_missing_topology_errors():
    rc = cli.main(["build", "/nonexistent/file.xtc"])
    assert rc == 2
