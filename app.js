(function () {
  'use strict';

  var THREE = window.THREE;
  var statusEl = document.getElementById('status');
  if (!THREE) {
    statusEl.textContent = 'The 3D engine file did not load, so the scene cannot start.';
    return;
  }

  function $(id) { return document.getElementById(id); }

  var stage = $('stage');
  var objList = $('objList');
  var tracksEl = $('tracks');
  var scrub = $('scrub');
  var timeLbl = $('timeLbl');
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

  var fieldEls = {};
  var outEls = {};
  document.querySelectorAll('[data-f]').forEach(function (n) { fieldEls[n.dataset.f] = n; });
  document.querySelectorAll('[data-o]').forEach(function (n) { outEls[n.dataset.o] = n; });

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

  var DEG = Math.PI / 180;
  var TWO_PI = Math.PI * 2;
  var KEY_TOL = 0.02;
  var DEFAULT_COLORS = ['#ff7a59', '#4fb3ff', '#ffd166', '#06d6a0', '#c77dff', '#ef476f'];
  var LABEL = { cube: 'Cube', sphere: 'Sphere', cone: 'Cone', torus: 'Torus', cylinder: 'Cylinder', character: 'Character' };
  var SHAPES = {
    cube: function () { return new THREE.BoxGeometry(1, 1, 1); },
    sphere: function () { return new THREE.SphereGeometry(0.5, 32, 16); },
    cone: function () { return new THREE.ConeGeometry(0.5, 1, 32); },
    torus: function () { return new THREE.TorusGeometry(0.4, 0.15, 16, 48); },
    cylinder: function () { return new THREE.CylinderGeometry(0.5, 0.5, 1, 32); }
  };

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function r2(v) { return Math.round(v * 100) / 100; }
  function lerp(a, b, u) { return a + (b - a) * u; }
  function lerpArr(a, b, u) { return [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)]; }
  function deepCopy(v) { return JSON.parse(JSON.stringify(v)); }

  // ---------- renderer and stage ----------
  var scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1b1f26);
  var camera = new THREE.PerspectiveCamera(45, 1, 0.1, 300);
  var renderer = new THREE.WebGLRenderer({ antialias: true });
  var basePR = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(basePR);
  var canvas = renderer.domElement;
  canvas.style.touchAction = 'none';
  stage.insertBefore(canvas, statusEl);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a4450, 0.9));
  var sun = new THREE.DirectionalLight(0xffffff, 1.0);
  sun.position.set(5, 10, 7);
  scene.add(sun);
  var ground = new THREE.Mesh(
    new THREE.PlaneGeometry(60, 60),
    new THREE.MeshStandardMaterial({ color: 0x2b313b, roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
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

  // ---------- state ----------
  var nextId = 1;
  var objects = [];
  var camKeys = [];
  var sel = null;          // object id, 'cam', or null
  var duration = 4;
  var t = 0;
  var playing = false;
  var exporting = false;
  var recorder = null;
  var chunks = [];
  var lastEase = 'ease';
  var typeCount = {};

  function getSel() {
    if (typeof sel !== 'number') return null;
    for (var i = 0; i < objects.length; i++) if (objects[i].id === sel) return objects[i];
    return null;
  }
  function camLocked() { return camKeys.length > 0; }

  // ---------- object construction ----------
  function mesh(geo, mat, x, y, z) {
    var m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    return m;
  }
  function limb(geo, mat, x, y, z) {
    var pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    var m = new THREE.Mesh(geo, mat);
    m.position.y = -geo.parameters.height / 2;
    pivot.add(m);
    return pivot;
  }

  function buildGroup(obj) {
    var g = new THREE.Group();
    g.userData.objId = obj.id;
    if (obj.type === 'character') {
      var mat = new THREE.MeshStandardMaterial({ color: obj.color, roughness: 0.6 });
      var skin = new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 0.7 });
      var body = mesh(new THREE.BoxGeometry(0.7, 0.8, 0.4), mat, 0, 1.0, 0);
      var head = mesh(new THREE.SphereGeometry(0.28, 24, 16), skin, 0, 1.7, 0);
      var armL = limb(new THREE.BoxGeometry(0.2, 0.7, 0.2), mat, -0.45, 1.35, 0);
      var armR = limb(new THREE.BoxGeometry(0.2, 0.7, 0.2), mat, 0.45, 1.35, 0);
      var legL = limb(new THREE.BoxGeometry(0.24, 0.6, 0.24), mat, -0.18, 0.6, 0);
      var legR = limb(new THREE.BoxGeometry(0.24, 0.6, 0.24), mat, 0.18, 0.6, 0);
      g.add(body, head, armL, armR, legL, legR);
      g.userData.parts = { body: body, head: head, armL: armL, armR: armR, legL: legL, legR: legR };
      g.userData.mat = mat;
    } else {
      var m2 = new THREE.MeshStandardMaterial({ color: obj.color, roughness: 0.5 });
      var shape = new THREE.Mesh(SHAPES[obj.type](), m2);
      shape.position.y = 0.5;
      g.add(shape);
      g.userData.mat = m2;
    }
    scene.add(g);
    obj.group = g;
    return g;
  }

  function disposeGroup(g) {
    g.traverse(function (c) {
      if (c.geometry) c.geometry.dispose();
      if (c.material) c.material.dispose();
    });
  }

  function addObject(type, opts) {
    opts = opts || {};
    var n = objects.length;
    typeCount[type] = (typeCount[type] || 0) + 1;
    var obj = {
      id: nextId++,
      type: type,
      name: opts.name || (LABEL[type] + ' ' + typeCount[type]),
      color: opts.color || DEFAULT_COLORS[n % DEFAULT_COLORS.length],
      preset: type === 'character' ? (opts.preset || 'idle') : 'none',
      base: opts.base || { p: [(n % 5) * 1.5 - 3, 0, Math.floor(n / 5) * 1.5], r: [0, 0, 0], s: [1, 1, 1] },
      keys: opts.keys || []
    };
    objects.push(obj);
    buildGroup(obj);
    return obj;
  }

  function removeObject(obj) {
    scene.remove(obj.group);
    disposeGroup(obj.group);
    objects.splice(objects.indexOf(obj), 1);
    if (sel === obj.id) sel = null;
  }

  // ---------- keys and interpolation ----------
  function upsertKey(keys, key) {
    var i = -1;
    for (var k = 0; k < keys.length; k++) {
      if (Math.abs(keys[k].t - key.t) < KEY_TOL) { i = k; break; }
    }
    if (i >= 0) keys[i] = key; else keys.push(key);
    keys.sort(function (a, b) { return a.t - b.t; });
  }
  function keyAt(keys, time) {
    for (var i = 0; i < keys.length; i++) if (Math.abs(keys[i].t - time) < KEY_TOL) return keys[i];
    return null;
  }

  function evalKeys(keys, time) {
    var n = keys.length;
    if (time <= keys[0].t) return keys[0];
    if (time >= keys[n - 1].t) return keys[n - 1];
    for (var i = 0; i < n - 1; i++) {
      var a = keys[i], b = keys[i + 1];
      if (time >= a.t && time <= b.t) {
        var u = (time - a.t) / Math.max(1e-6, b.t - a.t);
        var e = EASE[a.ease] ? EASE[a.ease](u) : u;
        return {
          p: lerpArr(a.p, b.p, e),
          r: lerpArr(a.r, b.r, e),
          s: lerpArr(a.s || [1, 1, 1], b.s || [1, 1, 1], e),
          f: a.f !== undefined && b.f !== undefined ? lerp(a.f, b.f, e) : undefined
        };
      }
    }
    return keys[n - 1];
  }

  function transformAt(obj, time) {
    if (obj.keys.length) {
      var k = evalKeys(obj.keys, time);
      return { p: k.p, r: k.r, s: k.s };
    }
    return obj.base;
  }

  // ---------- character actions (applied on top of keyed transform) ----------
  function resetParts(parts) {
    ['armL', 'armR', 'legL', 'legR'].forEach(function (k) { parts[k].rotation.set(0, 0, 0); });
    parts.head.rotation.set(0, 0, 0);
    parts.body.position.y = 1.0;
  }

  function applyPreset(obj, time) {
    var g = obj.group;
    var P = g.userData.parts;
    resetParts(P);
    var w = time * TWO_PI * 1.2;
    switch (obj.preset) {
      case 'idle': {
        var s = Math.sin(time * TWO_PI * 0.5);
        P.armL.rotation.z = -0.08 - s * 0.05;
        P.armR.rotation.z = 0.08 + s * 0.05;
        P.body.position.y = 1.0 + s * 0.01;
        break;
      }
      case 'walk': {
        var sw = Math.sin(w);
        P.legL.rotation.x = sw * 0.6;
        P.legR.rotation.x = -sw * 0.6;
        P.armL.rotation.x = -sw * 0.5;
        P.armR.rotation.x = sw * 0.5;
        g.position.y += Math.abs(sw) * 0.03;
        break;
      }
      case 'wave': {
        P.armR.rotation.z = 2.4 + Math.sin(w * 2) * 0.35;
        P.armL.rotation.z = -0.08;
        break;
      }
      case 'jump': {
        var hop = Math.max(0, Math.sin(w)) * 0.9;
        g.position.y += hop;
        P.legL.rotation.x = -hop * 0.4;
        P.legR.rotation.x = -hop * 0.4;
        P.armR.rotation.z = hop * 2.2;
        P.armL.rotation.z = -hop * 2.2;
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

  function applyScene(time) {
    for (var i = 0; i < objects.length; i++) {
      var obj = objects[i];
      var tr = transformAt(obj, time);
      var g = obj.group;
      g.position.set(tr.p[0], tr.p[1], tr.p[2]);
      g.rotation.set(tr.r[0] * DEG, tr.r[1] * DEG, tr.r[2] * DEG);
      g.scale.set(tr.s[0], tr.s[1], tr.s[2]);
      if (obj.type === 'character') applyPreset(obj, time);
    }
  }

  function camAt(time) {
    if (!camLocked()) return null;
    var k = evalKeys(camKeys, time);
    return { p: k.p, r: k.r, f: k.f || 45 };
  }

  var currentFov = 45;
  function applyCamera(time) {
    var c = camAt(time);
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

  // ---------- easing presets for camera ----------
  function camPreset(kind) {
    var d = duration;
    if (kind === 'pan') {
      camKeys = [
        { t: 0, p: [-7, 3, 9], r: [0, 1, 0], f: 45, ease: 'ease' },
        { t: r2(d), p: [7, 3, 9], r: [0, 1, 0], f: 45, ease: 'ease' }
      ];
    } else if (kind === 'dolly') {
      camKeys = [
        { t: 0, p: [0, 2, 12], r: [0, 1, 0], f: 40, ease: 'ease' },
        { t: r2(d), p: [0, 2, 5], r: [0, 1, 0], f: 81, ease: 'ease' }
      ];
    } else if (kind === 'orbit') {
      var keys = [];
      var steps = 16;
      for (var i = 0; i <= steps; i++) {
        var a = (i / steps) * TWO_PI;
        keys.push({
          t: r2(d * i / steps),
          p: [9 * Math.cos(a), 3, 9 * Math.sin(a)],
          r: [0, 1, 0],
          f: 45,
          ease: 'linear'
        });
      }
      camKeys = keys;
    }
    changed();
    setStatus('Camera preset added. Press Play to see it.');
  }

  // ---------- timeline and lists ----------
  function renderObjList() {
    objList.innerHTML = '';
    if (!objects.length) {
      var note = document.createElement('p');
      note.className = 'empty-note';
      note.textContent = 'Nothing in the scene yet. Add an object above.';
      objList.appendChild(note);
      return;
    }
    objects.forEach(function (o) {
      var b = document.createElement('button');
      b.className = 'item' + (sel === o.id ? ' on' : '');
      b.textContent = o.name + (o.keys.length ? ' (' + o.keys.length + ' keys)' : '');
      b.addEventListener('click', function () { select(o.id); });
      objList.appendChild(b);
    });
  }

  function trackRow(id, label, keys) {
    var row = document.createElement('div');
    row.className = 'trow' + (sel === id ? ' on' : '');
    var lb = document.createElement('button');
    lb.className = 'tlabel';
    lb.textContent = label;
    lb.addEventListener('click', function () { select(id); });
    var bar = document.createElement('div');
    bar.className = 'tbar';
    bar.addEventListener('pointerdown', function (e) {
      var rect = bar.getBoundingClientRect();
      var tt = clamp((e.clientX - rect.left) / rect.width, 0, 1) * duration;
      select(id);
      setPlaying(false);
      setTime(tt);
    });
    keys.forEach(function (k) {
      var mk = document.createElement('span');
      mk.className = 'mk';
      mk.style.left = Math.min(100, (k.t / duration) * 100) + '%';
      mk.title = 'Key at ' + k.t.toFixed(2) + ' s';
      mk.addEventListener('pointerdown', function (e) {
        e.stopPropagation();
        setPlaying(false);
        select(id);
        setTime(k.t);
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
    if (sel === 'cam') noSel.textContent = 'Camera selected. Use the camera buttons on the right.';
    else noSel.textContent = 'Tap an object in the scene or in the list to edit it.';
  }

  function setField(name, v) {
    fieldEls[name].value = v;
    outEls[name].textContent = Number(v).toFixed(2);
  }

  function syncProps() {
    updateSelUI();
    var obj = getSel();
    if (!obj) return;
    pName.value = obj.name;
    pColor.value = obj.color;
    var tr = transformAt(obj, t);
    var groups = { p: tr.p, r: tr.r, s: tr.s };
    ['p', 'r', 's'].forEach(function (g) {
      for (var i = 0; i < 3; i++) setField(g + i, groups[g][i]);
    });
    presetRow.hidden = obj.type !== 'character';
    pPreset.value = obj.preset;
    var k = keyAt(obj.keys, t);
    pEase.value = k ? k.ease : lastEase;
  }

  function refreshLists() {
    renderObjList();
    buildTracks();
    updateSelUI();
  }

  function changed() {
    refreshLists();
    applyScene(t);
    applyCamera(t);
    updateTimeUI();
  }

  function select(id) {
    sel = id;
    refreshLists();
    syncProps();
  }

  // ---------- playback ----------
  function setStatus(msg, ms) {
    statusEl.textContent = msg;
    clearTimeout(setStatus.timer);
    if (ms !== 0) setStatus.timer = setTimeout(function () { statusEl.textContent = ''; }, ms || 3500);
  }

  function updatePlayBtn() {
    btnPlay.textContent = playing ? 'Pause' : 'Play';
    btnPlay.disabled = exporting;
  }

  function setPlaying(v) {
    if (exporting && v === false) { playing = false; updatePlayBtn(); return; }
    if (exporting) return;
    playing = !!v;
    if (playing && t >= duration) t = 0;
    updatePlayBtn();
  }

  function setTime(v) {
    t = clamp(v, 0, duration);
    applyScene(t);
    applyCamera(t);
    updateTimeUI();
    if (!playing) syncProps();
  }

  function updateTimeUI() {
    scrub.value = t;
    timeLbl.textContent = t.toFixed(2) + ' / ' + duration.toFixed(2) + ' s';
    var pct = (t / duration) * 100 + '%';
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
      t += dt;
      if (t >= duration) {
        if (exporting) t = duration;
        else if (chkLoop.checked) t = t % duration;
        else { t = duration; setPlaying(false); }
      }
    }
    if (exporting && playing && t >= duration) stopRecorder();
    applyScene(t);
    applyCamera(t);
    renderer.render(scene, camera);
    if (!exporting) updateTimeUI();
    requestAnimationFrame(frame);
  }

  // ---------- picking and camera control ----------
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

  function pick(cx, cy) {
    var rect = canvas.getBoundingClientRect();
    ndc.x = ((cx - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((cy - rect.top) / rect.height) * 2 + 1;
    ray.setFromCamera(ndc, camera);
    var hits = ray.intersectObjects(objects.map(function (o) { return o.group; }), true);
    for (var i = 0; i < hits.length; i++) {
      var o = hits[i].object;
      while (o && o.userData.objId === undefined) o = o.parent;
      if (o) { select(o.userData.objId); return; }
    }
    select(null);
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
      if (pinchPrev > 0 && d > 0) {
        orbit.radius = clamp(orbit.radius * pinchPrev / d, 3, 40);
      }
      pinchPrev = d;
      moved += 10;
      return;
    }
    if (pointers.size === 1 && !camLocked()) {
      orbit.theta -= dx * 0.01;
      orbit.phi = clamp(orbit.phi - dy * 0.01, 0.15, 1.5);
    }
    moved += Math.abs(dx) + Math.abs(dy);
  });

  function endPointer(e) {
    var wasOne = pointers.size === 1;
    pointers.delete(e.pointerId);
    if (wasOne && pointers.size === 0 && !multi && moved < 6 && e.type === 'pointerup' && !exporting) {
      pick(e.clientX, e.clientY);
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

  // ---------- property editing ----------
  function readVals() {
    function v(f) { return parseFloat(fieldEls[f].value); }
    return {
      p: [v('p0'), v('p1'), v('p2')],
      r: [v('r0'), v('r1'), v('r2')],
      s: [v('s0'), v('s1'), v('s2')]
    };
  }

  function onFieldInput() {
    var obj = getSel();
    if (!obj || exporting) return;
    var vals = readVals();
    var ui = ['p0', 'p1', 'p2', 'r0', 'r1', 'r2', 's0', 's1', 's2'];
    ui.forEach(function (f) { outEls[f].textContent = Number(fieldEls[f].value).toFixed(2); });
    if (obj.keys.length) {
      var existing = keyAt(obj.keys, t);
      var hadKey = !!existing;
      upsertKey(obj.keys, { t: r2(t), p: vals.p, r: vals.r, s: vals.s, ease: existing ? existing.ease : lastEase });
      if (!hadKey) refreshLists();
    } else {
      obj.base = vals;
    }
    applyScene(t);
  }

  Object.keys(fieldEls).forEach(function (f) {
    fieldEls[f].addEventListener('input', onFieldInput);
  });

  pName.addEventListener('input', function () {
    var obj = getSel();
    if (!obj) return;
    obj.name = pName.value.slice(0, 24) || obj.name;
    refreshLists();
  });

  pColor.addEventListener('input', function () {
    var obj = getSel();
    if (!obj) return;
    obj.color = pColor.value;
    obj.group.userData.mat.color.set(obj.color);
  });

  pPreset.addEventListener('change', function () {
    var obj = getSel();
    if (!obj) return;
    obj.preset = pPreset.value;
    applyScene(t);
  });

  pEase.addEventListener('change', function () {
    lastEase = pEase.value;
    var obj = getSel();
    if (sel === 'cam') {
      var ck = keyAt(camKeys, t);
      if (ck) ck.ease = lastEase;
    } else if (obj) {
      var k = keyAt(obj.keys, t);
      if (k) k.ease = lastEase;
    }
  });

  $('btnKey').addEventListener('click', function () {
    var obj = getSel();
    if (!obj) return;
    var tr = transformAt(obj, t);
    var existing = keyAt(obj.keys, t);
    upsertKey(obj.keys, {
      t: r2(t),
      p: tr.p.slice(), r: tr.r.slice(), s: tr.s.slice(),
      ease: existing ? existing.ease : lastEase
    });
    changed();
    setStatus('Key saved at ' + t.toFixed(2) + ' s.');
  });

  $('btnClearKeys').addEventListener('click', function () {
    var obj = getSel();
    if (!obj) return;
    var tr = transformAt(obj, t);
    obj.base = { p: tr.p.slice(), r: tr.r.slice(), s: tr.s.slice() };
    obj.keys = [];
    changed();
    syncProps();
    setStatus('Keys cleared for this object.');
  });

  $('btnDup').addEventListener('click', function () {
    var obj = getSel();
    if (!obj) return;
    var copyKeys = deepCopy(obj.keys);
    copyKeys.forEach(function (k) { k.p[0] += 1.2; });
    var base = deepCopy(obj.base);
    base.p[0] += 1.2;
    var copy = addObject(obj.type, {
      name: obj.name.slice(0, 18) + ' copy',
      color: obj.color,
      preset: obj.preset,
      base: base,
      keys: copyKeys
    });
    select(copy.id);
    applyScene(t);
    setStatus('Duplicated.');
  });

  $('btnDel').addEventListener('click', function () {
    var obj = getSel();
    if (!obj) return;
    removeObject(obj);
    changed();
    syncProps();
    setStatus('Deleted.');
  });

  $('btnKeyDel').addEventListener('click', deleteKeyAtPlayhead);
  function deleteKeyAtPlayhead() {
    var keys = null;
    if (sel === 'cam') keys = camKeys;
    else if (getSel()) keys = getSel().keys;
    if (!keys) { setStatus('Select an object or the camera first.'); return; }
    var idx = -1;
    for (var i = 0; i < keys.length; i++) if (Math.abs(keys[i].t - t) < KEY_TOL) { idx = i; break; }
    if (idx < 0) { setStatus('No key at the playhead for this selection.'); return; }
    keys.splice(idx, 1);
    changed();
    syncProps();
    setStatus('Key removed.');
  }

  $('btnCamKey').addEventListener('click', function () {
    var c = camAt(t);
    if (!c) {
      c = { p: orbitPos().toArray(), r: orbit.target.toArray(), f: currentFov };
    }
    var existing = keyAt(camKeys, t);
    upsertKey(camKeys, {
      t: r2(t),
      p: c.p.slice(),
      r: c.r.slice(),
      f: c.f,
      ease: existing ? existing.ease : lastEase
    });
    changed();
    setStatus('Camera key saved at ' + t.toFixed(2) + ' s.');
  });

  $('btnCamClear').addEventListener('click', function () {
    camKeys = [];
    changed();
    setStatus('Camera keys cleared. You can orbit by dragging the scene.');
  });

  document.querySelectorAll('[data-cam]').forEach(function (b) {
    b.addEventListener('click', function () { camPreset(b.dataset.cam); });
  });

  document.querySelectorAll('[data-add]').forEach(function (b) {
    b.addEventListener('click', function () {
      var obj = addObject(b.dataset.add);
      select(obj.id);
      applyScene(t);
      setStatus(obj.name + ' added.');
    });
  });

  pPreset.addEventListener('keydown', function (e) { e.stopPropagation(); });

  // ---------- transport ----------
  btnPlay.addEventListener('click', function () { setPlaying(!playing); });
  $('btnStop').addEventListener('click', function () {
    setPlaying(false);
    setTime(0);
  });
  scrub.addEventListener('input', function () {
    setPlaying(false);
    setTime(parseFloat(scrub.value));
  });
  durInput.addEventListener('change', function () {
    var v = parseFloat(durInput.value);
    duration = clamp(isFinite(v) ? v : 4, 1, 60);
    durInput.value = duration;
    scrub.max = duration;
    setTime(t);
    buildTracks();
    updateTimeUI();
  });

  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (e.code === 'Space') { e.preventDefault(); setPlaying(!playing); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && getSel()) {
      e.preventDefault();
      $('btnDel').click();
    }
  });

  // ---------- save and load ----------
  function serialize() {
    return {
      format: '3d-scene-studio',
      version: 1,
      duration: duration,
      objects: objects.map(function (o) {
        return {
          name: o.name, type: o.type, color: o.color, preset: o.preset,
          base: deepCopy(o.base), keys: deepCopy(o.keys)
        };
      }),
      cameraKeys: deepCopy(camKeys)
    };
  }

  function validKey(k, withScale) {
    if (!k || typeof k.t !== 'number' || !isFinite(k.t)) return false;
    if (!Array.isArray(k.p) || k.p.length !== 3) return false;
    if (!Array.isArray(k.r) || k.r.length !== 3) return false;
    if (withScale && (!Array.isArray(k.s) || k.s.length !== 3)) return false;
    if (EASE[k.ease] === undefined) k.ease = 'ease';
    return true;
  }

  function clearScene() {
    objects.slice().forEach(function (o) {
      scene.remove(o.group);
      disposeGroup(o.group);
    });
    objects.length = 0;
    sel = null;
  }

  function loadScene(data) {
    if (!data || !Array.isArray(data.objects)) throw new Error('not a scene');
    clearScene();
    duration = clamp(Number(data.duration) || 4, 1, 60);
    durInput.value = duration;
    scrub.max = duration;
    camKeys = Array.isArray(data.cameraKeys) ? data.cameraKeys.filter(function (k) { return validKey(k, false); }) : [];
    data.objects.forEach(function (od) {
      if (!od || (od.type !== 'character' && !SHAPES[od.type])) return;
      var base = od.base && Array.isArray(od.base.p) ? od.base : { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1] };
      var keys = Array.isArray(od.keys) ? od.keys.filter(function (k) { return validKey(k, true); }) : [];
      addObject(od.type, {
        name: typeof od.name === 'string' ? od.name.slice(0, 24) : undefined,
        color: /^#[0-9a-fA-F]{6}$/.test(od.color) ? od.color : undefined,
        preset: od.preset,
        base: base,
        keys: keys
      });
    });
    t = 0;
    playing = false;
    updatePlayBtn();
    changed();
    setTime(0);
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
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        loadScene(JSON.parse(String(reader.result)));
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

    var portrait = fmtSel.value === 'portrait';
    var W = portrait ? 1080 : 1920;
    var H = portrait ? 1920 : 1080;

    exporting = true;
    playing = false;
    renderer.setPixelRatio(1);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();

    var stream = canvas.captureStream(30);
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
      window.studio.lastExport = { bytes: blob.size, width: W, height: H, mime: mime };
      recorder = null;
      chunks = [];
      exporting = false;
      renderer.setPixelRatio(basePR);
      resizeToStage();
      updatePlayBtn();
      setStatus('Video saved to your downloads.', 6000);
    };

    t = 0;
    playing = true;
    recorder.start(250);
    updatePlayBtn();
    setStatus('Recording the video...', 0);
  }

  $('btnExport').addEventListener('click', exportVideo);

  // ---------- start ----------
  window.studio = {
    count: function () { return objects.length; },
    exportVideo: exportVideo,
    serialize: serialize,
    loadScene: loadScene,
    setTime: setTime,
    lastExport: null,
    isExporting: function () { return exporting; }
  };

  addObject('character', { name: 'Character 1', preset: 'walk' });
  resizeToStage();
  changed();
  setTime(0);
  requestAnimationFrame(frame);
})();
