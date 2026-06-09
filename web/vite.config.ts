import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The frontend calls /api/* and Vite proxies it to the Express server on :3001,
// so there's no CORS dance during development.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:3001",
    },
  },
});
