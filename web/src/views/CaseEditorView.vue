<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  onBeforeRouteLeave,
  onBeforeRouteUpdate,
  RouterLink,
  useRoute,
  useRouter,
} from "vue-router";
import {
  api,
  ApiError,
  type Priority,
  type Step,
  type TestCase,
} from "../api/client.ts";
import AppDialog from "../components/AppDialog.vue";
import AsyncState from "../components/AsyncState.vue";
import { focusFirstInvalid } from "../components/focus-first-invalid.ts";
import FormField from "../components/FormField.vue";
import PageHeader from "../components/PageHeader.vue";
import { useAuthStore } from "../stores/auth.ts";
import { useProjectsStore } from "../stores/projects.ts";
import { useToastStore } from "../stores/toast.ts";

interface EditableStep {
  uid: number;
  action: string;
  expected: string;
}

interface FieldErrors {
  title?: string;
  preconditions?: string;
  steps?: string;
  expectedResult?: string;
  priority?: string;
  tags?: string;
}

interface StepFieldError {
  action?: string;
  expected?: string;
}

const PRIORITIES: readonly Priority[] = ["low", "medium", "high", "critical"];
const TITLE_MAX = 200;
const PRECONDITIONS_MAX = 2000;
const STEP_ACTION_MAX = 1000;
const STEP_EXPECTED_MAX = 1000;
const EXPECTED_RESULT_MAX = 2000;
const MAX_STEPS = 50;
const MAX_TAGS = 10;
const TAG_MAX = 50;

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const projectsStore = useProjectsStore();
const toast = useToastStore();

const projectId = computed(() => {
  if (projectsStore.currentProject?.id) return projectsStore.currentProject.id;
  return typeof route.params.projectId === "string" ? route.params.projectId : "";
});

const caseId = computed(() => (typeof route.params.caseId === "string" ? route.params.caseId : null));
const isNew = computed(() => !caseId.value);
const casesListPath = computed(() => `/projects/${encodeURIComponent(projectId.value)}/cases`);

type EditorStatus = "loading" | "ready" | "not_found" | "error";

const status = ref<EditorStatus>("loading");
const loadError = ref<string | null>(null);
const loadedCase = ref<TestCase | null>(null);

let nextStepUid = 1;
function createStep(step?: Step): EditableStep {
  return {
    uid: nextStepUid++,
    action: step?.action ?? "",
    expected: step?.expected ?? "",
  };
}

const title = ref("");
const preconditions = ref("");
const steps = ref<EditableStep[]>([createStep()]);
const expectedResult = ref("");
const priority = ref<Priority>("medium");
const tagsInput = ref("");
const duplicateTitle = ref(false);

const fieldErrors = ref<FieldErrors>({});
const stepErrors = ref<Record<number, StepFieldError>>({});
const stepAnnouncement = ref("");

const saving = ref(false);
let saveInFlight = false;
let left = false;

const deleteDialogOpen = ref(false);
const deleting = ref(false);
const deleteError = ref("");
const deleteCancelRef = ref<HTMLButtonElement | null>(null);
let deleteInFlight = false;

const discardDialogOpen = ref(false);
const keepEditingRef = ref<HTMLButtonElement | null>(null);
let pendingDiscardResolve: ((discard: boolean) => void) | null = null;
let allowLeaveOnce = false;

const baselineSnapshot = ref("");

function serializeFormState(): string {
  return JSON.stringify({
    title: title.value,
    preconditions: preconditions.value,
    steps: steps.value.map((s) => ({ action: s.action, expected: s.expected })),
    expectedResult: expectedResult.value,
    priority: priority.value,
    tagsInput: tagsInput.value,
  });
}

const isDirty = computed(
  () => status.value === "ready" && serializeFormState() !== baselineSnapshot.value,
);

const pageTitle = computed(() => {
  if (status.value === "not_found") return "Test case not found";
  if (isNew.value) return "New test case";
  return loadedCase.value?.key ?? "Test case";
});

const titleHint = computed(() =>
  duplicateTitle.value ? "Another case has this title" : undefined,
);

watch(
  pageTitle,
  (heading) => {
    document.title = `${heading} | testdesk`;
  },
  { immediate: true },
);

function resetErrors(): void {
  fieldErrors.value = {};
  stepErrors.value = {};
}

function applyNewCaseState(): void {
  loadedCase.value = null;
  title.value = "";
  preconditions.value = "";
  steps.value = [createStep()];
  expectedResult.value = "";
  priority.value = "medium";
  tagsInput.value = "";
  duplicateTitle.value = false;
  resetErrors();
  status.value = "ready";
  loadError.value = null;
  baselineSnapshot.value = serializeFormState();
}

function applyLoadedCaseState(tc: TestCase, preserveStepUids = false): void {
  loadedCase.value = tc;
  title.value = tc.title;
  preconditions.value = tc.preconditions;
  if (tc.steps.length > 0) {
    steps.value = tc.steps.map((s, idx) => {
      const existing = preserveStepUids ? steps.value[idx] : undefined;
      return existing
        ? { uid: existing.uid, action: s.action, expected: s.expected }
        : createStep(s);
    });
  } else {
    steps.value = [createStep()];
  }
  expectedResult.value = tc.expectedResult;
  priority.value = tc.priority;
  tagsInput.value = tc.tags.join(", ");
  duplicateTitle.value = tc.duplicateTitle;
  resetErrors();
  status.value = "ready";
  loadError.value = null;
  baselineSnapshot.value = serializeFormState();
}

let loadToken = 0;

async function loadCurrentCase(): Promise<void> {
  const pid = projectId.value;
  if (!pid) return;

  const cid = caseId.value;
  if (!cid) {
    loadToken += 1;
    applyNewCaseState();
    return;
  }

  // Right after creating a case we already hold its full record; avoid flashing a skeleton.
  if (loadedCase.value?.id === cid && status.value === "ready") {
    return;
  }

  const token = ++loadToken;
  status.value = "loading";
  loadError.value = null;
  loadedCase.value = null;
  resetErrors();

  try {
    const tc = await api.getCase(pid, cid);
    if (token !== loadToken) return;
    applyLoadedCaseState(tc);
  } catch (err) {
    if (token !== loadToken) return;
    if (err instanceof ApiError && err.status === 401) return;
    if (err instanceof ApiError && err.status === 404) {
      status.value = "not_found";
      return;
    }
    status.value = "error";
    loadError.value = "Could not load test case. Please try again.";
  }
}

watch(
  [projectId, caseId],
  () => {
    void loadCurrentCase();
  },
  { immediate: true },
);

function parseTags(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const cleaned = part.trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

async function announceStep(message: string): Promise<void> {
  stepAnnouncement.value = "";
  await nextTick();
  stepAnnouncement.value = message;
}

async function addStep(): Promise<void> {
  if (steps.value.length >= MAX_STEPS) return;
  const added = createStep();
  steps.value = [...steps.value, added];
  fieldErrors.value.steps = undefined;
  await nextTick();
  document.getElementById(`step-${added.uid}-action`)?.focus();
}

async function moveStep(index: number, delta: -1 | 1): Promise<void> {
  const targetIndex = index + delta;
  if (targetIndex < 0 || targetIndex >= steps.value.length) return;

  const next = [...steps.value];
  const moved = next[index];
  const swapped = next[targetIndex];
  if (!moved || !swapped) return;

  next[index] = swapped;
  next[targetIndex] = moved;
  steps.value = next;

  void announceStep(`Step ${index + 1} moved to ${targetIndex + 1}`);

  const desiredAction =
    delta === -1
      ? targetIndex > 0
        ? "up"
        : "down"
      : targetIndex < next.length - 1
        ? "down"
        : "up";

  await nextTick();
  const btn = document.querySelector<HTMLButtonElement>(
    `button[data-step-uid="${moved.uid}"][data-step-action="${desiredAction}"]`,
  );
  btn?.focus();
}

async function removeStep(index: number): Promise<void> {
  if (steps.value.length <= 1) return;
  const removed = steps.value[index];
  if (!removed) return;

  steps.value = steps.value.filter((_, i) => i !== index);
  if (stepErrors.value[removed.uid]) {
    const rest = { ...stepErrors.value };
    delete rest[removed.uid];
    stepErrors.value = rest;
  }

  void announceStep(`Removed step ${index + 1}`);

  const nextIndex = Math.min(index, steps.value.length - 1);
  const nextStep = steps.value[nextIndex];
  await nextTick();
  if (nextStep) {
    document.getElementById(`step-${nextStep.uid}-action`)?.focus();
  }
}

function clearStepError(uid: number, field: "action" | "expected"): void {
  const entry = stepErrors.value[uid];
  if (!entry || !entry[field]) return;
  const nextEntry: StepFieldError = { ...entry, [field]: undefined };
  stepErrors.value = { ...stepErrors.value, [uid]: nextEntry };
}

function validateForm(): {
  valid: boolean;
  trimmedTitle: string;
  trimmedExpectedResult: string;
  cleanedSteps: Step[];
  parsedTags: string[];
} {
  const nextFieldErrors: FieldErrors = {};
  const nextStepErrors: Record<number, StepFieldError> = {};

  const trimmedTitle = title.value.trim();
  if (trimmedTitle.length < 1) {
    nextFieldErrors.title = "Title is required";
  } else if (trimmedTitle.length > TITLE_MAX) {
    nextFieldErrors.title = `Title must be at most ${TITLE_MAX} characters`;
  }

  if (preconditions.value.length > PRECONDITIONS_MAX) {
    nextFieldErrors.preconditions = `Preconditions must be at most ${PRECONDITIONS_MAX} characters`;
  }

  if (steps.value.length < 1) {
    nextFieldErrors.steps = "Add at least one step";
  } else if (steps.value.length > MAX_STEPS) {
    nextFieldErrors.steps = `At most ${MAX_STEPS} steps are allowed`;
  }

  const cleanedSteps: Step[] = [];
  for (const s of steps.value) {
    const trimmedAction = s.action.trim();
    const err: StepFieldError = {};
    if (trimmedAction.length < 1) {
      err.action = "Action is required";
    } else if (trimmedAction.length > STEP_ACTION_MAX) {
      err.action = `Action must be at most ${STEP_ACTION_MAX} characters`;
    }
    if (s.expected.length > STEP_EXPECTED_MAX) {
      err.expected = `Expected must be at most ${STEP_EXPECTED_MAX} characters`;
    }
    if (err.action || err.expected) {
      nextStepErrors[s.uid] = err;
    }
    cleanedSteps.push({ action: trimmedAction, expected: s.expected });
  }

  const trimmedExpectedResult = expectedResult.value.trim();
  if (trimmedExpectedResult.length < 1) {
    nextFieldErrors.expectedResult = "Expected result is required";
  } else if (trimmedExpectedResult.length > EXPECTED_RESULT_MAX) {
    nextFieldErrors.expectedResult = `Expected result must be at most ${EXPECTED_RESULT_MAX} characters`;
  }

  if (!PRIORITIES.includes(priority.value)) {
    nextFieldErrors.priority = "Choose a valid priority";
  }

  const parsedTags = parseTags(tagsInput.value);
  if (parsedTags.length > MAX_TAGS) {
    nextFieldErrors.tags = `At most ${MAX_TAGS} tags are allowed`;
  } else if (parsedTags.some((t) => t.length > TAG_MAX)) {
    nextFieldErrors.tags = `Each tag must be at most ${TAG_MAX} characters`;
  }

  fieldErrors.value = nextFieldErrors;
  stepErrors.value = nextStepErrors;

  const valid =
    Object.keys(nextFieldErrors).length === 0 && Object.keys(nextStepErrors).length === 0;

  return { valid, trimmedTitle, trimmedExpectedResult, cleanedSteps, parsedTags };
}

function applyServerFieldErrors(fields: Record<string, string>): boolean {
  const nextFieldErrors: FieldErrors = {};
  const nextStepErrors: Record<number, StepFieldError> = {};
  let mapped = false;

  for (const [key, msg] of Object.entries(fields)) {
    if (key === "title") {
      nextFieldErrors.title = msg;
      mapped = true;
    } else if (key === "preconditions") {
      nextFieldErrors.preconditions = msg;
      mapped = true;
    } else if (key === "expectedResult") {
      nextFieldErrors.expectedResult = msg;
      mapped = true;
    } else if (key === "priority") {
      nextFieldErrors.priority = msg;
      mapped = true;
    } else if (key === "steps") {
      nextFieldErrors.steps = msg;
      mapped = true;
    } else if (key === "tags" || key.startsWith("tags.")) {
      nextFieldErrors.tags ??= msg;
      mapped = true;
    } else {
      const stepMatch = /^steps\.(\d+)(?:\.(action|expected))?$/.exec(key);
      if (stepMatch) {
        const idx = Number.parseInt(stepMatch[1] ?? "", 10);
        const target = steps.value[idx];
        if (target) {
          const prop = stepMatch[2] === "expected" ? "expected" : "action";
          nextStepErrors[target.uid] = { ...nextStepErrors[target.uid], [prop]: msg };
          mapped = true;
        } else {
          nextFieldErrors.steps ??= msg;
          mapped = true;
        }
      }
    }
  }

  fieldErrors.value = nextFieldErrors;
  stepErrors.value = nextStepErrors;
  return mapped;
}

async function handleSave(event: Event): Promise<void> {
  if (saveInFlight || !projectId.value) return;
  const form = event.currentTarget;

  const { valid, trimmedTitle, trimmedExpectedResult, cleanedSteps, parsedTags } = validateForm();
  if (!valid) {
    return focusFirstInvalid(form);
  }

  saveInFlight = true;
  saving.value = true;
  try {
    const payload = {
      title: trimmedTitle,
      preconditions: preconditions.value,
      steps: cleanedSteps,
      expectedResult: trimmedExpectedResult,
      priority: priority.value,
      tags: parsedTags,
    };

    const wasNew = isNew.value;
    const sent = serializeFormState();
    const saved = wasNew
      ? await api.createCase(projectId.value, payload)
      : await api.updateCase(projectId.value, caseId.value!, payload);

    toast.announce("Saved");
    if (left) return;

    // The fields stay open during the request: what was typed since then is kept, and is unsaved.
    if (serializeFormState() === sent) {
      applyLoadedCaseState(saved, true);
    } else {
      loadedCase.value = saved;
      baselineSnapshot.value = sent;
    }

    if (wasNew) {
      handleKeepEditing(); // an open "Discard?" belongs to a navigation this replace cancels
      allowLeaveOnce = true;
      await router.replace({
        name: "project-case-detail",
        params: { projectId: projectId.value, caseId: saved.id },
      });
      allowLeaveOnce = false;
    }
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 401) return;
      if (err.status === 400 && Object.keys(err.fields).length > 0) {
        if (applyServerFieldErrors(err.fields)) {
          void focusFirstInvalid(form);
          return;
        }
      }
      if (err.status === 404) {
        toast.announce("This test case no longer exists.", "error");
        return;
      }
    }
    toast.announce("Could not save test case. Please try again.", "error");
  } finally {
    saveInFlight = false;
    saving.value = false;
  }
}

function handleCancel(): void {
  void router.push(casesListPath.value);
}

function openDeleteDialog(): void {
  deleteError.value = "";
  deleteDialogOpen.value = true;
}

function closeDeleteDialog(): void {
  if (deleting.value) return;
  deleteDialogOpen.value = false;
}

function focusDeleteCancel(): void {
  deleteCancelRef.value?.focus();
}

async function handleConfirmDelete(): Promise<void> {
  if (deleteInFlight || !projectId.value || !loadedCase.value) return;

  deleteInFlight = true;
  deleting.value = true;
  deleteError.value = "";
  const target = loadedCase.value;
  try {
    await api.deleteCase(projectId.value, target.id);
    deleteDialogOpen.value = false;
    allowLeaveOnce = true;
    baselineSnapshot.value = serializeFormState();
    toast.announce(`Deleted ${target.title}`);
    await router.push(casesListPath.value);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return;
    deleteError.value = "Could not delete test case. Please try again.";
  } finally {
    deleteInFlight = false;
    deleting.value = false;
  }
}

function focusKeepEditing(): void {
  keepEditingRef.value?.focus();
}

function askDiscard(): Promise<boolean> {
  if (pendingDiscardResolve) {
    pendingDiscardResolve(false);
    pendingDiscardResolve = null;
  }
  discardDialogOpen.value = true;
  return new Promise<boolean>((resolve) => {
    pendingDiscardResolve = resolve;
  });
}

function handleKeepEditing(): void {
  discardDialogOpen.value = false;
  const resolve = pendingDiscardResolve;
  pendingDiscardResolve = null;
  resolve?.(false);
}

function handleConfirmDiscard(): void {
  discardDialogOpen.value = false;
  const resolve = pendingDiscardResolve;
  pendingDiscardResolve = null;
  resolve?.(true);
}

async function guardNavigation(): Promise<boolean> {
  if (!auth.user || allowLeaveOnce || !isDirty.value) {
    allowLeaveOnce = false;
    return true;
  }
  const discard = await askDiscard();
  if (discard) {
    baselineSnapshot.value = serializeFormState();
  }
  return discard;
}

onBeforeRouteLeave(() => guardNavigation());

onBeforeRouteUpdate((to, from) => {
  if (
    to.name === from.name &&
    to.params.projectId === from.params.projectId &&
    to.params.caseId === from.params.caseId
  ) {
    return true;
  }
  return guardNavigation();
});

function handleBeforeUnload(event: BeforeUnloadEvent): void {
  if (!isDirty.value) return;
  event.preventDefault();
  event.returnValue = "";
}

onMounted(() => {
  window.addEventListener("beforeunload", handleBeforeUnload);
});

onBeforeUnmount(() => {
  left = true;
  window.removeEventListener("beforeunload", handleBeforeUnload);
  if (pendingDiscardResolve) {
    pendingDiscardResolve(false);
    pendingDiscardResolve = null;
  }
});
</script>

<template>
  <PageHeader :title="pageTitle" />

  <div class="page-body">
    <div v-if="status === 'not_found'" class="not-found-card surface-card">
      <p>This test case does not exist or has been deleted.</p>
      <RouterLink :to="casesListPath" class="btn">Back to test cases</RouterLink>
    </div>

    <AsyncState
      v-else-if="status === 'loading' || status === 'error'"
      :loading="status === 'loading'"
      :error="loadError"
      :empty="false"
      @retry="loadCurrentCase"
    />

    <form
      v-else
      novalidate
      class="editor-form surface-card"
      @submit.prevent="handleSave"
    >
      <FormField
        id="case-title"
        label="Title"
        :hint="titleHint"
        :error="fieldErrors.title"
      >
        <template #default="{ inputId, describedBy, invalid }">
          <input
            :id="inputId"
            v-model="title"
            type="text"
            class="input"
            :aria-invalid="invalid ? 'true' : undefined"
            :aria-describedby="describedBy"
            @input="
              fieldErrors.title = undefined;
              duplicateTitle = false;
            "
          />
        </template>
      </FormField>

      <FormField
        id="case-preconditions"
        label="Preconditions"
        :error="fieldErrors.preconditions"
      >
        <template #default="{ inputId, describedBy, invalid }">
          <textarea
            :id="inputId"
            v-model="preconditions"
            rows="3"
            class="textarea"
            :aria-invalid="invalid ? 'true' : undefined"
            :aria-describedby="describedBy"
            @input="fieldErrors.preconditions = undefined"
          />
        </template>
      </FormField>

      <section class="steps-section" aria-labelledby="case-steps-heading">
        <div class="steps-section-header">
          <h2 id="case-steps-heading" class="steps-heading">Steps</h2>
          <p v-if="fieldErrors.steps" class="steps-error" role="alert">
            {{ fieldErrors.steps }}
          </p>
        </div>

        <ol class="steps-list">
          <li v-for="(s, index) in steps" :key="s.uid" class="step-item">
            <fieldset class="step-fieldset">
              <legend class="step-legend">Step {{ index + 1 }}</legend>

              <div class="step-controls">
                <button
                  type="button"
                  class="btn btn-sm step-btn"
                  :data-step-uid="s.uid"
                  data-step-action="up"
                  :aria-label="`Move step ${index + 1} up`"
                  :disabled="index === 0"
                  @click="moveStep(index, -1)"
                >
                  Up
                </button>
                <button
                  type="button"
                  class="btn btn-sm step-btn"
                  :data-step-uid="s.uid"
                  data-step-action="down"
                  :aria-label="`Move step ${index + 1} down`"
                  :disabled="index === steps.length - 1"
                  @click="moveStep(index, 1)"
                >
                  Down
                </button>
                <button
                  type="button"
                  class="btn btn-sm btn-danger step-btn"
                  :data-step-uid="s.uid"
                  data-step-action="remove"
                  :aria-label="`Remove step ${index + 1}`"
                  :disabled="steps.length <= 1"
                  @click="removeStep(index)"
                >
                  Remove
                </button>
              </div>

              <div class="step-fields">
                <FormField
                  :id="`step-${s.uid}-action`"
                  label="Action"
                  :error="stepErrors[s.uid]?.action"
                >
                  <template #default="{ inputId, describedBy, invalid }">
                    <textarea
                      :id="inputId"
                      v-model="s.action"
                      rows="2"
                      class="textarea"
                      :aria-invalid="invalid ? 'true' : undefined"
                      :aria-describedby="describedBy"
                      @input="clearStepError(s.uid, 'action')"
                    />
                  </template>
                </FormField>

                <FormField
                  :id="`step-${s.uid}-expected`"
                  label="Expected"
                  :error="stepErrors[s.uid]?.expected"
                >
                  <template #default="{ inputId, describedBy, invalid }">
                    <textarea
                      :id="inputId"
                      v-model="s.expected"
                      rows="2"
                      class="textarea"
                      :aria-invalid="invalid ? 'true' : undefined"
                      :aria-describedby="describedBy"
                      @input="clearStepError(s.uid, 'expected')"
                    />
                  </template>
                </FormField>
              </div>
            </fieldset>
          </li>
        </ol>

        <div class="steps-footer">
          <button
            type="button"
            class="btn"
            :disabled="steps.length >= MAX_STEPS"
            @click="addStep"
          >
            Add step
          </button>
        </div>

        <p class="sr-only" aria-live="polite" aria-atomic="true">{{ stepAnnouncement }}</p>
      </section>

      <FormField
        id="case-expected-result"
        label="Expected result"
        :error="fieldErrors.expectedResult"
      >
        <template #default="{ inputId, describedBy, invalid }">
          <textarea
            :id="inputId"
            v-model="expectedResult"
            rows="3"
            class="textarea"
            :aria-invalid="invalid ? 'true' : undefined"
            :aria-describedby="describedBy"
            @input="fieldErrors.expectedResult = undefined"
          />
        </template>
      </FormField>

      <div class="meta-row">
        <FormField id="case-priority" label="Priority" :error="fieldErrors.priority">
          <template #default="{ inputId, describedBy, invalid }">
            <select
              :id="inputId"
              v-model="priority"
              class="select"
              :aria-invalid="invalid ? 'true' : undefined"
              :aria-describedby="describedBy"
              @change="fieldErrors.priority = undefined"
            >
              <option v-for="level in PRIORITIES" :key="level" :value="level">
                {{ level }}
              </option>
            </select>
          </template>
        </FormField>

        <FormField
          id="case-tags"
          label="Tags"
          hint="Comma separated, up to 10 tags"
          :error="fieldErrors.tags"
        >
          <template #default="{ inputId, describedBy, invalid }">
            <input
              :id="inputId"
              v-model="tagsInput"
              type="text"
              class="input"
              :aria-invalid="invalid ? 'true' : undefined"
              :aria-describedby="describedBy"
              @input="fieldErrors.tags = undefined"
            />
          </template>
        </FormField>
      </div>

      <div class="editor-actions">
        <div class="editor-actions-primary">
          <button type="submit" class="btn btn-primary" :disabled="saving">
            {{ saving ? "Saving" : "Save" }}
          </button>
          <button type="button" class="btn" :disabled="saving" @click="handleCancel">
            Cancel
          </button>
        </div>

        <button
          v-if="!isNew"
          type="button"
          class="btn btn-danger"
          :disabled="saving || deleting"
          @click="openDeleteDialog"
        >
          Delete
        </button>
      </div>
    </form>

    <AppDialog
      :open="discardDialogOpen"
      title="Discard your changes?"
      @opened="focusKeepEditing"
      @close="handleKeepEditing"
    >
      <div class="dialog-content">
        <p>You have unsaved changes to this test case. Leaving now will discard them.</p>
        <div class="dialog-actions">
          <button
            ref="keepEditingRef"
            type="button"
            class="btn"
            @click="handleKeepEditing"
          >
            Keep editing
          </button>
          <button type="button" class="btn btn-danger" @click="handleConfirmDiscard">
            Discard
          </button>
        </div>
      </div>
    </AppDialog>

    <AppDialog
      :open="deleteDialogOpen"
      title="Delete test case?"
      @opened="focusDeleteCancel"
      @close="closeDeleteDialog"
    >
      <div class="dialog-content">
        <div class="dialog-alert-region" aria-live="polite" aria-atomic="true">
          <p v-if="deleteError" class="dialog-alert">{{ deleteError }}</p>
        </div>
        <p class="wrap-anywhere">
          Delete "{{ loadedCase?.title }}" ({{ loadedCase?.key }})? It can be restored for 30 days.
        </p>
        <div class="dialog-actions">
          <button
            ref="deleteCancelRef"
            type="button"
            class="btn"
            :disabled="deleting"
            @click="closeDeleteDialog"
          >
            Cancel
          </button>
          <button
            type="button"
            class="btn btn-danger"
            :disabled="deleting"
            @click="handleConfirmDelete"
          >
            {{ deleting ? "Deleting" : "Delete" }}
          </button>
        </div>
      </div>
    </AppDialog>
  </div>
</template>

<style scoped>
.not-found-card {
  max-width: calc(var(--space-10) * 19);
  padding: var(--space-6);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-4);
}

.editor-form {
  max-width: calc(var(--space-10) * 19);
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

@media (min-width: 768px) {
  .editor-form {
    padding: var(--space-6);
  }
}

.steps-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.steps-section-header {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.steps-heading {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
}

.steps-error {
  font-size: var(--font-size-xs);
  color: var(--color-danger);
  font-weight: var(--font-weight-medium);
}

.steps-list {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.step-fieldset {
  margin: 0;
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background-color: var(--color-surface);
  min-width: 0;
}

@media (min-width: 768px) {
  .step-fieldset {
    padding: var(--space-4);
  }
}

.step-legend {
  float: left;
  padding: 0;
  margin-bottom: var(--space-3);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  line-height: var(--control-height-sm);
}

.step-controls {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-1);
  margin-bottom: var(--space-3);
}

@media (min-width: 768px) {
  .step-controls {
    gap: var(--space-2);
  }
}

.step-btn {
  padding: 0 var(--space-2);
}

.step-fields {
  clear: both;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
}

@media (min-width: 768px) {
  .step-fields {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--space-4);
  }
}

.steps-footer {
  display: flex;
}

.meta-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
}

@media (min-width: 768px) {
  .meta-row {
    grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
  }
}

.editor-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding-top: var(--space-4);
  border-top: 1px solid var(--color-border);
}

.editor-actions-primary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

@media (width < 768px) {
  .editor-actions {
    flex-direction: column;
    align-items: stretch;
  }

  .editor-actions-primary {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-2);
  }
}

.dialog-content {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.dialog-alert-region:not(:has(p)) {
  margin-bottom: calc(-1 * var(--space-4));
}

.dialog-alert {
  padding: var(--space-3);
  border: 1px solid var(--color-danger);
  border-radius: var(--radius-sm);
  background-color: var(--color-surface-muted);
  color: var(--color-danger);
  font-weight: var(--font-weight-medium);
}

.dialog-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
