import { createPinia } from "pinia";
import { createApp } from "vue";
import App from "./App.vue";
import { setUnauthorizedHandler } from "./api/client.ts";
import { router } from "./router/index.ts";
import { useAuthStore } from "./stores/auth.ts";
import { useProjectsStore } from "./stores/projects.ts";
import "@fontsource/bai-jamjuree/400.css";
import "@fontsource/bai-jamjuree/500.css";
import "@fontsource/bai-jamjuree/600.css";
import "./styles/base.css";
import { applyDesignTokens } from "./styles/tokens.ts";

applyDesignTokens();

const pinia = createPinia();
const app = createApp(App);
app.use(pinia);
app.use(router);

setUnauthorizedHandler(() => {
  const auth = useAuthStore(pinia);
  const projects = useProjectsStore(pinia);
  auth.clearSession();
  projects.reset();
  if (router.currentRoute.value.name !== "login") {
    void router.push({ name: "login" });
  }
});

app.mount("#app");
