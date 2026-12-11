'use client'
import {useEffect,useState,useRef,type FormEvent} from 'react'
import type {CertificatePanelData as Data} from '../../../lib/certificate-types'
import {prepareCertificatePreview} from '../../../lib/certificate-preview.mjs'
import {certificateStatus} from '../../../lib/certificate-status.mjs'
export default function CertificatesPanel({initial}:{initial:Data}) {
 const [data,setData]=useState(initial),[name,setName]=useState(''),[requestId,setRequestId]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[preview,setPreview]=useState('')
 const previewDialog=useRef<HTMLDialogElement>(null)
 const [previewState,setPreviewState]=useState<'loading'|'ready'|'error'>('loading'),[previewError,setPreviewError]=useState(''),[previewOpened,setPreviewOpened]=useState(false)
 const pending=data.certificates.some(c=>['queued','working'].includes(c.status))
 async function refresh(){const r=await fetch('/api/admin/certificados',{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw Error('No se pudieron actualizar los estados.');setData(await r.json())}
 useEffect(()=>{if(!pending)return;const timer=setInterval(()=>{void refresh().catch(()=>setError('No se pudo actualizar el estado. Los trabajos guardados permanecen en cola.'))},5000);return()=>clearInterval(timer)},[pending])
 useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview)},[preview])
 async function action(body:object) {
  if(busy)return
  setBusy(true);setError('');setMessage('')
  try {
   const r=await fetch('/api/admin/certificados',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),result=await r.json()
   if(!r.ok)throw Error(result.error||'No se pudo guardar la solicitud.')
   setMessage(result.queued?'Solicitud guardada. El PDF se generará; si OneDrive está vinculado, se subirá automáticamente.':'El certificado ya estaba guardado o en cola; no se creó un duplicado.')
   await refresh();return true
  }catch(e){setError(e instanceof Error?e.message:'No se pudo completar la solicitud. Reintentá.');return false}finally{setBusy(false)}
 }
 async function viewPreview(value:string) {
  if(busy)return;setBusy(true);setError('');setPreviewError('');setPreviewState('loading');setPreviewOpened(false)
  if(!previewDialog.current?.open)previewDialog.current?.showModal()
  try {
   const result=await prepareCertificatePreview(value)
   setPreview(result.url);setPreviewOpened(result.opened);setPreviewState('ready')
  }catch(e){setPreviewError(e instanceof Error?e.message:'No se pudo preparar la vista previa.');setPreviewState('error')}finally{setBusy(false)}
 }
 async function manual(event:FormEvent) {
  event.preventDefault();const id=requestId||crypto.randomUUID();setRequestId(id)
  if(await action({action:'manual',id,name})){setName('');setRequestId('')}
 }
 return <div className="certificate-panel">
  <p className="admin-context-note">Se usa el diseño aprobado, con la firma original. Sólo cambia el nombre. Se muestra únicamente el historial de esta nueva etapa. No se modifican inscripciones ni pagos, no se emiten QR y no se envían correos. Los archivos conservan los permisos de la carpeta de OneDrive.</p>
  {!data.storage.configured&&<p role="status">La subida automática está pendiente de vincular la cuenta Microsoft. Podés generar y descargar el PDF; no se usará Google Drive.</p>}
  {data.storage.folder_url&&<p><a href={data.storage.folder_url} target="_blank" rel="noopener noreferrer">Abrir carpeta de OneDrive</a></p>}
  {message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}
  <dialog ref={previewDialog} className="certificate-preview-dialog" aria-labelledby="certificate-preview-title">
   <h2 id="certificate-preview-title">Vista previa del certificado</h2>
   {previewState==='loading'&&<p role="status">Preparando el PDF…</p>}
   {previewState==='error'&&<p role="alert">{previewError}</p>}
   {previewState==='ready'&&<><p role="status">{previewOpened?'El PDF se abrió en otra pestaña.':'El PDF está listo. Abrilo o descargalo con los botones de abajo.'}</p><div className="admin-accreditation-actions"><a className="button button-gold" href={preview} target="_blank" rel="noopener noreferrer">Abrir PDF</a><a className="button button-outline" href={preview} download="vista-previa-certificado.pdf">Descargar vista previa</a></div><p>No se guardó ninguna generación ni se subió a OneDrive. A4 horizontal.</p></>}
   <button type="button" className="button button-outline" onClick={()=>previewDialog.current?.close()}>Cerrar vista previa</button>
  </dialog>
  <section className="admin-card"><h2>Certificado manual</h2><p>Para personas que no figuran en el listado. No crea una inscripción ni inventa un pago. Personas con el mismo nombre pueden tener certificados distintos.</p>
   <form onSubmit={manual}><label htmlFor="certificate-name">Nombre completo para el certificado<input id="certificate-name" autoComplete="off" required minLength={2} maxLength={160} value={name} onChange={e=>{setName(e.target.value);setRequestId('')}}/></label>
    <div className="admin-accreditation-actions"><button type="button" className="button button-outline" disabled={busy||name.trim().length<2} onClick={()=>void viewPreview(name)}>Previsualizar nombre manual</button><button className="button button-gold" disabled={busy}>{data.storage.configured?'Generar y subir a OneDrive':'Generar PDF'}</button></div>
   </form>
  </section>
  <section className="admin-card"><h2>Personas confirmadas ({data.confirmed.length})</h2><p>El listado usa el estado «Confirmada» del panel y excluye registros archivados, eliminados o históricos. Un lote sólo agrega los certificados que todavía no existen.</p>
   <div className="admin-accreditation-actions"><button className="button button-gold" disabled={busy||!data.confirmed.length} onClick={()=>{if(window.confirm(`¿Generar los PDF faltantes de las ${data.confirmed.length} personas confirmadas? ${data.storage.configured?'Se subirán a OneDrive.':'OneDrive no está vinculado; los PDF quedarán disponibles para descargar.'}`))void action({action:'batch'})}}>{data.storage.configured?'Generar lote de confirmados':'Generar PDF de confirmados'}</button><button className="button button-outline" disabled={busy} onClick={()=>void refresh().catch(()=>setError('No se pudo actualizar el listado.'))}>Actualizar listado</button></div>
   <div className="certificate-table"><table><thead><tr><th>Nombre</th><th>Certificado</th><th>Acciones</th></tr></thead><tbody>{data.confirmed.map(p=><tr key={p.reference}><td>{p.name}<small>{p.reference}</small></td><td>{certificateStatus(p).label}{certificateStatus(p).detail&&<small>{certificateStatus(p).detail}</small>}</td><td><button className="button button-outline" disabled={busy} onClick={()=>void viewPreview(p.name)}>Previsualizar</button> {p.downloadable&&p.certificate_id&&<a className="button button-outline" href={`/api/admin/certificados/${p.certificate_id}/pdf`}>Descargar PDF</a>} <button className="button button-gold" disabled={busy||!!p.certificate_id} onClick={()=>void action({action:'confirmed',reference:p.reference})}>Generar</button></td></tr>)}</tbody></table></div>
  </section>
  <section className="admin-card"><h2>Certificados y estado de OneDrive</h2><p>Podés cerrar el navegador: los trabajos en cola continúan en el panel. Reintentar y regenerar conservan el mismo archivo de OneDrive.</p>
   {!data.certificates.length?<p>Todavía no hay certificados generados ni en cola.</p>:<div className="certificate-table"><table><thead><tr><th>Destinatario</th><th>Estado</th><th>PDF / OneDrive</th><th>Acciones</th></tr></thead><tbody>{data.certificates.map(c=><tr key={c.id}><td>{c.name}<small>{c.kind==='manual'?'Carga manual':'Inscripción confirmada al solicitar'} · Versión {c.revision}</small></td><td>{certificateStatus(c).label}{certificateStatus(c).detail&&<small>{certificateStatus(c).detail}</small>}</td><td>{c.downloadable&&<a href={`/api/admin/certificados/${c.id}/pdf`}>Descargar PDF</a>}{c.status==='ready'&&c.storage_url&&<a href={c.storage_url} target="_blank" rel="noopener noreferrer">Ver en OneDrive</a>}</td><td>{c.status==='failed'&&<button className="button button-outline" disabled={busy||(!data.storage.configured&&!!c.error_code?.startsWith('onedrive_'))} onClick={()=>void action({action:'retry',id:c.id})}>Reintentar subida</button>} <button className="button button-outline" disabled={busy||['working','queued'].includes(c.status)} onClick={()=>{const edited=c.kind==='manual'?window.prompt('Nombre para regenerar el certificado:',c.name):undefined;if(edited===null)return;if(window.confirm(data.storage.configured?'¿Regenerar el PDF y actualizar su archivo de OneDrive?':'¿Regenerar el PDF local? OneDrive sigue pendiente de vinculación.'))void action({action:'regenerate',id:c.id,...edited!==undefined?{name:edited}:{}})}}>Regenerar PDF</button></td></tr>)}</tbody></table></div>}
  </section>
 </div>
}
