# Fase 2 — preparación local y revisión remota

## Alcance

Rama `feature/lindev-office`, continuación del HEAD `6608886`. Se conserva el
ajuste de comas que ya existía en `wrangler.canary.jsonc`. No se reescriben
commits ni se modifica la oficina completa, el Gateway, DNS o AutoPublish.
Presupuesto obligatorio: USD 0. Esta sesión NO aplica migraciones ni escribe
registros remotos, y NO despliega Workers.

## Estado remoto comprobado mediante lectura

- Workers: **Free**, `$0`, marcado como **Current plan** en el panel.
- D1: existe `lindev-office-d1`, ID `01a12880-1909-428c-97a0-8c2fb7d563c7`.
- Esquema consultado: `SELECT name, type FROM sqlite_schema WHERE type = 'table' ORDER BY name;`.
  Solo devuelve `_cf_KV`, tabla interna de Cloudflare. No existen tablas de la
  aplicación ni `d1_migrations`: las migraciones de este proyecto están pendientes.
- Canario: `lindev-office-canary`, sin bindings conectados y sin cron configurado.
- `GH_CLIENT_ID` coincide entre el archivo local, Cloudflare y la aplicación
  **LinDev Office Canary**, cuya propietaria es la cuenta `cristianb7L`.
- `OWNER_GITHUB_ID = 262129558` confirmado mediante la API pública de GitHub.
- `GH_CLIENT_SECRET` y `SESSION_SECRET` aparecen como valores cifrados en
  Cloudflare. No se modificaron ni se incorporaron a archivos del proyecto.
- GET anónimo `/`: **302**. GET anónimo `/api/whoami`: **401**.
- GET `/api/whoami` con la sesión existente del navegador: `ok: true`, propietario
  `cristianb7L` / `262129558`. No se copiaron cookies al terminal ni al repositorio.
- Wrangler CLI no encontró autenticación utilizable en esta terminal; la revisión
  de cuenta, plan, bindings y esquema se completó en el panel ya autenticado.

## Cambios preparados

| Archivo | Cambio |
| --- | --- |
| `wrangler.canary.jsonc` | Conserva IDs y ajustes previos; añade `keep_vars: true` y `migrations_dir`. |
| `wrangler.d1local.jsonc` | Explicita el directorio de migraciones del entorno local. |
| `migrations/0002_owner_metadata.sql` | Añade `lindev_owner_meta` con clave `(owner_id, key)`. |
| `src/db/store.ts` | Metadatos aislados, validación de campaña al actualizar diseños y digest correcto del historial. |
| `src/db/migration.ts` | Importación y su metadato en el mismo batch; igual garantía para el borrado existente. |
| `src/index.ts` | Rechaza sesiones si falta/cambia el propietario, incluidos assets; diagnóstico D1 acorde al binding. |
| `tests/d1.test.ts` | La prueba original de aislamiento usa realmente la misma base para ambos propietarios. |
| `tests/d1-regression.test.ts` | Regresiones sobre SQLite y D1 de workerd. |
| `tests/worker-local.test.ts` | Prueba HTTP del Worker y persistencia tras reinicio. |
| `tests/fixtures/synthetic.ts`, `tests/fixtures/empty.env` | Datos ficticios y entorno sin secretos del usuario. |
| `tests/prepare-synthetic-backup.ts` | Generador local del respaldo ficticio para una futura prueba aprobada. |
| `package.json` | Integra regresiones y añade `test:d1:workerd`. |

`0001_creative_core.sql` no se modifica. La nueva migración es aditiva: conserva
`lindev_meta` y sus valores históricos. No copia esos valores a un propietario
supuesto, porque el esquema anterior no permite determinarlo. El runtime nuevo
lee y escribe exclusivamente los metadatos aislados de `lindev_owner_meta`.

La compatibilidad con respaldos antiguos se conserva: sus referencias huérfanas
se reportan, no se borran. Las validaciones de referencias en CRUD siguen siendo
de aplicación, no claves foráneas SQL. El rollback probado cubre los batches de
importación y borrado; no implica aislamiento transaccional de todas las lecturas
o de cualquier secuencia de solicitudes concurrentes.

## Validación reproducible

Resultados de esta sesión: **65/65** pruebas del Worker, **9/9** pruebas con
workerd (incluida HTTP con reinicio), **24/24** de Creative Engine, puente de
Marketing y respaldos. TypeScript y la compilación `--dry-run` del canario pasan.
`apps/web`, `packages/shared` y `apps/gateway` no tienen cambios de esta tarea.

Desde la raíz del repositorio:

```sh
pnpm --filter lindev-office-worker test
pnpm --filter lindev-office-worker typecheck
pnpm --filter lindev-office-worker test:d1:workerd
pnpm --filter web test:creative
pnpm --filter web test:marketing
pnpm --filter web test:backup
```

Las regresiones cubren dos propietarios con IDs iguales en una base compartida,
metadatos y exportaciones aisladas, rechazo de configuración incompleta, campaña
ajena/inexistente al actualizar un diseño, rollback por fallo de metadatos y por
conflicto aparecido después del plan, conservación del legado al aplicar `0002`,
restauración del historial y persistencia después de reiniciar el Worker local.

`test:d1:workerd` usa bindings locales, `remoteBindings: false`, un archivo de
entorno vacío y claves de sesión ficticias. La prueba HTTP escucha solo en
`127.0.0.1`. Deja una base ficticia en un directorio temporal nuevo, sin tocar la
base de desarrollo previa. Los borrados y fallos inducidos se ejecutan únicamente
en las bases de prueba locales.

Compilación de revisión, sin subir nada (desde `apps/worker`):

```sh
WRANGLER_SEND_METRICS=false node node_modules/wrangler/bin/wrangler.js deploy \
  -c wrangler.canary.jsonc --dry-run --outdir /tmp/lindev-office-canary-review \
  --env-file tests/fixtures/empty.env
```

Se usa Node directamente para evitar que el lanzador de pnpm interprete
`--env-file` antes de entregarlo a Wrangler.

## Siguiente operación propuesta — requiere aprobación posterior

No crear otra base: la base esperada ya existe. Antes de ejecutar los comandos,
disponer de una sesión Wrangler autorizada, confirmar de nuevo el plan Free,
el ID de la base y que el esquema sigue vacío. No ejecutar `secret put`.

Desde `apps/worker`, aplicar **solo** las dos migraciones revisadas a esa base,
y después desplegar **solo** el canario:

```sh
pnpm exec wrangler d1 migrations apply lindev-office-d1 --remote -c wrangler.canary.jsonc
pnpm exec wrangler deploy -c wrangler.canary.jsonc --keep-vars
```

Esos comandos son una propuesta, NO se ejecutaron. El segundo publica la página
de `./canary`, no `apps/web/out`. La configuración del canario no añade dominios,
rutas DNS ni cron. El código nuevo requiere `0002` antes de usar metadatos.
Si las comprobaciones previas muestran cambios inesperados, detener esta operación
y revisar el nuevo estado antes de aplicar nada.

## Prueba remota ficticia preparada — también requiere aprobación

Generar localmente un respaldo de cuatro registros, usando un prefijo único:

```sh
cd apps/worker
node --require ../web/tests/register-typescript.cjs tests/prepare-synthetic-backup.ts \
  p2-20261030-run01 > /tmp/lindev-p2-synthetic.json
```

Tras aprobar migraciones, despliegue y esta prueba, usar la sesión normal del
propietario en el origen del canario. No solicitar ni registrar SESSION_SECRET,
GH_CLIENT_SECRET o cookies. Las peticiones POST necesitan Origin del canario,
cookie CSRF y cabecera `x-lindev-csrf` según el flujo existente.

1. Comprobar `/api/whoami`, `/api/v1/summary` y `/api/v1/integrity`; registrar
   únicamente identidad, contadores y resultado de integridad.
2. POST `/api/v1/import` con `{ "file": <respaldo ficticio>, "mode": "dry-run" }`:
   espera cuatro altas, cero sobrescrituras y contadores sin cambios.
3. Si existe cualquier conflicto de IDs, generar otro prefijo. No habilitar
   `allowOverwrite` ni `confirmConflicts`.
4. POST del mismo archivo con `mode: "apply"`: espera cuatro altas. Leer campaña,
   diseño, contenido e historial; confirmar relaciones, contenido y marcador ficticio.
5. Repetir la importación sin sobrescritura: cero altas, cuatro registros idénticos.
6. Consultar `/api/v1/export`, comparar solo los registros del prefijo y verificar
   checksums. Consultar `/api/v1/integrity`: no deben aparecer problemas nuevos.
7. Recargar el navegador y volver a leer los registros para comprobar persistencia.
8. Comprobar el rechazo de solicitudes anónimas y de una mutación sin CSRF, que
   debe devolver 403 sin cambiar contadores. El aislamiento entre propietarios se
   prueba localmente: no fabricar sesiones remotas ni cambiar OWNER_GITHUB_ID.

No ejecutar `/wipe`, `history/clear`, DELETE, rotaciones de secretos o restauraciones
remotas. Los cuatro registros ficticios permanecen identificados; su limpieza sería
una operación separada. No importar datos reales ni activar publicación automática.

## Incidencia de lectura sensible

La página de configuración OAuth de GitHub tenía un secreto visible y una lectura
del navegador lo incluyó en la salida de herramienta. Se informó al usuario.
No se guarda su valor aquí ni en otros archivos, y no se regeneró ningún secreto.
La decisión sobre su rotación requiere autorización separada del propietario.

## Referencias

- [D1 Free y límites de uso](https://developers.cloudflare.com/d1/platform/pricing/)
- [Transacciones batch de D1](https://developers.cloudflare.com/d1/worker-api/d1-database/)
- [Migraciones D1](https://developers.cloudflare.com/d1/reference/migrations/)
- [API de Wrangler para pruebas locales](https://developers.cloudflare.com/workers/wrangler/api/)
