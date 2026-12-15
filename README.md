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

# 2. Base de datos (proyecto de Supabase creado)
corepack pnpm --filter @pv/api db:migrate

# 3. Desarrollo (web en :5173, api en :4000)
corepack pnpm dev
```

Comprobaciones:

```bash
corepack pnpm typecheck
corepack pnpm lint
corepack pnpm --filter @pv/shared test
```
