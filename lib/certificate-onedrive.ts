import {createHash} from 'node:crypto'
import {boundedDownload} from './bounded-download.mjs'
import {CertificateStorageError,oneDriveShareUrl} from './certificate-onedrive-auth'
export {CertificateStorageError} from './certificate-onedrive-auth'
const api='https://graph.microsoft.com/v1.0'
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[A-Za-z0-9!_,.\-]{1,200}$/.test(id)
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
type FileInfo={id:string;name:string;size?:number;description?:string;eTag?:string;folder?:object;deleted?:object;file?:{mimeType?:string;hashes?:{sha1Hash?:string}};parentReference?:{id?:string;driveId?:string};webUrl?:string}
function signedUrl(value:unknown){
 let u:URL;try{u=new URL(String(value))}catch{throw new CertificateStorageError('remote_url')}
 if(u.protocol!=='https:'||u.username||u.password||!(u.hostname==='api.onedrive.com'||u.hostname.endsWith('.1drv.com')||u.hostname.endsWith('.sharepoint.com')))throw new CertificateStorageError('remote_url')
 return u.href
}
function viewUrl(value:unknown){let u:URL;try{u=new URL(String(value))}catch{throw new CertificateStorageError('readback')};if(u.protocol!=='https:'||u.username||u.password||!['onedrive.live.com','1drv.ms'].includes(u.hostname))throw new CertificateStorageError('readback');return u.href}
export async function certificateOneDriveSession(token:string,fetchImpl:typeof fetch=fetch,env=process.env){
 const share=oneDriveShareUrl(env)
 async function request(path:string,init:RequestInit={},allow404=false){
  let r:Response;try{r=await fetchImpl(api+path,{...init,headers:{Authorization:'Bearer '+token,Accept:'application/json',...init.headers},redirect:'error',signal:AbortSignal.timeout(30_000)})}catch{throw new CertificateStorageError('network')}
  if(allow404&&r.status===404){await r.body?.cancel();return null}
  if(!r.ok){await r.body?.cancel();throw new CertificateStorageError('request',r.status)}
  try{return JSON.parse((await boundedDownload(r,512_000)).toString('utf8'))}catch{throw new CertificateStorageError('response')}
 }
 const resolved=await request('/shares/'+encodeURIComponent('u!'+Buffer.from(share).toString('base64url'))+'/driveItem?$select=id,name,folder,parentReference,remoteItem')
 const folder=resolved?.remoteItem||resolved,driveId=folder?.parentReference?.driveId,folderId=folder?.id
 if(!validId(driveId)||!validId(folderId)||!folder.folder)throw new CertificateStorageError('folder_access')
 // The share URL defines the only allowed destination; never grant/redeem sharing permissions.
 const base='/drives/'+encodeURIComponent(driveId)+'/items/',folderKey='onedrive:'+driveId+':'+folderId
 const fields='id,name,size,description,eTag,file,parentReference,webUrl,deleted'
 async function get(id:string){if(!validId(id))throw new CertificateStorageError('file_id');const f=await request(base+encodeURIComponent(id)+'?$select='+fields,{},true) as FileInfo|null;if(f&&f.id!==id)throw new CertificateStorageError('file_identity');return f}
 async function verify(file:FileInfo,certId:string,eventId:string,name:string){
  if(!validId(file.id)||file.deleted||!file.file||file.folder||file.name!==name||file.description!==`vas-certificates-v1:${eventId}:${certId}`||file.parentReference?.id!==folderId||file.parentReference?.driveId?.toLowerCase()!==driveId.toLowerCase())throw new CertificateStorageError('file_identity')
 }
 async function matches(file:FileInfo,bytes:Buffer){
  if(Number(file.size)!==bytes.length)return false
  if(file.file?.hashes?.sha1Hash)return file.file.hashes.sha1Hash.toLowerCase()===createHash('sha1').update(bytes).digest('hex')
  // Personal OneDrive may omit hashes briefly. Verify the bytes with a bounded download.
  let r:Response;try{r=await fetchImpl(api+base+encodeURIComponent(file.id)+'/content',{headers:{Authorization:'Bearer '+token},redirect:'manual',signal:AbortSignal.timeout(30_000)});if(r.status===302||r.status===303){const target=signedUrl(r.headers.get('location'));await r.body?.cancel();r=await fetchImpl(target,{redirect:'error',signal:AbortSignal.timeout(30_000)})}}catch(error){if(error instanceof CertificateStorageError)throw error;throw new CertificateStorageError('network')}
  if(!r.ok){await r.body?.cancel();throw new CertificateStorageError('readback',r.status)}
  try{return (await boundedDownload(r,10_000_000)).equals(bytes)}catch{throw new CertificateStorageError('readback')}
 }
 return {folder:folderKey,async upload({id,certificateId,eventId,bytes,replaceExisting=false}:{id:string|null;certificateId:string;eventId:string;bytes:Buffer;replaceExisting?:boolean}){
  if(!uuid.test(certificateId)||!uuid.test(eventId)||bytes.length>10_000_000||!bytes.subarray(0,5).equals(Buffer.from('%PDF-')))throw new CertificateStorageError('input')
  const name='Certificado-'+certificateId+'.pdf',path=base+encodeURIComponent(folderId)+':/'+encodeURIComponent(name)
  let file=id?await get(id):await request(path+'?$select='+fields,{},true) as FileInfo|null
  if(id&&!file)throw new CertificateStorageError('file_missing')
  if(file){await verify(file,certificateId,eventId,name);if(await matches(file,bytes))return {id:file.id,url:viewUrl(file.webUrl)};if(!replaceExisting||!file.eTag)throw new CertificateStorageError('content_mismatch')
   await request(base+encodeURIComponent(file.id)+'/content',{method:'PUT',headers:{'Content-Type':'application/pdf','If-Match':file.eTag},body:new Uint8Array(bytes)})
  }else{
   const session=await request(path+':/createUploadSession',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({item:{'@microsoft.graph.conflictBehavior':'fail',name,description:`vas-certificates-v1:${eventId}:${certificateId}`}})})
   let response:Response;try{response=await fetchImpl(signedUrl(session?.uploadUrl),{method:'PUT',headers:{'Content-Type':'application/pdf','Content-Length':String(bytes.length),'Content-Range':`bytes 0-${bytes.length-1}/${bytes.length}`},body:new Uint8Array(bytes),redirect:'error',signal:AbortSignal.timeout(60_000)})}catch(error){if(error instanceof CertificateStorageError)throw error;throw new CertificateStorageError('network')}
   if(![200,201].includes(response.status)){await response.body?.cancel();throw new CertificateStorageError('upload',response.status)}
   await response.body?.cancel()
  }
  file=await request(path+'?$select='+fields,{},true)
  if(!file)throw new CertificateStorageError('readback');await verify(file,certificateId,eventId,name)
  if(id&&file.id!==id)throw new CertificateStorageError('file_identity')
  if(!await matches(file,bytes))throw new CertificateStorageError('checksum')
  return {id:file.id,url:viewUrl(file.webUrl)}
 }}
}
