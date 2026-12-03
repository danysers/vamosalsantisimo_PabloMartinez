import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../public/pagina principal con efecto/flyer-feed.js', import.meta.url), 'utf8')
const page = readFileSync(new URL('../public/pagina principal con efecto/index.html', import.meta.url), 'utf8')
const settle = () => new Promise(resolve => setImmediate(resolve))
const file = (format, version = 3, page = 1) => ({ format, page,
  pages: 1, mimeType: 'image/png', name: `flyer-evento-${format}-v${version}.png`,
  image: `/api/flyers/media/flyer-evento-${format}-v${version}-${'a'.repeat(32)}.png` })
const printFile = (format, version = 3, pages = 1) => ({ format, page: 1, pages, mimeType: 'application/pdf',
  name: `flyer-evento-${format}-v${version}.pdf`,
  image: `/api/flyers/media/flyer-evento-${format}-v${version}-${'b'.repeat(32)}.pdf` })

function setup({ deferred = false } = {}) {
  const images = [{ src: 'fallback.png' }, { src: 'fallback.png' }]
  const links = [{ href: 'fallback.png' }, { href: 'fallback.png' }]
  const wall = { hidden: true }, more = { replaceChildren() {}, append() {} }, printWrapper = { hidden: true }, events = []
  const printLinks = ['11x15', 'a4', 'oficio', 'a4-5', 'oficio-7', 'a4-5-duplex', 'oficio-7-duplex',
    'a4-5-duplex-sin-invertir', 'oficio-7-duplex-sin-invertir'].map(printFormat => ({ dataset: { printFormat }, hidden: true }))
  let visibility, intersect, requests = 0, payload = { available: true, version: 3, files: [file('historia'), file('muro')] }, fail = false
  const document = { hidden: false,
    querySelectorAll: selector => selector.startsWith('.invite-thumbnail') ? images : selector === '[data-print-format]' ? printLinks : links,
    querySelector: selector => selector === '#invite-save-wall' ? wall : selector === '#invite-print-downloads' ? printWrapper : more,
    addEventListener: (_name, fn) => { visibility = fn },
  }
  class Image { set src(_url) { queueMicrotask(() => fail ? this.onerror() : this.onload()) } }
  vm.runInNewContext(source, { document, window: { dispatchEvent: event => events.push(event) }, Image,
    ...(deferred ? { IntersectionObserver: class { constructor(callback) { intersect = callback } observe() {} disconnect() {} } } : {}),
    CustomEvent: class { constructor(type, data) { this.type = type; this.detail = data.detail } },
    fetch: async () => { requests++; return { ok: true, json: async () => payload } }, setInterval() {}, queueMicrotask,
  })
  return { images, links, wall, events, refresh: () => visibility(),
    payload: value => { payload = value }, fail: () => { fail = true }, requests: () => requests, printLinks, printWrapper,
    approach: () => intersect([{ isIntersecting: true }]) }
}

test('one verified pair updates poster, preview, downloads and native share event together', async () => {
  const app = setup(); await settle()
  assert.ok(app.images.every(image => image.src === file('historia').image))
  assert.ok(app.links.every(link => link.href === file('historia').image && link.download === file('historia').name))
  assert.equal(app.wall.href, file('muro').image)
  assert.equal(app.wall.hidden, false)
  assert.equal(app.events[0].detail.image, file('historia').image)
  app.payload({ available: true, version: 4, files: [file('historia', 4)] })
  app.refresh(); await settle()
  assert.equal(app.events.length, 1, 'partial pair is never applied')
  app.payload({ available: true, version: 4, files: [file('historia', 4), file('muro', 4)] })
  app.fail(); app.refresh(); await settle()
  assert.equal(app.events.length, 1, 'unavailable image preserves the last good invitation')
})

test('offscreen flyer pair waits until the poster or opened dialog approaches the viewport', async () => {
  const app = setup({ deferred: true }); await settle()
  assert.equal(app.requests(), 0)
  app.refresh(); await settle()
  assert.equal(app.requests(), 0, 'visibility changes must not preload offscreen posters')
  app.approach(); await settle()
  assert.equal(app.requests(), 1)
  assert.ok(app.images.every(image => image.src === file('historia').image))
  assert.equal(app.wall.href, file('muro').image)
})

test('untrusted external media cannot replace the invitation', async () => {
  const app = setup(); await settle()
  app.payload({ available: true, version: 4, files: [{ ...file('historia', 4), image: 'https://attacker.invalid/logo.png' }, file('muro', 4)] })
  app.refresh(); await settle()
  assert.equal(app.events.length, 1)
  assert.ok(app.images.every(image => image.src === file('historia').image))
})

test('publishes same-version print PDFs alongside the share image', async () => {
  const app = setup(); await settle()
  app.payload({ available: true, version: 4, files: [file('historia', 4), file('muro', 4), file('impresion', 4),
    printFile('print-11x15', 4), printFile('print-a4', 4), printFile('print-oficio', 4)] })
  app.refresh(); await settle()
  assert.equal(app.printLinks.slice(0, 3).every(link => !link.hidden), true)
  assert.equal(app.printLinks.slice(3).every(link => link.hidden), true)
  assert.equal(app.printWrapper.hidden, false)
  assert.ok(app.printLinks[1].href.includes('print-a4-v4-'))
  assert.equal(app.printLinks[1].download, 'flyer-evento-print-a4-v4.pdf')
})

test('shows all nine print links only for a complete new-style edition', async () => {
  const app = setup(); await settle()
  const edition = { available: true, schema: 3, version: 4, files: [file('historia', 4), file('muro', 4), file('impresion', 4),
    ...app.printLinks.map(link => printFile(`print-${link.dataset.printFormat}`, 4))] }
  app.payload({ ...edition, files: edition.files.slice(0, -1) })
  app.refresh(); await settle()
  assert.equal(app.printWrapper.hidden, true)
  app.payload(edition)
  app.refresh(); await settle()
  assert.equal(app.printLinks.every(link => !link.hidden), true)
  assert.match(app.printLinks.at(-1).href, /oficio-7-duplex-sin-invertir-v4-/)
})

test('the public invite card labels the sharing button and all print formats', () => {
  assert.match(page, /¡Ayudanos a repartir los flyers!/)
  for (const label of ['11×15 cm', 'A4 · 2 copias', 'Oficio · 3 copias']) assert.ok(page.includes(label))
})
