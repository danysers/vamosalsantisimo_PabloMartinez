import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { normalizeSponsorFields, sponsorLogoFilename, validateSponsorLogo } from '../lib/sponsor-admin.mjs'
import { driveAccessToken, SponsorDriveError, uploadSponsorLogo } from '../lib/sponsor-drive-upload.mjs'
import { sponsorFolderId } from '../lib/sponsor-media.mjs'
import { matchOriginalSponsor, originalSponsors } from '../lib/sponsor-catalog.mjs'

const require = createRequire(import.meta.url)
const sharp = createRequire(require.resolve('next/package.json'))('sharp')
const trustedOwner = { emailAddress: 'danysers@gmail.com' }
const image = () => sharp({ create: { width: 2, height: 2, channels: 4, background: '#245fc5' } }).png().toBuffer()

test('sponsor fields require brand and titular and accept a pending website without a placeholder', () => {
  assert.deepEqual(normalizeSponsorFields({ brandName: '  Alma Verde ', ownerName: ' Titular Uno ', websiteUrl: ' https://instagram.com/almaverde ', phone: '', email: ' CONTACTO@EXAMPLE.COM ', announcement: ' Gracias  ' }), {
    value: { brandName: 'Alma Verde', ownerName: 'Titular Uno', websiteUrl: 'https://instagram.com/almaverde', phone: null, email: 'contacto@example.com', announcement: 'Gracias' },
  })
  assert.match(normalizeSponsorFields({ brandName: '', ownerName: 'Titular' }).error, /marca es obligatorio/)
  assert.match(normalizeSponsorFields({ brandName: 'Marca', ownerName: '' }).error, /titular es obligatorio/)
  for (const websiteUrl of ['', 'https://vamosalsantisimo.com/', 'https://www.vamosalsantisimo.com/']) {
    assert.equal(normalizeSponsorFields({ brandName: 'Marca', ownerName: 'Titular', websiteUrl }).value.websiteUrl, null)
  }
  for (const websiteUrl of ['javascript:alert(1)', 'http://example.com', 'https://user:pass@example.com', 'https://127.0.0.1', 'https://localhost', 'https://example.com/\nother']) {
    assert.match(normalizeSponsorFields({ brandName: 'Marca', ownerName: 'Titular', websiteUrl }).error, /URL pública HTTPS válida/)
  }
  assert.match(normalizeSponsorFields({ brandName: 'Marca', ownerName: 'Titular', websiteUrl: 'https://example.com', email: 'no-es-correo' }).error, /correo válido/)
})

test('legacy sponsor identity survives a rename and recognizes older gallery labels', () => {
  assert.equal(originalSponsors.length, 6)
  assert.equal(matchOriginalSponsor('Cabildo actualizado', 'cabildo').name, 'Cabildo Casual Bar')
  assert.equal(matchOriginalSponsor('Jose Motos', null).key, 'jose-motos')
  assert.equal(matchOriginalSponsor('logos sponsors 2025', null).name, 'MALCOM')
})

test('sponsor logo validator accepts bounded static raster formats only', async () => {
  const png = await image()
  const result = await validateSponsorLogo('image/png', png)
  assert.equal(result.mimeType, 'image/webp')
  assert.equal(result.sizeBytes, result.bytes.length)
  assert.equal((await sharp(result.bytes).metadata()).format, 'webp')
  assert.match((await validateSponsorLogo('image/jpeg', png)).error, /no coincide/)
  assert.match((await validateSponsorLogo('image/svg+xml', png)).error, /PNG, JPG o WebP/)
  assert.match((await validateSponsorLogo('image/png', Buffer.alloc(12 * 1024 * 1024 + 1))).error, /12 MiB/)
})

test('Drive filename sanitization prevents path and extension injection', () => {
  assert.equal(sponsorLogoFilename(' Marca/Uno?. ', 'image/png'), 'Marca Uno.png')
  assert.equal(sponsorLogoFilename('Marca', 'image/svg+xml'), null)
})

test('Drive token exchange uses configured OAuth secrets and returns only access token', async () => {
  let request
  const token = await driveAccessToken({ env: { DRIVE_OAUTH_CLIENT_ID: 'client', DRIVE_OAUTH_CLIENT_SECRET: 'secret', DRIVE_OAUTH_REFRESH_TOKEN: 'refresh' },
    fetchImpl: async (url, options) => { request = { url, options }; return Response.json({ access_token: 'access' }) } })
  assert.equal(token, 'access')
  assert.equal(request.url, 'https://oauth2.googleapis.com/token')
  assert.equal(new URLSearchParams(request.options.body).get('refresh_token'), 'refresh')
  await assert.rejects(() => driveAccessToken({ env: {}, fetchImpl: async () => Response.json({ access_token: 'unused' }) }),
    error => error instanceof SponsorDriveError && error.stage === 'config_drive_oauth_client_id')
  await assert.rejects(() => driveAccessToken({ env: { DRIVE_OAUTH_CLIENT_ID: 'client', DRIVE_OAUTH_CLIENT_SECRET: 'secret', DRIVE_OAUTH_REFRESH_TOKEN: 'refresh' },
    fetchImpl: async () => Response.json({ error: 'invalid_grant' }, { status: 400 }) }),
    error => error instanceof SponsorDriveError && error.stage === 'oauth_refresh' && error.status === 400 && !error.message.includes('invalid_grant'))
})

test('Drive logo upload validates the folder and checks uploaded owner and checksum', async () => {
  const png = await image()
  const calls = []
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options })
    if (String(url).includes(`/files/${sponsorFolderId}?`)) return Response.json({ id: sponsorFolderId,
      mimeType: 'application/vnd.google-apps.folder', trashed: false, owners: [trustedOwner] })
    return Response.json({ id: 'sponsor-file-12345', name: 'Marca.png', size: String(png.length),
      md5Checksum: createHash('md5').update(png).digest('hex'), mimeType: 'image/png', owners: [trustedOwner] })
  }
  const file = await uploadSponsorLogo({ name: 'Marca.png', mimeType: 'image/png', bytes: png, token: 'access', fetchImpl })
  assert.deepEqual(file, { id: 'sponsor-file-12345', name: 'Marca.png', mimeType: 'image/png', sizeBytes: png.length })
  assert.equal(calls.length, 2)
  assert.equal(calls[1].options.method, 'POST')
  assert.match(calls[1].options.body.toString(), new RegExp(sponsorFolderId))
  assert.match(calls[1].options.headers['Content-Type'], /multipart\/related/)
})

test('Drive upload refuses a folder not owned by an authorized account', async () => {
  const png = await image()
  let uploadCalled = false
  const fetchImpl = async (url) => {
    if (String(url).includes(`/files/${sponsorFolderId}?`)) return Response.json({ id: sponsorFolderId,
      mimeType: 'application/vnd.google-apps.folder', trashed: false, owners: [{ emailAddress: 'unknown@example.com' }] })
    uploadCalled = true
    return Response.json({})
  }
  await assert.rejects(() => uploadSponsorLogo({ name: 'Marca.png', mimeType: 'image/png', bytes: png, token: 'access', fetchImpl }),
    error => error instanceof SponsorDriveError && error.stage === 'folder_validation')
  assert.equal(uploadCalled, false)
})
