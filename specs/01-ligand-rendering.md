# Feature Spec 01 — Ligand / heteroatom rendering

## Problem

On the Menin + Revumenib page the ligand does not render at all (only the label appears).

## Root-cause diagnosis (measured)

The ligand is `UNK` in chain B (1 residue, ~70 atoms, **no `CONECT` records**, stored as
`ATOM` lines). Two independent bugs:

1. **Hetero classification is wrong.** `picoviz.loader` marked hetero atoms with
   `hetatm = not (res.is_protein or res.is_nucleic)`. In MDTraj 1.9.6:
   - `residue.is_protein` returns **True for `UNK`** (MDTraj treats it as an unknown amino
     acid), so the ligand was classified as protein.
   - `residue.is_nucleic` **raises `NotImplementedError`** — a latent crash that was only
     masked by short-circuit evaluation.
   Net effect: `hetflag` selected **0 atoms**, so the `hetflag=stick` representation drew
   nothing.

2. **The ligand has no bonds.** Even once selected, `stick` needs bonds. MDTraj only creates
   bonds for standard residues from templates; a template-less `UNK` read from a plain PDB
   gets none, so there is nothing to draw cylinders between. (We already added distance-based
   hetero-bond inference in the previous pass, but bug #1 meant it received an empty
   hetero-atom set.)

The reference page actually styles this ligand by **chain** (`{chain:'B'}`), and uses
`{hetflag:true}` for *other* heteroatoms — so a correct implementation must make **both**
`chainB` and `hetflag` select the ligand.

## Objectives

- `hetflag:true` selects ligands, ions, and water; `protein:true` selects standard amino
  acids; both must be correct without relying on MDTraj's `is_protein`/`is_nucleic`.
- Ligand `stick`/`ball+stick` renders with correctly inferred bonds and CPK/`*Carbon` colors.
- No regressions to protein bonding (keep MDTraj template bonds for standard residues).

## Design

### Residue classification by name (in `loader.py`)
Replace the MDTraj-flag logic with canonical name sets:

```
STANDARD_AA   = {ALA,ARG,ASN,ASP,CYS,GLN,GLU,GLY,HIS,ILE,LEU,LYS,MET,PHE,PRO,SER,
                 THR,TRP,TYR,VAL, plus common variants: HID,HIE,HIP,CYX,MSE,SEC,PYL,...}
NUCLEIC       = {A,C,G,U,T,DA,DC,DG,DT,DU,RA,RC,RG,RU, plus 5'/3' variants}
WATER         = {HOH,WAT,H2O,TIP,TIP3,TIP4,SOL,SPC}
```

Per residue:
- `is_protein_res = name in STANDARD_AA`
- `is_nucleic_res = name in NUCLEIC`
- `is_water_res   = name in WATER`
- `hetatm[atom] = 0 if (is_protein_res or is_nucleic_res) else 1`  → UNK, ligands, ions,
  water all become hetero.

Also store a per-atom `water` bit so a future `water` selector and the existing
"hide water spheres" idiom are expressible. (Water still counts as hetero.)

### Selection engine (already in `picoviz.core.js`)
`hetflag`, `protein` map onto the `hetatm` bit; `chain` already works. Add a `water`
selector keyed on the new water bit. No API change to recipes.

### Bond inference (already implemented, now actually exercised)
`_infer_hetero_bonds` runs over the (now non-empty) hetero set with covalent-radius cutoffs
(scipy KDTree, brute-force fallback). Verify it yields a connected ligand (~ n_atoms−1..+ring
bonds for revumenib).

## Tests
- `test_loader`: menin fixture → `hetatm.sum()` equals the ligand (+water) atom count, not 0;
  `resName`-based classification marks `GLY` protein and `UNK` hetero.
- `test_loader`: inferred ligand bonds are non-zero and connect only hetero atoms.
- `test_cli`: building menin with `--select 'hetflag=stick'` and with `--select 'chainB=stick'`
  both produce a payload whose stick rep selects > 0 atoms (assert via the JS selection engine
  in the node test, or by decoding hetatm in Python).
- Node `test_core`: `selectAtoms(sys,{hetflag:true})` and `{chain:'B'}` both non-empty on a
  fixture carrying a hetero residue.

## Acceptance
Menin page shows the revumenib ligand as green-carbon sticks at the binding site (verified by
screenshot); `hetflag` and `chainB` selections both target it.
