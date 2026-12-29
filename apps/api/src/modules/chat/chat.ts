import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { MATCH_OCCASION_LABELS, type GarmentCategory } from "@pv/shared";
import { HttpError, badRequest, notFound } from "../../lib/errors.ts";
import type { StorageClient } from "../../lib/storage.ts";
import { buildContext } from "../ai/context.ts";
import { CHAT_SYSTEM, CHAT_VERSION } from "../ai/prompts.ts";
import { AiRefusalError, runStructured, type AiDeps } from "../ai/service.ts";
import { AiQuotaError } from "../ai/usage.ts";
import { breaksRules, type MatchGarment } from "../matches/candidates.ts";
import { isComplete, loadMatchGarments, loadStyleConstraints } from "../matches/generate.ts";
import { LAYER, ensureOutfit } from "../outfits/outfits.ts";
import { withThumbs } from "../rotation/urls.ts";
import { addAvoidPair, addNote, loadPrefs, setMaxRepeat } from "./prefs.ts";

/**
 * Chat con el asesor. Un hilo por persona. Cada respuesta puede traer pintas (con códigos del
 * clóset, validadas) y acciones que solo se aplican si la persona toca "Aplicar".
 */

export const ACTION_TYPES = ["recordar", "no_combinar", "variedad", "renovar_probador"] as const;

/** Sin .transform(): se envía como JSON Schema. */
export const ChatReplySchema = z.object({
  respuesta: z.string(),
  pintas: z.array(
    z.object({ prendas: z.array(z.string()), nombre: z.string(), por_que: z.string() }),
  ),
  acciones: z.array(
    z.object({
      tipo: z.enum(ACTION_TYPES),
      descripcion: z.string(),
      nota: z.string().nullable(),
      prendas: z.array(z.string()),
      maximo: z.number().nullable(),
    }),
  ),
});
export type ChatReply = z.infer<typeof ChatReplySchema>;

/** Lo que se guarda en ChatMessage.payload de una respuesta. */
export interface ChatPayload {
  outfits: { garmentIds: string[]; name: string; why: string; savedOutfitId?: string }[];
  actions: {
    type: (typeof ACTION_TYPES)[number];
    label: string;
    note?: string;
    garmentIds?: string[];
    max?: number;
    applied?: boolean;
  }[];
}

const HISTORY = 16;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Valida la respuesta contra el clóset: pintas completas, sin códigos inventados ni reglas
 * rotas; acciones con sus datos (2 prendas distintas, máximo entre 1 y 4).
 */
export function sanitizeReply(
  r: ChatReply,
  inventory: Map<string, MatchGarment>,
  rules: Parameters<typeof breaksRules>[1],
): { text: string; payload: ChatPayload } {
  const byLower = new Map([...inventory].map(([c, g]) => [c.toLowerCase(), g]));
  const find = (c: string) => byLower.get(c.replace(/\s+/g, "").toLowerCase());
  const needShoes = [...inventory.values()].some((g) => g.category === "SHOES");
  const outfits: ChatPayload["outfits"] = [];
  for (const o of r.pintas.slice(0, 3)) {
    const gs = [...new Map(o.prendas.flatMap((c) => find(c) ?? []).map((g) => [g.id, g])).values()];
    if (gs.length !== new Set(o.prendas.map((c) => c.toLowerCase())).size) continue;
    if (!isComplete(gs, needShoes) || breaksRules(gs, rules)) continue;
    outfits.push({
      garmentIds: gs.map((g) => g.id),
      name: clip(o.nombre.trim(), 40),
      why: clip(o.por_que.trim(), 200),
    });
  }
  const actions: ChatPayload["actions"] = [];
  for (const a of r.acciones.slice(0, 10)) {
    if (actions.length >= 4) break;
    const label = clip(a.descripcion.trim(), 80);
    if (!label) continue;
    if (a.tipo === "recordar" && a.nota?.trim())
      actions.push({ type: a.tipo, label, note: clip(a.nota.trim(), 200) });
    else if (a.tipo === "no_combinar") {
      const gs = a.prendas.flatMap((c) => find(c) ?? []);
      if (gs.length === 2 && gs[0]!.id !== gs[1]!.id)
        actions.push({ type: a.tipo, label, garmentIds: gs.map((g) => g.id) });
    } else if (a.tipo === "variedad" && a.maximo != null && a.maximo >= 1 && a.maximo <= 4)
      actions.push({ type: a.tipo, label, max: Math.round(a.maximo) });
    else if (a.tipo === "renovar_probador") actions.push({ type: a.tipo, label });
  }
  return { text: clip(r.respuesta.trim(), 2000), payload: { outfits, actions } };
}

const codes = (items: { garment: { code: string | null } }[]) =>
  items
    .map((i) => i.garment.code)
    .filter(Boolean)
    .join(" + ");

/** ESTADO: lo que la app le está mostrando ahora (probador, semana, usos). */
async function stateText(db: PrismaClient, userId: string, focusOutfitId?: string) {
  const ITEMS = { select: { garment: { select: { code: true } } } } as const;
  const [pending, voted, week, wears, focus] = await Promise.all([
    db.matchCard.findMany({
      where: { userId, swipedAt: null },
      orderBy: { position: "asc" },
      take: 12,
      select: { name: true, outfit: { select: { items: ITEMS } } },
    }),
    db.matchCard.findMany({
      where: { userId, swipedAt: { not: null } },
      orderBy: { swipedAt: "desc" },
      take: 15,
      select: { action: true, outfit: { select: { items: ITEMS } } },
    }),
    db.weeklyPlan.findFirst({
      where: { userId },
      orderBy: { weekStart: "desc" },
      select: {
        weekStart: true,
        days: {
          orderBy: { date: "asc" },
          select: { date: true, occasion: true, outfit: { select: { items: ITEMS } } },
        },
      },
    }),
    db.wearLog.findMany({
      where: { userId },
      orderBy: { wornOn: "desc" },
      take: 7,
      select: { wornOn: true, items: ITEMS },
    }),
    focusOutfitId
      ? db.outfit.findFirst({
          where: { id: focusOutfitId, userId },
          select: { name: true, explanation: true, items: ITEMS },
        })
      : null,
  ]);
  const lines = ["ESTADO"];
  lines.push(
    "Probador, pendientes por votar:",
    ...(pending.length
      ? pending.map((c) => `- ${codes(c.outfit.items)}${c.name ? ` (${c.name})` : ""}`)
      : ["- (ninguna)"]),
    "Probador, últimos votos:",
    ...(voted.length
      ? voted.map(
          (c) => `- ${c.action === "LIKE" ? "le gustó" : "no le gustó"}: ${codes(c.outfit.items)}`,
        )
      : ["- (aún no vota)"]),
  );
  if (week?.days.length)
    lines.push(
      `Plan de la semana del ${week.weekStart.toISOString().slice(0, 10)}:`,
      ...week.days.map(
        (d) =>
          `- ${d.date.toISOString().slice(0, 10)} ${d.occasion ? MATCH_OCCASION_LABELS[d.occasion] : "libre"}: ${d.outfit ? codes(d.outfit.items) : "-"}`,
      ),
    );
  if (wears.length)
    lines.push(
      "Lo que se puso hace poco:",
      ...wears.map((w) => `- ${w.wornOn.toISOString().slice(0, 10)}: ${codes(w.items)}`),
    );
  if (focus)
    lines.push(
      "",
      `La persona habla de ESTA pinta: ${codes(focus.items)}${focus.name ? ` (${focus.name})` : ""}${focus.explanation ? ` — ${focus.explanation}` : ""}`,
    );
  return lines.join("\n");
}

export const SendSchema = z
  .object({
    text: z.string().trim().min(1, "Escribe algo").max(1000),
    /** Pinta de la que se habla (desde el probador o "Me gustaron"). */
    outfitId: z.uuid().optional(),
  })
  .strict();

export interface ChatDeps {
  db: PrismaClient;
  storage: StorageClient;
  ai: () => AiDeps;
}

/** POST /v1/chat { text, outfitId? } → la respuesta del asesor (≈ 5-20 s). */
export async function sendMessage(deps: ChatDeps, userId: string, raw: unknown) {
  const { db } = deps;
  const body = SendSchema.safeParse(raw);
  if (!body.success) throw badRequest(body.error.issues[0]?.message ?? "Mensaje inválido");
  const history = (
    await db.chatMessage.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: HISTORY,
      select: { role: true, text: true },
    })
  ).reverse();
  const userMsg = await db.chatMessage.create({
    data: {
      userId,
      role: "user",
      text: body.data.text,
      payload: body.data.outfitId ? { outfitId: body.data.outfitId } : undefined,
    },
  });

  const garments = await loadMatchGarments(db, userId);
  const inventory = new Map(garments.map((g) => [g.code, g]));
  const { rules } = await loadStyleConstraints(db, userId);
  const ctx = await buildContext(db, userId);
  const instruction = [
    await stateText(db, userId, body.data.outfitId),
    "",
    "CONVERSACIÓN",
    ...(history.length
      ? history.map((m) => `${m.role === "user" ? "Persona" : "Asesor"}: ${m.text}`)
      : ["(empieza ahora)"]),
    `Persona: ${body.data.text}`,
    "",
    "Responde al último mensaje de la persona.",
  ].join("\n");

  let reply: ChatReply;
  try {
    reply = await runStructured(deps.ai(), {
      task: "chat",
      promptVersion: CHAT_VERSION,
      userId,
      system: CHAT_SYSTEM,
      contextBlocks: ctx.blocks,
      instruction,
      schema: ChatReplySchema,
      effort: "low",
      maxTokens: 4000,
    });
  } catch (err) {
    // Sin respuesta: el mensaje se quita para que pueda reenviarlo.
    await db.chatMessage.delete({ where: { id: userMsg.id } }).catch(() => undefined);
    if (err instanceof AiQuotaError) throw new HttpError(429, "ai_quota", err.message);
    if (err instanceof AiRefusalError)
      throw new HttpError(
        422,
        "ai_refusal",
        "La IA no pudo responder eso. Intenta decirlo de otra forma.",
      );
    throw err;
  }
  const { text, payload } = sanitizeReply(reply, inventory, rules);
  await db.chatMessage.create({
    data: {
      userId,
      role: "assistant",
      text,
      payload: payload as unknown as Prisma.InputJsonValue,
    },
  });
  return listMessages(db, deps.storage, userId);
}

/** GET /v1/chat → últimos mensajes, con las prendas de las pintas firmadas. */
export async function listMessages(db: PrismaClient, storage: StorageClient, userId: string) {
  const rows = (
    await db.chatMessage.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 60,
      select: { id: true, role: true, text: true, payload: true, createdAt: true },
    })
  ).reverse();
  const prefs = await loadPrefs(db, userId);
  const ids = new Set<string>(prefs.avoidPairs.flatMap((p) => [p.a, p.b]));
  for (const m of rows) {
    const p = m.payload as Partial<ChatPayload> | null;
    for (const o of p?.outfits ?? []) for (const id of o.garmentIds) ids.add(id);
    for (const a of p?.actions ?? []) for (const id of a.garmentIds ?? []) ids.add(id);
  }
  const garments = await db.garment.findMany({
    where: { userId, id: { in: [...ids] } },
    select: {
      id: true,
      code: true,
      name: true,
      category: true,
      subcategory: true,
      primaryColor: true,
      photoPath: true,
      cutoutPath: true,
    },
  });
  const signed = new Map((await withThumbs(storage, garments)).map((g) => [g.id, g]));
  return {
    messages: rows.map((m) => {
      const p = (m.payload ?? {}) as Partial<ChatPayload> & { outfitId?: string };
      return {
        id: m.id,
        role: m.role as "user" | "assistant",
        text: m.text,
        createdAt: m.createdAt,
        outfits: (p.outfits ?? []).map((o, i) => ({
          index: i,
          name: o.name,
          why: o.why,
          saved: !!o.savedOutfitId,
          garments: o.garmentIds
            .flatMap((id) => signed.get(id) ?? [])
            .sort(
              (a, b) =>
                (LAYER[a.category as GarmentCategory] ?? 9) -
                (LAYER[b.category as GarmentCategory] ?? 9),
            ),
        })),
        actions: (p.actions ?? []).map((a, i) => ({
          index: i,
          type: a.type,
          label: a.label,
          applied: !!a.applied,
        })),
      };
    }),
    prefs: {
      notes: prefs.notes,
      maxRepeat: prefs.maxRepeat,
      avoidPairs: prefs.avoidPairs.map((p) => ({
        id: p.id,
        codes: [signed.get(p.a)?.code ?? "(borrada)", signed.get(p.b)?.code ?? "(borrada)"],
      })),
    },
  };
}

async function ownMessage(db: PrismaClient, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound();
  const m = await db.chatMessage.findFirst({ where: { id, userId, role: "assistant" } });
  if (!m) throw notFound("Mensaje no encontrado");
  return { ...m, payload: (m.payload ?? { outfits: [], actions: [] }) as unknown as ChatPayload };
}

/**
 * Las pintas pendientes del probador se descartan para que se rearme con lo nuevo (la web
 * pide otra tanda al abrirlo). Las ya votadas se quedan: son el historial de gustos.
 */
export async function clearPendingCards(db: PrismaClient, userId: string) {
  const r = await db.matchCard.deleteMany({ where: { userId, swipedAt: null } });
  await db.matchDeck.updateMany({ where: { userId }, data: { exhausted: false } });
  return r.count;
}

/** POST /v1/chat/:id/actions/:index → aplica una acción propuesta. */
export async function applyAction(db: PrismaClient, userId: string, id: string, index: number) {
  const m = await ownMessage(db, userId, id);
  const a = m.payload.actions[index];
  if (!a) throw notFound("Acción no encontrada");
  if (a.applied) return { ok: true, already: true };
  if (a.type === "recordar" && a.note) await addNote(db, userId, a.note);
  else if (a.type === "no_combinar" && a.garmentIds?.length === 2)
    await addAvoidPair(db, userId, a.garmentIds[0]!, a.garmentIds[1]!);
  else if (a.type === "variedad" && a.max) await setMaxRepeat(db, userId, a.max);
  // Cualquier cambio de gustos rearma lo pendiente del probador.
  const discarded = await clearPendingCards(db, userId);
  m.payload.actions[index] = { ...a, applied: true };
  await db.chatMessage.update({
    where: { id },
    data: { payload: m.payload as unknown as Prisma.InputJsonValue },
  });
  return { ok: true, discarded };
}

/** POST /v1/chat/:id/outfits/:index/save → guarda la pinta sugerida (queda favorita). */
export async function saveChatOutfit(db: PrismaClient, userId: string, id: string, index: number) {
  const m = await ownMessage(db, userId, id);
  const o = m.payload.outfits[index];
  if (!o) throw notFound("Pinta no encontrada");
  const garments = await db.garment.findMany({
    where: { userId, id: { in: o.garmentIds }, status: { in: ["ACTIVE", "TO_FIX"] } },
    select: { id: true, code: true, category: true },
  });
  if (garments.length !== o.garmentIds.length || garments.some((g) => !g.code || !g.category))
    throw badRequest("Alguna prenda de esa pinta ya no está en tu clóset");
  const outfit = await ensureOutfit(
    db,
    userId,
    garments.map((g) => ({ id: g.id, code: g.code!, category: g.category! })),
    { origin: "AI", explanation: o.why },
  );
  await db.outfit.update({
    where: { id: outfit.id },
    data: { isFavorite: true, name: o.name },
  });
  m.payload.outfits[index] = { ...o, savedOutfitId: outfit.id };
  await db.chatMessage.update({
    where: { id },
    data: { payload: m.payload as unknown as Prisma.InputJsonValue },
  });
  return { ok: true, outfitId: outfit.id };
}

/** DELETE /v1/chat → borra la conversación (lo que la IA recuerda se queda). */
export async function clearChat(db: PrismaClient, userId: string) {
  await db.chatMessage.deleteMany({ where: { userId } });
}
