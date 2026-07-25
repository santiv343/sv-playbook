import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Dev proxy: the Vite dev server forwards /api to the backend so the
// frontend always talks same-origin (no CORS). Inside the frontend-dev
// Compose profile the target is the backend service; locally it is the
// backend on the host.
const apiProxyTarget =
  process.env.VITE_API_PROXY_TARGET ?? "http://localhost:8080";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": {
        target: apiProxyTarget,
        changeOrigin: false,
      },
    },
  },
});
