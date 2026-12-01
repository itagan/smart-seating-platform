import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";

// Both local entry points exercise the same-origin service path. Sites still serves only the prototype.
const apiProxy = { "/api": process.env.SEATING_API_TARGET || "http://127.0.0.1:8080" };

export default defineConfig(({ mode }) => ({
  base: mode === "demo" ? "./" : "/",
  build: {
    outDir: mode === "demo" ? "dist/demo" : "dist/client",
  },
  server: {
    host: "127.0.0.1",
    proxy: apiProxy,
    allowedHosts: ["terminal.local"],
    warmup: {
      clientFiles: ["./src/main.ts"],
    },
  },
  preview: { host: "127.0.0.1", proxy: apiProxy },
  plugins: [vue(), tailwindcss()],
}));
