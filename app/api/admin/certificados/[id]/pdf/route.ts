import {NextRequest} from 'next/server'
import {authorizeOperator,privateReply} from '../../../../../../lib/admin-api'
import {certificatePdf} from '../../../../../../lib/certificates'
import {getDb} from '../../../../../../lib/db'
export const runtime='nodejs'
export async function GET(request:NextRequest,{params}:{params:Promise<{id:string}>}) {
 if(process.env.CERTIFICATES_ENABLED!=='1')return privateReply({error:'No disponible.'},404)
 const access=await authorizeOperator(request,['configuration','registration_operator'],false);if('response' in access)return access.response
 const {id}=await params;if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))return privateReply({error:'Referencia inválida.'},400)
 try {
  const bytes=await certificatePdf(getDb(),access.eventSlug,id);if(!bytes)return privateReply({error:'El PDF todavía no está disponible.'},404)
  return new Response(new Uint8Array(bytes),{headers:{'Content-Type':'application/pdf','Content-Disposition':`attachment; filename="certificado-${id}.pdf"`,'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}})
 }catch{return privateReply({error:'No se pudo descargar el certificado.'},503)}
}
