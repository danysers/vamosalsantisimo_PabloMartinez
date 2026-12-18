import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {register} from 'node:module'
register('./ts-server-loader.mjs',import.meta.url)
const {certificateOneDriveSession,CertificateStorageError}=await import('../lib/certificate-onedrive.ts')
const {sealOneDriveToken,openOneDriveToken}=await import('../lib/certificate-onedrive-auth.ts')
const env={CERTIFICATES_ONEDRIVE_SHARE_URL:'https://1drv.ms/f/test-approved-folder'}
const cert=randomUUID(),event=randomUUID(),bytes=Buffer.from('%PDF-1.7 signed fixture'),name='Certificado-'+cert+'.pdf'
const args={id:null,certificateId:cert,eventId:event,bytes}
function fixture(){
 const state={file:null,data:null,metadata:null,creates:0,updates:0,timeout:false,noHash:false,badHash:false,changedEtag:false,requests:[]}
 const response=(body,status=200,headers={})=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json',...headers}})
 const meta=()=>{if(!state.file)return null;return {...state.file,file:{mimeType:'application/pdf',hashes:state.noHash?{}:{sha1Hash:state.badHash?'BAD':createHash('sha1').update(state.data).digest('hex').toUpperCase()}}}}
 async function fetchImpl(value,init={}){
  const url=String(value),u=new URL(url),method=init.method||'GET';state.requests.push({url,method,headers:init.headers})
  assert.notEqual(u.hostname,'www.googleapis.com','Never fall back to Google Drive')
  if(u.hostname==='graph.microsoft.com')assert.equal(init.headers.Authorization,'Bearer test-access-token')
  else assert.equal(init.headers?.Authorization,undefined,'Do not leak Graph bearer tokens to signed URLs')
  if(u.pathname.startsWith('/v1.0/shares/'))return response({id:'folder-one',folder:{},parentReference:{driveId:'150ABC5ED4C4A779'}})
  if(u.pathname.endsWith(':/createUploadSession')){state.metadata=JSON.parse(init.body).item;assert.equal(state.metadata['@microsoft.graph.conflictBehavior'],'fail');return response({uploadUrl:'https://sn-test.up.1drv.com/up/session'})}
  if(u.hostname==='sn-test.up.1drv.com'&&method==='PUT'){
   assert.equal(init.headers['Content-Range'],`bytes 0-${bytes.length-1}/${bytes.length}`)
   state.creates++;state.data=Buffer.from(init.body);state.file={id:'file-one',name:state.metadata.name,description:state.metadata.description,size:state.data.length,eTag:'"version-one"',parentReference:{id:'folder-one',driveId:'150ABC5ED4C4A779'},webUrl:'https://onedrive.live.com/?id=file-one'}
   if(state.timeout){state.timeout=false;throw Error('Timeout after server committed file')}
   return response(meta(),201)
  }
  if(u.pathname.endsWith('/content')&&method==='PUT'){
   assert.equal(init.headers['If-Match'],'"version-one"');if(state.changedEtag)return response({error:'changed'},412)
   state.updates++;state.data=Buffer.from(init.body);state.file.size=state.data.length;return response(meta())
  }
  if(u.pathname.endsWith('/content'))return new Response(null,{status:302,headers:{location:'https://download.files.1drv.com/certificate'}})
  if(u.hostname==='download.files.1drv.com')return new Response(state.data)
  return state.file?response(meta()):response({error:'missing'},404)
 }
 return {state,fetchImpl}
}
test('OneDrive reserved UUID path, checksum readback, conditional regeneration and signed download without bearer leakage',async()=>{
 const {state,fetchImpl}=fixture(),store=await certificateOneDriveSession('test-access-token',fetchImpl,env)
 assert.equal(store.folder,'onedrive:150ABC5ED4C4A779:folder-one')
 const first=await store.upload(args);assert.equal(first.id,'file-one');assert.equal(state.file.name,name);assert.equal(state.creates,1)
 assert.deepEqual(await store.upload(args),first);assert.equal(state.creates,1)
 await store.upload({...args,id:first.id,bytes:Buffer.from('%PDF-1.7 regenerated'),replaceExisting:true});assert.equal(state.updates,1)
 state.noHash=true;await store.upload({...args,id:first.id,bytes:state.data});assert.equal(state.creates,1)
 state.changedEtag=true;await assert.rejects(store.upload({...args,id:first.id,replaceExisting:true}),e=>e instanceof CertificateStorageError&&e.status===412)
})
test('OneDrive timeout after commit retries same path without duplicate, rename, permissions or sharing changes',async()=>{
 const {state,fetchImpl}=fixture(),store=await certificateOneDriveSession('test-access-token',fetchImpl,env);state.timeout=true
 await assert.rejects(store.upload(args),e=>e.stage==='network')
 const result=await store.upload(args);assert.equal(result.id,'file-one');assert.equal(state.creates,1)
 assert.ok(state.requests.every(x=>!x.url.includes('/permissions')&&!x.url.includes('createLink')&&!x.url.includes('redeemSharingLink')))
})
test('OneDrive rejects unowned or moved files, corrupted readback and missing provider configuration',async()=>{
 const {state,fetchImpl}=fixture(),store=await certificateOneDriveSession('test-access-token',fetchImpl,env);await store.upload(args)
 state.file.description='someone else';await assert.rejects(store.upload(args),e=>e.stage==='file_identity')
 state.file.description=`vas-certificates-v1:${event}:${cert}`;state.file.parentReference.id='another-folder';await assert.rejects(store.upload(args),e=>e.stage==='file_identity')
 state.file.parentReference.id='folder-one';state.badHash=true;await assert.rejects(store.upload(args),e=>e.stage==='content_mismatch')
 await assert.rejects(certificateOneDriveSession('test-access-token',fetchImpl,{}),e=>e.stage==='config')
 await assert.rejects(certificateOneDriveSession('test-access-token',fetchImpl,{CERTIFICATES_ONEDRIVE_SHARE_URL:'https://attacker.invalid/'}),e=>e.stage==='config')
})
test('OneDrive refresh credentials are encrypted, authenticated and bound to client/installation',()=>{
 const secret='s'.repeat(48),client=randomUUID(),value=sealOneDriveToken('private-refresh-token',client,secret)
 assert.ok(!value.includes('private-refresh-token'));assert.equal(openOneDriveToken(value,client,secret),'private-refresh-token')
 assert.throws(()=>openOneDriveToken(value,randomUUID(),secret),CertificateStorageError)
 assert.throws(()=>openOneDriveToken(value,client,'x'.repeat(48)),CertificateStorageError)
 const corrupt=Buffer.from(value,'base64');corrupt[20]^=1;assert.throws(()=>openOneDriveToken(corrupt.toString('base64'),client,secret),CertificateStorageError)
})
