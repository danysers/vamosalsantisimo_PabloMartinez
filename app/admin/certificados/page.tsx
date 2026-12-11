import type {Metadata} from 'next'
import {headers} from 'next/headers'
import {notFound,redirect} from 'next/navigation'
import {NextRequest} from 'next/server'
import {authorizeOperator} from '../../../lib/admin-api'
import {certificateList,certificateRoles} from '../../../lib/certificates'
import {getDb} from '../../../lib/db'
import AdminWorkspace from '../admin-workspace'
import CertificatesPanel from './certificates-panel'
import '../admin.css'
export const dynamic='force-dynamic'
export const metadata:Metadata={title:'Certificados del taller',robots:{index:false,follow:false}}
export default async function CertificatesPage() {
 if(process.env.APP_SURFACE!=='panel'||process.env.CERTIFICATES_ENABLED!=='1')notFound()
 const access=await authorizeOperator(new NextRequest(new URL('/admin/certificados',process.env.BETTER_AUTH_URL||'http://localhost'),{headers:await headers()}),[...certificateRoles],false)
 if('response' in access){if(access.response.status===401)redirect('/admin');notFound()}
 const initial=await certificateList(getDb(),access.eventSlug)
 return <AdminWorkspace title="Certificados" description="Generá los certificados de participación y guardá cada PDF en la carpeta de OneDrive configurada." section="certificates" role={access.role} canManageWorkshop={access.role==='configuration'} canAccessSponsors={access.canAccessSponsors}>
  <CertificatesPanel initial={initial}/>
 </AdminWorkspace>
}
