<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, watchEffect } from "vue";
import { RouterLink, useRoute, useRouter, type LocationQueryRaw } from "vue-router";
import { api, ApiError, type TestCase } from "../api/client.ts";
import AsyncState from "../components/AsyncState.vue";
import DataTable, { type DataTableColumn } from "../components/DataTable.vue";
import FormField from "../components/FormField.vue";
import PageHeader from "../components/PageHeader.vue";
import { useProjectsStore } from "../stores/projects.ts";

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
  { key: "select", label: "Select", narrow: true },
  { key: "key", label: "ID", narrow: true },
  { key: "title", label: "Title" },
  { key: "priority", label: "Priority", narrow: true },
  { key: "tags", label: "Tags" },
  { key: "updated", label: "Updated", narrow: true },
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
      <a v-if="exportUrl" :href="exportUrl" download class="btn btn-band">Export CSV</a>
      <RouterLink :to="newCasePath" class="btn btn-primary">New case</RouterLink>
    </template>
  </PageHeader>

  <div class="page-body cases-page">
    <form
      class="filters-bar surface-card"
      role="search"
      aria-label="Filter test cases"
      @submit.prevent="commitFiltersNow"
    >
      <FormField id="cases-search" label="Search">
        <template #default="{ inputId }">
          <input
            :id="inputId"
            v-model="searchInput"
            type="text"
            maxlength="200"
            class="input"
            placeholder="Filter by title"
            @input="scheduleFilterUpdate"
          />
        </template>
      </FormField>

      <FormField id="cases-tag" label="Tag">
        <template #default="{ inputId }">
          <input
            :id="inputId"
            v-model="tagInput"
            type="text"
            maxlength="50"
            list="cases-tag-suggestions"
            class="input"
            placeholder="Filter by tag"
            @input="scheduleFilterUpdate"
          />
        </template>
      </FormField>

      <datalist id="cases-tag-suggestions">
        <option v-for="tag in visibleTags" :key="tag" :value="tag" />
      </datalist>
    </form>

    <div v-if="selectedIds.length > 0" class="selection-bar surface-card" role="region" aria-label="Selected test cases">
      <p class="selection-count id">{{ selectedIds.length }} selected</p>
      <div class="selection-actions">
        <button type="button" class="btn btn-primary" @click="startRunWithSelected">
          Start run with {{ selectedIds.length }} selected
        </button>
        <button type="button" class="btn" @click="selectedIds = []">Clear selection</button>
      </div>
    </div>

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
            Clear filters
          </button>
          <RouterLink v-else :to="newCasePath" class="btn btn-primary">New case</RouterLink>
        </template>

        <DataTable
          :columns="columns"
          :rows="cases"
          :row-key="(c) => c.id"
          caption="Test cases"
        >
          <template #header-select>
            <span class="sr-only">Select</span>
            <input
              ref="selectAllRef"
              type="checkbox"
              class="case-checkbox"
              :checked="allSelected"
              :disabled="cases.length === 0"
              aria-label="Select all cases on this page"
              @change="toggleSelectAll"
            />
          </template>

          <template #cell-select="{ row }">
            <input
              type="checkbox"
              class="case-checkbox"
              :checked="selectedSet.has(row.id)"
              :aria-label="`Select ${row.title}`"
              @change="toggleSelectRow(row.id)"
            />
          </template>

          <template #cell-key="{ row }">
            <span class="id">{{ row.key }}</span>
          </template>

          <template #cell-title="{ row }">
            <RouterLink :to="casePath(row.id)" class="case-title-link wrap-anywhere">
              {{ row.title }}
            </RouterLink>
          </template>

          <template #cell-priority="{ row }">
            <span class="priority-label" :class="`priority-${row.priority}`">
              {{ row.priority }}
            </span>
          </template>

          <template #cell-tags="{ row }">
            <ul v-if="row.tags.length > 0" class="tag-list">
              <li v-for="tag in row.tags" :key="tag" class="tag-chip wrap-anywhere">{{ tag }}</li>
            </ul>
            <span v-else class="muted">—</span>
          </template>

          <template #cell-updated="{ row }">
            <time :datetime="row.updatedAt" class="id">{{ formatDate(row.updatedAt) }}</time>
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
              Previous
            </button>
            <button
              type="button"
              class="btn"
              :disabled="currentPage >= totalPages || loading"
              @click="goToPage(currentPage + 1)"
            >
              Next
            </button>
          </div>
        </nav>
      </AsyncState>
    </div>
  </div>
</template>

<style scoped>
.cases-page {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.filters-bar {
  padding: var(--space-4);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
}

@media (min-width: 768px) {
  .filters-bar {
    grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
    gap: var(--space-4);
  }
}

.selection-bar {
  padding: var(--space-3) var(--space-4);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  border-color: var(--color-border-strong);
}

.selection-count {
  font-weight: var(--font-weight-semibold);
}

.selection-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.case-checkbox {
  display: block;
  width: var(--space-6);
  height: var(--space-6);
  margin: 0;
  cursor: pointer;
}

.case-title-link {
  display: block;
  width: fit-content;
  max-width: 100%;
  padding: calc(var(--space-1) / 2) 0;
  font-weight: var(--font-weight-medium);
}

@media (width < 768px) {
  .cases-page :deep(.data-table tbody td[data-label="Select"]) {
    align-items: center;
  }
}

.priority-label {
  font-weight: var(--font-weight-medium);
}

.priority-critical {
  color: var(--color-severity-critical);
  font-weight: var(--font-weight-semibold);
}

.priority-high {
  color: var(--color-severity-major);
}

.priority-medium {
  color: var(--color-text);
}

.priority-low {
  color: var(--color-text-muted);
}

.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  list-style: none;
  max-width: 100%;
  min-width: 0;
}

.tag-chip {
  max-width: 100%;
  padding: 0 var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background-color: var(--color-surface-muted);
  color: var(--color-text);
  font-size: var(--font-size-xs);
  line-height: var(--font-line-height-normal);
}

.pagination {
  margin-top: var(--space-4);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.pagination-status {
  font-size: var(--font-size-sm);
}

.pagination-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
