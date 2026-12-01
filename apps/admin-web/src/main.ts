import { createApp } from "vue";
import App from "./App.vue";
import "./atomic.css";
import "./styles.css";
if (import.meta.env.MODE === "demo" || location.pathname === "/venue") {
  document.title = "智能排座 · 会场搭建";
  import("./venue/ProductionVenue.vue").then(({default: ProductionVenue}) => createApp(ProductionVenue).mount("#root"));
} else if (new URLSearchParams(location.search).has("service")) {
  import("./ServerScene.vue").then(({default: ServerScene}) => createApp(ServerScene).mount("#root"));
} else createApp(App).mount("#root");
