(function () {
  'use strict';

  var THREE = window.THREE;
  var statusEl = document.getElementById('status');
  if (!THREE) {
    statusEl.textContent = 'The 3D engine file did not load, so the studio cannot start.';
    return;
  }

  // ---------- small helpers ----------
  function $(id) { return document.getElementById(id); }
  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function lerp(a, b, u) { return a + (b - a) * u; }
  function lerpArr(a, b, u) { return [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)]; }
  function deepCopy(v) { return JSON.parse(JSON.stringify(v)); }
  function num(v, d) { var n = parseFloat(v); return isFinite(n) ? n : d; }
  function r3(v) { return Math.round(v * 1000) / 1000; }
  function vec(a, d) {
    if (!Array.isArray(a) || a.length !== 3) return d.slice();
    return a.map(function (v, i) { return isFinite(Number(v)) ? Number(v) : d[i]; });
  }
  function hexOk(h, d) { return /^#[0-9a-fA-F]{6}$/.test(h) ? h : d; }

  var FPS = 30;
  var DEG = Math.PI / 180;
  var TWO_PI = Math.PI * 2;
  var DEFAULT_COLORS = ['#ff7a59', '#4fb3ff', '#ffd166', '#06d6a0', '#c77dff', '#ef476f'];
  var EASE = {
    linear: function (x) { return x; },
    ease: function (x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; },
    bounce: function (x) {
      var n = 7.5625, d = 2.75;
      if (x < 1 / d) return n * x * x;
      if (x < 2 / d) { x -= 1.5 / d; return n * x * x + 0.75; }
      if (x < 2.5 / d) { x -= 2.25 / d; return n * x * x + 0.9375; }
      x -= 2.625 / d; return n * x * x + 0.984375;
    },
    elastic: function (x) {
      if (x === 0 || x === 1) return x;
      var c = (2 * Math.PI) / 3;
      return Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c) + 1;
    },
    overshoot: function (x) {
      var c1 = 1.70158, c3 = c1 + 1;
      return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
    }
  };
  var PRESETS = { none: 'None', idle: 'Idle', walk: 'Walk', wave: 'Wave', jump: 'Jump', spin: 'Spin' };
  var PALETTES = {
    warm: { label: 'Warm', colors: ['#ff7a59', '#ffb347', '#ffd166', '#ef476f', '#8c2f39'] },
    cool: { label: 'Cool', colors: ['#4fb3ff', '#06d6a0', '#118ab2', '#073b4c', '#caf0f8'] },
    earth: { label: 'Earth', colors: ['#6b4a2b', '#a68a64', '#606c38', '#283618', '#dda15e'] },
    neon: { label: 'Neon', colors: ['#ff00c8', '#00f5d4', '#fee440', '#9b5de5', '#00bbf9'] },
    greys: { label: 'Greys', colors: ['#f8f9fa', '#ced4da', '#868e96', '#495057', '#212529'] }
  };
  var LIB_KEY = '3d-scene-studio.my-library.v1';

  // ---------- 3D building blocks ----------
  function std(color, rough, metal) {
    return new THREE.MeshStandardMaterial({ color: color, roughness: rough == null ? 0.6 : rough, metalness: metal || 0 });
  }
  function glow(color, strength) {
    return new THREE.MeshStandardMaterial({ color: color, emissive: color, emissiveIntensity: strength, roughness: 0.3 });
  }
  function add(g, geo, mat, x, y, z, rx, ry, rz) {
    var m = new THREE.Mesh(geo, mat);
    m.position.set(x || 0, y || 0, z || 0);
    if (rx || ry || rz) m.rotation.set(rx || 0, ry || 0, rz || 0);
    g.add(m);
    return m;
  }
  function rrShape(hw, hh, rad) {
    var s = new THREE.Shape();
    s.moveTo(-hw + rad, -hh);
    s.lineTo(hw - rad, -hh);
    s.quadraticCurveTo(hw, -hh, hw, -hh + rad);
    s.lineTo(hw, hh - rad);
    s.quadraticCurveTo(hw, hh, hw - rad, hh);
    s.lineTo(-hw + rad, hh);
    s.quadraticCurveTo(-hw, hh, -hw, hh - rad);
    s.lineTo(-hw, -hh + rad);
    s.quadraticCurveTo(-hw, -hh, -hw + rad, -hh);
    return s;
  }
  // A box with rounded, bevelled edges. Centred on the origin.
  function bevelBox(w, h, d, b) {
    b = Math.max(0.005, Math.min(b, w / 2.5, h / 2.5, d / 2.5));
    var hw = w / 2 - b, hh = h / 2 - b;
    var depth = Math.max(0.01, d - 2 * b);
    var rad = Math.max(0.002, Math.min(hw, hh) * 0.6);
    var geo = new THREE.ExtrudeGeometry(rrShape(hw, hh, rad), {
      depth: depth, bevelEnabled: true, bevelThickness: b, bevelSize: b,
      bevelSegments: 3, curveSegments: 6, steps: 1
    });
    geo.translate(0, 0, -depth / 2);
    return geo;
  }
  function capsule(r, len) { return new THREE.CapsuleGeometry(r, len, 6, 16); }

  // Move a built object so its lowest point sits on the floor (y = 0).
  function ground(g) {
    g.updateMatrixWorld(true);
    var box = new THREE.Box3().setFromObject(g);
    var dy = -box.min.y;
    g.children.forEach(function (c) { c.position.y += dy; });
  }
  function shadowify(g) {
    g.traverse(function (c) {
      if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; }
    });
  }

  function buildPerson(g, main) {
    var skin = std(0xf1c27d, 0.7), pants = std(0x2f3a4f, 0.8);
    var shoe = std(0x1b1d22, 0.6), hair = std(0x2a1d14, 0.9);
    var J = {};
    function joint(name, x, y, z, parent) {
      var p = new THREE.Group();
      p.position.set(x, y, z);
      (parent || g).add(p);
      J[name] = p;
      return p;
    }
    // torso and neck
    add(g, capsule(0.19, 0.3), main, 0, 1.32, 0).scale.set(1.25, 1, 0.8);
    add(g, new THREE.CylinderGeometry(0.06, 0.06, 0.12, 16), skin, 0, 1.68, 0);
    // legs: hip joint, knee joint, shoe
    ['L', 'R'].forEach(function (side) {
      var sx = side === 'L' ? -0.11 : 0.11;
      var hip = joint('hip' + side, sx, 0.98, 0);
      add(hip, capsule(0.085, 0.26), pants, 0, -0.215, 0);
      var knee = joint('knee' + side, 0, -0.43, 0, hip);
      add(knee, capsule(0.075, 0.26), pants, 0, -0.205, 0);
      add(knee, bevelBox(0.16, 0.1, 0.3, 0.03), shoe, 0, -0.42, 0.04);
    });
    // arms: shoulder joint, elbow joint, hand
    ['L', 'R'].forEach(function (side) {
      var sx = side === 'L' ? -0.29 : 0.29;
      var sh = joint('sh' + side, sx, 1.5, 0);
      add(sh, capsule(0.065, 0.2), main, 0, -0.165, 0);
      var el = joint('el' + side, 0, -0.33, 0, sh);
      add(el, capsule(0.058, 0.2), main, 0, -0.165, 0);
      add(el, new THREE.SphereGeometry(0.07, 16, 12), skin, 0, -0.36, 0);
    });
    // head with hair
    var head = joint('head', 0, 1.66, 0);
    add(head, new THREE.SphereGeometry(0.17, 32, 24), skin, 0, 0.15, 0);
    add(head, new THREE.SphereGeometry(0.178, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.5), hair, 0, 0.16, 0);
    g.userData.joints = J;
  }

  // Shape library: each entry builds its parts around the origin (grounded afterwards).
  var LIB = {
    cube: { label: 'Cube', group: 'basic', build: function (g, m) { add(g, bevelBox(1, 1, 1, 0.04), m); } },
    sphere: { label: 'Sphere', group: 'basic', build: function (g, m) { add(g, new THREE.SphereGeometry(0.5, 48, 32), m); } },
    cone: { label: 'Cone', group: 'basic', build: function (g, m) { add(g, new THREE.ConeGeometry(0.5, 1, 48), m); } },
    cylinder: { label: 'Cylinder', group: 'basic', build: function (g, m) { add(g, new THREE.CylinderGeometry(0.5, 0.5, 1, 48), m); } },
    torus: { label: 'Ring', group: 'basic', build: function (g, m) { add(g, new THREE.TorusGeometry(0.4, 0.15, 28, 72), m); } },
    box: { label: 'Bevel box', group: 'props', build: function (g, m) { add(g, bevelBox(1.4, 0.7, 1, 0.12), m); } },
    phone: {
      label: 'Phone', group: 'props',
      build: function (g, m) {
        add(g, bevelBox(0.5, 1.0, 0.09, 0.035), m);
        add(g, bevelBox(0.42, 0.84, 0.01, 0.003), std(0x0b1426, 0.15, 0.3), 0, 0, 0.05);
      }
    },
    chair: {
      label: 'Chair', group: 'props',
      build: function (g, m) {
        var leg = std(0x2b2b2b, 0.4, 0.6);
        add(g, bevelBox(0.6, 0.07, 0.6, 0.02), m, 0, 0.45, 0);
        add(g, bevelBox(0.6, 0.55, 0.07, 0.02), m, 0, 0.76, -0.265);
        [[-0.26, -0.26], [0.26, -0.26], [-0.26, 0.26], [0.26, 0.26]].forEach(function (p) {
          add(g, new THREE.CylinderGeometry(0.03, 0.03, 0.45, 20), leg, p[0], 0.225, p[1]);
        });
      }
    },
    table: {
      label: 'Table', group: 'props',
      build: function (g, m) {
        var leg = std(0x2b2b2b, 0.4, 0.6);
        add(g, bevelBox(1.4, 0.08, 0.8, 0.03), m, 0, 0.74, 0);
        [[-0.6, -0.33], [0.6, -0.33], [-0.6, 0.33], [0.6, 0.33]].forEach(function (p) {
          add(g, new THREE.CylinderGeometry(0.035, 0.035, 0.74, 20), leg, p[0], 0.37, p[1]);
        });
      }
    },
    lamp: {
      label: 'Lamp', group: 'props',
      build: function (g, m) {
        var pts = [[0, 0], [0.22, 0], [0.22, 0.03], [0.12, 0.06], [0.035, 0.12], [0.03, 1.1], [0, 1.12]];
        add(g, new THREE.LatheGeometry(pts.map(function (p) { return new THREE.Vector2(p[0], p[1]); }), 32), m);
        m.side = THREE.DoubleSide;
        add(g, new THREE.CylinderGeometry(0.16, 0.3, 0.36, 48, 1, true), m, 0, 1.3, 0);
        add(g, new THREE.SphereGeometry(0.07, 20, 14), glow(0xfff2b0, 1.4), 0, 1.15, 0);
      }
    },
    car: {
      label: 'Car', group: 'props',
      build: function (g, m) {
        var glass = std(0x9fd3ff, 0.08, 0.1), rubber = std(0x161616, 0.9), metal = std(0xcccccc, 0.3, 0.8);
        add(g, bevelBox(2.0, 0.5, 1.0, 0.12), m, 0, 0.4, 0);
        add(g, bevelBox(1.0, 0.45, 0.9, 0.1), m, -0.1, 0.875, 0);
        add(g, bevelBox(0.6, 0.26, 0.02, 0.006), glass, -0.1, 0.9, 0.455);
        add(g, bevelBox(0.6, 0.26, 0.02, 0.006), glass, -0.1, 0.9, -0.455);
        [[-0.62, 0.52], [0.62, 0.52], [-0.62, -0.52], [0.62, -0.52]].forEach(function (p) {
          add(g, new THREE.CylinderGeometry(0.18, 0.18, 0.2, 32), rubber, p[0], 0.18, p[1], Math.PI / 2, 0, 0);
          add(g, new THREE.CylinderGeometry(0.09, 0.09, 0.22, 20), metal, p[0], 0.18, p[1], Math.PI / 2, 0, 0);
        });
        add(g, new THREE.SphereGeometry(0.07, 16, 12), glow(0xfff3c4, 0.8), 1.0, 0.45, 0.33);
        add(g, new THREE.SphereGeometry(0.07, 16, 12), glow(0xfff3c4, 0.8), 1.0, 0.45, -0.33);
      }
    },
    tree: {
      label: 'Tree', group: 'props',
      build: function (g, m) {
        add(g, new THREE.CylinderGeometry(0.1, 0.14, 1.0, 24), std(0x6b4a2b, 0.9), 0, 0.5, 0);
        add(g, new THREE.IcosahedronGeometry(0.6, 2), m, 0, 1.5, 0);
        add(g, new THREE.IcosahedronGeometry(0.42, 2), m, 0.25, 1.95, 0.1);
        add(g, new THREE.IcosahedronGeometry(0.38, 2), m, -0.2, 1.9, -0.15);
      }
    },
    vase: {
      label: 'Vase', group: 'props',
      build: function (g, m) {
        var pts = [[0, 0], [0.28, 0], [0.36, 0.25], [0.3, 0.6], [0.16, 0.85], [0.12, 0.98], [0.18, 1.05], [0.2, 1.1]];
        add(g, new THREE.LatheGeometry(pts.map(function (p) { return new THREE.Vector2(p[0], p[1]); }), 48), m);
      }
    },
    character: { label: 'Person', group: 'people', build: buildPerson }
  };
  var GROUPS = [['basic', 'Basic shapes'], ['props', 'Detailed props'], ['people', 'Characters']];

  // ---------- renderer, lights and stage ----------
  var stage = $('stage');
  var objList = $('objList');
  var tracksEl = $('tracks');
  var scrub = $('scrub');
  var timeLbl = $('timeLbl');
  var frameIn = $('frameIn');
  var durInput = $('dur');
  var btnPlay = $('btnPlay');
  var chkLoop = $('chkLoop');
  var fmtSel = $('fmt');
  var pName = $('pName');
  var pColor = $('pColor');
  var pPreset = $('pPreset');
  var pEase = $('pEase');
  var presetRow = $('presetRow');
  var objProps = $('objProps');
  var noSel = $('noSel');
  var animNote = $('animNote');
  var uniform = $('uniform');
  var mRough = $('mRough'), mMetal = $('mMetal'), mEmC = $('mEmC'), mEmI = $('mEmI');
  var fieldEls = {};
  document.querySelectorAll('[data-f]').forEach(function (n) { fieldEls[n.dataset.f] = n; });

  var scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1b1f26);
  var camera = new THREE.PerspectiveCamera(45, 1, 0.1, 300);
  var renderer = new THREE.WebGLRenderer({ antialias: true });
  var basePR = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(basePR);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  var canvas = renderer.domElement;
  canvas.style.touchAction = 'none';
  stage.insertBefore(canvas, statusEl);

  var ambient = new THREE.AmbientLight(0xffffff, 0.55);
  scene.add(ambient);
  var sun = new THREE.DirectionalLight(0xffffff, 1.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -12;
  sun.shadow.camera.right = 12;
  sun.shadow.camera.top = 12;
  sun.shadow.camera.bottom = -12;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 60;
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);
  scene.add(sun.target);

  var floor = new THREE.Mesh(
    new THREE.PlaneGeometry(60, 60),
    new THREE.MeshStandardMaterial({ color: 0x2b313b, roughness: 1 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  var grid = new THREE.GridHelper(60, 60, 0x4a5563, 0x313943);
  grid.position.y = 0.01;
  scene.add(grid);

  var orbit = { theta: 0.7, phi: 1.1, radius: 11, target: new THREE.Vector3(0, 1, 0) };
  function orbitPos() {
    return new THREE.Vector3(
      orbit.target.x + orbit.radius * Math.sin(orbit.phi) * Math.cos(orbit.theta),
      orbit.target.y + orbit.radius * Math.cos(orbit.phi),
      orbit.target.z + orbit.radius * Math.sin(orbit.phi) * Math.sin(orbit.theta)
    );
  }

  function resizeToStage() {
    var w = Math.max(1, stage.clientWidth);
    var h = Math.max(1, stage.clientHeight);
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', function () { if (!exporting) resizeToStage(); });
  if (window.ResizeObserver) {
    new ResizeObserver(function () { if (!exporting) resizeToStage(); }).observe(stage);
  }

  // ---------- editor state ----------
  var nextId = 1;
  var objects = [];
  var camKeys = [];
  var lights = defaultLights();
  var duration = 4;          // seconds
  var cur = 0;               // current frame (whole number)
  var acc = 0;               // time carried between frames while playing
  var playing = false;
  var exporting = false;
  var recorder = null;
  var chunks = [];
  var sel = null;            // primary object id, 'cam', or null
  var selMany = [];          // every selected object id (multi-select)
  var multiMode = false;     // tap adds/removes objects from the selection (for phones)
  var clip = null;           // copied objects (positions relative to their centre)
  var pasteCount = 0;
  var previewing = false;    // play-through before export
  var lastEase = 'ease';
  var typeCount = {};
  var currentFov = 45;
  var past = [], future = [];
  var lastKind = null, lastAt = 0;

  function N() { return Math.max(1, Math.round(duration * FPS)); }
  function defaultLights() {
    return { ambC: '#ffffff', ambI: 0.55, sunC: '#fff4e6', sunI: 1.1, az: 40, el: 55, shadow: true };
  }
  function getSel() {
    if (typeof sel !== 'number') return null;
    for (var i = 0; i < objects.length; i++) if (objects[i].id === sel) return objects[i];
    return null;
  }
  function camLocked() { return camKeys.length > 0; }

  function applyLights() {
    ambient.color.set(lights.ambC);
    ambient.intensity = lights.ambI;
    sun.color.set(lights.sunC);
    sun.intensity = lights.sunI;
    var az = lights.az * DEG, el = lights.el * DEG, R = 14;
    sun.position.set(R * Math.cos(el) * Math.sin(az), R * Math.sin(el), R * Math.cos(el) * Math.cos(az));
    sun.castShadow = !!lights.shadow;
  }

  // ---------- objects ----------
  function applyMaterial(obj) {
    var main = obj.group.userData.main;
    main.color.set(obj.color);
    main.roughness = obj.mat.rough;
    main.metalness = obj.mat.metal;
    main.emissive.set(obj.mat.emissive);
    main.emissiveIntensity = obj.mat.emis;
  }

  function buildObj(obj) {
    var g = new THREE.Group();
    g.userData.objId = obj.id;
    var main = new THREE.MeshStandardMaterial({ color: obj.color });
    g.userData.main = main;
    LIB[obj.type].build(g, main);
    ground(g);
    shadowify(g);
    obj.group = g;
    applyMaterial(obj);
    scene.add(g);
    return g;
  }

  function disposeGroup(g) {
    g.traverse(function (c) {
      if (c.geometry) c.geometry.dispose();
      if (c.material) c.material.dispose();
    });
  }

  function defaultBase(n) {
    return { p: [(n % 5) * 1.5 - 3, 0, Math.floor(n / 5) * 1.5], r: [0, 0, 0], s: [1, 1, 1] };
  }

  function addObject(type, opts) {
    opts = opts || {};
    var n = objects.length;
    typeCount[type] = (typeCount[type] || 0) + 1;
    var obj = {
      id: opts.id || nextId++,
      type: type,
      name: opts.name || (LIB[type].label + ' ' + typeCount[type]),
      color: opts.color || DEFAULT_COLORS[n % DEFAULT_COLORS.length],
      mat: opts.mat || { rough: 0.5, metal: 0, emissive: '#000000', emis: 0 },
      preset: type === 'character' ? (opts.preset || 'idle') : 'none',
      base: opts.base || defaultBase(n),
      keys: opts.keys || []
    };
    if (obj.id >= nextId) nextId = obj.id + 1;
    objects.push(obj);
    buildObj(obj);
    return obj;
  }

  function removeObject(obj) {
    scene.remove(obj.group);
    disposeGroup(obj.group);
    objects.splice(objects.indexOf(obj), 1);
    selMany = selMany.filter(function (id) { return id !== obj.id; });
    if (sel === obj.id) sel = selMany.length ? selMany[selMany.length - 1] : null;
  }

  function clearScene() {
    objects.slice().forEach(function (o) {
      scene.remove(o.group);
      disposeGroup(o.group);
    });
    objects.length = 0;
    sel = null;
    selMany = [];
  }

  function objById(id) {
    for (var i = 0; i < objects.length; i++) if (objects[i].id === id) return objects[i];
    return null;
  }
  // All selected objects (empty when only the camera or nothing is selected).
  function selObjs() {
    return selMany.map(objById).filter(Boolean);
  }
  function snapOn() { return !!$('chkSnap').checked; }
  function stepVal() { return clamp(num($('snapStep').value, 0.5), 0.05, 10); }
  function snapV(v) {
    var s = stepVal();
    return Math.round(v / s) * s;
  }

  // ---------- keys (frame numbers) ----------
  function upsertKey(keys, key) {
    var found = false;
    for (var k = 0; k < keys.length; k++) {
      if (keys[k].fr === key.fr) { keys[k] = key; found = true; break; }
    }
    if (!found) keys.push(key);
    keys.sort(function (a, b) { return a.fr - b.fr; });
  }
  function keyAt(keys, fr) {
    for (var i = 0; i < keys.length; i++) if (keys[i].fr === fr) return keys[i];
    return null;
  }
  function evalKeys(keys, fr) {
    var n = keys.length;
    if (fr <= keys[0].fr) return keys[0];
    if (fr >= keys[n - 1].fr) return keys[n - 1];
    for (var i = 0; i < n - 1; i++) {
      var a = keys[i], b = keys[i + 1];
      if (fr >= a.fr && fr <= b.fr) {
        var u = (fr - a.fr) / Math.max(1, b.fr - a.fr);
        var e = EASE[a.ease] ? EASE[a.ease](u) : u;
        return {
          p: a.p && b.p ? lerpArr(a.p, b.p, e) : a.p,
          r: a.r && b.r ? lerpArr(a.r, b.r, e) : a.r,
          s: a.s && b.s ? lerpArr(a.s, b.s, e) : a.s,
          f: a.f !== undefined && b.f !== undefined ? lerp(a.f, b.f, e) : a.f
        };
      }
    }
    return keys[n - 1];
  }
  function transformAt(obj, fr) {
    if (obj.keys.length) {
      var k = evalKeys(obj.keys, fr);
      return { p: k.p, r: k.r, s: k.s || [1, 1, 1] };
    }
    return obj.base;
  }

  // ---------- character actions (on top of the keyed transform) ----------
  function applyPreset(obj, time) {
    var g = obj.group;
    var J = g.userData.joints;
    if (!J) return;
    Object.keys(J).forEach(function (k) { J[k].rotation.set(0, 0, 0); });
    var w = time * TWO_PI * 1.2;
    switch (obj.preset) {
      case 'idle': {
        var s = Math.sin(time * TWO_PI * 0.5);
        J.shL.rotation.z = -0.08 - s * 0.05;
        J.shR.rotation.z = 0.08 + s * 0.05;
        J.head.rotation.x = s * 0.03;
        break;
      }
      case 'walk': {
        var sw = Math.sin(w);
        J.hipL.rotation.x = sw * 0.6;
        J.hipR.rotation.x = -sw * 0.6;
        J.kneeL.rotation.x = -Math.max(0, sw) * 0.9;
        J.kneeR.rotation.x = -Math.max(0, -sw) * 0.9;
        J.shL.rotation.x = -sw * 0.5;
        J.shR.rotation.x = sw * 0.5;
        g.position.y += Math.abs(sw) * 0.03;
        break;
      }
      case 'wave': {
        J.shR.rotation.z = 2.4 + Math.sin(w * 2) * 0.35;
        J.elR.rotation.x = -0.5 + Math.sin(w * 2) * 0.3;
        J.shL.rotation.z = -0.08;
        break;
      }
      case 'jump': {
        var hop = Math.max(0, Math.sin(w)) * 0.9;
        g.position.y += hop;
        J.hipL.rotation.x = -hop * 0.4;
        J.hipR.rotation.x = -hop * 0.4;
        J.kneeL.rotation.x = -hop * 0.8;
        J.kneeR.rotation.x = -hop * 0.8;
        J.shR.rotation.z = hop * 2.2;
        J.shL.rotation.z = -hop * 2.2;
        break;
      }
      case 'spin': {
        g.rotation.y += time * TWO_PI * 0.5;
        break;
      }
      default:
        break;
    }
  }

  function applyScene(fr) {
    objects.forEach(function (obj) {
      var tr = transformAt(obj, fr);
      var g = obj.group;
      g.position.set(tr.p[0], tr.p[1], tr.p[2]);
      g.rotation.set(tr.r[0] * DEG, tr.r[1] * DEG, tr.r[2] * DEG);
      g.scale.set(tr.s[0], tr.s[1], tr.s[2]);
      if (obj.type === 'character') applyPreset(obj, fr / FPS);
    });
  }

  function camAt(fr) {
    if (!camLocked()) return null;
    var k = evalKeys(camKeys, fr);
    return { p: k.p, r: k.r, f: k.f || 45 };
  }
  function applyCamera(fr) {
    var c = camAt(fr);
    var fov = 45;
    if (c) {
      camera.position.set(c.p[0], c.p[1], c.p[2]);
      camera.lookAt(c.r[0], c.r[1], c.r[2]);
      fov = c.f;
    } else {
      camera.position.copy(orbitPos());
      camera.lookAt(orbit.target);
    }
    if (fov !== currentFov) {
      currentFov = fov;
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  // ---------- camera moves (camera path presets) ----------
  function camPreset(kind) {
    var end = N();
    if (kind === 'pan') {
      camKeys = [
        { fr: 0, p: [-7, 3, 9], r: [0, 1, 0], f: 45, ease: 'ease' },
        { fr: end, p: [7, 3, 9], r: [0, 1, 0], f: 45, ease: 'ease' }
      ];
    } else if (kind === 'dolly') {
      camKeys = [
        { fr: 0, p: [0, 2, 12], r: [0, 1, 0], f: 40, ease: 'ease' },
        { fr: end, p: [0, 2, 5], r: [0, 1, 0], f: 81, ease: 'ease' }
      ];
    } else if (kind === 'orbit') {
      var keys = [];
      var steps = 16;
      for (var i = 0; i <= steps; i++) {
        var a = (i / steps) * TWO_PI;
        keys.push({
          fr: Math.round(end * i / steps),
          p: [9 * Math.cos(a), 3, 9 * Math.sin(a)],
          r: [0, 1, 0], f: 45, ease: 'linear'
        });
      }
      camKeys = keys;
    }
    changed();
    setStatus('Camera move added. Press Play to see it.');
  }

  // ---------- lists and timeline ----------
  function renderObjList() {
    objList.innerHTML = '';
    if (!objects.length) {
      var note = document.createElement('p');
      note.className = 'empty-note';
      note.textContent = 'Nothing in the scene yet. Tap a shape above to add it.';
      objList.appendChild(note);
      return;
    }
    objects.forEach(function (o) {
      var b = document.createElement('button');
      b.className = 'item' + (selMany.indexOf(o.id) >= 0 ? ' on' : '');
      b.textContent = o.name + (o.keys.length ? ' (' + o.keys.length + ' keys)' : '');
      b.addEventListener('click', function (e) {
        if (e.shiftKey || e.ctrlKey || e.metaKey || multiMode) toggleSelect(o.id);
        else select(o.id);
      });
      objList.appendChild(b);
    });
  }

  function trackRow(id, label, keys) {
    var row = document.createElement('div');
    row.className = 'trow' + (sel === id || selMany.indexOf(id) >= 0 ? ' on' : '');
    var lb = document.createElement('button');
    lb.className = 'tlabel';
    lb.textContent = label;
    lb.addEventListener('click', function (e) {
      if (e.shiftKey || e.ctrlKey || e.metaKey || multiMode) toggleSelect(id);
      else select(id);
    });
    var bar = document.createElement('div');
    bar.className = 'tbar';
    bar.addEventListener('pointerdown', function (e) {
      var rect = bar.getBoundingClientRect();
      var u = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      select(id);
      setPlaying(false);
      setTime(Math.round(u * N()));
    });
    keys.forEach(function (k) {
      var mk = document.createElement('span');
      mk.className = 'mk';
      mk.style.left = clamp((k.fr / N()) * 100, 0, 100) + '%';
      mk.title = 'Key at frame ' + k.fr;
      mk.addEventListener('pointerdown', function (e) {
        e.stopPropagation();
        setPlaying(false);
        select(id);
        setTime(k.fr);
      });
      bar.appendChild(mk);
    });
    var ph = document.createElement('span');
    ph.className = 'ph';
    bar.appendChild(ph);
    row.appendChild(lb);
    row.appendChild(bar);
    return row;
  }

  function buildTracks() {
    tracksEl.innerHTML = '';
    tracksEl.appendChild(trackRow('cam', 'Camera', camKeys));
    objects.forEach(function (o) { tracksEl.appendChild(trackRow(o.id, o.name, o.keys)); });
  }

  function updateSelUI() {
    var obj = getSel();
    objProps.hidden = !obj;
    noSel.hidden = !!obj;
    noSel.textContent = sel === 'cam'
      ? 'Camera selected. Use the camera buttons below.'
      : 'Tap an object in the scene or in the list to edit it.';
    var n = selObjs().length;
    $('multiNote').hidden = n < 2;
    $('multiNote').textContent = n + ' objects selected. Position, rotation, scale, colour and delete apply to all of them. The first one shows its values.';
  }

  function setVal(el, v) {
    el.value = v;
    var o = el.closest && el.closest('label');
    var out = o && o.querySelector('output');
    if (out) out.textContent = Number(v).toFixed(2);
  }

  function setField(name, v) {
    fieldEls[name].value = r3(v);
  }

  function syncProps() {
    updateSelUI();
    var obj = getSel();
    if (!obj) return;
    pName.value = obj.name;
    pColor.value = obj.color;
    var tr = transformAt(obj, cur);
    ['p', 'r', 's'].forEach(function (g) {
      for (var i = 0; i < 3; i++) setField(g + i, tr[g][i]);
    });
    presetRow.hidden = obj.type !== 'character';
    pPreset.value = obj.preset;
    setVal(mRough, obj.mat.rough);
    setVal(mMetal, obj.mat.metal);
    mEmC.value = obj.mat.emissive;
    setVal(mEmI, obj.mat.emis);
    animNote.hidden = !obj.keys.length;
    var k = keyAt(obj.keys, cur);
    pEase.value = k ? k.ease : lastEase;
  }

  function syncLightsUI() {
    $('lAmbC').value = lights.ambC;
    setVal($('lAmbI'), lights.ambI);
    $('lSunC').value = lights.sunC;
    setVal($('lSunI'), lights.sunI);
    setVal($('lAz'), lights.az);
    setVal($('lEl'), lights.el);
    $('lShadow').checked = !!lights.shadow;
  }

  function refreshLists() {
    renderObjList();
    buildTracks();
    updateSelUI();
    updateUndoButtons();
  }

  function changed() {
    refreshLists();
    applyScene(cur);
    applyCamera(cur);
    updateTimeUI();
  }

  function select(id) {
    sel = id;
    selMany = typeof id === 'number' ? [id] : [];
    refreshLists();
    syncProps();
  }
  // Add or remove one object from the selection (shift/ctrl click, or the "several" switch on phones).
  function toggleSelect(id) {
    if (typeof id !== 'number') return;
    var i = selMany.indexOf(id);
    if (i >= 0) {
      selMany.splice(i, 1);
      sel = selMany.length ? selMany[selMany.length - 1] : null;
    } else {
      selMany.push(id);
      sel = id;
    }
    refreshLists();
    syncProps();
  }
  function selectAll() {
    selMany = objects.map(function (o) { return o.id; });
    sel = selMany.length ? selMany[selMany.length - 1] : null;
    refreshLists();
    syncProps();
    setStatus(selMany.length + ' objects selected.');
  }

  // ---------- undo and redo ----------
  function stateOf() {
    return {
      duration: duration,
      lights: deepCopy(lights),
      cameraKeys: deepCopy(camKeys),
      objects: objects.map(function (o) {
        return {
          id: o.id, type: o.type, name: o.name, color: o.color, mat: deepCopy(o.mat),
          preset: o.preset, base: deepCopy(o.base), keys: deepCopy(o.keys)
        };
      })
    };
  }

  // Call before changing the scene. Quick repeated edits of one kind (typing, dragging a slider) merge into one step.
  function commit(kind) {
    var now = Date.now();
    if (kind && kind === lastKind && now - lastAt < 1200) { lastAt = now; return; }
    past.push(JSON.stringify(stateOf()));
    if (past.length > 100) past.shift();
    future = [];
    lastKind = kind || null;
    lastAt = now;
    updateUndoButtons();
  }

  function updateUndoButtons() {
    $('btnUndo').disabled = past.length === 0;
    $('btnRedo').disabled = future.length === 0;
  }

  function undo() {
    if (!past.length || exporting) return;
    future.push(JSON.stringify(stateOf()));
    restoreState(JSON.parse(past.pop()));
    lastKind = null;
    setStatus('Undone.');
  }
  function redo() {
    if (!future.length || exporting) return;
    past.push(JSON.stringify(stateOf()));
    restoreState(JSON.parse(future.pop()));
    lastKind = null;
    setStatus('Redone.');
  }

  // ---------- playback ----------
  function setStatus(msg, ms) {
    statusEl.textContent = msg;
    clearTimeout(setStatus.timer);
    if (ms !== 0) setStatus.timer = setTimeout(function () { statusEl.textContent = ''; }, ms || 3000);
  }

  function updatePlayBtn() {
    btnPlay.textContent = playing ? 'Pause' : 'Play';
    btnPlay.disabled = exporting;
    $('btnPreview').disabled = exporting;
    $('btnExport').disabled = exporting;
  }

  // Preview: plays the whole timeline once in the viewport, with the grid hidden as in the video.
  function startPreview() {
    if (exporting) return;
    previewing = true;
    grid.visible = false;
    playing = false;
    cur = 0;
    acc = 0;
    playing = true;
    updatePlayBtn();
    setStatus('Preview playing. Press Stop to end it.', 0);
  }
  function endPreview() {
    previewing = false;
    grid.visible = true;
  }

  function setPlaying(v) {
    if (exporting) { if (v === false) { playing = false; updatePlayBtn(); } return; }
    if (v === false && previewing) endPreview();
    playing = !!v;
    if (playing && cur >= N()) cur = 0;
    acc = 0;
    updatePlayBtn();
  }

  function setTime(fr) {
    cur = clamp(Math.round(fr), 0, N());
    applyScene(cur);
    applyCamera(cur);
    updateTimeUI();
    if (!playing) syncProps();
  }

  function updateTimeUI() {
    scrub.max = N();
    scrub.value = cur;
    timeLbl.textContent = 'Frame ' + cur + ' of ' + N() + ' (' + (cur / FPS).toFixed(2) + ' s)';
    if (document.activeElement !== frameIn) frameIn.value = cur;
    var pct = (cur / N()) * 100 + '%';
    document.querySelectorAll('.ph').forEach(function (n) { n.style.left = pct; });
  }

  function stopRecorder() {
    playing = false;
    updatePlayBtn();
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  }

  var last = performance.now();
  function frame(now) {
    var dt = clamp((now - last) / 1000, 0, 0.1);
    last = now;
    if (playing) {
      acc += dt;
      var step = Math.floor(acc * FPS);
      if (step > 0) { acc -= step / FPS; cur += step; }
      var end = N();
      if (cur >= end) {
        if (exporting) { cur = end; playing = false; }
        else if (previewing) { cur = end; setPlaying(false); setStatus('Preview finished. Press Export video when ready.'); }
        else if (chkLoop.checked) cur = cur % end;
        else { cur = end; setPlaying(false); }
      }
    }
    applyScene(cur);
    applyCamera(cur);
    renderer.render(scene, camera);
    if (exporting && playing === false && recorder && recorder.state === 'recording') stopRecorder();
    if (!exporting) updateTimeUI();
    requestAnimationFrame(frame);
  }

  // ---------- picking and viewport camera ----------
  var pointers = new Map();
  var moved = 0;
  var multi = false;
  var pinchPrev = 0;
  var ray = new THREE.Raycaster();
  var ndc = new THREE.Vector2();

  function pinchDist() {
    var pts = Array.from(pointers.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  function pick(cx, cy, additive) {
    var rect = canvas.getBoundingClientRect();
    ndc.x = ((cx - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((cy - rect.top) / rect.height) * 2 + 1;
    ray.setFromCamera(ndc, camera);
    var hits = ray.intersectObjects(objects.map(function (o) { return o.group; }), true);
    for (var i = 0; i < hits.length; i++) {
      var o = hits[i].object;
      while (o && o.userData.objId === undefined) o = o.parent;
      if (o) {
        if (additive) toggleSelect(o.userData.objId); else select(o.userData.objId);
        return;
      }
    }
    if (!additive) select(null);
  }

  canvas.addEventListener('pointerdown', function (e) {
    if (exporting) return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) { moved = 0; multi = false; }
    if (pointers.size === 2) { multi = true; pinchPrev = pinchDist(); }
  });

  canvas.addEventListener('pointermove', function (e) {
    if (!pointers.has(e.pointerId)) return;
    var prev = pointers.get(e.pointerId);
    var dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      var d = pinchDist();
      if (pinchPrev > 0 && d > 0) orbit.radius = clamp(orbit.radius * pinchPrev / d, 3, 40);
      pinchPrev = d;
      moved += 10;
      return;
    }
    if (pointers.size === 1 && !camLocked()) {
      orbit.theta -= dx * 0.01;
      orbit.phi = clamp(orbit.phi - dy * 0.01, 0.05, 1.5);
    }
    moved += Math.abs(dx) + Math.abs(dy);
  });

  function endPointer(e) {
    var wasOne = pointers.size === 1;
    pointers.delete(e.pointerId);
    if (wasOne && pointers.size === 0 && !multi && moved < 6 && e.type === 'pointerup' && !exporting) {
      pick(e.clientX, e.clientY, !!(e.shiftKey || e.ctrlKey || e.metaKey || multiMode));
    }
    if (pointers.size === 0) multi = false;
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  canvas.addEventListener('wheel', function (e) {
    if (camLocked() || exporting) return;
    e.preventDefault();
    orbit.radius = clamp(orbit.radius * (1 + e.deltaY * 0.001), 3, 40);
  }, { passive: false });

  var VIEWS = {
    three: { theta: 0.7, phi: 1.1 },
    front: { theta: Math.PI / 2, phi: 1.35 },
    side: { theta: 0, phi: 1.35 },
    top: { theta: 0, phi: 0.05 }
  };
  function setView(name) {
    var v = VIEWS[name];
    if (!v) return;
    orbit.theta = v.theta;
    orbit.phi = v.phi;
    orbit.radius = 11;
    orbit.target.set(0, 1, 0);
    if (camLocked()) setStatus('Camera keys are on, so the camera follows them. Clear camera keys to use this view.');
    applyCamera(cur);
  }

  // ---------- editing the selected object ----------
  function readFields(base) {
    var out = { p: [], r: [], s: [] };
    ['p', 'r', 's'].forEach(function (g) {
      for (var i = 0; i < 3; i++) {
        out[g][i] = num(fieldEls[g + i].value, base[g][i]);
      }
    });
    out.s = out.s.map(function (v) { return clamp(v, 0.05, 20); });
    return out;
  }

  // Writes a full transform for one object at the current frame (as a key, or as its resting place).
  function setTransformAt(o, nv) {
    if (o.keys.length) {
      var existing = keyAt(o.keys, cur);
      upsertKey(o.keys, { fr: cur, p: nv.p, r: nv.r, s: nv.s, ease: existing ? existing.ease : lastEase });
      return !existing;
    }
    o.base = { p: nv.p, r: nv.r, s: nv.s };
    return false;
  }

  // Applies a change of some fields to every selected object. Moves and turns add the change;
  // scale multiplies, so a group keeps its proportions.
  function applyFieldChange(obj, tr, vals, fieldsChanged) {
    var targets = selObjs();
    if (targets.indexOf(obj) < 0) targets = [obj];
    var added = false;
    commit('field');
    targets.forEach(function (o) {
      var nv;
      if (targets.length === 1) {
        nv = { p: vals.p.slice(), r: vals.r.slice(), s: vals.s.slice() };
      } else {
        var otr = transformAt(o, cur);
        nv = { p: otr.p.slice(), r: otr.r.slice(), s: (otr.s || [1, 1, 1]).slice() };
        fieldsChanged.forEach(function (k) {
          var g = k.charAt(0), i = +k.charAt(1);
          var oldV = tr[g][i], newV = vals[g][i];
          if (g === 's') nv.s[i] = clamp(oldV ? nv.s[i] * (newV / oldV) : newV, 0.05, 20);
          else nv[g][i] = nv[g][i] + (newV - oldV);
        });
      }
      if (snapOn()) nv.p = nv.p.map(function (v, i) { return fieldsChanged.indexOf('p' + i) >= 0 || targets.length > 1 ? snapV(v) : v; });
      if (setTransformAt(o, nv)) added = true;
    });
    if (added) refreshLists();
    applyScene(cur);
  }

  function onField(e) {
    var obj = getSel();
    if (!obj || exporting) return;
    var f = e.target.dataset.f;
    var changedF = [f];
    if (f && f.charAt(0) === 's' && uniform.checked) {
      var v = clamp(num(e.target.value, 1), 0.05, 20);
      fieldEls.s0.value = v;
      fieldEls.s1.value = v;
      fieldEls.s2.value = v;
      changedF = ['s0', 's1', 's2'];
    }
    var tr = transformAt(obj, cur);
    var vals = readFields(tr);
    if (snapOn() && f && f.charAt(0) === 'p') {
      var i = +f.charAt(1);
      vals.p[i] = snapV(vals.p[i]);
      fieldEls[f].value = r3(vals.p[i]);
    }
    applyFieldChange(obj, tr, vals, changedF);
  }

  // Nudge buttons: move every selected object one grid step along an axis.
  function nudge(axis, dir) {
    if (exporting) return;
    var targets = selObjs();
    if (!targets.length) { var one = getSel(); if (one) targets = [one]; }
    if (!targets.length) { setStatus('Select an object first.'); return; }
    var d = dir * stepVal();
    commit(null);
    var added = false;
    targets.forEach(function (o) {
      var otr = transformAt(o, cur);
      var nv = { p: otr.p.slice(), r: otr.r.slice(), s: (otr.s || [1, 1, 1]).slice() };
      nv.p[axis] = nv.p[axis] + d;
      if (snapOn()) nv.p[axis] = snapV(nv.p[axis]);
      if (setTransformAt(o, nv)) added = true;
    });
    if (added) refreshLists();
    applyScene(cur);
    syncProps();
  }
  document.querySelectorAll('[data-nudge]').forEach(function (b) {
    b.addEventListener('click', function () {
      var code = b.dataset.nudge;   // e.g. "x-" or "y+"
      nudge({ x: 0, y: 1, z: 2 }[code.charAt(0)], code.charAt(1) === '+' ? 1 : -1);
    });
  });
  document.querySelectorAll('[data-f]').forEach(function (n) { n.addEventListener('input', onField); });

  pName.addEventListener('input', function () {
    var obj = getSel();
    if (!obj) return;
    commit('name');
    obj.name = pName.value.slice(0, 24) || obj.name;
    refreshLists();
  });

  // Targets for colour and material edits: every selected object, or the one object shown.
  function styleTargets() {
    var list = selObjs();
    if (!list.length && getSel()) list = [getSel()];
    return list;
  }

  pColor.addEventListener('input', function () {
    var list = styleTargets();
    if (!list.length) return;
    commit('color');
    list.forEach(function (o) { o.color = pColor.value; applyMaterial(o); });
  });

  function matInput(fn) {
    return function () {
      var list = styleTargets();
      if (!list.length) return;
      commit('mat');
      list.forEach(function (o) { fn(o); applyMaterial(o); });
    };
  }

  // Colour palettes: one click sets the colour of the selected object(s).
  function buildPalettes() {
    var sel2 = $('palSel');
    Object.keys(PALETTES).forEach(function (k) {
      var op = document.createElement('option');
      op.value = k;
      op.textContent = PALETTES[k].label;
      sel2.appendChild(op);
    });
    sel2.addEventListener('change', drawSwatches);
    drawSwatches();
    function drawSwatches() {
      var box = $('swatches');
      box.innerHTML = '';
      PALETTES[sel2.value].colors.forEach(function (c) {
        var b = document.createElement('button');
        b.className = 'swatch';
        b.style.background = c;
        b.title = 'Set colour ' + c;
        b.setAttribute('aria-label', 'Set colour ' + c);
        b.addEventListener('click', function () {
          var list = styleTargets();
          if (!list.length) { setStatus('Select an object first.'); return; }
          commit('color');
          list.forEach(function (o) { o.color = c; applyMaterial(o); });
          pColor.value = c;
          setStatus('Colour set.');
        });
        box.appendChild(b);
      });
    }
  }
  mRough.addEventListener('input', matInput(function (o) { o.mat.rough = clamp(+mRough.value, 0, 1); }));
  mMetal.addEventListener('input', matInput(function (o) { o.mat.metal = clamp(+mMetal.value, 0, 1); }));
  mEmC.addEventListener('input', matInput(function (o) { o.mat.emissive = hexOk(mEmC.value, '#000000'); }));
  mEmI.addEventListener('input', matInput(function (o) { o.mat.emis = clamp(+mEmI.value, 0, 3); }));
  [mRough, mMetal, mEmI].forEach(function (el) {
    el.addEventListener('input', function () { setVal(el, el.value); });
  });

  pPreset.addEventListener('change', function () {
    var obj = getSel();
    if (!obj) return;
    commit(null);
    obj.preset = pPreset.value;
    applyScene(cur);
  });
  pPreset.addEventListener('keydown', function (e) { e.stopPropagation(); });

  pEase.addEventListener('change', function () {
    lastEase = pEase.value;
    var obj = getSel();
    var list = sel === 'cam' ? camKeys : (obj ? obj.keys : null);
    var k = list ? keyAt(list, cur) : null;
    if (k) { commit(null); k.ease = lastEase; }
  });

  $('btnKey').addEventListener('click', function () {
    var obj = getSel();
    if (!obj) return;
    commit(null);
    var tr = transformAt(obj, cur);
    var existing = keyAt(obj.keys, cur);
    upsertKey(obj.keys, {
      fr: cur,
      p: tr.p.slice(), r: tr.r.slice(), s: tr.s.slice(),
      ease: existing ? existing.ease : lastEase
    });
    changed();
    setStatus('Key saved at frame ' + cur + '.');
  });

  $('btnKeyDel').addEventListener('click', removeKeyAtFrame);
  function removeKeyAtFrame() {
    var keys = null;
    if (sel === 'cam') keys = camKeys;
    else if (getSel()) keys = getSel().keys;
    if (!keys) { setStatus('Select an object or the camera first.'); return; }
    var idx = -1;
    for (var i = 0; i < keys.length; i++) if (keys[i].fr === cur) { idx = i; break; }
    if (idx < 0) { setStatus('No key on this frame for this selection.'); return; }
    commit(null);
    keys.splice(idx, 1);
    changed();
    syncProps();
    setStatus('Key removed.');
  }

  $('btnClearKeys').addEventListener('click', function () {
    var obj = getSel();
    if (!obj) return;
    commit(null);
    var tr = transformAt(obj, cur);
    obj.base = { p: tr.p.slice(), r: tr.r.slice(), s: tr.s.slice() };
    obj.keys = [];
    changed();
    syncProps();
    setStatus('All keys removed for this object.');
  });

  $('btnUndo').addEventListener('click', undo);
  $('btnRedo').addEventListener('click', redo);
  $('btnDup').addEventListener('click', duplicateSelected);
  // Turns the given objects into plain data, with positions measured from their common centre.
  function makeSpecs(list) {
    var cx = 0, cz = 0;
    list.forEach(function (o) { var t = transformAt(o, cur); cx += t.p[0]; cz += t.p[2]; });
    cx /= Math.max(1, list.length);
    cz /= Math.max(1, list.length);
    return list.map(function (o) {
      var b = deepCopy(o.base);
      b.p[0] -= cx; b.p[2] -= cz;
      var keys = deepCopy(o.keys);
      keys.forEach(function (k) { k.p[0] -= cx; k.p[2] -= cz; });
      return {
        type: o.type, name: o.name, color: o.color, mat: deepCopy(o.mat),
        preset: o.preset, base: b, keys: keys
      };
    });
  }
  // Adds specs back into the scene, with their common centre moved to (ax, az). Returns the new objects.
  function placeSpecs(specs, ax, az) {
    var made = [];
    specs.forEach(function (s) {
      var b = deepCopy(s.base);
      b.p[0] += ax; b.p[2] += az;
      var keys = deepCopy(s.keys);
      keys.forEach(function (k) { k.p[0] += ax; k.p[2] += az; });
      made.push(addObject(s.type, {
        name: s.name, color: s.color, mat: deepCopy(s.mat),
        preset: s.preset, base: b, keys: keys
      }));
    });
    return made;
  }
  function selectNew(list) {
    if (!list.length) return;
    selMany = list.map(function (o) { return o.id; });
    sel = selMany[selMany.length - 1];
    refreshLists();
    syncProps();
  }

  function duplicateSelected() {
    var list = selObjs();
    if (!list.length && getSel()) list = [getSel()];
    if (!list.length || exporting) return;
    commit(null);
    var specs = makeSpecs(list);
    var cx = 0, cz = 0;
    list.forEach(function (o) { var t = transformAt(o, cur); cx += t.p[0]; cz += t.p[2]; });
    cx /= list.length; cz /= list.length;
    specs.forEach(function (s) { s.name = s.name.slice(0, 18) + ' copy'; });
    var made = placeSpecs(specs, cx + 1.2, cz);
    changed();
    selectNew(made);
    applyScene(cur);
    setStatus(made.length === 1 ? 'Duplicated.' : made.length + ' objects duplicated.');
  }

  function copySelection() {
    var list = selObjs();
    if (!list.length && getSel()) list = [getSel()];
    if (!list.length) { setStatus('Select an object to copy.'); return; }
    clip = makeSpecs(list);
    pasteCount = 0;
    setStatus(clip.length === 1 ? 'Copied. Press Ctrl+V to paste.' : clip.length + ' objects copied. Press Ctrl+V to paste.');
  }
  function pasteClip() {
    if (!clip || !clip.length || exporting) { setStatus('Nothing copied yet. Select an object and press Ctrl+C.'); return; }
    commit(null);
    var spot = defaultBase(objects.length).p;
    pasteCount++;
    var made = placeSpecs(clip, spot[0] + (pasteCount - 1) * 0.3, spot[2] + (pasteCount - 1) * 0.3);
    changed();
    selectNew(made);
    setStatus(made.length === 1 ? 'Pasted.' : made.length + ' objects pasted.');
  }

  $('btnCopy').addEventListener('click', copySelection);
  $('btnPaste').addEventListener('click', pasteClip);
  $('btnSelAll').addEventListener('click', selectAll);
  $('chkMulti').addEventListener('change', function () { multiMode = this.checked; });

  $('btnDel').addEventListener('click', deleteSelected);
  function deleteSelected() {
    var list = selObjs();
    if (!list.length && getSel()) list = [getSel()];
    if (!list.length || exporting) return;
    commit(null);
    list.forEach(function (o) { removeObject(o); });
    changed();
    syncProps();
    setStatus((list.length === 1 ? 'Deleted.' : list.length + ' objects deleted.') + ' Undo brings them back.');
  }

  function addShape(type) {
    if (exporting) return;
    commit(null);
    var obj = addObject(type);
    select(obj.id);
    applyScene(cur);
    setStatus(obj.name + ' added.');
  }

  // ---------- lights ----------
  function readLights() {
    return {
      ambC: hexOk($('lAmbC').value, '#ffffff'),
      ambI: clamp(num($('lAmbI').value, 0.55), 0, 2),
      sunC: hexOk($('lSunC').value, '#ffffff'),
      sunI: clamp(num($('lSunI').value, 1.1), 0, 3),
      az: clamp(num($('lAz').value, 40), 0, 360),
      el: clamp(num($('lEl').value, 55), 5, 89),
      shadow: $('lShadow').checked
    };
  }
  ['lAmbC', 'lAmbI', 'lSunC', 'lSunI', 'lAz', 'lEl', 'lShadow'].forEach(function (id) {
    $(id).addEventListener('input', function () {
      commit('light');
      lights = readLights();
      applyLights();
      setVal($(id), $(id).value);
    });
  });

  // ---------- camera buttons ----------
  $('btnCamKey').addEventListener('click', function () {
    commit(null);
    var c = camAt(cur);
    if (!c) c = { p: orbitPos().toArray(), r: orbit.target.toArray(), f: currentFov };
    var existing = keyAt(camKeys, cur);
    upsertKey(camKeys, {
      fr: cur,
      p: c.p.slice(),
      r: c.r.slice(),
      f: c.f,
      ease: existing ? existing.ease : lastEase
    });
    changed();
    setStatus('Camera key saved at frame ' + cur + '.');
  });

  $('btnCamClear').addEventListener('click', function () {
    commit(null);
    camKeys = [];
    changed();
    setStatus('Camera keys cleared. You can move the view by dragging the scene.');
  });

  document.querySelectorAll('[data-cam]').forEach(function (b) {
    b.addEventListener('click', function () { commit(null); camPreset(b.dataset.cam); });
  });

  document.querySelectorAll('[data-view]').forEach(function (b) {
    b.addEventListener('click', function () { setView(b.dataset.view); });
  });

  // ---------- shape library ----------
  function buildLibrary() {
    GROUPS.forEach(function (gr) {
      var box = $(gr[0] === 'basic' ? 'libBasic' : gr[0] === 'props' ? 'libProps' : 'libChars');
      Object.keys(LIB).forEach(function (type) {
        if (LIB[type].group !== gr[0]) return;
        var b = document.createElement('button');
        b.textContent = LIB[type].label;
        b.setAttribute('data-add', type);
        b.addEventListener('click', function () { addShape(type); });
        box.appendChild(b);
      });
    });
  }

  // ---------- transport ----------
  btnPlay.addEventListener('click', function () { if (!exporting) setPlaying(!playing); });
  $('btnPreview').addEventListener('click', function () { startPreview(); });
  $('btnStop').addEventListener('click', function () {
    if (exporting) return;
    setPlaying(false);
    setTime(0);
  });
  function stepFrame(d) {
    if (exporting) return;
    setPlaying(false);
    setTime(cur + d);
  }
  $('btnPrevF').addEventListener('click', function () { stepFrame(-1); });
  $('btnNextF').addEventListener('click', function () { stepFrame(1); });

  function keyFramesInScope() {
    var obj = getSel();
    var list = [];
    if (sel === 'cam') list = camKeys;
    else if (obj) list = obj.keys;
    else objects.forEach(function (o) { list = list.concat(o.keys); });
    return list.map(function (k) { return k.fr; });
  }
  $('btnPrevK').addEventListener('click', function () {
    var frs = keyFramesInScope().filter(function (f) { return f < cur; });
    if (!frs.length) { setStatus('No earlier key.'); return; }
    setPlaying(false);
    setTime(Math.max.apply(null, frs));
  });
  $('btnNextK').addEventListener('click', function () {
    var frs = keyFramesInScope().filter(function (f) { return f > cur; });
    if (!frs.length) { setStatus('No later key.'); return; }
    setPlaying(false);
    setTime(Math.min.apply(null, frs));
  });

  scrub.addEventListener('input', function () {
    if (exporting) return;
    setPlaying(false);
    setTime(parseFloat(scrub.value));
  });
  frameIn.addEventListener('change', function () {
    if (exporting) return;
    setPlaying(false);
    setTime(num(frameIn.value, cur));
  });
  durInput.addEventListener('change', function () {
    if (exporting) return;
    duration = clamp(num(durInput.value, 4), 1, 60);
    durInput.value = duration;
    setTime(cur);
    buildTracks();
    updateTimeUI();
  });

  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) || '';
    var mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && (e.key === 'z' || e.key === 'Z') && !e.shiftKey && tag !== 'INPUT') { e.preventDefault(); undo(); return; }
    if (mod && !e.altKey && ((e.key === 'y' || e.key === 'Y') || ((e.key === 'z' || e.key === 'Z') && e.shiftKey)) && tag !== 'INPUT') { e.preventDefault(); redo(); return; }
    if (mod && (e.key === 'd' || e.key === 'D') && tag !== 'INPUT') { e.preventDefault(); duplicateSelected(); return; }
    if (mod && (e.key === 'c' || e.key === 'C') && tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA') { if (selObjs().length) { e.preventDefault(); copySelection(); } return; }
    if (mod && (e.key === 'v' || e.key === 'V') && tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA') { if (clip && !exporting) { e.preventDefault(); pasteClip(); } return; }
    if (mod && (e.key === 'a' || e.key === 'A') && tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA') { e.preventDefault(); selectAll(); return; }
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (mod) return;
    if (e.code === 'Space') { e.preventDefault(); if (!exporting) setPlaying(!playing); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); stepFrame(-1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); stepFrame(1); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selObjs().length) { e.preventDefault(); deleteSelected(); }
    if (e.key === 'Escape') { select(null); }
  });

  // ---------- My library (saved in this browser, works offline) ----------
  function readLib() {
    try {
      var v = JSON.parse(localStorage.getItem(LIB_KEY) || '[]');
      return Array.isArray(v) ? v : [];
    } catch (err) { return []; }
  }
  function writeLib(list) {
    try { localStorage.setItem(LIB_KEY, JSON.stringify(list)); return true; } catch (err) { return false; }
  }

  function renderLibrary() {
    var box = $('libList');
    box.innerHTML = '';
    var list = readLib();
    if (!list.length) {
      var note = document.createElement('p');
      note.className = 'empty-note';
      note.textContent = 'Nothing saved yet. Select objects, give them a name, then tap Save.';
      box.appendChild(note);
      return;
    }
    list.forEach(function (entry, idx) {
      var row = document.createElement('div');
      row.className = 'librow';
      var add = document.createElement('button');
      add.className = 'libadd';
      var count = (entry.items || []).length;
      add.textContent = (entry.name || 'Saved') + ' (' + count + ')';
      add.title = 'Add to the scene';
      add.addEventListener('click', function () { addFromLibrary(idx); });
      var del = document.createElement('button');
      del.className = 'libdel';
      del.textContent = 'Remove';
      del.title = 'Remove this from My library';
      del.addEventListener('click', function () { removeFromLibrary(idx); });
      row.appendChild(add);
      row.appendChild(del);
      box.appendChild(row);
    });
  }

  function saveSelectionToLibrary() {
    var list = selObjs();
    if (!list.length && getSel()) list = [getSel()];
    if (!list.length) { setStatus('Select one or more objects to save.'); return; }
    var all = readLib();
    var name = $('libName').value.trim().slice(0, 30) || ('Saved ' + (all.length + 1));
    all.push({ name: name, items: makeSpecs(list), saved: new Date().toISOString() });
    if (!writeLib(all)) { setStatus('This browser would not save it. Check that site storage is allowed.', 6000); return; }
    $('libName').value = '';
    renderLibrary();
    setStatus('Saved "' + name + '" to My library.');
  }

  function addFromLibrary(idx) {
    if (exporting) return;
    var entry = readLib()[idx];
    if (!entry || !Array.isArray(entry.items)) { setStatus('That saved item could not be found.'); renderLibrary(); return; }
    var specs = normState({ objects: entry.items }).objects;
    if (!specs.length) { setStatus('That saved item has nothing in it.'); return; }
    commit(null);
    var spot = defaultBase(objects.length).p;
    var made = placeSpecs(specs, spot[0], spot[2]);
    changed();
    selectNew(made);
    setStatus('Added "' + (entry.name || 'saved item') + '" to the scene.');
  }

  function removeFromLibrary(idx) {
    var all = readLib();
    var entry = all[idx];
    if (!entry) return;
    if (!window.confirm('Remove "' + (entry.name || 'this item') + '" from My library? This cannot be undone.')) return;
    all.splice(idx, 1);
    if (!writeLib(all)) { setStatus('Could not update My library in this browser.', 6000); return; }
    renderLibrary();
    setStatus('Removed from My library.');
  }

  $('btnLibSave').addEventListener('click', saveSelectionToLibrary);

  // ---------- save, open and restore ----------
  function serialize() {
    var s = stateOf();
    s.format = '3d-scene-studio';
    s.version = 2;
    s.fps = FPS;
    return s;
  }

  function normKeys(list, isCam) {
    if (!Array.isArray(list)) return [];
    var out = [];
    list.forEach(function (k) {
      if (!k || !Array.isArray(k.p) || k.p.length !== 3) return;
      var fr = typeof k.fr === 'number' ? k.fr : (typeof k.t === 'number' ? Math.round(k.t * FPS) : NaN);
      if (!isFinite(fr)) return;
      var key = {
        fr: Math.max(0, Math.round(fr)),
        p: vec(k.p, [0, 0, 0]),
        r: vec(k.r, [0, 0, 0]),
        ease: EASE[k.ease] ? k.ease : 'ease'
      };
      if (isCam) key.f = clamp(num(k.f, 45), 10, 120);
      else key.s = vec(k.s, [1, 1, 1]);
      out.push(key);
    });
    out.sort(function (a, b) { return a.fr - b.fr; });
    return out.filter(function (k, i) { return i === 0 || out[i - 1].fr !== k.fr; });
  }

  function normState(data) {
    if (!data || !Array.isArray(data.objects)) throw new Error('not a scene');
    var st = {
      duration: clamp(num(data.duration, 4), 1, 60),
      lights: data.lights ? {
        ambC: hexOk(data.lights.ambC, '#ffffff'), ambI: clamp(num(data.lights.ambI, 0.55), 0, 2),
        sunC: hexOk(data.lights.sunC, '#ffffff'), sunI: clamp(num(data.lights.sunI, 1.1), 0, 3),
        az: clamp(num(data.lights.az, 40), 0, 360), el: clamp(num(data.lights.el, 55), 5, 89),
        shadow: data.lights.shadow !== false
      } : defaultLights(),
      cameraKeys: normKeys(data.cameraKeys || data.camKeys, true),
      objects: []
    };
    data.objects.forEach(function (od) {
      if (!od || !LIB[od.type]) return;
      var m = od.mat || {};
      st.objects.push({
        id: typeof od.id === 'number' ? od.id : null,
        type: od.type,
        name: typeof od.name === 'string' && od.name.trim() ? od.name.slice(0, 24) : LIB[od.type].label,
        color: hexOk(od.color, DEFAULT_COLORS[0]),
        mat: {
          rough: clamp(num(m.rough, 0.5), 0, 1), metal: clamp(num(m.metal, 0), 0, 1),
          emissive: hexOk(m.emissive, '#000000'), emis: clamp(num(m.emis, 0), 0, 3)
        },
        preset: od.type === 'character' ? (PRESETS[od.preset] ? od.preset : 'idle') : 'none',
        base: od.base ? { p: vec(od.base.p, [0, 0, 0]), r: vec(od.base.r, [0, 0, 0]), s: vec(od.base.s, [1, 1, 1]) } : defaultBase(0),
        keys: normKeys(od.keys, false)
      });
    });
    return st;
  }

  function restoreState(st) {
    clearScene();
    duration = st.duration;
    durInput.value = duration;
    lights = st.lights;
    syncLightsUI();
    applyLights();
    camKeys = st.cameraKeys;
    st.objects.forEach(function (o) {
      addObject(o.type, {
        id: o.id || null, name: o.name, color: o.color, mat: o.mat,
        preset: o.preset, base: o.base, keys: o.keys
      });
    });
    cur = clamp(cur, 0, N());
    playing = false;
    updatePlayBtn();
    changed();
    syncProps();
  }

  $('btnSave').addEventListener('click', function () {
    var blob = new Blob([JSON.stringify(serialize(), null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'scene.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
    setStatus('Scene saved as a file.');
  });

  $('btnLoad').addEventListener('click', function () { $('fileLoad').click(); });
  $('fileLoad').addEventListener('change', function (e) {
    var f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f || exporting) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var st = normState(JSON.parse(String(reader.result)));
        commit(null);
        restoreState(st);
        setStatus('Scene opened.');
      } catch (err) {
        setStatus('That file could not be opened as a scene.');
      }
    };
    reader.readAsText(f);
  });

  // ---------- video export ----------
  function pickMime() {
    var list = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    if (typeof MediaRecorder === 'undefined') return null;
    for (var i = 0; i < list.length; i++) {
      if (MediaRecorder.isTypeSupported(list[i])) return list[i];
    }
    return null;
  }

  function exportVideo() {
    if (exporting) return;
    if (!canvas.captureStream) { setStatus('Video export needs a browser that can record the canvas.', 6000); return; }
    var mime = pickMime();
    if (!mime) { setStatus('Video export is not supported in this browser.', 6000); return; }
    // A preview may still be running: stop it so the export starts clean from the first frame.
    if (previewing) { playing = false; endPreview(); }

    var portrait = fmtSel.value === 'portrait';
    var W = portrait ? 1080 : 1920;
    var H = portrait ? 1920 : 1080;

    exporting = true;
    playing = false;
    setSelectionForExport();
    renderer.setPixelRatio(1);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();

    var stream = canvas.captureStream(FPS);
    chunks = [];
    recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8000000 });
    recorder.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    recorder.onstop = function () {
      var blob = new Blob(chunks, { type: 'video/webm' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = portrait ? 'scene-portrait.webm' : 'scene-landscape.webm';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
      window.studio.lastExport = { bytes: blob.size, width: W, height: H, mime: mime, frames: N(), fps: FPS };
      recorder = null;
      chunks = [];
      exporting = false;
      grid.visible = true;
      renderer.setPixelRatio(basePR);
      resizeToStage();
      updatePlayBtn();
      setTime(0);
      setStatus('Video saved to your downloads.', 6000);
    };

    cur = 0;
    acc = 0;
    playing = true;
    recorder.start(250);
    updatePlayBtn();
    setStatus('Recording the video. It plays in real time, so it takes as long as the timeline.', 0);
  }

  function setSelectionForExport() {
    // Export shows the animation only: hide the floor grid while recording.
    grid.visible = false;
  }

  $('btnExport').addEventListener('click', exportVideo);

  // ---------- start ----------
  window.studio = {
    count: function () { return objects.length; },
    ids: function () { return objects.map(function (o) { return o.id; }); },
    addShape: addShape,
    select: select,
    exportVideo: exportVideo,
    serialize: serialize,
    loadScene: function (data) { commit(null); restoreState(normState(data)); },
    setTime: setTime,
    getFrame: function () { return cur; },
    undo: undo,
    redo: redo,
    canUndo: function () { return past.length > 0; },
    lastExport: null,
    isExporting: function () { return exporting; }
  };
  window.studio.selectMany = function (ids) {
    selMany = ids.slice();
    sel = selMany.length ? selMany[selMany.length - 1] : null;
    refreshLists();
    syncProps();
  };
  window.studio.selected = function () { return selMany.slice(); };
  window.studio.selectAll = selectAll;
  window.studio.copy = copySelection;
  window.studio.paste = pasteClip;
  window.studio.deleteSelected = deleteSelected;
  window.studio.library = function () { return readLib(); };
  window.studio.saveLibrary = function (name, ids) {
    $('libName').value = name || '';
    selMany = ids.slice();
    sel = selMany[selMany.length - 1];
    saveSelectionToLibrary();
    return readLib().length;
  };
  window.studio.addLibrary = function (idx) { addFromLibrary(idx); return objects.length; };
  window.studio.removeLibrary = function (idx) {
    var real = window.confirm;
    window.confirm = function () { return true; };
    try { removeFromLibrary(idx); } finally { window.confirm = real; }
    return readLib().length;
  };
  window.studio.setSnap = function (on, step) {
    $('chkSnap').checked = !!on;
    $('snapStep').value = String(step);
  };
  window.studio.startPreview = startPreview;
  window.studio.stopPreview = function () { setPlaying(false); };
  window.studio.isPreviewing = function () { return previewing; };
  window.studio.isPlaying = function () { return playing; };
  window.studio.objectPos = function (id) {
    var o = objById(id);
    return o ? transformAt(o, cur).p.slice() : null;
  };

  buildPalettes();
  buildLibrary();
  renderLibrary();
  addObject('character', { name: 'Person 1', preset: 'walk' });
  applyLights();
  syncLightsUI();
  resizeToStage();
  changed();
  setTime(0);
  requestAnimationFrame(frame);
})();
