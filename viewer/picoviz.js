/* picoviz.js — the WebGL viewer runtime (depends on picoviz.core.js).
 * Renders sphere impostors (points), real low-poly cylinder meshes for sticks/bonds, a
 * backbone tube for "cartoon", and gl.LINES for "line". Trackball camera, trajectory
 * player, and HTML-overlay labels. WebGL1 baseline.
 */
(function (root) {
  "use strict";
  var Core = root.PicoVizCore || (typeof require !== "undefined" && require("./picoviz.core.js"));

  /* ---------- tiny vec/mat helpers (column-major mat4) ---------- */
  var M = {
    ident: function () { return [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]; },
    mul: function (a, b) {
      var o = new Array(16);
      for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) {
        o[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3];
      }
      return o;
    },
    perspective: function (fovy, aspect, near, far) {
      var f = 1/Math.tan(fovy/2), nf = 1/(near-far);
      return [f/aspect,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,2*far*near*nf,0];
    },
    translate: function (x, y, z) { var m = M.ident(); m[12]=x; m[13]=y; m[14]=z; return m; },
    transformPoint: function (m, p) {
      var w = m[3]*p[0]+m[7]*p[1]+m[11]*p[2]+m[15];
      return [(m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12])/w,
              (m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13])/w,
              (m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14])/w, w];
    },
    rotAxis: function (axis, ang) {
      var x=axis[0],y=axis[1],z=axis[2],l=Math.hypot(x,y,z)||1; x/=l;y/=l;z/=l;
      var c=Math.cos(ang),s=Math.sin(ang),t=1-c;
      return [t*x*x+c, t*x*y+z*s, t*x*z-y*s, 0,
              t*x*y-z*s, t*y*y+c, t*y*z+x*s, 0,
              t*x*z+y*s, t*y*z-x*s, t*z*z+c, 0, 0,0,0,1];
    }
  };
  function sub(a,b){return [a[0]-b[0],a[1]-b[1],a[2]-b[2]];}
  function add(a,b){return [a[0]+b[0],a[1]+b[1],a[2]+b[2]];}
  function scale(a,s){return [a[0]*s,a[1]*s,a[2]*s];}
  function cross(a,b){return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];}
  function norm(a){var l=Math.hypot(a[0],a[1],a[2])||1;return [a[0]/l,a[1]/l,a[2]/l];}

  /* ---------- pointer-gesture math (pure, unit-tested) ---------- */
  function ptDist(a, b){ return Math.hypot(a.x - b.x, a.y - b.y); }
  function ptMid(a, b){ return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  // Factor to multiply the camera distance by for a pinch from prevDist to curDist. Fingers
  // apart (curDist > prevDist) -> factor < 1 -> distance shrinks -> zoom in, matching wheel-up.
  function pinchZoomFactor(prevDist, curDist){ return prevDist / Math.max(curDist, 1e-3); }

  /* ---------- color ---------- */
  var _cssCanvas;
  function cssToRGB(str) {
    if (typeof str === "number") return [((str>>16)&255)/255,((str>>8)&255)/255,(str&255)/255];
    if (!_cssCanvas) { _cssCanvas = document.createElement("canvas"); _cssCanvas.width=_cssCanvas.height=1; }
    var ctx = _cssCanvas.getContext("2d");
    ctx.clearRect(0,0,1,1); ctx.fillStyle = "#000"; ctx.fillStyle = str; ctx.fillRect(0,0,1,1);
    var d = ctx.getImageData(0,0,1,1).data;
    return [d[0]/255, d[1]/255, d[2]/255];
  }
  function hsvToRGB(h,s,v){
    var i=Math.floor(h*6), f=h*6-i, p=v*(1-s), q=v*(1-f*s), t=v*(1-(1-f)*s);
    switch(i%6){case 0:return[v,t,p];case 1:return[q,v,p];case 2:return[p,v,t];
      case 3:return[p,q,v];case 4:return[t,p,v];default:return[v,p,q];}
  }
  var CHAIN_PALETTE = [[0.12,0.47,0.71],[1.0,0.5,0.05],[0.17,0.63,0.17],[0.84,0.15,0.16],
    [0.58,0.4,0.74],[0.55,0.34,0.29],[0.89,0.47,0.76],[0.5,0.5,0.5]];

  // Precompute the spectrum fraction (position within chain) for each residue.
  function residueSpectrum(sys) {
    var frac = new Float32Array(sys.nRes);
    var counts = {}, order = {};
    for (var r=0;r<sys.nRes;r++){ var c=sys.resChain[r]; counts[c]=(counts[c]||0)+1; }
    var seen = {};
    for (var r2=0;r2<sys.nRes;r2++){ var c2=sys.resChain[r2]; seen[c2]=(seen[c2]||0);
      var n=counts[c2]; frac[r2]= n>1 ? seen[c2]/(n-1) : 0.0; seen[c2]++; }
    return frac;
  }

  // Spectrum rainbow color for a fraction in [0,1] (blue -> red). Saturation/value default to
  // a slightly muted 0.76/0.9 (less "neon" than full HSV) and are tunable via view.spectrum.
  function spectrumColor(frac, sat, val){
    return hsvToRGB((1 - frac) * 0.66, sat != null ? sat : 0.76, val != null ? val : 0.9);
  }

  function makeColorFn(sys, colorSpec, spectrum, sat, val) {
    var solid = null, carbon = null;
    if (colorSpec == null || colorSpec === "element" || colorSpec === "cpk") { /* per element */ }
    else if (colorSpec === "spectrum") { solid = "spectrum"; }
    else if (colorSpec === "chain") { solid = "chain"; }
    else if (/Carbon$/.test(colorSpec)) {
      // generalized "<cssColor>Carbon": color carbons with the prefix, CPK for the rest
      carbon = cssToRGB(colorSpec.replace(/Carbon$/, ""));
    }
    else { solid = cssToRGB(colorSpec); }
    return function (i) {
      var r = sys.atomRes[i];
      if (solid === "spectrum") return spectrumColor(spectrum[r], sat, val);
      if (solid === "chain") return CHAIN_PALETTE[sys.resChain[r] % CHAIN_PALETTE.length];
      if (Array.isArray(solid)) return solid;
      var info = Core.elementInfo(sys.element[i]);
      if (carbon) return info[0] === "C" ? carbon : cssToRGB(info[1]);
      return cssToRGB(info[1]);
    };
  }

  // Cap/join spheres for stick reps: one per stick atom at the stick radius (ball+stick uses
  // larger balls). `joint:true` marks cylinder-matching caps so the hydrogen 1/3 rule skips them,
  // giving PyMOL/3DMol-style rounded joints and end caps instead of hollow open cylinders.
  function stickJointSpheres(atoms, style, srad, colorFn){
    var ball = style === "ball+stick", out = [];
    for (var b=0;b<atoms.length;b++){
      out.push({ index: atoms[b], color: colorFn(atoms[b]),
        radius: ball ? srad*1.7 : srad, joint: !ball });
    }
    return out;
  }

  // Shrink hydrogen spheres to 1/3 so heavy atoms dominate; skip cylinder-matching stick joints
  // (those must keep the cylinder radius).
  function applyHydrogenScale(spheres, element){
    for (var i=0;i<spheres.length;i++){
      if (!spheres[i].joint && element[spheres[i].index] === 1) spheres[i].radius *= 0.33;
    }
    return spheres;
  }

  /* ---------- shaders ---------- */
  var SPHERE_VS =
    "attribute vec3 aPos; attribute vec3 aColor; attribute float aRadius;" +
    "uniform mat4 uMV, uP; uniform float uH;" +
    "varying vec3 vColor, vEye; varying float vRad;" +
    "void main(){ vec4 e=uMV*vec4(aPos,1.0); vEye=e.xyz; vColor=aColor; vRad=aRadius;" +
    "gl_Position=uP*e; float d=max(-e.z,0.001); gl_PointSize=uP[1][1]*aRadius/d*uH; }";
  var SPHERE_FS =
    "#extension GL_EXT_frag_depth : enable\n" +
    "precision highp float;\n" +
    "uniform mat4 uP; uniform int uDepth;\n" +
    "varying vec3 vColor, vEye; varying float vRad;\n" +
    "void main(){\n" +
    "  vec2 p=gl_PointCoord*2.0-1.0; p.y=-p.y; float r2=dot(p,p);\n" +
    "  if(r2>1.0) discard; float z=sqrt(1.0-r2); vec3 n=vec3(p,z);\n" +
    "  vec3 L=normalize(vec3(0.3,0.4,1.0)); float diff=max(dot(n,L),0.0);\n" +
    "  float spec=pow(max(z,0.0),18.0)*0.4; vec3 col=vColor*(0.28+0.72*diff)+spec;\n" +
    "  gl_FragColor=vec4(col,1.0);\n" +
    "#ifdef GL_EXT_frag_depth\n" +
    "  if(uDepth==1){ vec3 fe=vEye+vec3(p*vRad, z*vRad);\n" +
    "    vec4 c=uP*vec4(fe,1.0); gl_FragDepthEXT=0.5+0.5*c.z/c.w; }\n" +
    "#endif\n" +
    "}";

  var MESH_VS =
    "attribute vec3 aPos, aNormal, aColor; uniform mat4 uMV, uP; uniform mat4 uN;" +
    "varying vec3 vColor, vN, vEye;" +
    "void main(){ vec4 e=uMV*vec4(aPos,1.0); vEye=e.xyz;" +
    "vN=normalize((uN*vec4(aNormal,0.0)).xyz); vColor=aColor; gl_Position=uP*e; }";
  var MESH_FS =
    "precision highp float; varying vec3 vColor, vN, vEye; uniform float uAlpha;" +
    "void main(){ vec3 N=normalize(vN); vec3 V=normalize(-vEye);" +
    // Orient the normal toward the viewer regardless of triangle winding — robust two-sided
    // lighting (gl_FrontFacing depends on winding, which our tube meshes don't guarantee).
    "if(dot(N,V)<0.0) N=-N;" +
    // key + fill + ambient so mid-value colors (e.g. gray cartoons) read bright enough,
    // while saturated spectrum colors stay vivid. Sum can exceed 1 and clamps on display.
    "vec3 L1=normalize(vec3(0.3,0.5,1.0)), L2=normalize(vec3(-0.4,0.1,0.6));" +
    "float key=max(dot(N,L1),0.0)*0.55, fill=max(dot(N,L2),0.0)*0.28;" +
    "vec3 H=normalize(L1+V); float spec=pow(max(dot(N,H),0.0),28.0)*0.25;" +
    "gl_FragColor=vec4(vColor*(0.5+key+fill)+spec,uAlpha); }";

  var LINE_VS = "attribute vec3 aPos, aColor; uniform mat4 uMV,uP; varying vec3 vColor;" +
    "void main(){ vColor=aColor; gl_Position=uP*uMV*vec4(aPos,1.0); }";
  var LINE_FS = "precision mediump float; varying vec3 vColor;" +
    "void main(){ gl_FragColor=vec4(vColor,1.0); }";

  function compile(gl, type, src) {
    var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
      throw new Error("shader: " + gl.getShaderInfoLog(s));
    return s;
  }
  function program(gl, vs, fs) {
    var p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error("link: " + gl.getProgramInfoLog(p));
    return p;
  }

  /* ---------- geometry builders (operate on a Float32Array of frame coords) ---------- */
  function pushCylinder(arr, a, b, radius, colA, colB, sides) {
    var axis = norm(sub(b, a));
    var up = Math.abs(axis[1]) < 0.99 ? [0,1,0] : [1,0,0];
    var u = norm(cross(axis, up)), v = cross(axis, u);
    for (var s = 0; s < sides; s++) {
      var t0 = s/sides*2*Math.PI, t1 = (s+1)/sides*2*Math.PI;
      var d0 = add(scale(u, Math.cos(t0)), scale(v, Math.sin(t0)));
      var d1 = add(scale(u, Math.cos(t1)), scale(v, Math.sin(t1)));
      var a0 = add(a, scale(d0, radius)), a1 = add(a, scale(d1, radius));
      var b0 = add(b, scale(d0, radius)), b1 = add(b, scale(d1, radius));
      quad(arr, a0, a1, b1, b0, d0, d1, colA, colB);
    }
  }
  function quad(arr, p0, p1, p2, p3, n0, n1, cA, cB) {
    vert(arr,p0,n0,cA); vert(arr,p1,n1,cA); vert(arr,p2,n1,cB);
    vert(arr,p0,n0,cA); vert(arr,p2,n1,cB); vert(arr,p3,n0,cB);
  }
  function vert(arr, p, n, c) { arr.push(p[0],p[1],p[2], n[0],n[1],n[2], c[0],c[1],c[2]); }

  // Catmull-Rom interpolation for the backbone tube.
  function catmull(p0,p1,p2,p3,t){
    var t2=t*t,t3=t2*t;
    return [0,1,2].map(function(k){return 0.5*((2*p1[k])+(-p0[k]+p2[k])*t+
      (2*p0[k]-5*p1[k]+4*p2[k]-p3[k])*t2+(-p0[k]+3*p1[k]-3*p2[k]+p3[k])*t3);});
  }

  /* ---------- viewer ---------- */
  function Viewer(container, sys) {
    this.container = container;
    this.sys = sys;
    this.frame = 0;
    this.playing = false;
    this.dir = 1;
    this.spectrum = residueSpectrum(sys);
    this.coordBuf = new Float32Array(sys.nAtoms * 3);
    // render-quality knobs (view.render, set by --quality) and spectrum tuning (view.spectrum,
    // set by --vibrance). Polygon counts affect only render cost, never file size.
    var vr = (sys.view && sys.view.render) || {};
    this.ribbonSubdiv = vr.ribbonSubdiv || RIBBON_SUBDIV;
    this.ribbonSides = vr.ribbonSides || RIBBON_SIDES;
    this.cylinderSides = vr.cylinderSides || 12;
    this.surfaceRes = vr.surfaceRes || null;
    var sopt = (sys.view && sys.view.spectrum) || {};
    this.spectrumSat = sopt.saturation != null ? sopt.saturation : 0.76;
    this.spectrumVal = sopt.value != null ? sopt.value : 0.9;
    this._buildDom();
    this._initGL();
    this._buildStatic();
    this._resetCamera();
    this._bindControls();
    this._updateFrame(0);
    var pl = sys.view.player || {};
    this.interval = pl.interval || 100;
    this.loopMode = pl.loop || "forward";
    if (sys.coords.nFrames > 1 && pl.autoplay !== false) this.play();
    this._loop();
  }

  Viewer.prototype._buildDom = function () {
    var c = this.container;
    c.classList.add("picoviz");
    c.style.background = (this.sys.view.background) || "white";
    this.canvas = document.createElement("canvas");
    this.canvas.className = "picoviz-canvas";
    c.appendChild(this.canvas);
    this.labelLayer = document.createElement("div");
    this.labelLayer.className = "picoviz-labels";
    c.appendChild(this.labelLayer);
    this._buildLabels();
    if (this.sys.coords.nFrames > 1) this._buildPlayer();
  };

  Viewer.prototype._buildLabels = function () {
    var self = this;
    this.labelEls = (this.sys.labels || []).map(function (lb) {
      var el = document.createElement("div");
      el.className = "picoviz-label";
      el.textContent = lb.text;
      el.style.fontSize = (lb.fontSize || 16) + "px";
      el.style.color = lb.color || "black";
      if (lb.background) {
        el.style.background = lb.background;
        el.style.opacity = lb.backgroundOpacity != null ? lb.backgroundOpacity : 1;
      }
      self.labelLayer.appendChild(el);
      return { el: el, pos: lb.position };
    });
  };

  Viewer.prototype._buildPlayer = function () {
    var self = this, n = this.sys.coords.nFrames;
    var bar = document.createElement("div"); bar.className = "picoviz-player";
    var btn = document.createElement("button"); btn.className = "picoviz-btn"; btn.textContent = "⏸";
    var slider = document.createElement("input");
    slider.type = "range"; slider.min = 0; slider.max = n - 1; slider.value = 0;
    slider.className = "picoviz-slider";
    var counter = document.createElement("span"); counter.className = "picoviz-count";
    counter.textContent = "1/" + n;
    btn.onclick = function () { self.playing ? self.pause() : self.play(); };
    slider.oninput = function () { self.pause(); self._updateFrame(parseInt(slider.value, 10)); };
    bar.appendChild(btn); bar.appendChild(slider); bar.appendChild(counter);
    this.container.appendChild(bar);
    this.ui = { btn: btn, slider: slider, counter: counter };
  };

  Viewer.prototype._initGL = function () {
    var gl = this.canvas.getContext("webgl") || this.canvas.getContext("experimental-webgl");
    if (!gl) throw new Error("WebGL is not available in this browser");
    this.gl = gl;
    this.fragDepth = gl.getExtension("EXT_frag_depth");
    this.progSphere = program(gl, SPHERE_VS, SPHERE_FS);
    this.progMesh = program(gl, MESH_VS, MESH_FS);
    this.progLine = program(gl, LINE_VS, LINE_FS);
    gl.enable(gl.DEPTH_TEST);
    this.vboSphere = gl.createBuffer();
    this.vboMesh = gl.createBuffer();
    this.vboLine = gl.createBuffer();
  };

  // Split reps into: sphere atoms (impostor), stick/ribbon meshes (rebuilt per frame),
  // lines, and surfaces (marching cubes).
  Viewer.prototype._buildStatic = function () {
    var sys = this.sys;
    this.sphereAtoms = [];  // {index, color, radius}
    this.meshReps = [];     // {kind, atoms, colorFn, radius}
    this.lineReps = [];
    this.surfaceReps = [];  // {atoms, colorFn, opacity, resolution}

    // bond adjacency, and per-atom bond count for lone-atom detection
    this.bondPairs = [];
    var degree = new Int32Array(sys.nAtoms);
    for (var bp = 0; bp < sys.bonds.length; bp += 2) {
      var bi = sys.bonds[bp], bj = sys.bonds[bp+1];
      this.bondPairs.push([bi, bj]); degree[bi]++; degree[bj]++;
    }

    var reps = sys.representations.length ? sys.representations
      : [{ sel: {}, style: "sphere", color: "element" }];
    for (var k = 0; k < reps.length; k++) {
      var rep = reps[k];
      var atoms = Core.selectAtoms(sys, rep.sel || {});
      var colorFn = makeColorFn(sys, rep.color, this.spectrum, this.spectrumSat, this.spectrumVal);
      var style = rep.style || "sphere";
      if (style === "sphere" || style === "point") {
        var rad = rep.radius != null ? rep.radius : (style === "point" ? 0.4 : null);
        for (var a = 0; a < atoms.length; a++) {
          var i = atoms[a];
          this.sphereAtoms.push({ index: i, color: colorFn(i),
            radius: rad != null ? rad : Core.elementInfo(sys.element[i])[2] });
        }
      } else if (style === "line") {
        this.lineReps.push({ atoms: atoms, colorFn: colorFn });
      } else if (style === "cartoon") {
        this.meshReps.push({ kind: "ribbon", atoms: atoms, colorFn: colorFn });
      } else if (style === "surface") {
        this.surfaceReps.push({ atoms: atoms, colorFn: colorFn,
          solid: (rep.color == null || /Carbon$/.test(rep.color) || rep.color === "element")
                   ? null : safeColor(rep.color),
          opacity: rep.opacity != null ? rep.opacity : 0.7,
          resolution: rep.resolution || null });
      } else { // stick, licorice, ball+stick
        var srad = rep.radius != null ? rep.radius : (style === "licorice" ? 0.3 : 0.25);
        this.meshReps.push({ kind: "stick", atoms: atoms, colorFn: colorFn, radius: srad });
        // capsule joint/cap sphere at every stick atom (rounded joints, no hollow ends)
        var js = stickJointSpheres(atoms, style, srad, colorFn);
        for (var q = 0; q < js.length; q++) this.sphereAtoms.push(js[q]);
      }
    }
    // hydrogens render at 1/3 size (heavy atoms dominate); stick joint caps are exempt
    applyHydrogenScale(this.sphereAtoms, sys.element);
    // static sphere attribute buffer (positions filled per frame)
    this.sphereData = new Float32Array(this.sphereAtoms.length * 7); // pos3,color3,rad1
    var sd = this.sphereData;
    for (var s = 0; s < this.sphereAtoms.length; s++) {
      var sa = this.sphereAtoms[s];
      sd[s*7+3] = sa.color[0]; sd[s*7+4] = sa.color[1]; sd[s*7+5] = sa.color[2];
      sd[s*7+6] = sa.radius;
    }
    this._surfaceCache = {};  // frame index -> Float32Array
  };
  function safeColor(spec){ try { return cssToRGB(spec); } catch(e){ return [0.6,0.6,0.6]; } }

  Viewer.prototype._resetCamera = function () {
    Core.frameCoords(this.sys.coords, 0, this.coordBuf);
    var mn=[1e9,1e9,1e9], mx=[-1e9,-1e9,-1e9], c=this.coordBuf;
    for (var i=0;i<c.length;i+=3) for (var k=0;k<3;k++){ if(c[i+k]<mn[k])mn[k]=c[i+k]; if(c[i+k]>mx[k])mx[k]=c[i+k]; }
    this.target = [(mn[0]+mx[0])/2,(mn[1]+mx[1])/2,(mn[2]+mx[2])/2];
    var ext = Math.hypot(mx[0]-mn[0],mx[1]-mn[1],mx[2]-mn[2]);
    this.distance = ext * 1.2 + 5;
    this.rot = M.ident();
  };

  Viewer.prototype._view = function () {
    return M.mul(M.mul(M.translate(0,0,-this.distance), this.rot),
                 M.translate(-this.target[0],-this.target[1],-this.target[2]));
  };

  // Unified Pointer Events handle mouse, touch, and pen from one code path (universally supported
  // in any browser that runs this WebGL1 viewer, incl. iOS Safari 13+ and Android Chrome). The
  // canvas sets `touch-action: none` (CSS) so the browser hands us raw touch gestures instead of
  // scrolling/zooming the page — which is what let the payload load but not respond on phones.
  // Gestures: one pointer drags to rotate (left mouse / single finger / pen); a right- or
  // middle-mouse drag pans; two fingers pinch to zoom and drag together to pan. Explicit pointer
  // capture keeps a mouse drag alive when the cursor leaves the canvas (touch is captured
  // implicitly), replacing the old window-level mouseup/mousemove listeners.
  Viewer.prototype._bindControls = function () {
    var self = this, cv = this.canvas;
    var pointers = {};                        // active pointerId -> {x, y}
    var button = 0;                           // mouse button for a single-pointer drag
    var pinchDist = 0, pinchCenter = null;    // two-pointer gesture state (null when inactive)

    function activePointers(){ var a = []; for (var k in pointers) a.push(pointers[k]); return a; }
    function rotate(dx, dy){
      self.rot = M.mul(M.rotAxis([0,1,0], dx*0.01), self.rot);
      self.rot = M.mul(M.rotAxis([1,0,0], dy*0.01), self.rot);
    }
    function pan(dx, dy){
      var s = self.distance*0.002;
      self.target = add(self.target, [ -dx*s*self.rot[0]-dy*s*self.rot[1],
        -dx*s*self.rot[4]-dy*s*self.rot[5], -dx*s*self.rot[8]-dy*s*self.rot[9] ]);
    }

    cv.addEventListener("pointerdown", function (e){
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      button = e.button;
      if (cv.setPointerCapture) { try { cv.setPointerCapture(e.pointerId); } catch(_) {} }
      var a = activePointers();
      if (a.length === 2){ pinchDist = ptDist(a[0], a[1]); pinchCenter = ptMid(a[0], a[1]); }
      e.preventDefault();
    });

    cv.addEventListener("pointermove", function (e){
      var prev = pointers[e.pointerId];
      if (!prev) return;                       // not a pointer we're tracking (no active drag)
      var cur = { x: e.clientX, y: e.clientY };
      pointers[e.pointerId] = cur;
      var a = activePointers();
      if (a.length >= 2){
        var d = ptDist(a[0], a[1]), c = ptMid(a[0], a[1]);
        if (pinchCenter){
          self.distance *= pinchZoomFactor(pinchDist, d);   // pinch to zoom
          pan(c.x - pinchCenter.x, c.y - pinchCenter.y);    // two-finger drag to pan
        }
        pinchDist = d; pinchCenter = c;
      } else {
        var dx = cur.x - prev.x, dy = cur.y - prev.y;
        // touch/pen and left-mouse rotate; right/middle-mouse pans (same as before on desktop).
        if (e.pointerType === "mouse" && button !== 0) pan(dx, dy);
        else rotate(dx, dy);
      }
      e.preventDefault();
    });

    function release(e){
      if (cv.releasePointerCapture) { try { cv.releasePointerCapture(e.pointerId); } catch(_) {} }
      delete pointers[e.pointerId];
      if (activePointers().length < 2){ pinchDist = 0; pinchCenter = null; }
    }
    cv.addEventListener("pointerup", release);
    cv.addEventListener("pointercancel", release);

    cv.addEventListener("contextmenu", function(e){ e.preventDefault(); });
    cv.addEventListener("wheel", function (e){
      self.distance *= Math.exp(e.deltaY*0.001); e.preventDefault();
    }, {passive:false});
  };

  Viewer.prototype.play = function(){ this.playing=true; if(this.ui)this.ui.btn.textContent="⏸";
    var self=this; clearInterval(this._timer);
    this._timer=setInterval(function(){ self._advance(); }, this.interval); };
  Viewer.prototype.pause = function(){ this.playing=false; if(this.ui)this.ui.btn.textContent="▶";
    clearInterval(this._timer); };

  Viewer.prototype._advance = function(){
    var n=this.sys.coords.nFrames, f=this.frame+this.dir;
    if (this.loopMode==="backAndForth"){ if(f>=n){f=n-2;this.dir=-1;} else if(f<0){f=1;this.dir=1;} }
    else if (this.loopMode==="once"){ if(f>=n){this.pause();return;} }
    else { if(f>=n)f=0; }
    this._updateFrame(f);
  };

  Viewer.prototype._updateFrame = function (f) {
    this.frame = f;
    Core.frameCoords(this.sys.coords, f, this.coordBuf);
    if (this.ui){ this.ui.slider.value=f; this.ui.counter.textContent=(f+1)+"/"+this.sys.coords.nFrames; }
    // sphere positions
    var c=this.coordBuf, sd=this.sphereData;
    for (var s=0;s<this.sphereAtoms.length;s++){ var i=this.sphereAtoms[s].index;
      sd[s*7]=c[i*3]; sd[s*7+1]=c[i*3+1]; sd[s*7+2]=c[i*3+2]; }
    // meshes
    this._meshVerts = this._buildMeshes();
    this._lineVerts = this._buildLines();
    this._surfaceMeshes = this._buildSurfaces(this.coordBuf);
    this._needDraw = true;
  };

  Viewer.prototype._buildMeshes = function () {
    var arr = [], c = this.coordBuf, sys = this.sys;
    for (var m=0;m<this.meshReps.length;m++){
      var rep=this.meshReps[m];
      if (rep.kind==="stick"){
        var set={}; for (var a=0;a<rep.atoms.length;a++) set[rep.atoms[a]]=1;
        for (var bp=0;bp<this.bondPairs.length;bp++){
          var i=this.bondPairs[bp][0], j=this.bondPairs[bp][1];
          if(!set[i]||!set[j])continue;
          var pa=[c[i*3],c[i*3+1],c[i*3+2]], pb=[c[j*3],c[j*3+1],c[j*3+2]];
          var mid=scale(add(pa,pb),0.5);
          pushCylinder(arr,pa,mid,rep.radius,rep.colorFn(i),rep.colorFn(i),this.cylinderSides);
          pushCylinder(arr,mid,pb,rep.radius,rep.colorFn(j),rep.colorFn(j),this.cylinderSides);
        }
      } else if (rep.kind==="ribbon"){
        this._buildRibbon(arr, rep, c);
      }
    }
    return new Float32Array(arr);
  };

  function dot(a, b){ return a[0]*b[0]+a[1]*b[1]+a[2]*b[2]; }

  // Cross-section [halfWidth, halfThickness] by SS (0 coil / 1 helix / 2 sheet).
  function ssDims(ss){
    if (ss===1) return [1.05, 0.18];  // helix: wide flat ribbon
    if (ss===2) return [1.15, 0.18];  // sheet: wider flat ribbon
    return [0.28, 0.28];              // coil: round tube
  }
  var RIBBON_SIDES = 12;
  var RIBBON_SUBDIV = 12;

  // Rotation-minimizing frames along a polyline via the double-reflection method
  // (Wang et al. 2008). Returns a unit normal per sample, each perpendicular to its tangent,
  // varying smoothly and *without accumulating twist* — so a small change in the input curve
  // produces a small change in the frames (temporal stability → no trajectory flicker).
  function rmfNormals(pts, tans, seed){
    var Mn = pts.length, refN = new Array(Mn), t0 = tans[0];
    var s = seed || (Math.abs(t0[0]) < 0.9 ? [1,0,0] : [0,1,0]);
    var n0 = sub(s, scale(t0, dot(s, t0)));
    if (Math.hypot(n0[0],n0[1],n0[2]) < 1e-5){
      s = Math.abs(t0[0]) < 0.9 ? [1,0,0] : [0,1,0];
      n0 = sub(s, scale(t0, dot(s, t0)));
    }
    refN[0] = norm(n0);
    for (var m=1;m<Mn;m++){
      var v1=sub(pts[m],pts[m-1]), c1=dot(v1,v1)||1e-9;
      var rL=sub(refN[m-1], scale(v1, 2/c1*dot(v1,refN[m-1])));
      var tL=sub(tans[m-1], scale(v1, 2/c1*dot(v1,tans[m-1])));
      var v2=sub(tans[m],tL), c2=dot(v2,v2)||1e-9;
      refN[m]=norm(sub(rL, scale(v2, 2/c2*dot(v2,rL))));
    }
    return refN;
  }

  // Secondary-structure ribbon: per-chain, split on backbone gaps.
  Viewer.prototype._buildRibbon = function (arr, rep, c) {
    var sys=this.sys;
    if (!sys.caIndex) return;
    var set={}; for (var a=0;a<rep.atoms.length;a++) set[rep.atoms[a]]=1;
    var perChain={};
    for (var r=0;r<sys.nRes;r++){
      var ca=sys.caIndex[r];
      if (ca<0 || !set[ca]) continue;
      (perChain[sys.resChain[r]] = perChain[sys.resChain[r]] || []).push(r);
    }
    for (var key in perChain){
      var residues=perChain[key], seg=[];
      for (var k=0;k<residues.length;k++){
        if (seg.length){
          var p=sys.caIndex[seg[seg.length-1]], q=sys.caIndex[residues[k]];
          var dx=c[p*3]-c[q*3], dy=c[p*3+1]-c[q*3+1], dz=c[p*3+2]-c[q*3+2];
          if (Math.sqrt(dx*dx+dy*dy+dz*dz) > 4.5){ this._ribbonSegment(arr,rep,c,seg); seg=[]; }
        }
        seg.push(residues[k]);
      }
      if (seg.length) this._ribbonSegment(arr,rep,c,seg);
    }
  };

  // Build the ribbon on rotation-minimizing frames (double reflection) for a smooth, twist-free,
  // *temporally stable* orientation (no per-residue sign flips → no trajectory flicker), then
  // rotate the frame within helices to follow the peptide plane so helices spiral like PyMOL.
  // Extruded as an elliptical cross-section with smooth radial normals (rounded, non-blocky).
  Viewer.prototype._ribbonSegment = function (arr, rep, c, res) {
    var sys=this.sys, n=res.length;
    if (n < 2) return;
    var CA=[], SS=[], COL=[], CO=[];
    for (var k=0;k<n;k++){
      var r=res[k], ca=sys.caIndex[r];
      CA.push([c[ca*3],c[ca*3+1],c[ca*3+2]]);
      SS.push(sys.ss ? sys.ss[r] : 0);
      COL.push(rep.colorFn(ca));
      var oi=sys.oIndex ? sys.oIndex[r] : -1;
      CO.push(oi>=0 ? sub([c[oi*3],c[oi*3+1],c[oi*3+2]], CA[k]) : null);
    }
    var arrow=[];
    for (var ka=0;ka<n;ka++) arrow.push(SS[ka]===2 && (ka===n-1 || SS[ka+1]!==2));

    // --- fine spline samples: position + tangent (Catmull-Rom through CA) ---
    var SUB=this.ribbonSubdiv, pts=[], tans=[], smK=[], smF=[];
    for (var k4=0;k4<n-1;k4++){
      var p0=CA[Math.max(0,k4-1)],p1=CA[k4],p2=CA[k4+1],p3=CA[Math.min(n-1,k4+2)];
      var last=(k4===n-2);
      for (var s=0;s<SUB+(last?1:0);s++){
        var f=s/SUB;
        pts.push(catmull(p0,p1,p2,p3,f));
        tans.push(norm(sub(catmull(p0,p1,p2,p3,Math.min(1,f+0.01)),
                           catmull(p0,p1,p2,p3,Math.max(0,f-0.01)))));
        smK.push(k4); smF.push(f);
      }
    }
    var Mn=pts.length;

    // --- rotation-minimizing frames (double reflection): smooth, twist-free, stable ---
    var refN = rmfNormals(pts, tans, CO[0]);

    // --- per-residue twist toward the peptide plane, for helices only, unwrapped so it can
    //     rotate past 90 deg/residue without flipping. Non-helix residues hold the last helix
    //     angle, then the whole sequence is unwrapped continuously (steps <= pi) so the ribbon
    //     never spins abruptly at SS boundaries. ---
    var theta=new Float64Array(n);
    var hraw=new Array(n), firstHelix=-1;
    for (var kt=0;kt<n;kt++){
      hraw[kt]=null;
      if (SS[kt]===1 && CO[kt]){
        var mm=Math.min(Mn-1, kt*SUB), T=tans[mm], R=refN[mm], Bn=cross(T,R);
        var pp=sub(CO[kt], scale(T, dot(CO[kt],T)));
        if (Math.hypot(pp[0],pp[1],pp[2])>1e-4){
          hraw[kt]=Math.atan2(dot(pp,Bn), dot(pp,R));
          if (firstHelix<0) firstHelix=kt;
        }
      }
    }
    if (firstHelix >= 0){
      var raw=new Float64Array(n), cur=hraw[firstHelix];  // hold value before/between helices
      for (var kf=0;kf<n;kf++){ if (hraw[kf]!==null) cur=hraw[kf]; raw[kf]=cur; }
      theta[0]=raw[0];
      for (var ku=1;ku<n;ku++){
        var dth=raw[ku]-raw[ku-1];
        while (dth>Math.PI) dth-=2*Math.PI; while (dth<-Math.PI) dth+=2*Math.PI;
        theta[ku]=theta[ku-1]+dth;
      }
    }  // else all-zero: pure RMF orientation

    // --- extrude an elliptical cross-section along the (twisted) frames ---
    var NS=this.ribbonSides, prevRing=null, prevCol=null;
    for (var m2=0;m2<Mn;m2++){
      var Tt=tans[m2], k=smK[m2], k2=Math.min(n-1,k+1), ff=smF[m2];
      var th=theta[k]+(theta[k2]-theta[k])*ff;
      var Rr=refN[m2], Bb0=norm(cross(Tt,Rr));
      var Nn=add(scale(Rr,Math.cos(th)), scale(Bb0,Math.sin(th)));  // thickness dir
      var Bb=norm(cross(Tt,Nn));                                    // width dir
      var dimA=ssDims(SS[k]), dimB=ssDims(SS[k2]);
      var w=dimA[0]+(dimB[0]-dimA[0])*ff, t=dimA[1]+(dimB[1]-dimA[1])*ff;
      if (arrow[k]){ w=1.9*(1-ff)+0.05; t=dimA[1]; }               // arrowhead taper
      else if (k+1<n && arrow[k2]){ w=dimA[0]+(1.9-dimA[0])*ff; }  // widen into the barb
      var col=[COL[k][0]+(COL[k2][0]-COL[k][0])*ff,
               COL[k][1]+(COL[k2][1]-COL[k][1])*ff,
               COL[k][2]+(COL[k2][2]-COL[k][2])*ff];
      var ring=new Array(NS);
      for (var j=0;j<NS;j++){
        var a=j/NS*2*Math.PI, cA=Math.cos(a), sA=Math.sin(a);
        var off=add(scale(Bb, cA*w), scale(Nn, sA*t));
        var nrm=norm(add(scale(Bb, cA/Math.max(w,1e-3)), scale(Nn, sA/Math.max(t,1e-3))));
        ring[j]={p:add(pts[m2],off), n:nrm};
      }
      if (prevRing){
        for (var j2=0;j2<NS;j2++){
          var j3=(j2+1)%NS, A0=prevRing[j2], B1=prevRing[j3], C1=ring[j3], D1=ring[j2];
          vert(arr,A0.p,A0.n,prevCol); vert(arr,B1.p,B1.n,prevCol); vert(arr,C1.p,C1.n,col);
          vert(arr,A0.p,A0.n,prevCol); vert(arr,C1.p,C1.n,col); vert(arr,D1.p,D1.n,col);
        }
      }
      prevRing=ring; prevCol=col;
    }
  };

  /* ---------- molecular surface: Gaussian density + marching cubes ---------- */
  var SURFACE_ATOM_LIMIT = 40000;
  // Canonical marching-cubes edge/triangle tables (Paul Bourke).
  var MC_EDGES = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
  var MC_CORNER = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
  var MC_EDGETABLE = [
0x0,0x109,0x203,0x30a,0x406,0x50f,0x605,0x70c,0x80c,0x905,0xa0f,0xb06,0xc0a,0xd03,0xe09,0xf00,
0x190,0x99,0x393,0x29a,0x596,0x49f,0x795,0x69c,0x99c,0x895,0xb9f,0xa96,0xd9a,0xc93,0xf99,0xe90,
0x230,0x339,0x33,0x13a,0x636,0x73f,0x435,0x53c,0xa3c,0xb35,0x83f,0x936,0xe3a,0xf33,0xc39,0xd30,
0x3a0,0x2a9,0x1a3,0xaa,0x7a6,0x6af,0x5a5,0x4ac,0xbac,0xaa5,0x9af,0x8a6,0xfaa,0xea3,0xda9,0xca0,
0x460,0x569,0x663,0x76a,0x66,0x16f,0x265,0x36c,0xc6c,0xd65,0xe6f,0xf66,0x86a,0x963,0xa69,0xb60,
0x5f0,0x4f9,0x7f3,0x6fa,0x1f6,0xff,0x3f5,0x2fc,0xdfc,0xcf5,0xfff,0xef6,0x9fa,0x8f3,0xbf9,0xaf0,
0x650,0x759,0x453,0x55a,0x256,0x35f,0x55,0x15c,0xe5c,0xf55,0xc5f,0xd56,0xa5a,0xb53,0x859,0x950,
0x7c0,0x6c9,0x5c3,0x4ca,0x3c6,0x2cf,0x1c5,0xcc,0xfcc,0xec5,0xdcf,0xcc6,0xbca,0xac3,0x9c9,0x8c0,
0x8c0,0x9c9,0xac3,0xbca,0xcc6,0xdcf,0xec5,0xfcc,0xcc,0x1c5,0x2cf,0x3c6,0x4ca,0x5c3,0x6c9,0x7c0,
0x950,0x859,0xb53,0xa5a,0xd56,0xc5f,0xf55,0xe5c,0x15c,0x55,0x35f,0x256,0x55a,0x453,0x759,0x650,
0xaf0,0xbf9,0x8f3,0x9fa,0xef6,0xfff,0xcf5,0xdfc,0x2fc,0x3f5,0xff,0x1f6,0x6fa,0x7f3,0x4f9,0x5f0,
0xb60,0xa69,0x963,0x86a,0xf66,0xe6f,0xd65,0xc6c,0x36c,0x265,0x16f,0x66,0x76a,0x663,0x569,0x460,
0xca0,0xda9,0xea3,0xfaa,0x8a6,0x9af,0xaa5,0xbac,0x4ac,0x5a5,0x6af,0x7a6,0xaa,0x1a3,0x2a9,0x3a0,
0xd30,0xc39,0xf33,0xe3a,0x936,0x83f,0xb35,0xa3c,0x53c,0x435,0x73f,0x636,0x13a,0x33,0x339,0x230,
0xe90,0xf99,0xc93,0xd9a,0xa96,0xb9f,0x895,0x99c,0x69c,0x795,0x49f,0x596,0x29a,0x393,0x99,0x190,
0xf00,0xe09,0xd03,0xc0a,0xb06,0xa0f,0x905,0x80c,0x70c,0x605,0x50f,0x406,0x30a,0x203,0x109,0x0];
  var MC_TRITABLE = _mcTriTable();

  Viewer.prototype._buildSurfaces = function (c) {
    if (!this.surfaceReps || !this.surfaceReps.length) return null;
    if (this._surfaceCache[this.frame]) return this._surfaceCache[this.frame];
    var meshes = [];
    for (var s = 0; s < this.surfaceReps.length; s++) {
      var rep = this.surfaceReps[s];
      meshes.push({ verts: this._surfaceMesh(rep, c), opacity: rep.opacity });
    }
    // cap the cache so long trajectories don't leak memory
    if (Object.keys(this._surfaceCache).length > 60) this._surfaceCache = {};
    this._surfaceCache[this.frame] = meshes;
    return meshes;
  };

  Viewer.prototype._surfaceMesh = function (rep, c) {
    var sys = this.sys, atoms = rep.atoms;
    if (!atoms.length || atoms.length > SURFACE_ATOM_LIMIT) return new Float32Array(0);
    var mn = [1e9,1e9,1e9], mx = [-1e9,-1e9,-1e9], rmax = 0;
    var apos = new Float32Array(atoms.length*3), arad = new Float32Array(atoms.length);
    for (var a = 0; a < atoms.length; a++) {
      var i = atoms[a], x=c[i*3], y=c[i*3+1], z=c[i*3+2];
      apos[a*3]=x; apos[a*3+1]=y; apos[a*3+2]=z;
      var R = Core.elementInfo(sys.element[i])[2]; arad[a]=R; if (R>rmax) rmax=R;
      if(x<mn[0])mn[0]=x; if(y<mn[1])mn[1]=y; if(z<mn[2])mn[2]=z;
      if(x>mx[0])mx[0]=x; if(y>mx[1])mx[1]=y; if(z>mx[2])mx[2]=z;
    }
    var pad = rmax*1.6 + 1.4;
    for (var k=0;k<3;k++){ mn[k]-=pad; mx[k]+=pad; }
    var dim = [mx[0]-mn[0], mx[1]-mn[1], mx[2]-mn[2]];
    var maxdim = Math.max(dim[0],dim[1],dim[2]);
    var sp = rep.resolution || this.surfaceRes || Math.max(0.5, maxdim/96);  // grid spacing (Å)
    var nx=Math.ceil(dim[0]/sp)+1, ny=Math.ceil(dim[1]/sp)+1, nz=Math.ceil(dim[2]/sp)+1;
    var field = new Float32Array(nx*ny*nz);
    var slab = nx*ny;
    function fidx(ix,iy,iz){ return iz*slab + iy*nx + ix; }
    // splat Gaussian density exp(-(d/R)^2) from each atom onto nearby grid nodes
    var cc = Math.ceil((rmax*2.0)/sp);
    for (var a2=0;a2<atoms.length;a2++){
      var px=apos[a2*3],py=apos[a2*3+1],pz=apos[a2*3+2], invR2=1/(arad[a2]*arad[a2]);
      var gx=Math.round((px-mn[0])/sp), gy=Math.round((py-mn[1])/sp), gz=Math.round((pz-mn[2])/sp);
      var z0=Math.max(0,gz-cc), z1=Math.min(nz-1,gz+cc);
      var y0=Math.max(0,gy-cc), y1=Math.min(ny-1,gy+cc);
      var x0=Math.max(0,gx-cc), x1=Math.min(nx-1,gx+cc);
      for (var zz=z0;zz<=z1;zz++){ var wz=mn[2]+zz*sp-pz;
        for (var yy=y0;yy<=y1;yy++){ var wy=mn[1]+yy*sp-py;
          for (var xx=x0;xx<=x1;xx++){ var wx=mn[0]+xx*sp-px;
            field[fidx(xx,yy,zz)] += Math.exp(-(wx*wx+wy*wy+wz*wz)*invR2);
          }}}
    }
    var iso = 0.6;
    var out = [];
    marchingCubes(field, nx, ny, nz, mn, sp, iso, out);  // pushes pos3+norm3 per vertex
    // colors
    var col = rep.solid || [0.6,0.6,0.6];
    var n = out.length/6, verts = new Float32Array(n*9);
    for (var v=0; v<n; v++){
      verts[v*9]=out[v*6]; verts[v*9+1]=out[v*6+1]; verts[v*9+2]=out[v*6+2];
      verts[v*9+3]=out[v*6+3]; verts[v*9+4]=out[v*6+4]; verts[v*9+5]=out[v*6+5];
      var cc2 = rep.solid ? col : this._nearestAtomColor(out[v*6],out[v*6+1],out[v*6+2],rep,apos);
      verts[v*9+6]=cc2[0]; verts[v*9+7]=cc2[1]; verts[v*9+8]=cc2[2];
    }
    return verts;
  };

  Viewer.prototype._nearestAtomColor = function (x,y,z,rep,apos){
    var best=-1, bd=1e9, atoms=rep.atoms;
    for (var a=0;a<atoms.length;a++){
      var dx=apos[a*3]-x, dy=apos[a*3+1]-y, dz=apos[a*3+2]-z, d=dx*dx+dy*dy+dz*dz;
      if (d<bd){ bd=d; best=atoms[a]; }
    }
    return best>=0 ? rep.colorFn(best) : [0.6,0.6,0.6];
  };

  // Marching cubes: emit interleaved [pos.x,pos.y,pos.z, n.x,n.y,n.z] per triangle vertex.
  function marchingCubes(field, nx, ny, nz, mn, sp, iso, out) {
    var slab = nx*ny;
    function grad(ix,iy,iz){
      var xm=Math.max(0,ix-1), xp=Math.min(nx-1,ix+1);
      var ym=Math.max(0,iy-1), yp=Math.min(ny-1,iy+1);
      var zm=Math.max(0,iz-1), zp=Math.min(nz-1,iz+1);
      return [ field[iz*slab+iy*nx+xp]-field[iz*slab+iy*nx+xm],
               field[iz*slab+yp*nx+ix]-field[iz*slab+ym*nx+ix],
               field[zp*slab+iy*nx+ix]-field[zm*slab+iy*nx+ix] ];
    }
    var vlist = new Array(12), nlist = new Array(12);
    for (var z=0; z<nz-1; z++)
    for (var y=0; y<ny-1; y++)
    for (var x=0; x<nx-1; x++){
      var cubeindex=0, val=[];
      for (var ci=0; ci<8; ci++){
        var cx=x+MC_CORNER[ci][0], cy=y+MC_CORNER[ci][1], cz=z+MC_CORNER[ci][2];
        var vv=field[cz*slab+cy*nx+cx]; val[ci]=vv;
        if (vv > iso) cubeindex |= (1<<ci);
      }
      var edges = MC_EDGETABLE[cubeindex];
      if (edges === 0) continue;
      for (var e=0;e<12;e++){
        if (!(edges & (1<<e))) continue;
        var c0=MC_EDGES[e][0], c1=MC_EDGES[e][1];
        var p0=[x+MC_CORNER[c0][0], y+MC_CORNER[c0][1], z+MC_CORNER[c0][2]];
        var p1=[x+MC_CORNER[c1][0], y+MC_CORNER[c1][1], z+MC_CORNER[c1][2]];
        var v0=val[c0], v1=val[c1];
        var t = Math.abs(v1-v0) > 1e-9 ? (iso-v0)/(v1-v0) : 0.5;
        vlist[e] = [ mn[0]+(p0[0]+t*(p1[0]-p0[0]))*sp,
                     mn[1]+(p0[1]+t*(p1[1]-p0[1]))*sp,
                     mn[2]+(p0[2]+t*(p1[2]-p0[2]))*sp ];
        var g0=grad(p0[0],p0[1],p0[2]), g1=grad(p1[0],p1[1],p1[2]);
        var gx=g0[0]+t*(g1[0]-g0[0]), gy=g0[1]+t*(g1[1]-g0[1]), gz=g0[2]+t*(g1[2]-g0[2]);
        var gl=Math.hypot(gx,gy,gz)||1;
        nlist[e] = [-gx/gl, -gy/gl, -gz/gl];  // outward = down-gradient
      }
      var tri = MC_TRITABLE[cubeindex];
      for (var ti=0; tri[ti] !== -1; ti++){
        var e2=tri[ti], p=vlist[e2], nrm=nlist[e2];
        out.push(p[0],p[1],p[2], nrm[0],nrm[1],nrm[2]);
      }
    }
  }

  Viewer.prototype._buildLines = function () {
    var arr=[], c=this.coordBuf;
    for (var m=0;m<this.lineReps.length;m++){
      var rep=this.lineReps[m], set={};
      for (var a=0;a<rep.atoms.length;a++) set[rep.atoms[a]]=1;
      for (var bp=0;bp<this.bondPairs.length;bp++){
        var i=this.bondPairs[bp][0], j=this.bondPairs[bp][1];
        if(!set[i]||!set[j])continue;
        var ca=rep.colorFn(i), cb=rep.colorFn(j);
        arr.push(c[i*3],c[i*3+1],c[i*3+2],ca[0],ca[1],ca[2]);
        arr.push(c[j*3],c[j*3+1],c[j*3+2],cb[0],cb[1],cb[2]);
      }
    }
    return new Float32Array(arr);
  };

  Viewer.prototype._resize = function () {
    var dpr = window.devicePixelRatio || 1;
    var w = this.container.clientWidth, h = this.container.clientHeight;
    if (this.canvas.width !== w*dpr || this.canvas.height !== h*dpr) {
      this.canvas.width = w*dpr; this.canvas.height = h*dpr;
      this.canvas.style.width = w+"px"; this.canvas.style.height = h+"px";
    }
    this._vw = this.canvas.width; this._vh = this.canvas.height;
  };

  Viewer.prototype._loop = function () {
    var self = this;
    function frame(){ self._draw(); requestAnimationFrame(frame); }
    requestAnimationFrame(frame);
  };

  Viewer.prototype._draw = function () {
    this._resize();
    var gl=this.gl; gl.viewport(0,0,this._vw,this._vh);
    var bg = cssToRGB(this.sys.view.background||"white");
    gl.clearColor(bg[0],bg[1],bg[2],1); gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    var P=M.perspective(Math.PI/4, this._vw/this._vh, this.distance*0.02, this.distance*4+200);
    var V=this._view();

    // opaque meshes (ribbon, sticks)
    if (this._meshVerts && this._meshVerts.length){
      gl.useProgram(this.progMesh);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vboMesh);
      gl.bufferData(gl.ARRAY_BUFFER, this._meshVerts, gl.DYNAMIC_DRAW);
      var stride=9*4;
      this._attr(this.progMesh,"aPos",3,stride,0);
      this._attr(this.progMesh,"aNormal",3,stride,12);
      this._attr(this.progMesh,"aColor",3,stride,24);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progMesh,"uMV"),false,new Float32Array(V));
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progMesh,"uP"),false,new Float32Array(P));
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progMesh,"uN"),false,new Float32Array(V));
      gl.uniform1f(gl.getUniformLocation(this.progMesh,"uAlpha"), 1.0);
      gl.drawArrays(gl.TRIANGLES,0,this._meshVerts.length/9);
    }
    // lines
    if (this._lineVerts && this._lineVerts.length){
      gl.useProgram(this.progLine);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.vboLine);
      gl.bufferData(gl.ARRAY_BUFFER,this._lineVerts,gl.DYNAMIC_DRAW);
      this._attr(this.progLine,"aPos",3,6*4,0);
      this._attr(this.progLine,"aColor",3,6*4,12);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progLine,"uMV"),false,new Float32Array(V));
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progLine,"uP"),false,new Float32Array(P));
      gl.drawArrays(gl.LINES,0,this._lineVerts.length/6);
    }
    // spheres (impostors)
    if (this.sphereAtoms.length){
      gl.useProgram(this.progSphere);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.vboSphere);
      gl.bufferData(gl.ARRAY_BUFFER,this.sphereData,gl.DYNAMIC_DRAW);
      var st=7*4;
      this._attr(this.progSphere,"aPos",3,st,0);
      this._attr(this.progSphere,"aColor",3,st,12);
      this._attr(this.progSphere,"aRadius",1,st,24);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progSphere,"uMV"),false,new Float32Array(V));
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progSphere,"uP"),false,new Float32Array(P));
      gl.uniform1f(gl.getUniformLocation(this.progSphere,"uH"), this._vh);
      gl.uniform1i(gl.getUniformLocation(this.progSphere,"uDepth"), this.fragDepth?1:0);
      gl.drawArrays(gl.POINTS,0,this.sphereAtoms.length);
    }
    // translucent surfaces (drawn last). Two-pass: far (front-culled) then near (back-culled)
    // faces so a transparent shell blends back-to-front and reads cleanly instead of showing
    // its own interior facets. Depth test on, depth write off.
    if (this._surfaceMeshes && this._surfaceMeshes.length){
      gl.useProgram(this.progMesh);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false); gl.enable(gl.CULL_FACE);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progMesh,"uMV"),false,new Float32Array(V));
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progMesh,"uP"),false,new Float32Array(P));
      gl.uniformMatrix4fv(gl.getUniformLocation(this.progMesh,"uN"),false,new Float32Array(V));
      var st2=9*4, passes=[gl.FRONT, gl.BACK];
      for (var pi=0; pi<2; pi++){
        gl.cullFace(passes[pi]);
        for (var sm=0; sm<this._surfaceMeshes.length; sm++){
          var mesh=this._surfaceMeshes[sm];
          if (!mesh.verts || !mesh.verts.length) continue;
          gl.bindBuffer(gl.ARRAY_BUFFER, this.vboMesh);
          gl.bufferData(gl.ARRAY_BUFFER, mesh.verts, gl.DYNAMIC_DRAW);
          this._attr(this.progMesh,"aPos",3,st2,0);
          this._attr(this.progMesh,"aNormal",3,st2,12);
          this._attr(this.progMesh,"aColor",3,st2,24);
          gl.uniform1f(gl.getUniformLocation(this.progMesh,"uAlpha"), mesh.opacity);
          gl.drawArrays(gl.TRIANGLES,0,mesh.verts.length/9);
        }
      }
      gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    }
    this._drawLabels(M.mul(P,V));
  };

  Viewer.prototype._attr = function (prog, name, size, stride, offset) {
    var gl=this.gl, loc=gl.getAttribLocation(prog,name);
    if (loc<0) return;
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc,size,gl.FLOAT,false,stride,offset);
  };

  Viewer.prototype._drawLabels = function (MVP) {
    if (!this.labelEls) return;
    var w=this.container.clientWidth, h=this.container.clientHeight;
    for (var i=0;i<this.labelEls.length;i++){
      var lb=this.labelEls[i], cl=M.transformPoint(MVP, lb.pos);
      if (cl[3]<=0){ lb.el.style.display="none"; continue; }
      lb.el.style.display="block";
      lb.el.style.left=((cl[0]*0.5+0.5)*w)+"px";
      lb.el.style.top=((-cl[1]*0.5+0.5)*h)+"px";
    }
  };

  // Canonical 256-row marching-cubes triangle table (Paul Bourke), -1 terminated.
  function _mcTriTable(){ return [
[-1],[0,8,3,-1],[0,1,9,-1],[1,8,3,9,8,1,-1],[1,2,10,-1],[0,8,3,1,2,10,-1],[9,2,10,0,2,9,-1],
[2,8,3,2,10,8,10,9,8,-1],[3,11,2,-1],[0,11,2,8,11,0,-1],[1,9,0,2,3,11,-1],[1,11,2,1,9,11,9,8,11,-1],
[3,10,1,11,10,3,-1],[0,10,1,0,8,10,8,11,10,-1],[3,9,0,3,11,9,11,10,9,-1],[9,8,10,10,8,11,-1],
[4,7,8,-1],[4,3,0,7,3,4,-1],[0,1,9,8,4,7,-1],[4,1,9,4,7,1,7,3,1,-1],[1,2,10,8,4,7,-1],
[3,4,7,3,0,4,1,2,10,-1],[9,2,10,9,0,2,8,4,7,-1],[2,10,9,2,9,7,2,7,3,7,9,4,-1],[8,4,7,3,11,2,-1],
[11,4,7,11,2,4,2,0,4,-1],[9,0,1,8,4,7,2,3,11,-1],[4,7,11,9,4,11,9,11,2,9,2,1,-1],
[3,10,1,3,11,10,7,8,4,-1],[1,11,10,1,4,11,1,0,4,7,11,4,-1],[4,7,8,9,0,11,9,11,10,11,0,3,-1],
[4,7,11,4,11,9,9,11,10,-1],[9,5,4,-1],[9,5,4,0,8,3,-1],[0,5,4,1,5,0,-1],[8,5,4,8,3,5,3,1,5,-1],
[1,2,10,9,5,4,-1],[3,0,8,1,2,10,4,9,5,-1],[5,2,10,5,4,2,4,0,2,-1],[2,10,5,3,2,5,3,5,4,3,4,8,-1],
[9,5,4,2,3,11,-1],[0,11,2,0,8,11,4,9,5,-1],[0,5,4,0,1,5,2,3,11,-1],[2,1,5,2,5,8,2,8,11,4,8,5,-1],
[10,3,11,10,1,3,9,5,4,-1],[4,9,5,0,8,1,8,10,1,8,11,10,-1],[5,4,0,5,0,11,5,11,10,11,0,3,-1],
[5,4,8,5,8,10,10,8,11,-1],[9,7,8,5,7,9,-1],[9,3,0,9,5,3,5,7,3,-1],[0,7,8,0,1,7,1,5,7,-1],
[1,5,3,3,5,7,-1],[9,7,8,9,5,7,10,1,2,-1],[10,1,2,9,5,0,5,3,0,5,7,3,-1],[8,0,2,8,2,5,8,5,7,10,5,2,-1],
[2,10,5,2,5,3,3,5,7,-1],[7,9,5,7,8,9,3,11,2,-1],[9,5,7,9,7,2,9,2,0,2,7,11,-1],
[2,3,11,0,1,8,1,7,8,1,5,7,-1],[11,2,1,11,1,7,7,1,5,-1],[9,5,8,8,5,7,10,1,3,10,3,11,-1],
[5,7,0,5,0,9,7,11,0,1,0,10,11,10,0,-1],[11,10,0,11,0,3,10,5,0,8,0,7,5,7,0,-1],[11,10,5,7,11,5,-1],
[10,6,5,-1],[0,8,3,5,10,6,-1],[9,0,1,5,10,6,-1],[1,8,3,1,9,8,5,10,6,-1],[1,6,5,2,6,1,-1],
[1,6,5,1,2,6,3,0,8,-1],[9,6,5,9,0,6,0,2,6,-1],[5,9,8,5,8,2,5,2,6,3,2,8,-1],[2,3,11,10,6,5,-1],
[11,0,8,11,2,0,10,6,5,-1],[0,1,9,2,3,11,5,10,6,-1],[5,10,6,1,9,2,9,11,2,9,8,11,-1],
[6,3,11,6,5,3,5,1,3,-1],[0,8,11,0,11,5,0,5,1,5,11,6,-1],[3,11,6,0,3,6,0,6,5,0,5,9,-1],
[6,5,9,6,9,11,11,9,8,-1],[5,10,6,4,7,8,-1],[4,3,0,4,7,3,6,5,10,-1],[1,9,0,5,10,6,8,4,7,-1],
[10,6,5,1,9,7,1,7,3,7,9,4,-1],[6,1,2,6,5,1,4,7,8,-1],[1,2,5,5,2,6,3,0,4,3,4,7,-1],
[8,4,7,9,0,5,0,6,5,0,2,6,-1],[7,3,9,7,9,4,3,2,9,5,9,6,2,6,9,-1],[3,11,2,7,8,4,10,6,5,-1],
[5,10,6,4,7,2,4,2,0,2,7,11,-1],[0,1,9,4,7,8,2,3,11,5,10,6,-1],
[9,2,1,9,11,2,9,4,11,7,11,4,5,10,6,-1],[8,4,7,3,11,5,3,5,1,5,11,6,-1],
[5,1,11,5,11,6,1,0,11,7,11,4,0,4,11,-1],[0,5,9,0,6,5,0,3,6,11,6,3,8,4,7,-1],
[6,5,9,6,9,11,4,7,9,7,11,9,-1],[10,4,9,6,4,10,-1],[4,10,6,4,9,10,0,8,3,-1],[10,0,1,10,6,0,6,4,0,-1],
[8,3,1,8,1,6,8,6,4,6,1,10,-1],[1,4,9,1,2,4,2,6,4,-1],[3,0,8,1,2,9,2,4,9,2,6,4,-1],[0,2,4,4,2,6,-1],
[8,3,2,8,2,4,4,2,6,-1],[10,4,9,10,6,4,11,2,3,-1],[0,8,2,2,8,11,4,9,10,4,10,6,-1],
[3,11,2,0,1,6,0,6,4,6,1,10,-1],[6,4,1,6,1,10,4,8,1,2,1,11,8,11,1,-1],[9,6,4,9,3,6,9,1,3,11,6,3,-1],
[8,11,1,8,1,0,11,6,1,9,1,4,6,4,1,-1],[3,11,6,3,6,0,0,6,4,-1],[6,4,8,11,6,8,-1],
[7,10,6,7,8,10,8,9,10,-1],[0,7,3,0,10,7,0,9,10,6,7,10,-1],[10,6,7,1,10,7,1,7,8,1,8,0,-1],
[10,6,7,10,7,1,1,7,3,-1],[1,2,6,1,6,8,1,8,9,8,6,7,-1],[2,6,9,2,9,1,6,7,9,0,9,3,7,3,9,-1],
[7,8,0,7,0,6,6,0,2,-1],[7,3,2,6,7,2,-1],[2,3,11,10,6,8,10,8,9,8,6,7,-1],
[2,0,7,2,7,11,0,9,7,6,7,10,9,10,7,-1],[1,8,0,1,7,8,1,10,7,6,7,10,2,3,11,-1],
[11,2,1,11,1,7,10,6,1,6,7,1,-1],[8,9,6,8,6,7,9,1,6,11,6,3,1,3,6,-1],[0,9,1,11,6,7,-1],
[7,8,0,7,0,6,3,11,0,11,6,0,-1],[7,11,6,-1],[7,6,11,-1],[3,0,8,11,7,6,-1],[0,1,9,11,7,6,-1],
[8,1,9,8,3,1,11,7,6,-1],[10,1,2,6,11,7,-1],[1,2,10,3,0,8,6,11,7,-1],[2,9,0,2,10,9,6,11,7,-1],
[6,11,7,2,10,3,10,8,3,10,9,8,-1],[7,2,3,6,2,7,-1],[7,0,8,7,6,0,6,2,0,-1],[2,7,6,2,3,7,0,1,9,-1],
[1,6,2,1,8,6,1,9,8,8,7,6,-1],[10,7,6,10,1,7,1,3,7,-1],[10,7,6,1,7,10,1,8,7,1,0,8,-1],
[0,3,7,0,7,10,0,10,9,6,10,7,-1],[7,6,10,7,10,8,8,10,9,-1],[6,8,4,11,8,6,-1],[3,6,11,3,0,6,0,4,6,-1],
[8,6,11,8,4,6,9,0,1,-1],[9,4,6,9,6,3,9,3,1,11,3,6,-1],[6,8,4,6,11,8,2,10,1,-1],
[1,2,10,3,0,11,0,6,11,0,4,6,-1],[4,11,8,4,6,11,0,2,9,2,10,9,-1],
[10,9,3,10,3,2,9,4,3,11,3,6,4,6,3,-1],[8,2,3,8,4,2,4,6,2,-1],[0,4,2,4,6,2,-1],
[1,9,0,2,3,4,2,4,6,4,3,8,-1],[1,9,4,1,4,2,2,4,6,-1],[8,1,3,8,6,1,8,4,6,6,10,1,-1],
[10,1,0,10,0,6,6,0,4,-1],[4,6,3,4,3,8,6,10,3,0,3,9,10,9,3,-1],[10,9,4,6,10,4,-1],[4,9,5,7,6,11,-1],
[0,8,3,4,9,5,11,7,6,-1],[5,0,1,5,4,0,7,6,11,-1],[11,7,6,8,3,4,3,5,4,3,1,5,-1],[9,5,4,10,1,2,7,6,11,-1],
[6,11,7,1,2,10,0,8,3,4,9,5,-1],[7,6,11,5,4,10,4,2,10,4,0,2,-1],
[3,4,8,3,5,4,3,2,5,10,5,2,11,7,6,-1],[7,2,3,7,6,2,5,4,9,-1],[9,5,4,0,8,6,0,6,2,6,8,7,-1],
[3,6,2,3,7,6,1,5,0,5,4,0,-1],[6,2,8,6,8,7,2,1,8,4,8,5,1,5,8,-1],[9,5,4,10,1,6,1,7,6,1,3,7,-1],
[1,6,10,1,7,6,1,0,7,8,7,0,9,5,4,-1],[4,0,10,4,10,5,0,3,10,6,10,7,3,7,10,-1],
[7,6,10,7,10,8,5,4,10,4,8,10,-1],[6,9,5,6,11,9,11,8,9,-1],[3,6,11,0,6,3,0,5,6,0,9,5,-1],
[0,11,8,0,5,11,0,1,5,5,6,11,-1],[6,11,3,6,3,5,5,3,1,-1],[1,2,10,9,5,11,9,11,8,11,5,6,-1],
[0,11,3,0,6,11,0,9,6,5,6,9,1,2,10,-1],[11,8,5,11,5,6,8,0,5,10,5,2,0,2,5,-1],
[6,11,3,6,3,5,2,10,3,10,5,3,-1],[5,8,9,5,2,8,5,6,2,3,8,2,-1],[9,5,6,9,6,0,0,6,2,-1],
[1,5,8,1,8,0,5,6,8,3,8,2,6,2,8,-1],[1,5,6,2,1,6,-1],[1,3,6,1,6,10,3,8,6,5,6,9,8,9,6,-1],
[10,1,0,10,0,6,9,5,0,5,6,0,-1],[0,3,8,5,6,10,-1],[10,5,6,-1],[11,5,10,7,5,11,-1],
[11,5,10,11,7,5,8,3,0,-1],[5,11,7,5,10,11,1,9,0,-1],[10,7,5,10,11,7,9,8,1,8,3,1,-1],
[11,1,2,11,7,1,7,5,1,-1],[0,8,3,1,2,7,1,7,5,7,2,11,-1],[9,7,5,9,2,7,9,0,2,2,11,7,-1],
[7,5,2,7,2,11,5,9,2,3,2,8,9,8,2,-1],[2,5,10,2,3,5,3,7,5,-1],[8,2,0,8,5,2,8,7,5,10,2,5,-1],
[9,0,1,5,10,3,5,3,7,3,10,2,-1],[9,8,2,9,2,1,8,7,2,10,2,5,7,5,2,-1],[1,3,5,3,7,5,-1],
[0,8,7,0,7,1,1,7,5,-1],[9,0,3,9,3,5,5,3,7,-1],[9,8,7,5,9,7,-1],[5,8,4,5,10,8,10,11,8,-1],
[5,0,4,5,11,0,5,10,11,11,3,0,-1],[0,1,9,8,4,10,8,10,11,10,4,5,-1],
[10,11,4,10,4,5,11,3,4,9,4,1,3,1,4,-1],[2,5,1,2,8,5,2,11,8,4,5,8,-1],
[0,4,11,0,11,3,4,5,11,2,11,1,5,1,11,-1],[0,2,5,0,5,9,2,11,5,4,5,8,11,8,5,-1],
[9,4,5,2,11,3,-1],[2,5,10,3,5,2,3,4,5,3,8,4,-1],[5,10,2,5,2,4,4,2,0,-1],
[3,10,2,3,5,10,3,8,5,4,5,8,0,1,9,-1],[5,10,2,5,2,4,1,9,2,9,4,2,-1],[8,4,5,8,5,3,3,5,1,-1],
[0,4,5,1,0,5,-1],[8,4,5,8,5,3,9,0,5,0,3,5,-1],[9,4,5,-1],[4,11,7,4,9,11,9,10,11,-1],
[0,8,3,4,9,7,9,11,7,9,10,11,-1],[1,10,11,1,11,4,1,4,0,7,4,11,-1],
[3,1,4,3,4,8,1,10,4,7,4,11,10,11,4,-1],[4,11,7,9,11,4,9,2,11,9,1,2,-1],
[9,7,4,9,11,7,9,1,11,2,11,1,0,8,3,-1],[11,7,4,11,4,2,2,4,0,-1],[11,7,4,11,4,2,8,3,4,3,2,4,-1],
[2,9,10,2,7,9,2,3,7,7,4,9,-1],[9,10,7,9,7,4,10,2,7,8,7,0,2,0,7,-1],
[3,7,10,3,10,2,7,4,10,1,10,0,4,0,10,-1],[1,10,2,8,7,4,-1],[4,9,1,4,1,7,7,1,3,-1],
[4,9,1,4,1,7,0,8,1,8,7,1,-1],[4,0,3,7,4,3,-1],[4,8,7,-1],[9,10,8,10,11,8,-1],[3,0,9,3,9,11,11,9,10,-1],
[0,1,10,0,10,8,8,10,11,-1],[3,1,10,11,3,10,-1],[1,2,11,1,11,9,9,11,8,-1],
[3,0,9,3,9,11,1,2,9,2,11,9,-1],[0,2,11,8,0,11,-1],[3,2,11,-1],[2,3,8,2,8,10,10,8,9,-1],
[9,10,2,0,9,2,-1],[2,3,8,2,8,10,0,1,8,1,10,8,-1],[1,10,2,-1],[1,3,8,9,1,8,-1],[0,9,1,-1],[0,3,8,-1],[-1]
];}

  /* ---------- public entry ---------- */
  function create(container, payload, options) {
    return Core.decodeSystem(payload).then(function (sys) {
      return new Viewer(container, sys);
    }).catch(function (e) {
      container.innerHTML = "<div class='picoviz-error'>PicoViz: " + e.message + "</div>";
      throw e;
    });
  }

  var PicoViz = { create: create, Viewer: Viewer,
    _test: { marchingCubes: marchingCubes, ssDims: ssDims, rmfNormals: rmfNormals,
      hsvToRGB: hsvToRGB, spectrumColor: spectrumColor,
      stickJointSpheres: stickJointSpheres, applyHydrogenScale: applyHydrogenScale,
      ptDist: ptDist, ptMid: ptMid, pinchZoomFactor: pinchZoomFactor } };
  root.PicoViz = PicoViz;
  if (typeof module !== "undefined" && module.exports) module.exports = PicoViz;
})(typeof globalThis !== "undefined" ? globalThis : this);
