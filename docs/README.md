# Asesor de imagen personal y probador virtual: documentos de diseño

Primera entrega: **Fase 1 (base) y Fase 2 (IA de análisis)**, con detalle de implementación.
Las fases 3 a 7 están como **diseño preliminar**: sirven para no cerrar puertas en el schema y en la arquitectura, pero se revisan antes de construirlas.

| # | Documento | Contenido |
|---|-----------|-----------|
| 1 | [01-arquitectura.md](01-arquitectura.md) | Componentes, diagrama, flujos, decisiones técnicas |
| 2 | [../apps/api/prisma/schema.prisma](../apps/api/prisma/schema.prisma) | Schema de Prisma completo (todas las fases) |
| 3 | [03-estructura-monorepo.md](03-estructura-monorepo.md) | Carpetas del monorepo |
| 4 | [04-prompts-ia.md](04-prompts-ia.md) | System prompts y esquemas JSON de las 7 tareas de IA |
| 5 | [05-plan-fases.md](05-plan-fases.md) | Tareas por fase con criterios de terminado |
| 6 | [06-virtual-try-on.md](06-virtual-try-on.md) | Comparativa de try-on y recomendación |
| 7 | [07-swipe-ux.md](07-swipe-ux.md) | Experiencia de swipe: estados, animaciones, carga y errores |
| 8 | [08-riesgos.md](08-riesgos.md) | Riesgos técnicos y mitigación |

Los esquemas Zod de las tareas de la Fase 2 ya están en código: [`packages/shared/src/ai/schemas.ts`](../packages/shared/src/ai/schemas.ts).

## Decisiones clave (resumen)

1. **Monorepo pnpm** (`apps/web`, `apps/api`, `packages/shared`): los tipos y esquemas Zod se comparten entre frontend y backend; el frontend renderiza tarjetas con el mismo tipo que valida el backend.
2. **Supabase (Auth + Storage privado + Postgres)** en lugar de Clerk + Cloudinary + Render Postgres: un solo proveedor para auth, buckets privados con URLs firmadas y base de datos. Prisma sigue siendo el ORM. Cloudinary queda solo como opción para la remoción de fondo si rembg propio no alcanza.
3. **Salida JSON con structured outputs (`output_config.format`)** en lugar de "forzar" una herramienta con tool use: en `claude-opus-5-5` el `tool_choice` forzado (`any`/`tool`) devuelve error 400. Structured outputs garantiza que la respuesta cumple el esquema, y además se valida con Zod en el backend.
4. **Modelo:** `claude-opus-5-5` en todas las tareas, con `effort` ajustado por tarea (`low` para etiquetar, `medium` o `high` para perfil y evaluaciones). Si el costo de etiquetado por lote pesa, se puede evaluar `claude-haiku-5-5` solo para esa tarea; esa decisión es tuya, con datos reales de calidad.
5. **Colas con BullMQ + Redis** desde la Fase 2 (etiquetado y remoción de fondo son asíncronos). Redis gestionado (Upstash o Render Key Value).
6. **Try-on (Fase 6):** recomendación preliminar: **FASHN** (API directa o vía fal.ai). IDM-VTON queda descartado para producción por su licencia no comercial. Detalle en [06](06-virtual-try-on.md).
