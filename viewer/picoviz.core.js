/* picoviz.core.js — pure, dependency-free logic shared by the viewer and the node tests.
 * Payload decoding (base64, optional native gzip), coordinate dequantization, element
 * tables (CPK color + VDW radius), and the selection engine. No DOM/WebGL here so it can
 * be unit-tested under node and pin the Python<->JS format contract.
 */
(function (root) {
  "use strict";

  // atomic number -> [symbol, cpkHex, vdwRadius(A)]. Fallback used for anything missing.
  var ELEMENTS = {
    1: ["H", 0xffffff, 1.10], 6: ["C", 0x909090, 1.70], 7: ["N", 0x3050f8, 1.55],
    8: ["O", 0xff0d0d, 1.52], 9: ["F", 0x90e050, 1.47], 11: ["Na", 0xab5cf2, 2.27],
    12: ["Mg", 0x8aff00, 1.73], 15: ["P", 0xff8000, 1.80], 16: ["S", 0xffff30, 1.80],
    17: ["Cl", 0x1ff01f, 1.75], 19: ["K", 0x8f40d4, 2.75], 20: ["Ca", 0x3dff00, 2.31],
    26: ["Fe", 0xe06633, 2.00], 30: ["Zn", 0x7d80b0, 2.10], 35: ["Br", 0xa62929, 1.85],
    53: ["I", 0x940094, 1.98], 0: ["X", 0x808080, 1.60]
  };
  var DEFAULT_ELEMENT = [0, ["X", 0xff69b4, 1.60]];

  function elementInfo(z) { return ELEMENTS[z] || DEFAULT_ELEMENT[1]; }

  function base64ToBytes(b64) {
    if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(b64, "base64"));
    var bin = atob(b64), n = bin.length, out = new Uint8Array(n);
    for (var i = 0; i < n; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // Returns Promise<Uint8Array>. Uses the browser/node-native DecompressionStream for gzip.
  function inflateIfNeeded(bytes, compressed) {
    if (!compressed) return Promise.resolve(bytes);
    if (typeof DecompressionStream === "undefined") {
      return Promise.reject(new Error("gzip payload but DecompressionStream is unavailable"));
    }
    var ds = new DecompressionStream("gzip");
    var stream = new Response(new Blob([bytes]).stream().pipeThrough(ds));
    return stream.arrayBuffer().then(function (buf) { return new Uint8Array(buf); });
  }

  function typedFromBytes(bytes, ctor) {
    // Copy so the underlying ArrayBuffer is correctly aligned/owned by the view.
    return new ctor(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  }

  function decodeField(b64, ctor, compressed) {
    return inflateIfNeeded(base64ToBytes(b64), compressed).then(function (bytes) {
      return typedFromBytes(bytes, ctor);
    });
  }

  // Decode a whole payload into a "system" with precomputed per-atom arrays for selection.
  function decodeSystem(payload) {
    var gz = payload.compression === "gzip";
    var topo = payload.topology, coords = payload.coords, res = topo.residues;
    var opt = function (b64, ctor) {
      return b64 != null ? decodeField(b64, ctor, gz) : Promise.resolve(null);
    };
    return Promise.all([
      decodeField(topo.element, Uint8Array, gz),
      decodeField(res.resSeq, Int32Array, gz),
      decodeField(res.chain, Uint8Array, gz),
      decodeField(res.atomStart, Int32Array, gz),
      decodeField(topo.bonds, Int32Array, gz),
      decodeField(topo.hetatm, Uint8Array, gz),
      decodeField(coords.data, Int16Array, gz),
      opt(topo.water, Uint8Array),
      opt(res.ss, Uint8Array),
      opt(res.caIndex, Int32Array),
      opt(res.oIndex, Int32Array)
    ]).then(function (a) {
      var element = a[0], resSeq = a[1], resChain = a[2], atomStart = a[3];
      var bonds = a[4], hetatm = a[5], qdata = a[6];
      var water = a[7], ss = a[8], caIndex = a[9], oIndex = a[10];
      var nAtoms = topo.n_atoms, nRes = res.n;

      // per-atom residue index and convenience arrays for the selection engine
      var atomRes = new Int32Array(nAtoms);
      for (var r = 0; r < nRes; r++) {
        for (var i = atomStart[r]; i < atomStart[r + 1]; i++) atomRes[i] = r;
      }

      return {
        nAtoms: nAtoms, nRes: nRes,
        element: element, names: topo.name || null,
        resSeq: resSeq, resName: res.resName, resChain: resChain,
        atomStart: atomStart, atomRes: atomRes,
        chains: topo.chains, bonds: bonds, hetatm: hetatm,
        water: water, ss: ss, caIndex: caIndex, oIndex: oIndex,
        coords: {
          nFrames: coords.n_frames, nAtoms: nAtoms,
          min: coords.min, scale: coords.scale, data: qdata
        },
        representations: payload.representations || [],
        labels: payload.labels || [],
        view: payload.view || {}
      };
    });
  }

  // Fill `out` (Float32Array length nAtoms*3) with Angstrom coords of `frame`.
  function frameCoords(coords, frame, out) {
    var nAtoms = coords.nAtoms, data = coords.data;
    var sx = coords.scale[0], sy = coords.scale[1], sz = coords.scale[2];
    var mnx = coords.min[0], mny = coords.min[1], mnz = coords.min[2];
    var base = frame * nAtoms * 3;
    for (var i = 0, o = 0; i < nAtoms; i++, o += 3) {
      out[o] = (data[base + o] + 32768) * sx + mnx;
      out[o + 1] = (data[base + o + 1] + 32768) * sy + mny;
      out[o + 2] = (data[base + o + 2] + 32768) * sz + mnz;
    }
    return out;
  }

  // Evaluate a selection dict against a system -> Int32Array of atom indices.
  function selectAtoms(sys, sel) {
    sel = sel || {};
    var keys = Object.keys(sel);
    var out = [];
    var chainWanted = null;
    if (sel.chain != null) chainWanted = sys.chains.indexOf(sel.chain);

    function asList(v) { return Array.isArray(v) ? v : [v]; }
    var resiSet = sel.resi != null ? asList(sel.resi).map(Number) : null;
    var resnSet = sel.resn != null ? asList(sel.resn) : null;
    var nameSet = sel.name != null ? asList(sel.name) : null;
    var elemSet = sel.element != null ? asList(sel.element) : null;
    var idxSet = sel.index != null ? asList(sel.index).map(Number) : null;

    for (var i = 0; i < sys.nAtoms; i++) {
      var r = sys.atomRes[i];
      if (keys.length === 0 || sel.all) { out.push(i); continue; }
      if (sel.hetflag === true && sys.hetatm[i] !== 1) continue;
      if (sel.hetflag === false && sys.hetatm[i] !== 0) continue;
      if (sel.protein === true && sys.hetatm[i] !== 0) continue;
      if (sel.water === true && !(sys.water && sys.water[i] === 1)) continue;
      if (sel.water === false && sys.water && sys.water[i] === 1) continue;
      if (chainWanted !== null && sys.resChain[r] !== chainWanted) continue;
      if (resiSet && resiSet.indexOf(sys.resSeq[r]) === -1) continue;
      if (resnSet && resnSet.indexOf(sys.resName[r]) === -1) continue;
      if (idxSet && idxSet.indexOf(i) === -1) continue;
      if (nameSet && (!sys.names || nameSet.indexOf(sys.names[i]) === -1)) continue;
      if (elemSet && elemSet.indexOf(elementInfo(sys.element[i])[0]) === -1) continue;
      out.push(i);
    }
    return Int32Array.from(out);
  }

  var api = {
    ELEMENTS: ELEMENTS,
    elementInfo: elementInfo,
    base64ToBytes: base64ToBytes,
    inflateIfNeeded: inflateIfNeeded,
    decodeField: decodeField,
    decodeSystem: decodeSystem,
    frameCoords: frameCoords,
    selectAtoms: selectAtoms
  };
  root.PicoVizCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
