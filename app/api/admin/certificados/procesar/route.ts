import {NextRequest} from 'next/server'
import {privateReply} from '../../../../../lib/admin-api'
import {validCertificateWorkerToken} from '../../../../../lib/certificate-worker-auth.mjs'
import {processCertificate} from '../../../../../lib/certificates'
import {getDb} from '../../../../../lib/db'
export const runtime='nodejs'
export async function POST(request:NextRequest) {
 if(process.env.APP_SURFACE!=='panel'||process.env.CERTIFICATES_ENABLED!=='1'||!validCertificateWorkerToken(request.headers.get('x-certificate-worker-token'),process.env.BETTER_AUTH_SECRET))return privateReply({error:'No disponible.'},404)
 if(!process.env.WORKSHOP_EVENT_SLUG)return privateReply({error:'No configurado.'},503)
 try{return privateReply({worked:await processCertificate(getDb(),process.env.WORKSHOP_EVENT_SLUG)},200)}
 catch{console.error(JSON.stringify({event:'certificate_queue_unavailable'}));return privateReply({error:'Cola no disponible.'},503)}
}
