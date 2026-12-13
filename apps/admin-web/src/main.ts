import { createApp } from "vue";
import "./atomic.css";
import "./styles.css";

const { pathname, search } = window.location;
const params = new URLSearchParams(search);

/*
 * 正式工作台承接默认首页与直达路径；?service 保留早期单桌组真实 API 验证入口。
 */
if (pathname === "/venue" || pathname === "/seating-rules") {
  mountWorkspace();
} else if (params.has("service")) {
  import("./ServerScene.vue").then(({ default: ServerScene }) => createApp(ServerScene).mount("#root"));
} else {
  mountWorkspace();
}

/*
 * 使用同一个工作台承接首页与直达链接，保持既有认证及活动上下文。
 */
function mountWorkspace() {
  document.title = pathname === "/seating-rules" ? "智能排座 · 规则编排平台" : "智能排座 · 会场搭建";
  import("./venue/ProductionVenue.vue").then(({ default: ProductionVenue }) => createApp(ProductionVenue).mount("#root"));
}
