/* Программный интерфейс 3D-песочницы.
   Им пользуется MCP-сервер песочницы (через браузер Playwright), а также ссылки
   index.html?scene=имя[&live=1], которые открывают сохранённый чертёж.
   Все функции бросают Error с понятным текстом, если действие невозможно. */
"use strict";

/* global SceneCore */

(() => {
  const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const fail = (message) => { throw new Error(message); };
  const hooks = () => window.__sandboxHooks;

  function need() {
    const h = hooks();
    if (!h) fail("Редактор ещё не загрузился");
    return h;
  }

  function cameraView() {
    const v = need().view();
    if (!v) fail("3D-вид недоступен: нет поддержки WebGL");
    return v;
  }

  /* Объект по id или по имени. Имя должно быть однозначным. */
  function resolveRef(scene, ref) {
    const key = String(ref);
    const byId = scene.objects.find((o) => o.id === key);
    if (byId) return byId;
    const named = scene.objects.filter((o) => o.name === key);
    if (named.length === 1) return named[0];
    if (named.length > 1) fail(`Имя «${key}» встречается несколько раз: ${named.map((o) => o.id).join(", ")}`);
    const have = scene.objects.map((o) => o.name || o.id).join(", ") || "сцена пуста";
    return fail(`Объект «${key}» не найден. Сейчас есть: ${have}`);
  }

  function checkName(scene, name, selfId) {
    if (name && scene.objects.some((o) => o.name === name && o.id !== selfId)) fail(`Имя «${name}» уже занято`);
  }

  /* ---- чтение ---- */

  function snapshot() {
    const h = need();
    const scene = h.getScene();
    const results = h.getResults();
    const nameOf = (id) => SceneCore.byId(scene, id)?.name || id;
    const objects = scene.objects.map((o) => {
      const r = results[o.id] || {};
      const v = r.value || {};
      const out = {
        id: o.id, name: o.name || null, kind: o.kind,
        inputs: (o.inputs || []).map(nameOf), input_ids: o.inputs || [],
        params: o.params || {}, hidden: !!o.hidden,
      };
      if (r.error) out.error = r.error;
      for (const key of ["point", "a", "b", "line", "plane", "pts", "degenerate"]) {
        if (v[key] !== undefined) out[key] = v[key];
      }
      return out;
    });
    return { title: scene.meta?.title || null, meta: scene.meta || {}, camera: getCamera(), objects,
      calculations: SceneCalculations.compute(scene.meta?.calculations, scene.objects, results) };
  }

  function exportScene() { return need().getScene(); }

  /* ---- построение ---- */

  function addObject({ kind, inputs = [], params = {}, name = null } = {}) {
    const h = need();
    const scene = h.getScene();
    if (!kind) fail("Не указан тип объекта (kind)");
    const label = name ? String(name) : null;
    checkName(scene, label, null);
    const ids = inputs.map((ref) => resolveRef(scene, ref).id);
    const id = `${kind[0]}${scene.nextId}`;
    const obj = { id, kind, inputs: ids, params: clone(params || {}), name: label };
    if (kind === "point") obj.params.coords = (obj.params.coords || []).map(Number);
    const candidate = clone(scene);
    candidate.objects.push(obj);
    candidate.nextId += 1;
    const invalid = SceneCore.validateProject(candidate);
    if (invalid) fail(invalid);
    const built = SceneCore.compute(candidate)[id];
    if (built && built.error) fail(`Построение невозможно: ${built.error}`);
    h.mutate((s) => { s.objects.push(obj); s.nextId += 1; });
    return id;
  }

  function removeObject(ref) {
    const h = need();
    const scene = h.getScene();
    const target = resolveRef(scene, ref);
    const ids = SceneCore.removeSet(scene, target.id);
    const names = ids.map((id) => SceneCore.byId(scene, id)?.name || id);
    h.mutate((s) => { s.objects = s.objects.filter((o) => !ids.includes(o.id)); });
    return names;
  }

  /* patch: {name, coords, params (сливается с текущими), hidden}. Возвращает объекты с ошибками построения. */
  function updateObject(ref, patch = {}) {
    const h = need();
    const scene = h.getScene();
    const target = resolveRef(scene, ref);
    const candidate = clone(scene);
    const c = SceneCore.byId(candidate, target.id);
    if (patch.name !== undefined) {
      const label = patch.name ? String(patch.name) : null;
      checkName(scene, label, target.id);
      c.name = label;
    }
    if (patch.coords !== undefined) {
      if (c.kind !== "point") fail("Координаты можно менять только у точки");
      c.params.coords = patch.coords.map(Number);
    }
    if (patch.params) c.params = { ...c.params, ...clone(patch.params) };
    if (patch.hidden !== undefined) c.hidden = !!patch.hidden;
    const invalid = SceneCore.validateProject(candidate);
    if (invalid) fail(invalid);
    h.mutate((s) => { s.objects[s.objects.findIndex((o) => o.id === target.id)] = c; });
    const results = h.getResults();
    return Object.entries(results)
      .filter(([, r]) => r.error)
      .map(([id, r]) => `${SceneCore.byId(candidate, id)?.name || id}: ${r.error}`);
  }

  function clear() { need().setScene(SceneCore.emptyScene(), "Сцена очищена"); }

  function loadScene(data) {
    const res = SceneCore.parseImportText(typeof data === "string" ? data : JSON.stringify(data));
    if (!res.ok) fail(res.error);
    need().setScene(res.scene, "Сцена загружена");
    return res.scene.objects.length;
  }

  function setTitle(title) {
    need().mutate((s) => {
      s.meta = s.meta || {};
      if (title) s.meta.title = String(title); else delete s.meta.title;
    });
  }

  /* ---- камера ---- */

  function getCamera() { return need().view()?.getCamera() || null; }
  function setCameraPreset(name) {
    if (!["oblique", "top", "front", "right"].includes(name)) fail("Вид: oblique, top, front или right");
    cameraView().setPreset(name);
  }
  function setCameraAzEl(opts) { cameraView().setAzEl(opts || {}); }
  function setCameraPose(pose) { cameraView().setPose(pose); }
  function setGrid(mode) { cameraView().setGrid(mode); }
  function fit() { need().resetView(); }
  function project(p) { return cameraView().project(p); }

  /* Вид по умолчанию хранится в самой сцене (meta.camera) и возвращается кнопкой ⌂.
     null — вернуть стандартный вид. */
  function setDefaultCamera(cam) {
    const h = need();
    h.mutate((s) => {
      s.meta = s.meta || {};
      if (cam) s.meta.camera = clone(cam); else delete s.meta.camera;
    });
    h.resetView();
  }

  /* Для скриншотов: 3D-вид занимает всё окно браузера, панели и подсказки скрыты. */
  function setEmbed(on) {
    if (!document.getElementById("sandbox-shot-style")) {
      const style = document.createElement("style");
      style.id = "sandbox-shot-style";
      style.textContent = "body.sandbox-shot #viewport{position:fixed!important;inset:0!important;width:100vw!important;"
        + "height:100vh!important;max-width:none!important;max-height:none!important;z-index:9999;margin:0!important}"
        + "body.sandbox-shot #point-handles{display:none!important}";
      document.head.appendChild(style);
    }
    document.body.classList.toggle("panels-hidden", !!on);
    document.body.classList.toggle("sandbox-shot", !!on);
  }

  function calculate(requests) {
    const h = need();
    const scene = h.getScene();
    const items = new Map((scene.meta?.calculations || []).map(item => [item.id, item]));
    for (const item of requests) {
      const refs = (item.refs || []).map(ref => resolveRef(scene, ref).id);
      items.set(item.id, { ...item, refs });
    }
    if (items.size > 32) fail("В сцене может быть до 32 расчётов");
    const results = SceneCalculations.compute([...items.values()], scene.objects, h.getResults());
    const failure = results.find(r => r.error);
    if (failure) fail(failure.id + ": " + failure.error);
    h.mutate(s => {
      s.meta ||= {};
      s.meta.calculations = [...items.values()];
    });
    const ids = new Set(requests.map(item => item.id));
    return results.filter(result => ids.has(result.id));
  }

  window.SandboxAPI = {
    calculate,
    ready: () => !!hooks(),
    snapshot, exportScene, addObject, removeObject, updateObject, clear, loadScene, setTitle,
    getCamera, setCameraPreset, setCameraAzEl, setCameraPose, setGrid, fit, setDefaultCamera, setEmbed, project,
  };

  /* ---- открытие сохранённого чертежа по ссылке: ?scene=имя  (&live=1 — следить за изменениями) ---- */
  const params = new URLSearchParams(location.search);
  const sceneName = params.get("scene");
  if (sceneName && NAME_RE.test(sceneName) && hooks()) {
    let last = null;
    const status = document.querySelector("#status");
    const pull = async (initial) => {
      try {
        const resp = await fetch(`scenes/${sceneName}.json`, { cache: "no-store" });
        if (!resp.ok) throw new Error(`файл scenes/${sceneName}.json не найден (${resp.status})`);
        const text = await resp.text();
        if (text === last) return;
        const res = SceneCore.parseImportText(text);
        if (!res.ok) throw new Error(res.error);
        last = text;
        hooks().setScene(res.scene, `Чертёж «${sceneName}» загружен`);
      } catch (e) {
        if (initial && status) status.textContent = `Не удалось открыть чертёж: ${e.message}`;
      }
    };
    pull(true);
    if (params.get("live") === "1") {
      setInterval(() => { if (!document.hidden) pull(false); }, 2000);
    }
  }
})();
