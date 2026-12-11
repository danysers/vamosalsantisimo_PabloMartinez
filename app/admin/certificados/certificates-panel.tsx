'use client'
import {useEffect,useState,type FormEvent} from 'react'
import type {CertificatePanelData as Data} from '../../../lib/certificate-types'
const statuses:Record<string,string>={queued:'En cola',working:'Generando / subiendo a OneDrive',ready:'Guardado en OneDrive',failed:'Necesita reintento'}
export default function CertificatesPanel({initial}:{initial:Data}) {
 const [data,setData]=useState(initial),[name,setName]=useState(''),[requestId,setRequestId]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[preview,setPreview]=useState('')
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
  if(busy)return;setBusy(true);setError('')
  try {
   const r=await fetch('/api/admin/certificados/preview',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:value})})
   if(!r.ok)throw Error((await r.json()).error||'No se pudo preparar la vista previa.')
   setPreview(URL.createObjectURL(await r.blob()));setMessage('Vista previa lista. No se guardó ni subió ningún certificado por esta acción.')
  }catch(e){setError(e instanceof Error?e.message:'No se pudo preparar la vista previa.')}finally{setBusy(false)}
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
  {preview&&<p><a className="button button-outline" href={preview} target="_blank" rel="noopener noreferrer">Abrir vista previa PDF</a> <small>A4 horizontal; el arte original es raster, no 300 ppp nativos.</small></p>}
  <section className="admin-card"><h2>Certificado manual</h2><p>Para personas que no figuran en el listado. No crea una inscripción ni inventa un pago. Personas con el mismo nombre pueden tener certificados distintos.</p>
   <form onSubmit={manual}><label htmlFor="certificate-name">Nombre completo para el certificado<input id="certificate-name" autoComplete="off" required minLength={2} maxLength={160} value={name} onChange={e=>{setName(e.target.value);setRequestId('')}}/></label>
    <div className="admin-accreditation-actions"><button type="button" className="button button-outline" disabled={busy||name.trim().length<2} onClick={()=>void viewPreview(name)}>Previsualizar nombre manual</button><button className="button button-gold" disabled={busy}>Generar y subir a OneDrive</button></div>
   </form>
  </section>
  <section className="admin-card"><h2>Personas confirmadas ({data.confirmed.length})</h2><p>El listado usa el estado «Confirmada» del panel y excluye registros archivados, eliminados o históricos. Un lote sólo agrega los certificados que todavía no existen.</p>
   <div className="admin-accreditation-actions"><button className="button button-gold" disabled={busy||!data.confirmed.length} onClick={()=>{if(window.confirm(`¿Generar y subir los certificados faltantes de las ${data.confirmed.length} personas confirmadas?`))void action({action:'batch'})}}>Generar lote de confirmados</button><button className="button button-outline" disabled={busy} onClick={()=>void refresh().catch(()=>setError('No se pudo actualizar el listado.'))}>Actualizar listado</button></div>
   <div className="certificate-table"><table><thead><tr><th>Nombre</th><th>Certificado</th><th>Acciones</th></tr></thead><tbody>{data.confirmed.map(p=><tr key={p.reference}><td>{p.name}<small>{p.reference}</small></td><td>{p.status?statuses[p.status]:'Sin generar'}</td><td><button className="button button-outline" disabled={busy} onClick={()=>void viewPreview(p.name)}>Previsualizar</button> <button className="button button-gold" disabled={busy||!!p.certificate_id} onClick={()=>void action({action:'confirmed',reference:p.reference})}>Generar</button></td></tr>)}</tbody></table></div>
  </section>
  <section className="admin-card"><h2>Certificados y estado de OneDrive</h2><p>Podés cerrar el navegador: los trabajos en cola continúan en el panel. Reintentar y regenerar conservan el mismo archivo de OneDrive.</p>
   {!data.certificates.length?<p>Todavía no hay certificados generados ni en cola.</p>:<div className="certificate-table"><table><thead><tr><th>Destinatario</th><th>Estado</th><th>PDF / OneDrive</th><th>Acciones</th></tr></thead><tbody>{data.certificates.map(c=><tr key={c.id}><td>{c.name}<small>{c.kind==='manual'?'Carga manual':'Inscripción confirmada al solicitar'} · Versión {c.revision}</small></td><td>{statuses[c.status]}{c.status==='failed'&&<small>{c.error_code==='not_confirmed'?'La inscripción dejó de estar confirmada.':c.error_code==='template_changed'?'El diseño cambió. Usá Regenerar para aplicar el vigente.':c.error_code==='onedrive_config'?'Falta vincular la cuenta Microsoft. El PDF local está disponible.':c.error_code?.startsWith('onedrive_')?'No se pudo completar la subida a OneDrive. El PDF local se conserva.':'Revisá el nombre y reintentá la generación.'}</small>}</td><td>{c.downloadable&&<a href={`/api/admin/certificados/${c.id}/pdf`}>Descargar PDF</a>}{c.status==='ready'&&c.storage_url&&<a href={c.storage_url} target="_blank" rel="noopener noreferrer">Ver en OneDrive</a>}</td><td>{c.status==='failed'&&<button className="button button-outline" disabled={busy} onClick={()=>void action({action:'retry',id:c.id})}>Reintentar subida</button>} <button className="button button-outline" disabled={busy||['working','queued'].includes(c.status)} onClick={()=>{const edited=c.kind==='manual'?window.prompt('Nombre para regenerar el certificado:',c.name):undefined;if(edited===null)return;if(window.confirm('¿Regenerar y actualizar el mismo archivo de OneDrive?'))void action({action:'regenerate',id:c.id,...edited!==undefined?{name:edited}:{}})}}>Regenerar</button></td></tr>)}</tbody></table></div>}
  </section>
 </div>
}
