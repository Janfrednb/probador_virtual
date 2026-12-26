/**
 * Fase 3 (probador) con la IA real y un clóset inventado, solo texto (usuario temporal, se borra):
 * - la primera pila sale con ≥ 3 pintas completas, códigos del clóset y explicación;
 * - votar baja la pila y, al quedar pocas, se repone sola sin repetir pintas;
 * - deshacer devuelve la tarjeta; "me gusta" la guarda;
 * - "no uso hace rato" pone en cada pinta una prenda olvidada;
 * - sin IA (tope diario o falla) la pila sale igual, ordenada por el código;
 * - el resumen de gustos se escribe con lo votado.
 * Hace 2-3 llamadas a Claude (centavos).
 *
 *   corepack pnpm --filter @pv/api smoke:matches
 */
import { randomUUID } from "node:crypto";
import { PrismaClient, type GarmentCategory } from "@prisma/client";
import { filterKey, outfitSignature } from "@pv/shared";
import { loadEnv } from "../src/config/env.ts";
import { createSupabaseStorage } from "../src/lib/storage.ts";
import { createJobHandlers } from "../src/modules/jobs/handlers.ts";
import { startWorker } from "../src/modules/jobs/queue.ts";
import { isForgotten } from "../src/modules/matches/candidates.ts";
import { generateDeck } from "../src/modules/matches/generate.ts";
import {
  getDeck,
  listLiked,
  matchStats,
  swipe,
  undoSwipe,
} from "../src/modules/matches/service.ts";
import { refreshSwipeTastes } from "../src/modules/matches/tastes.ts";

const env = loadEnv();
const db = new PrismaClient();
const storage = createSupabaseStorage({
  supabaseUrl: env.SUPABASE_URL,
  serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
});
let failures = 0;
function check(ok: boolean, msg: string) {
  console.log(`${ok ? "✓" : "✗"} ${msg}`);
  if (!ok) failures++;
}

const closet: [GarmentCategory, string, string, string, number, boolean][] = [
  ["TOP", "C", "camisa oxford", "blanco", 3, false],
  ["TOP", "C", "camiseta básica", "negro", 2, false],
  ["TOP", "C", "polo de punto", "camel", 3, true],
  ["TOP", "C", "camisa de lino", "verde oliva", 3, true],
  ["TOP", "C", "suéter delgado", "gris medio", 3, false],
  ["BOTTOM", "P", "jean recto", "azul oscuro", 2, false],
  ["BOTTOM", "P", "chino", "beige", 3, true],
  ["BOTTOM", "P", "pantalón sastre", "azul marino", 4, false],
  ["OUTERWEAR", "Ch", "sobrecamisa", "camel", 3, false],
  ["SHOES", "Z", "tenis blancos", "blanco", 2, false],
  ["SHOES", "Z", "mocasines", "café", 4, false],
];

const user = await db.user.create({ data: { authId: `smoke-matches-${randomUUID()}` } });
const worker = startWorker(db, {
  handlers: createJobHandlers({ db, storage }),
  pollMs: 500,
  log: () => undefined,
});
const now = new Date();

async function waitDeck(f: object) {
  for (let i = 0; i < 180; i++) {
    const d = await getDeck(db, storage, user.id, f);
    if (d.status !== "loading") return d;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("la pila no salió en 3 minutos");
}

try {
  const n: Record<string, number> = {};
  for (const [category, prefix, subcategory, primaryColor, formality, old] of closet) {
    n[prefix] = (n[prefix] ?? 0) + 1;
    await db.garment.create({
      data: {
        userId: user.id,
        code: `${prefix}${n[prefix]}`,
        category,
        subcategory,
        primaryColor,
        formality,
        pattern: "liso",
        seasons: ["templado"],
        photoPath: `garments/${user.id}/${randomUUID()}.jpg`,
        status: "ACTIVE",
        tagStatus: "READY",
        lastWornAt: old ? null : new Date(now.getTime() - 5 * 86_400_000),
      },
    });
  }
  const codes = new Set(
    (await db.garment.findMany({ where: { userId: user.id } })).map((g) => g.code),
  );

  // ── Primera pila (día a día, sin filtros) ──
  const t0 = Date.now();
  const first = await waitDeck({});
  console.log(
    `  primera pila en ${((Date.now() - t0) / 1000).toFixed(1)} s (${first.cards.length} tarjetas)`,
  );
  for (const c of first.cards.slice(0, 3))
    console.log(`  · ${c.name} — ${c.garments.map((g) => g.code).join("+")}: ${c.explanation}`);
  check(first.status === "ready" && first.cards.length >= 3, "la primera pila sale con ≥ 3 pintas");
  check(
    first.cards.every((c) => c.garments.every((g) => codes.has(g.code))),
    "solo prendas del clóset",
  );
  check(
    first.cards.every((c) => {
      const cats = c.garments.map((g) => g.category);
      return (
        ((cats.includes("TOP") && cats.includes("BOTTOM")) || cats.includes("DRESS")) &&
        cats.filter((x) => x === "SHOES").length === 1
      );
    }),
    "pintas completas (arriba, abajo y zapatos)",
  );
  check(
    first.cards.filter((c) => c.source === "ai" && c.explanation).length >= 3,
    "la IA las explica",
  );

  // ── Votar: me gusta lo que tiene camel, no lo demás ──
  const total = first.cards.length;
  const seen = new Set(first.cards.map((c) => outfitSignature(c.garments.map((g) => g.code!))));
  const votes = first.cards.slice(0, total - 4);
  let liked = 0;
  for (const c of votes) {
    const like = c.garments.some((g) => g.primaryColor === "camel");
    if (like) liked++;
    await swipe(db, user.id, { cardId: c.id, action: like ? "LIKE" : "DISLIKE", dwellMs: 1500 });
  }
  const repeat = await swipe(db, user.id, { cardId: votes[0]!.id, action: "LIKE" });
  check(repeat.repeated === true, "repetir un voto (reenvío sin conexión) no lo duplica");
  const afterVotes = await getDeck(db, storage, user.id, {});
  check(
    afterVotes.status === "refilling" || afterVotes.cards.length > 4,
    `al quedar pocas se repone sola (estado: ${afterVotes.status})`,
  );

  // Deshacer el último voto
  const lastVoted = votes[votes.length - 1]!;
  await undoSwipe(db, user.id, { cardId: lastVoted.id });
  const afterUndo = await getDeck(db, storage, user.id, {});
  check(
    afterUndo.cards.some((c) => c.id === lastVoted.id),
    "deshacer devuelve la tarjeta a la pila",
  );
  await swipe(db, user.id, { cardId: lastVoted.id, action: "DISLIKE" });
  if (lastVoted.garments.some((g) => g.primaryColor === "camel")) liked--;

  const refilled = await waitDeck({});
  for (let i = 0; i < 120 && refilled.status === "refilling"; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    Object.assign(refilled, await getDeck(db, storage, user.id, {}));
  }
  const newCards = refilled.cards.filter((c) => !first.cards.some((f) => f.id === c.id));
  check(newCards.length > 0, `llegó otra tanda (${newCards.length} nuevas)`);
  check(
    newCards.every((c) => !seen.has(outfitSignature(c.garments.map((g) => g.code!)))),
    "la tanda nueva no repite pintas ya mostradas",
  );

  const likedList = await listLiked(db, storage, user.id);
  check(likedList.outfits.length === liked, `"me gusta" las guarda (${likedList.outfits.length})`);

  // ── Filtro "no uso hace rato" ──
  const forgotten = await waitDeck({ forgotten: "1" });
  const byCode = new Map(
    (await db.garment.findMany({ where: { userId: user.id } })).map((g) => [g.code, g]),
  );
  check(
    forgotten.cards.length > 0 &&
      forgotten.cards.every((c) => c.garments.some((g) => isForgotten(byCode.get(g.code)!, now))),
    `"no uso hace rato": cada pinta lleva una prenda olvidada (${forgotten.cards.length})`,
  );

  // ── Sin IA: la pila sale igual ──
  const noAi = await generateDeck(
    {
      db,
      ai: () => {
        throw new Error("sin IA en esta prueba");
      },
    },
    user.id,
    { occasion: "CLIENTES" },
  );
  const clients = await db.matchCard.findMany({
    where: { userId: user.id, filterKey: filterKey({ occasion: "CLIENTES" }) },
  });
  check(
    noAi.source === "rules" && clients.length > 0 && clients.every((c) => c.source === "rules"),
    `sin IA la pila sale con el orden del código (${clients.length})`,
  );

  // ── Gustos aprendidos ──
  await refreshSwipeTastes(db, user.id);
  const stats = await matchStats(db, user.id);
  console.log(
    `  gusta: ${stats.tastes?.gusta.join("; ")} | no: ${stats.tastes?.noGusta.join("; ")}`,
  );
  check(
    stats.total === votes.length &&
      (stats.tastes?.gusta.length ?? 0) + (stats.tastes?.noGusta.length ?? 0) > 0,
    "el resumen de gustos se escribe con lo votado",
  );
} finally {
  await worker.stop();
  await db.aiCallLog.deleteMany({ where: { userId: user.id } });
  await db.job.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
if (failures > 0) {
  console.error(`FALLO: ${failures} comprobación(es)`);
  process.exit(1);
}
console.log("OK: probador");
