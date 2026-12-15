# Probador virtual · asesor de imagen personal

PWA mobile-first: inventario del clóset, outfits con tu propia ropa, evaluación honesta de lo que llevas puesto y compras solo para cubrir huecos reales.

Diseño completo en [`docs/`](docs/README.md).

## Estructura

```
apps/web        PWA (React + Vite + Tailwind)       → Vercel
apps/api        API (Express + Prisma)              → Render
packages/shared Tipos, enums, códigos y esquemas IA compartidos
```

## Arranque local

Requisitos: Node 22 o superior. pnpm se usa vía corepack (incluido con Node), sin instalarlo globalmente.

```bash
corepack pnpm install

# 1. Variables de entorno (ver .env.example)
cp .env.example apps/api/.env   # deja solo el bloque API
cp .env.example apps/web/.env   # deja solo el bloque WEB

# 2. Base de datos, Storage y usuario de prueba (proyecto de Supabase creado, ver abajo)
corepack pnpm --filter @pv/api db:deploy       # tablas + RLS + índice parcial de Alert
corepack pnpm --filter @pv/api storage:setup   # buckets privados + prueba de acceso sin firma
corepack pnpm --filter @pv/api db:seed         # tu usuario (SEED_EMAIL)

# 3. Desarrollo (web en :5173, api en :4000)
corepack pnpm dev
```

Comprobaciones:

```bash
corepack pnpm typecheck
corepack pnpm lint
corepack pnpm --filter @pv/shared test
corepack pnpm --filter @pv/api test

# Pruebas de humo contra Supabase real (levantan la API en su propio proceso y usan
# un usuario temporal que se borra al final; no tocan tus datos)
corepack pnpm --filter @pv/api smoke:uploads
corepack pnpm --filter @pv/api smoke:garments
corepack pnpm --filter @pv/api smoke:inventory   # 150 prendas: tiempo y tamaño del listado
corepack pnpm --filter @pv/api smoke:me          # onboarding paso a paso
corepack pnpm --filter @pv/api smoke:body-photos # fotos de cuerpo y cara: guardar, reemplazar, borrar
corepack pnpm --filter @pv/api smoke:profile     # perfil de estilo manual: CRUD y reglas
corepack pnpm --filter @pv/api smoke:status      # estados de prenda: vendidas/regaladas salen sin borrarse
corepack pnpm --filter @pv/api smoke:delete      # consentimiento y borrar todo: 0 filas, 0 archivos, cuenta eliminada
```

Prueba de la PWA sin red (Chrome real, sin interfaz). El service worker solo corre en la web compilada:

```bash
corepack pnpm --filter @pv/web build
corepack pnpm --filter @pv/web exec vite preview --port 5173   # en otra terminal
corepack pnpm --filter @pv/api dev                            # en otra terminal
corepack pnpm --filter @pv/web e2e:offline   # instalable; sin red abre el clóset con sus fotos
```

## Proyecto de Supabase (una sola vez)

1. Crear el proyecto en supabase.com (región São Paulo, la más cercana a Colombia). Guardar la contraseña de la base.
2. **Connect → ORMs → Prisma**: copiar `DATABASE_URL` (pooler, 6543) y `DIRECT_URL` (5432) a `apps/api/.env`.
3. **Settings → API Keys**: `service_role`/secret → `SUPABASE_SERVICE_ROLE_KEY` (solo API); `anon`/publishable → `VITE_SUPABASE_ANON_KEY` (web). La URL del proyecto va en `SUPABASE_URL` y `VITE_SUPABASE_URL`.
4. **Authentication → URL Configuration**: Site URL `http://localhost:5173` y agregar la URL de producción cuando exista.
5. **Authentication → Sign In / Providers**: Email activo (enlace mágico). Google: crear un cliente OAuth en Google Cloud con la URL de callback que muestra Supabase y pegar el Client ID y el Secret.
6. Correr los tres comandos del paso 2.

Las tablas tienen RLS activado y sin políticas: la Data API de Supabase no expone nada con la anon key; todo pasa por `apps/api`.

## Despliegue (una sola vez)

API en Render (`render.yaml`) y web en Vercel (`apps/web/vercel.json`). Ambos despliegan solos con cada push a `main`. Los secretos se escriben en el panel de cada servicio, nunca en el repo.

El orden importa porque cada uno necesita la URL del otro:

1. **Render (API).** New → Blueprint → elegir este repo. Render lee `render.yaml` y pide los secretos:
   - `DATABASE_URL`, `DIRECT_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`: los mismos de `apps/api/.env`.
   - `WEB_ORIGIN`: por ahora `https://pendiente.example` (se cambia en el paso 3).
   - Al terminar, abrir `https://<servicio>.onrender.com/health` → `{"ok":true}`.
2. **Vercel (web).** Add New → Project → este repo → **Root Directory: `apps/web`**. Variables de entorno:
   - `VITE_API_URL`: la URL de Render, con https y sin `/` final.
   - `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`: las de `apps/web/.env`.
   - `ENABLE_EXPERIMENTAL_COREPACK` = `1`, para que use el pnpm fijado en `package.json`.
   - Si falta alguna o la API no es https, el build falla a propósito.
3. **Render → Environment:** `WEB_ORIGIN` = la URL de Vercel (https, sin `/` final). Se redespliega solo. En producción la API no arranca con un origen que no sea https.
4. **Supabase → Authentication → URL Configuration:**
   - Site URL = la URL de Vercel.
   - Redirect URLs: agregar `https://<tu-app>.vercel.app/**` y dejar `http://localhost:5173/**` para desarrollo.

Notas:

- **Plan gratis de Render:** el servicio se duerme tras 15 min sin uso y tarda ~1 min en despertar. La app lo despierta al abrir (consulta a `/health`) y mientras tanto muestra el clóset guardado.
- **Migraciones:** `prisma migrate deploy` corre en cada build de Render y aplica solo las pendientes.
- **Vistas previas de Vercel:** las de otras ramas tienen otra URL y el CORS las rechaza. Es a propósito.
- **Probar producción sin red:** `API_URL=https://… WEB_URL=https://… corepack pnpm --filter @pv/web e2e:offline`.
