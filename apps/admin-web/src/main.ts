import { createApp } from "vue";
import App from "./App.vue";
import "./styles.css";
if (new URLSearchParams(location.search).has("service")) {
  import("./ServerScene.vue").then(({default: ServerScene}) => createApp(ServerScene).mount("#root"));
} else createApp(App).mount("#root");
