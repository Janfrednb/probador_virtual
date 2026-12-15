import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon.svg"],
      manifest: {
        name: "Probador · asesor de imagen",
        short_name: "Probador",
        lang: "es",
        start_url: "/",
        display: "standalone",
        background_color: "#F5F1EA",
        theme_color: "#F5F1EA",
        icons: [{ src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" }],
      },
      workbox: {
        navigateFallback: "/index.html",
        // Las fotos llegan con URLs firmadas que expiran: no se guardan en el caché del SW.
        runtimeCaching: [],
      },
    }),
  ],
  server: { port: 5173 },
});
