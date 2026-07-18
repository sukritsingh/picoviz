"""Load structures/trajectories via MDTraj into PicoViz's topology + coordinate arrays.

MDTraj reads PDB, XTC, DCD, TRR, HDF5/H5, NetCDF, LH5, mol2, and more. Coordinate-only
formats (xtc/dcd/trr/netcdf) need a ``--top`` topology file; PDB and HDF5 are self-contained.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np

# Formats MDTraj can read only when given a separate topology.
COORD_ONLY_SUFFIXES = {".xtc", ".dcd", ".trr", ".nc", ".netcdf", ".binpos", ".dtr", ".lammpstrj"}


# Canonical residue-name sets. MDTraj's is_protein misclassifies ligands (e.g. UNK) and its
# is_nucleic raises NotImplementedError, so we classify by name ourselves.
STANDARD_AA = {
    "ALA", "ARG", "ASN", "ASP", "CYS", "GLN", "GLU", "GLY", "HIS", "ILE", "LEU", "LYS",
    "MET", "PHE", "PRO", "SER", "THR", "TRP", "TYR", "VAL",
    # protonation/tautomer and common modified variants that are still "protein"
    "HID", "HIE", "HIP", "HSD", "HSE", "HSP", "CYX", "CYM", "ASH", "GLH", "LYN", "TYM",
    "MSE", "SEC", "PYL", "ACE", "NME", "NMA", "FOR", "NH2",
}
NUCLEIC = {
    "A", "C", "G", "U", "T", "I",
    "DA", "DC", "DG", "DT", "DU", "DI", "RA", "RC", "RG", "RU",
    "A3", "A5", "C3", "C5", "G3", "G5", "U3", "U5", "T3", "T5",
}
WATER = {"HOH", "WAT", "H2O", "TIP", "TIP3", "TIP4", "TIP5", "SOL", "SPC", "DOD"}


@dataclass
class MolData:
    """Loaded molecule: topology arrays plus coordinates in Angstrom."""

    xyz: np.ndarray  # float32 (n_frames, n_atoms, 3), Angstrom
    element: np.ndarray  # uint8 atomic numbers (n_atoms,)
    names: list[str]  # atom names (n_atoms,)
    resSeq: np.ndarray  # int32 (n_res,)
    resName: list[str]  # (n_res,)
    chainIdx: np.ndarray  # uint8 (n_res,) index into chains
    atomStart: np.ndarray  # int32 (n_res + 1,) CSR residue -> atom range
    chains: list[str]  # chain id strings
    bonds: np.ndarray  # int32 (2 * n_bonds,) flat i,j with i<j
    hetatm: np.ndarray  # uint8 (n_atoms,) 1 = hetero (non-protein/nucleic)
    water: np.ndarray  # uint8 (n_atoms,) 1 = water
    ss: np.ndarray  # uint8 (n_res,) 0 coil / 1 helix / 2 sheet
    caIndex: np.ndarray  # int32 (n_res,) atom index of CA, -1 if none
    oIndex: np.ndarray  # int32 (n_res,) atom index of carbonyl O, -1 if none
    meta: dict[str, Any] = field(default_factory=dict)

    @property
    def n_atoms(self) -> int:
        return int(self.xyz.shape[1])

    @property
    def n_frames(self) -> int:
        return int(self.xyz.shape[0])


def _chain_label(index: int) -> str:
    """Fallback chain label A, B, ... Z, AA, ... when a chain has no id."""
    letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    if index < 26:
        return letters[index]
    return letters[index // 26 - 1] + letters[index % 26]


def load(
    path: str,
    top: str | None = None,
    *,
    stride: int = 1,
    frames: tuple[int | None, int | None] | None = None,
    no_water: bool = False,
    no_hydrogens: bool = False,
    keep_names: bool = True,
) -> MolData:
    """Load ``path`` (optionally with topology ``top``) into a :class:`MolData`."""
    import mdtraj as md  # imported lazily so the rest of the package has no hard dep

    if top is not None:
        traj = md.load(path, top=top)
    else:
        traj = md.load(path)

    # --- frame selection (before atom slicing is cheaper on memory) ---
    lo, hi = (frames or (None, None))
    if lo is not None or hi is not None or stride != 1:
        traj = traj[slice(lo, hi, stride if stride != 1 else None)]

    top_obj = traj.topology

    # --- atom filtering ---
    keep = np.ones(top_obj.n_atoms, dtype=bool)
    if no_water:
        is_water = np.fromiter(
            (a.residue.name.strip().upper() in WATER for a in top_obj.atoms),
            dtype=bool, count=top_obj.n_atoms,
        )
        keep &= ~is_water
    if no_hydrogens:
        is_h = np.fromiter(
            (a.element is not None and a.element.symbol == "H" for a in top_obj.atoms),
            dtype=bool,
            count=top_obj.n_atoms,
        )
        keep &= ~is_h
    if not keep.all():
        traj = traj.atom_slice(np.nonzero(keep)[0])
        top_obj = traj.topology

    return _from_mdtraj(traj, top_obj, keep_names=keep_names)


def _from_mdtraj(traj, top_obj, *, keep_names: bool) -> MolData:
    n_atoms = top_obj.n_atoms

    element = np.zeros(n_atoms, dtype=np.uint8)
    names = [""] * n_atoms
    hetatm = np.zeros(n_atoms, dtype=np.uint8)
    water = np.zeros(n_atoms, dtype=np.uint8)

    # residues (CSR layout), chains, and backbone atom indices for the ribbon
    resSeq: list[int] = []
    resName: list[str] = []
    chainIdx: list[int] = []
    atomStart: list[int] = [0]
    chain_labels: list[str] = []
    chain_lookup: dict[int, int] = {}
    ca_index: list[int] = []
    o_index: list[int] = []
    protein_res: list[bool] = []

    for res in top_obj.residues:
        cid = res.chain.index
        if cid not in chain_lookup:
            chain_lookup[cid] = len(chain_labels)
            label = getattr(res.chain, "chain_id", None) or _chain_label(len(chain_labels))
            chain_labels.append(str(label).strip() or _chain_label(len(chain_labels)))

        name = res.name.strip().upper()
        is_prot = name in STANDARD_AA
        is_nuc = name in NUCLEIC
        is_wat = name in WATER
        protein_res.append(is_prot)

        ca = o = -1
        for atom in res.atoms:
            i = atom.index
            element[i] = atom.element.number if atom.element is not None else 0
            names[i] = atom.name
            hetatm[i] = 0 if (is_prot or is_nuc) else 1
            water[i] = 1 if is_wat else 0
            if atom.name == "CA":
                ca = i
            elif atom.name == "O" or atom.name == "OC1" or atom.name == "O1":
                o = i

        resSeq.append(int(res.resSeq))
        resName.append(res.name)
        chainIdx.append(chain_lookup[cid])
        atomStart.append(atomStart[-1] + res.n_atoms)
        ca_index.append(ca if is_prot else -1)
        o_index.append(o if is_prot else -1)

    bonds = {
        (a.index, b.index) if a.index < b.index else (b.index, a.index)
        for a, b in top_obj.bonds
    }
    # MDTraj only bonds standard residues from templates; ligands/ions read from a plain PDB
    # (no CONECT) get none. Infer hetero-atom bonds by distance so ligand sticks render.
    bonds |= _infer_hetero_bonds(traj.xyz[0] * 10.0, element, hetatm)
    bonds_flat = (
        np.asarray(sorted(bonds), dtype=np.int32).reshape(-1) if bonds else np.zeros(0, np.int32)
    )

    ss = _secondary_structure(traj, np.asarray(protein_res, dtype=bool))
    xyz = np.ascontiguousarray(traj.xyz * 10.0, dtype=np.float32)  # nm -> Angstrom

    return MolData(
        xyz=xyz,
        element=element,
        names=names if keep_names else [],
        resSeq=np.asarray(resSeq, dtype=np.int32),
        resName=resName,
        chainIdx=np.asarray(chainIdx, dtype=np.uint8),
        atomStart=np.asarray(atomStart, dtype=np.int32),
        chains=chain_labels,
        bonds=bonds_flat,
        hetatm=hetatm,
        water=water,
        ss=ss,
        caIndex=np.asarray(ca_index, dtype=np.int32),
        oIndex=np.asarray(o_index, dtype=np.int32),
        meta={"n_frames": int(xyz.shape[0]), "n_atoms": n_atoms},
    )


# DSSP simplified codes -> our SS ints (0 coil / 1 helix / 2 sheet).
_SS_MAP = {"H": 1, "G": 1, "I": 1, "E": 2, "B": 2, "C": 0, "T": 0, "S": 0, " ": 0, "NA": 0}


def _secondary_structure(traj, protein_res: np.ndarray) -> np.ndarray:
    """Assign per-residue SS (0/1/2) from DSSP on frame 0; coil for non-protein/failure."""
    import mdtraj as md

    n_res = protein_res.shape[0]
    ss = np.zeros(n_res, dtype=np.uint8)
    try:
        codes = md.compute_dssp(traj[0], simplified=False)[0]
    except Exception:
        return ss
    for r in range(min(n_res, len(codes))):
        if protein_res[r]:
            ss[r] = _SS_MAP.get(codes[r], 0)
    return ss


# Covalent radii (Angstrom) by atomic number; fallback used for anything unlisted.
_COVALENT = {
    1: 0.31, 6: 0.76, 7: 0.71, 8: 0.66, 9: 0.57, 11: 1.66, 12: 1.41, 15: 1.07, 16: 1.05,
    17: 1.02, 19: 2.03, 20: 1.76, 26: 1.32, 30: 1.22, 35: 1.20, 53: 1.39,
}
_COVALENT_DEFAULT = 0.77


def _infer_hetero_bonds(xyz_ang: np.ndarray, element: np.ndarray, hetatm: np.ndarray) -> set:
    """Distance-based bonds for hetero atoms (ligands/ions/water) that lack template bonds.

    Only atom pairs where at least one atom is hetero are considered, so the protein's
    template bonding is left untouched and the search stays cheap.
    """
    het_idx = np.nonzero(hetatm == 1)[0]
    if het_idx.size == 0:
        return set()
    rcov = np.array([_COVALENT.get(int(z), _COVALENT_DEFAULT) for z in element])
    try:
        from scipy.spatial import cKDTree
    except Exception:
        return _infer_hetero_bonds_bruteforce(xyz_ang, rcov, het_idx)

    tree = cKDTree(xyz_ang)
    max_reach = float(rcov.max() + rcov[het_idx].max()) * 1.3
    bonds = set()
    for i in het_idx:
        for j in tree.query_ball_point(xyz_ang[i], max_reach):
            if j == i:
                continue
            d = float(np.linalg.norm(xyz_ang[i] - xyz_ang[j]))
            cutoff = (rcov[i] + rcov[j]) * 1.3
            if 0.4 < d <= cutoff:
                bonds.add((i, j) if i < j else (j, i))
    return bonds


def _infer_hetero_bonds_bruteforce(xyz_ang, rcov, het_idx) -> set:
    bonds = set()
    for i in het_idx:
        d = np.linalg.norm(xyz_ang - xyz_ang[i], axis=1)
        cutoff = (rcov + rcov[i]) * 1.3
        for j in np.nonzero((d > 0.4) & (d <= cutoff))[0]:
            bonds.add((int(i), int(j)) if i < j else (int(j), int(i)))
    return bonds


def to_topology_dict(mol: MolData) -> dict[str, Any]:
    """Adapt a :class:`MolData` to the dict expected by :func:`picoviz.format.build_payload`."""
    return {
        "_element": mol.element,
        "_resSeq": mol.resSeq,
        "_chainIdx": mol.chainIdx,
        "_atomStart": mol.atomStart,
        "_bonds": mol.bonds,
        "_hetatm": mol.hetatm,
        "_water": mol.water,
        "_ss": mol.ss,
        "_caIndex": mol.caIndex,
        "_oIndex": mol.oIndex,
        "names": mol.names if mol.names else None,
        "resName": mol.resName,
        "chains": mol.chains,
    }
