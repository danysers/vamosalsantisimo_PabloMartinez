# Certificados del taller — etapa OneDrive

## Operación y permisos

Sección `/admin/certificados` sólo en panel, con `CERTIFICATES_ENABLED=1`.
Acceden configuración, inscripción/pagos y quienes pueden cargar sponsors
(`role=sponsor` o `sponsor_access=true`). No reciben permisos adicionales de
pagos, QR, correos ni otras secciones.

Se conservan individual, lote de confirmados y manual. Confirmado significa
`status='confirmed' AND registration_is_current(id)`; se comprueba de nuevo al
procesar. Los manuales no crean inscripciones, pagos ni QR. Homónimos tienen
UUID distintos. Repetir una solicitud no duplica el certificado.

El usuario pidió empezar de cero el 11/12/2026. La migración0045 archiva sólo
el historial anterior del evento `formacion-catolica-2026`, conserva PDFs e IDs
remotos y libera la unicidad para la nueva etapa. No borra ni mueve archivos de
Google Drive. Los archivados no se listan, procesan ni descargan desde el módulo
actual. No es una reemisión masiva.

## OneDrive y autorización

**Los nuevos sólo usan OneDrive. No hay fallback a Google Drive.** No cambia la
integración/carpeta de sponsors. No se crean permisos ni enlaces públicos.

Variables privadas exclusivas del panel:

- `CERTIFICATES_ONEDRIVE_SHARE_URL`: enlace HTTPS aprobado de `1drv.ms` o
  `onedrive.live.com`. Graph resuelve y restringe operaciones a esa carpeta.
- `CERTIFICATES_ONEDRIVE_CLIENT_ID`: aplicación Microsoft autorizada para la
  cuenta. Debe admitir cuentas personales para este destino personal.
- `CERTIFICATES_ONEDRIVE_TENANT`: por defecto `consumers`.
- `CERTIFICATES_ONEDRIVE_REFRESH_TOKEN`: autorización inicial delegada OAuth
  oficial, scopes `Files.ReadWrite` y `offline_access`.
- `CERTIFICATES_ONEDRIVE_CLIENT_SECRET`: sólo para una aplicación confidencial.

El enlace compartido no sustituye la autorización OAuth de la automatización.
Una sesión de navegador o un plugin de ChatGPT tampoco autoriza al servidor.
No pedir contraseñas, claves ni tokens por chat: usar consentimiento Microsoft
y configuración privada del servidor. No reutilizar otra cuenta/app sin verificar.

El refresh token rotado se conserva en `certificate_storage_tokens`, cifrado
AES-256-GCM y ligado al client ID y BETTER_AUTH_SECRET. Un bloqueo transaccional
serializa renovaciones; el access token sólo se cachea en memoria. Respaldar DB
y secreto antes de rotarlos. Tras importar la autorización se puede quitar el
refresh token inicial del entorno. Otro client ID requiere revincular.

Si falta autorización, la UI lo informa; el PDF local se genera y se conserva
el fallo `onedrive_config`. La descarga funciona; reintentar después de vincular.
No declarar comprobada una subida real sin probar con la cuenta autorizada.

## Idempotencia y seguridad

Ruta estable `Certificado-<UUID>.pdf`, conocida aunque se pierda la respuesta de
OneDrive. El nombre personal está en el PDF y en el panel. La descripción del
archivo identifica evento y UUID. Una sesión de subida usa conflictBehavior
`fail`, nunca `rename`. El URL preautorizado recibe bytes sin bearer de Graph;
no se almacena en logs. Este adaptador requiere OneDrive personal para conservar
la descripción de propiedad.

Readback verifica carpeta, nombre, descripción, ID, tamaño y hash SHA1 de
OneDrive o bytes limitados si falta hash. Redirecciones de descarga sólo permiten
HTTPS de hosts Microsoft admitidos y no reciben bearer. La regeneración explícita
actualiza el mismo ID con If-Match/eTag. Archivos ajenos y cambios concurrentes
fallan de forma cerrada. No se cambia sharing.

## Diseño vigente y despliegue privado

V7, opción6 «Barca, agua y pez», sin remo. SHA256:
`e6c2887c9e1eafa90755518f80f0460336b47a475a2b3fcbe90e7a86000f611c`.
Versión `taller-2026-v7-barca-pez-6-name-1`. Sólo se cambia destinatario; firma
real y arte aprobado se conservan. PNG1491×1055 equivale a unos127ppp en A4,
no300ppp nativos. PDF A4 horizontal sin deformación, Caslon Text/OFL embebida,
tildes/ñ y hasta2líneas. Nombres que no caben se rechazan.

`CERTIFICATES_TEMPLATE_PATH` apunta al montaje privado readonly. PNG firmado
excluido de Git, contexto Docker y GHCR. Transferir a archivo v7 nuevo; no
sobrescribir inode v4 montado. Respaldar plantilla/config anteriores, cambiar
Source/env en Docker y Dokploy y reiniciar sólo panel para limpiar caché.
Archivo0444, padre0700. Dokploy0.30.8 conserva Source/Target pero omite ReadOnly;
mantener ReadOnly:true en Spec y modo0444 para no-root.

No reemitir históricos. Un trabajo sin PDF de versión vieja requiere Regenerar
explícitamente. Un PDF ya guardado no se sustituye por un retry.

Antes de migrar, pausar worker anterior para evitar Google Drive. Respaldar DB y
configuración; aplicar0045 con imagen verificada y cambiar sólo panel al digest
inmutable. No publicar latest ni reiniciar web pública. Conservar
WORKSHOP_RUN_MIGRATIONS=0 si se migra mediante contenedor efímero.

Pruebas: mocks Graph/OAuth (incluyen timeout tras commit), PostgreSQL descartable
para cola/reset/permisos, PDF sintético sin firma en CI y revisión visual privada
v7 con nombre largo. No subir nombres ficticios al destino productivo. No emails.

## Vista previa y estado del PDF

Previsualizar abre una pestaña de preparación durante el clic, antes de la
petición async, y luego navega al PDF local. No necesita OneDrive. Si el
navegador bloquea/cierra la pestaña, aparece un diálogo visible con Abrir PDF,
Descargar vista previa y errores. No se agregan enlaces ocultos arriba ni se
relaja object-src/frame-src/CSP. El opener se elimina inmediatamente.

PDF generado y subida cloud son estados diferentes: un fallo OneDrive con PDF
persistido se muestra «PDF listo · OneDrive pendiente», con descarga también en
la fila de la persona confirmada. Si OneDrive no está vinculado, los botones
dicen Generar PDF y la subida no se ofrece como terminada. Reintentar subida
queda deshabilitado mientras falta conexión, sin impedir previsualizar/descargar.
