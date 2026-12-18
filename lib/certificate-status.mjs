export function certificateStatus(record) {
 if(record.status==='failed'&&record.downloadable&&record.error_code?.startsWith('onedrive_'))return {
  label:'PDF listo · OneDrive pendiente',
  detail:record.error_code==='onedrive_config'?'El PDF ya se puede descargar. Falta vincular OneDrive para la subida automática.':'El PDF se puede descargar. La subida a OneDrive no se completó.',
 }
 if(record.status==='failed')return {label:record.error_code==='template_changed'?'Requiere regenerar el diseño':record.error_code==='not_confirmed'?'Revisar inscripción':'No se pudo generar el PDF',detail:record.error_code==='not_confirmed'?'La inscripción dejó de estar confirmada.':record.error_code==='template_changed'?'Usá Regenerar PDF para aplicar el diseño vigente.':'Revisá el nombre y reintentá la generación.'}
 return {label:({queued:'En cola',working:'Preparando PDF / subida',ready:'Guardado en OneDrive'})[record.status]||'Sin generar',detail:''}
}
