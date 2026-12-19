import vue from '@vitejs/plugin-vue';
import tailwind from '@tailwindcss/vite';
export default {
  plugins: [vue(), tailwind()],
  resolve: { dedupe: ['pixi.js'] },
  optimizeDeps: { exclude: ["@ep/venue-sdk"] },
  server: { fs: { allow: [process.cwd()] } },
};
