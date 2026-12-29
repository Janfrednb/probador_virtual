import type { PrismaClient } from "@prisma/client";
import type { StorageClient } from "../../lib/storage.ts";
import { aiDeps } from "../ai/client.ts";
import { TAG_JOB, giveUpTagging, tagGarment } from "../garments/tagging.ts";
import { PermanentJobError, type JobHandler } from "./queue.ts";
import { TRIP_PLAN_JOB, TRIP_SWAP_JOB, giveUpPlan, planTrip } from "../trips/plan.ts";
import { PROFILE_JOB, generateProfile, giveUpGeneration } from "../profile/generate.ts";
import {
  FAVORITE_LOOK_JOB,
  FAVORITE_TASTES_JOB,
  analyzeLook,
  giveUpLook,
  summarizeTastes,
} from "../favorites/favorites.ts";
import { MATCH_JOB, generateDeck, giveUpDeck } from "../matches/generate.ts";
import { WEEK_PLAN_JOB, WEEK_SWAP_JOB, giveUpWeek, planWeek } from "../week/plan.ts";
import type { MatchFilters } from "@pv/shared";
import { ANALYZE_JOB, analyzeGarment, giveUpAnalysis } from "../rotation/analyze.ts";
import { TRYON_JOB, defaultTryOnDeps, renderTryOn } from "../tryon/tryon.ts";

/** Trabajos que procesa el worker, por tipo. 2.6 sumará garment.removeBg. */
export function createJobHandlers(deps: {
  db: PrismaClient;
  storage: StorageClient;
}): Record<string, JobHandler> {
  return {
    [ANALYZE_JOB]: async (job) => {
      const { garmentId, sell } = job.payload as { garmentId: string; sell?: boolean };
      try {
        await analyzeGarment({ ...deps, ai: aiDeps }, garmentId, { sell });
      } catch (err) {
        if (err instanceof PermanentJobError || job.attempts >= job.maxAttempts)
          await giveUpAnalysis(deps.db, garmentId);
        throw err;
      }
    },
    [TAG_JOB]: async (job) => {
      const { garmentId } = job.payload as { garmentId: string };
      try {
        await tagGarment({ ...deps, ai: aiDeps }, garmentId);
      } catch (err) {
        // Último intento o error que no se reintenta: la prenda no se queda bloqueada en DRAFT.
        if (err instanceof PermanentJobError || job.attempts >= job.maxAttempts) {
          await giveUpTagging(deps.db, garmentId);
        }
        throw err;
      }
    },
    [TRIP_PLAN_JOB]: async (job) => {
      const { tripId } = job.payload as { tripId: string };
      try {
        await planTrip({ db: deps.db, ai: aiDeps }, tripId);
      } catch (err) {
        if (err instanceof PermanentJobError || job.attempts >= job.maxAttempts) {
          await giveUpPlan(
            deps.db,
            tripId,
            err instanceof PermanentJobError ? err.message : undefined,
          );
        }
        throw err;
      }
    },
    [PROFILE_JOB]: async (job) => {
      const { userId } = job.payload as { userId: string };
      try {
        await generateProfile({ ...deps, ai: aiDeps }, userId);
      } catch (err) {
        if (err instanceof PermanentJobError || job.attempts >= job.maxAttempts) {
          await giveUpGeneration(
            deps.db,
            userId,
            err instanceof PermanentJobError ? err.message : undefined,
          );
        }
        throw err;
      }
    },
    [FAVORITE_LOOK_JOB]: async (job) => {
      const { lookId } = job.payload as { lookId: string };
      try {
        await analyzeLook({ ...deps, ai: aiDeps }, lookId);
      } catch (err) {
        if (err instanceof PermanentJobError || job.attempts >= job.maxAttempts)
          await giveUpLook(deps.db, lookId);
        throw err;
      }
    },
    // Si el resumen falla, los gustos anteriores se quedan como estaban.
    [FAVORITE_TASTES_JOB]: async (job) => {
      const { userId } = job.payload as { userId: string };
      await summarizeTastes({ ...deps, ai: aiDeps }, userId);
    },
    // Probador: una tanda de tarjetas. Sin IA sale igual (orden del código); solo falla la base.
    // Fase 6: la pinta puesta sobre la foto de cuerpo (sin reintentos: cada intento cuesta).
    [TRYON_JOB]: async (job) => {
      const { tryOnId } = job.payload as { tryOnId: string };
      await renderTryOn(defaultTryOnDeps(deps.db, deps.storage), tryOnId);
    },
    [MATCH_JOB]: async (job) => {
      const { userId, filters } = job.payload as { userId: string; filters: MatchFilters };
      try {
        await generateDeck({ db: deps.db, ai: aiDeps }, userId, filters);
      } catch (err) {
        if (err instanceof PermanentJobError || job.attempts >= job.maxAttempts)
          await giveUpDeck(deps.db, userId, filters);
        throw err;
      }
    },
    // Plan semanal: sin IA lo arma el código; solo falla si falla la base.
    [WEEK_PLAN_JOB]: async (job) => {
      const { planId } = job.payload as { planId: string };
      try {
        await planWeek({ db: deps.db, ai: aiDeps }, planId);
      } catch (err) {
        if (err instanceof PermanentJobError || job.attempts >= job.maxAttempts)
          await giveUpWeek(deps.db, planId);
        throw err;
      }
    },
    [WEEK_SWAP_JOB]: async (job) => {
      const { planId, dayIndex } = job.payload as { planId: string; dayIndex: number };
      await planWeek({ db: deps.db, ai: aiDeps }, planId, [dayIndex]);
    },
    // Cambiar una pinta: si falla, el día se queda con la que tenía (el trabajo queda en ERROR).
    [TRIP_SWAP_JOB]: async (job) => {
      const { tripId, dayIndex } = job.payload as { tripId: string; dayIndex: number };
      await planTrip({ db: deps.db, ai: aiDeps }, tripId, [dayIndex]);
    },
  };
}
