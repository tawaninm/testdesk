import { defineStore } from "pinia";
import { ref } from "vue";
import { api, type LoginProvider } from "../api/client.ts";

/** Google, GitHub and the verification mail, as far as they are set up on this server. */
export const useProvidersStore = defineStore("providers", () => {
  const providers = ref<LoginProvider[]>([]);
  const mail = ref(false);
  let asked: Promise<void> | null = null;

  /** Asks once. Without an answer there are no links and no message, and the next page that needs them asks again. */
  function load(): Promise<void> {
    asked ??= api.loginProviders().then(
      (answer) => {
        providers.value = answer.providers;
        mail.value = answer.mail;
      },
      () => { asked = null; },
    );
    return asked;
  }

  return { providers, mail, load };
});
