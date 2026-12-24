<script setup lang="ts">
// The page behind the link of the mail. The router took the token out of the address (stores/verification.ts); it is
// sent as soon as somebody is logged in, without a button.
import { nextTick, ref, watch } from "vue";
import { RouterLink } from "vue-router";
import { ApiError } from "../api/client.ts";
import { IconForward, IconLogIn, IconMail, IconRetry } from "../icons.ts";
import { useResend } from "../login/use-resend.ts";
import { useAuthStore } from "../stores/auth.ts";
import { useVerificationStore } from "../stores/verification.ts";

type State = "checking" | "confirmed" | "loggedOut" | "refused" | "noToken" | "error";

const HEADINGS: Record<State, string> = {
  checking: "Checking the link",
  confirmed: "Your email is verified",
  loggedOut: "Log in to verify your email",
  refused: "This link does not work any more",
  noToken: "Open the link in the mail again",
  error: "The link could not be checked",
};

const auth = useAuthStore();
const verification = useVerificationStore();
const { sending, resend } = useResend();

const state = ref<State>("checking");
const heading = ref<HTMLHeadingElement | null>(null);

async function outcome(token: string): Promise<State> {
  await auth.init();
  if (auth.unreachable) return "error";
  if (!token) return auth.user?.emailVerified ? "confirmed" : "noToken";
  if (!auth.user) return "loggedOut";
  try {
    await auth.verifyEmail(token);
    return "confirmed";
  } catch (err) {
    if (err instanceof ApiError && err.status === 400) return "refused";
    if (err instanceof ApiError && err.status === 401) {
      auth.clearSession();
      return "loggedOut";
    }
    return "error";
  }
}

async function check(): Promise<void> {
  const token = verification.token;
  state.value = "checking";
  const result = await outcome(token);
  if (token !== verification.token) return; // a second link was opened meanwhile, and is being checked
  state.value = result;
  await nextTick();
  heading.value?.focus();
}

// The token stays until the next link: a link that worked says so again after going back to this page
watch(() => verification.token, check, { immediate: true });
</script>

<template>
  <div class="verify">
    <header class="verify-header">
      <RouterLink to="/projects" class="wordmark">testdesk</RouterLink>
      <RouterLink to="/projects" class="btn btn-sm"><IconForward />Open the app</RouterLink>
    </header>
    <main class="verify-main">
      <div aria-live="polite">
        <h1 ref="heading" tabindex="-1">{{ HEADINGS[state] }}</h1>
        <p v-if="state === 'confirmed'" class="wrap-anywhere">Owners can now add {{ auth.user?.email }} to their projects.</p>
        <p v-else-if="state === 'loggedOut'">Log in with the account that asked for this mail.</p>
        <p v-else-if="state === 'refused'">It works once, for 30 minutes, and only for the account that asked for it.</p>
        <p v-else-if="state === 'noToken'">This page needs the link from the mail. The newest one is the safest choice.</p>
        <p v-else-if="state === 'error'">testdesk does not answer. Check your connection, then try again.</p>
      </div>
      <RouterLink v-if="state === 'confirmed'" to="/projects" class="btn btn-primary"><IconForward />Go to projects</RouterLink>
      <RouterLink v-else-if="state === 'loggedOut'" to="/login?next=/verify-email" class="btn btn-primary"><IconLogIn />Log in</RouterLink>
      <button v-else-if="state === 'refused'" type="button" class="btn btn-primary" :disabled="sending" @click="resend">
        <IconMail />Send a new link
      </button>
      <button v-else-if="state === 'error'" type="button" class="btn btn-primary" @click="check"><IconRetry />Retry</button>
    </main>
  </div>
</template>

<style scoped>
.verify-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  padding: var(--space-5) var(--page-gutter) 18px;
}

.verify-main {
  display: grid;
  justify-items: start;
  gap: var(--space-6);
  max-width: 640px;
  padding: var(--space-10) var(--page-gutter);
}

.verify-main p {
  margin-top: var(--space-3);
}
</style>
