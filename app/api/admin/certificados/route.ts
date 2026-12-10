import {NextRequest} from 'next/server'
import {z} from 'zod'
import {authorizeOperator,privateReply} from '../../../../lib/admin-api'
import {getDb} from '../../../../lib/db'
import {certificateList,queueCertificates,CertificateOperationError,certificateRoles} from '../../../../lib/certificates'
import {CertificateInputError} from '../../../../lib/certificate-renderer'
import {readSmallJson} from '../../../../lib/read-small-json'
export const runtime='nodejs'
const inputSchema=z.discriminatedUnion('action',[
 z.object({action:z.literal('manual'),id:z.uuid(),name:z.string().max(240)}).strict(),
 z.object({action:z.literal('confirmed'),reference:z.string().regex(/^[A-Za-z0-9_-]{10,80}$/)}).strict(),
 z.object({action:z.literal('batch')}).strict(),
 z.object({action:z.literal('retry'),id:z.uuid()}).strict(),
 z.object({action:z.literal('regenerate'),id:z.uuid(),name:z.string().max(240).optional()}).strict(),
])
export async function GET(request:NextRequest) {
 if(process.env.CERTIFICATES_ENABLED!=='1')return privateReply({error:'No disponible.'},404)
 const access=await authorizeOperator(request,[...certificateRoles],false);if('response' in access)return access.response
 try{return privateReply(await certificateList(getDb(),access.eventSlug),200)}catch{return privateReply({error:'No se pudieron consultar los certificados.'},503)}
}
export async function POST(request:NextRequest) {
 if(process.env.CERTIFICATES_ENABLED!=='1')return privateReply({error:'No disponible.'},404)
 const access=await authorizeOperator(request,[...certificateRoles]);if('response' in access)return access.response
 if(!request.headers.get('content-type')?.startsWith('application/json'))return privateReply({error:'Solicitud inválida.'},400)
 let raw:unknown
 try{raw=await readSmallJson(request,4096)}catch{return privateReply({error:'Solicitud inválida o demasiado grande.'},400)}
 const input=inputSchema.safeParse(raw);if(!input.success)return privateReply({error:'Revisá los datos del certificado.'},400)
 try {
  return privateReply(await queueCertificates(getDb(),access.eventSlug,access.operatorId,input.data),202)
 }catch(error){return privateReply({error:error instanceof CertificateInputError||error instanceof CertificateOperationError?error.message:'No se pudo encolar el certificado. Reintentá con la misma solicitud.'},error instanceof CertificateInputError?400:error instanceof CertificateOperationError?error.code:503)}
}
