const form = document.getElementById('static-search-form');
const results = document.getElementById('static-search-results');
const params = new URLSearchParams(location.search);
const scope = params.get('scope') === 'geometry' ? 'geometry' : 'physics';
const query = (params.get('q') || '').trim().slice(0, 250);
const normalize = text => text.toLowerCase().replaceAll('ё', 'е');
const subject = scope === 'geometry' ? 'геометрии' : 'физике';

form.elements.scope.value = scope;
form.elements.q.value = query;
form.elements.q.setAttribute('aria-label', 'Поиск по ' + subject);
const header = form.closest('.hero-block');
header.querySelector('h1').textContent = 'Поиск по ' + subject;
const back = header.querySelector('.back-link');
back.href = scope === 'geometry' ? '../geom/' : '../physics/';
back.textContent = '← ' + (scope === 'geometry' ? 'геометрия' : 'физика');
const other = header.querySelector('.muted a');
other.parentNode.firstChild.textContent = 'Поиск по терминам и конспектам · ';
other.href = scope === 'geometry' ? '?scope=physics' : '?scope=geometry';
other.textContent = scope === 'geometry' ? 'Искать в физике' : 'Искать в геометрии';

if (query) {
  const words = normalize(query).split(/\s+/);
  fetch('index.json').then(response => {
    if (!response.ok) throw new Error('Search index unavailable');
    return response.json();
  }).then(entries => {
    const matches = entries.filter(([section, , name, , body]) =>
      section === scope && words.every(word => normalize(name + ' ' + body).includes(word))
    ).sort((a, b) => Number(normalize(b[2]).includes(normalize(query))) -
                     Number(normalize(a[2]).includes(normalize(query))));
    for (const [, url, title, topic, body] of matches.slice(0, 80)) {
      const link = document.createElement('a');
      link.className = 'search-hit';
      link.href = url;
      const row = document.createElement('div');
      row.className = 'term-row';
      for (const [css, value] of [['serif term-word', title], ['muted', topic], ['serif term-def', body.slice(0, 240)]]) {
        const element = document.createElement('div');
        element.className = css;
        element.textContent = value;
        row.append(element);
      }
      link.append(row);
      results.append(link);
    }
    if (!matches.length) results.textContent = 'Ничего не найдено.';
    window.glossaryRenderMath?.(results);
  }).catch(() => { results.textContent = 'Не удалось загрузить список материалов.'; });
} else {
  results.textContent = 'Введи термин или название конспекта.';
}
