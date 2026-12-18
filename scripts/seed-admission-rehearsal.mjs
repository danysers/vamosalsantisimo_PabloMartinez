import pg from 'pg'
import { rehearsalDocument, rehearsalDocumentHash, rehearsalName, rehearsalQrHash } from '../lib/admission-rehearsal-keys.mjs'
import { createRegistrationQr } from '../lib/registration-qr.ts'

const { APP_SURFACE, DATABASE_URL, WORKSHOP_EVENT_SLUG: eventSlug } = process.env
const [grantOption, username, ...extra] = process.argv.slice(2)
if (APP_SURFACE !== 'panel' || !DATABASE_URL || !eventSlug || extra.length ||
    (grantOption && (grantOption !== '--grant' || !/^[a-z0-9_]{3,30}$/.test(username || '')))) {
  throw new Error('Run on the workshop panel. Optional argument: --grant <verified local username>')
}

const db = new pg.Client({ connectionString: DATABASE_URL })
await db.connect()
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ')
  await db.query('SELECT pg_advisory_xact_lock(2026, 1216)')
  const { rows } = await db.query(`SELECT r.id, r.reference, r.creation_key,
    COALESCE(NULLIF(trim(concat_ws(' ',i.first_name,i.last_name)),''),r.name) AS name,
    i.document_number,c.token_hash
    FROM public.registrations r JOIN public.workshops w ON w.id=r.workshop_id
    JOIN public.events e ON e.id=w.event_id
    LEFT JOIN public.registration_intakes i ON i.registration_id=r.id
    LEFT JOIN public.accreditation_credentials c ON c.registration_id=r.id AND c.revoked_at IS NULL AND c.expires_at > now()
    WHERE e.slug=$1 AND public.registration_is_current(r.id)`, [eventSlug])
  if (!rows.length) throw new Error('No active workshop registrations found')

  let copied = 0
  for (const row of rows) {
    const document = rehearsalDocument(row.document_number || '')
    const qrHash = /^[A-Za-z0-9_-]{10,48}$/.test(row.reference)
      ? rehearsalQrHash(createRegistrationQr(row.id, row.reference, row.creation_key)) : null
    const status = await db.query(`INSERT INTO admission_rehearsal.attendees
      (id,event_slug,name,search_name,document_hash,document_last_four,registration_qr_hash,accreditation_qr_hash)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (event_slug,id) DO NOTHING`,
    [row.id, eventSlug, row.name, rehearsalName(row.name), document && rehearsalDocumentHash(document, eventSlug),
      document?.slice(-4), qrHash, row.token_hash])
    copied += status.rowCount
  }
  if (grantOption) {
    const { rows: operators } = await db.query(`SELECT a.id FROM public.admin_users a JOIN public."user" u ON u.id=a.auth_user_id
      WHERE u.username=$1 AND u.role='admin' AND NOT COALESCE(u.banned,false) AND NOT a.disabled
      AND EXISTS (SELECT 1 FROM public.account link WHERE link.user_id=u.id AND link.provider_id='authentik')`, [username])
    if (operators.length !== 1) throw new Error('The grant requires one verified, active panel account')
    await db.query('INSERT INTO admission_rehearsal.operators (operator_id) VALUES ($1) ON CONFLICT DO NOTHING', [operators[0].id])
  }
  await db.query('COMMIT')
  console.log(JSON.stringify({ activeRegistrations: rows.length, copied, accessGranted: Boolean(grantOption) }))
} catch (error) {
  await db.query('ROLLBACK')
  throw error
} finally { await db.end() }
