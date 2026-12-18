import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

// Both local entry points exercise the same-origin service path. Sites still serves only the prototype.
const apiProxy = {
  '/api': process.env.SEATING_API_TARGET || 'http://127.0.0.1:8080',
};

export default defineConfig(({ mode }) => {
  // 只在显式开启的构建中解析已安装的 SDK，默认构建不依赖同级仓库。
  const pixi = loadEnv(mode, process.cwd(), 'VITE_').VITE_VENUE_PIXI === '1';
  return {
    resolve: {
      alias: pixi
        ? [
            {
              find: /^\.\/pixi-runtime$/,
              replacement: fileURLToPath(
                new URL(
                  './sdk-validation/src/production-pixi.ts',
                  import.meta.url,
                ),
              ),
            },
          ]
        : [],
    },
    build: {
      outDir: 'dist/client',
    },
    server: {
      host: '127.0.0.1',
      proxy: apiProxy,
      allowedHosts: ['terminal.local'],
      warmup: {
        clientFiles: ['./src/main.ts'],
      },
    },
    preview: { host: '127.0.0.1', proxy: apiProxy },
    plugins: [vue(), tailwindcss()],
  };
});
