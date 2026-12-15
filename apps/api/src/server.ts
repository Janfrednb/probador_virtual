import { loadEnv } from "./config/env.ts";
import { createApp } from "./app.ts";

const env = loadEnv();
const app = createApp(env);

app.listen(env.PORT, () => {
  console.log(`API escuchando en http://localhost:${env.PORT}`);
});
