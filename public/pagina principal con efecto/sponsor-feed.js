(() => {
  'use strict';
  const grid = document.querySelector('#marcas .brand-grid');
  if (!grid) return;
  const imagePath = /^(?:\/api\/sponsors\/media\/[A-Za-z0-9_-]{10,100}-[a-f0-9]{32}\.(?:png|jpg|webp)|\/2026\/sponsors\/(?:legacy-jose-motos\.jpg|legacy-sponsors-2025\.png))$/;
  const nameKey = name => name.replace(/\.(png|jpe?g|webp)$/i, '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  function safeHref(value) {
    if (typeof value !== 'string' || value.length > 2048 || /[\u0000-\u0020\u007f]/.test(value)) return null;
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.') ||
          /[\[\]:]/.test(url.hostname) || /^[\d.]+$/.test(url.hostname) ||
          /\.(localhost|local|internal)$/i.test(url.hostname)) return null;
      return url.href;
    } catch { return null; }
  }
  const originals = [...document.querySelectorAll('#marcas [data-brand-name]')]
    .map(card => ({ card, name: card.dataset.brandName, key: card.dataset.legacyKey, href: card.getAttribute('href'),
      image: card.querySelector('img')?.getAttribute('src') }));

  let sampler;
  function paintSurface(image) {
    const tile = image.parentElement?.parentElement;
    if (!image.naturalWidth || !tile?.classList.contains('brand-shell')) return;
    tile.style.removeProperty('--sampled-brand-surface');
    try {
      const side = 48;
      if (!sampler) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = side;
        sampler = canvas.getContext('2d', { willReadFrequently: true });
      }
      if (!sampler) return;
      sampler.clearRect(0, 0, side, side);
      sampler.drawImage(image, 0, 0, side, side);
      const { data } = sampler.getImageData(0, 0, side, side);
      const colors = new Map();
      let strongest;
      const edge = 2;
      const last = side - 1 - edge;
      // Sample the four edges just inside the outline, where the image meets the card.
      for (let y = edge; y <= last; y++) {
        for (let x = edge; x <= last; x++) {
          if (x !== edge && x !== last && y !== edge && y !== last) continue;
          const index = (y * side + x) * 4;
          if (data[index + 3] < 235) continue;
          const red = data[index], green = data[index + 1], blue = data[index + 2];
          const key = ((red >> 5) << 6) | ((green >> 5) << 3) | (blue >> 5);
          const color = colors.get(key) ?? { count: 0, red: 0, green: 0, blue: 0 };
          color.count++;
          color.red += red; color.green += green; color.blue += blue;
          colors.set(key, color);
          if (!strongest || color.count > strongest.count) strongest = color;
        }
      }
      const perimeter = (last - edge) * 4;
      if (!strongest || strongest.count < perimeter * 0.45) return;
      const channels = [strongest.red, strongest.green, strongest.blue].map(sum => Math.round(sum / strongest.count));
      tile.style.setProperty('--sampled-brand-surface', `rgb(${channels.join(', ')})`);
    } catch { /* Use the default surface if the image pixels are unavailable. */ }
  }

  grid.addEventListener('load', event => paintSurface(event.target), true);
  grid.addEventListener('error', event => {
    if (event.target.tagName === 'IMG') event.target.parentElement?.parentElement?.style.removeProperty('--sampled-brand-surface');
  }, true);
  for (const { card } of originals) {
    const image = card.querySelector('img');
    if (image?.complete) paintSurface(image);
  }
  function setLink(card, name, href) {
    const tag = href ? 'a' : 'div';
    if (card.tagName.toLowerCase() !== tag) {
      const replacement = document.createElement(tag);
      replacement.className = card.className;
      if (card.dataset.brandName) replacement.dataset.brandName = card.dataset.brandName;
      if (card.dataset.legacyKey) replacement.dataset.legacyKey = card.dataset.legacyKey;
      while (card.firstChild) replacement.append(card.firstChild);
      card.replaceWith(replacement);
      card = replacement;
    }
    if (href) {
      card.href = href;
      card.target = '_blank';
      card.rel = 'noopener noreferrer';
      card.title = `Visitar la página de ${name}`;
      card.setAttribute('aria-label', `Visitar la página de ${name}, abre en otra pestaña`);
    } else {
      card.removeAttribute('href');
      card.removeAttribute('target');
      card.removeAttribute('rel');
      card.removeAttribute('title');
      card.removeAttribute('aria-label');
    }
    card.classList.toggle('brand-link', Boolean(href));
    return card;
  }
  let busy = false;

  async function refresh() {
    if (busy) return;
    busy = true;
    try {
      const response = await fetch('/api/sponsors', { cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      if (data.available !== true || !Array.isArray(data.sponsors)) return;
      const links = new Map();
      for (const link of Array.isArray(data.links) ? data.links : []) {
        if (!link || typeof link.name !== 'string' || !link.name.trim() || link.name.length > 90) continue;
        const href = safeHref(link.href);
        if (link.href === null || href) links.set(nameKey(link.name), href);
      }
      const sponsors = data.sponsors.filter(item => item && /^[A-Za-z0-9_-]{10,100}$/.test(item.id) &&
        typeof item.name === 'string' && item.name.length >= 1 && item.name.length <= 90 &&
        typeof item.image === 'string' && imagePath.test(item.image));
      const pinned = new Set();
      for (const original of originals) {
        const key = nameKey(original.name);
        const item = sponsors.find(sponsor => original.key && sponsor.legacyKey === original.key) ??
          sponsors.find(sponsor => nameKey(sponsor.name) === key);
        if (item) pinned.add(item.id);
        const href = item ? safeHref(item.href) : links.has(key) ? links.get(key) : original.href;
        original.card = setLink(original.card, item?.name ?? original.name, href);
        const image = original.card.querySelector('img');
        const src = item?.image ?? original.image;
        if (image && src) {
          if (image.getAttribute('src') !== src) image.src = src;
          image.alt = item?.name ?? original.name;
        }
      }
      const visible = new Set();
      const existing = new Map([...grid.querySelectorAll('[data-drive-id]')].map(node => [node.dataset.driveId, node]));
      for (const item of sponsors) {
        if (pinned.has(item.id)) continue;
        visible.add(item.id);
        const previous = existing.get(item.id);
        if (previous) {
          const card = setLink(previous.querySelector('.brand-card'), item.name, safeHref(item.href) || links.get(nameKey(item.name)) || null);
          card.dataset.brandName = item.name;
          const image = previous.querySelector('img');
          if (image) {
            if (image.getAttribute('src') !== item.image) image.src = item.image;
            image.alt = item.name;
          }
          continue;
        }
        const li = document.createElement('li');
        li.className = 'brand-shell';
        li.dataset.driveId = item.id;
        const href = safeHref(item.href) || links.get(nameKey(item.name)) || null;
        const card = document.createElement(href ? 'a' : 'div');
        card.className = 'brand-card';
        card.dataset.brandName = item.name;
        setLink(card, item.name, href);
        const image = document.createElement('img');
        image.src = item.image;
        image.alt = item.name;
        image.width = 240;
        image.height = 160;
        image.loading = 'lazy';
        image.decoding = 'async';
        card.append(image);
        li.append(card);
        grid.append(li);
        existing.set(item.id, li);
      }
      // Panel edits update the public gallery without disturbing the four originals.
      grid.querySelectorAll('[data-drive-id]').forEach(node => {
        if (!visible.has(node.dataset.driveId)) node.remove();
      });
    } catch { /* Existing logos remain visible while the panel is unavailable. */ }
    finally { busy = false; }
  }

  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, 15_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
})();
