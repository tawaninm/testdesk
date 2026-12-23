<script setup lang="ts">
// The session ended while there was unsaved text: log in again here, and the page is still as it was.
import { ref } from "vue";
import { DEMO_PASSWORD, DEMO_USERS } from "../../../shared/demo.ts";
import { ApiError, formatRateLimitMessage } from "../api/client.ts";
import AppDialog from "../components/AppDialog.vue";
import FormField from "../components/FormField.vue";
import { useAuthStore } from "../stores/auth.ts";
import { useToastStore } from "../stores/toast.ts";
import { IconCancel, IconLogIn } from "../icons.ts";

const auth = useAuthStore();
const toast = useToastStore();

const input = ref<HTMLInputElement | null>(null);
const password = ref("");
const error = ref<string | undefined>(undefined);
const sending = ref(false);

function start(): void {
  password.value = "";
  error.value = undefined;
  input.value?.focus();
}

async function logIn(): Promise<void> {
  if (sending.value || !auth.user) return;
  error.value = password.value ? undefined : "Password is required";
  if (error.value) return input.value?.focus();
  sending.value = true;
  try {
    await auth.login({ email: auth.user.email, password: password.value });
    toast.announce("Logged in. What you typed is not saved yet.");
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) error.value = "Password is wrong";
    else if (err instanceof ApiError && err.status === 429) error.value = formatRateLimitMessage(err.retryAfter);
    else error.value = "Could not log in. Please try again.";
    input.value?.focus();
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <AppDialog :open="auth.sessionEnded" title="Your session ended" @opened="start" @close="auth.sessionEnded = false">
    <form novalidate class="dialog-content" @submit.prevent="logIn">
      <p class="wrap-anywhere">What you typed is still here. Log in again as {{ auth.user?.email }} to save it.</p>
      <p v-if="DEMO_USERS.some((user) => user.email === auth.user?.email)">The password of the demo accounts is <b>{{ DEMO_PASSWORD }}</b>.</p>
      <FormField id="session-password" label="Password" :error="error">
        <template #default="{ inputId, describedBy, invalid }">
          <input
            :id="inputId"
            ref="input"
            v-model="password"
            type="password"
            autocomplete="current-password"
            class="input"
            :aria-invalid="invalid ? 'true' : undefined"
            :aria-describedby="describedBy"
            @input="error = undefined"
          />
        </template>
      </FormField>
      <div class="dialog-actions">
        <button type="button" class="btn" :disabled="sending" @click="auth.sessionEnded = false"><IconCancel />Not now</button>
        <button type="submit" class="btn btn-primary" :disabled="sending"><IconLogIn />{{ sending ? "Logging in" : "Log in" }}</button>
      </div>
    </form>
  </AppDialog>
</template>
