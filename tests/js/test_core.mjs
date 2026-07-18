// Node test for picoviz.core.js — pins the Python<->JS format contract.
// Run: node --test tests/js/
import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const Core = require(join(here, "..", "..", "viewer", "picoviz.core.js"));

// A payload written by the Python side (see tests/js/fixture.json), or built inline.
const fixturePath = join(here, "fixture.json");
const payload = JSON.parse(readFileSync(fixturePath, "utf8"));

test("decodeSystem returns expected topology", async () => {
  const sys = await Core.decodeSystem(payload);
  assert.equal(sys.nAtoms, payload.topology.n_atoms);
  assert.equal(sys.coords.nFrames, payload.coords.n_frames);
  assert.ok(sys.chains.length >= 1);
});

test("coordinates dequantize within tolerance of the reference", async () => {
  const sys = await Core.decodeSystem(payload);
  const out = new Float32Array(sys.nAtoms * 3);
  Core.frameCoords(sys.coords, 0, out);
  const ref = payload._ref_frame0; // plain float coords Python embedded for the test
  let maxErr = 0;
  for (let i = 0; i < ref.length; i++) maxErr = Math.max(maxErr, Math.abs(out[i] - ref[i]));
  assert.ok(maxErr < 0.02, "max error " + maxErr);
});

test("selection engine: chain and hetflag", async () => {
  const sys = await Core.decodeSystem(payload);
  const all = Core.selectAtoms(sys, {});
  assert.equal(all.length, sys.nAtoms);
  const het = Core.selectAtoms(sys, { hetflag: true });
  const prot = Core.selectAtoms(sys, { protein: true });
  assert.equal(het.length + prot.length, sys.nAtoms); // partition for this fixture
  const chainA = Core.selectAtoms(sys, { chain: sys.chains[0] });
  assert.ok(chainA.length > 0 && chainA.length <= sys.nAtoms);
});

test("element selection matches CPK symbols", async () => {
  const sys = await Core.decodeSystem(payload);
  const carbons = Core.selectAtoms(sys, { element: "C" });
  for (const i of carbons) assert.equal(Core.elementInfo(sys.element[i])[0], "C");
});

test("optional ribbon/water fields decode", async () => {
  const sys = await Core.decodeSystem(payload);
  assert.ok(sys.ss && sys.ss.length === payload.topology.residues.n);
  assert.ok(sys.caIndex && sys.caIndex[0] >= 0, "protein residue has a CA index");
  assert.ok(sys.oIndex && sys.oIndex[0] >= 0, "protein residue has an O index");
  // the fixture has no water atoms
  assert.equal(Core.selectAtoms(sys, { water: true }).length, 0);
});
