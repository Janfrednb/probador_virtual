# 3. Estructura del monorepo

Un solo repositorio con **pnpm workspaces**. Motivo: los esquemas Zod de las respuestas de IA, los enums y los tipos de la API se definen una vez en `packages/shared` y los usan el backend (para validar) y el frontend (para renderizar tarjetas y formularios). Con dos repos habría que publicar un paquete o copiar tipos.

```
probador_virtual/
├── package.json                 # scripts raíz: dev, build, lint, test, typecheck
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── .env.example
├── docs/                        # estos documentos
│
├── apps/
│   ├── web/                     # PWA (Vercel)
│   │   ├── index.html
│   │   ├── vite.config.ts       # vite-plugin-pwa
│   │   ├── public/              # íconos, manifest
│   │   └── src/
│   │       ├── main.tsx
│   │       ├── app/             # router, providers (QueryClient, Supabase)
│   │       ├── lib/
│   │       │   ├── api.ts       # cliente fetch tipado con JWT
│   │       │   ├── supabase.ts
│   │       │   └── image.ts     # compresión a 1024 px, quitar EXIF
│   │       ├── components/
│   │       │   ├── ui/          # Button, Sheet, Chip, Skeleton, Toast
│   │       │   ├── cards/       # VerdictCard, AdjustmentsCard, NextStepCard...
│   │       │   └── garment/     # GarmentTile, GarmentCode, StatusBadge
│   │       └── features/
│   │           ├── onboarding/  # pasos: datos, fotos, gustos, generar perfil
│   │           ├── profile/
│   │           ├── closet/      # grilla, filtros, subida por lote, detalle
│   │           ├── evaluate/    # evaluación de outfit con foto
│   │           ├── tryon/       # F3: pila de swipe (SwipeDeck, SwipeCard)
│   │           ├── rotation/    # F4
│   │           ├── shopping/    # F5
│   │           └── grooming/    # F7: pelo y barba
│   │
│   ├── api/                     # Express (Render: web service + worker)
│   │   ├── prisma/
│   │   │   ├── schema.prisma
│   │   │   ├── migrations/
│   │   │   └── seed.ts          # importa tus prendas actuales con códigos fijos
│   │   └── src/
│   │       ├── server.ts        # arranque HTTP
│   │       ├── worker.ts        # arranque de workers BullMQ
│   │       ├── config/env.ts    # validación de variables con Zod
│   │       ├── lib/
│   │       │   ├── prisma.ts
│   │       │   ├── storage.ts   # URLs firmadas, borrado por prefijo
│   │       │   ├── queue.ts     # colas BullMQ y conexión Redis
│   │       │   └── errors.ts
│   │       ├── middleware/
│   │       │   ├── auth.ts      # verifica JWT de Supabase → req.user
│   │       │   ├── rateLimit.ts
│   │       │   └── errorHandler.ts
│   │       ├── modules/
│   │       │   ├── me/
│   │       │   ├── uploads/
│   │       │   ├── body-photos/
│   │       │   ├── profile/
│   │       │   ├── garments/    # router, service, codes.ts (contador)
│   │       │   ├── outfits/
│   │       │   ├── evaluations/
│   │       │   ├── style-rules/ # motor determinista de reglas
│   │       │   └── ai/
│   │       │       ├── ai.service.ts       # runStructured(), logs de uso
│   │       │       ├── context-builder.ts  # perfil + inventario + historial
│   │       │       └── prompts/            # un archivo por tarea, con versión
│   │       │           ├── tag-garment.ts
│   │       │           ├── style-profile.ts
│   │       │           ├── evaluate-outfit.ts
│   │       │           ├── generate-matches.ts   # F3
│   │       │           ├── forgotten-garment.ts  # F4
│   │       │           ├── purchase-filter.ts    # F5
│   │       │           └── hair-beard.ts         # F7
│   │       ├── jobs/
│   │       │   ├── tag-garment.job.ts
│   │       │   ├── remove-bg.job.ts
│   │       │   └── ...           # matches, tryon, alerts (fases siguientes)
│   │       └── tests/
│   │           └── ai-fixtures/  # fotos de prueba + respuestas esperadas (evals)
│   │
│   └── rembg/                   # opcional: microservicio Python de remoción de fondo
│       ├── Dockerfile
│       └── main.py              # FastAPI: POST /remove → PNG
│
└── packages/
    └── shared/
        ├── package.json
        └── src/
            ├── index.ts
            ├── enums.ts          # espejo de los enums de Prisma para el frontend
            ├── codes.ts          # prefijos C, P, V, Ch, Z, A ↔ categoría
            ├── api/              # tipos de request/response de cada endpoint
            └── ai/
                └── schemas.ts    # esquemas Zod de las salidas de la IA
```

## Convenciones

- **Prompts versionados:** cada archivo de `prompts/` exporta `{ version: "tag-garment@1", system, buildInstruction() }`. La versión se guarda en `AiCallLog`, `Evaluation.promptVersion` y forma parte de `tagHash`.
- **Tests de IA (evals):** `tests/ai-fixtures/` con 15-20 fotos reales tuyas por tarea y lo esperado (categoría, fit, veredicto). Se ejecutan a mano antes de cambiar un prompt (cuestan dinero, no van en cada CI).
- **Un mismo build para API y worker:** Render ejecuta `node dist/server.js` y `node dist/worker.js` como dos servicios.
