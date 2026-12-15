import { z } from "zod";

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().default(4000),
    WEB_ORIGIN: z.string().default("http://localhost:5173"),
    DATABASE_URL: z.string().min(1),
    SUPABASE_URL: z.url(),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
    SUPABASE_JWT_SECRET: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    // CORS restringido (1.16): en producción el origen se declara explícito y con https.
    if (env.NODE_ENV !== "production") return;
    const origins = env.WEB_ORIGIN.split(",").map((o) => o.trim());
    for (const o of origins) {
      let ok = false;
      try {
        const u = new URL(o);
        ok = u.protocol === "https:" && u.origin === o;
      } catch {
        ok = false;
      }
      if (!ok) {
        ctx.addIssue({
          code: "custom",
          path: ["WEB_ORIGIN"],
          message: `en producción cada origen debe ser https://dominio sin ruta ni / final (recibido: ${o || "vacío"})`,
        });
      }
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // En producción no hay valor por defecto para WEB_ORIGIN: si falta, falla en vez de abrir a localhost.
  const parsed = EnvSchema.safeParse(
    source.NODE_ENV === "production" ? { WEB_ORIGIN: "", ...source } : source,
  );
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Variables de entorno inválidas:\n${issues}`);
  }
  return parsed.data;
}
