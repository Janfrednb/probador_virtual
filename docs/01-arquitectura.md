# 1. Arquitectura

## 1.1 Vista general

```mermaid
flowchart LR
  subgraph Cliente["PWA (Vercel)"]
    UI["React + TS + Vite<br/>Tailwind + Framer Motion"]
    SW["Service Worker<br/>caché de imágenes y shell"]
    CMP["Compresión en cliente<br/>1024 px, WebP/JPEG q≈0.8"]
  end

  subgraph API["Backend Node + Express (Render, web service)"]
    AUTH["Middleware auth<br/>(verifica JWT Supabase)"]
    ROUTES["Rutas REST /v1/*"]
    CTX["ContextBuilder<br/>perfil + inventario + historial"]
    AI["AIService<br/>Claude + Zod"]
    RULES["Motor de reglas de estilo<br/>(determinista)"]
    UP["Upload service<br/>URLs firmadas de subida"]
  end

  subgraph Workers["Workers (Render, background worker)"]
    Q1["tag-garment"]
    Q2["remove-bg"]
    Q3["generate-matches (F3)"]
    Q4["tryon (F6)"]
    Q5["alerts-cron (F4)"]
  end

  DB[("PostgreSQL<br/>(Supabase) + Prisma")]
  ST[("Supabase Storage<br/>buckets privados")]
  R[("Redis<br/>BullMQ + rate limit")]
  CL["API de Claude<br/>claude-opus-5-5"]
  BG["Remoción de fondo<br/>rembg (contenedor) o remove.bg"]
  VT["Try-on API (F6)<br/>FASHN"]

  UI -->|"JWT"| AUTH --> ROUTES
  CMP -->|"PUT directo con URL firmada"| ST
  ROUTES --> UP --> ST
  ROUTES --> CTX --> DB
  ROUTES --> AI --> CL
  ROUTES --> RULES
  ROUTES -->|"encola"| R
  R --> Q1 & Q2 & Q3 & Q4 & Q5
  Q1 --> AI
  Q2 --> BG
  Q4 --> VT
  Q1 & Q2 & Q3 & Q4 & Q5 --> DB
  Q2 & Q4 --> ST
```

## 1.2 Frontend (PWA)

| Pieza | Decisión |
|---|---|
| Framework | React 19 + TypeScript + Vite, `vite-plugin-pwa` (Workbox) |
| Estilos y gestos | Tailwind CSS; Framer Motion (`drag`, `useMotionValue`, `AnimatePresence`) para el swipe |
| Datos | TanStack Query (caché, reintentos, *polling* de estados de trabajos) |
| Rutas | React Router; pantallas: Onboarding, Perfil, Clóset, Prenda, Evaluar, (F3) Probador, (F4) Rotación, (F5) Compras, (F7) Pelo |
| Formularios | React Hook Form + Zod (los mismos esquemas de `packages/shared`) |
| Cámara/fotos | `<input type="file" accept="image/*" capture>`; compresión con `browser-image-compression` a 1024 px de lado mayor antes de subir; EXIF eliminado (ubicación) |
| Offline | Shell e inventario en caché; las subidas sin red quedan en cola en IndexedDB y se reintentan |
| Auth | `@supabase/supabase-js` (email mágico + Google). El JWT va en `Authorization` hacia el backend |

**Subida de fotos:** el cliente pide al backend una URL firmada de subida (`POST /v1/uploads`), sube directo a Storage y luego confirma (`POST /v1/garments` con la ruta). Así el backend no recibe binarios pesados y la llave de Storage nunca sale del servidor.

## 1.3 Backend

Express + TypeScript, organizado por módulos (`auth`, `profile`, `photos`, `garments`, `outfits`, `evaluations`, `ai`, `jobs`). Cada módulo: `router.ts` → `service.ts` → Prisma.

### Endpoints Fase 1 y 2

| Método | Ruta | Fase | Descripción |
|---|---|---|---|
| GET/PATCH | `/v1/me` | 1 | Datos de usuario, presupuesto, ciudad |
| POST | `/v1/uploads` | 1 | Devuelve `{ path, signedUploadUrl }` para un bucket y tipo |
| POST/GET/DELETE | `/v1/body-photos` | 1 | Fotos de cuerpo y cara |
| GET/PATCH | `/v1/profile` | 1 | Perfil de estilo (edición manual) |
| POST | `/v1/profile/generate` | 2 | La IA genera el perfil base (síncrono, ~20-60 s, con estado en UI) |
| GET | `/v1/garments?category=&status=&color=&q=` | 1 | Inventario navegable |
| POST | `/v1/garments` | 1 | Crea prenda(s): individual o lote; asigna código; encola `tag` y `remove-bg` (F2) |
| GET/PATCH/DELETE | `/v1/garments/:id` | 1 | Detalle, corrección de etiquetas, estado |
| POST | `/v1/garments/:id/retag` | 2 | Fuerza re-etiquetado (invalida caché) |
| POST | `/v1/evaluations/outfit` | 2 | Evaluación de outfit con foto |
| POST | `/v1/evaluations/:id/save-outfit` | 2 | Guarda como Outfit y opcionalmente registra uso hoy |
| GET | `/v1/jobs/:id` | 2 | Estado de un trabajo (alternativa: el cliente consulta la prenda) |
| DELETE | `/v1/me/data` | 1 | Borrar todo (cuenta, fotos, prendas) |

### Generación de códigos de prenda

Prefijos: `C` camisetas/camisas, `P` pantalones y faldas, `V` vestidos y enterizos (agregado el 2026-12-25), `Ch` chaquetas, `Z` zapatos, `A` accesorios. El número es **secuencial por usuario y prefijo y nunca se reutiliza** (si se vende C14, no vuelve a existir C14, para no romper el historial de outfits).

Implementación: tabla `GarmentCodeCounter (userId, prefix, next)` y, dentro de una transacción, `UPDATE ... SET next = next + 1 RETURNING next`. Restricción única `(userId, code)` en `Garment` como red de seguridad.

Para importar los códigos que ya usas (C14, P4...), la importación inicial permite **fijar el código a mano** y el contador queda en `max(número) + 1`.

### ContextBuilder (la IA no depende de memoria de chat)

Cada llamada arma su contexto desde la base de datos, en bloques ordenados de **más estable a más variable** para aprovechar el caché de prompts:

1. `system`: prompt fijo de la tarea (no cambia entre usuarios ni entre llamadas).
2. Bloque **Perfil** (cambia poco): proporciones, paleta, forma de cara, estilo objetivo, prioridades, reglas personales, presupuesto, ciudad y clima. ← `cache_control`
3. Bloque **Inventario compacto** (cambia al agregar prendas): una línea por prenda activa:
   `C14 | camisa oxford | beige | boxy | algodón | usada 12 | último uso 2026-11-30`. ← `cache_control`
4. Bloque **Variable**: la foto, la petición, el historial relevante (últimos 14 días de uso y swipes resumidos) y la fecha.

El inventario se serializa de forma **determinista** (orden por código, sin timestamps de request) para no romper el caché.

Ejemplo de tamaño: 150 prendas × ~25 tokens ≈ 4K tokens; cabe sin problema y se cachea.

### AIService

Un único punto que llama a Claude. Responsabilidades:

- Construir la petición (modelo, `effort`, esquema, imágenes en base64).
- **Structured outputs** con `output_config.format` y validación Zod de la respuesta. Si la validación falla: 1 reintento; si vuelve a fallar, error controlado al cliente.
- Revisar `stop_reason`: `refusal` → mensaje amable al usuario ("no pude analizar esta foto, prueba con otra"), sin reintento ciego; `max_tokens` → reintento con más tokens.
- Opcional: `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`) para que un rechazo del clasificador de seguridad se reintente en otro modelo dentro de la misma llamada. Útil con fotos de cuerpo, donde puede haber falsos positivos.
- Registrar `usage` (tokens de entrada, caché, salida) en `AiCallLog` para control de costos.
- Llave solo en el backend (`ANTHROPIC_API_KEY` en variables de entorno de Render).

Esqueleto (se verifica contra la versión del SDK al implementar):

```ts
// apps/api/src/modules/ai/ai.service.ts
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";

const client = new Anthropic(); // lee ANTHROPIC_API_KEY

export async function runStructured<T extends z.ZodTypeAny>(opts: {
  task: AiTask;                    // "tag_garment" | "style_profile" | ...
  system: string;
  contextBlocks: Anthropic.TextBlockParam[]; // perfil e inventario con cache_control
  images: { mediaType: "image/jpeg" | "image/webp"; base64: string }[];
  instruction: string;
  schema: T;
  effort: "low" | "medium" | "high";
  maxTokens?: number;
}): Promise<z.infer<T>> {
  const response = await client.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: opts.maxTokens ?? 16000,
    system: opts.system,
    output_config: { effort: opts.effort, format: zodOutputFormat(opts.schema) },
    messages: [{
      role: "user",
      content: [
        ...opts.contextBlocks,
        ...opts.images.map((img) => ({
          type: "image" as const,
          source: { type: "base64" as const, media_type: img.mediaType, data: img.base64 },
        })),
        { type: "text", text: opts.instruction },
      ],
    }],
  });

  if (response.stop_reason === "refusal") throw new AiRefusalError(opts.task);
  if (!response.parsed_output) throw new AiSchemaError(opts.task);
  await logUsage(opts.task, response.usage);
  return response.parsed_output;
}
```

### Motor de reglas de estilo (determinista)

Las reglas del perfil ("no dos verdes distintos", "no jean con jean", "punto ajustado solo con capa abierta", "tenis llamativos como único protagonista") se guardan como **datos estructurados** en `StyleProfile.rules` y se aplican en código:

- **Antes** de llamar a la IA en Matches (F3): poda combinaciones inválidas, lo que baja tokens y errores.
- **Después** de la IA: valida que los outfits propuestos no violen reglas; si alguno las viola, se descarta.

En la Fase 2 el motor se usa solo para marcar avisos en la evaluación de outfit (si las prendas se identifican por código).

## 1.4 Colas y trabajos (BullMQ + Redis)

| Cola | Fase | Disparador | Trabajo | Reintentos |
|---|---|---|---|---|
| `garment.tag` | 2 | Prenda creada sin etiquetas | Llama a Claude con la foto, guarda `aiTags` y `tagHash` | 3, backoff exponencial |
| `garment.removeBg` | 2 | Prenda creada | rembg/remove.bg → PNG recortado en bucket privado | 3 |
| `matches.generate` | 3 | Usuario abre el probador sin pila suficiente | Genera N outfits candidatos | 2 |
| `tryon.render` | 6 | Outfit entra en las 3 siguientes posiciones de la pila | Llama a la API de try-on | 2, con tope diario |
| `alerts.daily` | 4 | Cron 7:00 a. m. hora Colombia | Calcula prendas >30 y >90 días sin uso | — |

**Caché de etiquetado:** `tagHash = sha256(bytes de la imagen comprimida) + versión del prompt`. Si ya existe una prenda o entrada de caché con ese hash, se copian las etiquetas sin llamar a la IA. Cambiar la versión del prompt no re-etiqueta todo automáticamente; solo lo hace `retag` explícito.

**Lotes:** una subida de 20 prendas crea 20 trabajos; el worker procesa con concurrencia 3 para no saturar los límites de la API. El frontend muestra cada tarjeta en estado "etiquetando…" y la actualiza por *polling* cada 3 s (TanStack Query) mientras haya pendientes.

Para lotes grandes no urgentes (por ejemplo la importación inicial de todo el clóset) se puede usar la **Message Batches API** (50 % del costo, resultados en minutos u horas).

## 1.5 Almacenamiento y privacidad

| Bucket | Contenido | Acceso |
|---|---|---|
| `body-photos` | Cuerpo y cara | Privado. URL firmada de lectura 10 min |
| `garments` | Original + recortada | Privado. URL firmada 1 h (se cachea en cliente) |
| `evaluations` | Fotos de evaluación y check-in | Privado. 10 min |
| `tryon` | Imágenes generadas (F6) | Privado. 1 h |

Rutas con prefijo del usuario: `{bucket}/{userId}/{uuid}.webp`. El backend firma únicamente rutas que pertenecen al usuario autenticado.

- **Borrar todo:** `DELETE /v1/me/data` borra objetos de Storage por prefijo, filas en cascada (Prisma `onDelete: Cascade`) y la cuenta en Supabase Auth. Se registra el evento sin datos personales.
- **Datos a la IA:** solo se envían fotos comprimidas a 1024 px y el contexto mínimo; no se envía nombre ni correo. Las fotos de cara se envían solo para la tarea de pelo y barba y para el perfil base.
- **Consentimiento:** `User.consents` (JSON con versión y fecha). Sin consentimiento explícito no se usan datos para nada distinto al servicio.

## 1.6 Despliegue

| Servicio | Dónde |
|---|---|
| PWA | Vercel |
| API | Render (web service) |
| Workers | Render (background worker, mismo código, comando distinto) |
| Postgres, Auth, Storage | Supabase (plan gratuito para el usuario inicial) |
| Redis | Upstash o Render Key Value |
| rembg | Contenedor en Render (Python, `rembg` + modelo `u2net` o `birefnet`) o remove.bg al inicio |

Variables de entorno clave: `DATABASE_URL`, `DIRECT_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `ANTHROPIC_API_KEY`, `REDIS_URL`, `REMBG_URL`, `TRYON_API_KEY` (F6).

## 1.7 Flujos principales

**Subir prenda (F1 + F2):**
1. El cliente comprime → `POST /v1/uploads` → PUT a Storage.
2. `POST /v1/garments { photoPath, category? }` → se crea `Garment` con código provisional por categoría (si el usuario la eligió) o `status: DRAFT`.
3. Se encolan `garment.tag` y `garment.removeBg`.
4. Al terminar el etiquetado: si la categoría de la IA difiere de la elegida, la UI pide confirmar; el código se asigna cuando la categoría queda confirmada.
5. El usuario puede corregir cualquier etiqueta; las correcciones manuales nunca se sobreescriben (`tagsSource: MANUAL`).

**Evaluar outfit (F2):**
1. Foto comprimida → `POST /v1/evaluations/outfit { photoPath, occasion?, garmentCodes? }`.
2. ContextBuilder: perfil + inventario compacto + clima del día (si se configuró).
3. Claude (effort `medium`) devuelve el JSON de evaluación; se guarda en `Evaluation.result`.
4. La UI muestra tarjetas: veredicto, lo que está bien, ajustes, siguiente paso, y botones "Guardar outfit" y "Me lo puse hoy".
