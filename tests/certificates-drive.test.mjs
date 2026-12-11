import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {register} from 'node:module'
register('./ts-server-loader.mjs',import.meta.url)
const {certificateDriveSession,CertificateDriveError}=await import('../lib/certificate-drive.ts')
const {certificateWorkerToken,validCertificateWorkerToken}=await import('../lib/certificate-worker-auth.mjs')
const folder='certificates-test-folder-2026',fileId='testCertificateFileId1234567890',cid=randomUUID(),eventId=randomUUID()
Object.assign(process.env,{DRIVE_OAUTH_CLIENT_ID:'fake-id',DRIVE_OAUTH_CLIENT_SECRET:'fake-secret',DRIVE_OAUTH_REFRESH_TOKEN:'fake-refresh',CERTIFICATES_DRIVE_FOLDER_ID:folder})
function service({timeoutAfterCreate=false,publicFolder=false,missingChecksum=false}={}) {
 let file=null,creates=0,patches=0;const urls=[]
 const fetchImpl=async(url,options={})=>{
  url=String(url);urls.push(url);let body
  if(url==='https://oauth2.googleapis.com/token')body={access_token:'fake-token'}
  else if(url.includes('/generateIds?'))body={ids:[fileId]}
  else if(url.startsWith('https://www.googleapis.com/upload/')) {
   const payload=Buffer.from(options.body).toString(),boundary=options.headers['Content-Type'].split('boundary=')[1]
   const meta=JSON.parse(payload.split('\r\n\r\n')[1].split('\r\n--')[0]),pdf=Buffer.from(payload.split('Content-Type: application/pdf\r\n\r\n')[1].split('\r\n--'+boundary)[0])
   if(options.method==='POST'){creates++;assert.equal(meta.id,fileId);assert.deepEqual(meta.parents,[folder]);file={...meta,parents:[folder],webViewLink:'https://drive.google.com/file/d/'+fileId+'/view'}}else{patches++;file={...file,...meta}}
   file.size=String(pdf.length);file.md5Checksum=missingChecksum?null:createHash('md5').update(pdf).digest('hex')
   if(timeoutAfterCreate&&creates===1&&patches===0){timeoutAfterCreate=false;throw TypeError('simulated timeout after commit')}
   body={id:fileId}
  } else if(url.includes('/'+folder+'?'))body={id:folder,mimeType:'application/vnd.google-apps.folder',capabilities:{canAddChildren:true},permissions:[{type:publicFolder?'anyone':'user'}]}
  else if(url.includes('/'+fileId+'?')) {if(!file)return new Response('{}',{status:404});body=file}
  else throw Error('Unexpected request '+url)
  return Response.json(body)
 }
 return {fetchImpl,stats:()=>({creates,patches,urls}),setFile:value=>{file=value}}
}
test('Drive creates with reserved ID, validates readback and updates the same file on regeneration',async()=>{
 const mock=service(),s=await certificateDriveSession(mock.fetchImpl);assert.equal(await s.allocateId(),fileId)
 const input={id:fileId,certificateId:cid,eventId,name:'Certificado - María Núñez.pdf',bytes:Buffer.from('%PDF-1.7 original')}
 assert.equal((await s.upload(input)).id,fileId);await s.upload(input)
 assert.deepEqual({creates:mock.stats().creates,patches:mock.stats().patches},{creates:1,patches:0})
 await s.upload({...input,bytes:Buffer.from('%PDF-1.7 regenerated')});assert.equal(mock.stats().creates,1);assert.equal(mock.stats().patches,1)
 assert.ok(mock.stats().urls.every(u=>!u.includes('/permissions')&&!u.includes('sponsor')))
})
test('timeout after create is recoverable without duplicate; checksum and identity mismatches fail closed',async()=>{
 const mock=service({timeoutAfterCreate:true}),s=await certificateDriveSession(mock.fetchImpl),input={id:fileId,certificateId:cid,eventId,name:'Certificado.pdf',bytes:Buffer.from('%PDF-1.7 test')}
 await assert.rejects(s.upload(input),CertificateDriveError);assert.equal((await s.upload(input)).id,fileId);assert.equal(mock.stats().creates,1)
 const bad=service({missingChecksum:true});await assert.rejects((await certificateDriveSession(bad.fetchImpl)).upload(input),/Drive/)
 mock.setFile({id:fileId,mimeType:'application/pdf',appProperties:{certificateId:randomUUID(),scope:'vas-workshop-certificates-v1',eventId},parents:[folder]})
 await assert.rejects(s.upload(input),CertificateDriveError)
})
test('public folder upload requires explicit operator configuration and never changes sharing permissions',async()=>{
 delete process.env.CERTIFICATES_ALLOW_LINK_ACCESS
 await assert.rejects(certificateDriveSession(service({publicFolder:true}).fetchImpl),e=>e.stage==='folder_public')
 process.env.CERTIFICATES_ALLOW_LINK_ACCESS='1';await certificateDriveSession(service({publicFolder:true}).fetchImpl)
 delete process.env.CERTIFICATES_ALLOW_LINK_ACCESS
})
test('certificate worker token is purpose-bound, constant-length and rejects absent or forged tokens',()=>{
 const secret='test-only-secret-'.repeat(3),token=certificateWorkerToken(secret)
 assert.equal(validCertificateWorkerToken(token,secret),true)
 for(const value of [null,'',token.toUpperCase(),'0'.repeat(64),token+'x'])assert.equal(validCertificateWorkerToken(value,secret),false)
 assert.equal(validCertificateWorkerToken(token,secret+'different'),false)
})
