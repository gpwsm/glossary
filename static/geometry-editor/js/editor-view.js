/* Отрисовка сцены редактора на Three.js. Только рендер: вычисления в scene-core. */
"use strict";

/* global THREE, Geometry, SceneCore */

const EditorView = (() => {
  const FALLBACK = {
    point: 0xffd97a, segment: 0xece6d8, line: 0xe8a0a0, plane: 0x3d6b5c,
    build: 0x8ad0b5, proj: 0x9fc4e8, label: 0xffd97a, error: 0xd06060,
  };
  let COL = { ...FALLBACK };
  let canvasColor = 0x16181e;
  const GRID_SIZE = 8;
  const AXES = ["x", "y", "z"];
  const PRESETS = {
    oblique: { az: 50, el: 24, axis: 1 },
    top: { az: 0, el: 90, axis: 1 },
    front: { az: 0, el: 0, axis: 2 },
    right: { az: 90, el: 0, axis: 0 },
  };

  /* Цвета берутся из CSS-переменных темы, чтобы сцена менялась вместе с оформлением. */
  function readTheme() {
    const style = getComputedStyle(document.documentElement);
    const pick = (name, fallback) => {
      const raw = style.getPropertyValue(name).trim();
      if (!raw) return fallback;
      const m = /^#([0-9a-f]{6})$/i.exec(raw);
      return m ? parseInt(m[1], 16) : fallback;
    };
    COL = {
      point: pick("--draw-point", FALLBACK.point),
      segment: pick("--draw-seg", FALLBACK.segment),
      line: pick("--draw-line", FALLBACK.line),
      plane: pick("--draw-plane", FALLBACK.plane),
      build: pick("--draw-build", FALLBACK.build),
      proj: pick("--draw-proj", FALLBACK.proj),
      label: pick("--draw-label", FALLBACK.label),
      error: FALLBACK.error,
    };
    canvasColor = pick("--canvas", canvasColor);
  }

  function objectColor(object) {
    const color = object.params?.color;
    if (color && SceneCore.validColor(color)) return Number.parseInt(color.slice(1), 16);
    switch (object.kind) {
      case "point": return COL.point;
      case "segment": return COL.segment;
      case "line":
      case "lineParallel": return COL.line;
      case "plane":
      case "planeLineParallel": return COL.plane;
      case "projOrtho":
      case "projParallel":
      case "projSegment": return COL.proj;
      default: return COL.build;
    }
  }

  /* Потолок буфера отрисовки: на больших HiDPI-экранах плотность снижается,
     чтобы кадр не упирался в заливку GPU. */
  const MAX_BUFFER_PIXELS = 4.2e6;
  const LABEL_W = 128, LABEL_H = 64, ATLAS_W = 2048, ATLAS_MAX_H = 4096;
  const LABEL_COLS = ATLAS_W / LABEL_W;
  const LABELS_PER_ATLAS = LABEL_COLS * (ATLAS_MAX_H / LABEL_H);

  const LABEL_VERTEX = `
    attribute vec3 labelPos;
    attribute vec4 labelUv;
    uniform vec2 size;
    varying vec2 vUv;
    void main() {
      vec4 mv = modelViewMatrix * vec4(labelPos, 1.0);
      mv.xy += position.xy * size;
      gl_Position = projectionMatrix * mv;
      vUv = labelUv.xy + uv * labelUv.zw;
    }`;
  const LABEL_FRAGMENT = `
    uniform sampler2D map;
    varying vec2 vUv;
    void main() {
      gl_FragColor = texture2D(map, vUv);
      if (gl_FragColor.a < 0.004) discard;
      #include <colorspace_fragment>
    }`;

  function createView(canvasHost) {
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    readTheme();
    renderer.setClearColor(canvasColor, 1);
    canvasHost.appendChild(renderer.domElement);
    renderer.domElement.style.touchAction = "none";

    const scene = new THREE.Scene();
    const frustum = 2.8;
    let aspect = 1;
    const cam = new THREE.OrthographicCamera(-frustum, frustum, frustum, -frustum, 0.1, 100);

    const center = new THREE.Vector3();
    let span = frustum;
    let state = { ...PRESETS.oblique, zoom: 1 };
    let pose = null; /* произвольная поза камеры: {position, rpy, height} */
    let gridVisible = true;
    let frame = 0;
    let draftPoint = null;
    const handles = canvasHost.querySelector("#point-handles");
    const axisHandles = Array.from(handles.children);

    const axes = new THREE.AxesHelper(1.4);
    axes.material.transparent = true;
    axes.material.opacity = .68;
    scene.add(axes);

    const preview = new THREE.Mesh(
      new THREE.SphereGeometry(1, 16, 12),
      new THREE.MeshBasicMaterial({ depthTest: false })
    );
    preview.visible = false;
    preview.renderOrder = 2;
    scene.add(preview);

    const guide = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineDashedMaterial({ dashSize: .09, gapSize: .05, transparent: true, opacity: .75 })
    );
    guide.frustumCulled = false;
    guide.visible = false;
    scene.add(guide);

    function renderSoon() {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        preview.scale.setScalar(5 * unitsPerPixel());
        positionHandles();
        window.SandboxCalculationLabels?.position(project);
        renderer.render(scene, cam);
      });
    }

    function placeCam() {
      if (pose) {
        /* rpy в градусах: roll — вокруг направления взгляда, pitch — вверх/вниз, yaw — вокруг оси Y.
           При нулях камера смотрит вдоль −Z (вид «спереди»), Y направлена вверх. */
        const d = Math.PI / 180;
        cam.position.set(...pose.position);
        cam.rotation.set(pose.rpy[1] * d, pose.rpy[2] * d, pose.rpy[0] * d, "YXZ");
        cam.near = -1000;
        cam.far = 1000;
        cam.top = pose.height / 2;
        cam.bottom = -cam.top;
        cam.right = cam.top * aspect;
        cam.left = -cam.right;
        cam.zoom = state.zoom;
        cam.updateProjectionMatrix();
        cam.updateMatrixWorld();
        renderSoon();
        return;
      }
      cam.near = 0.1;
      const az = (state.az * Math.PI) / 180;
      const el = (state.el * Math.PI) / 180;
      const r = Math.max(10, span * 3);
      cam.position.set(
        r * Math.cos(el) * Math.sin(az),
        r * Math.sin(el),
        r * Math.cos(el) * Math.cos(az)
      ).add(center);
      if (state.el === 90) cam.up.set(0, 0, -1);
      else cam.up.set(0, 1, 0);
      cam.lookAt(center);
      cam.far = Math.max(100, r * 3);
      cam.right = span * Math.max(1, aspect);
      cam.left = -cam.right;
      cam.top = span * Math.max(1, 1 / aspect);
      cam.bottom = -cam.top;
      cam.zoom = state.zoom;
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
      renderSoon();
    }

    let hostW = 1, hostH = 1;
    function resize() {
      const w = canvasHost.clientWidth;
      const h = canvasHost.clientHeight;
      if (!w || !h) return;
      hostW = w;
      hostH = h;
      const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(MAX_BUFFER_PIXELS / (w * h)));
      renderer.setPixelRatio(Math.max(1, dpr));
      renderer.setSize(w, h, false);
      aspect = w / h;
      placeCam();
    }
    new ResizeObserver(resize).observe(canvasHost);
    renderer.domElement.addEventListener("webglcontextrestored", renderSoon);
    resize();

    const group = new THREE.Group();
    scene.add(group);

    /* рабочая плоскость y=0 — сетка; цвета следуют теме */
    let grid = null;
    let themeKey = "";
    function rebuildGrid() {
      if (grid) {
        scene.remove(grid);
        grid.geometry.dispose();
        grid.material.dispose();
      }
      const style = getComputedStyle(document.documentElement);
      const pick = (name, fallback) => {
        const raw = style.getPropertyValue(name).trim();
        const m = /^#([0-9a-f]{6})$/i.exec(raw);
        return m ? parseInt(m[1], 16) : fallback;
      };
      grid = new THREE.GridHelper(GRID_SIZE, 32, pick("--draw-grid", 0x2c4a40), pick("--draw-grid2", 0x1d332c));
      scene.add(grid);
      orientGrid();
      grid.visible = gridVisible;
    }

    function orientGrid() {
      grid.rotation.set(0, 0, 0);
      if (state.axis === 0) grid.rotation.z = -Math.PI / 2;
      if (state.axis === 2) grid.rotation.x = Math.PI / 2;
      grid.position.set(0, 0, 0).setComponent(state.axis, -.001);
    }
    rebuildGrid();

    /* Сцена собирается пакетами: все точки — один InstancedMesh, все линии —
       два LineSegments (сплошные и пунктир), заливки плоскостей — два меша,
       подписи — инстансы на общем атласе. Число draw call не растёт с числом объектов. */
    const sphereGeo = new THREE.SphereGeometry(1, 16, 12);
    const sphereMat = new THREE.MeshBasicMaterial();
    const lineMat = new THREE.LineBasicMaterial({ vertexColors: true });
    const dashMat = new THREE.LineDashedMaterial({ vertexColors: true, dashSize: 0.06, gapSize: 0.04 });
    const fillMats = [.14, .26].map(opacity => new THREE.MeshBasicMaterial({
      transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false, vertexColors: true,
    }));
    const labelQuad = new THREE.PlaneGeometry(1, 1);
    const labelSize = new THREE.Vector2(0.22, 0.11);
    const tmpColor = new THREE.Color();
    const tmpMatrix = new THREE.Matrix4();
    let atlas = { index: new Map(), chunks: [] };
    let batch = null;
    let current = null;
    let pick = { points: [], segments: [], triangles: [] };

    function clearGroup() {
      for (const child of group.children) {
        if (child.isInstancedMesh) child.dispose();
        else child.geometry.dispose();
      }
      group.clear();
    }

    function pushColor(target, color, count) {
      tmpColor.setHex(color);
      for (let i = 0; i < count; i++) target.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }

    function addLabel(text, pos, color) {
      batch.labels.push({ key: color + "|" + text, text, color, pos });
    }

    function addSphere(p, color, selected) {
      const r = selected ? 0.045 : 0.032;
      batch.spheres.push({ p, color, r });
      pick.points.push({ id: current, p, r });
    }

    function addSegment(a, b, color, dashed) {
      const target = dashed ? batch.dashes : batch.lines;
      target.pos.push(a[0], a[1], a[2], b[0], b[1], b[2]);
      pushColor(target.col, color, 2);
      pick.segments.push({ id: current, a, b });
    }

    /* отрезок прямой через точку и направление длиной len в обе стороны */
    function addInfiniteLine(point, dir, color, dashed) {
      const d = Geometry.vscale(dir, 1 / Geometry.vlen(dir));
      const a = Geometry.vsub(point, Geometry.vscale(d, 4));
      const b = Geometry.vadd(point, Geometry.vscale(d, 4));
      return addSegment(a, b, color, dashed);
    }

    // Leave gaps in face outlines wherever an explicit dashed segment draws
    // that part of the border, even when a scan split the side at a midpoint.
    function addFaceBorder(a, b, color, dashedSegments) {
      const v = Geometry.vsub(b, a);
      const len2 = Geometry.vdot(v, v);
      if (len2 <= Geometry.EPS ** 2) return;
      const ranges = [];
      for (const segment of dashedSegments) {
        const offsets = [segment.a, segment.b].map(p => Geometry.vsub(p, a));
        if (offsets.some(d => Geometry.vlen(Geometry.vcross(d, v)) > Geometry.EPS * Math.sqrt(len2))) continue;
        const ts = offsets.map(d => Geometry.vdot(d, v) / len2);
        const start = Math.max(0, Math.min(...ts)), end = Math.min(1, Math.max(...ts));
        if (end > start) ranges.push([start, end]);
      }
      const at = t => Geometry.vadd(a, Geometry.vscale(v, t));
      let cursor = 0;
      for (const [start, end] of ranges.sort((x, y) => x[0] - y[0])) {
        if (start > cursor) addSegment(at(cursor), at(start), color, false);
        cursor = Math.max(cursor, end);
      }
      if (cursor < 1) addSegment(at(cursor), b, color, false);
    }

    function convexOutline(points) {
      const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
      const turn = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      function half(list) {
        const out = [];
        for (const p of list) {
          while (out.length > 1 && turn(out.at(-2), out.at(-1), p) <= Geometry.EPS) out.pop();
          out.push(p);
        }
        return out.slice(0, -1);
      }
      return half(sorted).concat(half(sorted.reverse()));
    }

    function addPlaneMesh(plane, points, isFace, selected, dashedSegments, color, edgeColor, direction, footprint) {
      const n = Geometry.vscale(plane.normal, 1 / Geometry.vlen(plane.normal));
      const up = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const axis = direction || Geometry.vcross(n, up);
      const u = Geometry.vscale(axis, 1 / Geometry.vlen(axis));
      const v = Geometry.vcross(n, u);
      let projected = points.map((point) => {
        const offset = Geometry.vsub(point, plane.point);
        return new THREE.Vector2(Geometry.vdot(offset, u), Geometry.vdot(offset, v));
      });
      const hull = footprint ? convexOutline(footprint.map(point => {
        const offset = Geometry.vsub(point, plane.point);
        return new THREE.Vector2(Geometry.vdot(offset, u), Geometry.vdot(offset, v));
      })) : [];
      if (hull.length >= 3) {
        projected = hull;
      } else if (!isFace) {
        const left = Math.min(...projected.map((p) => p.x)) - .25;
        const right = Math.max(...projected.map((p) => p.x)) + .25;
        const bottom = Math.min(...projected.map((p) => p.y)) - .25;
        const top = Math.max(...projected.map((p) => p.y)) + .25;
        projected = [[left, bottom], [right, bottom], [right, top], [left, top]]
          .map(([x, y]) => new THREE.Vector2(x, y));
      }
      const corners = projected.map(({ x, y }) => Geometry.vadd(plane.point,
        Geometry.vadd(Geometry.vscale(u, x), Geometry.vscale(v, y))));
      const fill = batch.fills[selected ? 1 : 0];
      for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(projected, [])) {
        const a = corners[i], b = corners[j], c = corners[k];
        fill.pos.push(...a, ...b, ...c);
        pushColor(fill.col, color, 3);
        pick.triangles.push({ id: current, a, b, c });
      }
      corners.forEach((corner, i) => addFaceBorder(corner, corners[(i + 1) % corners.length], edgeColor, dashedSegments));
    }

    function addRightAngleMark(p, planeNormal, dir) {
      if (Geometry.vlen(dir) < Geometry.EPS) return;
      const up = new THREE.Vector3(...dir).normalize().multiplyScalar(.16);
      const tangent = new THREE.Vector3(...planeNormal).normalize();
      tangent.cross(Math.abs(tangent.x) < .8 ? new THREE.Vector3(1,0,0) : new THREE.Vector3(0,1,0)).normalize().multiplyScalar(.16);
      const origin = new THREE.Vector3(...p);
      const pts = [origin.clone().add(up), origin.clone().add(up).add(tangent), origin.clone().add(tangent)]
        .map(v => v.toArray());
      addSegment(pts[0], pts[1], COL.build, false);
      addSegment(pts[1], pts[2], COL.build, false);
    }

    function buildSpheres(list) {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(sphereGeo, sphereMat, list.length);
      list.forEach((s, i) => {
        tmpMatrix.makeScale(s.r, s.r, s.r).setPosition(s.p[0], s.p[1], s.p[2]);
        mesh.setMatrixAt(i, tmpMatrix);
        mesh.setColorAt(i, tmpColor.setHex(s.color));
      });
      mesh.frustumCulled = false;
      group.add(mesh);
    }

    function buildLines({ pos, col }, material, dashed) {
      if (!pos.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      const lines = new THREE.LineSegments(geo, material);
      if (dashed) lines.computeLineDistances();
      group.add(lines);
    }

    function buildFill({pos, col}, material) {
      if (!pos.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      group.add(new THREE.Mesh(geo, material));
    }

    /* Атлас подписей перерисовывается, только когда появляются новые тексты или цвета. */
    function ensureAtlas(labels) {
      const unique = new Map();
      for (const label of labels) if (!unique.has(label.key)) unique.set(label.key, label);
      if ([...unique.keys()].every(key => atlas.index.has(key))) return;
      for (const chunk of atlas.chunks) {
        chunk.texture.dispose();
        chunk.material.dispose();
      }
      atlas = { index: new Map(), chunks: [] };
      const list = [...unique.values()];
      for (let start = 0; start < list.length; start += LABELS_PER_ATLAS) {
        const part = list.slice(start, start + LABELS_PER_ATLAS);
        const cols = Math.min(LABEL_COLS, part.length);
        const width = THREE.MathUtils.ceilPowerOfTwo(cols * LABEL_W);
        const height = THREE.MathUtils.ceilPowerOfTwo(Math.ceil(part.length / cols) * LABEL_H);
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.font = "48px Georgia, serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        part.forEach((label, i) => {
          const x = (i % cols) * LABEL_W, y = Math.floor(i / cols) * LABEL_H;
          ctx.save();
          ctx.beginPath();
          ctx.rect(x, y, LABEL_W, LABEL_H);
          ctx.clip();
          ctx.fillStyle = "#" + label.color.toString(16).padStart(6, "0");
          ctx.fillText(label.text, x + LABEL_W / 2, y + LABEL_H / 2);
          ctx.restore();
          atlas.index.set(label.key, {
            chunk: atlas.chunks.length,
            uv: [x / width, 1 - (y + LABEL_H) / height, LABEL_W / width, LABEL_H / height],
          });
        });
        const texture = new THREE.CanvasTexture(canvas);
        const material = new THREE.ShaderMaterial({
          uniforms: { map: { value: texture }, size: { value: labelSize } },
          vertexShader: LABEL_VERTEX,
          fragmentShader: LABEL_FRAGMENT,
          transparent: true,
          depthTest: false,
          depthWrite: false,
        });
        atlas.chunks.push({ texture, material });
      }
    }

    function buildLabels(labels) {
      if (!labels.length) return;
      ensureAtlas(labels);
      const perChunk = atlas.chunks.map(() => ({ pos: [], uv: [] }));
      for (const label of labels) {
        const entry = atlas.index.get(label.key);
        perChunk[entry.chunk].pos.push(label.pos[0], label.pos[1] + 0.09, label.pos[2]);
        perChunk[entry.chunk].uv.push(...entry.uv);
      }
      perChunk.forEach(({ pos, uv }, chunk) => {
        if (!pos.length) return;
        const geo = new THREE.InstancedBufferGeometry();
        geo.setIndex(labelQuad.index.clone());
        geo.setAttribute("position", labelQuad.getAttribute("position").clone());
        geo.setAttribute("uv", labelQuad.getAttribute("uv").clone());
        geo.setAttribute("labelPos", new THREE.InstancedBufferAttribute(new Float32Array(pos), 3));
        geo.setAttribute("labelUv", new THREE.InstancedBufferAttribute(new Float32Array(uv), 4));
        geo.instanceCount = pos.length / 3;
        const mesh = new THREE.Mesh(geo, atlas.chunks[chunk].material);
        mesh.frustumCulled = false;
        mesh.renderOrder = 3;
        group.add(mesh);
      });
    }

    /* Рисует сцену редактора. data: {objects, results, selectedId, pickables} */
    function draw(data) {
      const key = document.documentElement.dataset.theme;
      if (key !== themeKey) {
        themeKey = key;
        readTheme();
        renderer.setClearColor(canvasColor, 1);
        preview.material.color.setHex(COL.point);
        guide.material.color.setHex(COL.point);
        rebuildGrid();
      }
      clearGroup();
      batch = { spheres: [], lines: { pos: [], col: [] }, dashes: { pos: [], col: [] }, fills: [{pos: [], col: []}, {pos: [], col: []}], labels: [] };
      pick = { points: [], segments: [], triangles: [] };
      const objects = data.objects || [];
      const byKey = new Map(objects.map(o => [o.id, o]));
      const results = data.results || {};
      const sel = data.selectedId;
      const labels = data.labels || {};
      const labelOf = (o) => (o.name && Object.hasOwn(labels, o.name) ? String(labels[o.name]) : o.name);

      const dashedSegments = [];
      const planeResults = Object.create(null);
      for (const o of objects) {
        const r = results[o.id];
        if (r?.value?.plane) planeResults[o.id] = r.value.plane;
        if (!o.hidden && o.kind === "segment" && o.params?.dashed && r?.value) dashedSegments.push(r.value);
      }

      for (const o of objects) {
        const r = results[o.id];
        if (o.hidden) continue;
        current = o.id;
        const selected = o.id === sel;
        const baseColor = objectColor(o);
        const color = selected && !o.params?.color ? COL.point : baseColor;
        const err = r && r.error;
        switch (o.kind) {
          case "point": {
            if (!o.params.coords) break;
            addSphere(o.params.coords, baseColor, selected);
            if (labelOf(o)) addLabel(labelOf(o), o.params.coords, err ? COL.error : (o.params?.color ? baseColor : COL.label));
            break;
          }
          case "segment":
          case "line": {
            if (!r || !r.value) break;
            const line = r.value.line;
            if (o.kind === "segment") {
              addSegment(r.value.a, r.value.b, color, o.params?.dashed);
            } else {
              addInfiniteLine(line.point, line.dir, color, false);
            }
            break;
          }
          case "plane":
          case "planeLineParallel": {
            if (!r || !r.value) break;
            const {plane, pts} = r.value;
            const direction = o.kind === "planeLineParallel" ? results[o.inputs[1]]?.value?.line?.dir : null;
            const footprint = direction ? objects
              .filter(source => !source.hidden)
              .map(source => results[source.id]?.value?.point)
              .filter(point => point && Geometry.sideOfPlane(point, plane) === 0) : null;
            addPlaneMesh(plane, pts, o.params.face, selected, dashedSegments, baseColor, color, direction, footprint);
            break;
          }
          case "projOrtho":
          case "projParallel": {
            if (!r || !r.value) break;
            const src = byKey.get(o.inputs[0]);
            const srcP = src && results[src.id]?.value?.point;
            if (srcP) addSegment(srcP, r.value.point, baseColor, true);
            addSphere(r.value.point, baseColor, selected);
            if (o.kind === "projOrtho" && srcP) {
              const pl = planeResults[o.inputs[1]];
              if (pl) addRightAngleMark(r.value.point, pl.normal, Geometry.vsub(srcP, r.value.point));
            }
            if (o.name) addLabel(o.name, r.value.point, baseColor);
            break;
          }
          case "projSegment": {
            if (!r || !r.value) break;
            addSphere(r.value.a, color, selected);
            if (!r.value.degenerate) {
              addSegment(r.value.a, r.value.b, color, o.params?.dashed);
              addSphere(r.value.b, color, selected);
            }
            break;
          }
          case "midpoint":
          case "linePlane": {
            if (!r || !r.value) break;
            addSphere(r.value.point, baseColor, selected);
            if (o.name) addLabel(o.name, r.value.point, baseColor);
            break;
          }
          case "lineParallel":
          case "planePlane": {
            if (!r || !r.value) break;
            addInfiniteLine(r.value.line.point, r.value.line.dir, color, false);
            break;
          }
          default: break;
        }
      }

      buildFill(batch.fills[0], fillMats[0]);
      buildFill(batch.fills[1], fillMats[1]);
      buildLines(batch.lines, lineMat, false);
      buildLines(batch.dashes, dashMat, true);
      buildSpheres(batch.spheres);
      buildLabels(batch.labels);
      batch = null;
      renderSoon();
    }

    /* лучевой выбор точки по клику: возвращает координаты ближайшей точки сцены */
    function pickObject(clientX, clientY, allow = () => true) {
      const rect = renderer.domElement.getBoundingClientRect();
      const projected = new THREE.Vector3();
      const toScreen = (p) => {
        projected.set(p[0], p[1], p[2]).project(cam);
        return [rect.left + (projected.x + 1) * rect.width / 2, rect.top + (1 - projected.y) * rect.height / 2];
      };
      const pixel = unitsPerPixel();
      let closest = Infinity;
      let pointId = null;
      for (const { id, p, r } of pick.points) {
        if (!allow(id)) continue;
        const [x, y] = toScreen(p);
        const distance = Math.hypot(clientX - x, clientY - y);
        if (distance < Math.max(12, r / pixel) && distance < closest) {
          closest = distance;
          pointId = id;
        }
      }
      if (pointId) return pointId;

      let lineId = null;
      closest = 8;
      for (const { id, a, b } of pick.segments) {
        if (!allow(id)) continue;
        const [ax, ay] = toScreen(a);
        const [bx, by] = toScreen(b);
        const dx = bx - ax, dy = by - ay;
        const t = Math.max(0, Math.min(1, ((clientX - ax) * dx + (clientY - ay) * dy) / (dx * dx + dy * dy || 1)));
        const distance = Math.hypot(clientX - ax - t * dx, clientY - ay - t * dy);
        if (distance <= closest) {
          closest = distance;
          lineId = id;
        }
      }
      if (lineId) return lineId;

      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2((clientX-rect.left)/rect.width*2-1, 1-(clientY-rect.top)/rect.height*2), cam);
      const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3(), hit = new THREE.Vector3();
      let planeId = null;
      closest = Infinity;
      for (const { id, a, b, c } of pick.triangles) {
        if (!allow(id)) continue;
        if (!ray.ray.intersectTriangle(va.fromArray(a), vb.fromArray(b), vc.fromArray(c), false, hit)) continue;
        const distance = hit.distanceTo(ray.ray.origin);
        if (distance < closest) {
          closest = distance;
          planeId = id;
        }
      }
      return planeId;
    }

    function pickOnGrid(clientX, clientY, coords) {
      const rect = renderer.domElement.getBoundingClientRect();
      const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(nx, ny), cam);
      const normal = new THREE.Vector3().setComponent(state.axis, 1);
      if (Math.abs(ray.ray.direction.dot(normal)) < .035) return null;
      const ground = new THREE.Plane(normal, 0);
      const hit = new THREE.Vector3();
      if (!ray.ray.intersectPlane(ground, hit)) return null;
      return hit.toArray().map((value, index) => index === state.axis ? coords[index] : Math.round(value * 100) / 100);
    }

    function setPointPreview(coords) {
      draftPoint = coords;
      preview.visible = !!coords;
      guide.visible = !!coords && coords[state.axis] !== 0;
      if (coords) {
        preview.position.fromArray(coords);
        const foot = preview.position.clone().setComponent(state.axis, 0);
        const points = guide.geometry.getAttribute("position");
        points.setXYZ(0, foot.x, foot.y, foot.z);
        points.setXYZ(1, ...coords);
        points.needsUpdate = true;
        guide.computeLineDistances();
      }
      renderSoon();
    }

    function unitsPerPixel() {
      return 2 * cam.right / (cam.zoom * hostW);
    }

    function toPixels(point) {
      const p = point.project(cam);
      return new THREE.Vector2((p.x + 1) * hostW / 2, (1 - p.y) * hostH / 2);
    }

    function axisProjection(index) {
      const axis = new THREE.Vector3().setComponent(index, 1);
      return toPixels(center.clone().add(axis)).sub(toPixels(center.clone()));
    }

    function positionHandles() {
      handles.hidden = !draftPoint;
      if (!draftPoint) return;
      const point = toPixels(preview.position.clone());
      const width = hostW;
      const height = hostH;
      if (!(point.x >= 0 && point.x <= width && point.y >= 0 && point.y <= height)) {
        handles.hidden = true;
        return;
      }
      handles.style.setProperty("--point-x", point.x + "px");
      handles.style.setProperty("--point-y", point.y + "px");
      axisHandles.forEach((handle, index) => {
        const direction = axisProjection(index);
        handle.hidden = direction.length() * unitsPerPixel() < .18;
        if (handle.hidden) return;
        const length = index === 1 ? 66 : 54;
        direction.setLength(length);
        const target = point.clone().add(direction);
        if (target.x < 18 || target.x > width - 18 || target.y < 18 || target.y > height - 18) {
          direction.negate();
        }
        handle.style.setProperty("--axis-angle", Math.atan2(direction.y, direction.x) + "rad");
        handle.style.setProperty("--axis-length", length + "px");
      });
    }

    function pointAxisDelta(axis, dx, dy) {
      const projected = axisProjection(AXES.indexOf(axis));
      return (dx * projected.x + dy * projected.y) / projected.lengthSq();
    }

    function validPose(c) {
      const ok = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(+n));
      if (!c || !ok(c.position) || !ok(c.rpy)) return null;
      const h = +c.height;
      return { position: c.position.map(Number), rpy: c.rpy.map(Number), height: h > 0 ? h : span * 2 };
    }

    function resetView(points, camera) {
      center.set(0, 0, 0);
      span = frustum;
      if (points.length) {
        const sphere = new THREE.Box3()
          .setFromPoints(points.map(point => new THREE.Vector3(...point)))
          .getBoundingSphere(new THREE.Sphere());
        center.copy(sphere.center);
        span = Math.max(frustum, sphere.radius * 1.15);
      }
      state = { ...PRESETS.oblique, zoom: 1 };
      pose = validPose(camera);
      if (!pose && Number.isFinite(camera?.az) && Number.isFinite(camera?.el)) {
        state.az = camera.az;
        state.el = Math.max(-89, Math.min(89, camera.el));
      }
      gridVisible = camera?.grid !== "none";
      if (["xz", "xy", "yz"].includes(camera?.grid)) state.axis = { xz: 1, xy: 2, yz: 0 }[camera.grid];
      orientGrid();
      if (grid) grid.visible = gridVisible;
      setPointPreview(draftPoint);
      placeCam();
    }

    function setPreset(name) {
      if (!Object.hasOwn(PRESETS, name)) return;
      pose = null;
      state = { ...state, ...PRESETS[name] };
      orientGrid();
      setPointPreview(draftPoint);
      placeCam();
    }

    function moveCenter(right, up) {
      center.add(new THREE.Vector3(right, up, 0).applyQuaternion(cam.quaternion));
    }

    function setZoom(factor, x, y) {
      if (!(factor > 0)) return;
      const oldUnits = unitsPerPixel();
      const zoom = Math.max(0.2, Math.min(12, state.zoom * factor));
      if (Number.isFinite(x) && Number.isFinite(y)) {
        const rect = canvasHost.getBoundingClientRect();
        const unitsDiff = oldUnits * (1 - state.zoom / zoom);
        moveCenter((x - rect.left - rect.width / 2) * unitsDiff, (rect.top + rect.height / 2 - y) * unitsDiff);
      }
      state.zoom = zoom;
      placeCam();
    }

    function pan(dx, dy) {
      const scale = unitsPerPixel();
      moveCenter(-dx * scale, dy * scale);
      placeCam();
    }

    function orbit(dx, dy) {
      if (pose) {
        const forward = cam.getWorldDirection(new THREE.Vector3());
        const depth = center.clone().sub(cam.position).dot(forward);
        center.copy(cam.position).addScaledVector(forward, depth);
        state.az = Math.atan2(-forward.x, -forward.z) * 180 / Math.PI;
        state.el = Math.asin(-forward.y) * 180 / Math.PI;
        span = pose.height / 2 * Math.min(1, aspect);
        pose = null;
      }
      state.az = ((state.az - dx * 0.45) % 360 + 360) % 360;
      state.el = Math.max(-89, Math.min(89, state.el + dy * 0.35));
      placeCam();
    }

    /* ---- управление камерой извне (sandbox-api.js) ---- */
    function setAzEl({ az, el, zoom, center: c, height } = {}) {
      pose = null;
      if (Number.isFinite(az)) state.az = ((az % 360) + 360) % 360;
      if (Number.isFinite(el)) state.el = Math.max(-89, Math.min(90, el));
      if (Number.isFinite(zoom)) state.zoom = Math.max(0.2, Math.min(12, zoom));
      if (Array.isArray(c) && c.length === 3 && c.every((n) => Number.isFinite(+n))) center.set(+c[0], +c[1], +c[2]);
      if (height > 0) span = height / 2;
      placeCam();
    }

    function setPose(p) {
      pose = validPose(p);
      if (!pose) throw new Error("Нужны position [x,y,z] и rpy [roll,pitch,yaw] из трёх чисел");
      placeCam();
    }

    function setGrid(mode) {
      const axisOf = { xz: 1, xy: 2, yz: 0 };
      if (mode === "none") gridVisible = false;
      else if (Object.hasOwn(axisOf, mode)) { gridVisible = true; state.axis = axisOf[mode]; }
      else throw new Error("grid: xz, xy, yz или none");
      orientGrid();
      if (grid) grid.visible = gridVisible;
      renderSoon();
    }

    function getCamera() {
      const e = new THREE.Euler().setFromQuaternion(cam.quaternion, "YXZ");
      const deg = (r) => Math.round((r * 180 / Math.PI) * 100) / 100;
      return {
        mode: pose ? "pose" : "orbit",
        az: state.az, el: state.el, zoom: state.zoom,
        center: center.toArray(),
        position: cam.position.toArray().map((n) => Math.round(n * 1000) / 1000),
        rpy: [deg(e.z), deg(e.x), deg(e.y)],
        height: Math.round(2 * (cam.top / cam.zoom) * 1000) / 1000,
        grid: gridVisible ? ["yz", "xz", "xy"][state.axis] : "none",
      };
    }

    function project(p) {
      const v = new THREE.Vector3(...p).project(cam);
      return [v.x, v.y];
    }

    return { draw, pickObject, pickOnGrid, resetView, setPreset, setZoom, pan, orbit, setPointPreview, pointAxisDelta,
      setAzEl, setPose, setGrid, getCamera,
      /* положение точки на экране в нормированных координатах: x вправо, y вверх, диапазон −1…1 */
      project };
  }

  return { createView, objectColor };
})();

if (typeof module !== "undefined") module.exports = EditorView;
