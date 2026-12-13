/**
 * Учебный чертёж стереометрии (школьный стиль).
 * Preview → «Крутить».
 * Плоскости с заливкой; ребро режется в месте прокола плоскости:
 *   ближе к камере — сплошное, дальше — пунктир.
 */
(function () {
  var EDGE = 0xece6d8;
  var CREAM = [0.93, 0.91, 0.87];
  // a красная, b синяя, c жёлтая — те же цвета, что в формулах
  var LINE_RGB = {
    a: [0.882, 0.357, 0.310],
    b: [0.357, 0.573, 0.882],
    c: [0.878, 0.659, 0.290],
    d: [0.369, 0.682, 0.416],
  };
  var FACE_COLORS = [0x3d6b5c, 0x6b5344, 0x3d5570, 0x6b4e4e];
  var LIGHT_EDGE = [0.16, 0.19, 0.24];
  var LIGHT_LINES = {
    a: [0.66, 0.16, 0.16],
    b: [0.16, 0.32, 0.68],
    c: [0.48, 0.31, 0.07],
    d: [0.16, 0.43, 0.26],
  };
  var LIGHT_FACES = [0x90bba9, 0xd4ac8e, 0x9eb7d7, 0xd8acae];

  function ready(fn) {
    if (document.readyState !== "loading") fn();
    else document.addEventListener("DOMContentLoaded", fn);
  }

  function waitThree(cb) {
    if (window.THREE) return cb();
    var n = 0;
    var t = setInterval(function () {
      if (window.THREE || ++n > 80) {
        clearInterval(t);
        if (window.THREE) cb();
      }
    }, 50);
  }

  function parseFig(el) {
    try {
      return JSON.parse(el.getAttribute("data-stereo") || "{}");
    } catch (e) {
      return null;
    }
  }

  function edgeKey(a, b) {
    return [String(a), String(b)].sort().join("|");
  }

  function isPointLabel(text) {
    var t = String(text || "").trim();
    if (!t) return false;
    // α β a b l — имена плоскостей/прямых, не точки
    if (/^[αβγδλμνφψωabcl]$/i.test(t)) return false;
    if (/^[αβγδ][₀-₉0-9]*$/.test(t)) return false;
    return /^[A-ZА-Я][A-Za-zА-Яа-я₀-₉0-9₁-₉]*$/.test(t);
  }

  function mount(el) {
    var THREE = window.THREE;
    var data = parseFig(el);
    if (!data || !data.points) return;

    var canvasHost = el.querySelector(".stereo-canvas");
    if (!canvasHost) return;

    var resetBtn = el.querySelector(".stereo-reset");
    var orbitBtn = el.querySelector(".stereo-orbit");
    var hintEl = el.querySelector(".stereo-hint");
    var isLight = document.documentElement.dataset.theme === "light";

    var points = {};
    Object.keys(data.points).forEach(function (k) {
      var p = data.points[k];
      points[k] = new THREE.Vector3(+p[0], +p[1], +p[2]);
    });

    var edges = (data.edges || []).map(function (e) {
      return {
        a: String(e[0]),
        b: String(e[1]),
        hint: e.length > 2 ? String(e[2]) : "",
      };
    });
    var faces = (data.faces || []).filter(function (f) {
      return f && f.length >= 3;
    });
    var forceHidden = {};
    (data.hidden || []).forEach(function (e) {
      forceHidden[edgeKey(e[0], e[1])] = true;
    });

    edges.forEach(function (edge) {
      if (/^(dash|dashed|hidden|пунктир)$/i.test(edge.hint)) forceHidden[edgeKey(edge.a, edge.b)] = true;
    });

    var box = new THREE.Box3();
    Object.keys(points).forEach(function (k) {
      box.expandByPoint(points[k]);
    });
    var center = box.getCenter(new THREE.Vector3());
    var size = box.getSize(new THREE.Vector3());
    var scale = 1.5 / Math.max(size.x, size.y, size.z, 1e-6);
    Object.keys(points).forEach(function (k) {
      points[k].sub(center).multiplyScalar(scale);
    });

    var faceInfo = [];
    faces.forEach(function (face, fi) {
      var pts = face
        .map(function (n) {
          return points[n];
        })
        .filter(Boolean);
      if (pts.length < 3) return;
      var nrm = new THREE.Vector3()
        .subVectors(pts[1], pts[0])
        .cross(new THREE.Vector3().subVectors(pts[2], pts[0]));
      if (nrm.lengthSq() < 1e-10) return;
      nrm.normalize();
      faceInfo.push({
        pts: pts,
        nrm: nrm,
        d: -nrm.dot(pts[0]),
        color: FACE_COLORS[fi % FACE_COLORS.length],
      });
    });

    var w = canvasHost.clientWidth || 640;
    var h = canvasHost.clientHeight || 320;
    var renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    renderer.setClearColor(isLight ? 0xffffff : 0x16181e, 1);

    canvasHost.innerHTML = "";
    canvasHost.style.position = "relative";

    var previewImg = document.createElement("img");
    previewImg.className = "stereo-preview";
    previewImg.alt = String(data.title || "Чертёж");
    previewImg.draggable = false;

    var glWrap = document.createElement("div");
    glWrap.className = "stereo-gl";
    glWrap.appendChild(renderer.domElement);

    var overlay = document.createElement("button");
    overlay.type = "button";
    overlay.className = "stereo-overlay";
    overlay.textContent = "Крутить";

    canvasHost.appendChild(previewImg);
    canvasHost.appendChild(glWrap);
    canvasHost.appendChild(overlay);

    var scene = new THREE.Scene();
    var aspect = w / Math.max(h, 1);
    var frustum = 1.5;
    var cam = new THREE.OrthographicCamera(
      -frustum * aspect,
      frustum * aspect,
      frustum,
      -frustum,
      0.05,
      60
    );

    var az0 = data.camera?.az ?? 42;
    var el0 = data.camera?.el ?? 28;
    var state = { az: az0, el: el0, dist: 3.6 };
    var orbiting = false;

    function placeCam() {
      var az = (state.az * Math.PI) / 180;
      var elev = (state.el * Math.PI) / 180;
      cam.position.set(
        state.dist * Math.cos(elev) * Math.cos(az),
        state.dist * Math.sin(elev),
        state.dist * Math.cos(elev) * Math.sin(az)
      );
      cam.lookAt(0, 0, 0);
      cam.updateProjectionMatrix();
    }
    placeCam();

    // Плоскости — заливка с depth (чтобы прямые «протыкали» правильно)
    var faceMaterials = faceInfo.map(function (fi) {
      var geo = new THREE.BufferGeometry().setFromPoints(fi.pts);
      var idx = [];
      for (var i = 1; i < fi.pts.length - 1; i++) idx.push(0, i, i + 1);
      geo.setIndex(idx);
      geo.computeVertexNormals();
      var mesh =
        new THREE.Mesh(
          geo,
          new THREE.MeshBasicMaterial({
            color: fi.color,
            transparent: true,
            opacity: 0.38,
            side: THREE.DoubleSide,
            depthWrite: true,
            depthTest: true,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1,
          })
        );
      scene.add(mesh);
      return mesh.material;
    });

    function coloredGeo(pos, cols, dashed) {
      var g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
      if (dashed) {
        var n = pos.length / 3;
        var dist = new Float32Array(n);
        var i, dx, dy, dz;
        for (i = 0; i + 1 < n; i += 2) {
          dx = pos[i * 3 + 3] - pos[i * 3];
          dy = pos[i * 3 + 4] - pos[i * 3 + 1];
          dz = pos[i * 3 + 5] - pos[i * 3 + 2];
          dist[i] = 0;
          dist[i + 1] = Math.hypot(dx, dy, dz);
        }
        g.setAttribute("lineDistance", new THREE.Float32BufferAttribute(dist, 1));
      }
      return g;
    }

    var solidLine = new THREE.LineSegments(
      coloredGeo([], [], false),
      new THREE.LineBasicMaterial({
        vertexColors: true,
        color: 0xffffff,
        depthTest: true,
        depthWrite: false,
      })
    );
    var dashLine = new THREE.LineSegments(
      coloredGeo([], [], true),
      new THREE.LineDashedMaterial({
        vertexColors: true,
        color: 0xffffff,
        dashSize: 0.07,
        gapSize: 0.05,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 0.95,
      })
    );
    solidLine.renderOrder = 2;
    dashLine.renderOrder = 1;
    scene.add(dashLine);
    scene.add(solidLine);

    // Точки — только подписанные вершины (A, B, M…), не углы параллелограмма
    var labels = data.labels || {};

    function normLab(text) {
      return String(text || "")
        .trim()
        .replace(/₁/g, "1")
        .replace(/₂/g, "2")
        .replace(/₃/g, "3")
        .replace(/_\{?([0-9])\}?/g, "$1");
    }

    function lineKeyOf(text) {
      var s = normLab(text);
      var m = s.match(/^([abclABCL])([123])?$/);
      if (!m) return null;
      var letter = m[1].toLowerCase();
      var n = m[2];
      if (letter === "l") return n === "2" ? "b" : n === "3" ? "c" : "a";
      return letter;
    }

    function labOf(k) {
      return labels[k] != null ? String(labels[k]) : k;
    }

    function rgbOf(key) {
      return isLight ? LIGHT_LINES[key] || LIGHT_EDGE : LINE_RGB[key] || CREAM;
    }

    function distToSeg(p, a, b) {
      _ab.subVectors(b, a);
      var ab2 = _ab.lengthSq() || 1e-9;
      var t = Math.max(0, Math.min(1, _ab.dot(_tmp.copy(p).sub(a)) / ab2));
      _tmp.copy(a).addScaledVector(_ab, t);
      return _tmp.distanceTo(p);
    }

    function edgeRgb(e) {
      var hinted = lineKeyOf(e.hint);
      if (hinted) return rgbOf(hinted);
      var ka = lineKeyOf(labOf(e.a));
      var kb = lineKeyOf(labOf(e.b));
      if (ka && kb && ka === kb) return rgbOf(ka);
      if (ka && !isPointLabel(labOf(e.a))) return rgbOf(ka);
      if (kb && !isPointLabel(labOf(e.b))) return rgbOf(kb);
      var pa = points[e.a];
      var pb = points[e.b];
      if (!pa || !pb) return rgbOf(null);
      var names = Object.keys(labels);
      var i, lk, p;
      for (i = 0; i < names.length; i++) {
        if (names[i] === e.a || names[i] === e.b) continue;
        lk = lineKeyOf(labOf(names[i]));
        if (!lk) continue;
        p = points[names[i]];
        if (!p || distToSeg(p, pa, pb) > 0.07) continue;
        if (ka === lk || kb === lk || !isPointLabel(labOf(names[i]))) return rgbOf(lk);
      }
      return rgbOf(null);
    }

    function hexOf(rgb) {
      function h(x) {
        var n = Math.round(Math.max(0, Math.min(1, x)) * 255);
        return (n < 16 ? "0" : "") + n.toString(16);
      }
      return "#" + h(rgb[0]) + h(rgb[1]) + h(rgb[2]);
    }

    var pointMaterials = [];
    Object.keys(points).forEach(function (k) {
      var lab = labels[k];
      if (lab == null || !isPointLabel(lab)) return;
      var key = lineKeyOf(lab);
      var mat = new THREE.MeshBasicMaterial({
        color: key ? new THREE.Color().setRGB(...rgbOf(key)) : EDGE,
      });
      pointMaterials.push({ material: mat, key: key });
      var d = new THREE.Mesh(new THREE.SphereGeometry(0.03, 14, 14), mat);
      d.position.copy(points[k]);
      d.renderOrder = 3;
      scene.add(d);
    });

    var _ab = new THREE.Vector3();
    var _tmp = new THREE.Vector3();
    var view = new THREE.Vector3();
    var side = new THREE.Vector3();

    // Clip the edge parameter to the half-space where the linear value is >= 0.
    function clip(range, start, end) {
      if (start < 0 && end < 0) return false;
      if (start < 0) range[0] = Math.max(range[0], start / (start - end));
      if (end < 0) range[1] = Math.min(range[1], start / (start - end));
      return range[0] < range[1];
    }

    function classifyEdge(a, b, key) {
      if (forceHidden[key]) return [{a: a, b: b, hidden: true}];
      var covered = [];
      faceInfo.forEach(function (face) {
        var facing = face.nrm.dot(view);
        if (Math.abs(facing) < 1e-10) return;
        var orientation = Math.sign(facing);
        var depthA = -orientation * (face.nrm.dot(a) + face.d);
        var depthB = -orientation * (face.nrm.dot(b) + face.d);
        // An edge in the plane belongs to its surface.
        if (Math.max(depthA, depthB) <= 1e-9) return;
        var behind = [0, 1];
        if (!clip(behind, depthA, depthB)) return;

        // Use the same triangle fan as the filled mesh. Each projected side
        // gives a half-plane since all orthographic viewing rays are parallel.
        for (var i = 1; i + 1 < face.pts.length; i++) {
          var tri = [face.pts[0], face.pts[i], face.pts[i + 1]];
          var range = behind.slice();
          side.subVectors(tri[1], tri[0]).cross(view);
          var winding = Math.sign(side.dot(_tmp.subVectors(tri[2], tri[0])));
          if (!winding) continue;
          for (var j = 0; j < 3; j++) {
            var p = tri[j];
            side.subVectors(tri[(j + 1) % 3], p).cross(view);
            var va = winding * side.dot(_tmp.subVectors(a, p));
            var vb = winding * side.dot(_tmp.subVectors(b, p));
            if (!clip(range, va, vb)) break;
          }
          if (j === 3) covered.push(range);
        }
      });
      covered.sort(function (x, y) { return x[0] - y[0]; });
      var merged = [];
      covered.forEach(function (range) {
        var last = merged[merged.length - 1];
        if (last && range[0] <= last[1] + 1e-9) last[1] = Math.max(last[1], range[1]);
        else merged.push(range);
      });
      var result = [];
      function segment(start, end, hidden) {
        if (end > start) result.push({a:a.clone().lerp(b,start), b:a.clone().lerp(b,end), hidden:hidden});
      }
      var cursor = 0;
      merged.forEach(function (range) {
        segment(cursor, range[0], false);
        segment(range[0], range[1], true);
        cursor = range[1];
      });
      segment(cursor, 1, false);
      return result;
    }

    function pushRGB(arr, rgb) {
      arr.push(rgb[0], rgb[1], rgb[2], rgb[0], rgb[1], rgb[2]);
    }

    function rebuildEdges() {
      view.copy(cam.position).normalize();
      var solidPos = [];
      var solidCol = [];
      var dashPos = [];
      var dashCol = [];
      edges.forEach(function (e) {
        var a = points[e.a];
        var b = points[e.b];
        if (!a || !b) return;
        var rgb = edgeRgb(e);
        var key = edgeKey(e.a, e.b);
        classifyEdge(a, b, key).forEach(function (seg) {
          var pos = seg.hidden ? dashPos : solidPos;
          var col = seg.hidden ? dashCol : solidCol;
          pos.push(seg.a.x, seg.a.y, seg.a.z, seg.b.x, seg.b.y, seg.b.z);
          pushRGB(col, rgb);
        });
      });
      solidLine.geometry.dispose();
      dashLine.geometry.dispose();
      solidLine.geometry = coloredGeo(solidPos, solidCol, false);
      dashLine.geometry = coloredGeo(dashPos, dashCol, true);
    }

    var labelRoot = document.createElement("div");
    labelRoot.className = "stereo-labels";
    canvasHost.appendChild(labelRoot);
    var labelEls = {};
    var labelKeys = Object.keys(labels);
    if (!labelKeys.length) {
      labelKeys = Object.keys(points).filter(function (k) {
        return isPointLabel(k);
      });
    }
    labelKeys.forEach(function (k) {
      if (!points[k]) return;
      var span = document.createElement("span");
      var text = labels[k] != null ? String(labels[k]) : k;
      span.textContent = text;
      var lk = lineKeyOf(text);
      if (lk) span.style.color = hexOf(rgbOf(lk));
      labelRoot.appendChild(span);
      labelEls[k] = { el: span, isPoint: isPointLabel(text), lineKey: lk };
    });

    var _proj = new THREE.Vector3();
    function projectLabels() {
      var rect = (
        orbiting ? renderer.domElement : previewImg
      ).getBoundingClientRect();
      var host = canvasHost.getBoundingClientRect();
      var ox = rect.left - host.left;
      var oy = rect.top - host.top;
      var items = [];

      // Фиксированный сдвиг от самой точки, не от центра экрана —
      // иначе у центра подпись крутится и прыгает (точка X).
      Object.keys(labelEls).forEach(function (k) {
        _proj.copy(points[k]).project(cam);
        var sx = (_proj.x * 0.5 + 0.5) * rect.width;
        var sy = (-_proj.y * 0.5 + 0.5) * rect.height;
        if (labelEls[k].isPoint) {
          sx += 10;
          sy -= 14;
        } else {
          sx += 12;
          sy -= 10;
        }
        items.push({ k: k, x: sx, y: sy, hx: sx, hy: sy, z: _proj.z });
      });

      var i, j, iter, a, b, ddx, ddy, d, push;
      for (iter = 0; iter < 4; iter++) {
        for (i = 0; i < items.length; i++) {
          for (j = i + 1; j < items.length; j++) {
            a = items[i];
            b = items[j];
            ddx = b.x - a.x;
            ddy = b.y - a.y;
            d = Math.sqrt(ddx * ddx + ddy * ddy) || 0.01;
            if (d < 18) {
              push = (18 - d) * 0.35;
              b.x += (ddx / d) * push;
              b.y += (ddy / d) * push;
              a.x -= (ddx / d) * push;
              a.y -= (ddy / d) * push;
            }
          }
        }
      }
      items.forEach(function (it) {
        var dx = it.x - it.hx;
        var dy = it.y - it.hy;
        var len = Math.sqrt(dx * dx + dy * dy);
        if (len > 8) {
          it.x = it.hx + (dx / len) * 8;
          it.y = it.hy + (dy / len) * 8;
        }
      });

      items.forEach(function (it) {
        var span = labelEls[it.k].el;
        span.style.left = it.x + ox + "px";
        span.style.top = it.y + oy + "px";
        span.style.opacity = it.z > 1 ? "0.2" : "1";
      });
    }

    function paint() {
      rebuildEdges();
      renderer.render(scene, cam);
      projectLabels();
    }

    function snapPreview() {
      paint();
      try {
        previewImg.src = renderer.domElement.toDataURL("image/png");
      } catch (e) {}
    }

    function setHint(text) {
      if (hintEl) hintEl.textContent = text;
    }

    function enterOrbit() {
      orbiting = true;
      el.classList.add("is-orbiting");
      overlay.hidden = true;
      if (orbitBtn) {
        orbitBtn.hidden = false;
        orbitBtn.textContent = "Готово";
      }
      if (resetBtn) resetBtn.hidden = false;
      setHint("Тяни для вращения. Масштаб — колёсиком или двумя пальцами.");
      glWrap.style.visibility = "visible";
      previewImg.style.visibility = "hidden";
      paint();
    }

    function exitOrbit() {
      orbiting = false;
      dragging = false;
      el.classList.remove("is-orbiting");
      snapPreview();
      overlay.hidden = false;
      if (orbitBtn) {
        orbitBtn.hidden = false;
        orbitBtn.textContent = "Крутить";
      }
      if (resetBtn) resetBtn.hidden = true;
      setHint("Нажми «Крутить», чтобы вращать чертёж");
      glWrap.style.visibility = "hidden";
      previewImg.style.visibility = "visible";
      projectLabels();
    }

    var dragging = false;
    var lastX = 0;
    var lastY = 0;

    function onDown(e) {
      if (!orbiting) return;
      dragging = true;
      lastX = e.clientX != null ? e.clientX : e.touches[0].clientX;
      lastY = e.clientY != null ? e.clientY : e.touches[0].clientY;
    }
    function onMove(e) {
      if (!orbiting || !dragging) return;
      var x = e.clientX != null ? e.clientX : e.touches[0].clientX;
      var y = e.clientY != null ? e.clientY : e.touches[0].clientY;
      state.az += (x - lastX) * 0.45;
      state.el = Math.max(-82, Math.min(82, state.el + (y - lastY) * 0.35));
      lastX = x;
      lastY = y;
      placeCam();
      paint();
    }
    function onUp() {
      dragging = false;
    }

    renderer.domElement.addEventListener("mousedown", onDown);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    function scaleBy(factor) {
      cam.zoom = Math.max(0.5, Math.min(4, cam.zoom * factor));
      cam.updateProjectionMatrix();
      paint();
    }

    function fingerDistance(touches) {
      return Math.hypot(touches[0].clientX - touches[1].clientX,
                        touches[0].clientY - touches[1].clientY);
    }
    var pinchDistance = 0;
    function startGesture(e) {
      if (!orbiting) return;
      if (e.cancelable) e.preventDefault();
      pinchDistance = e.touches.length >= 2 ? fingerDistance(e.touches) : 0;
      dragging = false;
      if (e.touches.length === 1) onDown(e.touches[0]);
    }
    renderer.domElement.addEventListener("touchstart", startGesture, { passive:false });
    renderer.domElement.addEventListener("touchend", startGesture, { passive:false });
    renderer.domElement.addEventListener("touchcancel", startGesture, { passive:false });
    renderer.domElement.addEventListener("touchmove", function (e) {
      if (!orbiting) return;
      e.preventDefault();
      if (e.touches.length >= 2) {
        var distance = fingerDistance(e.touches);
        if (pinchDistance && distance) scaleBy(distance / pinchDistance);
        pinchDistance = distance;
      } else if (e.touches.length === 1) {
        onMove(e.touches[0]);
      }
    }, { passive:false });
    renderer.domElement.addEventListener("wheel", function (e) {
      if (!orbiting) return;
      e.preventDefault();
      var unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvasHost.clientHeight : 1;
      scaleBy(Math.exp(-e.deltaY * unit * 0.0015));
    }, { passive:false });

    overlay.addEventListener("click", function (e) {
      e.preventDefault();
      enterOrbit();
    });

    if (orbitBtn) {
      orbitBtn.hidden = false;
      orbitBtn.addEventListener("click", function () {
        if (orbiting) exitOrbit();
        else enterOrbit();
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        state.az = az0;
        state.el = el0;
        cam.zoom = 1;
        placeCam();
        paint();
      });
    }

    function onResize() {
      var ww = canvasHost.clientWidth;
      var hh = canvasHost.clientHeight;
      renderer.setSize(ww, hh, false);
      var a = ww / Math.max(hh, 1);
      cam.left = -frustum * a;
      cam.right = frustum * a;
      cam.top = frustum;
      cam.bottom = -frustum;
      cam.updateProjectionMatrix();
      if (orbiting) paint();
      else snapPreview();
    }
    window.addEventListener("resize", onResize);

    function applyTheme() {
      renderer.setClearColor(isLight ? 0xffffff : 0x16181e, 1);
      faceMaterials.forEach(function (material, i) {
        material.color.setHex(isLight ? LIGHT_FACES[i % LIGHT_FACES.length] : faceInfo[i].color);
        material.opacity = isLight ? 0.56 : 0.38;
      });
      pointMaterials.forEach(function (entry) {
        if (isLight || entry.key) entry.material.color.setRGB(...rgbOf(entry.key));
        else entry.material.color.setHex(EDGE);
      });
      Object.values(labelEls).forEach(function (label) {
        if (label.lineKey) label.el.style.color = hexOf(rgbOf(label.lineKey));
      });
    }

    new MutationObserver(function () {
      var next = document.documentElement.dataset.theme === "light";
      if (next === isLight) return;
      isLight = next;
      applyTheme();
      if (orbiting) paint();
      else snapPreview();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    glWrap.style.visibility = "visible";
    previewImg.style.visibility = "hidden";
    overlay.hidden = true;
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        applyTheme();
        exitOrbit();
      });
    });
  }

  function mountAll(root) {
    waitThree(function () {
      (root || document)
        .querySelectorAll(".stereo-figure[data-stereo]")
        .forEach(function (el) {
          if (el.dataset.stereoMounted === "1") return;
          el.dataset.stereoMounted = "1";
          mount(el);
        });
    });
  }

  window.mountStereoFigures = mountAll;

  ready(function () {
    mountAll(document);
  });
})();
