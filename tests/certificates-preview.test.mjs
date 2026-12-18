import test from 'node:test'
import assert from 'node:assert/strict'
import {prepareCertificatePreview} from '../lib/certificate-preview.mjs'
import {certificateStatus} from '../lib/certificate-status.mjs'
const pdf=()=>new Response('%PDF-1.7 fixture',{headers:{'Content-Type':'application/pdf'}})
function popup(){return {closed:false,opener:{},document:{title:'',body:{textContent:''}},location:{value:'',replace(value){this.value=value}},close(){this.closed=true}}}
test('preview opens synchronously during click, removes opener and navigates only after valid PDF arrives',async()=>{
 const win=popup(),order=[];let resolve
 const p=prepareCertificatePreview('María Núñez',{openWindow:()=>{order.push('open');return win},fetchImpl:()=>{order.push('fetch');return new Promise(r=>{resolve=r})},createObjectURL:()=>{order.push('blob');return 'blob:preview'}})
 assert.deepEqual(order,['open','fetch']);assert.equal(win.opener,null);assert.match(win.document.body.textContent,/Preparando/)
 resolve(pdf());assert.deepEqual(await p,{url:'blob:preview',opened:true});assert.equal(win.location.value,'blob:preview');assert.deepEqual(order,['open','fetch','blob'])
})
test('blocked, closed or unnavigable popup retains a usable PDF URL for visible dialog fallback',async()=>{
 for(const mode of ['blocked','closed','throw','navigation']){
  const win=popup();if(mode==='closed')win.closed=true;if(mode==='navigation')win.location.replace=()=>{throw Error('blocked')}
  const result=await prepareCertificatePreview('José Peña',{openWindow:()=>{if(mode==='throw')throw Error('blocked');return mode==='blocked'?null:win},fetchImpl:async()=>pdf(),createObjectURL:()=> 'blob:fallback'})
  assert.deepEqual(result,{url:'blob:fallback',opened:false});if(mode==='navigation')assert.equal(win.closed,true)
 }
})
test('API errors close the preparation tab and return useful messages, including non-JSON proxy errors',async()=>{
 for(const response of [new Response(JSON.stringify({error:'Iniciá sesión para continuar.'}),{status:401}),new Response('<html>error</html>',{status:503})]){
  const win=popup();await assert.rejects(prepareCertificatePreview('Ana Ruiz',{openWindow:()=>win,fetchImpl:async()=>response,createObjectURL:()=>{throw Error('must not create a URL')}}),/Iniciá sesión|No se pudo preparar/);assert.equal(win.closed,true)
 }
 const win=popup();await assert.rejects(prepareCertificatePreview('Ana Ruiz',{openWindow:()=>win,fetchImpl:async()=>new Response('{}',{headers:{'Content-Type':'application/json'}})}),/no devolvió un PDF/);assert.equal(win.closed,true)
})
test('cloud failure is not presented as a failed PDF generation when the local PDF is available',()=>{
 const result=certificateStatus({status:'failed',error_code:'onedrive_config',downloadable:true});assert.equal(result.label,'PDF listo · OneDrive pendiente');assert.match(result.detail,/ya se puede descargar/)
 assert.equal(certificateStatus({status:'failed',error_code:'render_or_storage',downloadable:false}).label,'No se pudo generar el PDF')
 assert.equal(certificateStatus({status:null}).label,'Sin generar');assert.equal(certificateStatus({status:'queued'}).label,'En cola')
})
