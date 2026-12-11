import 'server-only'
import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto'
import {sql} from 'drizzle-orm'
import type {getDb} from './db'
import {boundedDownload} from './bounded-download.mjs'

type Db=ReturnType<typeof getDb>
export class CertificateStorageError extends Error {
 stage:string;status:number|null
 constructor(stage:string,status:number|null=null){super('No se pudo completar la subida a OneDrive.');this.stage=stage;this.status=status}
}
function clientId(env=process.env){const id=env.CERTIFICATES_ONEDRIVE_CLIENT_ID||'';if(!/^[a-f0-9-]{36}$/i.test(id))throw new CertificateStorageError('config');return id}
function key(secret:string|undefined){if(!secret||secret.length<32)throw new CertificateStorageError('config');return createHash('sha256').update('vas/onedrive/refresh/v1\0'+secret).digest()}
export function sealOneDriveToken(token:string,client:string,secret=process.env.BETTER_AUTH_SECRET){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(secret),iv);cipher.setAAD(Buffer.from(client));const bytes=Buffer.concat([cipher.update(token,'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),bytes]).toString('base64')
}
export function openOneDriveToken(value:string,client:string,secret=process.env.BETTER_AUTH_SECRET){
 try{const bytes=Buffer.from(value,'base64');if(bytes.length<29)throw Error();const d=createDecipheriv('aes-256-gcm',key(secret),bytes.subarray(0,12));d.setAAD(Buffer.from(client));d.setAuthTag(bytes.subarray(12,28));return Buffer.concat([d.update(bytes.subarray(28)),d.final()]).toString('utf8')}catch{throw new CertificateStorageError('credentials')}
}
let cached:{client:string;token:string;expires:number}|undefined
export async function oneDriveAccessToken(db:Db,fetchImpl:typeof fetch=fetch){
 const client=clientId();if(cached?.client===client&&cached.expires>Date.now())return cached.token
 return db.transaction(async tx=>{
  // Serialize refresh-token rotation across panel processes, not just this cache.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(2026,1245)`)
  if(cached?.client===client&&cached.expires>Date.now())return cached.token
  let rows=await tx.execute(sql`SELECT client_id,refresh_ciphertext FROM certificate_storage_tokens WHERE provider='onedrive' FOR UPDATE`)
  if(!rows.rows.length){const initial=process.env.CERTIFICATES_ONEDRIVE_REFRESH_TOKEN;if(!initial)throw new CertificateStorageError('config');await tx.execute(sql`INSERT INTO certificate_storage_tokens(provider,client_id,refresh_ciphertext) VALUES('onedrive',${client},${sealOneDriveToken(initial,client)})`);rows=await tx.execute(sql`SELECT client_id,refresh_ciphertext FROM certificate_storage_tokens WHERE provider='onedrive' FOR UPDATE`)}
  const row=rows.rows[0];if(row.client_id!==client)throw new CertificateStorageError('credentials')
  const tenant=process.env.CERTIFICATES_ONEDRIVE_TENANT||'consumers';if(!/^(consumers|common|organizations|[a-f0-9-]{36})$/i.test(tenant))throw new CertificateStorageError('config')
  const body=new URLSearchParams({client_id:client,grant_type:'refresh_token',refresh_token:openOneDriveToken(String(row.refresh_ciphertext),client),scope:'https://graph.microsoft.com/Files.ReadWrite offline_access'})
  if(process.env.CERTIFICATES_ONEDRIVE_CLIENT_SECRET)body.set('client_secret',process.env.CERTIFICATES_ONEDRIVE_CLIENT_SECRET)
  let response:Response
  try{response=await fetchImpl(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body,redirect:'error',signal:AbortSignal.timeout(30_000)})}catch{throw new CertificateStorageError('oauth')}
  if(!response.ok){await response.body?.cancel();throw new CertificateStorageError('oauth',response.status)}
  let result:Record<string,unknown>;try{result=JSON.parse((await boundedDownload(response,32_768)).toString('utf8'))}catch{throw new CertificateStorageError('oauth')}
  if(typeof result.access_token!=='string'||!Number.isFinite(Number(result.expires_in))||Number(result.expires_in)<60)throw new CertificateStorageError('oauth')
  if(typeof result.refresh_token==='string')await tx.execute(sql`UPDATE certificate_storage_tokens SET refresh_ciphertext=${sealOneDriveToken(result.refresh_token,client)},updated_at=now() WHERE provider='onedrive' AND client_id=${client}`)
  // Cache only after the transaction has committed (below).
  return {client,token:result.access_token,expires:Date.now()+(Math.min(Number(result.expires_in),3600)-60)*1000}
 }).then(result=>{if(typeof result==='string')return result;cached=result;return result.token})
}
export function oneDriveShareUrl(env=process.env){
 let url:URL;try{url=new URL(env.CERTIFICATES_ONEDRIVE_SHARE_URL||'')}catch{throw new CertificateStorageError('config')}
 if(url.protocol!=='https:'||url.username||url.password||!['1drv.ms','onedrive.live.com'].includes(url.hostname))throw new CertificateStorageError('config')
 return url.href
}
export async function oneDriveConfigured(db:Db){
 try{const id=clientId();oneDriveShareUrl();if(process.env.CERTIFICATES_ONEDRIVE_REFRESH_TOKEN)return true;return !!(await db.execute(sql`SELECT 1 FROM certificate_storage_tokens WHERE provider='onedrive' AND client_id=${id}`)).rows.length}catch{return false}
}
