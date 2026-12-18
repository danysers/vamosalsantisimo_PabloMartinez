import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { privateReply } from '../../../../lib/admin-api'
import { authorizeLiveAdmission, findLiveAttendees, markLivePresent } from '../../../../lib/admission-live'
import { readSmallJson } from '../../../../lib/read-small-json'

const requestBody = z.discriminatedUnion('action', [
  z.object({ action: z.literal('scan'), qr: z.string().trim().min(1).max(120) }).strict(),
  z.object({ action: z.literal('search'), query: z.string().trim().min(2).max(120) }).strict(),
  z.object({ action: z.literal('present'), id: z.uuid() }).strict(),
])

export async function POST(request: NextRequest) {
  try {
    const access = await authorizeLiveAdmission(request)
    if ('response' in access) return access.response
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return privateReply({ error: 'Solicitud inválida.' }, 400)
    const parsed = requestBody.safeParse(await readSmallJson(request, 1024).catch(() => null))
    if (!parsed.success) return privateReply({ error: 'Revisá los datos y volvé a intentar.' }, 400)
    if (parsed.data.action === 'present') {
      const result = await markLivePresent(access.eventSlug, parsed.data.id, access.operatorId)
      return privateReply(result.body, result.code)
    }
    const attendees = await findLiveAttendees(access.eventSlug, parsed.data)
    return privateReply({ attendees }, 200)
  } catch {
    return privateReply({ error: 'No pudimos consultar el ingreso. Volvé a intentar.' }, 503)
  }
}
