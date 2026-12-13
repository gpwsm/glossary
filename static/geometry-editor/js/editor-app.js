/* Контроллер редактора: состояние, инструменты, undo/redo, импорт/экспорт, автосохранение. */
"use strict";

/* global Geometry, SceneCore, EditorView */

(() => {
  const $ = (s) => document.querySelector(s);

  let scene = SceneCore.emptyScene();
  let results = {};
  let selectedId = null;
  let tool = "select";
  let history;
  let draft = {}; /* черновик текущего инструмента: выбранные входы */
  let placement = null;

  window.StyleMenu.mount($("#style-host"));
  const viewport = $("#viewport");
  const projectMenu = $("#project-menu");
  const siteMenu = $(".site-header__menu");
  const pointForm = $("#point-form");
  const applyPoint = $("#apply-point");
  const movePoint = $("#move-point");
  const cameraPreset = $("#camera-view");
  const panButton = $("#pan-view");
  const fields = ["x", "y", "z"].map(axis => pointForm.elements.namedItem(axis));
  let view;
  try {
    view = EditorView.createView(viewport);
  } catch (error) {
    const notice = document.createElement("p");
    notice.className = "scene-error";
    notice.textContent = "Не удалось открыть 3D-сцену. Проверь поддержку WebGL в браузере.";
    viewport.append(notice);
    document.querySelectorAll("[data-camera-control]").forEach(control => {
      control.disabled = true;
    });
  }

  /* ---------- уведомления и подсказки ---------- */
  function toast(msg, bad) {
    const el = $("#status");
    el.textContent = msg;
    el.classList.toggle("error", !!bad);
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.textContent = ""; }, 4000);
  }

  function toolHint() {
    const hints = {
      select: "Нажми на отрезок, чтобы увидеть длину. Потяни сцену, чтобы повернуть её.",
      point: "Коснись сетки, задай координаты точки и нажми «Поставить».",
    };
    return hints[tool] || "";
  }

  /* ---------- мутации с историей ---------- */
  function mutate(fn) {
    const copy = JSON.parse(JSON.stringify(scene));
    const res = fn(copy);
    if (res === false) return;
    history.push(copy);
    scene = copy;
    recompute();
  }

  function recompute() {
    draft = {};
    clearPoint();
    if (selectedId && !SceneCore.byId(scene, selectedId)) selectedId = null;
    results = SceneCore.compute(scene);
    saveLocal();
    renderAll();
  }

  function renderAll() {
    const definitions = Array.isArray(scene.meta?.calculations) ? scene.meta.calculations : [];
    const measurements = SceneCalculations.compute(definitions, scene.objects, results);
    const selected = tool === "select" && SceneCore.byId(scene, selectedId);
    const visible = selected && !selected.hidden ? measurementsFor(selected, definitions, measurements) : [];
    window.SandboxCalculationLabels.render(measurements, scene.meta?.solution, selected?.id ?? null, visible);
    drawScene();
    renderList();
    renderProperties();
    $("#undo").disabled = !history.canUndo();
    $("#redo").disabled = !history.canRedo();
    $("#clear").disabled = !scene.objects.length;
    $("#hint").textContent = steps[tool] ? stepHint() : toolHint();
    viewport.dataset.tool = tool;
    renderPointControls();
    document.querySelectorAll("button[data-tool]").forEach((b) => {
      const active = b.dataset.tool === tool;
      b.classList.toggle("active", active);
      b.setAttribute("aria-pressed", String(active));
    });
  }

  function measurementsFor(object, definitions, measurements) {
    const refsById = new Map(definitions.filter(Boolean).map(item => [item.id, item.refs || []]));
    const visible = measurements.filter(item => {
      const refs = refsById.get(item.id);
      if (!refs?.length) return false;
      if (refs.length === 1) return refs[0] === object.id;
      if (item.op === "angle" && refs.length === 3) return refs[1] === object.id;
      if (item.op === "distance" && object.kind === "segment") {
        return refs.length === 2 && object.inputs.every(id => refs.includes(id));
      }
      if (item.op === "area" && object.kind === "plane") {
        return refs.length === object.inputs.length && object.inputs.every(id => refs.includes(id));
      }
      return refs[0] === object.id;
    });
    if (["segment", "projSegment"].includes(object.kind) && results[object.id]?.value &&
        !visible.some(item => !item.error && (item.op === "length" || item.op === "distance"))) {
      const ends = object.inputs.map(id => SceneCore.byId(scene, id));
      const label = object.name || (object.kind === "segment" ? ends.map(end => end?.name || end?.id || "").join("–") : "Длина");
      const [length] = SceneCalculations.compute(
        [{id: "selected_length", label, op: "length", refs: [object.id]}], scene.objects, results
      );
      if (!length.error) visible.unshift({...length, id: "$length"});
    }
    return visible;
  }

  function drawScene() {
    view?.draw({ objects: scene.objects, results, selectedId, labels: scene.meta?.labels || {} });
  }

  function resetView() {
    if (!view) return;
    const points = Object.values(results).flatMap(({ value }) =>
      [value?.point, value?.a, value?.b, ...(value?.pts || [])].filter(Boolean)
    );
    if (placement) points.push(placement.coords);
    view.resetView(points, scene.meta?.camera);
    cameraPreset.value = scene.meta?.camera ? "free" : "oblique";
  }

  function setPoint(coords, updateFields = true, id = placement?.id) {
    placement = { coords, id };
    if (updateFields) fields.forEach((field, index) => { field.value = coords[index]; });
    view?.setPointPreview(coords);
  }

  function clearPoint() {
    placement = null;
    fields.forEach(field => { field.value = "0"; });
    view?.setPointPreview(null);
  }

  function renderPointControls() {
    const editing = !!placement?.id;
    pointForm.hidden = tool !== "point" && !editing;
    movePoint.hidden = tool !== "select" || editing || SceneCore.byId(scene, selectedId)?.kind !== "point";
    applyPoint.textContent = editing ? "Применить" : "Поставить";
    $("#cancel-point").setAttribute("aria-label", editing ? "Отменить перемещение" : "Отменить установку точки");
    $("#point-help").textContent = !view ? "Введи три координаты точки." : editing
      ? "Перетащи цветную метку или измени координаты."
      : "Коснись сетки, затем потяни цветную метку или введи координаты.";
  }

  const readCoords = () => fields.map(field => field.valueAsNumber);
  pointForm.addEventListener("input", () => {
    const coords = readCoords();
    if (coords.every(Number.isFinite)) setPoint(coords, false);
  });
  pointForm.addEventListener("submit", ev => {
    ev.preventDefault();
    const coords = readCoords();
    if (!coords.every(Number.isFinite)) return;
    const id = placement?.id;
    if (id) {
      mutate(s => { SceneCore.byId(s, id).params.coords = coords; });
      movePoint.focus({ preventScroll: true });
    } else {
      pushObject("point", [], { coords }, autoName("M"));
    }
    toast(id ? "Точка перемещена" : "Точка добавлена");
  });

  // A tap directly after dragging a handle can lose its synthesized click on touch screens.
  let applyTouch = null;
  let appliedAt = -Infinity;
  applyPoint.addEventListener("pointerdown", ev => {
    appliedAt = -Infinity;
    applyTouch = ev.isPrimary && ev.pointerType === "touch" ? ev : null;
  });
  applyPoint.addEventListener("pointercancel", () => { applyTouch = null; });
  applyPoint.addEventListener("pointerup", ev => {
    const start = applyTouch;
    applyTouch = null;
    if (start?.pointerId !== ev.pointerId || distance(start, ev) > 12) return;
    if (!applyPoint.contains(document.elementFromPoint(ev.clientX, ev.clientY))) return;
    appliedAt = performance.now();
    pointForm.requestSubmit(applyPoint);
  });
  applyPoint.addEventListener("click", ev => {
    if (ev.detail > 0 && performance.now() - appliedAt < 700) ev.preventDefault();
  });

  $("#cancel-point").addEventListener("click", cancelPoint);
  movePoint.addEventListener("click", () => {
    const point = SceneCore.byId(scene, selectedId);
    setPoint(point.params.coords.slice(), true, point.id);
    renderPointControls();
    viewport.focus({ preventScroll: true });
  });

  function cancelPoint() {
    const editing = !!placement?.id;
    clearPoint();
    tool = "select";
    renderAll();
    (editing ? movePoint : $('[data-tool="select"]')).focus({ preventScroll: true });
  }

  function deleteObject(id) {
    const ids = SceneCore.removeSet(scene, id);
    const names = ids.map(key => SceneCore.byId(scene, key)?.name || key);
    if (ids.length > 1 && !confirm("Удалить связанные объекты вместе? " + names.join(", "))) return;
    mutate(s => { s.objects = s.objects.filter(o => !ids.includes(o.id)); });
    toast("Удалено объектов: " + ids.length);
  }

  /* ---------- список объектов ---------- */
  function renderList() {
    const ul = $("#objects");
    const focused = ul.contains(document.activeElement) ? document.activeElement : null;
    ul.replaceChildren();
    for (const o of scene.objects) {
      const li = document.createElement("li");
      li.className = "obj" + (o.id === selectedId ? " selected" : "");
      li.classList.toggle("pending", !!draft.first?.includes(o.id));
      const r = results[o.id];
      const name = o.name || SceneCore.KIND_LABEL[o.kind];
      const choose = document.createElement("button");
      choose.type = "button";
      choose.className = "obj-select";
      choose.dataset.id = o.id;
      choose.setAttribute("aria-pressed", String(o.id === selectedId));
      const title = document.createElement("span");
      title.className = "obj-name";
      title.textContent = (r && r.error ? "⚠ " : "") + name;
      const kind = document.createElement("span");
      kind.className = "obj-kind";
      kind.textContent = SceneCore.KIND_LABEL[o.kind];
      const del = document.createElement("button");
      del.className = "obj-del";
      del.type = "button";
      del.dataset.id = o.id;
      del.textContent = "×";
      del.setAttribute("aria-label", "Удалить " + name);
      del.addEventListener("click", (ev) => {
        ev.stopPropagation();
        deleteObject(o.id);
      });
      if (SceneCore.validColor(o.params?.color) && o.params.color) {
        const swatch = document.createElement("span");
        swatch.className = "object-swatch";
        swatch.style.backgroundColor = o.params.color;
        swatch.setAttribute("aria-hidden", "true");
        choose.append(swatch);
      }
      choose.append(title, kind);
      li.append(choose, del);
      choose.addEventListener("click", () => {
        if (placement?.id && placement.id !== o.id) clearPoint();
        if (steps[tool]) acceptInput(o);
        else selectedId = o.id;
        renderAll();
      });
      ul.appendChild(li);
      if (focused?.dataset.id === o.id) {
        const next = focused.className === choose.className ? choose : del;
        next.focus({ preventScroll: true });
      }
    }
    if (!scene.objects.length) {
      const li = document.createElement("li");
      li.className = "empty";
      li.textContent = "Сцена пуста — выбери инструмент и строй.";
      ul.appendChild(li);
    }
  }

  /* ---------- свойства выбранного ---------- */
  function renderProperties() {
    const box = $("#properties");
    box.innerHTML = "";
    const o = selectedId && SceneCore.byId(scene, selectedId);
    if (!o) {
      box.textContent = "Ничего не выбрано.";
      return;
    }
    const toggle = document.createElement("button");
    toggle.className = "btn";
    toggle.textContent = o.hidden ? "Показать объект" : "Скрыть объект";
    toggle.onclick = () => mutate(s => { SceneCore.byId(s, o.id).hidden = !o.hidden; });
    box.appendChild(toggle);
    const head = document.createElement("div");
    head.className = "prop-head";
    head.textContent = `${SceneCore.KIND_LABEL[o.kind]} · ${o.id}`;
    box.appendChild(head);

    const plane = results[o.id]?.value?.plane;
    if (view && o.kind === "planeLineParallel" && plane) {
      const direction = results[o.inputs[1]].value.line.dir;
      const edgeView = document.createElement("button");
      edgeView.type = "button";
      edgeView.className = "btn";
      edgeView.textContent = "Проверить параллельность";
      edgeView.title = "Повернуть плоскость с ребра, чтобы сравнить её с параллельной прямой";
      edgeView.onclick = () => {
        // Камера смотрит вдоль плоскости поперёк прямой, поэтому обе линии видны целиком.
        const cross = Geometry.vcross(plane.normal, direction);
        const [x, y, z] = Geometry.vscale(cross, 1 / Geometry.vlen(cross));
        const old = view.getCamera();
        const aspectScale = Math.min(1, viewport.clientWidth / viewport.clientHeight);
        view.setAzEl({
          az: Math.atan2(x, z) * 180 / Math.PI,
          el: Math.asin(Math.min(1, Math.max(-1, y))) * 180 / Math.PI,
          zoom: 1, height: old.height * aspectScale,
        });
        cameraPreset.value = "free";
        viewport.scrollIntoView({ block: "nearest" });
        toast("Плоскость видна с ребра. Заданная прямая идёт параллельно тому же краю.");
      };
      box.appendChild(edgeView);
    }

    const colorRow = document.createElement("div");
    colorRow.className = "prop-row object-color";
    const colorLabel = document.createElement("label");
    colorLabel.textContent = "Цвет объекта";
    const color = document.createElement("input");
    color.type = "color";
    color.value = "#" + EditorView.objectColor(o).toString(16).padStart(6, "0");
    color.addEventListener("change", () => {
      mutate(s => { SceneCore.byId(s, o.id).params.color = color.value; });
    });
    colorLabel.append(" ", color);
    const resetColor = document.createElement("button");
    resetColor.type = "button";
    resetColor.className = "btn";
    resetColor.textContent = "Сбросить";
    resetColor.disabled = !o.params?.color;
    resetColor.onclick = () => mutate(s => { delete SceneCore.byId(s, o.id).params.color; });
    colorRow.append(colorLabel, resetColor);
    box.appendChild(colorRow);

    if (o.kind === "segment") {
      const label = document.createElement("label");
      label.className = "prop-row";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = !!o.params.dashed;
      checkbox.addEventListener("change", () => {
        mutate(s => { SceneCore.byId(s, o.id).params.dashed = checkbox.checked; });
      });
      label.append(checkbox, "Пунктир");
      box.appendChild(label);
    }

    /* имя/метка */
    if (o.kind === "point" || results[o.id] && results[o.id].value && results[o.id].value.point) {
      const row = document.createElement("div");
      row.className = "prop-row";
      const lab = document.createElement("label");
      lab.textContent = "Метка:";
      const inp = document.createElement("input");
      inp.type = "text";
      inp.id = "object-label";
      lab.htmlFor = inp.id;
      inp.maxLength = 12;
      inp.value = o.name || "";
      inp.placeholder = "без метки";
      inp.addEventListener("change", () => {
        mutate((s) => { SceneCore.byId(s, o.id).name = inp.value.trim(); });
      });
      row.append(lab, inp);
      box.appendChild(row);
    }

    /* координаты точки */
    const p = o.kind === "point" ? o.params.coords
      : results[o.id] && results[o.id].value && results[o.id].value.point;
    if (p && o.kind === "point") {
      const row = document.createElement("div");
      row.className = "prop-row coords";
      ["x", "y", "z"].forEach((ax, i) => {
        const inp = document.createElement("input");
        inp.type = "number";
        inp.step = "0.1";
        inp.value = String(+p[i].toFixed(3));
        inp.addEventListener("change", () => {
          const v = parseFloat(inp.value);
          if (!Number.isFinite(v)) {
            inp.value = String(+p[i].toFixed(3));
            toast("Нужно число", true);
            return;
          }
          mutate((s) => { SceneCore.byId(s, o.id).params.coords[i] = v; });
        });
        const label = document.createElement("label");
        label.append(ax, inp);
        row.append(label);
      });
      box.appendChild(row);
    } else if (p) {
      const row = document.createElement("div");
      row.className = "prop-row";
      row.textContent = `Точка: (${p.map((n) => +n.toFixed(3)).join("; ")})`;
      box.appendChild(row);
    }

    /* входы */
    if (o.inputs && o.inputs.length) {
      const row = document.createElement("div");
      row.className = "prop-row";
      const names = o.inputs.map((id) => {
        const src = SceneCore.byId(scene, id);
        return src ? (src.name || src.id) : "—";
      });
      row.textContent = `Входы: ${names.join(", ")}`;
      box.appendChild(row);
    }

    /* ошибка */
    if (results[o.id] && results[o.id].error) {
      const row = document.createElement("div");
      row.className = "prop-error";
      row.textContent = results[o.id].error;
      box.appendChild(row);
    }

    /* удаление */
    const del = document.createElement("button");
    del.className = "btn danger";
    del.textContent = "Удалить объект";
    del.addEventListener("click", () => {
      deleteObject(o.id);
    });
    box.appendChild(del);
  }

  /* ---------- инструменты: обработка клика по сцене ---------- */
  const pointers = new Map();
  const distance = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  let didGesture = false;
  let axisDrag = null;
  let panning = false;
  let pointerPans = false;
  viewport.addEventListener("pointerdown", (ev) => {
    if (ev.target.closest(".scene-calculations, .calculation-details")) return;
    if (!view || ![0, 1, 2].includes(ev.button) || pointers.size >= 2 || axisDrag) return;
    if (pointers.size === 0) {
      pointerPans = panning || ev.button !== 0 || ev.shiftKey;
      const axis = ev.target.closest(".point-handle")?.dataset.axis;
      if (axis && placement) {
        axisDrag = { axis, coords: placement.coords.slice(), origin: ev };
      }
    }
    didGesture = pointers.size > 0 || !!axisDrag || ev.button !== 0;
    viewport.focus({ preventScroll: true });
    pointers.set(ev.pointerId, ev);
    viewport.setPointerCapture(ev.pointerId);
  });
  viewport.addEventListener("pointermove", (ev) => {
    const previous = pointers.get(ev.pointerId);
    if (!previous) return;
    if (axisDrag && placement) {
      const { axis, coords, origin } = axisDrag;
      const next = coords.slice();
      const index = "xyz".indexOf(axis);
      const delta = view.pointAxisDelta(axis, ev.clientX - origin.clientX, ev.clientY - origin.clientY);
      next[index] = roundCoord(coords[index] + delta);
      setPoint(next);
      return;
    }
    const dx = ev.clientX - previous.clientX;
    const dy = ev.clientY - previous.clientY;
    if (pointers.size === 2) {
      const other = Array.from(pointers.values()).find(pointer => pointer.pointerId !== ev.pointerId);
      const before = distance(previous, other);
      const after = distance(ev, other);
      view.pan(dx / 2, dy / 2);
      if (before > 0 && after > 0) {
        view.setZoom(after / before, (ev.clientX + other.clientX) / 2, (ev.clientY + other.clientY) / 2);
      }
    } else {
      if (!didGesture && distance(ev, previous) <= 4) return;
      didGesture = true;
      if (pointerPans || ev.shiftKey) view.pan(dx, dy);
      else {
        view.orbit(dx, dy);
        if (cameraPreset.value !== "free") cameraPreset.value = "free";
      }
    }
    pointers.set(ev.pointerId, ev);
  });
  viewport.addEventListener("pointerup", (ev) => {
    if (axisDrag?.origin.pointerId === ev.pointerId) axisDrag = null;
    if (!pointers.delete(ev.pointerId) || didGesture) return;
    if (tool === "select" && !placement) {
      selectedId = view.pickObject(ev.clientX, ev.clientY);
      renderAll();
      return;
    }
    handleClick(ev.clientX, ev.clientY);
  });
  viewport.addEventListener("lostpointercapture", (ev) => {
    if (axisDrag?.origin.pointerId === ev.pointerId) {
      if (placement) setPoint(axisDrag.coords);
      axisDrag = null;
    }
    pointers.delete(ev.pointerId);
  });
  viewport.addEventListener("contextmenu", (ev) => { if (view) ev.preventDefault(); });
  viewport.addEventListener("wheel", (ev) => {
    if (!view || !ev.deltaY || ev.ctrlKey || ev.metaKey) return;
    ev.preventDefault();
    view.setZoom(ev.deltaY < 0 ? 1.1 : 1 / 1.1, ev.clientX, ev.clientY);
  }, { passive: false });

  function roundCoord(value) { return Math.round(value * 100) / 100; }

  function autoName(prefix) {
    let i = 1;
    const names = new Set(scene.objects.map((o) => o.name).filter(Boolean));
    while (names.has(prefix + i)) i += 1;
    return prefix + i;
  }

  function pushObject(kind, inputs, params, name) {
    selectedId = `${kind[0]}${scene.nextId}`;
    mutate((s) => {
      s.objects.push({
        id: selectedId,
        kind, inputs, params: params || {},
        name: name || null,
      });
      s.nextId += 1;
    });
  }

  function handleClick(x, y) {
    if (tool === "point" || placement?.id) {
      const point = view.pickOnGrid(x, y, placement?.coords || [0, 0, 0]);
      if (!point) { toast("Поверни камеру или выбери другой вид, чтобы сетка была видна.", true); return; }
      setPoint(point);
      return;
    }

    const id = view.pickObject(x, y, id => matches(id, expected()));
    if (id) acceptInput(SceneCore.byId(scene, id));
    else toast(stepHint(), true);
    renderAll();
  }

  const steps = {
    segment: ["point", "point"], line: ["point", "point"],
    plane3: ["point", "point", "point"],
    planeLineParallel: ["line", "line"], midpoint: ["segment"], lineParallel: ["point", "line"],
    projOrtho: ["point", "plane"], projParallel: ["point", "plane", "line"],
    projSegOrtho: ["segment", "plane"], projSegParallel: ["segment", "plane", "line"],
    linePlane: ["line", "plane"], planePlane: ["plane", "plane"],
  };
  const nouns = { point: "точку", line: "прямую направления", segment: "отрезок", plane: "плоскость" };
  function expected() { return steps[tool]?.[draft.first?.length || 0]; }
  function stepHint() {
    if (tool === "planeLineParallel") {
      return draft.first?.length
        ? "Шаг 2 из 2. Выбери прямую или отрезок, параллельно которому провести плоскость."
        : "Шаг 1 из 2. Выбери прямую или отрезок, через который провести плоскость.";
    }
    return `Шаг ${(draft.first?.length || 0) + 1} из ${steps[tool].length}. Выбери ${tool === "linePlane" && expected() === "line" ? "прямую" : nouns[expected()]} на сцене или в списке.`;
  }
  function matches(id, type) {
    if (type === "segment") return ["segment", ...(tool === "midpoint" ? ["projSegment"] : [])].includes(SceneCore.byId(scene, id)?.kind) && !!results[id]?.value;
    return !!results[id]?.value?.[type];
  }
  function acceptInput(o) {
    if (!matches(o.id, expected())) { toast(stepHint(), true); return; }
    const ids = draft.first ||= [];
    if (ids.includes(o.id)) { toast("Этот объект уже выбран", true); return; }
    selectedId = o.id;
    ids.push(o.id);
    if (ids.length < steps[tool].length) { toast(stepHint()); return; }
    draft = {};
    let inputs = ids, kind = tool, params = {};
    if (tool === "projSegOrtho" || tool === "projSegParallel") {
      kind = "projSegment";
      params = { mode: tool === "projSegParallel" ? "parallel" : "ortho" };

    } else if (tool === "plane3") kind = "plane";
    const names = {plane:"α", planeLineParallel:"α", midpoint:"M", lineParallel:"l", projSegment:"s", projOrtho:"P", projParallel:"P", linePlane:"K", segment:"s", line:"l", planePlane:"l"};
    pushObject(kind, inputs, params, autoName(names[kind]));
    const result = results[selectedId];
    toast(result.error || (result.value?.degenerate ? "Проекция отрезка — точка" : "Построение готово"), !!result.error);
  }

  /* ---------- панель инструментов ---------- */
  document.querySelectorAll("button[data-tool]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (tool === "point" && btn.dataset.tool === tool) return;
      tool = btn.dataset.tool;
      draft = {};
      clearPoint();
      renderAll();
    });
  });

  $("#undo").addEventListener("click", () => {
    const prev = history.undo(scene);
    if (prev) { scene = prev; recompute(); }
  });
  $("#redo").addEventListener("click", () => {
    const next = history.redo(scene);
    if (next) { scene = next; recompute(); }
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !pointForm.hidden && !projectMenu.open && !$("#style-host [aria-expanded=true]")) {
      ev.preventDefault();
      cancelPoint();
      return;
    }
    if (ev.target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])")) return;
    if (ev.key === "Escape" && draft.first?.length) {
      draft = {};
      renderAll();
    } else if ((ev.ctrlKey || ev.metaKey) && ev.code === "KeyZ" && !ev.shiftKey) {
      ev.preventDefault(); $("#undo").click();
    } else if ((ev.ctrlKey || ev.metaKey) && (ev.code === "KeyY" || (ev.shiftKey && ev.code === "KeyZ"))) {
      ev.preventDefault(); $("#redo").click();
    } else if (ev.key === "Delete" && selectedId) {
      deleteObject(selectedId);
    }
  });

  /* ---------- импорт / экспорт / автосохранение ---------- */
  const LS_KEY = "stereo-editor-v2";

  function saveLocal() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(scene));
    } catch (e) { /* приватный режим — молча пропускаем */ }
  }

  function loadLocal() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      const res = SceneCore.importProject(data);
      if (!res.ok) return false;
      scene = res.scene;
      return true;
    } catch (e) { return false; }
  }

  function download(name, text, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    projectMenu.open = false;
  }

  $("#export-project").addEventListener("click", () => {
    download("stereo-project.json", JSON.stringify(scene, null, 2), "application/json");
    toast("Проект сохранён в файл");
  });

  $("#export-json").onclick = () => download("stereo.json", JSON.stringify(SceneCore.stereoData(scene), null, 2), "application/json");

  $("#export-stereo").addEventListener("click", () => {
    /* блок ```stereo для вставки в конспект глоссария */
    download("stereo-scene.md", SceneCore.exportStereo(scene), "text/markdown");
    toast("Блок ```stereo сохранён в файл");
  });

  function replaceScene(next, message) {
    scene = SceneCore.replaceWithHistory(history, scene, next);
    selectedId = null;
    draft = {};
    recompute();
    resetView();
    toast(message);
  }

  $("#import-file").addEventListener("change", async (ev) => {
    const file = ev.target.files[0];
    ev.target.value = "";
    if (!file) return;
    projectMenu.open = false;
    const request = ++loadRequest;
    const before = scene;
    let text;
    try {
      text = await file.text();
    } catch (e) {
      if (request === loadRequest) toast("Не удалось прочитать файл", true);
      return;
    }
    if (request !== loadRequest) return;
    if (scene !== before) { toast("Сцена изменилась во время загрузки. Повтори импорт.", true); return; }
    const res = SceneCore.parseImportText(text);
    if (!res.ok) {
      toast(`Импорт не прошёл, сцена не изменена. ${res.error}`, true);
      return;
    }
    const kind = { project: "проект", stereo: "блок stereo", legacy: "старый JSON" }[res.format] || res.format;
    replaceScene(res.scene, `Импортирован ${kind}: объектов ${res.scene.objects.length}`);
  });

  $("#clear").addEventListener("click", () => {
    if (!scene.objects.length) return;
    projectMenu.open = false;
    replaceScene(SceneCore.emptyScene(), "Сцена очищена. Отмени действие, чтобы вернуть объекты.");
  });

  let loadRequest = 0;
  document.querySelectorAll("[data-example]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const name = btn.dataset.example;
      const request = ++loadRequest;
      const before = scene;
      try {
        const resp = await fetch(name === "construction" ? "projects/construction.json" : `examples/${name}.json`);
        if (!resp.ok) throw new Error(resp.status);
        const data = await resp.json();
        const res = SceneCore.parseImportText(JSON.stringify(data));
        if (!res.ok) throw new Error(res.error);
        if (request !== loadRequest) return;
        if (before !== scene) { toast("Сцена изменилась во время загрузки. Выбери пример ещё раз.", true); return; }
        replaceScene(res.scene, `Пример «${btn.textContent}» загружен`);
      } catch (e) {
        if (request === loadRequest) toast(`Не удалось загрузить пример: ${e.message}`, true);
      }
    });
  });

  /* ---------- старт ---------- */
  document.addEventListener("stylechange", drawScene);
  loadLocal();
  history = SceneCore.makeHistory(scene);
  $("#zoom-in").onclick = () => view?.setZoom(1.2);
  $("#zoom-out").onclick = () => view?.setZoom(1 / 1.2);
  $("#reset-view").addEventListener("click", resetView);
  cameraPreset.addEventListener("change", () => view?.setPreset(cameraPreset.value));
  panButton.addEventListener("click", () => {
    panning = !panning;
    panButton.classList.toggle("active", panning);
    panButton.setAttribute("aria-pressed", String(panning));
    viewport.dataset.pan = String(panning);
  });
  const arrowMoves = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] };
  viewport.addEventListener("keydown", ev => {
    if (ev.target.closest(".scene-calculations, .calculation-details")) return;
    if (ev.key === "Enter" && !pointForm.hidden) {
      ev.preventDefault();
      pointForm.requestSubmit();
      return;
    }
    if (!view || ev.ctrlKey || ev.metaKey) return;
    const move = arrowMoves[ev.key];
    if (move) {
      ev.preventDefault();
      if (panning || ev.shiftKey) view.pan(...move);
      else {
        view.orbit(...move);
        cameraPreset.value = "free";
      }
    } else if (ev.key === "+" || ev.key === "-") {
      ev.preventDefault();
      view.setZoom(ev.key === "+" ? 1.2 : 1 / 1.2);
    }
  });
  $("#toggle-panels").addEventListener("click", (ev) => {
    const hidden = document.body.classList.toggle("panels-hidden");
    ev.currentTarget.setAttribute("aria-expanded", String(!hidden));
  });
  document.addEventListener("click", (ev) => {
    if (projectMenu.open && !projectMenu.contains(ev.target)) projectMenu.open = false;
    if (siteMenu.open && !siteMenu.contains(ev.target)) siteMenu.open = false;
  });
  for (const menu of [siteMenu, projectMenu]) {
    menu.addEventListener("keydown", ev => {
      if (ev.key !== "Escape" || !menu.open) return;
      ev.stopPropagation();
      menu.open = false;
      menu.querySelector("summary").focus();
    });
  }
  recompute();
  resetView();

  /* ---------- точка входа для sandbox-api.js (MCP-сервер, автоматизация) ---------- */
  window.__sandboxHooks = {
    getScene: () => JSON.parse(JSON.stringify(scene)),
    getResults: () => results,
    setScene: (next, message) => replaceScene(next, message || "Сцена обновлена"),
    mutate: (fn) => mutate(fn),
    resetView,
    view: () => view,
  };
})();
