/**
 * Criterio de la 2.3: matar el worker y reiniciarlo no pierde trabajos.
 * Usa la base real con trabajos de prueba (tipo "smoke.echo", sin usuario) y los borra al final.
 *
 *   corepack pnpm --filter @pv/api smoke:jobs
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { enqueue, startWorker, type JobHandler } from "../src/modules/jobs/queue.ts";

const db = new PrismaClient();
const run = randomUUID().slice(0, 8);
const TYPE = "smoke.echo";
const keys = Array.from({ length: 6 }, (_, i) => `${TYPE}:${run}:${i}`);
const done = new Map<string, number>(); // key → veces procesado
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const quiet = () => undefined;

try {
  // 1. Seis trabajos; encolar dos veces el mismo no lo duplica.
  for (const key of keys) await enqueue(db, { type: TYPE, key, payload: { key } });
  await enqueue(db, { type: TYPE, key: keys[0]!, payload: { key: keys[0] } });
  assert.equal(await db.job.count({ where: { key: { in: keys } } }), 6, "dedupe por key");

  // 2. Worker A toma trabajos y "muere" a mitad: sus handlers nunca terminan.
  const hang: JobHandler = () => new Promise(() => undefined);
  const a = startWorker(db, {
    handlers: { [TYPE]: hang },
    concurrency: 3,
    pollMs: 200,
    log: quiet,
  });
  await sleep(1500);
  void a.stop(); // deja de pedir trabajos; los 3 tomados quedan PROCESSING, como tras un crash
  const stuck = await db.job.count({ where: { key: { in: keys }, status: "PROCESSING" } });
  assert.equal(stuck, 3, "worker A dejó 3 trabajos a medias");
  console.log(`worker A murió con ${stuck} trabajos a medias`);

  // 3. Worker B (reinicio) con staleMs corto: retoma los abandonados y procesa el resto.
  //    Un trabajo falla la primera vez para comprobar el reintento.
  let failedOnce = false;
  const echo: JobHandler = async (job) => {
    const key = (job.payload as { key: string }).key;
    if (key === keys[5] && !failedOnce) {
      failedOnce = true;
      throw new Error("fallo simulado");
    }
    done.set(key, (done.get(key) ?? 0) + 1);
  };
  const b = startWorker(db, {
    handlers: { [TYPE]: echo },
    concurrency: 3,
    pollMs: 200,
    staleMs: 1000,
    log: quiet,
  });
  // El reintento espera 10 s (backoff del primer fallo).
  for (let i = 0; i < 60; i++) {
    if ((await db.job.count({ where: { key: { in: keys }, status: "READY" } })) === 6) break;
    await sleep(500);
  }
  await b.stop();

  const rows = await db.job.findMany({ where: { key: { in: keys } }, orderBy: { key: "asc" } });
  for (const r of rows)
    console.log(`${r.key.split(":").at(-1)} ${r.status} intentos=${r.attempts}`);
  assert.ok(
    rows.every((r) => r.status === "READY"),
    "todos los trabajos terminaron",
  );
  assert.ok(
    keys.every((k) => done.get(k) === 1),
    "cada trabajo se procesó exactamente una vez con éxito",
  );
  assert.equal(rows.find((r) => r.key === keys[5])!.attempts, 2, "el que falló se reintentó");
  console.log("OK: reiniciar el worker no perdió trabajos y el fallo se reintentó");
} finally {
  await db.job.deleteMany({ where: { type: TYPE } });
  await db.$disconnect();
}
