(() => {
  const root = document.documentElement;
  const menu = document.querySelector('.appearance');
  const panel = menu.querySelector('.appearance-panel');
  const theme = menu.querySelector('#theme-slide');
  const font = menu.querySelector('#font-slide');
  const preview = menu.querySelector('#style-font');
  const stepButtons = menu.querySelectorAll('[data-step]');
  const accentRadios = menu.querySelectorAll('[name="style-accent"]');
  const pattern = menu.querySelector('#site-pattern');
  const glass = menu.querySelector('#site-glass');
  const overrideNote = menu.querySelector('#glass-override-note');
  const fonts = [
    ['source-serif', 'Source Serif'],
    ['noto-serif', 'Noto Serif'],
    ['pt-serif', 'PT Serif'],
    ['literata', 'Literata'],
    ['plex', 'IBM Plex Serif'],
    ['merriweather', 'Merriweather'],
    ['source-sans', 'Source Sans'],
  ];

  function save(key, value) {
    root.dataset[key] = value;
    try { localStorage.setItem('glossary-' + key, value); } catch {}
    updatePdfLinks();
  }

  function updatePdfLinks() {
    const glassOn = root.dataset.glass === 'on';
    document.querySelectorAll('a[href*="/export.pdf"]').forEach(link => {
      const url = new URL(link.href, location.href);
      if (url.origin !== location.origin || !url.pathname.endsWith('/export.pdf')) return;
      if (glassOn) {
        url.searchParams.set('theme', 'light');
        url.searchParams.set('accent', 'blue');
        url.searchParams.set('pattern', 'off');
      } else {
        url.searchParams.set('theme', root.dataset.theme === 'light' ? 'light' : 'dark');
        url.searchParams.set('accent', root.dataset.accent || 'amber');
        url.searchParams.set('pattern', root.dataset.pattern === 'on' ? 'on' : 'off');
      }
      link.href = url.pathname + url.search;
    });
  }

  function showFont(index) {
    font.value = index;
    preview.textContent = fonts[index][1];
    font.setAttribute('aria-valuetext', preview.textContent);
  }

  function pickFont(index) {
    if (window.glossaryEnsureFont) window.glossaryEnsureFont(fonts[index][0]);
    save('font', fonts[index][0]);
    showFont(index);
  }

  function step(amount) {
    if (root.dataset.glass === 'on') return;
    pickFont((Number(font.value) + amount + fonts.length) % fonts.length);
  }

  showFont(Math.max(0, fonts.findIndex(item => item[0] === root.dataset.font)));
  font.oninput = () => pickFont(Number(font.value));
  stepButtons.forEach(button => { button.onclick = () => step(Number(button.dataset.step)); });

  let lastWheel = -Infinity;
  menu.querySelector('.font-wheel').addEventListener('wheel', event => {
    if (root.dataset.glass === 'on') return;
    if (event.ctrlKey || !event.deltaY) return;
    event.preventDefault();
    if (performance.now() - lastWheel > 170) {
      step(Math.sign(event.deltaY));
      lastWheel = performance.now();
    }
  }, { passive: false });

  theme.value = root.dataset.theme === 'light' ? 0 : 1;
  function describeTheme() {
    theme.setAttribute('aria-valuetext', theme.value === '0' ? 'Светлая' : 'Тёмная');
  }
  describeTheme();
  theme.oninput = () => {
    save('theme', theme.value === '0' ? 'light' : 'dark');
    describeTheme();
  };

  accentRadios.forEach(radio => {
    radio.checked = radio.value === (root.dataset.accent || 'amber');
    radio.onchange = () => save('accent', radio.value);
  });

  pattern.checked = root.dataset.pattern === 'on';
  pattern.onchange = () => save('pattern', pattern.checked ? 'on' : 'off');

  let glassPreferred = root.dataset.glass !== 'off';

  function readGlassSettings() {
    try {
      glassPreferred = localStorage.getItem('glossary-glass') !== 'off';
    } catch {}
  }

  readGlassSettings();
  function setControlsDisabled(disabled) {
    theme.disabled = disabled;
    font.disabled = disabled;
    stepButtons.forEach(btn => { btn.disabled = disabled; });
    accentRadios.forEach(radio => { radio.disabled = disabled; });
    pattern.disabled = disabled;
    panel.classList.toggle('is-glass-locked', disabled);
    if (overrideNote) overrideNote.hidden = !disabled;
  }

  function restoreManualSettings() {
    try {
      const savedTheme = localStorage.getItem('glossary-theme');
      if (savedTheme === 'light') {
        root.dataset.theme = 'light';
      } else {
        delete root.dataset.theme;
      }
      theme.value = root.dataset.theme === 'light' ? 0 : 1;
      describeTheme();

      const savedFont = localStorage.getItem('glossary-font');
      const fontIdx = fonts.findIndex(item => item[0] === savedFont);
      if (fontIdx >= 0) {
        if (window.glossaryEnsureFont) window.glossaryEnsureFont(fonts[fontIdx][0]);
        root.dataset.font = fonts[fontIdx][0];
        showFont(fontIdx);
      } else {
        delete root.dataset.font;
        showFont(0);
      }

      const savedAccent = localStorage.getItem('glossary-accent');
      if (['amber', 'blue', 'green', 'violet'].includes(savedAccent)) {
        root.dataset.accent = savedAccent;
      } else {
        delete root.dataset.accent;
      }
      accentRadios.forEach(radio => {
        radio.checked = radio.value === (root.dataset.accent || 'amber');
      });

      const savedPattern = localStorage.getItem('glossary-pattern') === 'on';
      root.dataset.pattern = savedPattern ? 'on' : 'off';
      pattern.checked = savedPattern;
    } catch {}
  }

  function syncGlass() {
    const active = glassPreferred;
    root.dataset.glass = active ? 'on' : 'off';
    if (glass) {
      glass.disabled = false;
      glass.checked = active;
    }
    setControlsDisabled(active);
    if (active) {
      root.dataset.glassVersion = "refraction";
      root.dataset.theme = 'light';
    } else {
      delete root.dataset.glassVersion;
      restoreManualSettings();
    }
    position();
    updatePdfLinks();
  }

  syncGlass();
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    readGlassSettings();
    syncGlass();
  });

  if (glass) {
    glass.onchange = () => {
      glassPreferred = glass.checked;
      try { localStorage.setItem('glossary-glass', glassPreferred ? 'on' : 'off'); } catch {}
      syncGlass();
    };
  }

  function position() {
    if (!menu.open) return;
    const trigger = menu.getBoundingClientRect();
    const right = Math.min(root.clientWidth, root.getBoundingClientRect().right);
    const desiredLeft = root.dataset.glassVersion === 'refraction' ? trigger.right - panel.offsetWidth : trigger.left;
    const left = Math.max(8, Math.min(desiredLeft, right - panel.offsetWidth - 8));
    panel.style.left = (left - trigger.left) + 'px';
  }
  menu.addEventListener('toggle', position);
  window.addEventListener('resize', position);

  const disclosures = document.querySelectorAll('.compact-menu, .site-header__appearance');
  for (const item of disclosures) {
    item.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !item.open) return;
      item.open = false;
      item.querySelector('summary').focus();
    });
  }
  function closeOutside(event) {
    for (const item of disclosures) {
      if (item.open && !item.contains(event.target)) item.open = false;
    }
  }
  document.addEventListener('click', closeOutside);
  document.addEventListener('focusin', closeOutside);
})();