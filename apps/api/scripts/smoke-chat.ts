/**
 * Ajustes antes de la Fase 5, contra la base real y la IA real, con un clóset inventado
 * (usuario temporal, se borra):
 * - categorías propias: crear, subir con ella, mover una "chaqueta" que quedó como pantalón
 *   (recibe código Ch), renombrar, borrar (las prendas se quedan);
 * - chat: la queja "se repite la misma prenda" → propone variedad; aplicarla cambia las prefs
 *   y rearma el probador; "no combinar" bloquea el par en la pila; recordar entra al PERFIL;
 * - inspiración: traer una imagen desde un enlace (página pública con og:image) y "armar
 *   algo parecido" con una pinta DIBUJADA.
 * Hace ~4 llamadas a Claude (centavos) y 1 descarga de una página pública.
 *
 *   corepack pnpm --filter @pv/api smoke:chat
 */
import { randomUUID } from "node:crypto";
import { PrismaClient, type GarmentCategory } from "@prisma/client";
import { loadEnv } from "../src/config/env.ts";
import { createSupabaseStorage } from "../src/lib/storage.ts";
import { aiDeps } from "../src/modules/ai/client.ts";
import { buildContext } from "../src/modules/ai/context.ts";
import {
  createCategory,
  deleteCategory,
  listCategories,
  updateCategory,
} from "../src/modules/categories/categories.ts";
import { applyAction, listMessages, sendMessage } from "../src/modules/chat/chat.ts";
import { addAvoidPair, loadPrefs } from "../src/modules/chat/prefs.ts";
import { addFromUrl, recreateLook } from "../src/modules/favorites/inspiration.ts";
import { updateGarment } from "../src/modules/garments/service.ts";
import { generateDeck } from "../src/modules/matches/generate.ts";
import { paintPng } from "./lib/shirtPng.ts";

const env = loadEnv();
const db = new PrismaClient();
const storage = createSupabaseStorage({
  supabaseUrl: env.SUPABASE_URL,
  serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
});
let failures = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? "✓" : "✗"} ${msg}`);
  if (!ok) failures++;
};
const deps = { db, storage, ai: aiDeps };

const closet: [GarmentCategory, string, string, string][] = [
  ["TOP", "C1", "camisa oxford", "blanco"],
  ["TOP", "C2", "camiseta básica", "negro"],
  ["TOP", "C3", "polo de punto", "camel"],
  ["BOTTOM", "P1", "jean recto", "azul oscuro"],
  ["BOTTOM", "P2", "chino", "beige"],
  // Una chaqueta que la IA (o un toque) dejó como pantalón:
  ["BOTTOM", "P3", "chaqueta de jean", "azul claro"],
  ["BOTTOM", "P4", "falda midi", "verde oliva"],
  ["BOTTOM", "P5", "pantalón de lino", "crema"],
  ["SHOES", "Z1", "tenis blancos", "blanco"],
];

const user = await db.user.create({
  data: { authId: `smoke-chat-${randomUUID()}`, onboardedAt: new Date() },
});
const paths: string[] = [];

try {
  const ids: Record<string, string> = {};
  for (const [category, code, subcategory, primaryColor] of closet) {
    const prefix = code.replace(/\d+/, "");
    const n = Number(code.replace(/\D+/, ""));
    await db.garmentCodeCounter.upsert({
      where: { userId_prefix: { userId: user.id, prefix } },
      update: { next: { set: Math.max(n + 1, 1) } },
      create: { userId: user.id, prefix, next: n + 1 },
    });
    const g = await db.garment.create({
      data: {
        userId: user.id,
        code,
        category,
        subcategory,
        primaryColor,
        formality: 3,
        pattern: "liso",
        seasons: ["templado"],
        photoPath: `garments/${user.id}/${randomUUID()}.jpg`,
        status: "ACTIVE",
        tagStatus: "READY",
      },
    });
    ids[code] = g.id;
  }

  // ── Categorías propias ──
  const buzos = await createCategory(db, user.id, { name: "Buzos tejidos", base: "TOP" });
  const dup = await createCategory(db, user.id, { name: "Buzos tejidos", base: "TOP" }).catch(
    (e: Error) => e.message,
  );
  check(typeof dup === "string", "no deja dos categorías con el mismo nombre");
  await updateGarment(db, storage, user.id, ids.C3!, { customCategoryId: buzos.id });
  const c3 = await db.garment.findUniqueOrThrow({ where: { id: ids.C3! } });
  check(
    c3.customCategoryId === buzos.id && c3.code === "C3",
    "mover a categoría propia del mismo tipo no cambia el código",
  );
  await updateGarment(db, storage, user.id, ids.P3!, { category: "OUTERWEAR" });
  const p3 = await db.garment.findUniqueOrThrow({ where: { id: ids.P3! } });
  check(
    p3.category === "OUTERWEAR" && p3.code === "Ch1",
    `la chaqueta pasa a chaquetas con código nuevo (${p3.code})`,
  );
  const ctx = await buildContext(db, user.id);
  check(
    ctx.blocks[1]!.text.includes("[Buzos tejidos]"),
    "la IA ve la categoría propia en el inventario",
  );
  const chaquetas = await createCategory(db, user.id, {
    name: "Chaquetas de jean",
    base: "OUTERWEAR",
  });
  await updateGarment(db, storage, user.id, ids.P3!, { customCategoryId: chaquetas.id });
  await updateCategory(db, user.id, buzos.id, { name: "Buzos" });
  const cats = await listCategories(db, user.id);
  check(
    cats.some((c) => c.name === "Buzos" && c.count === 1),
    "renombrar mantiene las prendas",
  );
  await deleteCategory(db, user.id, chaquetas.id);
  const p3b = await db.garment.findUniqueOrThrow({ where: { id: ids.P3! } });
  check(
    p3b.customCategoryId === null && p3b.category === "OUTERWEAR",
    "borrar la categoría deja la prenda en su tipo",
  );

  // ── No combinar: el par no sale en el probador ──
  await addAvoidPair(db, user.id, ids.C1!, ids.P1!);
  await db.user.update({
    where: { id: user.id },
    data: { aiPrefs: { ...(await loadPrefs(db, user.id)), maxRepeat: 1 } },
  });
  const deck = await generateDeck(deps, user.id, {});
  const cards = await db.matchCard.findMany({
    where: { userId: user.id },
    select: {
      outfit: {
        select: { items: { select: { garmentId: true, garment: { select: { category: true } } } } },
      },
    },
  });
  console.log(`  pila: ${deck.created} pintas (${deck.source})`);
  check(
    !cards.some((c) => {
      const s = new Set(c.outfit.items.map((i) => i.garmentId));
      return s.has(ids.C1!) && s.has(ids.P1!);
    }),
    "«no combinar C1 con P1» se respeta en el probador",
  );
  const counts = new Map<string, number>();
  for (const c of cards)
    for (const i of c.outfit.items)
      if (i.garment.category !== "SHOES")
        counts.set(i.garmentId, (counts.get(i.garmentId) ?? 0) + 1);
  check(Math.max(...counts.values()) <= 1, "con variedad 1, ninguna prenda se repite en la tanda");
  await db.user.update({
    where: { id: user.id },
    data: { aiPrefs: { ...(await loadPrefs(db, user.id)), maxRepeat: 4 } },
  });

  // ── Chat ──
  const t0 = Date.now();
  const r1 = await sendMessage(deps, user.id, {
    text: "Me sale la misma camisa blanca en casi todas las pintas del probador, me aburre. Y no me gustan las camisetas negras.",
  });
  const a1 = r1.messages.at(-1)!;
  console.log(`  respuesta en ${((Date.now() - t0) / 1000).toFixed(1)} s: ${a1.text}`);
  console.log(`  acciones: ${a1.actions.map((a) => `${a.type}: ${a.label}`).join(" | ")}`);
  check(a1.role === "assistant" && a1.text.length > 10, "el asesor responde");
  const variety = a1.actions.find((a) => a.type === "variedad");
  check(!!variety, "propone menos repetición (variedad)");
  if (variety) {
    await applyAction(db, user.id, a1.id, variety.index);
    const prefs = await loadPrefs(db, user.id);
    check(prefs.maxRepeat <= 2, `aplicarla cambia la variedad (${prefs.maxRepeat})`);
    check(
      (await db.matchCard.count({ where: { userId: user.id, swipedAt: null } })) === 0,
      "aplicarla rearma el probador (descarta lo pendiente)",
    );
  }
  const remember = a1.actions.find((a) => a.type === "recordar" || a.type === "no_combinar");
  if (remember) await applyAction(db, user.id, a1.id, remember.index);
  check(!!remember, "propone recordar lo de las camisetas negras");
  const ctx2 = await buildContext(db, user.id);
  check(ctx2.blocks[0]!.text.includes("Variedad:"), "las preferencias entran al PERFIL de la IA");

  const r2 = await sendMessage(deps, user.id, { text: "Dame 2 pintas para una salida el sábado." });
  const a2 = r2.messages.at(-1)!;
  console.log(
    `  pintas: ${a2.outfits.map((o) => o.garments.map((g) => g.code).join("+")).join(" | ")}`,
  );
  check(a2.outfits.length >= 1, "pide ideas → propone pintas de su clóset");
  check(
    a2.outfits.every(
      (o) => !o.garments.some((g) => g.code === "C1") || !o.garments.some((g) => g.code === "P1"),
    ),
    "las pintas del chat respetan «no combinar»",
  );
  const list = await listMessages(db, storage, user.id);
  check(list.messages.length === 4, "la conversación queda guardada");

  // ── Inspiración desde un enlace ──
  const fromUrl = await addFromUrl(deps, user.id, {
    url: "mira esto https://en.wikipedia.org/wiki/Jeans",
  }).catch((e: Error) => e.message);
  console.log("  desde enlace:", typeof fromUrl === "string" ? fromUrl : "ok");
  check(typeof fromUrl !== "string", "trae la imagen de una página con og:image");
  if (typeof fromUrl !== "string") {
    const look = await db.favoriteLook.findUniqueOrThrow({ where: { id: fromUrl.id } });
    paths.push(look.photoPath);
    check(look.sourceUrl?.includes("wikipedia") === true, "guarda de dónde vino");
  }
  const blocked = await addFromUrl(deps, user.id, { url: "https://127.0.0.1/x.jpg" }).catch(
    (e: Error) => e.message,
  );
  check(typeof blocked === "string", "no abre direcciones internas");

  // ── Algo parecido (pinta dibujada: camisa camel arriba, pantalón beige abajo) ──
  const png = paintPng(240, 400, (x, y) => {
    if (y > 60 && y < 200 && x > 50 && x < 190) return [193, 154, 107];
    if (y >= 200 && y < 360 && ((x > 70 && x < 115) || (x > 125 && x < 170)))
      return [222, 205, 170];
    if (y >= 360 && y < 380 && x > 60 && x < 180) return [250, 250, 250];
    return [235, 235, 235];
  });
  const lookPath = `evaluations/${user.id}/${randomUUID()}.png`;
  paths.push(lookPath);
  const { signedUploadUrl } = await storage.createSignedUpload(lookPath);
  await fetch(signedUploadUrl, {
    method: "PUT",
    headers: { "Content-Type": "image/png" },
    body: new Uint8Array(png),
  });
  const look = await db.favoriteLook.create({ data: { userId: user.id, photoPath: lookPath } });
  const rec = await recreateLook(deps, user.id, look.id);
  console.log(`  parecido: ${JSON.stringify(rec)}`);
  check(rec.outfits.length >= 1, "arma algo parecido con el clóset");
  check(
    rec.outfits.every((o) => o.codes.every((c) => /^(C|P|V|Ch|Z|A)\d+$/.test(c))),
    "solo con códigos del clóset",
  );
} finally {
  if (paths.length) await storage.deleteObjects(paths).catch(() => undefined);
  await db.aiCallLog.deleteMany({ where: { userId: user.id } });
  await db.job.deleteMany({ where: { userId: user.id } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
if (failures > 0) {
  console.error(`FALLO: ${failures} comprobación(es)`);
  process.exit(1);
}
console.log("OK: categorías, chat e inspiración");
