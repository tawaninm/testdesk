<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { RouterLink } from "vue-router";
import { api, ApiError, type ApiToken, type TokenScope } from "../api/client.ts";
import AppDialog from "../components/AppDialog.vue";
import AsyncState from "../components/AsyncState.vue";
import DataTable, { type DataTableColumn } from "../components/DataTable.vue";
import { focusFirstInvalid } from "../components/focus-first-invalid.ts";
import FormField from "../components/FormField.vue";
import { langOf } from "../components/lang.ts";
import { refocus } from "../components/refocus.ts";
import { useToastStore } from "../stores/toast.ts";
import { IconAdd, IconCancel, IconCopy, IconDelete, IconDone } from "../icons.ts";

const props = defineProps<{
  projectId: string;
}>();

const NAME_MAX = 80;
const SCOPES: readonly TokenScope[] = ["read", "write"];
const SCOPE_LABEL: Record<TokenScope, string> = {
  read: "Read",
  write: "Read and write",
};
const NEVER_USED = "Never";

const dateFormatter = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

function formatDate(iso: string): string {
  return dateFormatter.format(new Date(iso));
}

const toast = useToastStore();

const headingRef = ref<HTMLHeadingElement | null>(null);
const tokens = ref<ApiToken[]>([]);
const loading = ref(true);
const loadError = ref<string | null>(null);

const name = ref("");
const scope = ref<TokenScope>("read");
const nameError = ref<string | undefined>(undefined);
const creating = ref(false);

// The secret lives only here and is cleared on every close path and unmount.
const createdTokenValue = ref("");
const createdTokenScope = ref<TokenScope>("read");
const createdDialogOpen = computed(() => createdTokenValue.value !== "");
const createdInputRef = ref<HTMLInputElement | null>(null);
// Said inside the dialog: the page behind an open dialog is inert, so a toast there is not read out
const copied = ref(false);
const copyError = ref("");

const tokenToRevoke = ref<ApiToken | null>(null); // stays while the dialog closes, so its words do not change
const revokeDialogOpen = ref(false);
const revoking = ref(false);
const revokeError = ref("");
const revokeCancelRef = ref<HTMLButtonElement | null>(null);

let loadToken = 0;
let createInFlight = false;
let revokeInFlight = false;
let active = true;

const columns: DataTableColumn<ApiToken>[] = [
  { key: "name", label: "Name", value: (t) => t.name },
  { key: "scope", label: "May", narrow: true, value: (t) => SCOPE_LABEL[t.scope] },
  { key: "prefix", label: "Starts with", narrow: true, value: (t) => t.prefix },
  { key: "createdBy", label: "Made by", narrow: true, value: (t) => t.createdBy },
  { key: "lastUsedAt", label: "Last used", align: "right", narrow: true },
  { key: "actions", label: "", align: "right", narrow: true, bare: true },
];

async function fetchTokens(): Promise<void> {
  const id = props.projectId;
  if (!id) return;
  const reqToken = ++loadToken;
  loading.value = true;
  loadError.value = null;

  try {
    const list = await api.listTokens(id);
    if (!active || reqToken !== loadToken || props.projectId !== id) return;
    tokens.value = list;
  } catch (err) {
    if (!active || reqToken !== loadToken || props.projectId !== id) return;
    if (err instanceof ApiError && err.status === 401) return;
    loadError.value = "Could not load the tokens. Please try again.";
  } finally {
    if (active && reqToken === loadToken && props.projectId === id) {
      loading.value = false;
    }
  }
}

watch(
  () => props.projectId,
  () => {
    void fetchTokens();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  active = false;
  createdTokenValue.value = "";
});

function selectTokenInput(): void {
  const input = createdInputRef.value;
  if (!input) return;
  input.focus();
  input.select();
}

function closeCreatedDialog(): void {
  createdTokenValue.value = "";
  copied.value = false;
  copyError.value = "";
}

async function handleCopy(): Promise<void> {
  const value = createdTokenValue.value;
  if (!value) return;
  copied.value = false;
  copyError.value = "";
  try {
    await navigator.clipboard.writeText(value);
    if (!active || !createdDialogOpen.value) return;
    copied.value = true;
  } catch {
    if (!active || !createdDialogOpen.value) return;
    copyError.value = "Could not copy. Select it and copy it by hand.";
    await nextTick();
    if (!active || !createdDialogOpen.value) return;
    selectTokenInput();
  }
}

async function handleCreate(event: Event): Promise<void> {
  const id = props.projectId;
  if (createInFlight || !id) return;
  const form = event.currentTarget;
  const { submitter } = event as SubmitEvent;
  nameError.value = undefined;

  const trimmed = name.value.trim();
  if (!trimmed) {
    nameError.value = "Name is required";
    return focusFirstInvalid(form);
  }
  if (trimmed.length > NAME_MAX) {
    nameError.value = `Name must be at most ${NAME_MAX} characters`;
    return focusFirstInvalid(form);
  }

  createInFlight = true;
  creating.value = true;
  let openedDialog = false;
  try {
    const created = await api.createToken(id, { name: trimmed, scope: scope.value });
    if (!active || props.projectId !== id) return;
    const { token, ...item } = created;
    tokens.value = [item, ...tokens.value];
    name.value = "";
    scope.value = "read";
    // Restore focus to the submit button before the dialog captures previousFocus.
    creating.value = false;
    await nextTick();
    if (!active || props.projectId !== id) return;
    if (submitter instanceof HTMLElement && document.activeElement === document.body) {
      submitter.focus();
    }
    createdTokenScope.value = item.scope;
    copyError.value = "";
    createdTokenValue.value = token;
    openedDialog = true;
  } catch (err) {
    if (!active || props.projectId !== id) return;
    if (err instanceof ApiError) {
      if (err.status === 401) return;
      if (err.status === 400 && err.fields.name) {
        nameError.value = err.fields.name;
      } else {
        toast.announce("Could not create token. Please try again.", "error");
      }
    } else {
      toast.announce("Could not create token. Please try again.", "error");
    }
  } finally {
    createInFlight = false;
    creating.value = false;
    if (!openedDialog && active && props.projectId === id) {
      void focusFirstInvalid(form);
      void refocus(submitter);
    }
  }
}

function openRevokeDialog(token: ApiToken): void {
  tokenToRevoke.value = token;
  revokeError.value = "";
  revokeDialogOpen.value = true;
}

function closeRevokeDialog(): void {
  if (!revoking.value) revokeDialogOpen.value = false;
}

async function handleRevoke(): Promise<void> {
  const token = tokenToRevoke.value;
  const id = props.projectId;
  if (revokeInFlight || !id || !token) return;

  revokeInFlight = true;
  revoking.value = true;
  revokeError.value = "";
  try {
    await api.revokeToken(id, token.id).catch((err: unknown) => {
      if (!(err instanceof ApiError && err.status === 404)) throw err; // gone already
    });
    if (!active || props.projectId !== id) return;
    revokeDialogOpen.value = false;
    tokens.value = tokens.value.filter((t) => t.id !== token.id);
    toast.announce(`Revoked ${token.name}`);
    await nextTick();
    if (!active || props.projectId !== id) return;
    headingRef.value?.focus(); // the button that had focus is gone with its row
  } catch (err) {
    if (!active || props.projectId !== id) return;
    if (err instanceof ApiError && err.status === 401) return;
    revokeError.value = "Could not revoke token. Please try again.";
  } finally {
    revokeInFlight = false;
    revoking.value = false;
  }
}
</script>

<template>
  <section class="api-tokens" aria-labelledby="api-tokens-heading">
    <div class="api-tokens-header">
      <h2 id="api-tokens-heading" ref="headingRef" tabindex="-1" class="stop-line" data-stop>
        API tokens
      </h2>
      <p class="api-tokens-intro muted">
        A program or an AI assistant with a token can use this project without your password.
        <RouterLink to="/docs#api-tokens">How to use one</RouterLink>
      </p>
    </div>

    <form novalidate class="create-token-form" @submit.prevent="handleCreate">
      <div class="token-name-field">
        <FormField id="token-name" label="Token name" :error="nameError">
          <template #default="{ inputId, describedBy, invalid }">
            <input
              :id="inputId"
              v-model="name"
              :lang="langOf(name)"
              type="text"
              autocomplete="off"
              class="input"
              :aria-invalid="invalid ? 'true' : undefined"
              :aria-describedby="describedBy"
              @input="nameError = undefined"
            />
          </template>
        </FormField>
      </div>

      <fieldset class="scope-fieldset">
        <legend class="scope-legend">What it may do</legend>
        <div class="scope-options">
          <label v-for="option in SCOPES" :key="option" class="radio-option">
            <input
              v-model="scope"
              type="radio"
              name="token-scope"
              :value="option"
              class="radio-input"
            />
            <span>{{ SCOPE_LABEL[option] }}</span>
          </label>
        </div>
      </fieldset>

      <div class="create-token-action">
        <button type="submit" class="btn btn-primary" :disabled="creating">
          <IconAdd />{{ creating ? "Creating" : "Create token" }}
        </button>
      </div>
    </form>

    <AsyncState
      :loading="loading"
      :error="loadError"
      :empty="tokens.length === 0"
      empty-title="No tokens yet"
      @retry="fetchTokens"
    >
      <DataTable
        :columns="columns"
        :rows="tokens"
        :row-key="(t) => t.id"
        caption="API tokens"
      >
        <template #header-actions><span class="sr-only">Actions</span></template>
        <template #cell-name="{ row }">
          <b class="token-name">{{ row.name }}</b>
        </template>
        <template #cell-prefix="{ row }">
          <code class="token-prefix id">{{ row.prefix }}</code>
        </template>
        <template #cell-createdBy="{ row }">
          <span class="made-by">{{ row.createdBy }}</span>
        </template>
        <template #cell-lastUsedAt="{ row }">
          <time v-if="row.lastUsedAt" :datetime="row.lastUsedAt" class="date">{{ formatDate(row.lastUsedAt) }}</time>
          <span v-else class="muted">{{ NEVER_USED }}</span>
        </template>
        <template #cell-actions="{ row }">
          <button
            type="button"
            class="btn btn-sm"
            @click="openRevokeDialog(row)"
          >
            <IconDelete />Revoke <span class="sr-only" :lang="langOf(row.name)">{{ row.name }}</span>
          </button>
        </template>
      </DataTable>
    </AsyncState>

    <AppDialog
      :open="createdDialogOpen"
      title="Copy the token now"
      @opened="selectTokenInput"
      @close="closeCreatedDialog"
    >
      <div class="dialog-content">
        <p>
          It is shown this once. Whoever has it can
          {{ createdTokenScope === "write" ? "read and change" : "read" }} this project.
        </p>
        <FormField id="created-token-value" label="Token">
          <template #default="{ inputId }">
            <input
              :id="inputId"
              ref="createdInputRef"
              :value="createdTokenValue"
              type="text"
              readonly
              autocomplete="off"
              spellcheck="false"
              class="input token-value"
            />
          </template>
        </FormField>
        <div class="alert-region" aria-live="polite" aria-atomic="true">
          <p v-if="copyError" class="alert plate">{{ copyError }}</p>
          <p v-else-if="copied">Copied</p>
        </div>
        <div class="dialog-actions">
          <button type="button" class="btn btn-primary" @click="handleCopy">
            <IconCopy />Copy
          </button>
          <button type="button" class="btn" @click="closeCreatedDialog">
            <IconDone />Done
          </button>
        </div>
      </div>
    </AppDialog>

    <AppDialog
      :open="revokeDialogOpen"
      title="Revoke token?"
      @opened="revokeCancelRef?.focus()"
      @close="closeRevokeDialog"
    >
      <div class="dialog-content">
        <div class="alert-region" aria-live="polite" aria-atomic="true">
          <p v-if="revokeError" class="alert plate">{{ revokeError }}</p>
        </div>
        <p class="wrap-anywhere">
          Revoke <b :lang="langOf(tokenToRevoke?.name)">{{ tokenToRevoke?.name }}</b>?
          Programs that use it stop at once.
        </p>
        <div class="dialog-actions">
          <button ref="revokeCancelRef" type="button" class="btn" :disabled="revoking" @click="closeRevokeDialog">
            <IconCancel />Cancel
          </button>
          <button type="button" class="btn btn-primary" :disabled="revoking" @click="handleRevoke">
            <IconDelete />{{ revoking ? "Revoking" : "Revoke" }}
          </button>
        </div>
      </div>
    </AppDialog>
  </section>
</template>

<style scoped>
.api-tokens {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  margin-top: var(--space-6);
}

.api-tokens-header {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
}

.api-tokens-header h2 {
  font-size: var(--font-size-lg);
  line-height: var(--font-line-height-snug);
}

.api-tokens-intro {
  max-width: 68ch;
}

.create-token-form {
  display: grid;
  gap: var(--space-3);
}

.token-name-field {
  min-width: 0;
}

.scope-fieldset {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.scope-legend {
  margin-bottom: var(--space-1);
  padding: 0;
  font-weight: var(--font-weight-bold);
}

.scope-options {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-6);
}

.radio-option {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--control-height-sm);
  cursor: pointer;
}

.radio-input {
  width: 20px;
  height: 20px;
  margin: 0;
  cursor: pointer;
}

.create-token-action .btn {
  width: 100%;
}

.token-name {
  font-size: var(--font-size-lg);
  line-height: var(--font-line-height-snug);
}

.token-prefix,
.token-value {
  font-family: ui-monospace, Consolas, monospace;
}

.token-value {
  background-color: var(--color-surface-muted);
}

.made-by {
  display: inline-block;
  max-width: 14ch;
  overflow-wrap: anywhere;
}

.date {
  white-space: nowrap;
}

@media (width < 768px), (pointer: coarse) {
  .radio-option {
    min-height: var(--control-height-md);
  }
}

@media (min-width: 768px) {
  .create-token-form {
    justify-items: start;
  }

  .token-name-field {
    width: 100%;
    max-width: 440px;
  }

  .create-token-action .btn {
    width: auto;
  }
}

/* Six columns at tablet width need tighter gutters so the name column stays readable without sideways scroll */
@media (min-width: 768px) and (width < 1000px) {
  :deep(.data-table th:not(:last-child)),
  :deep(.data-table td:not(:last-child)) {
    padding-right: var(--space-4);
  }
}
</style>
