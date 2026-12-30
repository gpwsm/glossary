const ticketControls = document.querySelector('.colloquium-print-controls');
const ticketSheet = document.querySelector('.colloquium-sheet');
const ticketScale = ticketControls.querySelector('[name="scale"]');
const ticketFont = ticketControls.querySelector('[name="font"]');
const ticketImageSize = ticketControls.querySelector('[name="image-size"]');
const ticketStatus = ticketControls.querySelector('[role="status"]');

function applyTicketSettings() {
  ticketSheet.style.setProperty('--ticket-scale', Number(ticketScale.value) / 100);
  ticketSheet.style.setProperty('--ticket-font', ticketFont.value + 'pt');
  ticketSheet.style.setProperty('--ticket-image-size', ticketImageSize.value + '%');
}

async function prepareTicket() {
  applyTicketSettings();
  await Promise.all([...ticketSheet.querySelectorAll('img')].map(image => {
    image.loading = 'eager';
    return image.decode().catch(() => {});
  }));
  await document.fonts.ready;
}

let pdfLibrary;
function loadTicketPdfLibrary() {
  return pdfLibrary ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/html2pdf.js@0.12.1/dist/html2pdf.bundle.min.js';
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      pdfLibrary = undefined;
      reject(new Error('PDF library failed to load'));
    };
    document.head.append(script);
  });
}

ticketControls.addEventListener('change', applyTicketSettings);
window.addEventListener('beforeprint', applyTicketSettings);
ticketControls.querySelector('[data-print]').addEventListener('click', async () => {
  await prepareTicket();
  window.print();
});
ticketControls.querySelector('[data-pdf]').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  ticketStatus.textContent = 'Готовим PDF…';
  let exportHost;
  try {
    await Promise.all([prepareTicket(), loadTicketPdfLibrary()]);
    exportHost = document.createElement('div');
    exportHost.className = 'colloquium-pdf-host';
    const copy = ticketSheet.cloneNode(true);
    copy.classList.add('colloquium-pdf-sheet');
    copy.querySelector('.back-link').remove();
    copy.querySelector('.colloquium-print-controls').remove();
    exportHost.append(copy);
    document.body.append(exportHost);
    await window.html2pdf().set({
      margin: 14,
      filename: 'Билет ' + location.pathname.split('/').filter(Boolean).pop() + '.pdf',
      image: { type: 'jpeg', quality: 0.96 },
      html2canvas: { scale: 2, windowWidth: 1000 },
      jsPDF: { unit: 'mm', format: 'a4' },
      pagebreak: { mode: ['css'], avoid: ['.colloquium-figure', '.katex-display', 'tr'] }
    }).from(copy).save();
    ticketStatus.textContent = '';
  } catch {
    ticketStatus.textContent = 'Не удалось скачать PDF. Попробуйте ещё раз.';
  } finally {
    exportHost?.remove();
    button.disabled = false;
  }
});
