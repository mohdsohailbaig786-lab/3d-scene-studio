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
  function deepCopy(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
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
  var PRESETS = { none: 'Stand still', idle: 'Idle', walk: 'Walk', run: 'Run', wave: 'Wave', point: 'Point', sit: 'Sit', jump: 'Jump', armsup: 'Arms up', spin: 'Spin' };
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
    return dy;
  }
  function shadowify(g) {
    g.traverse(function (c) {
      if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; }
    });
  }

  // ---------- human character: joints, clothes and poses ----------
  var JOINTS = ['hips', 'spine', 'chest', 'neck', 'head', 'shL', 'elL', 'wrL', 'shR', 'elR', 'wrR', 'hipL', 'knL', 'anL', 'hipR', 'knR', 'anR'];
  var JOINT_LABELS = {
    hips: 'Hips', spine: 'Spine', chest: 'Chest', neck: 'Neck', head: 'Head',
    shL: 'Left shoulder', elL: 'Left elbow', wrL: 'Left wrist',
    shR: 'Right shoulder', elR: 'Right elbow', wrR: 'Right wrist',
    hipL: 'Left hip', knL: 'Left knee', anL: 'Left ankle',
    hipR: 'Right hip', knR: 'Right knee', anR: 'Right ankle'
  };
  var OUTFITS = {
    shirt: 'Shirt and trousers', jacket: 'Jacket and trousers', dress: 'Dress',
    school: 'School uniform', hoodie: 'Hoodie and jeans', kimono: 'Kimono robe', coat: 'Fantasy coat'
  };
  var DEFAULT_LOOK = { style: 'realistic', outfit: 'shirt', bottom: '#2f3a4f', skin: '#f1c27d', hair: '#2a1d14' };

  function lathe(pts, seg) {
    return new THREE.LatheGeometry(pts.map(function (p) { return new THREE.Vector2(p[0], p[1]); }), seg || 32);
  }
  // Anime head: a slightly larger round head on the same neck and joints. Big eyes with iris and
  // highlight, a small nose, soft lips, blush, and layered hair (back section, cap, bangs, side locks).
  function buildAnimeHead(head, skin, hairM) {
    var iris = std(0x2a6fa8, 0.25), pupil = std(0x0a0a0c, 0.3), white = std(0xffffff, 0.2);
    var lash = std(0x14110e, 0.4), lip = std(0xd9616f, 0.5), blush = std(0xf08a95, 0.8);
    add(head, new THREE.SphereGeometry(0.13, 40, 30), skin, 0, 0.12, 0).scale.set(1, 1.04, 0.96);
    add(head, new THREE.SphereGeometry(0.135, 32, 24), hairM, 0, 0.11, -0.03).scale.set(1, 1.25, 0.9);
    add(head, new THREE.SphereGeometry(0.139, 40, 24, 0, Math.PI * 2, 0, Math.PI * 0.5), hairM, 0, 0.13, 0);
    [-0.08, -0.027, 0.027, 0.08].forEach(function (x) {
      add(head, new THREE.SphereGeometry(0.05, 16, 12), hairM, x, 0.168, 0.1, -0.35, 0, -x * 3).scale.set(1, 0.5, 0.45);
    });
    [-1, 1].forEach(function (s) {
      add(head, capsule(0.03, 0.12), hairM, s * 0.12, 0.02, 0.03, 0, 0, s * -0.15);
      var ex = s * 0.048, ey = 0.1;
      add(head, new THREE.SphereGeometry(0.032, 24, 18), white, ex, ey, 0.1).scale.set(1, 1.2, 0.7);
      add(head, new THREE.SphereGeometry(0.024, 24, 18), iris, ex, ey - 0.002, 0.114);
      add(head, new THREE.SphereGeometry(0.012, 16, 12), pupil, ex, ey - 0.002, 0.131);
      add(head, new THREE.SphereGeometry(0.0045, 8, 6), white, ex + s * 0.008, ey + 0.008, 0.142);
      add(head, new THREE.SphereGeometry(0.034, 20, 12), lash, ex, ey + 0.031, 0.105).scale.set(1.1, 0.2, 0.6);
      add(head, bevelBox(0.055, 0.012, 0.012, 0.004), hairM, s * 0.05, 0.163, 0.112, 0, 0, s * -0.1);
      add(head, new THREE.SphereGeometry(0.028, 14, 10), skin, s * 0.126, 0.11, 0).scale.set(0.45, 1, 0.8);
      add(head, new THREE.SphereGeometry(0.018, 14, 10), blush, s * 0.085, 0.07, 0.09).scale.set(1.3, 0.6, 0.35);
    });
    add(head, new THREE.SphereGeometry(0.011, 12, 10), skin, 0, 0.082, 0.13).scale.set(1, 0.9, 0.6);
    add(head, new THREE.SphereGeometry(0.016, 16, 12), lip, 0, 0.052, 0.12).scale.set(1.9, 0.55, 0.5);
  }

  // ---------- rig: bones, automatic weights and skinning ----------
  // Each joint is a bone. A bone runs from its joint to the next joint (or a short default for the hands and feet).
  var MIRROR_OF = function (j) { return /L$/.test(j) ? j.slice(0, -1) + 'R' : (/R$/.test(j) ? j.slice(0, -1) + 'L' : null); };
  var BONE_CHILD = { hips: 'spine', spine: 'chest', chest: 'neck', neck: 'head', shL: 'elL', elL: 'wrL', shR: 'elR', elR: 'wrR', hipL: 'knL', knL: 'anL', hipR: 'knR', knR: 'anR' };
  // bones with no child: direction in the joint's own frame, and default length
  var BONE_LEAF = { head: [0, 1, 0, 0.25], wrL: [0, -1, 0, 0.12], wrR: [0, -1, 0, 0.12], anL: [0, -0.3, 1, 0.15], anR: [0, -0.3, 1, 0.15] };
  function boneEntry(obj, j) { var b = obj && obj.rig && obj.rig.bones; return (b && b[j]) || {}; }
  function boneLabel(obj, j) { return boneEntry(obj, j).label || JOINT_LABELS[j]; }
  function rigOff(obj, j) { var o = boneEntry(obj, j).off; return o ? o : [0, 0, 0]; }
  // Tail of a bone in its joint's own frame.
  function boneTail(obj, j, J) {
    var e = boneEntry(obj, j);
    var child = BONE_CHILD[j] ? J[BONE_CHILD[j]] : null;
    var d = child ? child.position.clone() : new THREE.Vector3(BONE_LEAF[j][0], BONE_LEAF[j][1], BONE_LEAF[j][2]);
    if (d.lengthSq() < 1e-8) d.set(0, 1, 0);
    if (!child || typeof e.len === 'number') {
      d.normalize().multiplyScalar(typeof e.len === 'number' ? e.len : BONE_LEAF[j][3]);
    }
    return d;
  }
  function boneLen(obj, j) { return boneTail(obj, j, obj.group.userData.joints).length(); }
  function segDist2(px, py, pz, a, b) {
    var abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
    var apx = px - a.x, apy = py - a.y, apz = pz - a.z;
    var l2 = abx * abx + aby * aby + abz * abz;
    var t = l2 > 1e-12 ? clamp((apx * abx + apy * aby + apz * abz) / l2, 0, 1) : 0;
    var dx = apx - abx * t, dy = apy - aby * t, dz = apz - abz * t;
    return dx * dx + dy * dy + dz * dz;
  }
  // Parent with automatic weights: each body piece becomes part of one skinned body. Every vertex follows the four bones nearest to it.
  function bindSkin(obj) {
    var g = obj.group, J = g.userData.joints;
    g.updateMatrixWorld(true);
    var gInv = new THREE.Matrix4().copy(g.matrixWorld).invert();
    var bones = JOINTS.map(function (j) {
      var rest = new THREE.Matrix4().multiplyMatrices(gInv, J[j].matrixWorld);
      return {
        name: j, J: J[j], invRest: rest.clone().invert(),
        a: new THREE.Vector3().applyMatrix4(rest),
        b: boneTail(obj, j, J).applyMatrix4(rest)
      };
    });
    var pieces = [];
    g.traverse(function (c) { if (c.isMesh && c.geometry && c.geometry.attributes.position) pieces.push(c); });
    var meshes = [];
    var d2 = new Float64Array(bones.length);
    pieces.forEach(function (m) {
      m.updateMatrixWorld(true);
      var geo = m.geometry.clone();
      geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(gInv, m.matrixWorld));
      if (!geo.attributes.normal) geo.computeVertexNormals();
      m.geometry = geo;
      m.position.set(0, 0, 0);
      m.quaternion.identity();
      m.scale.set(1, 1, 1);
      if (m.parent !== g) g.add(m);
      m.frustumCulled = false;
      var P = geo.attributes.position, V = P.count;
      var rp = Float32Array.from(P.array), rn = Float32Array.from(geo.attributes.normal.array);
      var idx = new Uint8Array(4 * V), wt = new Float32Array(4 * V);
      for (var v = 0; v < V; v++) {
        var x = rp[3 * v], y = rp[3 * v + 1], z = rp[3 * v + 2];
        for (var k = 0; k < bones.length; k++) d2[k] = segDist2(x, y, z, bones[k].a, bones[k].b);
        // keep the four nearest bones, weighted by inverse squared distance
        var ids = [0, 0, 0, 0], ds = [Infinity, Infinity, Infinity, Infinity];
        for (k = 0; k < bones.length; k++) {
          var dk = d2[k];
          if (dk >= ds[3]) continue;
          var p = 3;
          while (p > 0 && ds[p - 1] > dk) { ds[p] = ds[p - 1]; ids[p] = ids[p - 1]; p--; }
          ds[p] = dk; ids[p] = k;
        }
        var ws = [0, 0, 0, 0], sum = 0;
        for (p = 0; p < 4; p++) { ws[p] = 1 / (ds[p] + 1e-4); sum += ws[p]; }
        for (p = 0; p < 4; p++) { idx[4 * v + p] = ids[p]; wt[4 * v + p] = ws[p] / sum; }
      }
      meshes.push({ mesh: m, rp: rp, rn: rn, idx: idx, wt: wt });
    });
    g.userData.skin = { bones: bones, meshes: meshes };
  }
  // Each frame: move the body vertices by their bones' current positions, relative to the rest pose.
  function skinUpdate(g) {
    var S = g.userData.skin;
    if (!S) return;
    g.updateMatrixWorld(true);
    var gInv = new THREE.Matrix4().copy(g.matrixWorld).invert();
    var M = S.bones.map(function (b) {
      return new THREE.Matrix4().multiplyMatrices(gInv, b.J.matrixWorld).multiply(b.invRest).elements;
    });
    S.meshes.forEach(function (s) {
      var geo = s.mesh.geometry, pa = geo.attributes.position, na = geo.attributes.normal;
      var P = pa.array, N = na.array, V = pa.count;
      for (var v = 0; v < V; v++) {
        var x = s.rp[3 * v], y = s.rp[3 * v + 1], z = s.rp[3 * v + 2];
        var nx = s.rn[3 * v], ny = s.rn[3 * v + 1], nz = s.rn[3 * v + 2];
        var px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0;
        for (var k = 0; k < 4; k++) {
          var w = s.wt[4 * v + k];
          if (!w) continue;
          var e = M[s.idx[4 * v + k]];
          px += w * (e[0] * x + e[4] * y + e[8] * z + e[12]);
          py += w * (e[1] * x + e[5] * y + e[9] * z + e[13]);
          pz += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
          qx += w * (e[0] * nx + e[4] * ny + e[8] * nz);
          qy += w * (e[1] * nx + e[5] * ny + e[9] * nz);
          qz += w * (e[2] * nx + e[6] * ny + e[10] * nz);
        }
        P[3 * v] = px; P[3 * v + 1] = py; P[3 * v + 2] = pz;
        var l = Math.sqrt(qx * qx + qy * qy + qz * qz) || 1;
        N[3 * v] = qx / l; N[3 * v + 1] = qy / l; N[3 * v + 2] = qz / l;
      }
      pa.needsUpdate = true;
      na.needsUpdate = true;
    });
  }
  // The visible rig: a green line for each bone and a yellow dot at each joint, drawn on top of the body.
  function buildRigViz(obj) {
    var g = obj.group, n = JOINTS.length;
    var lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 6), 3));
    var lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x38d9a9, depthTest: false, transparent: true }));
    var pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    var dots = new THREE.Points(pg, new THREE.PointsMaterial({ color: 0xffd166, size: 5, sizeAttenuation: false, depthTest: false, transparent: true }));
    lines.renderOrder = 999; dots.renderOrder = 1000;
    lines.frustumCulled = false; dots.frustumCulled = false;
    var viz = new THREE.Group();
    viz.add(lines);
    viz.add(dots);
    g.add(viz);
    g.userData.rigViz = viz;
    updateRigViz(obj);
  }
  function updateRigViz(obj) {
    var g = obj.group, viz = g.userData.rigViz, J = g.userData.joints;
    if (!viz || !J) return;
    g.updateMatrixWorld(true);
    var gInv = new THREE.Matrix4().copy(g.matrixWorld).invert();
    var lp = viz.children[0].geometry.attributes.position, pp = viz.children[1].geometry.attributes.position;
    JOINTS.forEach(function (j, k) {
      var M = new THREE.Matrix4().multiplyMatrices(gInv, J[j].matrixWorld);
      var a = new THREE.Vector3().applyMatrix4(M), b = boneTail(obj, j, J).applyMatrix4(M);
      lp.setXYZ(2 * k, a.x, a.y, a.z);
      lp.setXYZ(2 * k + 1, b.x, b.y, b.z);
      pp.setXYZ(k, a.x, a.y, a.z);
    });
    lp.needsUpdate = true;
    pp.needsUpdate = true;
  }
  function normRig(r) {
    r = r || {};
    var out = { on: !!r.on, bound: !!r.bound, mirror: !!r.mirror, bones: {} };
    if (r.bones && typeof r.bones === 'object') {
      JOINTS.forEach(function (j) {
        var b = r.bones[j];
        if (!b || typeof b !== 'object') return;
        var e = {};
        if (typeof b.label === 'string' && b.label.trim()) e.label = b.label.trim().slice(0, 24);
        if (Array.isArray(b.off) && b.off.length === 3) e.off = b.off.map(function (v) { return clamp(num(v, 0), -0.5, 0.5); });
        if (b.len !== null && b.len !== undefined && isFinite(Number(b.len))) e.len = clamp(Number(b.len), 0.02, 1.5);
        out.bones[j] = e;
      });
    }
    return out;
  }
  // Sets a bone's head offset, length or name. With mirror on, the other side gets the matching change.
  function setBone(obj, j, patch) {
    var e = obj.rig.bones[j] || (obj.rig.bones[j] = {});
    var mj = MIRROR_OF(j);
    if (patch.label !== undefined) {
      var lbl = String(patch.label).trim().slice(0, 24);
      if (lbl) e.label = lbl; else delete e.label;
    }
    if (patch.off) e.off = patch.off.map(function (v) { return clamp(num(v, 0), -0.5, 0.5); });
    if (patch.len !== undefined) {
      if (patch.len === null) delete e.len; else e.len = clamp(num(patch.len, 0.2), 0.02, 1.5);
    }
    if (obj.rig.mirror && mj && (patch.off || patch.len !== undefined)) {
      var c = obj.rig.bones[mj] || (obj.rig.bones[mj] = {});
      if (patch.off) c.off = [-e.off[0], e.off[1], e.off[2]];
      if (patch.len === null) delete c.len;
      else if (typeof e.len === 'number') c.len = e.len;
    }
  }
  // Copies this bone's position and length onto the other side, mirrored across X.
  function mirrorBone(obj, j) {
    var mj = MIRROR_OF(j);
    if (!mj) return false;
    var src = boneEntry(obj, j), c = obj.rig.bones[mj] || (obj.rig.bones[mj] = {});
    var off = src.off || [0, 0, 0];
    c.off = [-off[0], off[1], off[2]];
    if (typeof src.len === 'number') c.len = src.len; else delete c.len;
    return true;
  }

  function buildPerson(g, main, obj) {
    var look = (obj && obj.look) || DEFAULT_LOOK;
    var anime = look.style === 'anime';
    var outfit = look.outfit;
    var dress = outfit === 'dress';
    var jacket = outfit === 'jacket';
    var school = outfit === 'school';
    var hoodie = outfit === 'hoodie';
    var kimono = outfit === 'kimono';
    var coat = outfit === 'coat';
    var layered = jacket || school || coat;
    var skin = std(look.skin, 0.7), hairM = std(look.hair, 0.9);
    var bottom = std(look.bottom, 0.8), shoe = std(0x1b1d22, 0.6);
    var shirt = std(0xf4f4f4, 0.8), eyeW = std(0xffffff, 0.3), eyeD = std(0x14110e, 0.3);
    var sleeve = dress ? skin : main;
    var J = {};
    function joint(name, x, y, z, parent) {
      var p = new THREE.Group();
      var off = rigOff(obj, name);
      p.position.set(x + off[0], y + off[1], z + off[2]);
      (parent || g).add(p);
      J[name] = p;
      return p;
    }
    // torso: a smooth lathe, hips at the bottom, chest and shoulders at the top
    var hips = joint('hips', 0, 0.95, 0);
    var spine = joint('spine', 0, 0.05, 0, hips);
    var chest = joint('chest', 0, 0.3, 0, spine);
    var torsoPts = [[0.001, 0], [0.13, 0], [0.14, 0.06], [0.125, 0.2], [0.15, 0.34], [0.16, 0.4], [0.13, 0.47], [0.075, 0.5], [0.001, 0.5]];
    var base = add(spine, lathe(torsoPts), layered ? shirt : main);
    base.scale.set(1, 1, 0.74);
    if (hoodie) base.scale.set(1.08, 1.03, 0.8);
    if (layered) add(spine, lathe(torsoPts), main).scale.set(1.12, 1.04, 0.86);
    if (dress) {
      var skirt = add(spine, lathe([[0.15, 0.04], [0.17, -0.15], [0.23, -0.36], [0.28, -0.52]], 40), main);
      skirt.material.side = THREE.DoubleSide;
      skirt.scale.set(1, 1, 0.8);
    }
    if (school) {
      // white shirt front, bow in the trouser colour, pleated skirt to the knee
      add(spine, bevelBox(0.08, 0.14, 0.02, 0.01), shirt, 0, 0.36, 0.142);
      add(spine, bevelBox(0.04, 0.1, 0.02, 0.008), bottom, 0, 0.3, 0.15);
      var pleat = add(spine, lathe([[0.15, 0.04], [0.165, -0.12], [0.2, -0.26], [0.21, -0.28]], 40), bottom);
      pleat.material.side = THREE.DoubleSide;
      pleat.scale.set(1, 1, 0.85);
    }
    if (hoodie) {
      add(spine, new THREE.SphereGeometry(0.13, 24, 16), main, 0, 0.6, -0.07).scale.set(1, 0.8, 0.85);
      add(spine, bevelBox(0.2, 0.08, 0.02, 0.02), main, 0, 0.14, 0.112);
    }
    if (coat) {
      add(spine, new THREE.CylinderGeometry(0.1, 0.12, 0.12, 32, 1, true), main, 0, 0.5, 0).material.side = THREE.DoubleSide;
      add(spine, new THREE.CylinderGeometry(0.15, 0.15, 0.05, 40), bottom, 0, 0.19, 0).scale.set(1, 1, 0.86);
      var coatSkirt = add(spine, lathe([[0.15, 0.04], [0.2, -0.2], [0.27, -0.5], [0.3, -0.62]], 40), main);
      coatSkirt.material.side = THREE.DoubleSide;
    }
    if (kimono) {
      // long robe with a wide sash in the trouser colour
      var robe = add(spine, lathe([[0.15, 0.04], [0.19, -0.3], [0.26, -0.7], [0.31, -0.95]], 40), main);
      robe.material.side = THREE.DoubleSide;
      add(spine, new THREE.CylinderGeometry(0.16, 0.17, 0.12, 40), bottom, 0, 0.14, 0).scale.set(1, 1, 0.74);
    }
    // neck and head (head has skin, hair, eyes)
    var neck = joint('neck', 0, 0.2, 0, chest);
    add(neck, capsule(0.05, 0.06), skin, 0, 0.04, 0);
    var head = joint('head', 0, 0.1, 0, neck);
    if (anime) {
      buildAnimeHead(head, skin, hairM);
    } else {
      add(head, new THREE.SphereGeometry(0.115, 32, 24), skin, 0, 0.11, 0);
      add(head, new THREE.SphereGeometry(0.122, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.5), hairM, 0, 0.15, 0);
      [-1, 1].forEach(function (s) {
        add(head, new THREE.SphereGeometry(0.02, 16, 12), eyeW, s * 0.042, 0.1, 0.1);
        add(head, new THREE.SphereGeometry(0.01, 12, 10), eyeD, s * 0.042, 0.1, 0.118);
      });
    }
    // arms: shoulder, elbow, wrist, hand with fingers and thumb
    [-1, 1].forEach(function (s) {
      var side = s < 0 ? 'L' : 'R';
      var sh = joint('sh' + side, s * 0.2, 0.14, 0, chest);
      add(sh, capsule(0.052, 0.186), sleeve, 0, -0.145, 0);
      var el = joint('el' + side, 0, -0.29, 0, sh);
      add(el, capsule(0.045, 0.18), sleeve, 0, -0.135, 0);
      var wr = joint('wr' + side, 0, -0.27, 0, el);
      add(wr, bevelBox(0.085, 0.14, 0.035, 0.015), skin, 0, -0.07, 0);
      [-0.03, -0.01, 0.01, 0.03].forEach(function (fx) {
        add(wr, capsule(0.016, 0.05), skin, fx, -0.19, 0);
      });
      add(wr, capsule(0.017, 0.04), skin, s * 0.05, -0.1, 0.01, 0, 0, s * 0.6);
    });
    // legs: hip, knee, ankle and shoe (dress wearers show skin below the skirt)
    var legMat = (dress || school) ? skin : (kimono ? main : bottom);
    [-1, 1].forEach(function (s) {
      var side = s < 0 ? 'L' : 'R';
      var hip = joint('hip' + side, s * 0.11, 0, 0, hips);
      add(hip, capsule(0.085, 0.28), legMat, 0, -0.225, 0);
      var kn = joint('kn' + side, 0, -0.45, 0, hip);
      add(kn, capsule(0.065, 0.3), legMat, 0, -0.215, 0);
      var an = joint('an' + side, 0, -0.43, 0, kn);
      add(an, bevelBox(0.13, 0.1, 0.26, 0.03), shoe, 0, -0.05, 0.05);
    });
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
    LIB[obj.type].build(g, main, obj);
    ground(g);
    obj.group = g;
    if (obj.type === 'character' && obj.rig && obj.rig.bound) bindSkin(obj);
    shadowify(g);
    if (obj.type === 'character' && obj.rig && obj.rig.on) buildRigViz(obj);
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

  function colorOr(v, d) { return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : d; }
  function normLook(v) {
    v = v || {};
    return {
      style: v.style === 'anime' ? 'anime' : 'realistic',
      outfit: OUTFITS[v.outfit] ? v.outfit : DEFAULT_LOOK.outfit,
      bottom: colorOr(v.bottom, DEFAULT_LOOK.bottom),
      skin: colorOr(v.skin, DEFAULT_LOOK.skin),
      hair: colorOr(v.hair, DEFAULT_LOOK.hair)
    };
  }
  function normAngles(a) {
    if (!Array.isArray(a) || a.length !== 3) return null;
    return a.map(function (x) { return clamp(isFinite(Number(x)) ? Number(x) : 0, -180, 180); });
  }
  function normTweaks(t) {
    var out = {};
    if (!t || typeof t !== 'object') return out;
    JOINTS.forEach(function (j) { var a = normAngles(t[j]); if (a) out[j] = a; });
    return out;
  }
  function normJKeys(jk) {
    var out = {};
    if (!jk || typeof jk !== 'object') return out;
    JOINTS.forEach(function (j) {
      if (!Array.isArray(jk[j])) return;
      var list = [];
      jk[j].forEach(function (k) {
        var r = k && normAngles(k.r);
        if (!r || !isFinite(Number(k.fr))) return;
        upsertKey(list, { fr: Math.max(0, Math.round(Number(k.fr))), r: r, ease: EASE[k.ease] ? k.ease : 'linear' });
      });
      if (list.length) out[j] = list;
    });
    return out;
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
    if (type === 'character') {
      obj.look = normLook(opts.look);
      obj.tweaks = normTweaks(opts.tweaks);
      obj.jkeys = normJKeys(opts.jkeys);
      obj.rig = normRig(opts.rig);
    }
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

  // ---------- character poses: each returns degrees per joint [x, y, z] ----------
  function gait(t, cps, leg, knee, arm, elbow, lean, bob) {
    var s = Math.sin(t * TWO_PI * cps);
    return {
      dy: Math.abs(s) * (bob || 0),
      j: {
        spine: [lean, 0, 0],
        hipL: [leg * s, 0, 0], hipR: [-leg * s, 0, 0],
        knL: [knee * Math.max(0, -s), 0, 0], knR: [knee * Math.max(0, s), 0, 0],
        shL: [-arm * s, 0, -4], shR: [arm * s, 0, 4],
        elL: [-elbow, 0, 0], elR: [-elbow, 0, 0]
      }
    };
  }
  var POSE_FN = {
    none: function () { return { dy: 0, j: {} }; },
    idle: function (t) {
      var s = Math.sin(t * TWO_PI * 0.5);
      return { dy: 0, j: { spine: [s * 1.5, 0, 0], head: [-s * 1.5, 0, 0], shL: [0, 0, -8], shR: [0, 0, 8], elL: [-12, 0, 0], elR: [-12, 0, 0] } };
    },
    walk: function (t) { return gait(t, 1.0, 28, 40, 25, 15, 3, 0.02); },
    run: function (t) { return gait(t, 1.7, 40, 80, 50, 80, 8, 0.04); },
    wave: function (t) {
      var s = Math.sin(t * TWO_PI * 2);
      return { dy: 0, j: { shL: [0, 0, -8], elL: [-12, 0, 0], shR: [0, 0, 140], elR: [-70 + 20 * s, 0, 0] } };
    },
    point: function () {
      return { dy: 0, j: { shR: [-90, 0, 10], elR: [-5, 0, 0], shL: [0, 0, -8], elL: [-12, 0, 0], head: [0, -8, 0] } };
    },
    sit: function () {
      return { dy: -0.45, j: { spine: [8, 0, 0], hipL: [-90, 0, 0], hipR: [-90, 0, 0], knL: [90, 0, 0], knR: [90, 0, 0], shL: [-20, 0, -8], shR: [-20, 0, 8], elL: [-30, 0, 0], elR: [-30, 0, 0] } };
    },
    jump: function (t) {
      var a = Math.max(0, Math.sin(t * TWO_PI * 0.9));
      return {
        dy: a * 0.9,
        j: { hipL: [-30 * a, 0, 0], hipR: [-30 * a, 0, 0], knL: [60 * a, 0, 0], knR: [60 * a, 0, 0], shL: [0, 0, -8 - 150 * a], shR: [0, 0, 8 + 150 * a] }
      };
    },
    armsup: function () { return { dy: 0, j: { shL: [0, 0, -165], shR: [0, 0, 165], elL: [-5, 0, 0], elR: [-5, 0, 0] } }; },
    spin: function (t) {
      return { dy: 0, yaw: t * TWO_PI * 0.5, j: { shL: [0, 0, -70], shR: [0, 0, 70], elL: [-20, 0, 0], elR: [-20, 0, 0] } };
    }
  };
  // Final joint values at a frame: joint keys win, then slider tweaks, then the pose.
  function poseJoints(obj, fr) {
    var fn = POSE_FN[obj.preset] || POSE_FN.idle;
    var pose = fn(fr / FPS);
    var tw = obj.tweaks || {}, jk = obj.jkeys || {};
    var out = {};
    JOINTS.forEach(function (name) {
      if (jk[name] && jk[name].length) out[name] = evalKeys(jk[name], fr).r.slice();
      else if (tw[name]) out[name] = tw[name].slice();
      else out[name] = (pose.j[name] || [0, 0, 0]).slice();
    });
    return { dy: pose.dy || 0, yaw: pose.yaw || 0, j: out };
  }
  function applyPreset(obj, fr) {
    var g = obj.group;
    var J = g.userData.joints;
    if (!J) return;
    var p = poseJoints(obj, fr);
    JOINTS.forEach(function (k) {
      var r = p.j[k];
      J[k].rotation.set(r[0] * DEG, r[1] * DEG, r[2] * DEG);
    });
    g.position.y += p.dy;
    g.rotation.y += p.yaw;
    skinUpdate(g);
    updateRigViz(obj);
  }
  function jointKeyFrames(obj) {
    var seen = {};
    Object.keys(obj.jkeys || {}).forEach(function (j) {
      obj.jkeys[j].forEach(function (k) { seen[k.fr] = true; });
    });
    return Object.keys(seen).map(Number).sort(function (a, b) { return a - b; });
  }

  function applyScene(fr) {
    objects.forEach(function (obj) {
      var tr = transformAt(obj, fr);
      var g = obj.group;
      g.position.set(tr.p[0], tr.p[1], tr.p[2]);
      g.rotation.set(tr.r[0] * DEG, tr.r[1] * DEG, tr.r[2] * DEG);
      g.scale.set(tr.s[0], tr.s[1], tr.s[2]);
      if (obj.type === 'character') applyPreset(obj, fr);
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
    objects.forEach(function (o) {
      var jk = o.type === 'character' ? jointKeyFrames(o).map(function (fr) { return { fr: fr }; }) : [];
      tracksEl.appendChild(trackRow(o.id, o.name, o.keys.concat(jk)));
    });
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
    syncCharUI();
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
          preset: o.preset, base: deepCopy(o.base), keys: deepCopy(o.keys),
          look: deepCopy(o.look), tweaks: deepCopy(o.tweaks), jkeys: deepCopy(o.jkeys), rig: deepCopy(o.rig)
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
    obj.tweaks = {};
    applyScene(cur);
    syncCharUI();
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

  // ---------- character look and joints ----------
  var pStyle = $('pStyle'), pOutfit = $('pOutfit'), pBottom = $('pBottom'), pSkin = $('pSkin'), pHair = $('pHair');
  var pJoint = $('pJoint'), pJx = $('pJx'), pJy = $('pJy'), pJz = $('pJz');
  var jointSliders = [pJx, pJy, pJz];
  function fillJointSelect() {
    if (pJoint.options.length) return;
    JOINTS.forEach(function (j) {
      var o = document.createElement('option');
      o.value = j;
      o.textContent = JOINT_LABELS[j];
      pJoint.appendChild(o);
    });
  }
  function syncCharUI() {
    var obj = getSel();
    if (!obj || obj.type !== 'character') return;
    fillJointSelect();
    pStyle.value = obj.look.style;
    pOutfit.value = obj.look.outfit;
    pBottom.value = obj.look.bottom;
    pSkin.value = obj.look.skin;
    pHair.value = obj.look.hair;
    var r = poseJoints(obj, cur).j[pJoint.value];
    jointSliders.forEach(function (inp, i) { inp.value = Math.round(r[i]); });
    syncRigUI();
  }
  // A joint with keys is set by its key at this frame; otherwise the value is a tweak on top of the pose.
  function setJointRot(obj, joint, rot) {
    var keys = obj.jkeys[joint];
    if (keys && keys.length) {
      var ex = keyAt(keys, cur);
      upsertKey(keys, { fr: cur, r: rot, ease: ex ? ex.ease : lastEase });
    } else {
      obj.tweaks[joint] = rot;
    }
  }
  function rebuildObj(obj) {
    scene.remove(obj.group);
    disposeGroup(obj.group);
    buildObj(obj);
    applyScene(cur);
  }
  jointSliders.forEach(function (inp, i) {
    inp.addEventListener('input', function () {
      var obj = getSel();
      if (!obj || obj.type !== 'character') return;
      commit('joint');
      var rot = poseJoints(obj, cur).j[pJoint.value].slice();
      rot[i] = Number(inp.value);
      setJointRot(obj, pJoint.value, rot);
      applyScene(cur);
    });
  });
  pJoint.addEventListener('change', syncCharUI);
  pOutfit.addEventListener('change', function () {
    var obj = getSel();
    if (!obj || obj.type !== 'character') return;
    commit(null);
    obj.look.outfit = pOutfit.value;
    rebuildObj(obj);
    setStatus('Clothes changed.');
  });
  pStyle.addEventListener('change', function () {
    var obj = getSel();
    if (!obj || obj.type !== 'character') return;
    commit(null);
    obj.look.style = pStyle.value === 'anime' ? 'anime' : 'realistic';
    rebuildObj(obj);
    setStatus(obj.look.style === 'anime' ? 'Anime style on.' : 'Realistic style on.');
  });
  [pBottom, pSkin, pHair].forEach(function (inp) {
    inp.addEventListener('change', function () {
      var obj = getSel();
      if (!obj || obj.type !== 'character') return;
      commit(null);
      obj.look.bottom = pBottom.value;
      obj.look.skin = pSkin.value;
      obj.look.hair = pHair.value;
      rebuildObj(obj);
    });
  });
  $('btnJKey').addEventListener('click', function () {
    var obj = getSel();
    if (!obj || obj.type !== 'character') return;
    commit(null);
    var j = pJoint.value;
    if (!obj.jkeys[j]) obj.jkeys[j] = [];
    var ex = keyAt(obj.jkeys[j], cur);
    upsertKey(obj.jkeys[j], { fr: cur, r: poseJoints(obj, cur).j[j].slice(), ease: ex ? ex.ease : lastEase });
    applyScene(cur);
    updateTimeUI();
    buildTracks();
    setStatus(JOINT_LABELS[j] + ' key saved at frame ' + cur + '.');
  });
  $('btnJClear').addEventListener('click', function () {
    var obj = getSel();
    if (!obj || obj.type !== 'character') return;
    commit(null);
    delete obj.jkeys[pJoint.value];
    applyScene(cur);
    buildTracks();
    setStatus('Keys for this joint cleared.');
  });
  $('btnJReset').addEventListener('click', function () {
    var obj = getSel();
    if (!obj || obj.type !== 'character') return;
    commit(null);
    delete obj.jkeys[pJoint.value];
    delete obj.tweaks[pJoint.value];
    applyScene(cur);
    buildTracks();
    syncCharUI();
    setStatus('Joint back to the pose.');
  });

  $('btnKeyDel').addEventListener('click', removeKeyAtFrame);
  // ---------- rig controls ----------
  var pBoneName = $('pBoneName'), pBx = $('pBx'), pBy = $('pBy'), pBz = $('pBz'), pBLen = $('pBLen'), pMirror = $('pMirror');
  var boneSliders = [pBx, pBy, pBz];
  function syncRigUI() {
    var obj = getSel();
    if (!obj || obj.type !== 'character') return;
    var j = pJoint.value;
    if (JOINTS.indexOf(j) < 0) return;
    var e = boneEntry(obj, j), off = e.off || [0, 0, 0];
    var opt = pJoint.querySelector('option[value="' + j + '"]');
    if (opt) opt.textContent = boneLabel(obj, j);
    pBoneName.value = boneLabel(obj, j);
    boneSliders.forEach(function (inp, i) { inp.value = off[i]; });
    pBLen.value = clamp(boneLen(obj, j), 0.02, 1.5).toFixed(2);
    pMirror.checked = !!obj.rig.mirror;
  }
  function rigTarget() {
    var obj = getSel();
    return obj && obj.type === 'character' ? obj : null;
  }
  boneSliders.forEach(function (inp, i) {
    inp.addEventListener('input', function () {
      var obj = rigTarget();
      if (!obj) return;
      commit('bone');
      var j = pJoint.value, off = rigOff(obj, j).slice();
      off[i] = Number(inp.value);
      setBone(obj, j, { off: off });
      rebuildObj(obj);
    });
  });
  pBLen.addEventListener('input', function () {
    var obj = rigTarget();
    if (!obj) return;
    commit('bone');
    setBone(obj, pJoint.value, { len: Number(pBLen.value) });
    rebuildObj(obj);
  });
  pBoneName.addEventListener('change', function () {
    var obj = rigTarget();
    if (!obj) return;
    commit(null);
    setBone(obj, pJoint.value, { label: pBoneName.value });
    syncRigUI();
    setStatus('Bone renamed.');
  });
  pMirror.addEventListener('change', function () {
    var obj = rigTarget();
    if (!obj) return;
    commit(null);
    obj.rig.mirror = pMirror.checked;
    setStatus(pMirror.checked ? 'Mirror on: changes to a left bone also change the right one.' : 'Mirror off.');
  });
  $('btnRigGen').addEventListener('click', function () {
    var obj = rigTarget();
    if (!obj) return;
    commit(null);
    obj.rig.on = true;
    rebuildObj(obj);
    syncCharUI();
    setStatus('Rig is on: green bone lines and yellow joint dots. Pose a bone with the Joint sliders. Inverse kinematics is not included.');
  });
  $('btnRigBind').addEventListener('click', function () {
    var obj = rigTarget();
    if (!obj) return;
    commit(null);
    obj.rig.bound = true;
    rebuildObj(obj);
    setStatus('Body parented to the bones with automatic weights.');
  });
  $('btnRigUnbind').addEventListener('click', function () {
    var obj = rigTarget();
    if (!obj) return;
    commit(null);
    obj.rig.bound = false;
    rebuildObj(obj);
    setStatus('Parent cleared. Body parts are back on their joints.');
  });
  $('btnBoneMirror').addEventListener('click', function () {
    var obj = rigTarget();
    if (!obj) return;
    if (!MIRROR_OF(pJoint.value)) { setStatus('This bone has no other side.'); return; }
    commit(null);
    mirrorBone(obj, pJoint.value);
    rebuildObj(obj);
    syncRigUI();
    setStatus('Bone copied to the other side, mirrored.');
  });
  $('btnRigReset').addEventListener('click', function () {
    var obj = rigTarget();
    if (!obj) return;
    commit(null);
    obj.tweaks = {};
    obj.jkeys = {};
    applyScene(cur);
    buildTracks();
    syncCharUI();
    setStatus('Pose reset: every joint is back to the pose.');
  });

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
        preset: o.preset, base: b, keys: keys,
        look: deepCopy(o.look), tweaks: deepCopy(o.tweaks), jkeys: deepCopy(o.jkeys), rig: deepCopy(o.rig)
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
        preset: s.preset, base: b, keys: keys,
        look: deepCopy(s.look), tweaks: deepCopy(s.tweaks), jkeys: deepCopy(s.jkeys), rig: deepCopy(s.rig)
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
    var extra = [];
    if (sel === 'cam') list = camKeys;
    else if (obj) { list = obj.keys; if (obj.type === 'character') extra = jointKeyFrames(obj); }
    else objects.forEach(function (o) {
      list = list.concat(o.keys);
      if (o.type === 'character') extra = extra.concat(jointKeyFrames(o));
    });
    return list.map(function (k) { return k.fr; }).concat(extra);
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
        keys: normKeys(od.keys, false),
        look: od.type === 'character' ? normLook(od.look) : undefined,
        tweaks: od.type === 'character' ? normTweaks(od.tweaks) : undefined,
        jkeys: od.type === 'character' ? normJKeys(od.jkeys) : undefined,
        rig: od.type === 'character' ? normRig(od.rig) : undefined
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
        preset: o.preset, base: o.base, keys: o.keys,
        look: o.look, tweaks: o.tweaks, jkeys: o.jkeys, rig: o.rig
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
  window.studio.setPose = function (id, name) {
    var o = objById(id);
    if (!o || o.type !== 'character' || !PRESETS[name]) return false;
    commit(null);
    o.preset = name;
    o.tweaks = {};
    applyScene(cur);
    return true;
  };
  window.studio.setJoint = function (id, joint, rot) {
    var o = objById(id);
    if (!o || o.type !== 'character' || JOINTS.indexOf(joint) < 0) return false;
    commit('joint');
    setJointRot(o, joint, normAngles(rot) || [0, 0, 0]);
    applyScene(cur);
    return true;
  };
  window.studio.keyJoint = function (id, joint) {
    var o = objById(id);
    if (!o || o.type !== 'character' || JOINTS.indexOf(joint) < 0) return false;
    commit(null);
    if (!o.jkeys[joint]) o.jkeys[joint] = [];
    upsertKey(o.jkeys[joint], { fr: cur, r: poseJoints(o, cur).j[joint].slice(), ease: lastEase });
    applyScene(cur);
    return true;
  };
  window.studio.jointRot = function (id, joint) {
    var o = objById(id);
    return o && JOINTS.indexOf(joint) >= 0 ? poseJoints(o, cur).j[joint].slice() : null;
  };
  window.studio.jointKeyCount = function (id, joint) {
    var o = objById(id);
    return o && o.jkeys[joint] ? o.jkeys[joint].length : 0;
  };
  window.studio.setLook = function (id, look) {
    var o = objById(id);
    if (!o || o.type !== 'character') return false;
    commit(null);
    o.look = normLook(Object.assign({}, o.look, look || {}));
    rebuildObj(o);
    return true;
  };
  window.studio.jointNames = function () { return JOINTS.slice(); };

  // test hooks for rig checks
  window.studio.generateRig = function (id) {
    var o = objById(id);
    if (!o || o.type !== 'character') return false;
    commit(null); o.rig.on = true; rebuildObj(o); return true;
  };
  window.studio.bindRig = function (id, on) {
    var o = objById(id);
    if (!o || o.type !== 'character') return false;
    commit(null); o.rig.bound = !!on; rebuildObj(o); return true;
  };
  window.studio.setBone = function (id, joint, patch) {
    var o = objById(id);
    if (!o || o.type !== 'character' || JOINTS.indexOf(joint) < 0) return false;
    commit(null); setBone(o, joint, patch || {}); rebuildObj(o); return true;
  };
  window.studio.mirrorBone = function (id, joint) {
    var o = objById(id);
    if (!o || o.type !== 'character' || !mirrorBone(o, joint)) return false;
    commit(null); rebuildObj(o); return true;
  };
  window.studio.setMirror = function (id, on) {
    var o = objById(id);
    if (!o || o.type !== 'character') return false;
    commit(null); o.rig.mirror = !!on; return true;
  };
  window.studio.bone = function (id, joint) {
    var o = objById(id);
    if (!o || JOINTS.indexOf(joint) < 0) return null;
    return { label: boneLabel(o, joint), off: rigOff(o, joint).slice(), len: boneLen(o, joint), mirror: !!o.rig.mirror };
  };
  window.studio.rigInfo = function (id) {
    var o = objById(id);
    if (!o || o.type !== 'character') return null;
    var S = o.group.userData.skin, out = { on: !!o.rig.on, bound: !!o.rig.bound, viz: !!o.group.userData.rigViz, skinned: !!S, meshes: 0, vertices: 0, maxInfluence: 0, maxWeightErr: 0 };
    if (S) {
      out.meshes = S.meshes.length;
      S.meshes.forEach(function (m) {
        var V = m.wt.length / 4;
        out.vertices += V;
        for (var v = 0; v < V; v++) {
          var sum = 0, n = 0;
          for (var k = 0; k < 4; k++) { var w = m.wt[4 * v + k]; sum += w; if (w > 0) n++; }
          out.maxInfluence = Math.max(out.maxInfluence, n);
          out.maxWeightErr = Math.max(out.maxWeightErr, Math.abs(sum - 1));
        }
      });
    }
    return out;
  };
  window.studio.skinChecksum = function (id) {
    var o = objById(id);
    var S = o && o.group.userData.skin;
    if (!S) return 0;
    var t = 0;
    S.meshes.forEach(function (m) { var a = m.mesh.geometry.attributes.position.array; for (var i = 0; i < a.length; i++) t += a[i]; });
    return t;
  };
  window.studio.bodyBox = function (id) {
    var o = objById(id);
    if (!o) return null;
    var g = o.group, v = g.userData.rigViz, was = v ? v.visible : false;
    if (v) v.visible = false;
    g.updateMatrixWorld(true);
    var b = new THREE.Box3().setFromObject(g);
    if (v) v.visible = was;
    return [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z];
  };
  window.studio.jointWorld = function (id, joint) {
    var o = objById(id);
    if (!o || JOINTS.indexOf(joint) < 0) return null;
    o.group.updateMatrixWorld(true);
    var v = new THREE.Vector3().setFromMatrixPosition(o.group.userData.joints[joint].matrixWorld);
    return [v.x, v.y, v.z];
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
