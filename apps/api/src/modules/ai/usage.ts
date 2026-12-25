import type { PrismaClient } from "@prisma/client";
import { AI_DAILY_LIMIT, type AiUsageReport } from "@pv/shared";
import { HttpError } from "../../lib/errors.ts";

/** Se pasó el tope diario: 429 en las peticiones directas; en la cola, el trabajo se rinde. */
export class AiQuotaError extends HttpError {
  constructor() {
    super(
      429,
      "ai_daily_limit",
      `Llegaste al tope de ${AI_DAILY_LIMIT} usos de la IA por hoy. Mañana se renueva.`,
    );
  }
}

const COLOMBIA_OFFSET_MS = 5 * 3_600_000; // UTC-5, sin horario de verano

/** Medianoche de hoy en Colombia, como instante UTC. */
export function colombiaDayStart(now = new Date()): Date {
  const local = new Date(now.getTime() - COLOMBIA_OFFSET_MS);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() + COLOMBIA_OFFSET_MS);
}

/** Día 1 del mes en Colombia, como instante UTC. */
export function colombiaMonthStart(now = new Date()): Date {
  const local = new Date(now.getTime() - COLOMBIA_OFFSET_MS);
  local.setUTCDate(1);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() + COLOMBIA_OFFSET_MS);
}

/** Lanza AiQuotaError si la persona ya usó la IA AI_DAILY_LIMIT veces hoy (cada intento cuenta). */
export async function assertAiQuota(db: PrismaClient, userId: string): Promise<void> {
  const calls = await db.aiCallLog.count({
    where: { userId, createdAt: { gte: colombiaDayStart() } },
  });
  if (calls >= AI_DAILY_LIMIT) throw new AiQuotaError();
}

/** Precios de Claude Opus 5.5 en USD por millón de tokens (escritura de caché de 5 min = 1,25×). */
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };

export function costUsd(r: {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}): number {
  return (
    (r.inputTokens * PRICE.input +
      r.outputTokens * PRICE.output +
      r.cacheReadTokens * PRICE.cacheRead +
      r.cacheWriteTokens * PRICE.cacheWrite) /
    1e6
  );
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Uso de hoy y costo estimado del mes, por tarea. */
export async function aiUsageReport(db: PrismaClient, userId: string): Promise<AiUsageReport> {
  const [today, month] = await Promise.all([
    db.aiCallLog.count({ where: { userId, createdAt: { gte: colombiaDayStart() } } }),
    db.aiCallLog.groupBy({
      by: ["task"],
      where: { userId, createdAt: { gte: colombiaMonthStart() } },
      _count: true,
      _sum: {
        inputTokens: true,
        outputTokens: true,
        cacheReadTokens: true,
        cacheWriteTokens: true,
      },
    }),
  ]);
  const byTask = month
    .map((t) => ({
      task: t.task,
      calls: t._count,
      costUsd: round(
        costUsd({
          inputTokens: t._sum.inputTokens ?? 0,
          outputTokens: t._sum.outputTokens ?? 0,
          cacheReadTokens: t._sum.cacheReadTokens ?? 0,
          cacheWriteTokens: t._sum.cacheWriteTokens ?? 0,
        }),
      ),
    }))
    .sort((a, b) => b.costUsd - a.costUsd);
  return {
    today: { calls: today, limit: AI_DAILY_LIMIT },
    month: {
      calls: byTask.reduce((s, t) => s + t.calls, 0),
      costUsd: round(byTask.reduce((s, t) => s + t.costUsd, 0)),
      byTask,
    },
  };
}
