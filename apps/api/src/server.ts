import { loadEnv } from "./config/env.ts";
import { createApp } from "./app.ts";
import { prisma } from "./lib/prisma.ts";
import { createSupabaseStorage } from "./lib/storage.ts";
import { createJobHandlers } from "./modules/jobs/handlers.ts";
import { startWorker } from "./modules/jobs/queue.ts";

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
const worker = startWorker(prisma, { handlers: createJobHandlers({ db: prisma, storage }) });

// Render manda SIGTERM al desplegar: se terminan los trabajos en curso antes de salir.
// Si no alcanza, el trabajo queda PROCESSING y se retoma al arrancar (lockedAt viejo).
process.on("SIGTERM", () => {
  server.close();
  void worker.stop().finally(() => process.exit(0));
});
