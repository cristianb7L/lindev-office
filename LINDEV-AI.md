# LinDev AI · DeepSeek

La UI Next.js se exporta como archivos estáticos. La sesión HTTP-only, el control
de propietario, CSRF y `/api/v1` pertenecen a `apps/worker`, no al servidor Next.
LinDev AI añade `/api/v1/ai/chat` a ese Worker. El Gateway y los siete apartados
existentes siguen disponibles. No se sustituye el almacenamiento local/cloud de
Marketing Studio ni Creative Engine.

## Configuración privada

Configura las variables **en el entorno del Worker**. En desarrollo Wrangler usa
`apps/worker/.dev.vars` (ya ignorado por Git). Conserva los valores existentes de
`SESSION_SECRET`, `OWNER_GITHUB_ID`, `GH_CLIENT_ID` y `GH_CLIENT_SECRET`. No copies
secretos a código, comandos registrados, variables `NEXT_PUBLIC_*` ni capturas.

```dotenv
DEEPSEEK_API_KEY=<tu clave privada>
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-flash
```

La URL y el modelo tienen esos valores predeterminados; cualquier otro destino o
modelo se rechaza para evitar enviar la clave a terceros. No se siguen redirects.
La clave es obligatoria. `apps/web/.env.local` no se modifica ni se necesita para
el chat: Next no ejecuta esta API. Para una futura instalación cloud, las mismas
variables deben existir como bindings privados del Worker; esta integración no
despliega ni configura recursos remotos.

## Iniciar localmente

Con Node 22 y las dependencias del workspace instaladas, desde la raíz:

```bash
pnpm --filter web build
pnpm --filter lindev-office-worker db:ai:local
pnpm --filter lindev-office-worker dev:ai
```

La migración es aditiva y el comando lleva `--local`: aplica `0001`, `0002` y
`0003` pendientes a la D1 local existente. No modifica bases remotas. El comando
de desarrollo reutiliza `wrangler.d1local.jsonc` con los assets de `apps/web/out`.
Abre `http://127.0.0.1:8787/office` e inicia la sesión GitHub existente. La OAuth App
local debe tener como callback `http://127.0.0.1:8787/api/auth/callback`; mantén el
mismo hostname durante el flujo. Si tu OAuth local ya usa otro puerto/hostname,
ajusta los argumentos locales y el callback de forma coherente. No se añade un
bypass de autenticación. Para HTTPS local, usa `--local-protocol https` y el
callback HTTPS correspondiente si tu navegador exige HTTPS para cookies Secure.

`pnpm dev` conserva su comportamiento previo (Next y Gateway); por sí solo no sirve
la API del Worker. Si necesitas los agentes locales del Office, inicia también
`pnpm dev:gateway` en otra terminal. Las credenciales de DeepSeek solo las necesita
el Worker.

## Verificar el chat real

1. En Office selecciona **LinDev AI**. Sin clave, se muestra el estado no operativo
   y Enviar permanece deshabilitado. El indicador «Configurado» solo confirma la
   presencia/configuración de variables, no la validez de la clave ni el saldo.
2. Con clave válida y saldo existente, selecciona **Rápido** y envía una pregunta
   breve. Esta acción consume tokens. Debes ver una respuesta y su uso de tokens;
   recarga la página para verificar que el historial se conserva.
3. En Network del navegador solo debe aparecer el POST a `/api/v1/ai/chat`, con
   cookies y `x-lindev-csrf`. Nunca una llamada directa ni una clave de DeepSeek.
4. Puedes probar **Avanzado** y **Máximo**, esperando al menos 12 segundos entre
   solicitudes. En la API oficial se envían `reasoning_effort: none/high/max` y
   `thinking.type: disabled/enabled/enabled`. El razonamiento interno no se expone
   ni se almacena.
5. En contexto opcional, selecciona uno de los siete departamentos, pega texto y
   marca el permiso para el próximo mensaje. Sin marcarlo, ese texto no se envía.
   No hay consultas automáticas a datos departamentales ni herramientas de acción.
6. Clave inválida y saldo insuficiente deshabilitan el envío hasta revisar estado.
   Saturación, timeout y problemas de red muestran errores reales, sin respuestas
   simuladas. «Revisar estado e historial» permite recuperar una respuesta guardada
   si se perdió la conexión; no reenvía el mensaje al proveedor.

## Persistencia y consumo

- Tablas D1 nuevas: `ai_turns`, `ai_requests`, `ai_quota`. Todas las consultas usan
  el propietario verificado de la sesión. No se acepta un owner enviado por el cliente.
- Historial: se muestran los 10 últimos turnos de cada conversación y las 50
  conversaciones recientes. Los turnos anteriores permanecen en D1. No se guardan
  mensajes en localStorage. «Nueva conversación» no borra datos.
- El texto adicional de contexto solo se usa en esa llamada y no se persiste como
  campo; las respuestas pueden contener datos derivados y pasan a formar parte del
  historial. Para excluir esas respuestas del contexto futuro, inicia otra conversación.
- No se cambian los contratos de backup/export/wipe de Marketing y Creative: el
  historial AI no forma parte de esos backups ni de su borrado. No hay borrado de
  conversaciones en esta versión; la retención se gestiona por separado en D1.
- Entrada: 4000 caracteres por mensaje y contexto; cuerpo HTTP hasta 40 KB leído
  por chunks; conversación enviada hasta 24 KB, quitando turnos antiguos completos.
- Salida máxima: 1024/4096/8192 tokens, incluido razonamiento. Si el razonamiento
  agota el límite sin respuesta, se muestra un error; prueba Rápido.
- Timeout del proveedor: 90 segundos. Una solicitud concurrente por propietario,
  intervalo mínimo de 12 segundos, 50 intentos/día y 100.000 unidades de presupuesto
  por día UTC. Las reservas son atómicas y sobreviven a reinicios. Se reserva una
  cota conservadora (bytes UTF-8 de entrada + margen + salida máxima); no equivale
  al uso facturado exacto ni a un límite monetario de toda la cuenta DeepSeek.
- Los fallos conservan la reserva para cubrir cobros inciertos. No hay reintentos
  automáticos; un requestId ya intentado no vuelve a facturarse desde esta API.
  Estos límites solo cubren LinDev AI; otros consumidores de la misma clave quedan fuera.

## Pruebas

```bash
pnpm --filter lindev-office-worker typecheck
pnpm --filter web exec tsc --noEmit
pnpm --filter @office/shared typecheck
pnpm --filter lindev-office-worker test
pnpm --filter lindev-office-worker test:ai:workerd
pnpm --filter web test:ai
pnpm --filter web test:creative
pnpm --filter web test:marketing
pnpm --filter web test:backup
pnpm --filter web test:api-adapters
```

Las pruebas usan sesiones sintéticas, SQLite/D1 local y un transporte DeepSeek
simulado, sin saldo ni llamadas facturables. La prueba workerd usa almacenamiento
temporal aislado y no carga `.dev.vars` ni `.env.local`.

Referencias oficiales consultadas: [modelo y alias](https://api-docs.deepseek.com/api/responses),
[Chat Completions](https://api-docs.deepseek.com/api/create-chat-completion/),
[Thinking](https://api-docs.deepseek.com/guides/thinking_mode/),
[errores](https://api-docs.deepseek.com/quick_start/error_codes/).

## Inventario de archivos de esta integración

Nuevos:

- `packages/shared/src/ai.ts`: contratos y límites públicos.
- `apps/worker/src/ai/deepseek.ts`: cliente oficial, configuración y errores seguros.
- `apps/worker/src/ai/routes.ts`: endpoint, validación y contexto autorizado.
- `apps/worker/src/db/ai-store.ts`: historial, idempotencia y reservas atómicas.
- `apps/worker/migrations/0003_ai_chat.sql`: esquema aditivo.
- `apps/web/src/components/departments/LinDevAiView.tsx`: interfaz de chat.
- `apps/worker/tests/ai.test.ts`: integración HTTP y proveedor simulado.
- `apps/worker/tests/ai-workerd.test.ts`: D1 local real y reinicio.
- `apps/web/tests/ai-client.test.ts`: cliente, CSRF y errores.
- `LINDEV-AI.md`: esta guía.

Modificados:

- `apps/worker/src/index.ts`: conecta AI después de los gates existentes.
- `apps/web/src/lib/api-client.ts`: métodos AI y conservación de errores tipados.
- `apps/web/src/components/layout/LinDevShell.tsx`: navegación adicional y selector adaptable.
- `apps/web/src/app/office/page.tsx`: carga de la nueva vista.
- `apps/web/next.config.ts`: excluye APIs privadas del caché PWA.
- `packages/shared/package.json`: exporta el contrato AI.
- `apps/worker/package.json`, `apps/web/package.json`: scripts de inicio y pruebas.
- `.gitignore`: ignora `.env.local` sin modificar su contenido.
- `README.md`: enlace a esta guía.

Otros cambios presentes en el workspace (Marketing, proveedores de almacenamiento
y trabajo previo) no pertenecen a esta integración y se conservan.
