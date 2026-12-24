<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch, type Component } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { api, ApiError, type Bug, type BugStatus } from "../api/client.ts";
import BugFields from "../bugs/BugFields.vue";
import {
  BUG_STATUS_LABEL,
  NEXT_STEPS,
  STEP_BACK,
  bugToFormValues,
  diffBugPatch,
  emptyBugForm,
  mapServerBugFieldErrors,
  serializeBugForm,
  TRANSITION_LABEL,
  validateBugForm,
  type BugFieldErrors,
  type BugFieldName,
  type BugFormValues,
} from "../bugs/bugs.ts";
import AppDialog from "../components/AppDialog.vue";
import AsyncState from "../components/AsyncState.vue";
import { focusFirstInvalid } from "../components/focus-first-invalid.ts";
import { refocus } from "../components/refocus.ts";
import { langOf } from "../components/lang.ts";
import PageHeader from "../components/PageHeader.vue";
import { useProjectsStore } from "../stores/projects.ts";
import { useToastStore, type ToastAction } from "../stores/toast.ts";
import { useUnsavedGuard } from "../unsaved/useUnsavedGuard.ts";
import { IconBack, IconCancel, IconClose, IconDelete, IconDone, IconReopen, IconSave, IconStart, IconUndo, IconVerify } from "../icons.ts";

type PageStatus = "loading" | "ready" | "not_found" | "error";

const route = useRoute();
const router = useRouter();
const projectsStore = useProjectsStore();
const toast = useToastStore();

const projectId = computed(() => {
  if (projectsStore.currentProject?.id) return projectsStore.currentProject.id;
  return typeof route.params.projectId === "string" ? route.params.projectId : "";
});

const bugId = computed(() =>
  typeof route.params.bugId === "string" ? route.params.bugId : "",
);

const bugsListPath = computed(
  () => `/projects/${encodeURIComponent(projectId.value)}/bugs`,
);

/** The failed result this bug was reported from. */
const resultPath = computed(() => {
  const bug = loadedBug.value;
  if (!bug?.runId || !bug.runCaseId) return "";
  return `/projects/${encodeURIComponent(projectId.value)}/runs/${encodeURIComponent(bug.runId)}?case=${encodeURIComponent(bug.runCaseId)}`;
});

const pageStatus = ref<PageStatus>("loading");
const loadError = ref<string | null>(null);
const loadedBug = ref<Bug | null>(null);

const bugStatus = ref<BugStatus>("open");
const allowedTransitions = ref<BugStatus[]>([]);

const formValues = ref<BugFormValues>(emptyBugForm());
/** The text as this page last got it from the API or sent it: what is typed is compared with this. */
const baselineValues = ref<BugFormValues>(emptyBugForm());
const fieldErrors = ref<BugFieldErrors>({});

const statusAlert = ref("");
const saveAlert = ref("");
const saveAlertRef = ref<HTMLElement | null>(null);

const statusRef = ref<HTMLElement | null>(null);
const nextStepGroupRef = ref<HTMLElement | null>(null);

const saving = ref(false);
const transitioning = ref(false);
let saveInFlight = false;
let transitionInFlight = false;

const deleteDialogOpen = ref(false);
const deleting = ref(false);
const deleteError = ref("");
const deleteCancelRef = ref<HTMLButtonElement | null>(null);
let deleteInFlight = false;

let loadToken = 0;
let left = false;
let undoToast: ToastAction | null = null;

const isDirty = computed(
  () =>
    pageStatus.value === "ready" &&
    serializeBugForm(formValues.value) !== serializeBugForm(baselineValues.value),
);

const pageTitle = computed(() => {
  if (pageStatus.value === "not_found") return "Bug not found";
  return loadedBug.value?.key ?? "Bug";
});

watch(
  pageTitle,
  (heading) => {
    document.title = `${heading} | testdesk`;
  },
  { immediate: true },
);

const { allowNextNavigation, resetAllowLeave } = useUnsavedGuard({
  isDirty,
  title: "Discard your changes?",
  message: "You have unsaved changes to this bug report. Leaving now will discard them.",
  onDiscard: () => {
    baselineValues.value = { ...formValues.value };
  },
});

function handleFieldTouch(field: BugFieldName): void {
  if (fieldErrors.value[field]) {
    const next = { ...fieldErrors.value };
    delete next[field];
    fieldErrors.value = next;
  }
}

async function announceRegion(
  target: typeof statusAlert,
  message: string,
  scrollTarget?: HTMLElement | null,
): Promise<void> {
  if (target.value === message) {
    target.value = "";
    await nextTick();
    if (left) return;
  }
  target.value = message;
  await nextTick();
  if (!left && scrollTarget) {
    scrollTarget.scrollIntoView({ block: "nearest" });
  }
}

function applyLoadedBug(bug: Bug): void {
  loadedBug.value = bug;
  bugStatus.value = bug.status;
  allowedTransitions.value = bug.allowedTransitions;
  formValues.value = bugToFormValues(bug);
  baselineValues.value = bugToFormValues(bug);
  fieldErrors.value = {};
  statusAlert.value = "";
  saveAlert.value = "";
  loadError.value = null;
  pageStatus.value = "ready";
}

function applyStatusOnly(bug: Bug): void {
  // A save and a move can answer in any order: the older answer does not count.
  if (loadedBug.value && bug.updatedAt < loadedBug.value.updatedAt) return;
  bugStatus.value = bug.status;
  allowedTransitions.value = bug.allowedTransitions;
  if (loadedBug.value) {
    loadedBug.value = {
      ...loadedBug.value,
      status: bug.status,
      allowedTransitions: bug.allowedTransitions,
      updatedAt: bug.updatedAt,
    };
  }
}

function focusAfterTransition(): void {
  // Not on Reopen after closing: a second Enter would take the closing back
  const firstBtn = nextStepGroupRef.value?.querySelector<HTMLButtonElement>(".btn-primary:not(:disabled)");
  if (firstBtn) {
    firstBtn.focus();
  } else {
    statusRef.value?.focus();
  }
}

async function loadBug(): Promise<void> {
  const pid = projectId.value;
  const bid = bugId.value;
  if (!pid || !bid) return;

  const token = ++loadToken;
  dropUndo();
  pageStatus.value = "loading";
  loadError.value = null;
  loadedBug.value = null;
  fieldErrors.value = {};
  statusAlert.value = "";
  saveAlert.value = "";
  deleteDialogOpen.value = false;
  deleteError.value = "";
  saving.value = false;
  saveInFlight = false;
  transitioning.value = false;
  transitionInFlight = false;
  deleting.value = false;
  deleteInFlight = false;
  resetAllowLeave();

  try {
    const bug = await api.getBug(pid, bid);
    if (token !== loadToken || left || projectId.value !== pid || bugId.value !== bid) return;
    applyLoadedBug(bug);
  } catch (err) {
    if (token !== loadToken || left || projectId.value !== pid || bugId.value !== bid) return;
    if (err instanceof ApiError && err.status === 401) return;
    if (err instanceof ApiError && err.status === 404) {
      pageStatus.value = "not_found";
      return;
    }
    pageStatus.value = "error";
    loadError.value = "Could not load this bug. Please try again.";
  }
}

watch(
  [projectId, bugId],
  () => {
    void loadBug();
  },
  { immediate: true },
);

async function handleSave(event: Event): Promise<void> {
  if (saveInFlight || !projectId.value || !bugId.value) return;
  const form = event.currentTarget;
  const { submitter } = event as SubmitEvent;
  const pid = projectId.value;
  const bid = bugId.value;
  const token = loadToken;

  saveAlert.value = "";
  const { valid, errors, cleaned } = validateBugForm(formValues.value);
  if (!valid) {
    fieldErrors.value = errors;
    return focusFirstInvalid(form);
  }
  fieldErrors.value = {};

  saveInFlight = true;
  saving.value = true;
  const sent = { ...formValues.value };

  try {
    const patch = diffBugPatch(cleaned, baselineValues.value);
    const saved = patch ? await api.updateBug(pid, bid, patch) : await api.getBug(pid, bid);
    toast.announce("Saved");
    if (token !== loadToken || left || projectId.value !== pid || bugId.value !== bid) return;

    applyStatusOnly(saved);
    if (loadedBug.value) loadedBug.value = { ...loadedBug.value, title: saved.title };

    // Never overwrite text typed while the save was in flight; keep it marked unsaved.
    if (serializeBugForm(formValues.value) === serializeBugForm(sent)) {
      formValues.value = bugToFormValues(saved);
      baselineValues.value = bugToFormValues(saved);
    } else {
      baselineValues.value = sent;
    }
  } catch (err) {
    if (token !== loadToken || left || projectId.value !== pid || bugId.value !== bid) return;
    if (err instanceof ApiError) {
      if (err.status === 401) return;
      if (err.status === 400 && Object.keys(err.fields).length > 0) {
        const { errors: serverErrors, mapped } = mapServerBugFieldErrors(err.fields);
        if (mapped) {
          fieldErrors.value = serverErrors;
          void focusFirstInvalid(form);
          return;
        }
      }
      if (err.status === 404) {
        void announceRegion(saveAlert, "This bug no longer exists.", saveAlertRef.value);
        return;
      }
    }
    void announceRegion(saveAlert, "Could not save bug. Please try again.", saveAlertRef.value);
  } finally {
    if (token === loadToken && !left) {
      saveInFlight = false;
      saving.value = false;
      void refocus(submitter);
    }
  }
}

const STEP_ICON: Record<BugStatus, Component> = {
  open: IconBack,
  in_progress: IconStart,
  fixed: IconDone,
  verified: IconVerify,
  closed: IconClose,
  reopened: IconReopen,
};
const nextSteps = computed(() => NEXT_STEPS[bugStatus.value].filter((to) => allowedTransitions.value.includes(to)));
const stepBack = computed(() => {
  const to = STEP_BACK[bugStatus.value];
  return to && allowedTransitions.value.includes(to) ? to : null;
});

/** `from` is what the user saw: when a colleague moved the bug since, the API refuses and the page shows where it is. */
async function handleTransition(from: BugStatus, to: BugStatus, isUndo = false): Promise<void> {
  if (transitionInFlight || !projectId.value || !bugId.value) return;
  const pid = projectId.value;
  const bid = bugId.value;
  const token = loadToken;

  transitionInFlight = true;
  transitioning.value = true;
  statusAlert.value = "";

  let shouldRefocus = false;

  try {
    const moved = await api.transitionBug(pid, bid, from, to);
    if (token !== loadToken || left || projectId.value !== pid || bugId.value !== bid) return;

    applyStatusOnly(moved);
    if (isUndo) {
      toast.announce(`Back to ${BUG_STATUS_LABEL[moved.status]}`);
    } else {
      const undo = { label: "Undo", run: () => void handleTransition(to, from, true) };
      toast.announce(`Moved to ${BUG_STATUS_LABEL[moved.status]}`, "info", undo);
      undoToast = toast.action;
    }
    shouldRefocus = true;
  } catch (err) {
    if (token !== loadToken || left || projectId.value !== pid || bugId.value !== bid) return;
    if (err instanceof ApiError) {
      if (err.status === 401) return;
      if (err.status === 404) {
        pageStatus.value = "not_found";
        return;
      }
      if (err.status === 409 && err.code === "invalid_transition") {
        try {
          const latest = await api.getBug(pid, bid);
          if (token !== loadToken || left || projectId.value !== pid || bugId.value !== bid) return;
          applyStatusOnly(latest);
          void announceRegion(statusAlert, `Already ${BUG_STATUS_LABEL[latest.status]}`);
          shouldRefocus = true;
        } catch (reloadErr) {
          if (token !== loadToken || left || projectId.value !== pid || bugId.value !== bid) return;
          if (reloadErr instanceof ApiError && reloadErr.status === 401) return;
          if (reloadErr instanceof ApiError && reloadErr.status === 404) {
            pageStatus.value = "not_found";
            return;
          }
          void announceRegion(statusAlert, "Could not reload bug status. Please try again.");
        }
      } else {
        void announceRegion(statusAlert, "Could not update status. Please try again.");
      }
    } else {
      void announceRegion(statusAlert, "Could not update status. Please try again.");
    }
  } finally {
    if (token === loadToken && !left) {
      transitionInFlight = false;
      transitioning.value = false;
    }
  }

  if (shouldRefocus && token === loadToken && !left) {
    await nextTick();
    if (token === loadToken && !left) {
      focusAfterTransition();
    }
  }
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
  if (deleteInFlight || !projectId.value || !loadedBug.value) return;
  const pid = projectId.value;
  const target = loadedBug.value;
  const token = loadToken;

  deleteInFlight = true;
  deleting.value = true;
  deleteError.value = "";

  try {
    await api.deleteBug(pid, target.id).catch((err: unknown) => {
      // Somebody else deleted it first: that is what was asked for.
      if (!(err instanceof ApiError && err.status === 404)) throw err;
    });
    if (token !== loadToken || left || projectId.value !== pid || bugId.value !== target.id) return;

    deleteDialogOpen.value = false;
    baselineValues.value = { ...formValues.value };
    allowNextNavigation();
    toast.announce(`Deleted ${target.key}: ${target.title}`);
    await router.push(bugsListPath.value);
  } catch (err) {
    if (token !== loadToken || left || projectId.value !== pid || bugId.value !== target.id) return;
    if (err instanceof ApiError && err.status === 401) return;
    deleteError.value = "Could not delete bug. Please try again.";
  } finally {
    if (token === loadToken && !left) {
      deleteInFlight = false;
      deleting.value = false;
    }
  }
}

/** Undo belongs to this bug: it does not follow the user to another one. */
function dropUndo(): void {
  if (undoToast && toast.action === undoToast) toast.clear();
  undoToast = null;
}

onBeforeUnmount(() => {
  left = true;
  dropUndo();
});
</script>

<template>
  <PageHeader :title="pageTitle" />

  <div class="page-body">
    <div v-if="pageStatus === 'not_found'" class="not-found">
      <p class="stop-line" data-stop>This bug does not exist or has been deleted.</p>
      <RouterLink :to="bugsListPath" class="btn"><IconBack />Back to bugs</RouterLink>
    </div>

    <AsyncState
      v-else-if="pageStatus === 'loading' || pageStatus === 'error'"
      :loading="pageStatus === 'loading'"
      :error="loadError"
      :empty="false"
      @retry="loadBug"
    />

    <div v-else class="bug-detail">
      <section class="status-panel" aria-label="Bug status">
        <div class="status-bar">
          <div class="status-current stop-line" data-stop>
            <span class="status-label muted">Status</span>
            <span
              ref="statusRef"
              tabindex="-1"
              class="bug-status"
              data-status
            >{{ BUG_STATUS_LABEL[bugStatus] }}</span>
          </div>

          <div
            v-if="allowedTransitions.length > 0"
            ref="nextStepGroupRef"
            class="next-step-group"
            role="group"
            aria-label="Move the bug"
          >
            <button
              v-for="target in nextSteps"
              :key="target"
              type="button"
              class="btn"
              :class="{ 'btn-primary': target === nextSteps[0] && target !== 'reopened' }"
              :disabled="transitioning"
              @click="handleTransition(bugStatus, target)"
            >
              <component :is="STEP_ICON[target]" />{{ TRANSITION_LABEL[target] }}
            </button>
            <button
              v-if="stepBack"
              type="button"
              class="btn"
              :disabled="transitioning"
              @click="handleTransition(bugStatus, stepBack)"
            >
              <IconUndo />Back to {{ BUG_STATUS_LABEL[stepBack] }}
            </button>
          </div>
        </div>

        <div class="alert-region" aria-live="polite" aria-atomic="true">
          <p v-if="statusAlert" class="alert plate">{{ statusAlert }}</p>
        </div>

        <p v-if="resultPath" class="linked-case wrap-anywhere">
          <span class="muted">Failed in a run: </span>
          <RouterLink :to="resultPath" :lang="langOf(loadedBug?.caseTitle)">{{ loadedBug?.caseTitle }}</RouterLink>
        </p>
      </section>

      <form novalidate class="bug-form" @submit.prevent="handleSave">
        <BugFields
          v-model="formValues"
          :errors="fieldErrors"
          id-prefix="bug-edit"
          @touch="handleFieldTouch"
        />

        <div ref="saveAlertRef" class="alert-region" aria-live="polite" aria-atomic="true">
          <p v-if="saveAlert" class="alert plate">{{ saveAlert }}</p>
        </div>

        <div class="editor-actions">
          <button type="submit" class="btn btn-primary" :disabled="saving">
            <IconSave />{{ saving ? "Saving" : "Save" }}
          </button>

          <button
            type="button"
            class="btn"
            :disabled="saving || deleting"
            @click="openDeleteDialog"
          >
            <IconDelete />Delete
          </button>
        </div>
      </form>
    </div>

    <AppDialog
      :open="deleteDialogOpen"
      title="Delete bug?"
      @opened="focusDeleteCancel"
      @close="closeDeleteDialog"
    >
      <div class="dialog-content">
        <div class="alert-region" aria-live="polite" aria-atomic="true">
          <p v-if="deleteError" class="alert plate">{{ deleteError }}</p>
        </div>
        <p class="wrap-anywhere">
          Delete “<span :lang="langOf(loadedBug?.title)">{{ loadedBug?.title }}</span>” ({{ loadedBug?.key }})? This cannot be undone.
        </p>
        <div class="dialog-actions">
          <button
            ref="deleteCancelRef"
            type="button"
            class="btn"
            :disabled="deleting"
            @click="closeDeleteDialog"
          >
            <IconCancel />Cancel
          </button>
          <button
            type="button"
            class="btn btn-primary"
            :disabled="deleting"
            @click="handleConfirmDelete"
          >
            <IconDelete />{{ deleting ? "Deleting" : "Delete" }}
          </button>
        </div>
      </div>
    </AppDialog>
  </div>
</template>

<style scoped>
.not-found {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-4);
}

.bug-detail {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
  max-width: 800px;
}

.status-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding-bottom: var(--space-5);
  border-bottom: 2px solid var(--color-text);
}

.status-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4) var(--space-6);
}

.status-current {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.status-label {
  font-size: var(--font-size-xs);
}

.bug-status {
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
  line-height: var(--font-line-height-snug);
}

.bug-status:focus:not(:focus-visible) {
  outline: none;
  box-shadow: none;
}

.next-step-group {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}

.linked-case {
  font-size: var(--font-size-sm);
}

.bug-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.bug-form .alert-region:not(:has(p)) {
  margin-bottom: calc(-1 * var(--space-5));
}

.editor-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding-top: var(--space-4);
  border-top: 2px solid var(--color-text);
}

@media (width < 768px) {
  .status-bar {
    flex-direction: column;
    align-items: flex-start;
  }

  .next-step-group {
    width: 100%;
  }

  .next-step-group .btn {
    flex: 1 1 auto;
  }

  .editor-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
  }
}
</style>
