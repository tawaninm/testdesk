<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, watchEffect } from "vue";
import { RouterLink, useRoute, useRouter, type LocationQueryRaw } from "vue-router";
import { api, ApiError, type TestCase } from "../api/client.ts";
import AsyncState from "../components/AsyncState.vue";
import DataTable, { type DataTableColumn } from "../components/DataTable.vue";
import FormField from "../components/FormField.vue";
import { langOf } from "../components/lang.ts";
import MixedText from "../components/MixedText.vue";
import PageHeader from "../components/PageHeader.vue";
import { useProjectsStore } from "../stores/projects.ts";
import { IconAdd, IconCancel, IconClearFilters, IconDownload, IconNextPage, IconPreviousPage, IconSearch, IconStart } from "../icons.ts";

const FILTER_DEBOUNCE_MS = 300;
const DEFAULT_PAGE_SIZE = 50;

const route = useRoute();
const router = useRouter();
const projectsStore = useProjectsStore();

const projectId = computed(() => {
  if (projectsStore.currentProject?.id) return projectsStore.currentProject.id;
  return typeof route.params.projectId === "string" ? route.params.projectId : "";
});

const urlQ = computed(() => (typeof route.query.q === "string" ? route.query.q : ""));
const urlTag = computed(() => (typeof route.query.tag === "string" ? route.query.tag : ""));
const urlPage = computed(() => {
  if (typeof route.query.page !== "string") return 1;
  const parsed = Number.parseInt(route.query.page, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
});

const hasActiveFilters = computed(() => urlQ.value.length > 0 || urlTag.value.length > 0);

const newCasePath = computed(() => `/projects/${encodeURIComponent(projectId.value)}/cases/new`);
const exportUrl = computed(() =>
  projectId.value
    ? api.casesExportUrl(projectId.value, { q: urlQ.value || undefined, tag: urlTag.value || undefined })
    : "",
);

const searchInput = ref(urlQ.value);
const tagInput = ref(urlTag.value);

const cases = ref<TestCase[]>([]);
const total = ref(0);
const currentPage = ref(1);
const pageSize = ref(DEFAULT_PAGE_SIZE);
const loaded = ref(false);
const loading = ref(true);
const loadError = ref<string | null>(null);

const selectedIds = ref<string[]>([]);
const selectedSet = computed(() => new Set(selectedIds.value));
const selectAllRef = ref<HTMLInputElement | null>(null);

const allSelected = computed(
  () => cases.value.length > 0 && cases.value.every((c) => selectedSet.value.has(c.id)),
);
const someSelected = computed(() => cases.value.some((c) => selectedSet.value.has(c.id)));

watchEffect(() => {
  if (selectAllRef.value) {
    selectAllRef.value.indeterminate = someSelected.value && !allSelected.value;
  }
});

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)));

const visibleTags = computed(() => {
  const tags = new Set<string>();
  for (const tc of cases.value) {
    for (const tag of tc.tags) {
      if (tag) tags.add(tag);
    }
  }
  return [...tags].sort((a, b) => a.localeCompare(b));
});

const columns: DataTableColumn<TestCase>[] = [
  { key: "key", label: "ID", place: "before" },
  { key: "select", label: "Select", place: "stop" },
  { key: "title", label: "Title" },
  { key: "priority", label: "Priority", narrow: true, bare: true },
  { key: "updated", label: "Updated", align: "right", narrow: true, bare: true },
];

const dateFormatter = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

function formatDate(iso: string): string {
  return dateFormatter.format(new Date(iso));
}

function casePath(caseId: string): string {
  return `/projects/${encodeURIComponent(projectId.value)}/cases/${encodeURIComponent(caseId)}`;
}

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let lastPushedFilter: { q: string; tag: string } | null = null;
let fetchToken = 0;

function clearDebounce(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

function buildQuery(q: string, tag: string, page: number): LocationQueryRaw {
  const query: LocationQueryRaw = {};
  if (q) query.q = q;
  if (tag) query.tag = tag;
  if (page > 1) query.page = String(page);
  return query;
}

function commitFiltersNow(): void {
  clearDebounce();
  const nextQ = searchInput.value;
  const nextTag = tagInput.value;
  if (nextQ === urlQ.value && nextTag === urlTag.value && urlPage.value === 1) {
    return;
  }
  lastPushedFilter = { q: nextQ, tag: nextTag };
  void router.replace({ query: buildQuery(nextQ, nextTag, 1) });
}

function scheduleFilterUpdate(): void {
  clearDebounce();
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    commitFiltersNow();
  }, FILTER_DEBOUNCE_MS);
}

function clearFilters(): void {
  clearDebounce();
  lastPushedFilter = null;
  searchInput.value = "";
  tagInput.value = "";
  void router.replace({ query: {} });
}

function goToPage(page: number): void {
  const clamped = Math.min(Math.max(page, 1), totalPages.value);
  if (clamped === urlPage.value) return;
  void router.push({ query: buildQuery(urlQ.value, urlTag.value, clamped) });
}

function toggleSelectAll(): void {
  if (allSelected.value) {
    selectedIds.value = [];
  } else {
    selectedIds.value = cases.value.map((c) => c.id);
  }
}

function toggleSelectRow(id: string): void {
  if (selectedSet.value.has(id)) {
    selectedIds.value = selectedIds.value.filter((item) => item !== id);
  } else {
    selectedIds.value = [...selectedIds.value, id];
  }
}

function startRunWithSelected(): void {
  if (!projectId.value || selectedIds.value.length === 0) return;
  void router.push({
    name: "project-run-new",
    params: { projectId: projectId.value },
    query: { cases: selectedIds.value.join(",") },
  });
}

async function fetchCases(): Promise<void> {
  const pid = projectId.value;
  if (!pid) return;

  const token = ++fetchToken;
  loading.value = true;
  loadError.value = null;

  const q = urlQ.value || undefined;
  const tag = urlTag.value || undefined;
  const page = urlPage.value;

  try {
    const res = await api.listCases(pid, { q, tag, page });
    if (token !== fetchToken) return;

    const pages = Math.max(1, Math.ceil(res.total / res.pageSize));
    if (res.page > pages) {
      void router.replace({ query: buildQuery(urlQ.value, urlTag.value, pages) });
      return;
    }

    cases.value = res.items;
    total.value = res.total;
    currentPage.value = res.page;
    pageSize.value = res.pageSize;
    selectedIds.value = [];
    loaded.value = true;
  } catch (err) {
    if (token !== fetchToken) return;
    if (err instanceof ApiError && err.status === 401) return;
    loadError.value = "Could not load test cases. Please try again.";
  } finally {
    if (token === fetchToken) {
      loading.value = false;
    }
  }
}

watch(
  [urlQ, urlTag],
  ([nextQ, nextTag]) => {
    if (lastPushedFilter && lastPushedFilter.q === nextQ && lastPushedFilter.tag === nextTag) {
      lastPushedFilter = null;
      return;
    }
    clearDebounce();
    searchInput.value = nextQ;
    tagInput.value = nextTag;
  },
);

watch(projectId, (next, prev) => {
  if (prev && next !== prev) {
    clearDebounce();
    lastPushedFilter = null;
    loaded.value = false;
    cases.value = [];
    total.value = 0;
    selectedIds.value = [];
  }
});

watch(
  [projectId, urlQ, urlTag, urlPage],
  () => {
    selectedIds.value = [];
    void fetchCases();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  clearDebounce();
});
</script>

<template>
  <PageHeader title="Test cases">
    <template #actions>
      <a v-if="exportUrl" :href="exportUrl" download class="btn"><IconDownload />Export CSV</a>
      <RouterLink :to="newCasePath" class="btn btn-primary"><IconAdd />New case</RouterLink>
    </template>
  </PageHeader>

  <div class="page-body cases-page">
    <form
      class="filters-bar"
      role="search"
      aria-label="Filter test cases"
      @submit.prevent="commitFiltersNow"
    >
      <FormField id="cases-search" label="Search title or ID">
        <template #default="{ inputId }">
          <div class="search-box">
            <IconSearch />
            <input
              :id="inputId"
              v-model="searchInput"
              :lang="langOf(searchInput)"
              type="text"
              maxlength="200"
              class="input"
              @input="scheduleFilterUpdate"
            />
          </div>
        </template>
      </FormField>

      <FormField id="cases-tag" label="Tag">
        <template #default="{ inputId }">
          <input
            :id="inputId"
            v-model="tagInput"
            :lang="langOf(tagInput)"
            type="text"
            maxlength="50"
            list="cases-tag-suggestions"
            class="input"
            @input="scheduleFilterUpdate"
          />
        </template>
      </FormField>

      <datalist id="cases-tag-suggestions">
        <option v-for="tag in visibleTags" :key="tag" :value="tag" :lang="langOf(tag)" />
      </datalist>
    </form>

    <div :aria-busy="loading && loaded ? 'true' : undefined">
      <AsyncState
        :loading="loading && !loaded"
        :error="loadError"
        :empty="cases.length === 0"
        :empty-title="hasActiveFilters ? 'No case matches' : 'No test cases yet'"
        :empty-description="
          hasActiveFilters
            ? 'Try a different search or tag, or clear the filters to see all cases.'
            : 'A test case defines the steps and expected result your team checks during a run.'
        "
        @retry="fetchCases"
      >
        <template #empty-action>
          <button v-if="hasActiveFilters" type="button" class="btn" @click="clearFilters">
            <IconClearFilters />Clear filters
          </button>
          <RouterLink v-else :to="newCasePath" class="btn btn-primary"><IconAdd />New case</RouterLink>
        </template>

        <DataTable
          :columns="columns"
          :rows="cases"
          :row-key="(c) => c.id"
          caption="Test cases"
          own-stops
        >
          <template #header-select>
            <label class="select-all">
              <input
                ref="selectAllRef"
                type="checkbox"
                class="pick"
                :checked="allSelected"
                aria-label="Select all cases on this page"
                @change="toggleSelectAll"
              />
              <span class="select-all-text" aria-hidden="true">Select all</span>
            </label>
          </template>

          <template #header-key><span class="sr-only">ID</span></template>
          <template #header-title><span class="sr-only">Title</span></template>

          <template #cell-select="{ row }">
            <input
              type="checkbox"
              class="pick"
              :checked="selectedSet.has(row.id)"
              :aria-label="`Select ${row.title}`"
              @change="toggleSelectRow(row.id)"
            />
          </template>

          <template #cell-key="{ row }">
            <span class="id">{{ row.key }}</span>
          </template>

          <template #cell-title="{ row }">
            <RouterLink :to="casePath(row.id)" class="case-title" :lang="langOf(row.title)">{{ row.title }}</RouterLink>
            <span v-if="row.tags.length > 0" class="case-tags muted"><span class="sr-only">Tags: </span><MixedText :text="row.tags.join(', ')" /></span>
          </template>

          <template #cell-priority="{ row }">
            <span :class="{ 'is-critical': row.priority === 'critical' }">{{ row.priority }}</span>
          </template>

          <template #cell-updated="{ row }">
            <time :datetime="row.updatedAt" class="date muted">{{ formatDate(row.updatedAt) }}</time>
          </template>
        </DataTable>

        <nav v-if="totalPages > 1" class="pagination" aria-label="Test cases pagination">
          <p class="pagination-status id muted">Page {{ currentPage }} of {{ totalPages }}</p>
          <div class="pagination-actions">
            <button
              type="button"
              class="btn"
              :disabled="currentPage <= 1 || loading"
              @click="goToPage(currentPage - 1)"
            >
              <IconPreviousPage />Previous
            </button>
            <button
              type="button"
              class="btn"
              :disabled="currentPage >= totalPages || loading"
              @click="goToPage(currentPage + 1)"
            >
              Next<IconNextPage />
            </button>
          </div>
        </nav>
      </AsyncState>
    </div>
  </div>

  <div v-if="selectedIds.length > 0" class="departure plate" role="region" aria-label="Selected test cases">
    <p class="departure-count id">{{ selectedIds.length }} {{ selectedIds.length === 1 ? "case" : "cases" }} for a new run</p>
    <button type="button" class="btn departure-clear" @click="selectedIds = []"><IconCancel />Clear</button>
    <button type="button" class="btn" @click="startRunWithSelected">
      <IconStart />Start run with {{ selectedIds.length }} selected
    </button>
  </div>
</template>

<style scoped>
.cases-page {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.filters-bar {
  display: grid;
  gap: var(--space-3) var(--space-4);
}

.case-title {
  display: block;
  width: fit-content;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
  line-height: 1.35;
  letter-spacing: -0.015em;
  text-decoration: none;
}

.case-title:hover {
  text-decoration: underline;
}

.case-tags {
  display: block;
  font-size: var(--font-size-xs);
}

.is-critical {
  font-weight: var(--font-weight-bold);
}

.date {
  white-space: nowrap;
}

/* A checkbox that is a stop on the line: picked, it becomes an interchange */
.pick {
  appearance: none;
  position: relative;
  z-index: 1;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  margin: 0;
  cursor: pointer;
}

.pick::before,
.pick::after {
  content: "";
  grid-area: 1 / 1;
  border-radius: 50%;
  transition: transform var(--motion-fast) var(--motion-ease);
}

.pick::before {
  width: 36px;
  height: 36px;
  background-color: var(--color-text);
  transform: scale(0);
}

.pick::after {
  width: 14px;
  height: 14px;
  background-color: var(--color-surface);
}

.pick:hover::after {
  transform: scale(1.8);
}

.pick:is(:checked, :indeterminate)::before {
  transform: none;
}

.pick:checked::after {
  transform: scale(1.57);
}

/* Some of the list: the ring is closed by a bar */
.pick:indeterminate::after {
  border-radius: 0;
  transform: scale(1.4, 0.4);
}

.pick:focus-visible {
  border-radius: 50%;
}

@media (forced-colors: active) {
  .pick {
    appearance: auto;
  }
}

.select-all {
  position: relative;
  display: flex;
  align-items: center;
}

.select-all-text {
  position: absolute;
  left: calc(100% + 14px);
  color: var(--color-text);
  cursor: pointer;
}

.departure {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-3);
  padding: 14px var(--page-gutter) 14px var(--hang);
}

.departure-count {
  margin-right: auto;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
}

.departure .btn {
  border-color: var(--color-on-text);
}

.departure .btn:hover {
  border-color: var(--line);
}

.departure-clear:not(:hover) {
  background: none;
  color: inherit;
}

.pagination {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  margin-top: var(--space-6);
}

.pagination-actions {
  display: flex;
  gap: var(--space-3);
}

@media (min-width: 768px) {
  .filters-bar {
    grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  }
}

@media (width < 768px) {
  .select-all {
    gap: 6px;
    margin-left: 6px;
  }

  .select-all-text {
    position: static;
  }

  :deep(th.is-stop) {
    width: auto;
    justify-items: start;
  }

  .departure {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    padding-inline: var(--page-gutter);
  }

  .departure .btn {
    padding-inline: var(--space-3);
    font-size: var(--font-size-sm);
    white-space: normal;
  }

  .departure-count {
    display: none;
  }

  .departure-clear {
    order: 1;
  }
}
</style>

<style>
/* What has focus is not hidden under the bar */
html:has(.departure) {
  scroll-padding-bottom: 96px;
}
</style>
