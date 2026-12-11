import 'server-only'
import {randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import type {getDb} from './db'
import {certificateName,certificateTemplateVersion,renderCertificate} from './certificate-renderer'
import {certificateOneDriveSession,CertificateStorageError} from './certificate-onedrive'
import {oneDriveAccessToken,oneDriveConfigured,oneDriveShareUrl} from './certificate-onedrive-auth'
import type {CertificatePanelData} from './certificate-types'

type Db=ReturnType<typeof getDb>
export class CertificateOperationError extends Error {code:number;constructor(code:number,message:string){super(message);this.code=code}}
const fail=(code:number,message:string):never=>{throw new CertificateOperationError(code,message)}
export const certificateRoles=['configuration','registration_operator','sponsor'] as const
export async function certificateList(db:Db,slug:string):Promise<CertificatePanelData> {
  const confirmed=await db.execute(sql`SELECT r.reference,r.name,c.id AS certificate_id,c.status,c.error_code,c.pdf_base64 IS NOT NULL AS downloadable FROM registrations r JOIN workshops w ON w.id=r.workshop_id JOIN events e ON e.id=w.event_id
    LEFT JOIN workshop_certificates c ON c.registration_id=r.id AND c.event_id=e.id AND c.archived_at IS NULL WHERE e.slug=${slug} AND r.status='confirmed' AND registration_is_current(r.id) ORDER BY r.name,r.id LIMIT 1000`)
  const certificates=await db.execute(sql`SELECT c.id,c.kind,c.recipient_name AS name,c.status,c.revision,c.storage_url,c.error_code,c.pdf_base64 IS NOT NULL AS downloadable,c.updated_at,r.reference FROM workshop_certificates c JOIN events e ON e.id=c.event_id LEFT JOIN registrations r ON r.id=c.registration_id WHERE e.slug=${slug} AND c.archived_at IS NULL ORDER BY c.created_at DESC,c.id LIMIT 1000`)
  let folderUrl:string|null=null;try{folderUrl=oneDriveShareUrl()}catch{}
  return {storage:{provider:'onedrive',configured:await oneDriveConfigured(db),folder_url:folderUrl},confirmed:confirmed.rows.map(r=>({reference:String(r.reference),name:String(r.name),certificate_id:r.certificate_id?String(r.certificate_id):null,status:r.status?String(r.status):null,downloadable:r.downloadable===true,error_code:r.error_code?String(r.error_code):null})),
    certificates:certificates.rows.map(c=>({id:String(c.id),kind:String(c.kind),name:String(c.name),status:String(c.status),revision:Number(c.revision),storage_url:c.storage_url?String(c.storage_url):null,error_code:c.error_code?String(c.error_code):null,downloadable:c.downloadable===true,reference:c.reference?String(c.reference):null}))}
}
export async function queueCertificates(db:Db,slug:string,operatorId:string,input:{action:string;id?:string;name?:string;reference?:string}) {
 return db.transaction(async tx=>{
  const events=await tx.execute(sql`SELECT id FROM events WHERE slug=${slug}`),eventId=String(events.rows[0]?.id||'');if(!eventId)fail(404,'Evento no encontrado.')
  if(input.action==='manual') {
    const name=certificateName(input.name)
    const result=await tx.execute(sql`INSERT INTO workshop_certificates(id,event_id,kind,recipient_name,template_version,created_by) VALUES(${input.id},${eventId},'manual',${name},${certificateTemplateVersion},${operatorId}) ON CONFLICT(id) DO NOTHING RETURNING id`)
    if(!result.rows.length){const old=await tx.execute(sql`SELECT recipient_name FROM workshop_certificates WHERE id=${input.id} AND event_id=${eventId} AND kind='manual' AND archived_at IS NULL`);if(old.rows[0]?.recipient_name!==name)fail(409,'La solicitud ya se utilizó con otros datos.')}
    if(result.rows.length)await tx.execute(sql`INSERT INTO audit_log(actor_id,action,subject_id,changes) VALUES(${operatorId},'certificate.queued',${input.id},${JSON.stringify({kind:'manual'})}::jsonb)`)
    return {queued:result.rows.length,id:input.id}
  }
  if(input.action==='confirmed'||input.action==='batch') {
    const rows=await tx.execute(sql`SELECT r.id,r.name FROM registrations r JOIN workshops w ON w.id=r.workshop_id WHERE w.event_id=${eventId} AND r.status='confirmed' AND registration_is_current(r.id) ${input.action==='confirmed'?sql`AND r.reference=${input.reference}`:sql``} ORDER BY r.id LIMIT 1001 FOR SHARE OF r`)
    if(input.action==='confirmed'&&!rows.rows.length)fail(409,'La inscripción ya no está confirmada o no está vigente.')
    if(rows.rows.length>1000)fail(409,'El lote supera las 1000 personas. Usá generación individual.')
    let queued=0
    for(const r of rows.rows) {
      const name=certificateName(r.name)
      const added=await tx.execute(sql`INSERT INTO workshop_certificates(event_id,registration_id,kind,recipient_name,template_version,created_by) VALUES(${eventId},${String(r.id)},'registration',${name},${certificateTemplateVersion},${operatorId}) ON CONFLICT(event_id,registration_id) WHERE archived_at IS NULL DO NOTHING RETURNING id`);queued+=added.rows.length
      if(added.rows.length)await tx.execute(sql`INSERT INTO audit_log(actor_id,action,subject_id,changes) VALUES(${operatorId},'certificate.queued',${String(added.rows[0].id)},${JSON.stringify({kind:'registration'})}::jsonb)`)
    }
    return {queued}
  }
  const found=await tx.execute(sql`SELECT c.*,r.name AS current_name,COALESCE(r.status='confirmed' AND registration_is_current(r.id),false) AS confirmed FROM workshop_certificates c LEFT JOIN registrations r ON r.id=c.registration_id WHERE c.id=${input.id} AND c.event_id=${eventId} AND c.archived_at IS NULL FOR UPDATE OF c`)
  const c=found.rows[0];if(!c)fail(404,'Certificado no encontrado.')
  if(c.status==='working')fail(409,'El certificado se está procesando. Esperá a que termine.')
  if(input.action==='retry') {
    if(c.status!=='failed')return {queued:0}
    await tx.execute(sql`UPDATE workshop_certificates SET status='queued',error_code=NULL,updated_at=now() WHERE id=${input.id}`)
  } else if(input.action==='regenerate') {
    if(c.kind==='registration'&&!c.confirmed)fail(409,'La inscripción ya no está confirmada o no está vigente.')
    const name=certificateName(c.kind==='manual'?(input.name||c.recipient_name):c.current_name)
    await tx.execute(sql`UPDATE workshop_certificates SET recipient_name=${name},revision=revision+1,template_version=${certificateTemplateVersion},status='queued',pdf_base64=NULL,error_code=NULL,updated_at=now() WHERE id=${input.id}`)
  } else fail(400,'Acción inválida.')
  await tx.execute(sql`INSERT INTO audit_log(actor_id,action,subject_id,changes) VALUES(${operatorId},'certificate.'||${input.action},${input.id},${JSON.stringify({certificateId:input.id})}::jsonb)`)
  return {queued:1,id:input.id}
 })
}
export async function processCertificate(db:Db,slug:string,deps={render:renderCertificate,storage:async()=>certificateOneDriveSession(await oneDriveAccessToken(db))}) {
  const lease=randomUUID()
  const claim=await db.execute(sql`WITH picked AS(SELECT c.id FROM workshop_certificates c JOIN events e ON e.id=c.event_id WHERE e.slug=${slug} AND c.archived_at IS NULL AND c.storage_provider='onedrive' AND (c.status='queued' OR(c.status='working' AND c.lease_until<now())) ORDER BY c.created_at,c.id LIMIT 1 FOR UPDATE OF c SKIP LOCKED)
    UPDATE workshop_certificates c SET status='working',lease_token=${lease},lease_until=now()+interval '5 minutes',updated_at=now() FROM picked WHERE c.id=picked.id RETURNING c.*`)
  const c=claim.rows[0];if(!c)return false
  const id=String(c.id)
  const owns=async()=>!!(await db.execute(sql`SELECT 1 FROM workshop_certificates WHERE id=${id} AND status='working' AND archived_at IS NULL AND lease_token=${lease} AND lease_until>now()`)).rows.length
  try {
    if(c.kind==='registration') {
      const current=await db.execute(sql`SELECT 1 FROM registrations WHERE id=${String(c.registration_id)} AND status='confirmed' AND registration_is_current(id)`)
      if(!current.rows.length)throw new CertificateOperationError(409,'not_confirmed')
    }
    if(!c.pdf_base64&&c.template_version!==certificateTemplateVersion)throw new CertificateOperationError(409,'template_changed')
    const bytes=c.pdf_base64?Buffer.from(String(c.pdf_base64),'base64'):await deps.render(c.recipient_name)
    if(!c.pdf_base64)await db.execute(sql`UPDATE workshop_certificates SET pdf_base64=${bytes.toString('base64')},updated_at=now() WHERE id=${id} AND lease_token=${lease}`)
    const storage=await deps.storage()
    if(c.storage_folder_id&&c.storage_folder_id!==storage.folder)throw new CertificateStorageError('folder_changed')
    const saved=await db.execute(sql`UPDATE workshop_certificates SET storage_folder_id=${storage.folder} WHERE id=${id} AND lease_token=${lease} AND archived_at IS NULL AND status='working' RETURNING id`)
    if(!saved.rows.length||!await owns())return true
    const result=await storage.upload({id:c.storage_file_id?String(c.storage_file_id):null,certificateId:id,eventId:String(c.event_id),bytes,replaceExisting:Number(c.revision)>1})
    await db.execute(sql`UPDATE workshop_certificates SET status='ready',storage_file_id=${result.id},storage_url=${result.url},error_code=NULL,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=${id} AND lease_token=${lease} AND archived_at IS NULL`)

  } catch(error) {
    const code=error instanceof CertificateStorageError?'onedrive_'+error.stage:error instanceof CertificateOperationError?(error.message==='template_changed'?'template_changed':'not_confirmed'):'render_or_storage'
    console.error(JSON.stringify({event:'certificate_job_failed',certificateId:id,errorCode:code}))
    await db.execute(sql`UPDATE workshop_certificates SET status='failed',error_code=${code},lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=${id} AND lease_token=${lease}`)
  }
  return true
}
export async function certificatePdf(db:Db,slug:string,id:string) {
 const rows=await db.execute(sql`SELECT c.pdf_base64 FROM workshop_certificates c JOIN events e ON e.id=c.event_id WHERE c.id=${id} AND e.slug=${slug} AND c.archived_at IS NULL`)
 return rows.rows[0]?.pdf_base64?Buffer.from(String(rows.rows[0].pdf_base64),'base64'):null
}
