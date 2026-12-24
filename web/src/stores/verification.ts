import { defineStore } from "pinia";
import { ref } from "vue";
import type { RouteLocationNormalized, RouteLocationRaw } from "vue-router";

/** The token of a mail link, in memory only: it survives a login with a password, but not a reload. */
export const useVerificationStore = defineStore("verification", () => {
  const token = ref("");

  /** Takes the token out of `/verify-email#token=...`. Returns the address without it, or nothing when there is none. */
  function take(to: RouteLocationNormalized): RouteLocationRaw | undefined {
    if (to.name !== "verify-email" || !to.hash) return undefined;
    token.value = new URLSearchParams(to.hash.slice(1)).get("token") ?? "";
    return { name: "verify-email", replace: true, force: true };
  }

  return { token, take };
});
