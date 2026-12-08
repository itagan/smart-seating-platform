import { createApp } from "vue";
import App from "./App.vue";
import "./atomic.css";
import "./styles.css";
if (location.pathname === "/venue" || location.pathname === "/seating-rules") {
  document.title = location.pathname === "/seating-rules" ? "智能排座 · 规则编排平台" : "智能排座 · 会场搭建";
  import("./venue/ProductionVenue.vue").then(({default: ProductionVenue}) => createApp(ProductionVenue).mount("#root"));
} else if (new URLSearchParams(location.search).has("service")) {
  import("./ServerScene.vue").then(({default: ServerScene}) => createApp(ServerScene).mount("#root"));
} else createApp(App).mount("#root");
