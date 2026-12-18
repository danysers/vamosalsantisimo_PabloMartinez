import type { Metadata } from 'next'
import { asc, eq } from 'drizzle-orm'
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { NextRequest } from 'next/server'
import { authorizeOperator } from '../../../lib/admin-api'
import { canAccessRehearsal } from '../../../lib/admission-rehearsal'
import { getDb } from '../../../lib/db'
import { events, workshopSponsors } from '../../../lib/schema'
import { matchOriginalSponsor, originalSponsors, sponsorMediaFilename } from '../../../lib/sponsor-catalog.mjs'
import { sponsorWebsite } from '../../../lib/sponsor-links.mjs'
import AdminWorkspace from '../admin-workspace'
import SponsorsPanel, { type SponsorRecord } from './sponsors-panel'
import '../admin.css'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Sponsors del taller', robots: { index: false, follow: false } }

export default async function SponsorsPage() {
  if (process.env.APP_SURFACE !== 'panel') notFound()
  const access = await authorizeOperator(new NextRequest(new URL('/admin/sponsors', process.env.BETTER_AUTH_URL || 'http://localhost'),
    { headers: await headers() }), ['sponsor'], false)
  if ('response' in access) { if (access.response.status === 401) redirect('/admin'); notFound() }

  const db = getDb()
  const [event] = await db.select({ id: events.id }).from(events).where(eq(events.slug, access.eventSlug)).limit(1)
  if (!event) notFound()
  const sponsors = await db.select({ id: workshopSponsors.id, brandName: workshopSponsors.brandName,
    ownerName: workshopSponsors.ownerName, websiteUrl: workshopSponsors.websiteUrl, logoDriveFileId: workshopSponsors.logoDriveFileId,
    legacyKey: workshopSponsors.legacyKey, logoChecksum: workshopSponsors.logoChecksum, logoMimeType: workshopSponsors.logoMimeType,
    phone: workshopSponsors.phone, email: workshopSponsors.email,
    announcement: workshopSponsors.announcement, updatedAt: workshopSponsors.updatedAt })
    .from(workshopSponsors).where(eq(workshopSponsors.eventId, event.id))
    .orderBy(asc(workshopSponsors.brandName), asc(workshopSponsors.createdAt)).limit(100)
  const registered = new Set(sponsors.map(row => matchOriginalSponsor(row.brandName, row.legacyKey)?.key))
  const missing = originalSponsors.filter(row => !registered.has(row.key))
  const rows: SponsorRecord[] = sponsors.map(({ logoChecksum, logoMimeType, legacyKey, ...row }) => ({ ...row,
    websiteUrl: sponsorWebsite(row.websiteUrl), updatedAt: row.updatedAt.toISOString(),
    logoUrl: logoChecksum ? `/api/public/sponsors/media/${sponsorMediaFilename(row.id, logoChecksum, logoMimeType)}` :
      matchOriginalSponsor(row.brandName, legacyKey)?.image ?? null }))

  return <AdminWorkspace title="Sponsors" description="Cargá los datos privados de contacto y el logo de cada sponsor del taller."
    section="sponsors" role={access.role} canManageWorkshop={false} canAccessSponsors canRehearse={await canAccessRehearsal(access)}>
    <p className="admin-context-note">Podés completar la ficha de una marca que ya aparece en la web, usando su logo actual. El enlace de la marca se publica en la web. El contacto y el texto del día quedan privados.</p>
    <SponsorsPanel sponsors={rows} missing={missing} />
  </AdminWorkspace>
}
