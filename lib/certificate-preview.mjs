// Open during the original click, before awaiting fetch, to retain the browser's
// user gesture. If popups are blocked/closed, the UI shows its own visible links.
export async function prepareCertificatePreview(name,{
 fetchImpl=fetch,
 openWindow=()=>window.open('about:blank','_blank'),
 createObjectURL=blob=>URL.createObjectURL(blob),
}={}) {
 let popup=null
 try {
  try {
   popup=openWindow()
   if(popup){popup.opener=null;popup.document.title='Preparando vista previa';popup.document.body.textContent='Preparando la vista previa del certificado…'}
  }catch{try{popup?.close()}catch{}popup=null}
  const r=await fetchImpl('/api/admin/certificados/preview',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})})
  if(!r.ok){let message='No se pudo preparar la vista previa. Reintentá.';try{const body=await r.json();if(typeof body.error==='string')message=body.error}catch{}throw Error(message)}
  if(!r.headers.get('content-type')?.startsWith('application/pdf'))throw Error('El servidor no devolvió un PDF. Recargá el panel y reintentá.')
  const url=createObjectURL(await r.blob())
  let opened=false
  if(popup&&!popup.closed){try{popup.location.replace(url);opened=true}catch{try{popup.close()}catch{}}}
  return {url,opened}
 }catch(error){try{popup?.close()}catch{}throw error}
}
