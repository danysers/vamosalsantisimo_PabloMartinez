import {NextRequest} from 'next/server'
import {authorizeOperator,privateReply} from '../../../../../lib/admin-api'
import {renderCertificate,CertificateInputError} from '../../../../../lib/certificate-renderer'
import {certificateRoles} from '../../../../../lib/certificates'
import {readSmallJson} from '../../../../../lib/read-small-json'
export const runtime='nodejs'
export async function POST(request:NextRequest) {
 if(process.env.CERTIFICATES_ENABLED!=='1')return privateReply({error:'No disponible.'},404)
 const access=await authorizeOperator(request,[...certificateRoles]);if('response' in access)return access.response
 if(!request.headers.get('content-type')?.startsWith('application/json'))return privateReply({error:'Solicitud inválida.'},400)
 let body:{name?:unknown}
 try{body=await readSmallJson(request,2048) as {name?:unknown}}catch{return privateReply({error:'Solicitud inválida o demasiado grande.'},400)}
 try {
  const bytes=await renderCertificate(body?.name)
  return new Response(new Uint8Array(bytes),{headers:{'Content-Type':'application/pdf','Content-Disposition':'inline; filename="vista-previa-certificado.pdf"','Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}})
 }catch(error){return privateReply({error:error instanceof CertificateInputError?error.message:'No se pudo preparar la vista previa.'},error instanceof CertificateInputError?400:503)}
}
