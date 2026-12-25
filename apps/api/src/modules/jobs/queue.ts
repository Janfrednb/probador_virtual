import type { Job, Prisma, PrismaClient } from "@prisma/client";

/**
 * Cola de trabajos en Postgres (2.3). Reemplaza a Redis + BullMQ del diseño original:
 * en el plan free de Render no hay proceso worker aparte, así que corre dentro de la API.
 *
 * - enqueue: idempotente por `key` (encolar dos veces la misma prenda no duplica el trabajo).
 * - claim: toma trabajos con FOR UPDATE SKIP LOCKED (dos procesos nunca toman el mismo).
 * - Un trabajo PROCESSING cuyo lockedAt es viejo se vuelve a tomar: si el proceso muere a
 *   mitad de un trabajo (reinicio, deploy, Render se duerme), no se pierde.
 * - Falla → reintento con espera creciente hasta maxAttempts; luego ERROR con el motivo.
 */

export type JobHandler = (job: Job) => Promise<void>;

/** Errores que no vale la pena reintentar (p. ej. la IA rechazó la foto). */
export class PermanentJobError extends Error {}

export interface WorkerOptions {
  handlers: Record<string, JobHandler>;
  concurrency?: number;
  pollMs?: number;
  /** Tras cuánto un PROCESSING se considera abandonado y se vuelve a tomar. */
  staleMs?: number;
  log?: (msg: string) => void;
}

export async function enqueue(
  db: PrismaClient,
  job: { type: string; key: string; payload: Prisma.InputJsonValue; userId?: string | null },
): Promise<Job> {
  const existing = await db.job.upsert({
    where: { key: job.key },
    create: { type: job.type, key: job.key, payload: job.payload, userId: job.userId ?? null },
    update: {},
  });
  // En cola o en curso: no se toca. Ya terminado (READY/ERROR): se vuelve a encolar desde cero.
  if (existing.status === "PENDING" || existing.status === "PROCESSING") return existing;
  return db.job.update({
    where: { id: existing.id },
    data: {
      status: "PENDING",
      payload: job.payload,
      attempts: 0,
      runAt: new Date(),
      lockedAt: null,
      lastError: null,
    },
  });
}

/** Espera antes del siguiente intento: 10 s, 40 s, 160 s… (tope 15 min). */
export function backoffMs(attempts: number): number {
  return Math.min(10_000 * 4 ** Math.max(attempts - 1, 0), 15 * 60_000);
}

export async function claim(
  db: PrismaClient,
  types: string[],
  limit: number,
  staleMs: number,
): Promise<Job[]> {
  if (limit <= 0 || types.length === 0) return [];
  const staleBefore = new Date(Date.now() - staleMs);
  return db.$queryRaw<Job[]>`
    UPDATE "Job" SET
      "status" = 'PROCESSING',
      "lockedAt" = now(),
      "attempts" = "attempts" + 1,
      "updatedAt" = now()
    WHERE "id" IN (
      SELECT "id" FROM "Job"
      WHERE "type" = ANY(${types})
        AND (
          ("status" = 'PENDING' AND "runAt" <= now())
          OR ("status" = 'PROCESSING' AND "lockedAt" < ${staleBefore})
        )
      ORDER BY "runAt"
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING *`;
}

export async function complete(db: PrismaClient, job: Job): Promise<void> {
  await db.job.update({
    where: { id: job.id },
    data: { status: "READY", lockedAt: null, lastError: null },
  });
}

export async function fail(db: PrismaClient, job: Job, err: unknown): Promise<"retry" | "error"> {
  const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
  const permanent = err instanceof PermanentJobError;
  if (!permanent && job.attempts < job.maxAttempts) {
    await db.job.update({
      where: { id: job.id },
      data: {
        status: "PENDING",
        lockedAt: null,
        lastError: message,
        runAt: new Date(Date.now() + backoffMs(job.attempts)),
      },
    });
    return "retry";
  }
  await db.job.update({
    where: { id: job.id },
    data: { status: "ERROR", lockedAt: null, lastError: message },
  });
  return "error";
}

/** Arranca el worker dentro del proceso. Devuelve stop(), que espera a los trabajos en curso. */
export function startWorker(db: PrismaClient, opts: WorkerOptions): { stop: () => Promise<void> } {
  const concurrency = opts.concurrency ?? 3;
  const pollMs = opts.pollMs ?? 3000;
  const staleMs = opts.staleMs ?? 5 * 60_000;
  const log = opts.log ?? ((m: string) => console.log(`[jobs] ${m}`));
  const types = Object.keys(opts.handlers);
  const running = new Set<Promise<void>>();
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;

  const run = async (job: Job) => {
    try {
      await opts.handlers[job.type]!(job);
      await complete(db, job);
    } catch (err) {
      const outcome = await fail(db, job, err).catch(() => "error");
      log(`${job.type} ${job.key} intento ${job.attempts}: ${outcome} (${String(err)})`);
    }
  };

  const tick = async () => {
    if (stopped) return;
    try {
      const jobs = await claim(db, types, concurrency - running.size, staleMs);
      for (const job of jobs) {
        const p = run(job).finally(() => running.delete(p));
        running.add(p);
      }
    } catch (err) {
      log(`no se pudo consultar la cola: ${String(err)}`);
    }
    if (!stopped) timer = setTimeout(() => void tick(), pollMs);
  };
  void tick();

  return {
    stop: async () => {
      stopped = true;
      clearTimeout(timer);
      await Promise.allSettled(running);
    },
  };
}
