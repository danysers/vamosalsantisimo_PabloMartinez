import {createHash,randomUUID} from 'node:crypto'
import {driveAccessToken} from './sponsor-drive-upload.mjs'

export class CertificateDriveError extends Error {
  stage:string; status:number|null
  constructor(stage:string,status:number|null=null) {super('No se pudo completar la subida a Drive.');this.stage=stage;this.status=status}
}
const api='https://www.googleapis.com/drive/v3/files'
const idPattern=/^[A-Za-z0-9_-]{10,100}$/
const marker='vas-workshop-certificates-v1'
type FileInfo={id:string;name:string;mimeType:string;size?:string;md5Checksum?:string;trashed?:boolean;parents?:string[];webViewLink?:string;appProperties?:Record<string,string>}
export function certificateFolder(env=process.env) {
  const id=env.CERTIFICATES_DRIVE_FOLDER_ID||''
  if(!idPattern.test(id)) throw new CertificateDriveError('folder_config')
  return id
}
export async function certificateDriveSession(fetchImpl:typeof fetch=fetch) {
  let token:string
  try {token=await driveAccessToken({fetchImpl})} catch {throw new CertificateDriveError('oauth')}
  const folder=certificateFolder()
  async function request(url:string,init:RequestInit={},allow404=false) {
    let response:Response
    try {response=await fetchImpl(url,{...init,headers:{Authorization:'Bearer '+token,Accept:'application/json',...init.headers},signal:AbortSignal.timeout(30_000)})} catch {throw new CertificateDriveError('network')}
    if(allow404&&response.status===404)return null
    if(!response.ok)throw new CertificateDriveError('request',response.status)
    try{return await response.json()}catch{throw new CertificateDriveError('response')}
  }
  const meta=await request(api+'/'+folder+'?fields=id,mimeType,trashed,capabilities(canAddChildren),permissions(type)')
  if(meta?.id!==folder||meta.mimeType!=='application/vnd.google-apps.folder'||meta.trashed||meta.capabilities?.canAddChildren!==true)throw new CertificateDriveError('folder_access')
  if(!Array.isArray(meta.permissions))throw new CertificateDriveError('folder_permissions')
  if(meta.permissions.some((p:{type:string})=>['anyone','domain'].includes(p.type))&&process.env.CERTIFICATES_ALLOW_LINK_ACCESS!=='1')throw new CertificateDriveError('folder_public')
  const fields='id,name,mimeType,size,md5Checksum,trashed,parents,webViewLink,appProperties'
  async function get(id:string):Promise<FileInfo|null>{
    if(!idPattern.test(id))throw new CertificateDriveError('file_id')
    const file=await request(api+'/'+id+'?fields='+encodeURIComponent(fields),{},true)
    if(file&&file.id!==id)throw new CertificateDriveError('file_identity')
    return file
  }
  async function verify(file:FileInfo,certificateId:string,eventId:string) {
    if(file.trashed||file.mimeType!=='application/pdf'||file.appProperties?.scope!==marker||file.appProperties?.certificateId!==certificateId||file.appProperties?.eventId!==eventId)throw new CertificateDriveError('file_identity')
    if(file.parents?.includes(folder))return
    // As with logos, drive.file may omit parents. Verify via folder-scoped list.
    const q=new URLSearchParams({q:`'${folder}' in parents and trashed = false and appProperties has { key='certificateId' and value='${certificateId}' }`,fields:'files(id)',pageSize:'100'})
    const list=await request(api+'?'+q)
    if(!list?.files?.some((f:{id:string})=>f.id===file.id))throw new CertificateDriveError('file_folder')
  }
  return {folder,
    async allocateId() {const result=await request(api+'/generateIds?count=1&space=drive&type=files');const id=result?.ids?.[0];if(typeof id!=='string'||!idPattern.test(id))throw new CertificateDriveError('allocate');return id},
    async upload({id,certificateId,eventId,name,bytes}:{id:string;certificateId:string;eventId:string;name:string;bytes:Buffer}) {
      if(!/^[a-f0-9-]{36}$/i.test(certificateId)||!/^[a-f0-9-]{36}$/i.test(eventId)||bytes.length>10_000_000||!bytes.subarray(0,5).equals(Buffer.from('%PDF-')))throw new CertificateDriveError('input')
      const md5=createHash('md5').update(bytes).digest('hex')
      let file=await get(id)
      if(file)await verify(file,certificateId,eventId)
      if(file?.md5Checksum===md5&&Number(file.size)===bytes.length&&file.name===name&&file.webViewLink?.startsWith('https://drive.google.com/'))return {id:file.id,url:file.webViewLink}
      const metadata=file?{name,mimeType:'application/pdf'}:{id,name,mimeType:'application/pdf',parents:[folder],appProperties:{scope:marker,certificateId,eventId}}
      const boundary='vas-cert-'+randomUUID()
      const body=Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`),bytes,Buffer.from(`\r\n--${boundary}--\r\n`)])
      try {await request('https://www.googleapis.com/upload/drive/v3/files'+(file?'/'+id:'')+'?uploadType=multipart&fields=id',{method:file?'PATCH':'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body})}
      catch(error){if(!(error instanceof CertificateDriveError)||error.status!==409)throw error;/* Preallocated ID won a prior timed-out create. Read it back. */}
      file=await get(id)
      if(!file)throw new CertificateDriveError('readback')
      await verify(file,certificateId,eventId)
      if(file.md5Checksum!==md5||Number(file.size)!==bytes.length||file.name!==name||!file.webViewLink?.startsWith('https://drive.google.com/'))throw new CertificateDriveError('checksum')
      return {id:file.id,url:file.webViewLink}
    },
  }
}
