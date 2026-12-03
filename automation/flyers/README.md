# Flyers del evento con Hermes

Origen: **feed de logos del panel** en
`https://paneltaller2026.vamosalsantisimo.com/api/public/sponsors`.
El panel también archiva cada logo en Drive (`sponsors-2026`). Destino de flyers:
https://drive.google.com/drive/folders/1QMFs67vBo8rY87oARIVSmxZDd1F-j6fJ

El timer `vas-flyers.timer` revisa el feed cada quince segundos, sin leer los
logos desde Drive. Sólo un conjunto
visual nuevo invoca Hermes + ChatGPT. Renombrar un logo o subir un PDF no consume
una generación. El gestor tiene **una única herramienta de composición**, sin
terminal, correo, pagos ni acceso arbitrario al servidor. Se reutiliza la sesión
ChatGPT de Hermes; no requiere FAL ni una clave de la API de imágenes.
El perfil de flyers usa `gpt-6-astra`, validado con la cuenta conectada. Se puede
fijar otro modelo disponible mediante `FLYER_HERMES_MODEL`, sin cambiar el gestor
general. No confiar en los modelos sintéticos que algunas versiones de Hermes
añaden al catálogo: si falla su consulta por descompresión Brotli, consultar el
catálogo real con `Accept-Encoding: identity` antes de elegir el modelo.

`compose.py` usa las cuatro bases aprobadas de `templates/plantillas.json`.
Historia y muro reciben la misma lista, en el orden explícito del panel cuando
existe. Se conserva el orden inicial del kit y las altas nuevas se agregan al
final. Las seis marcas históricas señaladas en el manifiesto conservan su
recuadro hasta que el panel aporte su propio logo. Si cambia el checksum de un
logo del panel, el compositor usa el archivo actualizado.

Hasta 18 marcas se usan dos filas de nueve. Entre 19 y 27 se usan tres filas
de siete, ocho o nueve columnas y se pagina el excedente. Para un ajuste
manual usar `FLYER_FIRST_PAGE_MODE=three`, que habilita seis columnas hasta 18.
Todos los logos ocupan un recuadro, incluido Mila Club. Se verifican los píxeles
fuera de cada recuadro ocupado antes y después de guardar. El manifiesto de
publicación registra la revisión de render, el modo y el checksum de cada base.
Los logos nuevos son PNG/JPEG/WebP
estáticos validados por el panel, hasta 4 MiB y 20 millones de píxeles. El worker
comprueba firma, tamaño y checksum antes de entregar archivos locales a Hermes;
Hermes nunca recibe credenciales de la base.

Cada cambio genera `flyer-evento-historia-vN.png`, `flyer-evento-muro-vN.png`,
una imagen blanca de impresión y nueve PDFs: 11×15, A4 de dos y Oficio de tres;
además A4 de cinco y Oficio de siete tarjetas de 85×113 mm, cada uno en frente
solo, doble faz por borde largo y doble faz sin invertir. Cuando hay
continuaciones se empareja cada frente con el reverso aprobado del Taller.
Imprimir al 100 %, sin ajustar a la hoja. El primer
par automático es V3. Una constancia JSON se sube **al final**, después de verificar
las sumas de los archivos. La web sólo publica pares completos y mantiene el
último correcto ante errores. El worker de sponsors sincroniza también esos
pares cada cinco minutos; el colgante, vista previa, descarga y compartir usan
la misma versión. En “Ayudanos a repartir los flyers” se publican también los
nueve PDFs de impresión de esa misma versión. El modal ofrece además descarga para muro y continuaciones.

La carpeta [PDF de impresión vigentes](https://drive.google.com/drive/folders/1ZcDdIh78B01zLN1aozl64rwUlJagEtC-)
mantiene un PDF por formato, con nombre y enlace de Drive estables. Después de
publicar la edición web, el worker verifica y sustituye el contenido de cada
archivo en esa carpeta. Si se interrumpe, reintenta sin regenerar. Sólo tras
verificar los nueve archivos se envían a la papelera los duplicados etiquetados
por este mismo proceso. No se tocan archivos ajenos ni la carpeta que abastece
el feed web.

## Instalación Oracle

Código `/opt/vas-flyers`; entorno Pillow separado en `/opt/vas-flyers/venv`;
estado y trabajos privados `/var/lib/vas-flyers`; credenciales Drive sólo en
`/etc/vas-flyers.env` (0600), reutilizadas de la configuración privada existente.
Hermes se ejecuta con la instalación existente y un perfil de trabajo separado,
sin reemplazar el modelo/configuración del gateway general.
En Hermes con PM, el worker consulta `pm.environments --format json` y ejecuta
el gestor con el Python y las dependencias seleccionados por esa instalación.
Si esa selección falla, se detiene; no vuelve silenciosamente a un Python viejo.
El gestor activa `hermes_bootstrap` antes de importar autenticación. El compositor
se ejecuta en modo Python aislado (`-I`) para que las dependencias de Hermes no
se mezclen con el entorno Pillow, que puede usar otra versión de Python.
Las instalaciones anteriores conservan su ruta `venv/bin/python`. Las
credenciales OAuth de Drive no se pasan al proceso del gestor.

El perfil dedicado de flyers debe conservar la herramienta directa, sin el
catálogo general introducido en Hermes 0.23:

```yaml
tools:
  tool_search:
    enabled: "off"
```

El guard de `hermes_job.py` exige que el agente exponga únicamente
`generate_event_flyers` antes de hacer una solicitud al modelo.

El servicio se serializa por `flock`, limita CPU al 40%, memoria a 1536 MiB y
pospone trabajos cuando la memoria disponible del host cae por debajo del 15%.
No abre puertos. La cola y las cargas son idempotentes; un fallo se reintenta en
el siguiente ciclo y no reemplaza los flyers vigentes.

Operación: `systemctl status vas-flyers.timer`, `journalctl -u vas-flyers.service`,
`systemctl start vas-flyers.service` para revisión manual, `systemctl stop
vas-flyers.timer` para pausar. El log detallado de Hermes queda privado junto al
trabajo. Si vence ChatGPT, renovar con `hermes auth add openai-codex --type oauth`.
Telegram queda pendiente para otra versión.

## Redes de sponsors en la web

En `sponsors-2026`, mantener un único **redes-sponsors.txt**, texto UTF-8 con
una línea `Nombre del sponsor, https://enlace-completo`. Para cada imagen nueva,
el nombre debe coincidir con su archivo sin extensión (se ignoran acentos,
mayúsculas, guiones y espacios). Los originales usan `Mila Club`, `Paseo Alma
Verde`, `Cabildo Casual Bar` y `Las Kalas Rental Suites`. Ver el TXT de ejemplo.
Un enlace vacío conserva el logo sin hacerlo clicable. Se admiten comentarios
que empiecen con `#` y nombres entre comillas si contienen comas.

El worker valida propietario, tamaño máximo 64 KiB, checksum, UTF-8, nombres
únicos y enlaces HTTPS antes de publicar. Ante TXT inválido conserva la última
galería correcta y registra el error en el worker. Las redes se actualizan en el
ritmo de sincronización existente, sin llamadas adicionales a Hermes ni nuevos
flyers. Los enlaces se abren en otra pestaña con `noopener noreferrer`.

Pruebas: `python -m unittest discover -s automation/flyers -p 'test_*.py'`
y `node --test tests/flyer-sync.test.mjs tests/flyer-feed.test.mjs`.
