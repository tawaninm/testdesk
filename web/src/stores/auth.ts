import { defineStore } from "pinia";
import { ref } from "vue";
import { api, ApiError, type LoginInput, type SignupInput, type User } from "../api/client.ts";

const isLoggedOut = (err: unknown): boolean => err instanceof ApiError && err.status === 401;

export const useAuthStore = defineStore("auth", () => {
  const user = ref<User | null>(null);
  const initialized = ref(false);
  /** The session ended while a page had unsaved text; `user` is still who typed it. */
  const sessionEnded = ref(false);
  /** The dialog to log in again is open. "Not now" closes it, and the session is still over. */
  const askingAgain = ref(false);
  /** Who is logged in instead of `user`, found out while the session was over. */
  const otherEmail = ref("");
  /** The server could not say who is logged in, which is not the same as logged out. */
  const unreachable = ref(false);
  let initPromise: Promise<void> | null = null;

  async function init(): Promise<void> {
    if (initialized.value) return;
    if (initPromise) return initPromise;

    initPromise = (async () => {
      try {
        user.value = await api.me().catch((err: unknown) => {
          if (isLoggedOut(err)) throw err;
          return api.me(); // once more: the database may have been asleep
        });
        initialized.value = true;
        unreachable.value = false;
      } catch (err) {
        initialized.value = isLoggedOut(err);
        unreachable.value = !isLoggedOut(err);
      } finally {
        initPromise = null;
      }
    })();

    return initPromise;
  }

  async function login(input: LoginInput): Promise<User> {
    const loggedIn = await api.login(input);
    resume(loggedIn);
    initialized.value = true;
    return loggedIn;
  }

  async function signup(input: SignupInput): Promise<User> {
    const created = await api.signup(input);
    user.value = created;
    initialized.value = true;
    return created;
  }

  async function verifyEmail(token: string): Promise<void> {
    user.value = await api.verifyEmail(token);
  }

  async function logout(): Promise<void> {
    try {
      await api.logout();
    } catch (err) {
      // Already logged out is fine; anything else means the session is still open, so the caller must say so.
      if (!isLoggedOut(err)) throw err;
    }
    clearSession();
  }

  function clearSession(): void {
    user.value = null;
    initialized.value = true;
    sessionEnded.value = false;
    askingAgain.value = false;
  }

  function resume(as: User): void {
    user.value = as;
    sessionEnded.value = false;
    askingAgain.value = false;
  }

  /** The page keeps its unsaved text and `user`; the dialog asks to log in again. */
  function endSession(): void {
    sessionEnded.value = true;
    otherEmail.value = "";
    askingAgain.value = true;
  }

  /** After the session ended: is the same user logged in again, for example in another tab? */
  async function resumeIfSameUser(): Promise<boolean> {
    const expected = user.value;
    if (!sessionEnded.value || !expected) return true;
    const now = await api.me().catch(() => null);
    if (!sessionEnded.value || user.value !== expected) return !sessionEnded.value; // logged in with the password meanwhile
    otherEmail.value = now && now.id !== expected.id ? now.email : "";
    if (now?.id !== expected.id) return false;
    resume(now);
    return true;
  }

  async function resumeOrAsk(): Promise<boolean> {
    const same = await resumeIfSameUser();
    if (!same) askingAgain.value = true;
    return same;
  }

  /** The page with the unsaved text is left: the next one asks the server who is logged in. */
  function forget(): void {
    clearSession();
    initialized.value = false;
  }

  return {
    user,
    initialized,
    sessionEnded,
    askingAgain,
    otherEmail,
    unreachable,
    init,
    login,
    signup,
    verifyEmail,
    logout,
    clearSession,
    endSession,
    resumeIfSameUser,
    resumeOrAsk,
    forget,
  };
});
