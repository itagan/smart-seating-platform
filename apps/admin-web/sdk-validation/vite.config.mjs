import vue from '@vitejs/plugin-vue';
import tailwind from '@tailwindcss/vite';
export default {
  plugins: [vue(), tailwind()],
  optimizeDeps: { exclude: ["@itagan/venue-engine"] },
  server: { fs: { allow: [process.cwd()] } },
};
