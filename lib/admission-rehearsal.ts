import 'server-only'
import { sql } from 'drizzle-orm'
import type { NextRequest } from 'next/server'
import { authorizeOperator, privateReply, type OperatorRole } from './admin-api'
import { rehearsalDocument, rehearsalDocumentHash, rehearsalName, rehearsalQrHash } from './admission-rehearsal-keys.mjs'
import { getDb } from './db'

type Access = { operatorId: string; role: OperatorRole }
const rehearsalRoles: OperatorRole[] = ['configuration', 'registration_operator', 'admission_operator', 'sponsor']

export async function canAccessRehearsal(access: Access) {
  if (access.role === 'configuration') return true
  const grants = await getDb().execute(sql`SELECT 1 FROM admission_rehearsal.operators WHERE operator_id=${access.operatorId}`)
  return grants.rows.length === 1
}

export async function authorizeRehearsal(request: NextRequest, requireOrigin = true) {
  const access = await authorizeOperator(request, rehearsalRoles, requireOrigin)
  if ('response' in access) return access
  if (!await canAccessRehearsal(access)) return { response: privateReply({ error: 'Acceso no autorizado.' }, 403) }
  return access
}

export type RehearsalAttendee = { id: string; name: string; documentLastFour: string | null; present: boolean }
const attendeeFields = sql`id, name, document_last_four AS "documentLastFour", present_at IS NOT NULL AS present`

export async function findRehearsalAttendees(eventSlug: string, lookup: { qr: string } | { query: string }) {
  const db = getDb()
  if ('qr' in lookup) {
    const { qr } = lookup
    if (!/^(?:VAS1\.[A-Za-z0-9_-]{43}|VASR1\.[A-Za-z0-9_-]{10,48}\.[A-Za-z0-9_-]{43})$/.test(qr)) return []
    const column = qr.startsWith('VAS1.') ? sql`accreditation_qr_hash` : sql`registration_qr_hash`
    const { rows } = await db.execute<RehearsalAttendee>(sql`SELECT ${attendeeFields}
      FROM admission_rehearsal.attendees WHERE event_slug=${eventSlug} AND ${column}=${rehearsalQrHash(qr)} LIMIT 1`)
    return rows
  }

  const document = rehearsalDocument(lookup.query)
  const name = rehearsalName(lookup.query)
  if (!document && name.length < 2) return []
  const match = document
    ? sql`document_hash=${rehearsalDocumentHash(document, eventSlug)}`
    : sql`NOT EXISTS (
        SELECT 1 FROM unnest(string_to_array(${name}, ' ')) AS term(value)
        WHERE NOT EXISTS (SELECT 1 FROM unnest(string_to_array(search_name, ' ')) AS word(value)
          WHERE starts_with(word.value, term.value)))`
  const { rows } = await db.execute<RehearsalAttendee>(sql`SELECT ${attendeeFields} FROM admission_rehearsal.attendees
    WHERE event_slug=${eventSlug} AND ${match} ORDER BY search_name, id LIMIT 16`)
  return rows
}

export async function markRehearsalPresent(eventSlug: string, id: string, operatorId: string) {
  const db = getDb()
  const { rows: [admitted] } = await db.execute<RehearsalAttendee>(sql`UPDATE admission_rehearsal.attendees
    SET present_at=now(),present_by=${operatorId}
    WHERE event_slug=${eventSlug} AND id=${id} AND present_at IS NULL RETURNING ${attendeeFields}`)
  if (admitted) return admitted
  const { rows: [existing] } = await db.execute<RehearsalAttendee>(sql`SELECT ${attendeeFields}
    FROM admission_rehearsal.attendees WHERE event_slug=${eventSlug} AND id=${id}`)
  return existing
}
