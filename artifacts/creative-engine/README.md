# LinDev Office — Creative Engine 2.0 · primera etapa

Abre Marketing Studio → Creative Engine en la oficina existente. Selecciona Post, Carrusel, Reel o Historia, edita los campos y pulsa **Guardar diseño**. Los diseños se recuperan con el selector **Guardados**, incluso después de recargar la página. La galería muestra las ocho familias de cada formato, con disponibilidad explícita.

| Formato | Familia funcional | Composición | Original |
| --- | --- | --- | --- |
| Post | P01 Editorial Impact | Titular monumental asimétrico, columna de apoyo y acento lateral | [PNG](post.png) · [SVG](post.svg) |
| Carrusel | C01 Infinite Canvas | Cinco diapositivas editables con línea y luz continuas en coordenadas panorámicas | [PNG](carousel.png) · [SVG](carousel.svg) |
| Reel | R01 Kinetic Typography | Tres escenas tipográficas, nueve segundos, reproducción/pausa y control de tiempo | [Fotograma PNG](reel.png) · [SVG](reel.svg) |
| Historia | S01 Quick Insight | Tarjeta de conocimiento, órbitas y llamada a la acción en zona central | [PNG](story.png) · [SVG](story.svg) |

[Abrir las cuatro vistas juntas](index.html). Son originales generados por el renderizador del editor, no capturas de pantalla. Los PNG usan la tipografía disponible en el sistema; el editor utiliza Montserrat desde la infraestructura tipográfica existente. Los SVG conservan Montserrat con Arial como alternativa. También se incluyen las cinco diapositivas y los tres fotogramas del reel por separado.

## Implementación

- Se conservaron `types.ts` y `families.ts` sin modificaciones. El catálogo mantiene sus 32 definiciones.
- `director.ts` conserva el motor de puntuación e historial. Se añadió un filtro opcional de familias disponibles, validación del formato de la selección manual, conservación de contenido vacío/estructurado y explicaciones legibles. Se retiraron las métricas numéricas sin respaldo.
- `storage.ts` conserva sus claves y registros. Valida la estructura al leer y registra uso de familias después de guardar correctamente.
- `renderers.ts` genera SVG determinista, compartido por vista previa, miniaturas y exportación. Mantiene las dimensiones originales, escapa los textos y ajusta la tipografía al espacio disponible.
- `CreativeStudio.tsx` añade controles de formato, edición, galería, propuestas, reproducción y guardado con errores visibles. Mantiene borradores por formato al alternar y conserva el editor montado entre pestañas de Marketing Studio. El guardado es explícito: guarda antes de salir del departamento o recargar.
- `exporter.ts` utiliza JSZip, ya instalado. Entrega SVG individuales y `design.json`. El paquete del reel contiene tres fotogramas, **no un video**.
- `marketing-storage.ts` amplía el sanitizador existente a etiquetas Unicode y permite conservar espacios durante la edición.

## Archivos de código modificados o añadidos

- `apps/web/package.json`
- `apps/web/src/components/departments/MarketingStudioView.tsx`
- `apps/web/src/components/departments/marketing/CreativeStudio.tsx` (nuevo)
- `apps/web/src/lib/creative-engine/director.ts`
- `apps/web/src/lib/creative-engine/storage.ts`
- `apps/web/src/lib/creative-engine/renderers.ts` (nuevo)
- `apps/web/src/lib/creative-engine/exporter.ts` (nuevo)
- `apps/web/src/lib/marketing-storage.ts`
- `apps/web/tests/creative-engine.test.ts` (nuevo)
- `apps/web/tests/generate-creative-previews.ts` (nuevo)
- `apps/web/tests/register-typescript.cjs` (nuevo)
- `artifacts/creative-engine/` (esta entrega y sus originales)

## Validación

Desde la raíz del repositorio:

```sh
pnpm --filter web exec tsc --noEmit
pnpm --filter web run test:creative
pnpm --filter web run previews:creative
git diff --check
```

TypeScript y las ocho pruebas pasan. La suite verifica compatibilidad de formatos, recomendaciones limitadas a renderizadores disponibles, conservación del contenido, dimensiones, escape del texto, escenas y diapositivas diferentes, guardado/actualización sin duplicados, almacenamiento inválido, error de cuota, sanitización y contenido real de los ZIP. El generador usa Sharp, dependencia existente de Next.js, y permite regenerar esta entrega.

También se comprobó la interfaz en Chrome: acceso desde Marketing Studio, edición del título, cambios de formato, navegación del carrusel, aplicación de la propuesta, reproducción/pausa del reel y guardado local de los cuatro formatos. Tras recargar, los cuatro registros siguieron disponibles y el post recuperó el título editado. El servidor respondió HTTP 200 para `/office`. Se observó un aviso de hidratación causado por atributos `bis_skin_checked`/`bis_register` insertados por una extensión del navegador; no se modificaron sus ajustes.

## Pendientes

- Implementar y verificar progresivamente las otras 28 familias. El Director solo puede proponer una familia funcional por formato en esta etapa.
- Codificación real de video, audio y exportación MP4. La animación actual se reproduce en el navegador.
- Exportación PNG/JPEG desde la interfaz y empaquetado/incrustación de fuentes para portabilidad tipográfica exacta.
- Vincular registros creativos con campañas, calendario y biblioteca heredada. Por ahora se recuperan desde **Guardados** en Creative Engine; conservan su almacenamiento existente independiente.
- Ampliar controles de composición, densidad, recursos visuales y edición directa sobre el lienzo. Esta etapa expone textos, escala del título y acento de marca.
- El exportador heredado de carruseles produce HTML; sus archivos individuales todavía replican el panorama completo. No se reutiliza ese comportamiento para los nuevos SVG y se conservó su flujo anterior.
- Verificación específica en dispositivos móviles y otros navegadores.

No se conectó ni publicó contenido en Instagram, ni se modificaron configuraciones de seguridad.
