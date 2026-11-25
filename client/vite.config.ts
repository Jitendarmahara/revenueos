import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Dev convenience proxy. The client normally talks to the backend via the
    // absolute API_BASE (see src/lib/api.ts), so this is only used if someone
    // switches to relative paths. Kept complete + correct so that still works —
    // every backend surface, including the WebSocket, is covered.
    proxy: {
      "/leads": "http://localhost:4000",
      "/webhooks": "http://localhost:4000",
      "/calls": "http://localhost:4000",
      "/metrics": "http://localhost:4000",
      "/stream": { target: "http://localhost:4000", changeOrigin: true },
      "/ws/call": { target: "ws://localhost:4000", ws: true },
      "/health": "http://localhost:4000",
    },
  },
});
