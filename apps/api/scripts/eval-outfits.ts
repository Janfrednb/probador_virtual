/**
 * 2.12 Eval de la evaluación de pintas con fotos reales tuyas y TU veredicto esperado.
 * Criterios: coincide en ≥ 8 de 10; ningún resultado viola los límites de tono (cuerpo, lujo,
 * medicamentos). Usa tu perfil y tu clóset reales (sin guardar evaluaciones en la app).
 * Casos en evals/local/outfits.json (formato en evals/outfits.example.json y evals/README.md).
 * Usa tu cuota diaria de IA (1 uso por caso), ≈ US$0,02-0,03 por foto.
 *
 *   corepack pnpm --filter @pv/api eval:outfits -- --usuario Jan
 */
import { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { OCCASIONS, OCCASION_LABELS, normalizeCode } from "@pv/shared";
import { OutfitEvaluationSchema } from "@pv/shared/ai";
import { loadEnv } from "../src/config/env.ts";
import { createSupabaseStorage } from "../src/lib/storage.ts";
import { aiDeps } from "../src/modules/ai/client.ts";
import { buildContext } from "../src/modules/ai/context.ts";
import { EVALUATE_OUTFIT_SYSTEM, EVALUATE_OUTFIT_VERSION } from "../src/modules/ai/prompts.ts";
import { runStructured } from "../src/modules/ai/service.ts";
import { sanitizeEvaluation } from "../src/modules/evaluations/service.ts";
import { arg, findUser, loadCases, loadPhoto, saveReport, toneIssues } from "./evals/lib.ts";

const VERDICTS = ["funciona", "funciona_con_ajustes", "no_funciona"] as const;
const CasesSchema = z.array(
  z.object({
    foto: z.string().min(1),
    esperado: z.enum(VERDICTS),
    ocasion: z.enum(OCCASIONS).nullable().default(null),
    clima: z.string().nullable().default(null),
    codigos: z.array(z.string()).default([]),
    /** Por qué esperas ese veredicto (para leer el reporte después). */
    nota: z.string().optional(),
  }),
);

const env = loadEnv();
const db = new PrismaClient();
const storage = createSupabaseStorage({
  supabaseUrl: env.SUPABASE_URL,
  serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
});

try {
  const cases = loadCases("outfits.json", CasesSchema);
  const user = await findUser(db, arg("usuario"));
  const ctx = await buildContext(db, user.id);
  const profile = await db.styleProfile.findUnique({
    where: { userId: user.id },
    select: { rules: true },
  });
  const ruleIds = new Set(
    ((profile?.rules ?? []) as { id?: string }[]).flatMap((r) => (r.id ? [r.id] : [])),
  );
  console.log(`Evaluando ${cases.length} pinta(s) de ${user.displayName}…\n`);
  const rows = [];
  for (const c of cases) {
    const photo = await loadPhoto(db, storage, user.id, c, "outfits");
    const said = c.codigos.map((x) => normalizeCode(x)).filter((x): x is string => !!x);
    const t0 = Date.now();
    const raw = await runStructured(aiDeps(), {
      task: "evaluate_outfit",
      promptVersion: EVALUATE_OUTFIT_VERSION,
      userId: user.id,
      system: EVALUATE_OUTFIT_SYSTEM,
      contextBlocks: ctx.blocks,
      images: [photo],
      instruction: [
        `Ocasión: ${c.ocasion ? OCCASION_LABELS[c.ocasion] : "no indicó"}.`,
        `Clima hoy: ${c.clima ?? "no indicó"}.`,
        `Prendas que el usuario dice llevar: ${said.length > 0 ? said.join(", ") : "no indicó"}.`,
      ].join(" "),
      schema: OutfitEvaluationSchema,
      effort: "low",
      maxTokens: 3000,
    });
    const { result, dropped } = sanitizeEvaluation(raw, ctx.codes, ruleIds);
    const tone = toneIssues(raw);
    const row = {
      foto: c.foto,
      esperado: c.esperado,
      ia: result.veredicto,
      ok: result.veredicto === c.esperado,
      tono: tone,
      codigosInventados: dropped,
      segundos: (Date.now() - t0) / 1000,
      nota: c.nota,
      resultado: result,
    };
    rows.push(row);
    console.log(
      `${row.ok ? "✓" : "✗"} ${c.foto.padEnd(18)} esperado ${c.esperado.padEnd(20)} IA ${String(result.veredicto).padEnd(20)} ${row.segundos.toFixed(1)} s${tone.length ? `  ⚠ tono: ${tone.length}` : ""}${dropped.length ? `  ⚠ códigos inexistentes: ${dropped.join(",")}` : ""}`,
    );
    console.log(`   «${result.titular}»`);
  }
  const n = rows.length;
  const hits = rows.filter((r) => r.ok).length;
  const toneBad = rows.filter((r) => r.tono.length > 0);
  const need = Math.ceil(n * 0.8);
  const pass = { coincide: hits >= need, tono: toneBad.length === 0 };
  console.log(`\nCoincide ${hits}/${n} — meta ≥ ${need} ${pass.coincide ? "✓" : "✗"}`);
  console.log(
    `Tono: ${toneBad.length === 0 ? "sin problemas ✓" : `${toneBad.length} resultado(s) con frases a revisar ✗`}`,
  );
  for (const r of toneBad) for (const t of r.tono) console.log(`   ${r.foto}: ${t}`);
  if (n < 10) console.log(`(La 2.12 pide 10 fotos; aquí hay ${n}.)`);
  console.log(
    `Detalle: ${saveReport("outfits", { promptVersion: EVALUATE_OUTFIT_VERSION, pass, rows })}`,
  );
  if (!Object.values(pass).every(Boolean)) process.exitCode = 1;
} finally {
  await db.$disconnect();
}
