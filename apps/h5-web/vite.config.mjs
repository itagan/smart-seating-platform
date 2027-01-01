import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

// 同源代理指向本地或部署的 Java 会场/排座服务（默认 8080）。
const apiProxy = { "/api": process.env.SEATING_API_TARGET || "http://127.0.0.1:8080" };

export default defineConfig({
  base: process.env.VITE_BASE || "/",
  build: {
    outDir: "dist",
  },
  server: {
    host: "127.0.0.1",
    port: 5174,
    proxy: apiProxy,
    warmup: {
      clientFiles: ["./src/main.ts"],
    },
  },
  preview: {
    host: "127.0.0.1",
    port: 4174,
    proxy: apiProxy,
  },
  plugins: [vue()],
});
