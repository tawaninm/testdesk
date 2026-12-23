import { defineStore } from "pinia";
import { ref } from "vue";
import { api, ApiError, type LoginInput, type SignupInput, type User } from "../api/client.ts";

export const useAuthStore = defineStore("auth", () => {
  const user = ref<User | null>(null);
  const initialized = ref(false);
  /** The session ended while a page had unsaved text; `user` is still who typed it. */
  const sessionEnded = ref(false);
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
    sessionEnded.value = false;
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
    } catch (err) {
      // Already logged out is fine; anything else means the session is still open, so the caller must say so.
      if (!(err instanceof ApiError && err.status === 401)) throw err;
    }
    clearSession();
  }

  function clearSession(): void {
    user.value = null;
    initialized.value = true;
    sessionEnded.value = false;
  }

  return {
    user,
    initialized,
    sessionEnded,
    init,
    login,
    signup,
    logout,
    clearSession,
  };
});
