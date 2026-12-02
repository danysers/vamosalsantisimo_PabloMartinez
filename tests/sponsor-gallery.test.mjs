import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseFragment } from 'parse5'
import { matchesImageSignature, sponsorFromDrive, sponsorOwnerEmails, validSponsorManifest } from '../lib/sponsor-media.mjs'
import { syncSponsors } from '../scripts/sponsor-sync-worker.mjs'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/9xkAAAAASUVORK5CYII=', 'base64')
const checksum = createHash('md5').update(png).digest('hex')
const file = { id: 'drive_logo_2026', name: 'Nueva marca.png', mimeType: 'image/png',
  size: String(png.length), md5Checksum: checksum, createdTime: '2026-10-28T00:00:00Z',
  owners: [{ emailAddress: sponsorOwnerEmails[0] }] }

test('JPEG accepts the observed WhatsApp JFXX trailer while rejecting arbitrary or truncated trailers', () => {
  const jpeg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex')
  const trailer = Buffer.from('ffe000124a465858005741000000000000000000', 'hex')
  assert.equal(matchesImageSignature(jpeg, 'image/jpeg'), true)
  assert.equal(matchesImageSignature(Buffer.concat([jpeg, trailer]), 'image/jpeg'), true)
  assert.equal(matchesImageSignature(Buffer.concat([jpeg, trailer, trailer]), 'image/jpeg'), true)
  assert.equal(matchesImageSignature(Buffer.concat([jpeg, trailer.subarray(0, -1)]), 'image/jpeg'), false)
  assert.equal(matchesImageSignature(Buffer.concat([jpeg, Buffer.from('<script>alert(1)</script>')]), 'image/jpeg'), false)
  const oversized = Buffer.from(trailer); oversized.writeUInt16BE(65535, 2)
  assert.equal(matchesImageSignature(Buffer.concat([jpeg, oversized]), 'image/jpeg'), false)
  assert.equal(matchesImageSignature(jpeg.subarray(0, -2), 'image/jpeg'), false)
})

test('only owner-uploaded bounded raster images are eligible', () => {
  assert.equal(sponsorFromDrive(file)?.name, 'Nueva marca')
  assert.equal(sponsorFromDrive({ ...file, owners: [{ emailAddress: sponsorOwnerEmails[1] }] })?.name, 'Nueva marca')
  assert.equal(sponsorFromDrive({ ...file, mimeType: 'image/svg+xml' }), null)
  assert.equal(sponsorFromDrive({ ...file, size: '9000000' }), null)
  assert.equal(sponsorFromDrive({ ...file, owners: [{ emailAddress: 'other@example.com' }] }), null)
})

test('Drive sync downloads an owner image and publishes an atomic manifest', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vas-sponsors-test-'))
  const previous = globalThis.fetch
  globalThis.fetch = async (url) => {
    const value = String(url)
    if (value.includes('?alt=media')) return new Response(png, { headers: { 'content-length': String(png.length) } })
    if (value.includes('/files?')) return Response.json({ files: [file] })
    return Response.json({ id: '1-ab3D4gRzZ_DHzfvssBR-LnfLPOS6i68',
      mimeType: 'application/vnd.google-apps.folder', owners: [{ emailAddress: sponsorOwnerEmails[0] }] })
  }
  try {
    const manifest = await syncSponsors('test-token', root)
    assert.equal(manifest.files.length, 1)
    assert.equal(validSponsorManifest(manifest), true)
    assert.deepEqual(await readFile(join(root, manifest.files[0].filename)), png)
    assert.deepEqual(JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')), manifest)
  } finally { globalThis.fetch = previous; await rm(root, { recursive: true, force: true }) }
})

test('published HTML uses one uniform grid for all original brands and avoids ad-blocked class names', async () => {
  const html = await readFile(new URL('../public/pagina principal con efecto/index.html', import.meta.url), 'utf8')
  const section = html.slice(html.indexOf('<section class="sponsors"'), html.indexOf('</section>', html.indexOf('<section class="sponsors"')))
  const grid = parseFragment(section.match(/<ul class="brand-grid"[\s\S]*?<\/ul>/)[0]).childNodes[0]
  const cards = grid.childNodes.filter(node => node.tagName === 'li').map(node => node.childNodes[0])
  assert.deepEqual(cards.map(card => card.attrs.find(attr => attr.name === 'data-brand-name')?.value), [
    'Mila Club', 'Paseo Alma Verde', 'Cabildo Casual Bar', 'Las Kalas Rental Suites',
  ])
  assert.ok(cards.every(card => card.attrs.find(attr => attr.name === 'class')?.value.startsWith('brand-card')))
  assert.ok(cards.slice(0, 3).every(card => card.tagName === 'a'))
  assert.equal(cards[3].tagName, 'div')
  assert.doesNotMatch(section, /featured-brand/)
  assert.doesNotMatch(section, /class="[^"]*\bsponsor(?:-link)?\b/)
})
