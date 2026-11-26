import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { flyerCacheDir, flyerFilenamePattern, maxFlyerBytes } from '../../../../../lib/flyer-media.mjs'
import { matchesImageSignature } from '../../../../../lib/sponsor-media.mjs'

export const runtime = 'nodejs'

export async function GET(_request: Request, context: { params: Promise<{ filename: string }> }) {
  const { filename } = await context.params
  if (!flyerFilenamePattern.test(filename)) return new Response('Not found', { status: 404 })
  try {
    const mimeType = filename.endsWith('.pdf') ? 'application/pdf' : 'image/png'
    // Older verified versions remain downloadable while an open tab refreshes.
    // This private directory contains only bounded, verified public flyer media.
    const path = join(flyerCacheDir, filename)
    const metadata = await stat(path)
    if (!metadata.isFile() || metadata.size > maxFlyerBytes) throw new Error('Invalid flyer size')
    const data = await readFile(path)
    const checksum = filename.match(/-([a-f0-9]{32})\.(?:png|pdf)$/)?.[1]
    const signatureValid = mimeType === 'image/png' ? matchesImageSignature(data, mimeType) : data.subarray(0, 5).toString() === '%PDF-'
    if (data.length !== metadata.size || !signatureValid ||
        createHash('md5').update(data).digest('hex') !== checksum) throw new Error('Flyer media changed')
    return new Response(new Uint8Array(data), { headers: { 'Content-Type': mimeType, 'Content-Length': String(data.length),
      ...(mimeType === 'application/pdf' ? { 'Content-Disposition': `attachment; filename="${filename.replace(/-[a-f0-9]{32}(?=\.pdf$)/, '')}"` } : {}),
      'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' } })
  } catch { return new Response('Not found', { status: 404 }) }
}
