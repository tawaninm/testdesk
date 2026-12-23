<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  onBeforeRouteLeave,
  onBeforeRouteUpdate,
  RouterLink,
  useRoute,
  useRouter,
  type LocationQueryRaw,
} from "vue-router";
import {
  api,
  ApiError,
  type Priority,
  type Result,
  type RunCase,
  type RunDetail,
  type RunStatus,
  type RunType,
  type Step,
} from "../api/client.ts";
import AppDialog from "../components/AppDialog.vue";
import AsyncState from "../components/AsyncState.vue";
import FormField from "../components/FormField.vue";
import PageHeader from "../components/PageHeader.vue";
import ResultButtons from "../run/ResultButtons.vue";
import {
  nextUntested,
  passRate,
  RESULT_LABEL,
  runKey,
  type SetResult,
} from "../run/results.ts";
import RunStops, { type RunStop } from "../run/RunStops.vue";
import { useAuthStore } from "../stores/auth.ts";
import { useProjectsStore } from "../stores/projects.ts";

interface ConflictNotice {
  updatedBy: string | null;
  result: Result;
  note: string;
}

interface CaseState {
  id: string;
  caseId: string | null;
  title: string;
  preconditions: string;
  steps: Step[];
  expectedResult: string;
  priority: Priority;
  result: Result;
  savedResult: Result;
  savedNote: string;
  noteDraft: string;
  version: number;
  updatedBy: string | null;
  updatedAt: string;
  bugIds: string[];
  saving: boolean;
  conflict: ConflictNotice | null;
}

interface UndoEntry {
  caseId: string;
  prevResult: Result;
  prevNote: string;
}

const SHORTCUTS_STORAGE_KEY = "testdesk.run.shortcuts";
const NOTE_MAX = 2000;
const THAI_RE = /[\u0e00-\u0e7f]/;

function readShortcutsPref(): boolean {
  try {
    return window.localStorage.getItem(SHORTCUTS_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

function writeShortcutsPref(enabled: boolean): void {
  try {
    window.localStorage.setItem(SHORTCUTS_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage errors (private browsing or blocked storage).
  }
}

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const projectsStore = useProjectsStore();

const projectId = computed(() => {
  if (projectsStore.currentProject?.id) return projectsStore.currentProject.id;
  return typeof route.params.projectId === "string" ? route.params.projectId : "";
});

const runId = computed(() => (typeof route.params.runId === "string" ? route.params.runId : ""));
const runsListPath = computed(() => `/projects/${encodeURIComponent(projectId.value)}/runs`);
const exportUrl = computed(() =>
  projectId.value && runId.value ? api.runExportUrl(projectId.value, runId.value) : "",
);

type PageStatus = "loading" | "ready" | "not_found" | "error";

const status = ref<PageStatus>("loading");
const loadError = ref<string | null>(null);

const runName = ref("");
const runType = ref<RunType>("regression");
const runStatus = ref<RunStatus>("open");
const runCreatedBy = ref("");
const caseStates = ref<CaseState[]>([]);

const currentIndex = ref<number | null>(null);
const lastUndo = ref<UndoEntry | null>(null);
const announcement = ref("");
const shortcutsEnabled = ref(readShortcutsPref());

const closeDialogOpen = ref(false);
const closing = ref(false);
const closeError = ref("");
const closeCancelRef = ref<HTMLButtonElement | null>(null);
let closeInFlight = false;

const discardDialogOpen = ref(false);
const keepEditingRef = ref<HTMLButtonElement | null>(null);
let pendingDiscardResolve: ((discard: boolean) => void) | null = null;
let allowLeaveOnce = false;

const runHeadingRef = ref<HTMLHeadingElement | null>(null);
const caseHeadingRef = ref<HTMLHeadingElement | null>(null);
const doneHeadingRef = ref<HTMLHeadingElement | null>(null);
const noteTextareaRef = ref<HTMLTextAreaElement | null>(null);
const stopsRef = ref<InstanceType<typeof RunStops> | null>(null);

const inFlightByCase = new Map<string, Promise<void>>();
let loadToken = 0;
let navigationSeq = 0;
let unmounted = false;

const isClosed = computed(() => runStatus.value === "closed");

const currentCase = computed<CaseState | null>(() => {
  const idx = currentIndex.value;
  if (idx === null) return null;
  return caseStates.value[idx] ?? null;
});

const stopItems = computed<RunStop[]>(() =>
  caseStates.value.map((c, idx) => ({
    id: String(idx + 1),
    title: c.title,
    result: c.result,
  })),
);

const untestedCount = computed(
  () => caseStates.value.filter((c) => c.result === "untested").length,
);

const rate = computed(() => passRate(caseStates.value.map((c) => c.result)));

const summaryCountsText = computed(() => {
  const counts = { pass: 0, fail: 0, blocked: 0, skipped: 0, untested: 0 };
  for (const c of caseStates.value) {
    counts[c.result] += 1;
  }
  const parts: string[] = [];
  if (counts.pass > 0) parts.push(`${counts.pass} passed`);
  if (counts.fail > 0) parts.push(`${counts.fail} failed`);
  if (counts.blocked > 0) parts.push(`${counts.blocked} blocked`);
  if (counts.skipped > 0) parts.push(`${counts.skipped} skipped`);
  if (counts.untested > 0) parts.push(`${counts.untested} untested`);
  return parts.join(", ");
});

const hasUnsavedNotes = computed(
  () =>
    status.value === "ready" &&
    !isClosed.value &&
    caseStates.value.some((c) => c.noteDraft !== c.savedNote),
);

const currentNoteDraft = computed({
  get(): string {
    return currentCase.value?.noteDraft ?? "";
  },
  set(value: string) {
    const c = currentCase.value;
    if (!c) return;
    c.noteDraft = value;
  },
});

const createBugHref = computed(() => {
  const c = currentCase.value;
  if (!c || !projectId.value || !runId.value) return "";
  return `/projects/${encodeURIComponent(projectId.value)}/bugs/new?runCase=${encodeURIComponent(c.id)}&run=${encodeURIComponent(runId.value)}`;
});

const pageDocumentTitle = computed(() => {
  if (status.value === "not_found") return "Run not found";
  return runName.value || "Run";
});

watch(
  pageDocumentTitle,
  (title) => {
    document.title = `${title} | testdesk`;
  },
  { immediate: true },
);

watch(shortcutsEnabled, (enabled) => {
  writeShortcutsPref(enabled);
});

function hasThai(text: string): boolean {
  return THAI_RE.test(text);
}

async function announce(message: string): Promise<void> {
  announcement.value = "";
  await nextTick();
  announcement.value = message;
}

function toCaseState(rc: RunCase): CaseState {
  return {
    id: rc.id,
    caseId: rc.caseId,
    title: rc.title,
    preconditions: rc.preconditions,
    steps: rc.steps,
    expectedResult: rc.expectedResult,
    priority: rc.priority,
    result: rc.result,
    savedResult: rc.result,
    savedNote: rc.note,
    noteDraft: rc.note,
    version: rc.version,
    updatedBy: rc.updatedBy,
    updatedAt: rc.updatedAt,
    bugIds: rc.bugIds ?? [],
    saving: false,
    conflict: null,
  };
}

function applyRunDetail(detail: RunDetail, preserveCurrentCaseId?: string | null): void {
  runName.value = detail.name;
  runType.value = detail.type;
  runStatus.value = detail.status;
  runCreatedBy.value = detail.createdBy;
  caseStates.value = detail.cases.map(toCaseState);

  const requestedId =
    preserveCurrentCaseId !== undefined
      ? preserveCurrentCaseId
      : typeof route.query.case === "string"
        ? route.query.case
        : null;

  let nextIdx: number | null = null;
  if (requestedId) {
    const match = caseStates.value.findIndex((c) => c.id === requestedId);
    if (match >= 0) nextIdx = match;
  }
  if (nextIdx === null && caseStates.value.length > 0) {
    const firstUntested = caseStates.value.findIndex((c) => c.result === "untested");
    nextIdx = firstUntested >= 0 ? firstUntested : 0;
  }
  currentIndex.value = nextIdx;
  syncCaseQuery(nextIdx);
}

function syncCaseQuery(idx: number | null): void {
  if (status.value !== "ready" && caseStates.value.length === 0) return;
  const targetId = idx !== null ? (caseStates.value[idx]?.id ?? null) : null;
  const existing = typeof route.query.case === "string" ? route.query.case : null;
  if (targetId === existing) return;

  const query: LocationQueryRaw = { ...route.query };
  if (targetId) {
    query.case = targetId;
  } else {
    delete query.case;
  }
  void router.replace({ query });
}

function selectCase(idx: number | null, userInitiated = true): void {
  if (userInitiated) {
    navigationSeq += 1;
  }
  currentIndex.value = idx;
  syncCaseQuery(idx);
}

watch(
  () => route.query.case,
  (nextCaseParam) => {
    if (status.value !== "ready") return;
    if (typeof nextCaseParam !== "string") return;
    if (currentCase.value?.id === nextCaseParam) return;
    const idx = caseStates.value.findIndex((c) => c.id === nextCaseParam);
    if (idx >= 0) {
      navigationSeq += 1;
      currentIndex.value = idx;
    }
  },
);

async function loadRun(preserveCurrentCaseId?: string | null): Promise<void> {
  const pid = projectId.value;
  const rid = runId.value;
  if (!pid || !rid) return;

  const token = ++loadToken;
  const silentReload = preserveCurrentCaseId !== undefined;
  if (!silentReload) {
    status.value = "loading";
    loadError.value = null;
    caseStates.value = [];
    currentIndex.value = null;
    lastUndo.value = null;
    announcement.value = "";
    closeDialogOpen.value = false;
    closeError.value = "";
  }

  try {
    const detail = await api.getRun(pid, rid);
    if (token !== loadToken || unmounted) return;
    applyRunDetail(detail, preserveCurrentCaseId);
    status.value = "ready";
    loadError.value = null;
  } catch (err) {
    if (token !== loadToken || unmounted) return;
    if (err instanceof ApiError && err.status === 401) return;
    if (err instanceof ApiError && err.status === 404) {
      status.value = "not_found";
      return;
    }
    if (!silentReload) {
      status.value = "error";
      loadError.value = "Could not load this run. Please try again.";
    }
  }
}

watch(
  [projectId, runId],
  () => {
    void loadRun();
  },
  { immediate: true },
);

function applyConflict(c: CaseState, current: RunCase): void {
  c.result = current.result;
  c.savedResult = current.result;
  c.savedNote = current.note;
  c.version = current.version;
  c.updatedBy = current.updatedBy;
  c.updatedAt = current.updatedAt;
  c.bugIds = current.bugIds ?? c.bugIds;
  c.conflict = {
    updatedBy: current.updatedBy,
    result: current.result,
    note: current.note,
  };
  if (lastUndo.value?.caseId === c.id) {
    lastUndo.value = null;
  }
}

function conflictMessage(conflict: ConflictNotice): string {
  const actor = conflict.updatedBy ?? "Another tester";
  const resultWord = RESULT_LABEL[conflict.result].toLowerCase();
  if (conflict.note) {
    return `${actor} set this case to ${resultWord} with note: "${conflict.note}". Choose a result again to save over it.`;
  }
  return `${actor} set this case to ${resultWord}. Choose a result again to save over it.`;
}

async function handleRunClosedConflict(): Promise<void> {
  runStatus.value = "closed";
  lastUndo.value = null;
  const keepId = currentCase.value?.id ?? null;
  await loadRun(keepId);
}

function trackInFlight(caseId: string, work: Promise<void>): Promise<void> {
  inFlightByCase.set(caseId, work);
  void work.finally(() => {
    if (inFlightByCase.get(caseId) === work) {
      inFlightByCase.delete(caseId);
    }
  });
  return work;
}

async function setCaseResult(index: number, newResult: SetResult): Promise<void> {
  if (isClosed.value) return;
  const c = caseStates.value[index];
  if (!c || c.saving) return;

  const pid = projectId.value;
  const rid = runId.value;
  if (!pid || !rid) return;

  const requestToken = loadToken;
  const prevSavedResult = c.savedResult;
  const prevSavedNote = c.savedNote;
  const sentNote = c.noteDraft;
  const sentVersion = c.version;

  c.result = newResult;
  c.saving = true;
  c.conflict = null;

  const undoEntry: UndoEntry = {
    caseId: c.id,
    prevResult: prevSavedResult,
    prevNote: prevSavedNote,
  };
  lastUndo.value = undoEntry;

  const leftAfter = caseStates.value.filter((item) => item.result === "untested").length;
  void announce(`${c.title} ${RESULT_LABEL[newResult].toLowerCase()}. ${leftAfter} left`);

  const navBefore = navigationSeq;
  if (newResult !== "fail") {
    const nextIdx = nextUntested(
      caseStates.value.map((item) => item.result),
      index,
    );
    selectCase(nextIdx, false);
    if (nextIdx === null) {
      void nextTick(() => doneHeadingRef.value?.focus());
    }
  }

  const work = (async () => {
    try {
      const saved = await api.setResult(pid, rid, c.id, {
        result: newResult,
        note: sentNote,
        version: sentVersion,
      });
      if (requestToken !== loadToken || unmounted) return;
      c.result = saved.result;
      c.savedResult = saved.result;
      c.savedNote = saved.note;
      c.version = saved.version;
      c.updatedBy = saved.updatedBy;
      c.updatedAt = saved.updatedAt;
      c.bugIds = saved.bugIds ?? c.bugIds;
      if (c.noteDraft === sentNote) {
        c.noteDraft = saved.note;
      }
      c.saving = false;
    } catch (err) {
      if (requestToken !== loadToken || unmounted) return;
      c.saving = false;
      if (err instanceof ApiError) {
        if (err.status === 401) return;
        if (err.status === 409 && err.code === "version_conflict" && err.current) {
          applyConflict(c, err.current);
          if (navigationSeq === navBefore) {
            selectCase(index, false);
          }
          return;
        }
        if (err.status === 409 && err.code === "run_closed") {
          c.result = prevSavedResult;
          await handleRunClosedConflict();
          return;
        }
      }
      c.result = prevSavedResult;
      if (lastUndo.value === undoEntry) {
        lastUndo.value = null;
      }
      if (navigationSeq === navBefore) {
        selectCase(index, false);
      }
      void announce("Could not save result. Please try again.");
    }
  })();

  await trackInFlight(c.id, work);
}

async function saveNoteOnly(): Promise<void> {
  if (isClosed.value) return;
  const idx = currentIndex.value;
  if (idx === null) return;
  const c = caseStates.value[idx];
  if (!c || c.saving || c.result === "untested") return;

  const pid = projectId.value;
  const rid = runId.value;
  if (!pid || !rid) return;

  const requestToken = loadToken;
  const sentResult = c.result;
  const sentNote = c.noteDraft;
  const sentVersion = c.version;

  c.saving = true;
  c.conflict = null;

  const work = (async () => {
    try {
      const saved = await api.setResult(pid, rid, c.id, {
        result: sentResult,
        note: sentNote,
        version: sentVersion,
      });
      if (requestToken !== loadToken || unmounted) return;
      c.result = saved.result;
      c.savedResult = saved.result;
      c.savedNote = saved.note;
      c.version = saved.version;
      c.updatedBy = saved.updatedBy;
      c.updatedAt = saved.updatedAt;
      c.bugIds = saved.bugIds ?? c.bugIds;
      if (c.noteDraft === sentNote) {
        c.noteDraft = saved.note;
      }
      c.saving = false;
      void announce("Note saved");
    } catch (err) {
      if (requestToken !== loadToken || unmounted) return;
      c.saving = false;
      if (err instanceof ApiError) {
        if (err.status === 401) return;
        if (err.status === 409 && err.code === "version_conflict" && err.current) {
          applyConflict(c, err.current);
          return;
        }
        if (err.status === 409 && err.code === "run_closed") {
          await handleRunClosedConflict();
          return;
        }
      }
      void announce("Could not save note. Please try again.");
    }
  })();

  await trackInFlight(c.id, work);
}

async function handleUndo(): Promise<void> {
  if (isClosed.value || !lastUndo.value) return;
  const entry = lastUndo.value;

  const pending = inFlightByCase.get(entry.caseId);
  if (pending) {
    await pending;
  }
  if (unmounted || isClosed.value || lastUndo.value !== entry) return;

  const idx = caseStates.value.findIndex((item) => item.id === entry.caseId);
  if (idx < 0) {
    lastUndo.value = null;
    return;
  }
  const c = caseStates.value[idx]!;
  if (c.saving) return;

  const pid = projectId.value;
  const rid = runId.value;
  if (!pid || !rid) return;

  const requestToken = loadToken;
  const prevResult = c.savedResult;
  const prevDraft = c.noteDraft;
  const sentVersion = c.version;

  lastUndo.value = null;
  c.result = entry.prevResult;
  c.noteDraft = entry.prevNote;
  c.saving = true;
  c.conflict = null;

  const wasFocusedOnUndo = document.activeElement?.getAttribute("data-undo-btn") === "true";
  selectCase(idx, true);
  void announce(`${c.title} is ${RESULT_LABEL[entry.prevResult].toLowerCase()} again`);
  if (wasFocusedOnUndo) {
    void nextTick(() => stopsRef.value?.focusCurrent());
  }

  const work = (async () => {
    try {
      const saved = await api.setResult(pid, rid, c.id, {
        result: entry.prevResult,
        note: entry.prevNote,
        version: sentVersion,
      });
      if (requestToken !== loadToken || unmounted) return;
      c.result = saved.result;
      c.savedResult = saved.result;
      c.savedNote = saved.note;
      c.version = saved.version;
      c.updatedBy = saved.updatedBy;
      c.updatedAt = saved.updatedAt;
      c.bugIds = saved.bugIds ?? c.bugIds;
      if (c.noteDraft === entry.prevNote) {
        c.noteDraft = saved.note;
      }
      c.saving = false;
    } catch (err) {
      if (requestToken !== loadToken || unmounted) return;
      c.saving = false;
      if (err instanceof ApiError) {
        if (err.status === 401) return;
        if (err.status === 409 && err.code === "version_conflict" && err.current) {
          applyConflict(c, err.current);
          return;
        }
        if (err.status === 409 && err.code === "run_closed") {
          c.result = prevResult;
          await handleRunClosedConflict();
          return;
        }
      }
      c.result = prevResult;
      c.noteDraft = prevDraft;
      void announce("Could not undo. Please try again.");
    }
  })();

  await trackInFlight(c.id, work);
}

async function failAtStep(stepNumber: number): Promise<void> {
  const c = currentCase.value;
  if (!c || isClosed.value) return;
  const prefix = `Step ${stepNumber}: `;
  if (!c.noteDraft) {
    c.noteDraft = prefix;
  } else if (/^Step \d+:\s*/.test(c.noteDraft)) {
    c.noteDraft = c.noteDraft.replace(/^Step \d+:\s*/, prefix);
  } else {
    c.noteDraft = `${prefix}${c.noteDraft}`;
  }
  await nextTick();
  const textarea = noteTextareaRef.value;
  if (textarea) {
    textarea.focus();
    const end = textarea.value.length;
    textarea.setSelectionRange(end, end);
  }
}

async function goToNextUntested(): Promise<void> {
  const from = currentIndex.value ?? -1;
  const nextIdx = nextUntested(
    caseStates.value.map((c) => c.result),
    from,
  );
  selectCase(nextIdx, true);
  await nextTick();
  if (nextIdx === null) {
    doneHeadingRef.value?.focus();
  } else {
    caseHeadingRef.value?.focus();
  }
}

function openCloseDialog(): void {
  closeError.value = "";
  closeDialogOpen.value = true;
}

function closeCloseDialog(): void {
  if (closing.value) return;
  closeDialogOpen.value = false;
}

function focusCloseCancel(): void {
  closeCancelRef.value?.focus();
}

async function confirmCloseRun(): Promise<void> {
  if (closeInFlight || !projectId.value || !runId.value) return;
  closeInFlight = true;
  closing.value = true;
  closeError.value = "";
  const pid = projectId.value;
  const rid = runId.value;
  try {
    const closed = await api.closeRun(pid, rid);
    if (unmounted) return;
    closeDialogOpen.value = false;
    lastUndo.value = null;
    const keepId = currentCase.value?.id ?? null;
    applyRunDetail(closed, keepId);
    void announce("This run is closed");
    await nextTick();
    runHeadingRef.value?.focus();
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return;
    closeError.value = "Could not close this run. Please try again.";
  } finally {
    closeInFlight = false;
    closing.value = false;
  }
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (status.value !== "ready" || isClosed.value || !shortcutsEnabled.value) return;
  if (closeDialogOpen.value || discardDialogOpen.value) return;
  if (document.querySelector("dialog[open]")) return;
  if (event.defaultPrevented) return;

  const action = runKey(event);
  if (!action) return;

  if (action === "next" || action === "previous") {
    event.preventDefault();
    if (event.repeat || caseStates.value.length === 0) return;
    const total = caseStates.value.length;
    const nextIdx =
      currentIndex.value === null
        ? action === "previous"
          ? total - 1
          : 0
        : Math.min(Math.max(currentIndex.value + (action === "next" ? 1 : -1), 0), total - 1);
    selectCase(nextIdx, true);
    return;
  }

  if (event.repeat) return;

  if (action === "undo") {
    event.preventDefault();
    void handleUndo();
    return;
  }

  if (currentIndex.value === null) return;
  event.preventDefault();
  void setCaseResult(currentIndex.value, action);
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
  if (!auth.user || allowLeaveOnce || !hasUnsavedNotes.value) {
    allowLeaveOnce = false;
    return true;
  }
  const discard = await askDiscard();
  if (discard) {
    for (const c of caseStates.value) {
      c.noteDraft = c.savedNote;
    }
  }
  return discard;
}

onBeforeRouteLeave(() => guardNavigation());

onBeforeRouteUpdate((to, from) => {
  if (
    to.name === from.name &&
    to.params.projectId === from.params.projectId &&
    to.params.runId === from.params.runId
  ) {
    return true;
  }
  return guardNavigation();
});

function handleBeforeUnload(event: BeforeUnloadEvent): void {
  if (!hasUnsavedNotes.value) return;
  event.preventDefault();
  event.returnValue = "";
}

onMounted(() => {
  window.addEventListener("keydown", onWindowKeydown);
  window.addEventListener("beforeunload", handleBeforeUnload);
});

onBeforeUnmount(() => {
  unmounted = true;
  window.removeEventListener("keydown", onWindowKeydown);
  window.removeEventListener("beforeunload", handleBeforeUnload);
  if (pendingDiscardResolve) {
    pendingDiscardResolve(false);
    pendingDiscardResolve = null;
  }
});
</script>

<template>
  <template v-if="status === 'not_found'">
    <PageHeader title="Run not found" />
    <div class="page-body">
      <p class="stop-line" data-stop>This run does not exist or has been deleted.</p>
      <RouterLink :to="runsListPath" class="btn not-found-back">Back to runs</RouterLink>
    </div>
  </template>

  <template v-else-if="status === 'loading' || status === 'error'">
    <PageHeader title="Run" />
    <div class="page-body">
      <AsyncState
        :loading="status === 'loading'"
        :error="loadError"
        :empty="false"
        @retry="loadRun()"
      />
    </div>
  </template>

  <div v-else class="run-layout run-detail-layout" :class="{ 'has-fixed-sign': !isClosed && currentCase !== null }">
    <section class="case-panel run-detail-case" aria-label="Current case">
      <header class="run-header">
        <div class="run-title-group">
          <h1 ref="runHeadingRef" tabindex="-1" class="run-name wrap-anywhere">{{ runName }}</h1>
          <p class="run-meta muted">
            <span>{{ runType }}</span>
            <span aria-hidden="true">·</span>
            <span>{{ runCreatedBy }}</span>
          </p>
        </div>

        <div class="run-header-right">
          <p class="run-left id">{{ untestedCount }} left</p>
          <div class="run-header-actions">
            <a v-if="exportUrl" :href="exportUrl" download class="btn btn-sm">Export CSV</a>
            <button
              v-if="!isClosed"
              type="button"
              class="btn btn-sm"
              @click="openCloseDialog"
            >
              Close run
            </button>
          </div>
        </div>
      </header>

      <p v-if="isClosed" class="alert plate closed-banner" role="status">
        This run is closed
      </p>

      <template v-if="currentCase && currentIndex !== null">
        <h2
          ref="caseHeadingRef"
          tabindex="-1"
          class="case-title wrap-anywhere"
          :class="{ 'is-long': currentCase.title.length > 26 }"
          :lang="hasThai(currentCase.title) ? 'th' : undefined"
        >
          {{ currentCase.title }}
        </h2>

        <p v-if="isClosed" class="closed-result">
          Result: <strong>{{ RESULT_LABEL[currentCase.result] }}</strong>
          <span v-if="currentCase.updatedBy" class="muted"> · {{ currentCase.updatedBy }}</span>
        </p>

        <section v-if="currentCase.preconditions" class="case-block">
          <h3 class="block-heading">Preconditions</h3>
          <p class="block-text wrap-anywhere">{{ currentCase.preconditions }}</p>
        </section>

        <section v-if="currentCase.steps.length > 0" class="case-block">
          <h3 class="block-heading">Steps</h3>
          <ol class="step-list">
            <li v-for="(step, idx) in currentCase.steps" :key="idx" class="step-row">
              <div class="step-header">
                <span class="step-num id">Step {{ idx + 1 }}</span>
                <button
                  v-if="!isClosed"
                  type="button"
                  class="btn btn-sm step-fail-btn"
                  :aria-label="`Step ${idx + 1} fails here`"
                  @click="failAtStep(idx + 1)"
                >
                  Fails here
                </button>
              </div>
              <dl class="step-dl">
                <div>
                  <dt>Do this</dt>
                  <dd class="wrap-anywhere">{{ step.action }}</dd>
                </div>
                <div v-if="step.expected">
                  <dt>You should see</dt>
                  <dd class="wrap-anywhere">{{ step.expected }}</dd>
                </div>
              </dl>
            </li>
          </ol>
        </section>

        <section v-if="currentCase.expectedResult" class="case-block">
          <h3 class="block-heading">Expected result</h3>
          <p class="block-text wrap-anywhere">{{ currentCase.expectedResult }}</p>
        </section>

        <section v-if="!isClosed" class="note-section">
          <FormField id="run-case-note" label="Note">
            <template #default="{ inputId }">
              <textarea
                :id="inputId"
                ref="noteTextareaRef"
                v-model="currentNoteDraft"
                rows="3"
                :maxlength="NOTE_MAX"
                class="textarea"
              />
            </template>
          </FormField>

          <div
            v-if="currentCase.result === 'fail' || (currentCase.result !== 'untested' && currentCase.noteDraft !== currentCase.savedNote)"
            class="fail-actions"
          >
            <button
              type="button"
              class="btn"
              :disabled="currentCase.saving"
              @click="saveNoteOnly"
            >
              {{ currentCase.saving ? "Saving note" : "Save note" }}
            </button>
            <button
              v-if="currentCase.result === 'fail'"
              type="button"
              class="btn"
              @click="goToNextUntested"
            >
              Next untested
            </button>
            <RouterLink
              v-if="currentCase.result === 'fail' && createBugHref"
              :to="createBugHref"
              class="btn btn-primary"
            >
              Create bug
            </RouterLink>
            <span v-if="currentCase.bugIds.length > 0" class="id muted bug-count">
              {{ currentCase.bugIds.length === 1 ? "1 bug" : `${currentCase.bugIds.length} bugs` }}
            </span>
          </div>
        </section>

        <template v-else>
          <section v-if="currentCase.savedNote" class="case-block">
            <h3 class="block-heading">Note</h3>
            <p class="block-text wrap-anywhere">{{ currentCase.savedNote }}</p>
          </section>

          <div v-if="currentCase.result === 'fail'" class="fail-actions">
            <RouterLink
              v-if="createBugHref"
              :to="createBugHref"
              class="btn btn-primary"
            >
              Create bug
            </RouterLink>
            <span v-if="currentCase.bugIds.length > 0" class="id muted bug-count">
              {{ currentCase.bugIds.length === 1 ? "1 bug" : `${currentCase.bugIds.length} bugs` }}
            </span>
          </div>
        </template>

        <div
          v-if="currentCase.conflict"
          class="alert plate conflict-alert"
          role="alert"
        >
          {{ conflictMessage(currentCase.conflict) }}
        </div>

        <div v-if="!isClosed" class="run-sign-bar" :aria-busy="currentCase.saving ? 'true' : undefined">
          <ResultButtons
            :result="currentCase.result"
            @set="setCaseResult(currentIndex, $event)"
          />
        </div>

        <div v-if="!isClosed" class="controls-footer">
          <div class="shortcuts-toggle">
            <input
              id="run-shortcuts"
              v-model="shortcutsEnabled"
              type="checkbox"
              class="shortcuts-checkbox"
            />
            <label for="run-shortcuts">Keyboard shortcuts</label>
          </div>
          <p class="keys-hint muted">P F B S set result, arrows move, U undoes</p>
          <button
            v-if="lastUndo"
            type="button"
            class="btn btn-sm"
            data-undo-btn="true"
            @click="handleUndo"
          >
            Undo
          </button>
        </div>
      </template>

      <template v-else>
        <h2 ref="doneHeadingRef" tabindex="-1" class="case-title">
          {{ rate.percent === null ? "No results" : `${rate.percent}% passed` }}
        </h2>
        <div class="done-summary">
          <p v-if="rate.percent !== null">
            {{ rate.passed }} of {{ rate.ran }} {{ rate.ran === 1 ? "case" : "cases" }} that ran passed. Skipped cases are not counted.
          </p>
          <p v-else>Every case was skipped, so there is no pass rate.</p>
          <p v-if="summaryCountsText" class="muted">{{ summaryCountsText }}</p>
        </div>
        <div v-if="!isClosed && lastUndo" class="fail-actions">
          <button
            type="button"
            class="btn"
            data-undo-btn="true"
            @click="handleUndo"
          >
            Undo
          </button>
        </div>
      </template>

      <p class="run-live muted wrap-anywhere" aria-live="polite" aria-atomic="true">{{ announcement }}</p>
    </section>

    <RunStops
      ref="stopsRef"
      class="run-stops run-detail-stops"
      :items="stopItems"
      :current="currentIndex"
      label="Cases in this run"
      @select="selectCase($event, true)"
    >
      <template #default="{ index }">
        <span
          class="stop-title run-detail-stop-title wrap-anywhere"
          :lang="hasThai(caseStates[index]?.title ?? '') ? 'th' : undefined"
        >
          {{ caseStates[index]?.title }}
          <span v-if="caseStates[index]?.saving" class="stop-meta muted"> · Saving</span>
        </span>
      </template>
    </RunStops>
  </div>

  <AppDialog
    v-if="!isClosed"
    :open="closeDialogOpen"
    title="Close run"
    @opened="focusCloseCancel"
    @close="closeCloseDialog"
  >
    <div class="dialog-content">
      <div class="alert-region" aria-live="polite" aria-atomic="true">
        <p v-if="closeError" class="alert plate">{{ closeError }}</p>
      </div>
      <p v-if="untestedCount > 0">
        {{ untestedCount }} untested {{ untestedCount === 1 ? "case remains" : "cases remain" }}. Closing this run makes it read-only.
      </p>
      <p v-else>
        All cases have a result. Closing this run makes it read-only.
      </p>
      <div class="dialog-actions">
        <button
          ref="closeCancelRef"
          type="button"
          class="btn"
          :disabled="closing"
          @click="closeCloseDialog"
        >
          Cancel
        </button>
        <button
          type="button"
          class="btn btn-primary"
          :disabled="closing"
          @click="confirmCloseRun"
        >
          {{ closing ? "Closing" : "Close run" }}
        </button>
      </div>
    </div>
  </AppDialog>

  <AppDialog
    :open="discardDialogOpen"
    title="Unsaved note"
    @opened="focusKeepEditing"
    @close="handleKeepEditing"
  >
    <div class="dialog-content">
      <p>You have an unsaved note on this run. Leave without saving it?</p>
      <div class="dialog-actions">
        <button
          ref="keepEditingRef"
          type="button"
          class="btn btn-primary"
          @click="handleKeepEditing"
        >
          Keep editing
        </button>
        <button
          type="button"
          class="btn"
          @click="handleConfirmDiscard"
        >
          Discard
        </button>
      </div>
    </div>
  </AppDialog>
</template>

<style scoped>
.not-found-back {
  margin-top: var(--space-4);
}

/* Desktop (default, shell line straight down from Runs nav stop):
   left of line = stop titles, on line = stop buttons, right of line = sticky current case */
.run-layout {
  display: grid;
  grid-template-columns: calc(var(--spine) + var(--reach)) minmax(0, 1fr);
  padding: 0 var(--page-gutter) var(--space-12) 0;
}

.run-stops {
  grid-column: 1;
  grid-row: 1;
  min-width: 0;
  padding-top: var(--space-6);
}

.run-stops :deep(li) {
  position: relative;
  display: grid;
  grid-template-columns: calc(var(--spine) - var(--reach)) calc(2 * var(--reach));
  align-items: center;
  min-height: 52px;
  padding-block: var(--space-1);
}

.run-stops :deep(li button) {
  grid-column: 2;
  grid-row: 1;
  justify-self: center;
  z-index: 1;
}

.run-stops :deep(li.is-current button) {
  width: 42px;
  height: 58px;
  border-radius: 12px;
  background-color: var(--color-text);
}

.run-stops :deep(li.is-current button:focus-visible) {
  border-radius: 12px;
}

.stop-title {
  grid-column: 1;
  grid-row: 1;
  min-width: 0;
  padding-left: var(--page-gutter);
  padding-right: var(--space-2);
  font-size: var(--font-size-xs);
  line-height: 1.25;
  text-align: right;
}

.run-stops :deep(li.is-current) .stop-title {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
}

.stop-meta {
  font-weight: var(--font-weight-medium);
  white-space: nowrap;
}

.case-panel {
  grid-column: 2;
  grid-row: 1;
  position: sticky;
  top: 0;
  align-self: start;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
  max-width: 860px;
  max-height: 100dvh;
  overflow-y: auto;
  padding: var(--header-top) 0 var(--space-6) var(--space-8);
}

.run-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-4);
}

.run-title-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.run-header-right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
}

.run-name {
  font-size: var(--font-size-lg);
  line-height: var(--font-line-height-snug);
  letter-spacing: -0.01em;
}

.run-meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  font-size: var(--font-size-xs);
}

.run-left {
  flex: none;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
}

.run-header-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}

.closed-banner {
  margin: 0;
}

.case-title {
  padding-bottom: 0.06em;
  font-size: clamp(2rem, 4.2vw, 3.25rem);
  line-height: 1.06;
  letter-spacing: var(--font-tracking-tight);
}

.case-title.is-long {
  font-size: clamp(1.625rem, 3.2vw, 2.5rem);
  line-height: 1.12;
}

.case-title:lang(th) {
  line-height: 1.26;
  letter-spacing: -0.01em;
}

.closed-result {
  font-size: var(--font-size-md);
}

.case-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.block-heading {
  padding-top: var(--space-2);
  border-top: 2px solid var(--color-text);
  font-size: var(--font-size-sm);
  line-height: var(--font-line-height-snug);
}

.block-text {
  font-weight: var(--font-weight-regular);
  white-space: pre-line;
}

.step-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.step-row {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding-bottom: var(--space-3);
  border-bottom: 1px solid var(--color-rule);
}

.step-row:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}

.step-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.step-num {
  font-weight: var(--font-weight-bold);
}

.step-dl {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--space-6);
}

.step-dl > div {
  min-width: 0;
}

.step-dl dt {
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  color: var(--color-text-muted);
}

.step-dl dd {
  margin-top: var(--space-1);
  font-weight: var(--font-weight-regular);
  white-space: pre-line;
}

.note-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.fail-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
}

.bug-count {
  font-size: var(--font-size-sm);
}

.conflict-alert {
  margin: 0;
}

.controls-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3) var(--space-5);
}

.shortcuts-toggle {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--control-height-sm);
}

.shortcuts-checkbox {
  width: 20px;
  height: 20px;
  margin: 0;
  cursor: pointer;
}

.shortcuts-toggle label {
  font-weight: var(--font-weight-bold);
  cursor: pointer;
}

.keys-hint {
  font-size: var(--font-size-xs);
}

.done-summary {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  max-width: 52ch;
  font-size: var(--font-size-md);
}

.run-live {
  min-height: 1.5em;
  font-size: var(--font-size-xs);
}

@media (max-width: 960px) {
  .step-dl {
    grid-template-columns: 1fr;
    gap: var(--space-3);
  }
}

/* Phone: current case first, result sign fixed at bottom, list of stops below the case */
@media (width < 768px) {
  .run-layout {
    grid-template-columns: minmax(0, 1fr);
    padding: 0 0 var(--space-12) 0;
  }

  .run-layout.has-fixed-sign {
    padding-bottom: 180px;
  }

  .case-panel {
    grid-column: 1;
    grid-row: 1;
    position: static;
    max-width: none;
    max-height: none;
    overflow: visible;
    padding: var(--header-top) var(--page-gutter) var(--space-6) var(--hang);
    gap: var(--space-4);
  }

  .run-sign-bar {
    position: fixed;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 10;
  }

  .keys-hint {
    display: none;
  }

  .run-stops {
    grid-column: 1;
    grid-row: 2;
    padding-top: var(--space-2);
    padding-right: var(--page-gutter);
  }

  .run-stops :deep(li) {
    grid-template-columns: calc(2 * var(--spine)) minmax(0, 1fr);
  }

  .run-stops :deep(li button) {
    grid-column: 1;
  }

  .stop-title {
    grid-column: 2;
    padding-left: 0;
    padding-right: 0;
    font-size: var(--font-size-sm);
    text-align: left;
  }
}
</style>

<style>
/* When AppShell turns the line to the left edge on medium screens (768-920 px),
   stop titles sit to the right of the stop button rather than to the left of the line. */
@media (min-width: 768px) {
  .app-shell.is-turned .run-detail-layout {
    grid-template-columns: clamp(232px, 30vw, 280px) minmax(0, 1fr);
  }

  .app-shell.is-turned .run-detail-stops {
    padding-top: var(--header-top);
  }

  .app-shell.is-turned .run-detail-stops li {
    grid-template-columns: calc(2 * var(--spine)) minmax(0, 1fr);
  }

  .app-shell.is-turned .run-detail-stops li button {
    grid-column: 1;
  }

  .app-shell.is-turned .run-detail-stop-title {
    grid-column: 2;
    padding-left: 0;
    padding-right: var(--space-2);
    text-align: left;
  }

  .app-shell.is-turned .run-detail-case {
    padding-left: var(--space-6);
  }
}

@media (width < 768px) {
  html:has(.run-sign-bar) {
    scroll-padding-bottom: 160px;
  }
}
</style>
