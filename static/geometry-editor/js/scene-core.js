/* Ядро сцены редактора: объекты, зависимости, пересчёт, undo/redo,
   импорт/экспорт и валидация. Без WebGL и DOM. */
"use strict";

const SceneCore = (() => {
  const Geometry =
    typeof require === "function" ? require("./geometry.js") : window.Geometry;
  const FORMAT_VERSION = 2;

  const KIND_LABEL = {
    point: "Точка", segment: "Отрезок", line: "Прямая", plane: "Плоскость",
    projOrtho: "Проекция (ортогональная)", projParallel: "Проекция (параллельная)",
    projSegment: "Проекция отрезка", linePlane: "Пересечение прямой и плоскости",
    planePlane: "Линия пересечения плоскостей",
    planeLineParallel: "Плоскость ∥ прямой", midpoint: "Середина отрезка", lineParallel: "Прямая ∥ прямой",
  };

  function emptyScene() {
    return { version: FORMAT_VERSION, objects: [], nextId: 1 };
  }

  function byId(scene, id) {
    return scene.objects.find((o) => o.id === id) || null;
  }

  function dependentsOf(scene, id) {
    /* все объекты, прямо или косвенно зависящие от данного */
    const result = new Set();
    let grew = true;
    while (grew) {
      grew = false;
      for (const o of scene.objects) {
        if (result.has(o.id)) continue;
        const inputs = (o.inputs || []).filter(Boolean);
        if (inputs.includes(id) || inputs.some((x) => result.has(x))) {
          result.add(o.id);
          grew = true;
        }
      }
    }
    return [...result];
  }

  function removeSet(scene, id) {
    /* удаляемый объект плюс все его зависимости */
    return [id, ...dependentsOf(scene, id)];
  }

  /* ---- валидация импорта ---- */

  /* сколько входов нужно каждому типу построения */
  const ARITY = {
    point: [0, 0], segment: [2, 2], line: [2, 2], plane: [3, 64],
    projOrtho: [2, 2], projParallel: [3, 3], projSegment: [2, 4],
    linePlane: [2, 2], planePlane: [2, 2], planeLineParallel: [2, 2], midpoint: [1, 1], lineParallel: [2, 2],
  };

  const validColor = color => color == null || (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color));

  function validateProject(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) return "Файл не содержит объекта проекта";
    if (!Array.isArray(data.objects)) return "В проекте нет списка objects";
    const ids = new Set();
    for (const o of data.objects) {
      if (!o || typeof o !== "object" || Array.isArray(o)) return "В objects есть запись, которая не является объектом";
      if (typeof o.id !== "string" || !o.id) return `У объекта нет строкового id: ${JSON.stringify(o.id)}`;
      if (ids.has(o.id)) return `Дубликат id: ${JSON.stringify(o.id)}`;
      ids.add(o.id);
    }
    for (const o of data.objects) {
      if (!Object.hasOwn(ARITY, o.kind)) return `Неизвестный тип построения: ${JSON.stringify(o.kind)} (id ${o.id})`;
      if (o.inputs !== undefined && !Array.isArray(o.inputs)) {
        return `Объект ${o.id}: поле inputs должно быть списком id, а сейчас ${JSON.stringify(o.inputs)}`;
      }
      const inputs = o.inputs || [];
      if (!inputs.every((x) => typeof x === "string")) return `Объект ${o.id}: в inputs должны быть строки-id`;
      const [lo, hi] = ARITY[o.kind];
      if (inputs.length < lo || inputs.length > hi) {
        return `Объект ${o.id} (${KIND_LABEL[o.kind]}): нужно входов ${lo === hi ? lo : `${lo}–${hi}`}, а указано ${inputs.length}`;
      }
      if (o.params !== undefined && (typeof o.params !== "object" || o.params === null || Array.isArray(o.params))) {
        return `Объект ${o.id}: params должен быть объектом`;
      }
      if (!validColor(o.params?.color)) return `Цвет объекта ${o.id} должен быть в формате #RRGGBB`;
      if (o.kind === "point" && !Geometry.finite(o.params && o.params.coords)) {
        return `Точка ${o.id}: нужны три числовые координаты, а сейчас ${JSON.stringify(o.params && o.params.coords)}`;
      }
      if (o.name !== undefined && o.name !== null && typeof o.name !== "string") return `Объект ${o.id}: name должен быть строкой`;
    }
    for (const o of data.objects) {
      for (const dep of o.inputs || []) {
        if (!ids.has(dep)) return `Объект ${o.id} ссылается на несуществующий ${JSON.stringify(dep)}`;
      }
    }
    /* цикл зависимостей */
    const state = new Map();
    const visit = (id) => {
      const s = state.get(id);
      if (s === 1) return true; /* в стеке — цикл */
      if (s === 2) return false;
      state.set(id, 1);
      const o = data.objects.find((x) => x.id === id);
      for (const dep of o.inputs || []) {
        if (data.objects.some((x) => x.id === dep) && visit(dep)) return true;
      }
      state.set(id, 2);
      return false;
    };
    for (const o of data.objects) {
      if (visit(o.id)) return `Цикл зависимостей через объект ${o.id}`;
    }
    return null;
  }

  function readSegmentStyle(params) {
    if (/^(dash|dashed|hidden|пунктир)$/i.test(params.hint || "")) {
      params.dashed = true;
      delete params.hint;
    }
  }

  function importProject(data) {
    let err;
    try { err = validateProject(data); }
    catch (e) { err = "Файл проекта повреждён: " + e.message; }
    if (err) return { ok: false, error: err };
    const objects = JSON.parse(JSON.stringify(data.objects)).map((o) => {
      const params = o.params || {};
      if (o.kind === "point") params.coords = params.coords.map(Number);
      if (o.kind === "segment") readSegmentStyle(params);
      return { ...o, inputs: o.inputs || [], params };
    });
    const numericIds = objects.map((o) => parseInt(String(o.id).replace(/^\D+/, ""), 10)).filter(Number.isFinite);
    const minNext = (numericIds.length ? Math.max(...numericIds) : 0) + 1;
    const nextId = Number.isInteger(data.nextId) && data.nextId >= minNext ? data.nextId : minNext;
    const scene = { version: FORMAT_VERSION, objects, nextId };
    if (data.meta && typeof data.meta === "object" && !Array.isArray(data.meta)) {
      scene.meta = JSON.parse(JSON.stringify(data.meta));
    }
    return { ok: true, scene };
  }

  /* Импорт старого stereo-формата: точки/рёбра/грани → готовые объекты.
     title, labels, camera и подсказки рёбер (третий элемент) хранятся в scene.meta
     и в params, чтобы экспорт вернул их без потерь. */
  function importLegacy(data) {
    if (!data || typeof data !== "object" || Array.isArray(data) || !data.points
      || typeof data.points !== "object" || Array.isArray(data.points)) {
      return { ok: false, error: "Файл не похож на stereo-сцену (нет объекта points)" };
    }
    const scene = emptyScene();
    const renames = Object.create(null);
    for (const [name, coords] of Object.entries(data.points)) {
      if (!Geometry.finite(coords)) {
        return { ok: false, error: `Точка ${name}: неверные координаты ${JSON.stringify(coords)}` };
      }
      renames[name] = `p${scene.nextId}`;
      scene.objects.push({
        id: `p${scene.nextId++}`, kind: "point", name,
        inputs: [], params: { coords: [+coords[0], +coords[1], +coords[2]] },
      });
    }
    if (data.edges !== undefined && !Array.isArray(data.edges)) return { ok: false, error: "edges должен быть списком" };
    if (data.faces !== undefined && !Array.isArray(data.faces)) return { ok: false, error: "faces должен быть списком" };
    const edgeKey = (a, b) => JSON.stringify([String(a), String(b)].sort());
    if (data.hidden !== undefined && !Array.isArray(data.hidden)) return { ok: false, error: "hidden должен быть списком рёбер" };
    const dashed = new Set();
    for (const pair of data.hidden || []) {
      if (!Array.isArray(pair) || pair.length < 2 || !(pair[0] in renames && pair[1] in renames)) {
        return { ok: false, error: "В hidden указано ребро с неизвестной точкой" };
      }
      dashed.add(edgeKey(pair[0], pair[1]));
    }
    for (const e of data.edges || []) {
      if (!Array.isArray(e) || e.length < 2 || !(e[0] in renames && e[1] in renames)) {
        return { ok: false, error: `Ребро ${JSON.stringify(e)} ссылается на несуществующую точку` };
      }
      const params = e.length > 2 ? { hint: String(e[2]) } : {};
      readSegmentStyle(params);
      if (dashed.has(edgeKey(e[0], e[1]))) params.dashed = true;
      scene.objects.push({
        id: `s${scene.nextId++}`, kind: "segment",
        inputs: [renames[e[0]], renames[e[1]]], params,
      });
    }
    for (const f of data.faces || []) {
      if (!Array.isArray(f) || f.length < 3 || !f.every((n) => n in renames)) {
        return { ok: false, error: `Грань ${JSON.stringify(f)} ссылается на несуществующую точку` };
      }
      scene.objects.push({
        id: `f${scene.nextId++}`, kind: "plane",
        inputs: f.map((n) => renames[n]), params: { face: true },
      });
    }
    const meta = {};
    if (typeof data.title === "string") meta.title = data.title;
    if (data.labels && typeof data.labels === "object" && !Array.isArray(data.labels)) {
      meta.labels = {};
      for (const [k, v] of Object.entries(data.labels)) {
        if (!(k in renames)) return { ok: false, error: `Подпись ${JSON.stringify(k)} относится к несуществующей точке` };
        meta.labels[k] = String(v);
      }
    }
    if (data.camera && typeof data.camera === "object" && Number.isFinite(+data.camera.az) && Number.isFinite(+data.camera.el)) {
      meta.camera = { az: +data.camera.az, el: +data.camera.el };
    }
    if (Object.keys(meta).length) scene.meta = meta;
    return { ok: true, scene, renames };
  }

  /* Экспорт сцены в блок ```stereo для конспекта.
     Точки — все точки сцены и вычисленные точки построений с меткой;
     рёбра — отрезки; грани — плоскости-грани. */
  function stereoData(scene) {
    const results = compute(scene);
    const meta = scene.meta || {};
    const points = Object.create(null);
    const keyOf = Object.create(null);
    const used = new Set();
    const uniqueKey = (base) => {
      let k = base, i = 2;
      while (used.has(k)) k = `${base}_${i++}`;
      used.add(k);
      return k;
    };
    const round = (n) => Math.round(n * 1e4) / 1e4 + 0;
    for (const o of scene.objects) {
      const r = results[o.id];
      const p = o.kind === "point" ? o.params.coords
        : (r && r.value && r.value.point ? r.value.point : null);
      if (!p) continue;
      const key = uniqueKey(o.name || o.id);
      points[key] = p.map(round);
      keyOf[o.id] = key;
    }
    const edges = [];
    const hidden = [];
    const faces = [];
    for (const o of scene.objects) {
      if (o.kind === "segment" && keyOf[o.inputs[0]] && keyOf[o.inputs[1]]) {
        const e = [keyOf[o.inputs[0]], keyOf[o.inputs[1]]];
        if (o.params?.dashed) hidden.push(e.slice());
        if (o.params && o.params.hint) e.push(o.params.hint);
        edges.push(e);
      } else if (o.kind === "projSegment" && results[o.id]?.value) {
        const {a, b, degenerate} = results[o.id].value;
        const start = uniqueKey((o.name || o.id) + "_A");
        points[start] = a.map(round);
        if (!degenerate) {
          const end = uniqueKey((o.name || o.id) + "_B");
          points[end] = b.map(round);
          edges.push([start, end]);
        }
      } else if ((o.kind === "line" || o.kind === "planePlane" || o.kind === "lineParallel") && results[o.id]?.value?.line) {
        const {point, dir} = results[o.id].value.line;
        const extent = Geometry.vscale(dir, 4 / Geometry.vlen(dir));
        const ends = [-1, 1].map(sign => {
          const key = uniqueKey((o.name || o.id) + (sign < 0 ? "_A" : "_B"));
          points[key] = Geometry.vadd(point, Geometry.vscale(extent, sign)).map(round);
          return key;
        });
        edges.push(ends);
      } else if (o.kind === "plane" && o.inputs.every((id) => keyOf[id])) {
        faces.push(o.inputs.map((id) => keyOf[id]));
      } else if (o.kind === "planeLineParallel" && results[o.id]?.value?.pts) {
        const corners = results[o.id].value.pts.map((p, i) => {
          const key = uniqueKey((o.name || o.id) + "_" + (i + 1));
          points[key] = p.map(round);
          return key;
        });
        faces.push(corners);
      }
    }
    const out = {};
    if (meta.title) out.title = meta.title;
    out.points = points;
    out.edges = edges;
    if (hidden.length) out.hidden = hidden;
    out.faces = faces;
    const labels = {};
    for (const [k, v] of Object.entries(meta.labels || {})) if (k in points) labels[k] = v;
    if (Object.keys(labels).length) out.labels = labels;
    if (meta.camera) out.camera = meta.camera;
    return out;
  }

  function exportStereo(scene) {
    return "```stereo\n" + JSON.stringify(stereoData(scene), null, 2) + "\n```\n";
  }

  /* Разбор текста файла импорта: блок ```stereo, проект редактора или старый JSON.
     Никогда не бросает исключение: всегда {ok, scene, format} или {ok:false, error}. */
  function parseImportText(text) {
    if (typeof text !== "string") return { ok: false, error: "Файл не прочитан как текст" };
    const src = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
    if (!src) return { ok: false, error: "Файл пустой" };
    let jsonText = src;
    let fenced = false;
    if (!src.startsWith("{") && src.includes("```")) {
      const blocks = [...src.matchAll(/```stereo[^\n]*\n([\s\S]*?)\n?```/gi)];
      if (blocks.length === 0) return { ok: false, error: "В файле есть ``` но нет блока ```stereo" };
      if (blocks.length > 1) return { ok: false, error: `В файле ${blocks.length} блока \`\`\`stereo — оставь один чертёж` };
      jsonText = blocks[0][1];
      fenced = true;
    }
    let data;
    try {
      data = JSON.parse(jsonText);
    } catch (e) {
      return { ok: false, error: `Файл не является корректным JSON${fenced ? " (внутри блока ```stereo)" : ""}: ${e.message}` };
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { ok: false, error: "Ожидался объект JSON (проект редактора или stereo-сцена)" };
    }
    if (!fenced && Array.isArray(data.objects)) {
      const r = importProject(data);
      return r.ok ? { ...r, format: "project" } : { ok: false, error: `Проект не загружен: ${r.error}` };
    }
    if (data.points !== undefined) {
      const r = importLegacy(data);
      return r.ok ? { ...r, format: fenced ? "stereo" : "legacy" } : { ok: false, error: `Stereo-сцена не загружена: ${r.error}` };
    }
    if (data.objects !== undefined) {
      return { ok: false, error: "Проект не загружен: objects должен быть списком" };
    }
    return { ok: false, error: "Неизвестный формат: нет ни objects (проект), ни points (stereo)" };
  }

  /* Замена сцены целиком (импорт, пример) с правильной записью в историю:
     текущая сцена уходит в undo, новая становится текущей. */
  function replaceWithHistory(history, current, next) {
    history.reset(current);
    history.push(next);
    return JSON.parse(JSON.stringify(next));
  }

  /* ---- пересчёт построений ---- */

  /* Порядок пересчёта: каждый объект после своих входов (топологическая сортировка).
     Объекты, участвующие в цикле или ссылающиеся на отсутствующие, идут в конце. */
  function topoOrder(objects) {
    const byKey = new Map(objects.map((o) => [o.id, o]));
    const state = new Map();
    const out = [];
    const visit = (o) => {
      const s = state.get(o.id);
      if (s === 2 || s === 1) return;
      state.set(o.id, 1);
      for (const dep of Array.isArray(o.inputs) ? o.inputs : []) {
        const d = byKey.get(dep);
        if (d) visit(d);
      }
      state.set(o.id, 2);
      out.push(o);
    };
    for (const o of objects) visit(o);
    return out;
  }

  function compute(scene) {
    /* возвращает {id: {value, error}} для всех построений */
    const results = Object.create(null);
    const pointOf = (id) => {
      const o = byId(scene, id);
      if (!o) return null;
      if (o.kind === "point") return o.params.coords;
      const r = results[o.id];
      return r && r.value && r.value.point ? r.value.point : null;
    };
    const planeOf = (id) => {
      const o = byId(scene, id);
      if (!o) return null;
      const r = results[o.id];
      return r && r.value && r.value.plane ? r.value.plane : null;
    };
    const lineOf = (id) => {
      const o = byId(scene, id);
      if (!o) return null;
      const r = results[o.id];
      return r && r.value && r.value.line ? r.value.line : null;
    };

    for (const o of topoOrder(scene.objects)) {
      try {
        switch (o.kind) {
          case "point":
            results[o.id] = { value: { point: o.params.coords } };
            break;
          case "segment":
          case "line": {
            const a = pointOf(o.inputs[0]), b = pointOf(o.inputs[1]);
            if (!a || !b) { results[o.id] = { error: "Нет исходных точек" }; break; }
            const line = Geometry.lineFrom2(a, b);
            if (!line) { results[o.id] = { error: "Точки совпадают" }; break; }
            results[o.id] = { value: { line, a, b } };
            break;
          }
          case "plane": {
            const pts = o.inputs.map(pointOf);
            if (pts.some((p) => !p)) { results[o.id] = { error: "Нет исходных точек" }; break; }
            const plane = Geometry.planeFrom3(pts[0], pts[1], pts[2]);
            if (!plane) { results[o.id] = { error: "Точки коллинеарны" }; break; }
            results[o.id] = { value: { plane, pts } };
            break;
          }
          case "midpoint": {
            const source = byId(scene, o.inputs[0]);
            const value = results[o.inputs[0]]?.value;
            if (!["segment", "projSegment"].includes(source?.kind) || !value?.a || !value?.b) {
              results[o.id] = { error: "Для середины нужен отрезок" }; break;
            }
            results[o.id] = { value: { point: Geometry.vadd(Geometry.vscale(value.a, .5), Geometry.vscale(value.b, .5)) } };
            break;
          }
          case "lineParallel": {
            const point = pointOf(o.inputs[0]), source = lineOf(o.inputs[1]);
            if (!point || !source) { results[o.id] = { error: "Нужны точка и прямая направления" }; break; }
            results[o.id] = { value: { line: { point, dir: source.dir } } };
            break;
          }
          case "planeLineParallel": {
            const first = lineOf(o.inputs[0]), parallel = lineOf(o.inputs[1]);
            if (!first || !parallel) { results[o.id] = { error: "Нужны две построенные прямые или отрезка" }; break; }
            const built = Geometry.planeThroughLineParallel(first, parallel);
            if (!built.ok) { results[o.id] = { error: built.reason }; break; }

            // Границы для отрисовки. Сама плоскость задана точкой и нормалью.
            const {a, b} = results[o.inputs[0]].value;
            const unit = Geometry.vscale(first.dir, 1 / Geometry.vlen(first.dir));
            const left = a || Geometry.vsub(first.point, unit);
            const right = b || Geometry.vadd(first.point, unit);
            const halfWidth = Geometry.vdist(left, right) * .5;
            const side = Geometry.vscale(Geometry.vcross(built.plane.normal, unit), halfWidth);
            const pts = [
              Geometry.vsub(left, side), Geometry.vsub(right, side),
              Geometry.vadd(right, side), Geometry.vadd(left, side),
            ];
            results[o.id] = { value: { plane: built.plane, pts } };
            break;
          }
          case "projOrtho": {
            const p = pointOf(o.inputs[0]), pl = planeOf(o.inputs[1]);
            if (!p || !pl) { results[o.id] = { error: "Нет точки или плоскости" }; break; }
            results[o.id] = { value: { point: Geometry.projectOrtho(p, pl) } };
            break;
          }
          case "projParallel": {
            const p = pointOf(o.inputs[0]), pl = planeOf(o.inputs[1]);
            const l = lineOf(o.inputs[2]);
            if (!p || !pl || !l) { results[o.id] = { error: "Нет точки, плоскости или направления" }; break; }
            const res = Geometry.projectParallel(p, pl, l.dir);
            results[o.id] = res.ok
              ? { value: { point: res.point } }
              : { error: res.reason };
            break;
          }
          case "projSegment": {
            const segment = byId(scene, o.inputs[0]);
            const usesSegment = segment?.kind === "segment";
            const endpoints = usesSegment ? segment.inputs : o.inputs;
            const a = pointOf(endpoints[0]), b = pointOf(endpoints[1]);
            const planeIndex = usesSegment ? 1 : 2;
            const pl = planeOf(o.inputs[planeIndex]);
            if (!a || !b || !pl) { results[o.id] = { error: "Нет точек или плоскости" }; break; }
            const mode = o.params.mode || "ortho";
            const dir = mode === "parallel" ? lineOf(o.inputs[planeIndex + 1]) : null;
            if (mode === "parallel" && !dir) { results[o.id] = { error: "Нет направления" }; break; }
            const f = (pt) => (mode === "parallel"
              ? Geometry.projectParallel(pt, pl, dir.dir) : { ok: true, point: Geometry.projectOrtho(pt, pl) });
            const ra = f(a), rb = f(b);
            if (!ra.ok) { results[o.id] = { error: ra.reason }; break; }
            if (!rb.ok) { results[o.id] = { error: rb.reason }; break; }
            const degenerate = Geometry.veq(ra.point, rb.point);
            results[o.id] = { value: { a: ra.point, b: rb.point, degenerate } };
            break;
          }
          case "linePlane": {
            const l = lineOf(o.inputs[0]), pl = planeOf(o.inputs[1]);
            if (!l || !pl) { results[o.id] = { error: "Нет прямой или плоскости" }; break; }
            const res = Geometry.linePlaneIntersect(l, pl);
            results[o.id] = res.ok
              ? { value: { point: res.point } }
              : { error: res.reason };
            break;
          }
          case "planePlane": {
            const pl1 = planeOf(o.inputs[0]), pl2 = planeOf(o.inputs[1]);
            if (!pl1 || !pl2) { results[o.id] = { error: "Не хватает плоскостей" }; break; }
            const res = Geometry.planePlaneIntersect(pl1, pl2);
            results[o.id] = res.ok
              ? { value: { line: { point: res.point, dir: res.dir } } }
              : { error: res.reason };
            break;
          }
          default:
            results[o.id] = { error: `Неизвестный тип: ${o.kind}` };
        }
      } catch (e) {
        results[o.id] = { error: "Ошибка вычисления" };
      }
      if (results[o.id].value) {
        const v = results[o.id].value;
        for (const key of ["point", "a", "b"]) {
          if (v[key] && !Geometry.finite(v[key])) {
            results[o.id] = { error: "Координаты ушли из сцены" };
          }
        }
      }
    }
    return results;
  }

  /* ---- undo/redo через стек полных снимков (сцены небольшие) ---- */

  function makeHistory(scene) {
    let present = JSON.stringify(scene);
    const undoStack = [];
    const redoStack = [];
    return {
      push(nextScene) {
        const next = JSON.stringify(nextScene);
        if (next === present) return;
        undoStack.push(present);
        if (undoStack.length > 100) undoStack.shift();
        redoStack.length = 0;
        present = next;
      },
      undo(current) {
        if (!undoStack.length) return null;
        redoStack.push(JSON.stringify(current));
        present = undoStack.pop();
        return JSON.parse(present);
      },
      redo(current) {
        if (!redoStack.length) return null;
        undoStack.push(JSON.stringify(current));
        present = redoStack.pop();
        return JSON.parse(present);
      },
      canUndo: () => undoStack.length > 0,
      canRedo: () => redoStack.length > 0,
      reset(current) { present = JSON.stringify(current); },
    };
  }

  return {
    validColor,
    FORMAT_VERSION, KIND_LABEL, emptyScene, byId, dependentsOf, removeSet,
    validateProject, importProject, importLegacy, compute, makeHistory,
    topoOrder, stereoData, exportStereo, parseImportText, replaceWithHistory,
  };
})();

if (typeof module !== "undefined") module.exports = SceneCore;
