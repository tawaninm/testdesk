<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { api, ApiError, type BugInput } from "../api/client.ts";
import BugFields from "../bugs/BugFields.vue";
import {
  diffBugPatch,
  emptyBugForm,
  mapServerBugFieldErrors,
  prefillFromRunCase,
  serializeBugForm,
  UUID_RE,
  validateBugForm,
  type BugFieldErrors,
  type BugFieldName,
  type BugFormValues,
} from "../bugs/bugs.ts";
import { useUnsavedGuard } from "../bugs/useUnsavedGuard.ts";
import AppDialog from "../components/AppDialog.vue";
import { focusFirstInvalid } from "../components/focus-first-invalid.ts";
import PageHeader from "../components/PageHeader.vue";
import { useProjectsStore } from "../stores/projects.ts";
import { useToastStore } from "../stores/toast.ts";

interface LinkedCaseInfo {
  title: string;
  href: string;
}

const route = useRoute();
const router = useRouter();
const projectsStore = useProjectsStore();
const toast = useToastStore();

const projectId = computed(() => {
  if (projectsStore.currentProject?.id) return projectsStore.currentProject.id;
  return typeof route.params.projectId === "string" ? route.params.projectId : "";
});

const bugsListPath = computed(
  () => `/projects/${encodeURIComponent(projectId.value)}/bugs`,
);

const queryRunId = computed(() =>
  typeof route.query.run === "string" ? route.query.run.trim() : "",
);
const queryRunCaseId = computed(() =>
  typeof route.query.runCase === "string" ? route.query.runCase.trim() : "",
);

const formValues = ref<BugFormValues>(emptyBugForm());
const baselineValues = ref<BugFormValues>(emptyBugForm());
const touchedFields = new Set<BugFieldName>();

const fieldErrors = ref<BugFieldErrors>({});
const formAlert = ref("");
const alertRef = ref<HTMLElement | null>(null);

const loadingPrefill = ref(false);
const prefillNotice = ref("");
const linkedCase = ref<LinkedCaseInfo | null>(null);
const linkedRunCaseId = ref<string | null>(null);

const submitting = ref(false);
let submitInFlight = false;
let left = false;
let formToken = 0;
let prefillToken = 0;
let prefillPromise: Promise<void> = Promise.resolve();
let idempotencyKey = crypto.randomUUID();

const isDirty = computed(
  () => serializeBugForm(formValues.value) !== serializeBugForm(baselineValues.value),
);

const {
  discardDialogOpen,
  keepEditingRef,
  focusKeepEditing,
  handleKeepEditing,
  handleConfirmDiscard,
  allowNextNavigation,
  resetAllowLeave,
} = useUnsavedGuard({
  isDirty,
  onDiscard: () => {
    baselineValues.value = { ...formValues.value };
  },
  isSameTarget: (to, from) =>
    to.name === from.name &&
    to.params.projectId === from.params.projectId &&
    to.query.run === from.query.run &&
    to.query.runCase === from.query.runCase,
});

function handleFieldTouch(field: BugFieldName): void {
  touchedFields.add(field);
  if (fieldErrors.value[field]) {
    const next = { ...fieldErrors.value };
    delete next[field];
    fieldErrors.value = next;
  }
}

async function announceAlert(message: string): Promise<void> {
  if (formAlert.value === message) {
    formAlert.value = "";
    await nextTick();
    if (left) return;
  }
  formAlert.value = message;
  await nextTick();
  if (!left) {
    alertRef.value?.scrollIntoView({ block: "nearest" });
  }
}

function resetFormForContext(): void {
  formToken += 1;
  idempotencyKey = crypto.randomUUID();
  formValues.value = emptyBugForm();
  baselineValues.value = emptyBugForm();
  touchedFields.clear();
  fieldErrors.value = {};
  formAlert.value = "";
  prefillNotice.value = "";
  linkedCase.value = null;
  linkedRunCaseId.value = null;
  submitting.value = false;
  submitInFlight = false;
  resetAllowLeave();
}

async function loadPrefill(): Promise<void> {
  const pid = projectId.value;
  if (!pid) return;

  const token = ++prefillToken;
  const runId = queryRunId.value;
  const runCaseId = queryRunCaseId.value;

  prefillNotice.value = "";
  linkedCase.value = null;
  linkedRunCaseId.value = null;

  if (!runId && !runCaseId) {
    loadingPrefill.value = false;
    return;
  }

  if (!UUID_RE.test(runId) || !UUID_RE.test(runCaseId)) {
    prefillNotice.value =
      "The linked run or test case was not found. You can still file a bug without a link.";
    loadingPrefill.value = false;
    return;
  }

  loadingPrefill.value = true;
  try {
    const run = await api.getRun(pid, runId);
    if (token !== prefillToken || left || projectId.value !== pid) return;

    const rc = run.cases.find((item) => item.id === runCaseId);
    if (!rc) {
      prefillNotice.value =
        "The linked test case was not found in that run. You can still file a bug without a link.";
      return;
    }

    linkedCase.value = {
      title: rc.title,
      href: `/projects/${encodeURIComponent(pid)}/runs/${encodeURIComponent(run.id)}?case=${encodeURIComponent(rc.id)}`,
    };
    linkedRunCaseId.value = rc.id;

    const prefilled = prefillFromRunCase(rc);
    const nextForm = { ...formValues.value };
    const nextBase = { ...baselineValues.value };
    const textFields = ["title", "stepsToReproduce", "expected", "actual"] as const;
    for (const key of textFields) {
      if (!touchedFields.has(key)) {
        nextForm[key] = prefilled[key];
        nextBase[key] = prefilled[key];
      }
    }
    formValues.value = nextForm;
    baselineValues.value = nextBase;
  } catch (err) {
    if (token !== prefillToken || left || projectId.value !== pid) return;
    if (err instanceof ApiError && err.status === 401) return;
    prefillNotice.value =
      err instanceof ApiError && err.status === 404
        ? "The linked run was not found. You can still file a bug without a link."
        : "Could not load the linked run. You can still file a bug without a link.";
  } finally {
    if (token === prefillToken && !left) {
      loadingPrefill.value = false;
    }
  }
}

watch(
  [projectId, queryRunId, queryRunCaseId],
  ([nextPid, nextRun, nextCase], prev) => {
    if (prev && (nextPid !== prev[0] || nextRun !== prev[1] || nextCase !== prev[2])) {
      resetFormForContext();
    }
    prefillPromise = loadPrefill();
  },
  { immediate: true },
);

async function handleSubmit(event: Event): Promise<void> {
  if (submitInFlight || !projectId.value) return;
  const form = event.currentTarget;
  const pid = projectId.value;
  const token = formToken;

  submitInFlight = true;
  submitting.value = true;
  formAlert.value = "";

  try {
    const hadToWait = loadingPrefill.value;
    await prefillPromise;
    if (left || token !== formToken || projectId.value !== pid) return;
    if (hadToWait && prefillNotice.value) {
      void announceAlert("The linked test case could not be loaded. Check the form, then create the bug.");
      return;
    }

    const { valid, errors, cleaned } = validateBugForm(formValues.value);
    if (!valid) {
      fieldErrors.value = errors;
      await focusFirstInvalid(form);
      return;
    }
    fieldErrors.value = {};

    const payload: BugInput = {
      ...cleaned,
      ...(linkedRunCaseId.value ? { runCaseId: linkedRunCaseId.value } : {}),
    };

    const bug = await api.createBug(pid, payload, idempotencyKey);
    if (left || token !== formToken || projectId.value !== pid) {
      toast.announce("Bug created");
      return;
    }

    // The API can have older text: from an earlier attempt whose answer was lost, or because
    // the fields stay open during the request. Save what the form says now before moving on.
    const now = validateBugForm(formValues.value);
    const patch = diffBugPatch(now.valid ? now.cleaned : cleaned, bug);
    if (patch) {
      await api.updateBug(pid, bug.id, patch);
    }
    toast.announce("Bug created");
    if (left || token !== formToken || projectId.value !== pid) return;

    baselineValues.value = { ...formValues.value };
    allowNextNavigation();
    await router.replace({
      name: "project-bug-detail",
      params: { projectId: pid, bugId: bug.id },
    });
  } catch (err) {
    if (left || token !== formToken || projectId.value !== pid) return;
    if (err instanceof ApiError) {
      if (err.status === 401) return;
      if (err.status === 409 && err.code === "not_failed") {
        void announceAlert("This result is no longer failed");
        return;
      }
      if (err.status === 400 && Object.keys(err.fields).length > 0) {
        const { errors, mapped } = mapServerBugFieldErrors(err.fields);
        if (mapped) {
          fieldErrors.value = errors;
          void focusFirstInvalid(form);
          return;
        }
        if (err.fields.runCaseId) {
          void announceAlert("The linked test case is no longer available. Please try again.");
          return;
        }
      }
    }
    void announceAlert("Could not create bug. Please try again.");
  } finally {
    if (token === formToken && !left) {
      submitInFlight = false;
      submitting.value = false;
    }
  }
}

function handleCancel(): void {
  void router.push(bugsListPath.value);
}

onBeforeUnmount(() => {
  left = true;
});
</script>

<template>
  <PageHeader title="New bug" />

  <div class="page-body">
    <form novalidate class="bug-form" @submit.prevent="handleSubmit">
      <p v-if="loadingPrefill" class="muted stop-line" data-stop role="status" aria-busy="true">
        Loading linked test case…
      </p>

      <p v-else-if="linkedCase" class="linked-case stop-line" data-stop>
        <span class="muted">From case: </span>
        <RouterLink :to="linkedCase.href" class="linked-case-link wrap-anywhere">
          {{ linkedCase.title }}
        </RouterLink>
      </p>

      <p v-else-if="prefillNotice" class="notice-banner stop-line" data-stop role="status">
        {{ prefillNotice }}
      </p>

      <BugFields
        v-model="formValues"
        :errors="fieldErrors"
        id-prefix="new-bug"
        @touch="handleFieldTouch"
      />

      <div ref="alertRef" class="alert-region" aria-live="polite" aria-atomic="true">
        <p v-if="formAlert" class="alert plate">{{ formAlert }}</p>
      </div>

      <div class="form-actions">
        <button type="submit" class="btn btn-primary" :disabled="submitting">
          {{ submitting ? "Creating bug" : "Create bug" }}
        </button>
        <button type="button" class="btn" :disabled="submitting" @click="handleCancel">
          Cancel
        </button>
      </div>
    </form>

    <AppDialog
      :open="discardDialogOpen"
      title="Discard your bug report?"
      @opened="focusKeepEditing"
      @close="handleKeepEditing"
    >
      <div class="dialog-content">
        <p>You have unsaved text in this bug report. Leaving now will discard it.</p>
        <div class="dialog-actions">
          <button
            ref="keepEditingRef"
            type="button"
            class="btn btn-primary"
            @click="handleKeepEditing"
          >
            Keep editing
          </button>
          <button type="button" class="btn" @click="handleConfirmDiscard">
            Discard
          </button>
        </div>
      </div>
    </AppDialog>
  </div>
</template>

<style scoped>
.bug-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  max-width: 800px;
}

.linked-case {
  font-size: var(--font-size-md);
}

.linked-case-link {
  font-weight: var(--font-weight-bold);
}

.notice-banner {
  padding: var(--space-3) var(--space-4);
  border-left: 4px solid var(--color-text);
  background-color: var(--color-surface-muted);
  font-weight: var(--font-weight-medium);
}

.bug-form .alert-region:not(:has(p)) {
  margin-bottom: calc(-1 * var(--space-5));
}

.form-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  padding-top: var(--space-4);
  border-top: 2px solid var(--color-text);
}

@media (width < 768px) {
  .form-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
  }
}
</style>
