import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In development the API and sockets live on the Node server (port 8080).
export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": "http://localhost:8080", "/socket.io": { target: "http://localhost:8080", ws: true } } }
});
