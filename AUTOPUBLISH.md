# AutoPublish — implementación local, envío deshabilitado

Implementado sobre el trabajo existente de Kilo. No se han desplegado recursos,
activado crons, cambiado secretos, publicado en Meta ni modificado DNS/Gateway.
No hay servicios de generación de pago, R2, Queues ni dependencias nuevas.

## Flujo disponible

1. Guardar y aprobar contenido y su diseño vinculado en Marketing Studio/Creative
   Engine, usando D1 (modo Cloud). Asignar una fecha futura.
2. En AutoPublish, conectar una página mediante Facebook Login y elegir la página
   exacta devuelta por Meta. Instagram requiere una cuenta profesional vinculada.
3. Crear un trabajo seleccionando contenido aprobado y cuenta. Se rasteriza el
   diseño existente en Canvas a JPEG, se sube el archivo y se guarda una copia
   inmutable del texto, referencias y archivos del trabajo. También se admiten
   JPEG manuales. Para ambas redes se prepara un trabajo por cuenta.
4. La fecha corresponde siempre a **12:00 Bogotá = 17:00 UTC**, sin depender de la
   zona horaria del Mac. El calendario semanal limita los formatos permitidos.
   Se admiten fechas futuras hasta 90 días.
5. Cuando se habilite explícitamente el envío y se despliegue un cron, el Worker
   procesará los trabajos vencidos desde D1 aunque el Mac esté apagado. Los JPEG
   deben haberse preparado antes; no hay generador de nuevos diseños ni MP4 en
   el cron. El calendario por sí solo no inventa contenido ni crea trabajos.

El consumidor toma **un trabajo por ejecución**, para mantenerse dentro del
presupuesto de subrequests del Worker Free incluso con un carrusel de 10 imágenes.
En la futura activación, usar `triggers.crons: ["* * * * *"]` para vaciar la cola
minuto a minuto y aplicar reintentos. La fecha de vencimiento de cada trabajo
sigue siendo 17:00 UTC; el procesamiento remoto puede finalizar después según
cola y estado de Meta. Un cron exclusivamente `0 17 * * *` no resuelve los
contenedores asíncronos ni los reintentos en el mismo día. **Ambas configuraciones
del repositorio mantienen `triggers.crons: []`.**

## Formatos y alcance reales

| Formato | Instagram | Página Facebook |
| --- | --- | --- |
| Post | 1 JPEG, creación/consulta/publicación de contenedor | Foto sin publicar y feed con `attached_media` |
| Carrusel | 2–10 JPEG, `is_carousel_item`, contenedor padre `CAROUSEL` | Publicación multifoto de 2–10 JPEG (no carrusel de anuncios/enlaces) |
| Historia | JPEG 9:16, `STORIES`, solo cuenta Business | Bloqueada; conector de historias no implementado |
| Reel | Bloqueado: el motor solo exporta fotogramas | Bloqueado: no hay MP4 real ni carga de video implementada |

Los formatos verticales de Creative Engine producen 1080×1920; posts/carruseles
1080×1350. La exportación PNG/SVG/ZIP anterior se conserva. No se envían SVG,
HTML, ZIP, PNG renombrados ni fotogramas presentados como videos.

El servidor valida firma y estructura JPEG, dimensiones, relación de aspecto,
recuento y límite de 900 KB por archivo. La prueba de navegador comprueba además
la decodificación completa con Sharp. D1 guarda base64 con máximo **40 MB de
archivos por propietario** (más sobrecarga base64), deduplicados por SHA-256.
El límite detiene nuevas subidas; nunca activa pago ni borra archivos existentes.
No hay limpieza automática de archivos: hay que revisar capacidad antes de
preparar lotes grandes. Los JPEG se conservan para reintentos y auditoría.

## Conexión oficial pendiente

Usar una aplicación de Meta con **Unified Login** (Facebook Login for Business) y
el caso de uso de administración publicación de páginas/Instagram. Esta
implementación usa **Graph API v25.0** fijada en `src/meta/connector.ts`; no
afirma usar la versión más reciente.

La URL de autorización incluye `config_id` cuando se configura
`META_LOGIN_CONFIG_ID`; en ese modo los permisos vienen de la configuración de
login del panel de Meta (y no se envía `scope`). Si la variable está ausente,
el conector vuelve al flujo clásico y pide los mismos permisos por `scope`.

La configuración `1850930915959519` es de **System User Access Token (SUAT /
business integration system user)**: el conector lo detecta tras el intercambio
(vía `client_business_id` en `/me`), NO intenta `fb_exchange_token` (los SUAT no
expiran), verifica los permisos delegados con `debug_token` (`me/permissions`
no aplica) y guarda el token del sistema si la página no entrega uno propio. El
intercambio reintenta sin `redirect_uri` si la primera llamada se rechaza. La
configuración de login debe designar la página LinDev AI Studio y su cuenta
profesional de Instagram como activos, con los permisos mínimos listados abajo.

Permisos requeridos (deben estar en la configuración de login o solicitarse por
`scope` en su ausencia; todos son válidos para Unified Login):

- Facebook: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`.
- Instagram mediante Facebook Login: `pages_show_list`, `pages_read_engagement`,
  `instagram_basic`, `instagram_content_publish`.

No mezclar estos scopes con `instagram_business_*` del flujo diferente de
Instagram Login. El usuario debe tener acceso para crear contenido en la página.
Las cuentas/páginas elegibles se consultan con paginación: `me/accounts`
(con `me/assigned_pages` como ruta de reserva para SUAT) con los campos planos
`id,name,access_token,tasks,instagram_business_account` — **sin campos anidados**
(los tokens SUAT rechazan la sintaxis `instagram_business_account{...}` con
Graph code 100) — y `account_type` se confirma después sobre el nodo de
Instagram con una consulta GET independiente que jamás bloquea el
descubrimiento de la página. `paging.next` solo aporta el cursor `after`
validado (host `graph.facebook.com`, sin credenciales). Cada página se clasifica
explícitamente: vinculada a Instagram profesional, sin Instagram, vínculo
rechazado por Meta, o sin permiso de publicación. Los permisos denegados
bloquean la conexión. El modo de la app, roles, revisión de permisos, acceso
avanzado y eventual verificación empresarial deben comprobarse en el panel de
Meta para las cuentas concretas; los mocks no validan esos requisitos.

En el Worker elegido, antes de utilizarlo remotamente, se necesitarán estas
configuraciones, **no escritas ni modificadas durante esta tarea**:

| Nombre | Tipo | Uso |
| --- | --- | --- |
| `META_APP_ID` | Variable pública | Aplicación oficial |
| `META_APP_SECRET` | Worker Secret | Intercambio OAuth/debug de tokens |
| `META_LOGIN_CONFIG_ID` | Variable pública | Unified Login `config_id`; los permisos se definen en la configuración de login de Meta |
| `META_ENCRYPTION_SECRET` | Worker Secret independiente, aleatorio | AES-GCM/HKDF de tokens en D1; conservar estable |
| `AUTOPUBLISH_PUBLIC_ORIGIN` | Variable pública | Origen HTTPS del Worker existente, sin ruta ni query |
| `AUTOPUBLISH_ENABLED` | Variable, ausente o `false` por defecto | `true` habilita llamadas de publicación; no configura cron |

Registrar exactamente esta URL de redirección OAuth válida en Meta:

`https://<origen-del-worker>/api/v1/autopublish/connections/callback`

Luego **AutoPublish → Conexiones → Autorizar en Meta → seleccionar la página**.
El cliente no puede sustituir el App ID ni el callback por entradas arbitrarias.
State de 10 minutos, vinculado al propietario, consumido una vez; selección de
página también de 10 minutos. Tokens de usuario/página solo en servidor; la
selección temporal y las conexiones se cifran. No se devuelven tokens al frontend.
La expiración se registra de forma conservadora; cuando corresponda se vuelve a
autorizar. No se promete renovación indefinida del token.

## Acceso a los archivos por Meta

Meta necesita descargar los archivos sin cookies. Se agrega únicamente
`GET/HEAD /api/autopublish-media/<uuid>?key=<capacidad-aleatoria>` al Worker.
Sin la capacidad correcta no se devuelve contenido. No hay listado público ni
acceso público a campañas/diseños/API privada; la URL de archivo es compartible
por quien la conozca, así que debe tratarse como un enlace privado.

Utilizar un origen existente del Worker donde Cloudflare Access no intercepte
esta URL antes de llegar al Worker. Verificarlo desde una sesión sin cookies.
**No se cambió Access, DNS, Gateway ni lindev.lat.** Si el origen actual exige
Access delante de todo el Worker, la entrega a Meta queda pendiente de resolver
por separado; un mock no demuestra accesibilidad desde Meta.

## Persistencia, concurrencia y fallos

- Migraciones `0004_auto_publish.sql` y `0005_autopublish_delivery.sql` aditivas.
  No se modifican campañas, contenidos ni diseños al publicar.
- `UNIQUE(owner_id, dedupe_key)` y SHA-256 sobre identidad completa; misma pieza,
  cuenta y fecha no se encola dos veces, incluso concurrentemente.
- Reclamo atómico `pending → processing`, token de ejecución y vencimiento de
  15 minutos. Estado/auditoría se escriben en una transacción con CAS.
- Contenedores/IDs de fotos se guardan antes de publicar. Las fotos de Facebook
  se cargan como no publicadas; no se usa un enlace como sustituto de foto.
- Instagram consulta `status_code`; `IN_PROGRESS` espera 5 minutos conservando
  el contenedor. Máximo 24 consultas de espera. Errores transitorios usan espera
  exponencial desde 5 minutos, con máximo 3 intentos fallidos.
- Un fallo de transporte/5xx al confirmar publicación o un Worker interrumpido
  deja `needs_review`: **nunca se reenvía automáticamente**. No se promete
  exactly-once ante fallos de red de Meta.
- La interfaz permite confirmar manualmente el ID publicado o confirmar que no
  existe publicación antes de autorizar otro intento. Ambas acciones se auditan.
- Cancelar conserva trabajo e historial. No se cancela un trabajo en ejecución.
- Contenido/diseño editado o retirado de aprobación, o campaña pausada/completada,
  bloquea el envío. Las conexiones se seleccionan por ID, nunca “la primera”.
- Errores no incluyen respuestas crudas de Meta, tokens ni URLs de capacidades.
- Trabajos antiguos de Kilo sin texto/archivos/cuenta se conservan y fallan con
  mensaje explícito; no se intentan publicar contenidos vacíos.

## Pruebas reproducibles (sin Meta real)

```sh
pnpm --filter lindev-office-worker typecheck
pnpm --filter web exec tsc --noEmit
pnpm --filter lindev-office-worker test
pnpm --filter web test:all
pnpm --filter lindev-office-worker test:autopublish:workerd
node apps/web/tests/autopublish-media-browser.cjs
pnpm --filter web build
```

La prueba workerd usa una base temporal, todas las migraciones reales,
`remoteBindings: false` y `tests/fixtures/empty.env` para no cargar secretos del
usuario. Reinicia workerd y verifica archivos, tokens, historial y no repetición.
La prueba de navegador usa Chrome headless con perfil temporal, sin el perfil del
usuario: Canvas exporta 7 JPEG, Sharp decodifica los píxeles, confirma medidas,
cinco slides distintos y rechazo de reel. `CHROME_PATH` permite otro ejecutable.

Pruebas HTTP pasan por `worker.fetch`, sesión/owner/CSRF, OAuth simulado y rutas
reales. Pruebas de cron llaman `worker.scheduled`/`runAutoPublish` y el conector
real; únicamente `fetch` de Meta está simulado y rechaza destinos inesperados.
**Ninguna de ellas certifica publicaciones, permisos o conectividad con Meta real.**

## Antes de publicar realmente

Elegir el Worker/D1 correcto y revisar el placeholder de producción existente;
no sustituirlo por el ID de canario sin una decisión explícita. Aplicar las
migraciones y desplegar únicamente cuando se autorice. Completar app/permisos,
configuración y OAuth de Meta, comprobar URL de JPEG sin cookies, y realizar una
publicación de prueba real autorizada. Solo después activar envío y cron.
No es necesario mantener el Mac encendido para trabajos ya persistidos.

Referencias oficiales para comprobar al conectar (las páginas de Meta devolvieron
HTTP 429 al intentar leerlas durante esta implementación; no se da por validada
la configuración actual de una app real):

- [Instagram con Facebook Login: publicación](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/content-publishing/)
- [Publicación en páginas de Facebook](https://developers.facebook.com/docs/pages-api/posts/)
- [Versiones de Graph API](https://developers.facebook.com/docs/graph-api/changelog/versions/)
- [Colección oficial de Meta en Postman](https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api)
