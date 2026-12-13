import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL(".", import.meta.url));

/** The panel builds into ../panel-dist, which CamelBot serves at http://localhost:3000. `npm run panel:dev` proxies to it. */
export default defineConfig({
  root,
  plugins: [react()],
  build: {
    outDir: fileURLToPath(new URL("../panel-dist", import.meta.url)),
    emptyOutDir: true,
    sourcemap: false,
    // The panel, plus the overlay pages OBS shows as browser sources.
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("index.html", import.meta.url)),
        alerts: fileURLToPath(new URL("overlay/alerts.html", import.meta.url)),
        chat: fileURLToPath(new URL("overlay/chat.html", import.meta.url)),
        songs: fileURLToPath(new URL("overlay/songs.html", import.meta.url)),
        goal: fileURLToPath(new URL("overlay/goal.html", import.meta.url)),
        scene: fileURLToPath(new URL("overlay/scene.html", import.meta.url)),
        camera: fileURLToPath(new URL("overlay/camera.html", import.meta.url)),
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:3000", changeOrigin: true },
      "/login": { target: "http://127.0.0.1:3000", changeOrigin: true },
      "/accounts": { target: "http://127.0.0.1:3000", changeOrigin: true },
    },
  },
});
