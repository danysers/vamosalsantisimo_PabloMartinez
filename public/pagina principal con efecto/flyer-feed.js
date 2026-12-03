(() => {
  'use strict';
  const imagePattern = /^\/api\/flyers\/media\/flyer-evento-(historia|muro|impresion)-v([3-9]|[1-9]\d{1,4})(?:-p([1-6]))?-[a-f0-9]{32}\.png$/;
  const printPattern = /^\/api\/flyers\/media\/flyer-evento-(print-(11x15|a4|oficio|(?:a4-5|oficio-7)(?:-duplex(?:-sin-invertir)?)?))-v([3-9]|[1-9]\d{1,4})-[a-f0-9]{32}\.pdf$/;
  const standardPrints = ['11x15', 'a4', 'oficio'];
  const extraPrints = ['a4-5', 'oficio-7', 'a4-5-duplex', 'a4-5-duplex-sin-invertir',
    'oficio-7-duplex', 'oficio-7-duplex-sin-invertir'];
  let busy = false;
  let version = 0;
  let active = typeof IntersectionObserver !== 'function';
  const preload = url => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = resolve;
    image.onerror = reject;
    image.src = url;
  });
  async function refresh() {
    if (!active || busy) return;
    busy = true;
    try {
      const response = await fetch('/api/flyers', { cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      if (data.available !== true || !Number.isInteger(data.version) || data.version <= version ||
          !Array.isArray(data.files) || data.files.length > 27 || !data.files.every(file => {
            if (typeof file?.image !== 'string' || typeof file.name !== 'string') return false;
            const image = imagePattern.exec(file.image), print = printPattern.exec(file.image);
            if (image) return image[1] === file.format && Number(image[2]) === data.version &&
              Number(image[3] || 1) === file.page && file.mimeType === 'image/png' &&
              file.name === `flyer-evento-${file.format}-v${data.version}${file.pages > 1 ? `-p${file.page}` : ''}.png`;
            return print && print[1] === file.format && Number(print[3]) === data.version &&
              file.page === 1 && file.mimeType === 'application/pdf' &&
              file.name === `flyer-evento-${file.format}-v${data.version}.pdf`;
          })) return;
      const images = data.files.filter(file => ['historia', 'muro', 'impresion'].includes(file.format));
      const pages = images[0]?.pages;
      const imageFormats = images.some(file => file.format === 'impresion') ? ['historia', 'muro', 'impresion'] : ['historia', 'muro'];
      if (!Number.isInteger(pages) || pages < 1 || pages > 6 || images.length !== pages * imageFormats.length ||
          !imageFormats.every(format => Array.from({ length: pages }, (_, i) => images.some(file => file.format === format && file.page === i + 1 && file.pages === pages)))) return;
      const prints = data.files.filter(file => file.format.startsWith('print-'));
      const expectedPrints = !imageFormats.includes('impresion') ? []
        : data.schema === 3 ? [...standardPrints, ...extraPrints] : standardPrints;
      if ((data.schema === 3 && !imageFormats.includes('impresion')) || prints.length !== expectedPrints.length ||
          !prints.every(file => file.pages === pages) ||
          !expectedPrints.every(format => prints.some(file => file.format === `print-${format}`))) return;
      const story = images.find(file => file.format === 'historia' && file.page === 1);
      const wall = images.find(file => file.format === 'muro' && file.page === 1);
      if (!story || !wall) return;
      await Promise.all([preload(story.image), preload(wall.image)]);
      document.querySelectorAll('.invite-thumbnail, .invite-preview-stage img').forEach(image => { image.src = story.image; });
      document.querySelectorAll('.invite-download, .invite-poster, #invite-save').forEach(link => {
        link.href = story.image;
        link.download = story.name;
      });
      const wallLink = document.querySelector('#invite-save-wall');
      if (wallLink) { wallLink.href = wall.image; wallLink.download = wall.name; wallLink.hidden = false; }
      let hasPrintFile = false;
      for (const link of document.querySelectorAll('[data-print-format]')) {
        const file = prints.find(item => item.format === `print-${link.dataset.printFormat}`);
        if (file) { link.href = file.image; link.download = file.name; link.hidden = false; hasPrintFile = true; }
        else link.hidden = true;
      }
      const printActions = document.querySelector('#invite-print-downloads');
      if (printActions) printActions.hidden = !hasPrintFile;
      const morePrints = document.querySelector('#invite-extra-prints');
      if (morePrints) morePrints.hidden = !prints.some(file => extraPrints.some(format => file.format === `print-${format}`));
      const more = document.querySelector('#invite-more-pages');
      if (more) {
        more.replaceChildren();
        images.filter(file => file.page > 1).forEach(file => {
          const link = document.createElement('a');
          link.href = file.image; link.download = file.name;
          const label = file.format === 'impresion' ? 'impresión' : file.format === 'historia' ? 'historia' : 'muro';
          link.textContent = `Descargar ${label} · página ${file.page}`;
          more.append(link, document.createTextNode(' '));
        });
      }
      version = data.version;
      window.dispatchEvent(new CustomEvent('vas:invitation-asset', { detail: story }));
    } catch { /* Keep the approved local invitation or the last complete version. */ }
    finally { busy = false; }
  }
  if (active) refresh();
  else {
    const targets = [...document.querySelectorAll('.invite-thumbnail, .invite-preview-stage img')];
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      active = true; observer.disconnect(); refresh();
    }, { rootMargin: '600px 0px' });
    if (targets.length) targets.forEach(target => observer.observe(target));
    else { active = true; refresh(); }
  }
  setInterval(() => { if (!document.hidden) refresh(); }, 5 * 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
})();
