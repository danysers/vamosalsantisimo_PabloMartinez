import { eq } from 'drizzle-orm'
import { getDb } from '../../../../lib/db'
import { events, workshopSponsors } from '../../../../lib/schema'
import { sponsorWebsite } from '../../../../lib/sponsor-links.mjs'
import { sponsorMediaFilename } from '../../../../lib/sponsor-catalog.mjs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  if (process.env.APP_SURFACE !== 'panel' || !process.env.WORKSHOP_EVENT_SLUG) return new Response('Not found', { status: 404 })
  try {
    const rows = await getDb().select({ id: workshopSponsors.id, name: workshopSponsors.brandName, href: workshopSponsors.websiteUrl,
      legacyKey: workshopSponsors.legacyKey,
      checksum: workshopSponsors.logoChecksum, mimeType: workshopSponsors.logoMimeType,
      size: workshopSponsors.logoSizeBytes })
      .from(workshopSponsors).innerJoin(events, eq(events.id, workshopSponsors.eventId))
      .where(eq(events.slug, process.env.WORKSHOP_EVENT_SLUG)).limit(80)
    const sponsors = rows.map(row => { const filename = sponsorMediaFilename(row.id, row.checksum, row.mimeType)
      return { id: row.id, name: row.name, href: sponsorWebsite(row.href), legacyKey: row.legacyKey, mimeType: row.mimeType, size: row.size, md5Checksum: row.checksum,
        image: `/api/sponsors/media/${filename}`, source: `/api/public/sponsors/media/${filename}` } })
    return Response.json({ available: true, links: [], sponsors }, { headers: { 'Cache-Control': 'no-store' } })
  } catch { return Response.json({ available: false, sponsors: [] }, { status: 503, headers: { 'Cache-Control': 'no-store' } }) }
}
