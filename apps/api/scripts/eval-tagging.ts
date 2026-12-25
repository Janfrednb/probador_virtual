/**
 * 2.7 Eval del etiquetado con fotos reales de tus prendas.
 * Criterios: categoría ≥ 95 %, color principal aceptable ≥ 85 %, fit aceptable ≥ 70 %.
 * Casos en evals/local/tagging.json (formato en evals/tagging.example.json y evals/README.md).
 * Usa tu cuota diaria de IA (1 uso por caso) y la tarifa normal (≈ US$0,01 por foto).
 *
 *   corepack pnpm --filter @pv/api eval:tagging -- --usuario Jan
 */
import { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { GARMENT_CATEGORIES } from "@pv/shared";
import { loadEnv } from "../src/config/env.ts";
import { createSupabaseStorage } from "../src/lib/storage.ts";
import { aiDeps } from "../src/modules/ai/client.ts";
import {
  TAG_GARMENT_SYSTEM,
  TAG_GARMENT_VERSION,
  tagGarmentInstruction,
} from "../src/modules/ai/prompts.ts";
import { runStructured } from "../src/modules/ai/service.ts";
import { TagResultSchema } from "../src/modules/garments/tagging.ts";
import { arg, findUser, loadCases, loadPhoto, norm, pct, saveReport } from "./evals/lib.ts";

const FITS = ["slim", "regular", "relaxed", "boxy", "oversize"] as const;
const CasesSchema = z.array(
  z
    .object({
      foto: z.string().optional(),
      codigo: z.string().optional(),
      categoria: z.enum(GARMENT_CATEGORIES),
      /** La que elegirías al subirla (la app se la pasa a la IA como pista). Por defecto, ninguna. */
      categoriaElegida: z.enum(GARMENT_CATEGORIES).nullable().default(null),
      /** Nombres de color que aceptas (basta que uno aparezca). */
      color: z.array(z.string().min(1)).min(1),
      /** Fits que aceptas; vacío = no se evalúa el fit de esta prenda. */
      fit: z.array(z.enum(FITS)).default([]),
    })
    .refine((c) => !!c.foto !== !!c.codigo, "cada caso lleva 'foto' o 'codigo' (uno de los dos)"),
);

const env = loadEnv();
const db = new PrismaClient();
const storage = createSupabaseStorage({
  supabaseUrl: env.SUPABASE_URL,
  serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
});

try {
  const cases = loadCases("tagging.json", CasesSchema);
  const user = await findUser(db, arg("usuario"));
  console.log(`Etiquetando ${cases.length} prenda(s) de ${user.displayName}…\n`);
  const rows = [];
  for (const c of cases) {
    const photo = await loadPhoto(db, storage, user.id, c, "tagging");
    const t0 = Date.now();
    const r = await runStructured(aiDeps(), {
      task: "tag_garment",
      promptVersion: TAG_GARMENT_VERSION,
      userId: user.id,
      system: TAG_GARMENT_SYSTEM,
      images: [photo],
      instruction: tagGarmentInstruction(c.categoriaElegida),
      schema: TagResultSchema,
      effort: "low",
      maxTokens: 2000,
    });
    const color = norm(r.color_principal.nombre);
    const row = {
      caso: photo.label,
      categoria: { esperada: c.categoria, ia: r.categoria, ok: r.categoria === c.categoria },
      color: {
        aceptados: c.color,
        ia: r.color_principal.nombre,
        ok: c.color.some((x) => color.includes(norm(x)) || norm(x).includes(color)),
      },
      fit: c.fit.length ? { aceptados: c.fit, ia: r.fit, ok: c.fit.includes(r.fit) } : null,
      segundos: (Date.now() - t0) / 1000,
      resultado: r,
    };
    rows.push(row);
    const mark = (ok: boolean) => (ok ? "✓" : "✗");
    console.log(
      `${photo.label.padEnd(18)} cat ${mark(row.categoria.ok)} ${r.categoria.padEnd(10)} color ${mark(row.color.ok)} ${r.color_principal.nombre.padEnd(14)} fit ${row.fit ? `${mark(row.fit.ok)} ${r.fit}` : "—"}`,
    );
  }
  const n = rows.length;
  const cat = rows.filter((r) => r.categoria.ok).length;
  const col = rows.filter((r) => r.color.ok).length;
  const fits = rows.filter((r) => r.fit);
  const fit = fits.filter((r) => r.fit!.ok).length;
  const pass = {
    categoria: cat / n >= 0.95,
    color: col / n >= 0.85,
    fit: fits.length === 0 || fit / fits.length >= 0.7,
  };
  console.log(
    `\nCategoría ${cat}/${n} (${pct(cat, n)}) — meta ≥ 95 % ${pass.categoria ? "✓" : "✗"}`,
  );
  console.log(`Color     ${col}/${n} (${pct(col, n)}) — meta ≥ 85 % ${pass.color ? "✓" : "✗"}`);
  console.log(
    `Fit       ${fit}/${fits.length} (${pct(fit, fits.length)}) — meta ≥ 70 % ${pass.fit ? "✓" : "✗"}`,
  );
  if (n < 20) console.log(`(La 2.7 pide 20 fotos; aquí hay ${n}.)`);
  console.log(
    `Detalle: ${saveReport("tagging", { promptVersion: TAG_GARMENT_VERSION, pass, rows })}`,
  );
  if (!Object.values(pass).every(Boolean)) process.exitCode = 1;
} finally {
  await db.$disconnect();
}
