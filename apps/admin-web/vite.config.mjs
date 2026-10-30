import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

export default defineConfig({
  build: {
    outDir: "dist/client",
  },
  server: {
    host: "127.0.0.1",
    proxy: { "/api": process.env.SEATING_API_TARGET || "http://127.0.0.1:8080" },
    allowedHosts: ["terminal.local"],
    warmup: {
      clientFiles: ["./src/main.ts"],
    },
  },
  plugins: [vue()],
});
