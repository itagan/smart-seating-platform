import { createApp } from "vue";
import App from "./App.vue";

async function bootstrap() {
  /* GitHub Pages 静态演示模式：仅当 VITE_DATA_SOURCE=mock 时安装内存 Fetch 拦截器。 */
  if (import.meta.env.VITE_DATA_SOURCE === "mock") {
    const { installStaticShowcaseFetchMock } = await import("../../shared/static-showcase-mock");
    installStaticShowcaseFetchMock("h5");
  }
  createApp(App).mount("#root");
}

void bootstrap();
