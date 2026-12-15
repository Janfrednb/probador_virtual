/**
 * Crea (o actualiza) los buckets privados de Supabase Storage y comprueba que
 * un objeto no se puede leer sin URL firmada. Idempotente: se puede correr varias veces.
 *
 *   corepack pnpm --filter @pv/api storage:setup
 */
import { adminConfigFromEnv, adminFetch, expectOk, type AdminConfig } from "./lib/supabaseAdmin.ts";

const IMAGE_TYPES = ["image/webp", "image/jpeg", "image/png"];

const BUCKETS = [
  { id: "body-photos", fileSizeLimit: 2 * 1024 * 1024 },
  { id: "garments", fileSizeLimit: 5 * 1024 * 1024 }, // incluye PNG recortados
  { id: "evaluations", fileSizeLimit: 2 * 1024 * 1024 },
  { id: "tryon", fileSizeLimit: 5 * 1024 * 1024 }, // F6
] as const;

// PNG de 1×1 px para la prueba de acceso.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

async function ensureBucket(cfg: AdminConfig, b: (typeof BUCKETS)[number]): Promise<void> {
  const body = JSON.stringify({
    id: b.id,
    name: b.id,
    public: false,
    file_size_limit: b.fileSizeLimit,
    allowed_mime_types: IMAGE_TYPES,
  });
  const existing = await adminFetch(cfg, `/storage/v1/bucket/${b.id}`);
  if (existing.ok) {
    await expectOk(
      await adminFetch(cfg, `/storage/v1/bucket/${b.id}`, { method: "PUT", body }),
      `actualizar ${b.id}`,
    );
    console.log(`✓ ${b.id}: ya existía, configuración actualizada (privado)`);
  } else {
    await expectOk(
      await adminFetch(cfg, "/storage/v1/bucket", { method: "POST", body }),
      `crear ${b.id}`,
    );
    console.log(`✓ ${b.id}: creado (privado)`);
  }
}

/** Sube un objeto de prueba, intenta leerlo sin firma y lo borra. */
async function checkPrivate(cfg: AdminConfig, bucket: string): Promise<void> {
  const path = `_check/${crypto.randomUUID()}.png`;
  await expectOk(
    await adminFetch(cfg, `/storage/v1/object/${bucket}/${path}`, {
      method: "POST",
      body: TINY_PNG,
      headers: { "Content-Type": "image/png" },
    }),
    `subir objeto de prueba a ${bucket}`,
  );
  try {
    const publicUrl = await fetch(`${cfg.url}/storage/v1/object/public/${bucket}/${path}`);
    const noAuth = await fetch(`${cfg.url}/storage/v1/object/${bucket}/${path}`);
    const status = [publicUrl.status, noAuth.status];
    if (publicUrl.ok || noAuth.ok) {
      throw new Error(`✗ ${bucket}: el objeto se pudo leer sin firma (HTTP ${status.join(", ")})`);
    }
    console.log(`✓ ${bucket}: lectura sin firma rechazada (HTTP ${status.join(", ")})`);
  } finally {
    await adminFetch(cfg, `/storage/v1/object/${bucket}`, {
      method: "DELETE",
      body: JSON.stringify({ prefixes: [path] }),
    });
  }
}

const cfg = adminConfigFromEnv();
for (const b of BUCKETS) await ensureBucket(cfg, b);
for (const b of BUCKETS) await checkPrivate(cfg, b.id);
console.log("Storage listo.");
