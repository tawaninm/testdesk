<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { onBeforeRouteLeave, RouterLink, useRoute, useRouter } from "vue-router";
import { api, ApiError, type RunType, type TestCase } from "../api/client.ts";
import { focusFirstInvalid } from "../components/focus-first-invalid.ts";
import FormField from "../components/FormField.vue";
import PageHeader from "../components/PageHeader.vue";
import { useProjectsStore } from "../stores/projects.ts";

const RUN_TYPES: readonly RunType[] = ["regression", "smoke", "uat"];
const NAME_MAX = 200;
const MAX_CASES = 500;
const SEARCH_DEBOUNCE_MS = 300;
const PREFILL_CONCURRENCY = 6;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const route = useRoute();
const router = useRouter();
const projectsStore = useProjectsStore();

const projectId = computed(() => {
  if (projectsStore.currentProject?.id) return projectsStore.currentProject.id;
  return typeof route.params.projectId === "string" ? route.params.projectId : "";
});

const runsListPath = computed(() => `/projects/${encodeURIComponent(projectId.value)}/runs`);

const name = ref("");
const runType = ref<RunType>("regression");
const chosenCases = ref<TestCase[]>([]);
const chosenIdSet = computed(() => new Set(chosenCases.value.map((c) => c.id)));

const nameError = ref<string | undefined>(undefined);
const casesError = ref("");
const formAlert = ref("");

const loadingPrefill = ref(false);
const missingPrefillCount = ref(0);
const prefillError = ref("");

const searchQuery = ref("");
const searching = ref(false);
const searchError = ref("");
const searchHits = ref<TestCase[]>([]);
const hasSearched = ref(false);

const availableHits = computed(() =>
  searchHits.value.filter((tc) => !chosenIdSet.value.has(tc.id)),
);

const missingMessage = computed(() => {
  const n = missingPrefillCount.value;
  if (n <= 0) return "";
  return n === 1
    ? "1 case from the link was not found and was left out."
    : `${n} cases from the link were not found and were left out.`;
});

const chosenListRef = ref<HTMLUListElement | null>(null);
const hitsListRef = ref<HTMLUListElement | null>(null);
const addCasesInputRef = ref<HTMLInputElement | null>(null);

const submitting = ref(false);
let createInFlight = false;
let left = false;

let prefill: Promise<void> = Promise.resolve();
let prefillToken = 0;
let searchToken = 0;
let searchTimer: ReturnType<typeof setTimeout> | null = null;

function clearSearchTimer(): void {
  if (searchTimer !== null) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
}

function parseQueryCaseIds(raw: unknown): string[] {
  const parts: string[] = [];
  if (typeof raw === "string") {
    parts.push(...raw.split(","));
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string") parts.push(...item.split(","));
    }
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

async function loadPrefillCases(): Promise<void> {
  const pid = projectId.value;
  if (!pid) return;

  const token = ++prefillToken;
  const rawIds = parseQueryCaseIds(route.query.cases);
  missingPrefillCount.value = 0;
  prefillError.value = "";

  if (rawIds.length === 0) {
    loadingPrefill.value = false;
    return;
  }

  let missing = 0;
  const validIds: string[] = [];
  for (const id of rawIds) {
    if (UUID_RE.test(id)) {
      validIds.push(id);
    } else {
      missing += 1;
    }
  }

  if (validIds.length === 0) {
    if (token !== prefillToken) return;
    missingPrefillCount.value = missing;
    loadingPrefill.value = false;
    return;
  }

  loadingPrefill.value = true;
  const loaded: (TestCase | null)[] = new Array<TestCase | null>(validIds.length).fill(null);
  let nextIndex = 0;
  let hadUnexpectedError = false;

  async function worker(): Promise<void> {
    while (nextIndex < validIds.length) {
      if (token !== prefillToken || left) return;
      const idx = nextIndex++;
      const caseId = validIds[idx]!;
      try {
        loaded[idx] = await api.getCase(pid, caseId);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        if (err instanceof ApiError && err.status === 404) {
          missing += 1;
        } else {
          hadUnexpectedError = true;
        }
      }
    }
  }

  const workers: Promise<void>[] = [];
  const workerCount = Math.min(PREFILL_CONCURRENCY, validIds.length);
  for (let i = 0; i < workerCount; i++) {
    workers.push(worker());
  }
  await Promise.all(workers);

  if (token !== prefillToken || left) return;

  const existing = new Set(chosenCases.value.map((c) => c.id));
  const additions: TestCase[] = [];
  for (const tc of loaded) {
    if (tc && !existing.has(tc.id)) {
      existing.add(tc.id);
      additions.push(tc);
    }
  }
  if (additions.length > 0) {
    chosenCases.value = [...chosenCases.value, ...additions];
    casesError.value = "";
  }
  missingPrefillCount.value = missing;
  if (hadUnexpectedError) {
    prefillError.value = "Some cases from the link could not be loaded. You can still add them below.";
  }
  loadingPrefill.value = false;
}

watch(
  [projectId, () => route.query.cases],
  ([nextPid], [prevPid]) => {
    if (prevPid && nextPid !== prevPid) {
      chosenCases.value = [];
      searchQuery.value = "";
      searchHits.value = [];
      hasSearched.value = false;
    }
    prefill = loadPrefillCases();
  },
  { immediate: true },
);

async function runCaseSearch(query: string): Promise<void> {
  const pid = projectId.value;
  const trimmed = query.trim();
  const token = ++searchToken;

  if (!pid || !trimmed) {
    searching.value = false;
    searchError.value = "";
    searchHits.value = [];
    hasSearched.value = false;
    return;
  }

  searching.value = true;
  searchError.value = "";

  try {
    const res = await api.listCases(pid, { q: trimmed, page: 1 });
    if (token !== searchToken || left) return;
    searchHits.value = res.items;
    hasSearched.value = true;
  } catch (err) {
    if (token !== searchToken || left) return;
    if (err instanceof ApiError && err.status === 401) return;
    searchError.value = "Could not search cases. Please try again.";
  } finally {
    if (token === searchToken) {
      searching.value = false;
    }
  }
}

function handleSearchInput(): void {
  clearSearchTimer();
  const q = searchQuery.value;
  if (!q.trim()) {
    searchToken += 1;
    searching.value = false;
    searchError.value = "";
    searchHits.value = [];
    hasSearched.value = false;
    return;
  }
  searchTimer = setTimeout(() => {
    searchTimer = null;
    void runCaseSearch(q);
  }, SEARCH_DEBOUNCE_MS);
}

/** Enter in the search field searches at once; without this it would submit the form and start the run. */
function searchNow(): void {
  clearSearchTimer();
  void runCaseSearch(searchQuery.value);
}

async function addCase(tc: TestCase, hitIndex: number): Promise<void> {
  if (chosenIdSet.value.has(tc.id)) return;
  if (chosenCases.value.length >= MAX_CASES) {
    casesError.value = `A run can include at most ${MAX_CASES} cases`;
    return;
  }
  chosenCases.value = [...chosenCases.value, tc];
  casesError.value = "";

  await nextTick();
  const buttons = hitsListRef.value?.querySelectorAll<HTMLButtonElement>("button");
  if (buttons && buttons.length > 0) {
    const target = buttons[Math.min(hitIndex, buttons.length - 1)];
    target?.focus();
  } else {
    addCasesInputRef.value?.focus();
  }
}

async function removeCase(index: number): Promise<void> {
  if (index < 0 || index >= chosenCases.value.length) return;
  chosenCases.value = chosenCases.value.filter((_, i) => i !== index);

  await nextTick();
  const buttons = chosenListRef.value?.querySelectorAll<HTMLButtonElement>("button");
  if (buttons && buttons.length > 0) {
    const target = buttons[Math.min(index, buttons.length - 1)];
    target?.focus();
  } else {
    addCasesInputRef.value?.focus();
  }
}

async function handleSubmit(event: Event): Promise<void> {
  if (createInFlight || !projectId.value) return;
  const form = event.currentTarget;
  createInFlight = true;
  submitting.value = true;
  try {
    // The cases from the link belong to this run, so it cannot start before they are here
    const hadToWait = loadingPrefill.value;
    await prefill;
    if (left) return;
    if (hadToWait && (missingPrefillCount.value > 0 || prefillError.value)) {
      formAlert.value = "Not every case from the link is here. Check the list, then start the run.";
      return;
    }
    await createRun(form);
  } finally {
    createInFlight = false;
    submitting.value = false;
  }
}

async function createRun(form: EventTarget | null): Promise<void> {
  formAlert.value = "";
  nameError.value = undefined;
  casesError.value = "";

  const trimmedName = name.value.trim();
  if (!trimmedName) {
    nameError.value = "Name is required";
  } else if (trimmedName.length > NAME_MAX) {
    nameError.value = `Name must be at most ${NAME_MAX} characters`;
  }

  if (chosenCases.value.length === 0) {
    casesError.value = "Choose at least one case";
  } else if (chosenCases.value.length > MAX_CASES) {
    casesError.value = `A run can include at most ${MAX_CASES} cases`;
  }

  if (nameError.value || casesError.value) {
    if (nameError.value) {
      return focusFirstInvalid(form);
    }
    addCasesInputRef.value?.focus();
    return;
  }

  const pid = projectId.value;
  try {
    const created = await api.createRun(pid, {
      name: trimmedName,
      type: runType.value,
      caseIds: chosenCases.value.map((c) => c.id),
    });
    if (left) return;
    await router.push({
      name: "project-run-detail",
      params: { projectId: pid, runId: created.id },
    });
  } catch (err) {
    if (left) return;
    if (err instanceof ApiError) {
      if (err.status === 401) return;
      if (err.status === 400 && Object.keys(err.fields).length > 0) {
        if (err.fields.name) nameError.value = err.fields.name;
        if (err.fields.caseIds) casesError.value = err.fields.caseIds;
        if (err.fields.type) formAlert.value = err.fields.type;
        if (nameError.value) {
          void focusFirstInvalid(form);
        } else if (casesError.value) {
          addCasesInputRef.value?.focus();
        }
        return;
      }
    }
    formAlert.value = "Could not start run. Please try again.";
  }
}

onBeforeRouteLeave(() => {
  left = true;
  clearSearchTimer();
});

onBeforeUnmount(() => {
  left = true;
  clearSearchTimer();
});
</script>

<template>
  <PageHeader title="New run" />

  <div class="page-body">
    <form novalidate class="new-run-form" @submit.prevent="handleSubmit">
      <div class="alert-region" aria-live="polite" aria-atomic="true">
        <p v-if="formAlert" class="alert plate">{{ formAlert }}</p>
      </div>

      <FormField id="run-name" label="Name" stop :error="nameError">
        <template #default="{ inputId, describedBy, invalid }">
          <input
            :id="inputId"
            v-model="name"
            type="text"
            class="input"
            :aria-invalid="invalid ? 'true' : undefined"
            :aria-describedby="describedBy"
            @input="nameError = undefined"
          />
        </template>
      </FormField>

      <fieldset class="type-fieldset">
        <legend class="type-legend stop-line" data-stop>Type</legend>
        <div class="type-options">
          <label v-for="t in RUN_TYPES" :key="t" class="radio-option">
            <input
              v-model="runType"
              type="radio"
              name="run-type"
              :value="t"
              class="radio-input"
            />
            <span>{{ t }}</span>
          </label>
        </div>
      </fieldset>

      <section class="cases-section" aria-labelledby="chosen-cases-heading">
        <h2 id="chosen-cases-heading" class="section-heading stop-line" data-stop>
          Cases in the new run
          <span v-if="chosenCases.length > 0" class="id muted">({{ chosenCases.length }})</span>
        </h2>

        <div class="alert-region" aria-live="polite" aria-atomic="true">
          <p v-if="casesError" class="alert plate">{{ casesError }}</p>
        </div>

        <p v-if="missingMessage" class="notice-banner" role="status">
          {{ missingMessage }}
        </p>

        <p v-if="prefillError" class="notice-banner" role="status">
          {{ prefillError }}
        </p>

        <p v-if="loadingPrefill" class="muted" role="status" aria-busy="true">
          Loading selected cases…
        </p>

        <ul
          v-if="chosenCases.length > 0"
          ref="chosenListRef"
          class="case-list"
          aria-label="Cases in the new run"
        >
          <li
            v-for="(tc, index) in chosenCases"
            :key="tc.id"
            class="case-row stop-line"
            data-stop
          >
            <div class="case-row-text">
              <span class="id muted">{{ tc.key }}</span>
              <span class="case-row-title wrap-anywhere">{{ tc.title }}</span>
            </div>
            <button
              type="button"
              class="btn btn-sm"
              :aria-label="`Remove ${tc.title}`"
              @click="removeCase(index)"
            >
              Remove
            </button>
          </li>
        </ul>

        <p v-else-if="!loadingPrefill" class="muted">
          No cases chosen yet. Search below to add cases.
        </p>
      </section>

      <section class="add-cases-section" aria-label="Add cases">
        <FormField id="run-add-cases" label="Add cases" stop>
          <template #default="{ inputId }">
            <input
              :id="inputId"
              ref="addCasesInputRef"
              v-model="searchQuery"
              type="text"
              maxlength="200"
              class="input"
              @input="handleSearchInput"
              @keydown.enter.prevent="searchNow"
            />
          </template>
        </FormField>

        <p v-if="searching" class="muted" role="status" aria-busy="true">Searching…</p>
        <p v-else-if="searchError" class="search-error" role="status">{{ searchError }}</p>

        <ul
          v-else-if="availableHits.length > 0"
          ref="hitsListRef"
          class="case-list"
          aria-label="Matching cases"
        >
          <li
            v-for="(tc, index) in availableHits"
            :key="tc.id"
            class="case-row"
          >
            <div class="case-row-text">
              <span class="id muted">{{ tc.key }}</span>
              <span class="case-row-title wrap-anywhere">{{ tc.title }}</span>
            </div>
            <button
              type="button"
              class="btn btn-sm"
              :aria-label="`Add ${tc.title}`"
              @click="addCase(tc, index)"
            >
              Add
            </button>
          </li>
        </ul>

        <p v-else-if="hasSearched && searchQuery.trim()" class="muted">
          {{
            searchHits.length > 0
              ? "All matching cases are already in this run."
              : "No matching cases."
          }}
        </p>
      </section>

      <div class="form-actions">
        <button type="submit" class="btn btn-primary" :disabled="submitting">
          {{ submitting ? "Starting run" : "Start run" }}
        </button>
        <RouterLink :to="runsListPath" class="btn">Cancel</RouterLink>
      </div>
    </form>
  </div>
</template>

<style scoped>
.new-run-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
  max-width: 720px;
}

.type-fieldset {
  margin: 0;
  padding: 0;
  border: 0;
}

.type-legend {
  margin-bottom: var(--space-2);
  padding: 0;
  font-weight: var(--font-weight-bold);
}

.type-options {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3) var(--space-6);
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

.cases-section,
.add-cases-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.section-heading {
  font-size: var(--font-size-lg);
  line-height: var(--font-line-height-snug);
}

.notice-banner {
  padding: var(--space-3) var(--space-4);
  border-left: 4px solid var(--color-text);
  background-color: var(--color-surface-muted);
  font-weight: var(--font-weight-medium);
}

.search-error {
  font-weight: var(--font-weight-bold);
}

.case-list {
  border-top: 1px solid var(--color-rule);
}

.case-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  min-height: 56px;
  padding-block: var(--space-2);
  border-bottom: 1px solid var(--color-rule);
}

.case-row-text {
  display: flex;
  flex: 1 1 200px;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
  min-width: 0;
}

.case-row-title {
  font-weight: var(--font-weight-bold);
}

.form-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  padding-top: var(--space-2);
}
</style>
