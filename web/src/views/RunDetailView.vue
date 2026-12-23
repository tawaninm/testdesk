<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter, type LocationQueryRaw } from "vue-router";
import {
  api,
  ApiError,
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
import { langOf } from "../components/lang.ts";
import MixedText from "../components/MixedText.vue";
import PageHeader from "../components/PageHeader.vue";
import ResultButtons from "../run/ResultButtons.vue";
import {
  countsInWords,
  nextUntested,
  passRate,
  RESULT_LABEL,
  RUN_TYPE_LABEL,
  runKey,
  type SetResult,
} from "../run/results.ts";
import RunStops, { type RunStop } from "../run/RunStops.vue";
import { useAuthStore } from "../stores/auth.ts";
import { useProjectsStore } from "../stores/projects.ts";
import { useTourStore } from "../stores/tour.ts";
import { useUnsavedStore } from "../stores/unsaved.ts";
import { useUnsavedGuard } from "../unsaved/useUnsavedGuard.ts";
import { IconBack, IconBug, IconCancel, IconClose, IconDownload, IconForward, IconSave, IconUndo } from "../icons.ts";
import ResultMark from "../run/ResultMark.vue";

interface ConflictNotice {
  updatedBy: string | null;
  result: Result;
  note: string;
}

interface CaseState {
  id: string;
  title: string;
  preconditions: string;
  steps: Step[];
  expectedResult: string;
  result: Result;
  savedResult: Result;
  savedNote: string;
  noteDraft: string;
  version: number;
  updatedBy: string | null;
  bugs: RunCase["bugs"];
  saving: boolean;
  conflict: ConflictNotice | null;
}

/** `stale`: the page is gone or shows another run, so the answer does not matter any more. */
type SaveOutcome = "saved" | "conflict" | "closed" | "failed" | "stale";

interface UndoEntry {
  caseId: string;
  prevResult: Result;
  prevNote: string;
}

const SHORTCUTS_STORAGE_KEY = "testdesk.run.shortcuts";
const NOTE_MAX = 2000;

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
const unsaved = useUnsavedStore();
const tour = useTourStore();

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

const casePanelRef = ref<HTMLElement | null>(null);
const runHeadingRef = ref<HTMLHeadingElement | null>(null);
const caseHeadingRef = ref<HTMLHeadingElement | null>(null);
const doneHeadingRef = ref<HTMLHeadingElement | null>(null);
const failActionsRef = ref<HTMLElement | null>(null);
const noteTextareaRef = ref<HTMLTextAreaElement | null>(null);
const stopsRef = ref<InstanceType<typeof RunStops> | null>(null);

const inFlightByCase = new Map<string, Promise<SaveOutcome>>();
let loadToken = 0;
let navigationSeq = 0;
let unmounted = false;

const isClosed = computed(() => runStatus.value === "closed");

const currentCase = computed<CaseState | null>(() => {
  const idx = currentIndex.value;
  if (idx === null) return null;
  return caseStates.value[idx] ?? null;
});

const hasSign = computed(() => !isClosed.value && currentCase.value !== null);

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
  const counts: Record<Result, number> = { pass: 0, fail: 0, blocked: 0, skipped: 0, untested: 0 };
  for (const c of caseStates.value) counts[c.result] += 1;
  return countsInWords(counts);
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
    navigationSeq += 1; // typing is a move: a late answer must not put another case under the cursor
    c.noteDraft = value;
  },
});

const createBugHref = computed(() => {
  const c = currentCase.value;
  if (!c || !projectId.value || !runId.value) return "";
  return `/projects/${encodeURIComponent(projectId.value)}/bugs/new?runCase=${encodeURIComponent(c.id)}&run=${encodeURIComponent(runId.value)}`;
});

function bugPath(bugId: string): string {
  return `/projects/${encodeURIComponent(projectId.value)}/bugs/${encodeURIComponent(bugId)}`;
}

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

async function announce(message: string): Promise<void> {
  announcement.value = "";
  await nextTick();
  announcement.value = message;
}

function toCaseState(rc: RunCase): CaseState {
  return {
    id: rc.id,
    title: rc.title,
    preconditions: rc.preconditions,
    steps: rc.steps,
    expectedResult: rc.expectedResult,
    result: rc.result,
    savedResult: rc.result,
    savedNote: rc.note,
    noteDraft: rc.note,
    version: rc.version,
    updatedBy: rc.updatedBy,
    bugs: rc.bugs,
    saving: false,
    conflict: null,
  };
}

function applyRunDetail(detail: RunDetail, preserveCurrentCaseId?: string | null): void {
  runName.value = detail.name;
  runType.value = detail.type;
  runStatus.value = detail.status;
  runCreatedBy.value = detail.createdBy;
  // A note that was typed but not saved stays with its case, also when the run turns out to be closed
  const typed = new Map(caseStates.value.filter((c) => c.noteDraft !== c.savedNote).map((c) => [c.id, c.noteDraft]));
  caseStates.value = detail.cases.map((rc) => {
    const c = toCaseState(rc);
    return { ...c, noteDraft: typed.get(c.id) ?? c.noteDraft };
  });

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
    // Every case has a result: the pass rate. A closed run is there to be read, from its first case
    nextIdx = firstUntested >= 0 ? firstUntested : isClosed.value ? 0 : null;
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

/** A new case starts at its title, with its stop on screen. */
watch(
  () => currentCase.value?.id,
  () => {
    const panel = casePanelRef.value;
    const title = caseHeadingRef.value;
    if (!panel) return;
    panel.scrollTop = 0;
    if (getComputedStyle(panel).position === "sticky") {
      stopsRef.value?.showCurrent();
    } else if (title && title.getBoundingClientRect().top < 0) {
      title.scrollIntoView({ block: "start" });
    }
  },
  { flush: "post" },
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
    if (silentReload) return;
    await nextTick();
    if (token !== loadToken || unmounted) return;
    // The link that led here is gone, and with it the focus
    if (window.history.state?.back && document.activeElement === document.body) runHeadingRef.value?.focus();
    if (hasSign.value) tour.offer("run");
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
  if (c.noteDraft === c.savedNote) c.noteDraft = current.note; // nothing typed, so nothing of ours to save over theirs
  c.result = current.result;
  c.savedResult = current.result;
  c.savedNote = current.note;
  c.version = current.version;
  c.updatedBy = current.updatedBy;
  c.bugs = current.bugs;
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
    return `${actor} set this case to ${resultWord} with note: “${conflict.note}”. Choose a result again to save over it.`;
  }
  return `${actor} set this case to ${resultWord}. Choose a result again to save over it.`;
}

/** On the result sign, where the tester looks; the notice in the page can be out of sight. */
function announceConflict(c: CaseState): void {
  const what = `${c.title} was not saved: ${c.updatedBy ?? "another tester"} set it to ${RESULT_LABEL[c.result].toLowerCase()} first.`;
  void announce(currentCase.value === c ? `${what} Choose a result again to save over it.` : what);
}

async function handleRunClosedConflict(c: CaseState): Promise<void> {
  runStatus.value = "closed";
  lastUndo.value = null;
  const keepId = currentCase.value?.id ?? null;
  await loadRun(keepId);
  void announce(`The run was closed. ${c.title} was not saved.`);
}

/** Sends one result with its note. The answer lands on this case, wherever the tester is by then. */
function save(c: CaseState, result: Result, note: string): Promise<SaveOutcome> {
  const token = loadToken;
  const before = c.savedResult;
  c.result = result;
  c.saving = true;
  c.conflict = null;

  const work = (async (): Promise<SaveOutcome> => {
    try {
      const saved = await api.setResult(projectId.value, runId.value, c.id, { result, note, version: c.version });
      if (token !== loadToken || unmounted) return "stale";
      if (c.noteDraft === note) c.noteDraft = saved.note;
      c.result = saved.result;
      c.savedResult = saved.result;
      c.savedNote = saved.note;
      c.version = saved.version;
      c.updatedBy = saved.updatedBy;
      c.bugs = saved.bugs;
      return "saved";
    } catch (err) {
      if (token !== loadToken || unmounted) return "stale";
      // On the way to the login page; with unsaved text the page stays, and this result was not saved
      if (err instanceof ApiError && err.status === 401 && !auth.sessionEnded) return "stale";
      if (err instanceof ApiError && err.code === "version_conflict" && err.current) {
        applyConflict(c, err.current);
        return "conflict";
      }
      c.result = before;
      if (err instanceof ApiError && err.code === "run_closed") {
        await handleRunClosedConflict(c);
        return "closed";
      }
      return "failed";
    } finally {
      c.saving = false;
      inFlightByCase.delete(c.id);
    }
  })();
  inFlightByCase.set(c.id, work);
  return work;
}

async function setCaseResult(index: number, newResult: SetResult): Promise<void> {
  const c = caseStates.value[index];
  if (isClosed.value || !c || c.saving) return;

  const undoEntry: UndoEntry = { caseId: c.id, prevResult: c.savedResult, prevNote: c.savedNote };
  lastUndo.value = undoEntry;
  const saving = save(c, newResult, c.noteDraft);
  void announce(`${c.title} ${RESULT_LABEL[newResult].toLowerCase()}. ${untestedCount.value} left`);

  // Giving a result is a move of its own: an older answer that comes in later must not pull the page back
  const move = ++navigationSeq;
  if (newResult !== "fail") {
    const nextIdx = nextUntested(caseStates.value.map((item) => item.result), index);
    selectCase(nextIdx, false);
    if (nextIdx === null) void nextTick(() => doneHeadingRef.value?.focus());
  } else {
    // What a failure needs next: the note and "Create bug"
    void nextTick(() => failActionsRef.value?.scrollIntoView({ block: "nearest" }));
  }

  const outcome = await saving;
  if (outcome !== "conflict" && outcome !== "failed") return;
  if (lastUndo.value === undoEntry) lastUndo.value = null;
  if (navigationSeq === move && !unsaved.question) selectCase(index, false);
  if (outcome === "failed") {
    void announce(`Could not save ${c.title}. Please try again.`);
  } else {
    announceConflict(c);
  }
}

/** Saves the typed note with the result as it is, and says so when that fails. */
async function saveNote(c: CaseState): Promise<boolean> {
  const outcome = await save(c, c.result, c.noteDraft);
  if (outcome === "failed") void announce("Could not save note. Please try again.");
  if (outcome === "conflict") announceConflict(c);
  // Undo takes back the result; the note was saved on its own
  if (outcome === "saved" && lastUndo.value?.caseId === c.id) lastUndo.value.prevNote = c.savedNote;
  return outcome === "saved";
}

async function saveNoteOnly(): Promise<void> {
  const c = currentCase.value;
  if (isClosed.value || !c || c.saving || c.result === "untested") return;
  if (!(await saveNote(c))) return;
  void announce("Note saved");
  await nextTick();
  // "Save note" goes away once there is nothing to save; the focus must not go with it
  if (document.activeElement === document.body) noteTextareaRef.value?.focus();
}

/** The bug report starts with the note, so a note that is still being typed or saved goes first. */
async function openBugForm(event: MouseEvent, navigate: (event?: MouseEvent) => unknown): Promise<void> {
  const c = currentCase.value;
  const ready = !c || isClosed.value || (!c.saving && c.noteDraft === c.savedNote);
  if (ready || event.ctrlKey || event.metaKey || event.shiftKey) {
    navigate(event);
    return;
  }
  event.preventDefault();
  const form = createBugHref.value;
  await inFlightByCase.get(c.id);
  if (c.result !== "fail" || (c.noteDraft !== c.savedNote && !(await saveNote(c)))) return;
  if (!unmounted && currentCase.value === c) await router.push(form);
}

async function handleUndo(): Promise<void> {
  if (isClosed.value || !lastUndo.value) return;
  const entry = lastUndo.value;
  await inFlightByCase.get(entry.caseId);
  if (unmounted || isClosed.value || lastUndo.value !== entry) return;

  lastUndo.value = null;
  const idx = caseStates.value.findIndex((item) => item.id === entry.caseId);
  const c = caseStates.value[idx];
  if (!c || c.saving) return;

  // A note typed after the result is not part of what is taken back
  const draft = c.noteDraft;
  if (draft === c.savedNote) c.noteDraft = entry.prevNote;
  const wasFocusedOnUndo = document.activeElement?.getAttribute("data-undo-btn") === "true";
  const saving = save(c, entry.prevResult, entry.prevNote);
  selectCase(idx, true);
  void announce(`${c.title} is ${RESULT_LABEL[entry.prevResult].toLowerCase()} again`);
  if (wasFocusedOnUndo) void nextTick(() => stopsRef.value?.focusCurrent());

  const outcome = await saving;
  if (outcome === "conflict") announceConflict(c);
  if (outcome === "failed") {
    c.noteDraft = draft;
    void announce("Could not undo. Please try again.");
  }
}

/** The case fails, and its note starts with the step where it did. */
async function failAtStep(stepNumber: number): Promise<void> {
  const c = currentCase.value;
  if (!c || isClosed.value) return;
  navigationSeq += 1;
  const prefix = `Step ${stepNumber}: `;
  if (!c.noteDraft) {
    c.noteDraft = prefix;
  } else if (/^Step \d+:\s*/.test(c.noteDraft)) {
    c.noteDraft = c.noteDraft.replace(/^Step \d+:\s*/, prefix);
  } else {
    c.noteDraft = `${prefix}${c.noteDraft}`;
  }
  await inFlightByCase.get(c.id);
  if (c.result !== "fail") void setCaseResult(caseStates.value.indexOf(c), "fail");
  await nextTick();
  const textarea = noteTextareaRef.value;
  if (textarea && currentCase.value === c) {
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
  if (action === "note") {
    noteTextareaRef.value?.focus();
    return;
  }
  void setCaseResult(currentIndex.value, action);
}

useUnsavedGuard({
  isDirty: hasUnsavedNotes,
  title: "Unsaved note",
  message: "You have an unsaved note on this run. Leave without saving it?",
  onDiscard: () => {
    for (const c of caseStates.value) c.noteDraft = c.savedNote;
  },
});

onMounted(() => {
  window.addEventListener("keydown", onWindowKeydown);
});

onBeforeUnmount(() => {
  unmounted = true;
  window.removeEventListener("keydown", onWindowKeydown);
});
</script>

<template>
  <template v-if="status === 'not_found'">
    <PageHeader title="Run not found" />
    <div class="page-body">
      <p class="stop-line" data-stop>This run does not exist.</p>
      <RouterLink :to="runsListPath" class="btn not-found-back"><IconBack />Back to runs</RouterLink>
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

  <div v-else class="run-layout run-detail-layout" :class="{ 'has-sign': hasSign }">
    <section ref="casePanelRef" class="case-panel run-detail-case" aria-label="Current case">
      <header class="run-header">
        <div class="run-title-group">
          <h1 ref="runHeadingRef" tabindex="-1" class="run-name wrap-anywhere" :lang="langOf(runName)">{{ runName }}</h1>
          <p class="run-meta muted">
            <span>{{ RUN_TYPE_LABEL[runType] }}</span>
            <span aria-hidden="true">·</span>
            <span :lang="langOf(runCreatedBy)">{{ runCreatedBy }}</span>
          </p>
        </div>

        <div class="run-header-right">
          <p class="run-left id">{{ untestedCount }} left</p>
          <div class="run-header-actions">
            <a v-if="exportUrl" :href="exportUrl" download class="btn btn-sm"><IconDownload />Export CSV</a>
            <button
              v-if="!isClosed"
              type="button"
              class="btn btn-sm"
              @click="openCloseDialog"
            >
              <IconClose />Close run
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
          :lang="langOf(currentCase.title)"
        >
          {{ currentCase.title }}
        </h2>

        <p v-if="isClosed" class="closed-result">
          Result: <strong>{{ RESULT_LABEL[currentCase.result] }}</strong>
          <span v-if="currentCase.updatedBy" class="muted"> · {{ currentCase.updatedBy }}</span>
        </p>

        <section v-if="currentCase.preconditions" class="case-block">
          <h3 class="block-heading">Preconditions</h3>
          <p class="block-text wrap-anywhere" :lang="langOf(currentCase.preconditions)">{{ currentCase.preconditions }}</p>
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
                  <ResultMark class="fail-mark" result="fail" />Fails here
                </button>
              </div>
              <dl class="step-dl">
                <div>
                  <dt>Do this</dt>
                  <dd class="wrap-anywhere" :lang="langOf(step.action)">{{ step.action }}</dd>
                </div>
                <div v-if="step.expected">
                  <dt>You should see</dt>
                  <dd class="wrap-anywhere" :lang="langOf(step.expected)">{{ step.expected }}</dd>
                </div>
              </dl>
            </li>
          </ol>
        </section>

        <section v-if="currentCase.expectedResult" class="case-block">
          <h3 class="block-heading">Expected result</h3>
          <p class="block-text wrap-anywhere" :lang="langOf(currentCase.expectedResult)">{{ currentCase.expectedResult }}</p>
        </section>

        <section v-if="!isClosed" class="note-section">
          <FormField id="run-case-note" label="Note">
            <template #default="{ inputId }">
              <textarea
                :id="inputId"
                ref="noteTextareaRef"
                v-model="currentNoteDraft"
                :lang="langOf(currentNoteDraft)"
                rows="3"
                :maxlength="NOTE_MAX"
                class="textarea"
              />
            </template>
          </FormField>
        </section>

        <template v-else>
          <section v-if="currentCase.savedNote" class="case-block">
            <h3 class="block-heading">Note</h3>
            <p class="block-text wrap-anywhere" :lang="langOf(currentCase.savedNote)">{{ currentCase.savedNote }}</p>
          </section>

          <section v-if="currentCase.noteDraft !== currentCase.savedNote" class="case-block">
            <h3 class="block-heading">Not saved: the run was closed before this note was</h3>
            <p class="block-text wrap-anywhere" :lang="langOf(currentCase.noteDraft)">{{ currentCase.noteDraft }}</p>
          </section>
        </template>

        <div
          v-if="currentCase.result === 'fail' || (!isClosed && currentCase.result !== 'untested' && currentCase.noteDraft !== currentCase.savedNote)"
          ref="failActionsRef"
          class="fail-actions"
        >
          <template v-if="!isClosed">
            <button type="button" class="btn" :disabled="currentCase.saving" @click="saveNoteOnly">
              <IconSave />{{ currentCase.saving ? "Saving note" : "Save note" }}
            </button>
            <button v-if="currentCase.result === 'fail'" type="button" class="btn" @click="goToNextUntested">
              <IconForward />Next untested
            </button>
          </template>
          <template v-if="currentCase.result === 'fail'">
            <RouterLink v-for="bug in currentCase.bugs" :key="bug.id" :to="bugPath(bug.id)" class="btn btn-primary id">
              <IconBug />{{ bug.key }}
            </RouterLink>
            <RouterLink v-slot="{ href, navigate }" :to="createBugHref" custom>
              <a :href="href" class="btn" :class="{ 'btn-primary': currentCase.bugs.length === 0 }" @click="openBugForm($event, navigate)">
                <IconBug />Create bug
              </a>
            </RouterLink>
          </template>
        </div>

        <div
          v-if="currentCase.conflict"
          class="alert plate conflict-alert"
          role="alert"
        >
          <MixedText :text="conflictMessage(currentCase.conflict)" />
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
          <p class="keys-hint muted">P F B S set the result, N opens the note, arrows move, U undoes</p>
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
      </template>

      <!-- What was just done stands on the result sign, so it is seen without scrolling -->
      <div class="dock" :class="{ 'has-sign': hasSign }" :aria-busy="currentCase?.saving ? 'true' : undefined">
        <div class="dock-line" :class="{ 'is-empty': !announcement && !lastUndo }">
          <p class="wrap-anywhere" aria-live="polite" aria-atomic="true"><MixedText :text="announcement" /></p>
          <button v-if="lastUndo && !isClosed" type="button" class="btn btn-sm" data-undo-btn="true" @click="handleUndo">
            <IconUndo />Undo
          </button>
        </div>
        <ResultButtons
          v-if="hasSign && currentCase && currentIndex !== null"
          :result="currentCase.result"
          @set="setCaseResult(currentIndex, $event)"
        />
      </div>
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
          :lang="langOf(caseStates[index]?.title)"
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
      <p v-if="hasUnsavedNotes"><strong>There is an unsaved note on this run.</strong> It will not be saved.</p>
      <div class="dialog-actions">
        <button
          ref="closeCancelRef"
          type="button"
          class="btn"
          :disabled="closing"
          @click="closeCloseDialog"
        >
          <IconCancel />Cancel
        </button>
        <button
          type="button"
          class="btn btn-primary"
          :disabled="closing"
          @click="confirmCloseRun"
        >
          <IconClose />{{ closing ? "Closing" : "Close run" }}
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
  scroll-margin-block: var(--space-12);
}

.run-stops :deep(li.is-current button) {
  width: 42px;
  height: 58px;
  border-radius: 12px;
  background-color: var(--color-text);
}

/* The diamond of a failed case is wider than the train */
.run-stops :deep(li.is-current svg) {
  width: 30px;
  height: 30px;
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
  align-self: start;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
  max-width: 860px;
  padding: var(--header-top) 0 0 var(--space-8);
}

/* The case stays beside a long list of stops and scrolls on its own. 156px is the header and nav above it, so the
   result sign is on screen from the start. In a very low window the page scrolls as a whole instead. */
@media (min-width: 768px) and (min-height: 500px) {
  .case-panel {
    position: sticky;
    top: 0;
    max-height: calc(100dvh - 156px);
    overflow-y: auto;
    scroll-padding-bottom: 250px; /* what has focus never hides under the dock */
  }

  .dock.has-sign {
    position: sticky;
    bottom: 0;
    z-index: 2;
  }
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

.fail-mark {
  width: 1.125em;
  height: 1.125em;
}

.step-fail-btn:hover {
  --mark-on: var(--line);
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

.dock {
  margin-top: auto;
  background-color: var(--color-surface);
}

.dock-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  min-height: 56px;
  padding-block: var(--space-2);
}

/* Stays in the page while empty, so that screen readers hear the first message */
.dock-line.is-empty {
  min-height: 0;
  padding: 0;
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

  .run-layout.has-sign {
    padding-bottom: 220px;
  }

  .case-panel {
    grid-column: 1;
    grid-row: 1;
    max-width: none;
    padding: var(--header-top) var(--page-gutter) var(--space-6) var(--hang);
    gap: var(--space-4);
  }

  .dock.has-sign {
    position: fixed;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 10;
  }

  .dock.has-sign .dock-line {
    padding-inline: var(--page-gutter);
    border-top: 2px solid var(--color-text);
  }

  .dock.has-sign .dock-line.is-empty {
    padding: 0;
    border: 0;
  }

  .case-title {
    scroll-margin-top: var(--space-4);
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
  html:has(.run-detail-layout.has-sign) {
    scroll-padding-bottom: 210px;
  }
}
</style>
