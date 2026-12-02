import { sponsorWebsite } from '../../../lib/sponsor-links.mjs'
import { matchOriginalSponsor, originalSponsors } from '../../../lib/sponsor-catalog.mjs'

const panelOrigin = 'https://paneltaller2026.vamosalsantisimo.com'
const legacy = originalSponsors.filter(sponsor => sponsor.id)
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  if (process.env.APP_SURFACE === 'panel') return new Response('Not found', { status: 404 })
  try {
    const response = await fetch(`${panelOrigin}/api/public/sponsors`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
    if (!response.ok) throw new Error('Sponsor panel unavailable')
    const data = await response.json()
    if (!data || data.available !== true || !Array.isArray(data.sponsors) || data.sponsors.length > 80) throw new Error('Invalid sponsor feed')
    const sponsors = data.sponsors.map((sponsor: { name: string; href?: unknown; legacyKey?: string }) => ({ ...sponsor,
      href: sponsorWebsite(sponsor.href) }))
    const registered = new Set(sponsors.map((sponsor: { name: string; legacyKey?: string }) => matchOriginalSponsor(sponsor.name, sponsor.legacyKey)?.key))
    return Response.json({ ...data, sponsors: [...sponsors, ...legacy.filter(item => !registered.has(item.key))] },
      { headers: { 'Cache-Control': 'no-store' } })
  } catch { return Response.json({ available: true, links: [], sponsors: legacy }, { headers: { 'Cache-Control': 'no-store' } }) }
}
