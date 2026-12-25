/** Tope diario de llamadas a la IA por persona (2.13). El día va según la hora de Colombia. */
export const AI_DAILY_LIMIT = 60;

/** Lo que devuelve GET /v1/me/ai-usage. */
export interface AiUsageReport {
  today: { calls: number; limit: number };
  month: {
    calls: number;
    costUsd: number;
    byTask: { task: string; calls: number; costUsd: number }[];
  };
}
