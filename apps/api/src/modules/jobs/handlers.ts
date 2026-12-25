import type { PrismaClient } from "@prisma/client";
import type { StorageClient } from "../../lib/storage.ts";
import { aiDeps } from "../ai/client.ts";
import { TAG_JOB, markTagError, tagGarment } from "../garments/tagging.ts";
import { PermanentJobError, type JobHandler } from "./queue.ts";

/** Trabajos que procesa el worker, por tipo. 2.6 sumará garment.removeBg. */
export function createJobHandlers(deps: {
  db: PrismaClient;
  storage: StorageClient;
}): Record<string, JobHandler> {
  return {
    [TAG_JOB]: async (job) => {
      const { garmentId } = job.payload as { garmentId: string };
      try {
        await tagGarment({ ...deps, ai: aiDeps }, garmentId);
      } catch (err) {
        // Último intento o error que no se reintenta: la prenda queda marcada para reintentar a mano.
        if (err instanceof PermanentJobError || job.attempts >= job.maxAttempts) {
          await markTagError(deps.db, garmentId);
        }
        throw err;
      }
    },
  };
}
