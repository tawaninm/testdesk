<script setup lang="ts">
import { ref } from "vue";
import { useRouter } from "vue-router";
import { ApiError, formatRateLimitMessage, isTransientError } from "../api/client.ts";
import BrandMark from "../components/BrandMark.vue";
import { focusFirstInvalid } from "../components/focus-first-invalid.ts";
import FormField from "../components/FormField.vue";
import SampleRun from "../run/SampleRun.vue";
import { useAuthStore } from "../stores/auth.ts";

type AuthMode = "login" | "signup";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const auth = useAuthStore();
const router = useRouter();

const mode = ref<AuthMode>("login");
const loginTabRef = ref<HTMLButtonElement | null>(null);
const signupTabRef = ref<HTMLButtonElement | null>(null);

const loginEmail = ref("");
const loginPassword = ref("");
const loginFieldErrors = ref<{ email?: string; password?: string }>({});

const signupName = ref("");
const signupEmail = ref("");
const signupPassword = ref("");
const signupFieldErrors = ref<{ displayName?: string; email?: string; password?: string }>({});

const formAlert = ref("");
const submitting = ref(false);
let inFlight = false;

function setMode(next: AuthMode, focusTab = false): void {
  if (mode.value !== next) {
    mode.value = next;
    formAlert.value = "";
    loginFieldErrors.value = {};
    signupFieldErrors.value = {};
    document.title = next === "login" ? "Log in | testdesk" : "Sign up | testdesk";
  }
  if (focusTab) {
    (next === "login" ? loginTabRef.value : signupTabRef.value)?.focus();
  }
}

function handleTabKeydown(event: KeyboardEvent): void {
  if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
    event.preventDefault();
    setMode(mode.value === "login" ? "signup" : "login", true);
  } else if (event.key === "Home") {
    event.preventDefault();
    setMode("login", true);
  } else if (event.key === "End") {
    event.preventDefault();
    setMode("signup", true);
  }
}

function validateEmail(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return "Email is required";
  if (trimmed.length > 254) return "Email must be at most 254 characters";
  if (!EMAIL_RE.test(trimmed)) return "Enter a valid email address";
  return undefined;
}

async function handleLogin(event: Event): Promise<void> {
  if (inFlight) return;
  const form = event.currentTarget;
  formAlert.value = "";
  const errors: { email?: string; password?: string } = {};

  const emailErr = validateEmail(loginEmail.value);
  if (emailErr) errors.email = emailErr;

  if (!loginPassword.value) {
    errors.password = "Password is required";
  } else if (loginPassword.value.length > 128) {
    errors.password = "Password must be at most 128 characters";
  }

  loginFieldErrors.value = errors;
  if (Object.keys(errors).length > 0) return focusFirstInvalid(form);

  inFlight = true;
  submitting.value = true;
  try {
    await auth.login({
      email: loginEmail.value.trim(),
      password: loginPassword.value,
    });
    await router.push({ name: "projects" });
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 401) {
        formAlert.value = "Email or password is wrong";
      } else if (err.status === 429) {
        formAlert.value = formatRateLimitMessage(err.retryAfter);
      } else if (err.status === 400 && Object.keys(err.fields).length > 0) {
        loginFieldErrors.value = {
          email: err.fields.email,
          password: err.fields.password,
        };
      } else if (isTransientError(err)) {
        formAlert.value = "Service is temporarily unavailable. Please try again.";
      } else {
        formAlert.value = "Could not log in. Please try again.";
      }
    } else {
      formAlert.value = "Something went wrong. Please try again.";
    }
  } finally {
    inFlight = false;
    submitting.value = false;
    void focusFirstInvalid(form);
  }
}

async function handleSignup(event: Event): Promise<void> {
  if (inFlight) return;
  const form = event.currentTarget;
  formAlert.value = "";
  const errors: { displayName?: string; email?: string; password?: string } = {};

  const name = signupName.value.trim();
  if (!name) {
    errors.displayName = "Display name is required";
  } else if (name.length > 80) {
    errors.displayName = "Display name must be at most 80 characters";
  }

  const emailErr = validateEmail(signupEmail.value);
  if (emailErr) errors.email = emailErr;

  if (!signupPassword.value) {
    errors.password = "Password is required";
  } else if (signupPassword.value.length < 10) {
    errors.password = "Password must be at least 10 characters";
  } else if (signupPassword.value.length > 128) {
    errors.password = "Password must be at most 128 characters";
  }

  signupFieldErrors.value = errors;
  if (Object.keys(errors).length > 0) return focusFirstInvalid(form);

  inFlight = true;
  submitting.value = true;
  try {
    await auth.signup({
      displayName: name,
      email: signupEmail.value.trim(),
      password: signupPassword.value,
    });
    await router.push({ name: "projects" });
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 409 && err.code === "email_taken") {
        signupFieldErrors.value = {
          email: "An account with this email already exists",
        };
      } else if (err.status === 429) {
        formAlert.value = formatRateLimitMessage(err.retryAfter);
      } else if (err.status === 400 && Object.keys(err.fields).length > 0) {
        signupFieldErrors.value = {
          displayName: err.fields.displayName,
          email: err.fields.email,
          password: err.fields.password,
        };
      } else if (isTransientError(err)) {
        formAlert.value = "Service is temporarily unavailable. Please try again.";
      } else {
        formAlert.value = "Could not create account. Please try again.";
      }
    } else {
      formAlert.value = "Something went wrong. Please try again.";
    }
  } finally {
    inFlight = false;
    submitting.value = false;
    void focusFirstInvalid(form);
  }
}
</script>

<template>
  <main class="auth-page">
    <div class="auth-brand on-band"><BrandMark /></div>
    <section class="auth-card" aria-labelledby="auth-title">
      <div class="auth-header">
        <h1 id="auth-title">Write test cases, run them, report what broke</h1>
        <p class="muted">A test desk for small QA teams.</p>
      </div>

      <div class="tab-list" role="tablist" aria-label="Account access">
        <button
          id="tab-login"
          ref="loginTabRef"
          type="button"
          role="tab"
          class="tab-btn"
          aria-controls="panel-login"
          :aria-selected="mode === 'login' ? 'true' : 'false'"
          :tabindex="mode === 'login' ? 0 : -1"
          @click="setMode('login')"
          @keydown="handleTabKeydown"
        >
          Log in
        </button>
        <button
          id="tab-signup"
          ref="signupTabRef"
          type="button"
          role="tab"
          class="tab-btn"
          aria-controls="panel-signup"
          :aria-selected="mode === 'signup' ? 'true' : 'false'"
          :tabindex="mode === 'signup' ? 0 : -1"
          @click="setMode('signup')"
          @keydown="handleTabKeydown"
        >
          Sign up
        </button>
      </div>

      <div class="form-alert-region" aria-live="polite" aria-atomic="true">
        <p v-if="formAlert" class="form-alert">{{ formAlert }}</p>
      </div>

      <div
        id="panel-login"
        role="tabpanel"
        aria-labelledby="tab-login"
        :hidden="mode !== 'login'"
      >
        <form novalidate class="auth-form" @submit.prevent="handleLogin">
          <FormField id="login-email" label="Email" :error="loginFieldErrors.email">
            <template #default="{ inputId, describedBy, invalid }">
              <input
                :id="inputId"
                v-model="loginEmail"
                type="email"
                autocomplete="email"
                class="input"
                :aria-invalid="invalid ? 'true' : undefined"
                :aria-describedby="describedBy"
                @input="loginFieldErrors.email = undefined"
              />
            </template>
          </FormField>

          <FormField id="login-password" label="Password" :error="loginFieldErrors.password">
            <template #default="{ inputId, describedBy, invalid }">
              <input
                :id="inputId"
                v-model="loginPassword"
                type="password"
                autocomplete="current-password"
                class="input"
                :aria-invalid="invalid ? 'true' : undefined"
                :aria-describedby="describedBy"
                @input="loginFieldErrors.password = undefined"
              />
            </template>
          </FormField>

          <button type="submit" class="btn btn-primary auth-submit" :disabled="submitting">
            {{ submitting && mode === "login" ? "Logging in" : "Log in" }}
          </button>
        </form>
      </div>

      <div
        id="panel-signup"
        role="tabpanel"
        aria-labelledby="tab-signup"
        :hidden="mode !== 'signup'"
      >
        <form novalidate class="auth-form" @submit.prevent="handleSignup">
          <FormField
            id="signup-display-name"
            label="Display name"
            :error="signupFieldErrors.displayName"
          >
            <template #default="{ inputId, describedBy, invalid }">
              <input
                :id="inputId"
                v-model="signupName"
                type="text"
                autocomplete="name"
                class="input"
                :aria-invalid="invalid ? 'true' : undefined"
                :aria-describedby="describedBy"
                @input="signupFieldErrors.displayName = undefined"
              />
            </template>
          </FormField>

          <FormField id="signup-email" label="Email" :error="signupFieldErrors.email">
            <template #default="{ inputId, describedBy, invalid }">
              <input
                :id="inputId"
                v-model="signupEmail"
                type="email"
                autocomplete="email"
                class="input"
                :aria-invalid="invalid ? 'true' : undefined"
                :aria-describedby="describedBy"
                @input="signupFieldErrors.email = undefined"
              />
            </template>
          </FormField>

          <FormField
            id="signup-password"
            label="Password"
            hint="At least 10 characters"
            :error="signupFieldErrors.password"
          >
            <template #default="{ inputId, describedBy, invalid }">
              <input
                :id="inputId"
                v-model="signupPassword"
                type="password"
                autocomplete="new-password"
                class="input"
                :aria-invalid="invalid ? 'true' : undefined"
                :aria-describedby="describedBy"
                @input="signupFieldErrors.password = undefined"
              />
            </template>
          </FormField>

          <button type="submit" class="btn btn-primary auth-submit" :disabled="submitting">
            {{ submitting && mode === "signup" ? "Signing up" : "Sign up" }}
          </button>
        </form>
      </div>
    </section>
    <SampleRun class="auth-sample" />
  </main>
</template>

<style scoped>
.auth-page {
  min-height: 100vh;
  display: grid;
  grid-template-rows: auto auto 1fr;
  background-color: var(--color-surface);
}

.auth-brand {
  padding: var(--space-4) var(--page-gutter);
}

.auth-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  padding: var(--space-8) var(--page-gutter) var(--space-10);
}

.auth-sample {
  padding: var(--space-8) var(--page-gutter) var(--space-10);
}

/* Form on the left, the sample run beside it; the band runs along the top and down the right */
@media (min-width: 1024px) {
  .auth-page {
    grid-template: auto 1fr / minmax(400px, 2fr) 3fr;
  }

  .auth-brand { grid-column: 1 / -1; }

  .auth-card,
  .auth-sample {
    padding: var(--space-10) clamp(var(--space-8), 5vw, calc(var(--space-10) * 2));
  }

  .auth-card > *,
  .auth-sample > :deep(*) { max-width: 720px; }
}

.auth-header {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.tab-list {
  display: grid;
  grid-template-columns: 1fr 1fr;
  border-bottom: 1px solid var(--color-border);
  gap: var(--space-2);
}

.tab-btn {
  min-height: var(--control-height-md);
  padding: 0 var(--space-3);
  border: 0;
  border-bottom: calc(var(--space-1) / 2) solid transparent;
  background: transparent;
  color: var(--color-text-muted);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.tab-btn:hover {
  color: var(--color-text);
}

.tab-btn[aria-selected="true"] {
  border-bottom-color: var(--color-accent);
  color: var(--color-accent);
  font-weight: var(--font-weight-semibold);
}

/* Always in the page so messages are announced; takes no room while empty */
.form-alert-region:not(:has(p)) {
  margin-bottom: calc(-1 * var(--space-5));
}

.form-alert {
  padding: var(--space-3);
  border: 1px solid var(--color-danger);
  border-radius: var(--radius-sm);
  background-color: var(--color-surface-muted);
  color: var(--color-danger);
  font-weight: var(--font-weight-medium);
  overflow-wrap: anywhere;
}

.auth-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.auth-submit {
  width: 100%;
}
</style>
