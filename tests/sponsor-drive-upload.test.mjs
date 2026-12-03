import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { uploadSponsorLogo, SponsorDriveError } from '../lib/sponsor-drive-upload.mjs'
import { sponsorFolderId, sponsorOwnerEmails } from '../lib/sponsor-media.mjs'

const [trustedOwner] = sponsorOwnerEmails
const fileId = 'sponsor-file-1234567890'

function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
}

test('updates an existing logo when Drive omits parents but folder listing confirms membership', async () => {
  const bytes = Buffer.from('verified logo bytes')
  const checksum = createHash('md5').update(bytes).digest('hex')
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(url)
    calls.push({ url: parsed, options })
    if (parsed.pathname === `/drive/v3/files/${sponsorFolderId}`) {
      return json({ id: sponsorFolderId, mimeType: 'application/vnd.google-apps.folder', trashed: false,
        owners: [{ emailAddress: trustedOwner }] })
    }
    if (parsed.pathname === `/drive/v3/files/${fileId}`) {
      // This matches the production response observed with the limited OAuth scope.
      return json({ id: fileId, name: 'Sponsor.png', mimeType: 'image/png', trashed: false,
        owners: [{ emailAddress: trustedOwner }] })
    }
    if (parsed.pathname === '/drive/v3/files' && parsed.searchParams.has('q')) {
      assert.match(parsed.searchParams.get('q'), new RegExp(`'${sponsorFolderId}' in parents`))
      assert.equal(parsed.searchParams.has('pageToken'), calls.length === 4)
      if (!parsed.searchParams.has('pageToken')) return json({ files: [], nextPageToken: 'page-two' })
      assert.equal(parsed.searchParams.get('pageToken'), 'page-two')
      return json({ files: [{ id: fileId }] })
    }
    if (parsed.pathname === `/upload/drive/v3/files/${fileId}`) {
      assert.equal(options.method, 'PATCH')
      return json({ id: fileId, name: 'Sponsor.png', mimeType: 'image/png', size: bytes.length,
        md5Checksum: checksum, owners: [{ emailAddress: trustedOwner }] })
    }
    throw new Error(`Unexpected request ${parsed.pathname}`)
  }

  const result = await uploadSponsorLogo({ fileId, name: 'Sponsor.png', mimeType: 'image/png', bytes,
    token: 'not-logged', fetchImpl })

  assert.equal(result.id, fileId)
  assert.equal(calls.filter(call => call.url.pathname === '/drive/v3/files').length, 2)
  assert.equal(calls.at(-1).options.method, 'PATCH')
})

test('rejects an existing file absent from the configured folder listing', async () => {
  const bytes = Buffer.from('logo')
  const fetchImpl = async url => {
    const parsed = new URL(url)
    if (parsed.pathname === `/drive/v3/files/${sponsorFolderId}`) {
      return json({ id: sponsorFolderId, mimeType: 'application/vnd.google-apps.folder', trashed: false,
        owners: [{ emailAddress: trustedOwner }] })
    }
    if (parsed.pathname === `/drive/v3/files/${fileId}`) {
      return json({ id: fileId, name: 'Sponsor.png', mimeType: 'image/png', trashed: false,
        owners: [{ emailAddress: trustedOwner }] })
    }
    if (parsed.pathname === '/drive/v3/files' && parsed.searchParams.has('q')) return json({ files: [] })
    throw new Error(`Unexpected request ${parsed.pathname}`)
  }

  await assert.rejects(
    uploadSponsorLogo({ fileId, name: 'Sponsor.png', mimeType: 'image/png', bytes, token: 'not-logged', fetchImpl }),
    error => error instanceof SponsorDriveError && error.stage === 'existing_file_validation',
  )
})
