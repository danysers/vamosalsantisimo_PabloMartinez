# Certificados del taller

## Operación

La sección `/admin/certificados` está disponible únicamente en el panel para
los roles `configuration` y `registration_operator` si `CERTIFICATES_ENABLED=1`.
Permite vista previa PDF sin persistencia, generación individual, lote de
confirmados y carga manual. El criterio del listado es exactamente
`registrations.status = 'confirmed' AND registration_is_current(id)`; no
reinterpreta pagos ni modifica inscripciones. El worker vuelve a comprobarlo
antes de generar. Los manuales no crean personas, pagos, correos ni QR.

El lote agrega los certificados faltantes. Una inscripción tiene como máximo
un certificado por evento. Las cargas manuales se identifican por UUID de
solicitud: dos personas con el mismo nombre no se fusionan. La regeneración
actualiza el mismo registro y archivo de Drive. Los reintentos conservan el PDF
local y el ID preasignado de Drive, incluso tras una respuesta de red incierta.

Cada certificado tiene estado `queued`, `working`, `ready` o `failed`. Los fallos
no se reintentan indefinidamente: el operador usa «Reintentar subida» o corrige
el nombre y regenera. El PDF local se puede descargar aunque Drive haya fallado.
La versión de un certificado existente se conserva hasta regenerarlo.

## Configuración aislada del panel

- `CERTIFICATES_ENABLED=1` habilita sección y worker dentro del **mismo** servicio.
- `CERTIFICATES_DRIVE_FOLDER_ID` identifica exclusivamente la carpeta de
  certificados. Nunca se reutiliza ni modifica `SPONSOR_DRIVE_FOLDER_ID`.
- `CERTIFICATES_ALLOW_LINK_ACCESS=1` sólo se configura si el dueño autorizó
  explícitamente conservar el acceso por enlace de la carpeta destino.
  Por defecto se rechazan carpetas con permisos `anyone` o `domain`.
- `CERTIFICATES_TEMPLATE_PATH` apunta a un archivo PNG privado montado de sólo
  lectura en el panel. La plantilla con la firma **no** se incluye en Git ni en
  la imagen pública. Su SHA256 aprobado se comprueba antes de renderizar.
- Se reutilizan `DRIVE_OAUTH_CLIENT_ID`, `DRIVE_OAUTH_CLIENT_SECRET` y
  `DRIVE_OAUTH_REFRESH_TOKEN` existentes, sin ampliar scopes ni crear permisos.

El worker invoca un endpoint local de propósito único. Su HMAC está ligado a
`BETTER_AUTH_SECRET`; no admite nombres, IDs ni rutas por parámetros. Sólo puede
procesar el siguiente trabajo del evento configurado. El endpoint no devuelve
datos personales. Las operaciones de usuario requieren sesión, rol y Origin.
La web pública oculta todas estas rutas mediante el aislamiento existente.

La migración `0044_workshop_certificates` es aditiva. Antes de desplegar:
respaldar DB y configuración; comprobar plantilla/montaje; probar en PostgreSQL
desechable y ejecutar smoke/escáner de la imagen ARM. Publicar sólo el tag SHA y
fijar únicamente el servicio del panel al digest. No mover `latest` ni reiniciar
el servicio público. Una actualización normal futura debe conservar el montaje
privado y estas variables.

## Diseño y fuentes

PDF A4 horizontal (297 × 210 mm), sin deformar el arte aprobado 1491 × 1055.
La imagen conserva retrato, firma real, autoridades, símbolo y texto fijo.
Una máscara vectorial cubre sólo la muestra del destinatario; el nombre nuevo
se dibuja con fuente embebida. Se ajusta el tamaño y se usan hasta dos líneas,
sin recortar. Si no cabe de forma legible se informa un error.
La imagen original equivale a unos 127 ppp en A4: no son 300 ppp nativos.

`assets/certificates/LibreCaslonText-Regular.ttf` es una instancia estática
`wght=400` de Libre Caslon Text, distribuida con `OFL.txt`. Fuente original:
https://github.com/google/fonts/tree/main/ofl/librecaslontext

Los tests de CI usan un fondo sintético sin firma para probar nombres y
geometría. La plantilla real se valida y revisa visualmente en el entorno
privado. No subir PDFs de prueba con nombres ficticios al Drive productivo.
