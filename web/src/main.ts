import { createPinia } from "pinia";
import { createApp } from "vue";
import App from "./App.vue";
import { setUnauthorizedHandler } from "./api/client.ts";
import { router } from "./router/index.ts";
import { loginFor } from "./router/return-path.ts";
import { useAuthStore } from "./stores/auth.ts";
import { useProjectsStore } from "./stores/projects.ts";
import { useUnsavedStore } from "./stores/unsaved.ts";
import "@fontsource-variable/schibsted-grotesk/wght.css";
import "@fontsource-variable/noto-sans-thai/wght.css";
import "./styles/base.css";
import { applyDesignTokens } from "./styles/tokens.ts";

applyDesignTokens();

const pinia = createPinia();
const app = createApp(App);
app.use(pinia);
app.use(router);

setUnauthorizedHandler(() => {
  const auth = useAuthStore(pinia);
  // Unsaved text stays on its page, with a dialog to log in again
  if (auth.user && useUnsavedStore(pinia).hasUnsaved()) {
    auth.sessionEnded = true;
    return;
  }
  auth.clearSession();
  useProjectsStore(pinia).reset();
  const here = router.currentRoute.value;
  if (here.name !== "login") void router.push(loginFor(here));
});

app.mount("#app");
