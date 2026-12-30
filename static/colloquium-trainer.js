
const trainer = document.querySelector('.trainer');
const selectTicket = trainer.querySelector('#trainer-ticket');
const status = trainer.querySelector('#trainer-status');
const work = trainer.querySelector('#trainer-work');
const heading = trainer.querySelector('#trainer-heading');
const instruction = trainer.querySelector('#trainer-instruction');
const content = trainer.querySelector('#trainer-content');
const back = trainer.querySelector('#trainer-back');
const next = trainer.querySelector('#trainer-next');
let sections = [];
let step = 0;
for (const link of document.querySelectorAll('.colloquium-list a.topic-link')) {
  const option = document.createElement('option');
  option.value = link.href;
  option.textContent = link.querySelector('.topic-name').textContent.trim() + ' — ' + link.querySelector('.muted').textContent.trim();
  selectTicket.append(option);
}
function showStep() {
  const index = Math.floor(step / 3);
  const phase = step % 3;
  const final = index >= sections.length;
  work.hidden = false;
  status.textContent = final ? 'Итоговое повторение' : 'Часть ' + (index + 1) + ' из ' + sections.length;
  content.replaceChildren();
  if (final) {
    heading.textContent = 'Расскажите билет целиком';
    instruction.textContent = 'Вспомните определения, формулы и выводы. Используйте план как подсказку.';
    const list = document.createElement('ol');
    sections.forEach(section => {
      const item = document.createElement('li');
      item.textContent = section.title;
      list.append(item);
    });
    content.append(list);
    next.textContent = 'Начать заново';
  } else {
    heading.textContent = sections[index].title;
    instruction.textContent = ['Прочитайте и разберите эту часть.', 'Перескажите эту часть по памяти.', 'Сверьте ответ с конспектом и исправьте пропуски.'][phase];
    if (phase !== 1) content.append(...sections[index].nodes.map(node => node.cloneNode(true)));
    next.textContent = ['Пересказать по памяти', 'Сверить с конспектом', index === sections.length - 1 ? 'Повторить билет целиком' : 'Следующая часть'][phase];
    if (window.glossaryRenderMath) window.glossaryRenderMath(content);
  }
  back.hidden = step === 0;
}
trainer.querySelector('#trainer-start').addEventListener('click', async () => {
  status.textContent = 'Загружаем билет…';
  work.hidden = true;
  try {
    const response = await fetch(selectTicket.value);
    if (!response.ok) throw new Error();
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    const article = doc.querySelector('.colloquium-article');
    if (!article) throw new Error();
    sections = [];
    let current = null;
    for (const node of article.children) {
      if (/^H[23]$/.test(node.tagName) || !current) {
        current = { title: /^H[23]$/.test(node.tagName) ? node.textContent.trim() : 'Начало билета', nodes: [] };
        sections.push(current);
      }
      current.nodes.push(node);
    }
    if (!sections.length) throw new Error();
    step = 0;
    showStep();
  } catch {
    status.textContent = 'Не удалось загрузить билет. Попробуйте ещё раз.';
  }
});
next.addEventListener('click', () => { step = step >= sections.length * 3 ? 0 : step + 1; showStep(); });
back.addEventListener('click', () => { step--; showStep(); });
