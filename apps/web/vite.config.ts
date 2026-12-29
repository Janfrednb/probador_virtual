import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

/**
 * En Vercel (variable VERCEL) el build falla si faltan las variables o si la API no es https:
 * mejor un build rojo que una app publicada que llama a localhost.
 */
function checkDeployEnv(mode: string) {
  if (!process.env.VERCEL) return;
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const missing = ["VITE_API_URL", "VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY"].filter(
    (k) => !env[k],
  );
  if (missing.length)
    throw new Error(`Faltan en Vercel → Settings → Environment Variables: ${missing.join(", ")}`);
  if (!env.VITE_API_URL!.startsWith("https://"))
    throw new Error("VITE_API_URL debe ser la URL https de Render");
}

export default defineConfig(({ mode }) => {
  checkDeployEnv(mode);
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        // SW propio (src/sw.ts): controla qué fotos se guardan y con qué clave.
        strategies: "injectManifest",
        srcDir: "src",
        filename: "sw.ts",
        registerType: "autoUpdate",
        injectRegister: "auto",
        includeAssets: ["icon.svg", "favicon-64.png", "apple-touch-icon.png"],
        injectManifest: { globPatterns: ["**/*.{js,css,html,svg,png,webmanifest}"] },
        manifest: {
          id: "/",
          name: "Probador · asesor de imagen",
          short_name: "Probador",
          description: "Tu clóset, tus outfits y tu asesor de imagen.",
          lang: "es",
          dir: "ltr",
          start_url: "/closet",
          scope: "/",
          display: "standalone",
          orientation: "portrait",
          // Compartir desde Pinterest, Instagram o la galería → Inspiración (src/sw.ts).
          share_target: {
            action: "/share-target",
            method: "POST",
            enctype: "multipart/form-data",
            params: {
              title: "title",
              text: "text",
              url: "url",
              files: [{ name: "images", accept: ["image/*"] }],
            },
          },
          background_color: "#F5F1EA",
          theme_color: "#F5F1EA",
          icons: [
            { src: "pwa-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
            { src: "pwa-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
            { src: "maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
            { src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
          ],
        },
      }),
    ],
    server: { port: 5173 },
  };
});
