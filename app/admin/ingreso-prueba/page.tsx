import Link from 'next/link'
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { NextRequest } from 'next/server'
import { authorizeRehearsal } from '../../../lib/admission-rehearsal'
import AdmissionRehearsal from './rehearsal'
import styles from './rehearsal.module.css'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Prueba de ingreso | Taller de Pablo Martínez', robots: { index: false, follow: false } }

export default async function RehearsalPage() {
  if (process.env.APP_SURFACE !== 'panel') notFound()
  if (process.env.ADMISSION_SCAN_ENABLED === '1') redirect('/admin/ingreso')
  const access = await authorizeRehearsal(new NextRequest(new URL('/admin/ingreso-prueba', process.env.BETTER_AUTH_URL || 'http://localhost'),
    { headers: await headers() }), false)
  if ('response' in access) {
    if (access.response.status === 401) redirect('/admin')
    notFound()
  }
  return <div className={styles.surface}><main className={styles.page}>
    <header className={styles.header}>
      <Link href={access.role === 'sponsor' ? '/admin/sponsors' : '/admin'}>← Panel del taller</Link>
      <p>Modo de prueba</p>
      <h1>Prueba de ingreso</h1>
      <span>Taller de Pablo Martínez · Las marcas se guardan en la copia de ensayo.</span>
    </header>
    <AdmissionRehearsal />
  </main></div>
}
