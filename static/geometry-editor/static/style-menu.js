/* Меню оформления: Liquid Glass, тема, акцент и размер интерфейса — с синхронизацией с основным сайтом. */
"use strict";

(() => {
  const KEY = "glossary-style";
  const FONTS = ["s", "m", "l"];
  const ACCENTS = [
    ["amber", "Янтарный", "#e3a548"],
    ["blue", "Синий", "#78adf2"],
    ["green", "Зелёный", "#79bfa1"],
    ["violet", "Сиреневый", "#bd99ed"],
  ];

  function readStored() {
    try {
      let data;
      try { data = JSON.parse(localStorage.getItem(KEY)); } catch {}
      const glassRaw = localStorage.getItem("glossary-glass");
      const glass = glassRaw === "on";
      const theme = localStorage.getItem("glossary-theme");
      const accent = localStorage.getItem("glossary-accent");
      return {
        glass,
        theme: theme === "light" || (!theme && data?.theme === "paper") ? "light" : "dark",
        font: FONTS.includes(data?.font) ? data.font : "m",
        accent: ["amber", "blue", "green", "violet"].includes(accent) ? accent : "amber",
      };
    } catch (e) {
      return { glass: false, theme: "dark", font: "m", accent: "amber" };
    }
  }

  function apply(settings) {
    const root = document.documentElement;
    if (settings.glass) {
      root.dataset.glass = "on";
      root.dataset.glassVersion = "refraction";
      root.dataset.theme = "light";
    } else {
      root.dataset.glass = "off";
      delete root.dataset.glassVersion;
      root.dataset.theme = settings.theme;
    }
    root.dataset.editorSize = settings.font;
    root.dataset.accent = settings.accent;
    try {
      localStorage.setItem(KEY, JSON.stringify({ theme: settings.theme, font: settings.font, accent: settings.accent }));
    } catch (e) {}
    document.dispatchEvent(new CustomEvent("stylechange", { detail: settings }));
  }

  function mount(host) {
    let settings = readStored();
    apply(settings);

    const wrap = document.createElement("div");
    wrap.className = "style-menu";

    const button = document.createElement("button");
    button.className = "btn icon-btn";
    button.type = "button";
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", "Оформление");
    button.title = "Оформление";
    button.textContent = "◐";

    const panel = document.createElement("div");
    panel.className = "style-panel";
    panel.id = "editor-style-panel";
    button.setAttribute("aria-controls", panel.id);
    panel.hidden = true;

    const glassRow = document.createElement("label");
    glassRow.className = "style-glass-toggle";
    const glassText = document.createElement("span");
    glassText.textContent = "Liquid Glass";
    const glassInput = document.createElement("input");
    glassInput.type = "checkbox";
    glassInput.setAttribute("role", "switch");
    glassInput.checked = settings.glass;
    glassInput.addEventListener("change", () => {
      settings = { ...settings, glass: glassInput.checked };
      try { localStorage.setItem("glossary-glass", settings.glass ? "on" : "off"); } catch {}
      apply(settings);
      sync();
    });
    glassRow.append(glassText, glassInput);
    panel.appendChild(glassRow);

    const themeTitle = document.createElement("div");
    themeTitle.className = "style-title";
    themeTitle.textContent = "Тема";
    panel.appendChild(themeTitle);

    const themeRow = document.createElement("div");
    themeRow.className = "style-row";
    const themeButtons = {};
    [["light", "Светлая"], ["dark", "Тёмная"]].forEach(([value, label]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn";
      b.textContent = label;
      b.dataset.value = value;
      b.addEventListener("click", () => {
        settings = { ...settings, glass: false, theme: value };
        try {
          localStorage.setItem("glossary-glass", "off");
          localStorage.setItem("glossary-theme", value);
        } catch {}
        apply(settings);
        sync();
      });
      themeButtons[value] = b;
      themeRow.appendChild(b);
    });
    panel.appendChild(themeRow);

    const accentTitle = document.createElement("div");
    accentTitle.className = "style-title";
    accentTitle.textContent = "Акцентный цвет";
    panel.appendChild(accentTitle);

    const accentRow = document.createElement("div");
    accentRow.className = "style-row style-swatches";
    const accentButtons = {};
    ACCENTS.forEach(([value, label, color]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn swatch-btn";
      b.title = label;
      b.setAttribute("aria-label", label);
      b.style.setProperty("--swatch", color);
      b.addEventListener("click", () => {
        settings = { ...settings, glass: false, accent: value };
        try {
          localStorage.setItem("glossary-glass", "off");
          localStorage.setItem("glossary-accent", value);
        } catch {}
        apply(settings);
        sync();
      });
      accentButtons[value] = b;
      accentRow.appendChild(b);
    });
    panel.appendChild(accentRow);

    const fontTitle = document.createElement("div");
    fontTitle.className = "style-title";
    fontTitle.textContent = "Размер элементов редактора";
    panel.appendChild(fontTitle);

    const fontRow = document.createElement("div");
    fontRow.className = "style-row";
    const fontButtons = {};
    [["s", "Мелкий"], ["m", "Обычный"], ["l", "Крупный"]].forEach(([value, label]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn";
      b.textContent = label;
      b.dataset.value = value;
      b.addEventListener("click", () => {
        settings = { ...settings, font: value };
        apply(settings);
        sync();
      });
      fontButtons[value] = b;
      fontRow.appendChild(b);
    });
    panel.appendChild(fontRow);

    function sync() {
      glassInput.checked = settings.glass;
      for (const [value, b] of Object.entries(themeButtons)) {
        const active = !settings.glass && value === settings.theme;
        b.classList.toggle("active", active);
        b.setAttribute("aria-pressed", String(active));
      }
      for (const [value, b] of Object.entries(accentButtons)) {
        const active = !settings.glass && value === settings.accent;
        b.classList.toggle("active", active);
        b.setAttribute("aria-pressed", String(active));
      }
      for (const [value, b] of Object.entries(fontButtons)) {
        b.classList.toggle("active", value === settings.font);
        b.setAttribute("aria-pressed", String(value === settings.font));
      }
    }
    sync();

    button.addEventListener("click", () => {
      panel.hidden = !panel.hidden;
      button.setAttribute("aria-expanded", String(!panel.hidden));
    });
    document.addEventListener("pointerdown", (ev) => {
      if (!panel.hidden && !wrap.contains(ev.target)) {
        panel.hidden = true;
        button.setAttribute("aria-expanded", "false");
      }
    }, true);
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && !panel.hidden) {
        panel.hidden = true;
        button.setAttribute("aria-expanded", "false");
        button.focus();
      }
    });

    wrap.append(button, panel);
    host.appendChild(wrap);
  }

  if (typeof module !== "undefined") module.exports = { readStored, FONTS, KEY };
  else window.StyleMenu = { mount };
})();
