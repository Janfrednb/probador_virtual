import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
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
});
