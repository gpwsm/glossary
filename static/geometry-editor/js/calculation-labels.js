/* Измерения выбранного объекта и расчёты, сохранённые в проекте. */
"use strict";

window.SandboxCalculationLabels = (() => {
  const viewport = document.querySelector("#viewport");
  const menuButton = document.querySelector("#show-calculations");
  const layer = document.createElement("div");
  layer.className = "scene-calculations";
  layer.setAttribute("role", "group");
  layer.setAttribute("aria-label", "Измерения выбранного объекта");

  const detail = document.createElement("section");
  detail.id = "calculation-details";
  detail.className = "calculation-details";
  detail.setAttribute("aria-labelledby", "calculation-title");
  detail.hidden = true;

  const header = document.createElement("header");
  const title = document.createElement("h3");
  title.id = "calculation-title";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "calculation-close";
  close.textContent = "×";
  close.setAttribute("aria-label", "Закрыть расчёт");
  const content = document.createElement("div");
  header.append(title, close);
  detail.append(header, content);
  viewport.append(layer, detail);

  let records = [];
  let labels = [];
  let opened = null;
  let projection = null;
  let selected = null;
  let fromMenu = false;

  function hide(restoreFocus = false) {
    const restore = fromMenu ? menuButton : labels.find(record => record.id === opened)?.button;
    opened = null;
    detail.hidden = true;
    menuButton.setAttribute("aria-expanded", "false");
    for (const entry of labels) entry.button.setAttribute("aria-expanded", "false");
    if (restoreFocus && restore === menuButton) {
      document.querySelector("#project-menu > summary").focus({preventScroll: true});
    } else if (restoreFocus) {
      restore?.focus({preventScroll: true});
    }
  }

  close.addEventListener("click", () => hide(true));
  detail.addEventListener("wheel", event => event.stopPropagation());
  viewport.addEventListener("keydown", event => {
    if (event.key === "Escape" && !detail.hidden) {
      event.preventDefault();
      event.stopPropagation();
      hide(true);
    }
  });

  function show(record, focus = false) {
    opened = record.id;
    for (const entry of labels) entry.button.setAttribute("aria-expanded", String(entry.id === opened));
    title.textContent = record.label;
    const list = document.createElement("ol");
    for (const line of record.error ? [record.error] : record.steps) {
      const li = document.createElement("li");
      li.textContent = line;
      list.append(li);
    }
    content.replaceChildren(list);
    if (!record.error) {
      const result = document.createElement("strong");
      result.textContent = record.answer ?? record.text;
      content.append(result);
    }
    detail.hidden = false;
    if (focus) close.focus({preventScroll: true});
  }

  function showMenu() {
    fromMenu = true;
    opened = "$index";
    menuButton.setAttribute("aria-expanded", "true");
    title.textContent = "Расчёты";
    const list = document.createElement("ul");
    for (const record of records) {
      const li = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn";
      button.textContent = record.text;
      button.onclick = () => show(record, true);
      li.append(button);
      list.append(li);
    }
    content.replaceChildren(list);
    detail.hidden = false;
    close.focus({preventScroll: true});
  }

  menuButton.onclick = () => {
    document.querySelector("#project-menu").open = false;
    if (fromMenu && !detail.hidden) hide(true);
    else showMenu();
  };

  function render(calculations, solution, objectId, visibleCalculations) {
    const withText = item => ({
      ...item,
      text: item.error ? item.label + " · ошибка" : item.label + " = " + item.display,
    });

    records = calculations.map(withText);
    if (Array.isArray(solution?.steps) && typeof solution.answer === "string") {
      records.unshift({id: "$solution", label: "Решение", text: "Решение", answer: solution.answer,
        steps: solution.steps.filter(step => typeof step === "string").slice(0, 32)});
    }
    menuButton.hidden = records.length === 0;
    if (selected !== objectId) {
      selected = objectId;
      hide();
    }

    const old = new Map(labels.map(record => [record.id, record]));
    labels = visibleCalculations.map(withText).map(record => {
      let entry = old.get(record.id);
      if (!entry) {
        const badge = document.createElement("div");
        badge.className = "calculation-label";
        const value = document.createElement("span");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "calculation-help";
        button.textContent = "?";
        button.setAttribute("aria-controls", detail.id);
        badge.append(value, button);
        layer.append(badge);
        entry = {badge, value, button};
      }
      old.delete(record.id);
      entry.value.textContent = record.text;
      entry.badge.title = record.text;
      entry.button.setAttribute("aria-label", "Расчёт " + record.text);
      entry.button.setAttribute("aria-expanded", String(record.id === opened));
      entry.button.onclick = () => {
        const wasOpen = opened === record.id;
        fromMenu = false;
        menuButton.setAttribute("aria-expanded", "false");
        if (wasOpen) hide(true);
        else show(record, true);
      };
      return {...record, ...entry};
    });
    for (const {badge} of old.values()) badge.remove();

    if (opened && opened !== "$index") {
      const active = (fromMenu ? records : labels).find(record => record.id === opened);
      if (active) show(active);
      else hide();
    }
    position(projection);
  }

  function position(project) {
    projection = project;
    const width = viewport.clientWidth, height = viewport.clientHeight;
    if (!width || !height) return;
    const occupied = [];
    for (const {badge, anchor} of labels) {
      const [x, y] = project && anchor ? project(anchor) : [NaN, NaN];
      const visible = Math.abs(x) <= 1 && Math.abs(y) <= 1;
      let left = visible ? (x + 1) * width / 2 + 8 : 8;
      let top = visible ? (1 - y) * height / 2 - 30 : 8;
      const w = badge.offsetWidth, h = badge.offsetHeight;
      left = Math.max(5, Math.min(width - w - 5, left));
      top = Math.max(5, Math.min(height - h - 5, top));
      const clashes = y => occupied.some(b => left < b.right && left + w > b.left && y < b.bottom && y + h > b.top);
      if (clashes(top)) {
        const desired = top;
        while (clashes(top) && top + h + 4 < height) top += h + 4;
        if (top + h + 4 >= height) {
          top = desired;
          while (clashes(top) && top > 5) top -= h + 4;
          top = Math.max(5, top);
        }
      }
      occupied.push({left, top, right: left + w + 3, bottom: top + h + 3});
      badge.style.left = left + "px";
      badge.style.top = top + "px";
    }
  }

  return {render, position};
})();
