import type { JobHandler } from "./queue.ts";

/**
 * Trabajos que procesa el worker, por tipo. Se llena con cada tarea:
 * 2.4 garment.tag, 2.6 garment.removeBg.
 */
export const jobHandlers: Record<string, JobHandler> = {};
