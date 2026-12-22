import { defineStore } from "pinia";
import { ref } from "vue";
import { api, type LoginInput, type SignupInput, type User } from "../api/client.ts";

export const useAuthStore = defineStore("auth", () => {
  const user = ref<User | null>(null);
  const initialized = ref(false);
  let initPromise: Promise<void> | null = null;

  async function init(): Promise<void> {
    if (initialized.value) return;
    if (initPromise) return initPromise;

    initPromise = (async () => {
      try {
        user.value = await api.me();
      } catch {
        user.value = null;
      } finally {
        initialized.value = true;
        initPromise = null;
      }
    })();

    return initPromise;
  }

  async function login(input: LoginInput): Promise<User> {
    const loggedIn = await api.login(input);
    user.value = loggedIn;
    initialized.value = true;
    return loggedIn;
  }

  async function signup(input: SignupInput): Promise<User> {
    const created = await api.signup(input);
    user.value = created;
    initialized.value = true;
    return created;
  }

  async function logout(): Promise<void> {
    try {
      await api.logout();
    } catch {
      // Clear local session even if the server session already expired.
    } finally {
      user.value = null;
      initialized.value = true;
    }
  }

  function clearSession(): void {
    user.value = null;
    initialized.value = true;
  }

  return {
    user,
    initialized,
    init,
    login,
    signup,
    logout,
    clearSession,
  };
});
