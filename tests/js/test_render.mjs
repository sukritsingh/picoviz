// Node tests for the renderer's pure helpers (marching cubes, ribbon cross-section dims).
// Run: node --test tests/js/test_render.mjs
import { test } from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const PicoViz = require(join(here, "..", "..", "viewer", "picoviz.js"));

test("marching cubes on a single Gaussian yields a closed surface near the atom", () => {
  const n = 16, sp = 0.5, mn = [-4, -4, -4], slab = n * n;
  const field = new Float32Array(n * n * n);
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const wx = mn[0] + x*sp, wy = mn[1] + y*sp, wz = mn[2] + z*sp;
    field[z*slab + y*n + x] = Math.exp(-(wx*wx + wy*wy + wz*wz) / (1.7*1.7));
  }
  const out = [];
  PicoViz._test.marchingCubes(field, n, n, n, mn, sp, 0.6, out);
  assert.ok(out.length > 0, "no triangles produced");
  assert.equal(out.length % 18, 0, "each triangle is 3 verts x 6 floats");
  const nv = out.length / 6;
  let maxr = 0;
  for (let v = 0; v < nv; v++) {
    const x = out[v*6], y = out[v*6+1], z = out[v*6+2];
    maxr = Math.max(maxr, Math.hypot(x, y, z));
  }
  assert.ok(maxr < 3.0, "surface should hug the atom, got radius " + maxr);
  // normals are unit length (or zero at flat spots)
  for (let v = 0; v < nv; v++) {
    const L = Math.hypot(out[v*6+3], out[v*6+4], out[v*6+5]);
    assert.ok(L === 0 || Math.abs(L - 1) < 1e-3, "non-unit normal " + L);
  }
});

test("marching cubes: empty field produces no triangles", () => {
  const n = 8, out = [];
  PicoViz._test.marchingCubes(new Float32Array(n*n*n), n, n, n, [0,0,0], 1, 0.6, out);
  assert.equal(out.length, 0);
});

test("ribbon cross-section: helix/sheet are wider and flatter than coil", () => {
  const coil = PicoViz._test.ssDims(0), helix = PicoViz._test.ssDims(1), sheet = PicoViz._test.ssDims(2);
  assert.ok(helix[0] > coil[0] && sheet[0] > coil[0], "helix/sheet wider");
  assert.ok(helix[1] < coil[1] && sheet[1] < coil[1], "helix/sheet flatter");
});

// A helical polyline (the hard case for the old sign-flip framing).
function helix(n, twist) {
  const pts = [], tans = [];
  for (let i = 0; i < n; i++) {
    const a = i * (1.7 + (twist || 0));
    pts.push([Math.cos(a) * 2.3, Math.sin(a) * 2.3, i * 1.5]);
  }
  for (let i = 0; i < n; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[Math.min(n - 1, i + 1)];
    const t = [p1[0]-p0[0], p1[1]-p0[1], p1[2]-p0[2]];
    const L = Math.hypot(...t); tans.push([t[0]/L, t[1]/L, t[2]/L]);
  }
  return { pts, tans };
}

test("RMF normals are unit length and perpendicular to their tangents", () => {
  const { pts, tans } = helix(40);
  const N = PicoViz._test.rmfNormals(pts, tans, null);
  for (let i = 0; i < N.length; i++) {
    assert.ok(Math.abs(Math.hypot(...N[i]) - 1) < 1e-6, "non-unit normal");
    const d = N[i][0]*tans[i][0] + N[i][1]*tans[i][1] + N[i][2]*tans[i][2];
    assert.ok(Math.abs(d) < 1e-6, "normal not perpendicular to tangent");
  }
});

test("spectrum saturation is tunable and lower = more muted", () => {
  const sc = PicoViz._test.spectrumColor;
  const spread = c => Math.max(...c) - Math.min(...c);
  assert.ok(spread(sc(0.5, 0.9, 0.9)) > spread(sc(0.5, 0.3, 0.9)), "lower sat = less spread");
  assert.ok(spread(sc(0.5, 0.0, 0.9)) < 1e-6, "zero saturation is gray");
  // default (muted) saturation should be below the old 0.9
  const d = sc(0.5), full = sc(0.5, 0.9, 0.95);
  assert.ok(spread(d) < spread(full), "default is more muted than full-saturation");
});

test("stick joint spheres: one per atom, radius = stick radius, tagged joint", () => {
  const colorFn = () => [0, 0, 0];
  const stick = PicoViz._test.stickJointSpheres([0, 1, 2], "stick", 0.25, colorFn);
  assert.equal(stick.length, 3);
  for (const s of stick) { assert.equal(s.radius, 0.25); assert.equal(s.joint, true); }
  const bs = PicoViz._test.stickJointSpheres([0, 1], "ball+stick", 0.25, colorFn);
  for (const s of bs) { assert.ok(Math.abs(s.radius - 0.425) < 1e-9); assert.equal(s.joint, false); }
});

test("hydrogen scaling shrinks non-joint H, exempts stick joints and heavy atoms", () => {
  const element = new Uint8Array([1, 6, 1]);  // H, C, H
  const spheres = [
    { index: 0, radius: 1.0, joint: false },  // H sphere-rep -> shrink
    { index: 1, radius: 1.0, joint: false },  // C -> unchanged
    { index: 2, radius: 1.0, joint: true },   // H stick joint -> exempt
  ];
  PicoViz._test.applyHydrogenScale(spheres, element);
  assert.ok(Math.abs(spheres[0].radius - 0.33) < 1e-9, "H sphere shrunk to 1/3");
  assert.equal(spheres[1].radius, 1.0, "heavy atom unchanged");
  assert.equal(spheres[2].radius, 1.0, "stick joint exempt");
});

test("pointer geometry: distance and midpoint of two touch points", () => {
  const a = { x: 0, y: 0 }, b = { x: 3, y: 4 };
  assert.equal(PicoViz._test.ptDist(a, b), 5, "3-4-5 distance");
  const m = PicoViz._test.ptMid(a, b);
  assert.deepEqual([m.x, m.y], [1.5, 2], "midpoint");
});

test("pinch-to-zoom: fingers apart zoom in, together zoom out", () => {
  const f = PicoViz._test.pinchZoomFactor;
  // fingers move apart (100 -> 200 px): factor < 1 shrinks camera distance = zoom in
  assert.ok(f(100, 200) < 1, "pinch out should zoom in (factor < 1)");
  // fingers move together (200 -> 100 px): factor > 1 grows camera distance = zoom out
  assert.ok(f(200, 100) > 1, "pinch in should zoom out (factor > 1)");
  // no change is a no-op
  assert.ok(Math.abs(f(150, 150) - 1) < 1e-9, "no spread = no zoom");
  // guards divide-by-zero when the two pointers coincide
  assert.ok(Number.isFinite(f(100, 0)), "coincident pointers stay finite");
});

// Drive the real _bindControls event wiring against a fake canvas (no DOM/WebGL needed).
// This is the integration guard that the pointer handlers rotate and zoom the camera — the
// behavior phones were missing before touch support existed.
test("pointer controls: one-pointer drag rotates, two-pointer pinch zooms", () => {
  const listeners = {};
  const canvas = {
    addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); },
    setPointerCapture() {}, releasePointerCapture() {},
  };
  const viewer = {
    canvas,
    rot: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1],
    distance: 100,
    target: [0, 0, 0],
  };
  PicoViz.Viewer.prototype._bindControls.call(viewer);
  const fire = (type, props) => {
    for (const fn of (listeners[type] || []))
      fn(Object.assign({ preventDefault() {}, button: 0, pointerType: "touch" }, props));
  };

  // one finger dragging horizontally must change the orientation matrix (rotate)
  const rot0 = viewer.rot.slice();
  fire("pointerdown", { pointerId: 1, clientX: 100, clientY: 100 });
  fire("pointermove", { pointerId: 1, clientX: 140, clientY: 100 });
  assert.ok(viewer.rot.some((v, i) => Math.abs(v - rot0[i]) > 1e-6), "one-finger drag rotated");
  fire("pointerup", { pointerId: 1 });

  // two fingers spreading apart must reduce the camera distance (pinch to zoom in)
  const d0 = viewer.distance;
  fire("pointerdown", { pointerId: 1, clientX: 100, clientY: 100 });
  fire("pointerdown", { pointerId: 2, clientX: 120, clientY: 100 }); // start 20 px apart
  fire("pointermove", { pointerId: 2, clientX: 200, clientY: 100 }); // now 100 px apart
  assert.ok(viewer.distance < d0, "pinch apart zoomed in (distance decreased)");
  fire("pointerup", { pointerId: 1 });
  fire("pointerup", { pointerId: 2 });

  // right-mouse drag pans (moves the camera target) instead of rotating
  const rotBeforePan = viewer.rot.slice(), target0 = viewer.target.slice();
  fire("pointerdown", { pointerId: 3, clientX: 100, clientY: 100, button: 2, pointerType: "mouse" });
  fire("pointermove", { pointerId: 3, clientX: 130, clientY: 120, button: 2, pointerType: "mouse" });
  assert.ok(viewer.target.some((v, i) => Math.abs(v - target0[i]) > 1e-9), "right-drag panned target");
  assert.deepEqual(viewer.rot, rotBeforePan, "right-drag did not rotate");
  fire("pointerup", { pointerId: 3 });
});

test("RMF framing is temporally stable (this is the anti-flicker property)", () => {
  // The frames of a curve and of a tiny perturbation of it must stay close everywhere;
  // the old per-residue sign-flip framing could invert a whole downstream section here.
  const base = helix(40);
  const N0 = PicoViz._test.rmfNormals(base.pts, base.tans, [1, 0, 0]);
  // perturb every point by ~0.02 A (a single MD timestep of thermal wiggle)
  const pts = base.pts.map((p, i) => [p[0] + 0.02*Math.sin(i), p[1] + 0.02*Math.cos(i), p[2]]);
  const tans = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i-1)], b = pts[Math.min(pts.length-1, i+1)];
    const t = [b[0]-a[0], b[1]-a[1], b[2]-a[2]], L = Math.hypot(...t);
    tans.push([t[0]/L, t[1]/L, t[2]/L]);
  }
  const N1 = PicoViz._test.rmfNormals(pts, tans, [1, 0, 0]);
  let maxAngle = 0;
  for (let i = 0; i < N0.length; i++) {
    const dp = Math.max(-1, Math.min(1, N0[i][0]*N1[i][0] + N0[i][1]*N1[i][1] + N0[i][2]*N1[i][2]));
    maxAngle = Math.max(maxAngle, Math.acos(dp));
  }
  // no frame flips by ~180 deg anywhere; the change stays small along the whole curve
  assert.ok(maxAngle < 0.3, "frames jumped by " + (maxAngle * 180 / Math.PI).toFixed(0) + " deg");
});
