import { createApp } from "vue";
import "./atomic.css";
import "./styles.css";

const { pathname, search } = window.location;
const params = new URLSearchParams(search);

/*
 * GitHub Pages 静态演示模式：仅当构建变量 VITE_DATA_SOURCE=mock 时安装内存 Fetch 拦截器，
 * 普通生产构建不会打包或激活模拟数据源。
 */
async function bootstrap() {
  if (import.meta.env.VITE_DATA_SOURCE === "mock") {
    const { installStaticShowcaseFetchMock } = await import("../../shared/static-showcase-mock");
    installStaticShowcaseFetchMock("admin");
  }
  if (pathname === "/venue" || pathname === "/seating-rules" || pathname.endsWith("/venue") || pathname.endsWith("/seating-rules")) {
    mountWorkspace();
  } else if (params.has("service")) {
    import("./ServerScene.vue").then(({ default: ServerScene }) => createApp(ServerScene).mount("#root"));
  } else {
    mountWorkspace();
  }
}

/*
 * 使用同一个工作台承接首页与直达链接，保持既有认证及活动上下文。
 */
function mountWorkspace() {
  document.title = pathname.endsWith("/seating-rules") ? "智能排座 · 规则编排平台" : "智能排座 · 会场搭建";
  import("./venue/ProductionVenue.vue").then(({ default: ProductionVenue }) => createApp(ProductionVenue).mount("#root"));
}

void bootstrap();
