import { createApp } from "vue";
import "./atomic.css";
import "./styles.css";

const { pathname, search } = window.location;
const params = new URLSearchParams(search);

/*
 * 正式工作台承接默认首页。历史演示按需加载，旧大场实验链接继续进入相同的合成环境。
 * 排座规则和会场的明确入口优先，避免兼容查询参数覆盖正式工作区。
 */
if (pathname === "/venue" || pathname === "/seating-rules") {
  mountWorkspace();
} else if (params.has("service")) {
  import("./ServerScene.vue").then(({ default: ServerScene }) => createApp(ServerScene).mount("#root"));
} else if (pathname === "/prototype" || (pathname === "/" && params.has("venueLab"))) {
  document.title = "智能排座 · 历史交互原型";
  import("./App.vue").then(({ default: App }) => createApp(App).mount("#root"));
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
