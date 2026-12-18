import 'server-only'
import { sql } from 'drizzle-orm'
import type { NextRequest } from 'next/server'
import { authorizeOperator, privateReply } from './admin-api'
import { canAccessRehearsal } from './admission-rehearsal'
import { rehearsalDocument, rehearsalName } from './admission-rehearsal-keys.mjs'
import { hashAccreditationQr } from './accreditation-token'
import { registrationQrReference, verifyRegistrationQr } from './registration-qr'
import { admitAccreditation } from './accreditation-workflow'
import { getDb } from './db'

export async function authorizeLiveAdmission(request: NextRequest, requireOrigin = true) {
  const access = await authorizeOperator(request, ['configuration','registration_operator','admission_operator','sponsor'], requireOrigin)
  if ('response' in access) return access
  if (access.role === 'sponsor' && !await canAccessRehearsal(access)) return { response: privateReply({ error: 'Acceso no autorizado.' }, 403) }
  if (process.env.ADMISSION_SCAN_ENABLED !== '1') return { response: privateReply({ error: 'El ingreso todavía no está habilitado.' }, 503) }
  return access
}

export type LiveAttendee = { id: string; name: string; documentLastFour: string | null; present: boolean; eligible: boolean }
type Lookup = { qr: string } | { query: string } | { id: string }

export async function findLiveAttendees(eventSlug: string, lookup: Lookup): Promise<LiveAttendee[]> {
  let filter
  let printedReference: string | null = null
  if ('qr' in lookup) {
    printedReference = registrationQrReference(lookup.qr)
    if (printedReference) filter = sql`r.reference=${printedReference}`
    else {
      let hash: string
      try { hash = hashAccreditationQr(lookup.qr) } catch { return [] }
      filter = sql`c.token_hash=${hash}`
    }
  } else if ('id' in lookup) filter = sql`r.id=${lookup.id}`
  else {
    const document = rehearsalDocument(lookup.query)
    const name = rehearsalName(lookup.query)
    if (!document && name.length < 2) return []
    const normalizedName = sql`trim(regexp_replace(regexp_replace(lower(normalize(r.name,NFD)), '[̀-ͯ]', '', 'g'), '[^[:alnum:]]+', ' ', 'g'))`
    filter = document
      ? sql`regexp_replace(upper(i.document_number), '[.[:space:]-]', '', 'g')=${document}`
      : sql`NOT EXISTS (
        SELECT 1 FROM unnest(string_to_array(${name},' ')) AS term(value)
        WHERE NOT EXISTS (SELECT 1 FROM unnest(string_to_array(${normalizedName},' ')) AS word(value)
          WHERE starts_with(word.value,term.value)))`
  }
  const { rows } = await getDb().execute<LiveAttendee & { reference: string; creationKey: string }>(sql`
    SELECT r.id,r.name,right(regexp_replace(i.document_number,'[.[:space:]-]','','g'),4) AS "documentLastFour",
      ci.registration_id IS NOT NULL AS present,
      (r.status='confirmed' AND NOT r.accreditation_blocked AND c.id IS NOT NULL AND c.expires_at>now()
        AND CASE c.reason WHEN 'paid' THEN registration_has_approved_payment(r.id)
          WHEN 'assistance_approved' THEN EXISTS(SELECT 1 FROM assistance_requests a WHERE a.registration_id=r.id AND a.status='approved')
          WHEN 'waived' THEN EXISTS(SELECT 1 FROM fee_waivers f WHERE f.registration_id=r.id AND f.revoked_at IS NULL)
          ELSE false END) AS eligible,
      r.reference,r.creation_key AS "creationKey"
    FROM registrations r JOIN workshops w ON w.id=r.workshop_id JOIN events e ON e.id=w.event_id
    LEFT JOIN registration_intakes i ON i.registration_id=r.id
    LEFT JOIN accreditation_credentials c ON c.registration_id=r.id AND c.revoked_at IS NULL
    LEFT JOIN check_ins ci ON ci.registration_id=r.id
    WHERE e.slug=${eventSlug} AND w.live_started_at IS NOT NULL AND registration_is_current(r.id)
      AND r.status<>'cancelled' AND ${filter}
    ORDER BY r.normalized_name,r.id LIMIT 16
  `)
  return rows.filter(row => !printedReference || ('qr' in lookup &&
    verifyRegistrationQr(lookup.qr,row.id,row.reference,row.creationKey)))
    .map(({id,name,documentLastFour,present,eligible}) => ({id,name,documentLastFour,present,eligible}))
}

export async function markLivePresent(eventSlug: string, id: string, operatorId: string) {
  const result = await admitAccreditation(getDb(), { registrationId: id, eventSlug, operatorId, entryPoint: 'Ingreso taller' })
  if (result.code !== 200 && result.body.result !== 'already_admitted') return result
  const [attendee] = await findLiveAttendees(eventSlug, { id })
  return attendee ? { code: 200, body: { attendee } } : { code: 404, body: { error: 'Inscripción no disponible.' } }
}
