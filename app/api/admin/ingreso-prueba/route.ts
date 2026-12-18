import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { privateReply } from '../../../../lib/admin-api'
import { authorizeRehearsal, findRehearsalAttendees, markRehearsalPresent } from '../../../../lib/admission-rehearsal'
import { readSmallJson } from '../../../../lib/read-small-json'

const requestBody = z.discriminatedUnion('action', [
  z.object({ action: z.literal('scan'), qr: z.string().trim().min(1).max(120) }).strict(),
  z.object({ action: z.literal('search'), query: z.string().trim().min(2).max(120) }).strict(),
  z.object({ action: z.literal('present'), id: z.uuid() }).strict(),
])

export async function POST(request: NextRequest) {
  try {
    const access = await authorizeRehearsal(request)
    if ('response' in access) return access.response
    if (process.env.ADMISSION_SCAN_ENABLED === '1') return privateReply({ error: 'Usá el módulo de ingreso oficial.' }, 409)
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return privateReply({ error: 'Solicitud inválida.' }, 400)
    const parsed = requestBody.safeParse(await readSmallJson(request, 1024).catch(() => null))
    if (!parsed.success) return privateReply({ error: 'Revisá los datos y volvé a intentar.' }, 400)
    const body = parsed.data
    if (body.action === 'present') {
      const attendee = await markRehearsalPresent(access.eventSlug, body.id, access.operatorId)
      return attendee ? privateReply({ attendee }, 200) : privateReply({ error: 'Esa persona no aparece en esta copia.' }, 404)
    }
    const attendees = await findRehearsalAttendees(access.eventSlug, body)
    return privateReply({ attendees }, 200)
  } catch {
    return privateReply({ error: 'No pudimos conectar con el modo de prueba. Volvé a intentar.' }, 503)
  }
}
