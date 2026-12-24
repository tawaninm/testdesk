<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { DEMO_PASSWORD, DEMO_USERS } from "../../../shared/demo.ts";
import { ApiError, formatRateLimitMessage, isTransientError, type LoginInput } from "../api/client.ts";
import { EMAIL_RE } from "../components/email.ts";
import { focusFirstInvalid } from "../components/focus-first-invalid.ts";
import FormField from "../components/FormField.vue";
import { oauthMessage } from "../login/oauth-message.ts";
import ProviderLinks from "../login/ProviderLinks.vue";
import { afterLogin } from "../router/return-path.ts";
import SampleRun from "../run/SampleRun.vue";
import { useAuthStore } from "../stores/auth.ts";
import { IconLogIn, IconSignUp } from "../icons.ts";

type AuthMode = "login" | "signup";


const auth = useAuthStore();
const route = useRoute();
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

const nextPath = computed(() => router.resolve(afterLogin(router, route.query.next)).fullPath);

onMounted(() => {
  if (!("oauth" in route.query)) return;
  const { oauth, ...rest } = route.query;
  formAlert.value = oauthMessage(Array.isArray(oauth) ? oauth[0] : oauth);
  void router.replace({ query: rest, hash: route.hash });
});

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

function handleLogin(event: Event): void {
  const form = event.currentTarget;
  const errors: { email?: string; password?: string } = {};

  const emailErr = validateEmail(loginEmail.value);
  if (emailErr) errors.email = emailErr;

  if (!loginPassword.value) {
    errors.password = "Password is required";
  } else if (loginPassword.value.length > 128) {
    errors.password = "Password must be at most 128 characters";
  }

  if (inFlight) return;
  formAlert.value = "";
  loginFieldErrors.value = errors;
  if (Object.keys(errors).length > 0) return void focusFirstInvalid(form);
  void logIn({ email: loginEmail.value.trim(), password: loginPassword.value }, form);
}

async function logIn(input: LoginInput, form: EventTarget | null): Promise<void> {
  if (inFlight) return;
  formAlert.value = "";
  inFlight = true;
  submitting.value = true;
  try {
    await auth.login(input);
    await router.push(afterLogin(router, route.query.next));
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
    await router.push(afterLogin(router, route.query.next));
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
  <main class="login">
    <section class="account" aria-labelledby="auth-title">
      <p class="wordmark">testdesk</p>
      <h1 id="auth-title">Write test cases, run them, report what broke.</h1>
      <p class="what">testdesk is a test case and bug tracker for small QA teams. <RouterLink to="/docs">Read the docs</RouterLink></p>

      <div class="tab-list" role="tablist" data-part="tabs" aria-label="Account access">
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

      <div class="alert-region" aria-live="polite" aria-atomic="true">
        <p v-if="formAlert" class="alert plate">{{ formAlert }}</p>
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
                data-part="email"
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
                data-part="password"
                autocomplete="current-password"
                class="input"
                :aria-invalid="invalid ? 'true' : undefined"
                :aria-describedby="describedBy"
                @input="loginFieldErrors.password = undefined"
              />
            </template>
          </FormField>

          <button type="submit" class="btn btn-primary auth-submit" data-part="send" :disabled="submitting">
            <IconLogIn />{{ submitting && mode === "login" ? "Logging in" : "Log in" }}
          </button>
        </form>

        <ProviderLinks class="providers" :next="nextPath" />

        <p class="other-tab">No account? <button type="button" class="in-text" @click="setMode('signup', true)">Sign up</button></p>

        <div class="demo">
          <p>Only looking? Open the sample projects without an account.</p>
          <div class="demo-buttons words-on-phone">
            <button
              v-for="user in DEMO_USERS"
              :key="user.email"
              type="button"
              class="btn btn-sm"
              :disabled="submitting"
              @click="logIn({ email: user.email, password: DEMO_PASSWORD }, null)"
            >
              <IconLogIn />Log in as {{ user.displayName.split(" ")[0] }}
            </button>
          </div>
          <p class="muted">
            {{ DEMO_USERS.map((user) => user.email).join(" or ") }}, password <span class="password">{{ DEMO_PASSWORD }}</span>
          </p>
        </div>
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
                data-part="email"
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
                data-part="password"
                autocomplete="new-password"
                class="input"
                :aria-invalid="invalid ? 'true' : undefined"
                :aria-describedby="describedBy"
                @input="signupFieldErrors.password = undefined"
              />
            </template>
          </FormField>

          <button type="submit" class="btn btn-primary auth-submit" data-part="send" :disabled="submitting">
            <IconSignUp />{{ submitting && mode === "signup" ? "Signing up" : "Sign up" }}
          </button>
        </form>

        <ProviderLinks class="providers" :next="nextPath" />

        <p class="other-tab">Have an account? <button type="button" class="in-text" @click="setMode('login', true)">Log in</button></p>
      </div>
    </section>
    <SampleRun class="sample" />
  </main>
</template>

<style scoped>
/* Three columns: the form, the line with its stops, the case. The line itself is drawn by SampleRun, on this stage. */
.login {
  --line-width: var(--line-width-login);
  position: relative;
  display: grid;
  grid-template-columns: 330px 256px minmax(0, 1fr);
  min-height: 100dvh;
  padding: var(--space-10) var(--space-12) 0;
}

.account {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding-bottom: 200px; /* the line turns under the form */
}

.sample {
  grid-column: 3;
  padding-bottom: 170px; /* and runs under the case */
}

h1 {
  margin: 18px 0 var(--space-2);
  font-size: 1.75rem;
}

.what {
  margin: 0 0 var(--space-3);
}

.tab-list {
  display: flex;
  gap: var(--space-6);
}

.tab-btn {
  min-height: var(--control-height-sm);
  padding: 0;
  border: 0;
  border-bottom: 4px solid transparent;
  background: none;
  color: var(--color-text-muted);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
  cursor: pointer;
}

.tab-btn:hover {
  color: var(--color-text);
}

.tab-btn[aria-selected="true"] {
  border-color: var(--color-text);
  color: var(--color-text);
}

.auth-form {
  display: flex;
  flex-direction: column;
  gap: 28px;
  margin-top: var(--space-2);
}

.auth-submit {
  width: 100%;
}

.providers {
  margin-top: var(--space-3);
}

.other-tab {
  margin-top: var(--space-4);
}

/* A button that reads as a link in its sentence: it changes the tab and leads to no other page */
.in-text {
  min-height: 24px;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-weight: var(--font-weight-bold);
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 4px;
  cursor: pointer;
}

.demo {
  display: grid;
  gap: var(--space-2);
  margin-top: var(--space-6);
  font-size: var(--font-size-sm);
}

.demo .password {
  white-space: nowrap;
}

.demo-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

/* One column, with the line down the right edge */
@media (width <= 1100px) {
  .login {
    --line-width: 18px;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    max-width: 640px;
    margin: 0 auto;
    padding: 22px 72px 0 var(--space-4);
  }

  .account {
    padding-bottom: 0;
  }

  .sample {
    grid-column: 1;
    padding: 64px 0 var(--space-10);
  }

  /* The result buttons close the line, so they reach across it */
  .sample :deep(.sign) {
    position: relative;
    z-index: 1;
    margin-right: -56px;
  }

  h1 {
    margin-top: 6px;
  }
}
</style>
