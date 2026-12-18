import Link from 'next/link'
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { NextRequest } from 'next/server'
import { authorizeLiveAdmission } from '../../../lib/admission-live'
import AdmissionRehearsal from '../ingreso-prueba/rehearsal'
import styles from '../ingreso-prueba/rehearsal.module.css'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Control de ingreso | Taller de Pablo Martínez', robots: { index: false, follow: false } }

export default async function AdmissionPage() {
  const access = await authorizeLiveAdmission(new NextRequest(new URL('/admin/ingreso', process.env.BETTER_AUTH_URL || 'http://localhost'),
    { headers: await headers() }), false)
  if ('response' in access) {
    if (access.response.status === 401) redirect('/admin')
    notFound()
  }
  return <div className={styles.surface}><main className={styles.page}>
    <header className={styles.header}>
      <Link href={access.role === 'sponsor' ? '/admin/sponsors' : '/admin'}>← Panel del taller</Link>
      <h1>Control de ingreso</h1>
      <span>Taller de Pablo Martínez · Asistencia oficial</span>
    </header>
    <AdmissionRehearsal live />
  </main></div>
}
