import { loadEnv } from "./config/env.ts";
import { createApp } from "./app.ts";
import { prisma } from "./lib/prisma.ts";
import { createSupabaseStorage } from "./lib/storage.ts";
import { createJobHandlers } from "./modules/jobs/handlers.ts";
import { startWorker } from "./modules/jobs/queue.ts";
import { sweepAlerts } from "./modules/rotation/alerts.ts";

const env = loadEnv();
const app = createApp(env);

const server = app.listen(env.PORT, () => {
  console.log(`API escuchando en http://localhost:${env.PORT}`);
});

// Worker de la cola dentro del mismo proceso (2.3): en el plan free de Render no hay otro.
const storage = createSupabaseStorage({
  supabaseUrl: env.SUPABASE_URL,
  serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
});
const worker = startWorker(prisma, {
  handlers: createJobHandlers({ db: prisma, storage }),
  // 5: el try-on (Fase 6) tarda 20-60 s y no debe frenar el etiquetado ni el probador.
  concurrency: 5,
});

// Cron de alertas (Fase 4): cada hora revisa a quienes no se revisó en 12 h. Render free se
// duerme sin tráfico, así que también se revisa al abrir la app (GET /v1/rotation).
const sweep = () => void sweepAlerts(prisma).catch((err) => console.error("alertas", err));
const sweepTimer = setInterval(sweep, 3_600_000);
setTimeout(sweep, 30_000).unref();

// Render manda SIGTERM al desplegar: se terminan los trabajos en curso antes de salir.
// Si no alcanza, el trabajo queda PROCESSING y se retoma al arrancar (lockedAt viejo).
process.on("SIGTERM", () => {
  server.close();
  clearInterval(sweepTimer);
  void worker.stop().finally(() => process.exit(0));
});
