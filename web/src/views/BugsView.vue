<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter, type LocationQueryRaw } from "vue-router";
import {
  api,
  ApiError,
  type Bug,
  type BugStatusFilter,
  type Severity,
} from "../api/client.ts";
import {
  BUG_SEVERITIES,
  BUG_STATUS_FILTER_OPTIONS,
  BUG_STATUS_LABEL,
  parseSeverityFilter,
  parseStatusFilter,
} from "../bugs/bugs.ts";
import AsyncState from "../components/AsyncState.vue";
import DataTable, { type DataTableColumn } from "../components/DataTable.vue";
import FormField from "../components/FormField.vue";
import { langOf } from "../components/lang.ts";
import PageHeader from "../components/PageHeader.vue";
import { useProjectsStore } from "../stores/projects.ts";
import { IconAdd, IconClearFilters, IconNextPage, IconPreviousPage } from "../icons.ts";

const DEFAULT_PAGE_SIZE = 50;

const route = useRoute();
const router = useRouter();
const projectsStore = useProjectsStore();

const projectId = computed(() => {
  if (projectsStore.currentProject?.id) return projectsStore.currentProject.id;
  return typeof route.params.projectId === "string" ? route.params.projectId : "";
});

const urlStatus = computed<"" | BugStatusFilter>(() => parseStatusFilter(route.query.status));
const urlSeverity = computed<"" | Severity>(() => parseSeverityFilter(route.query.severity));
const urlPage = computed(() => {
  if (typeof route.query.page !== "string") return 1;
  const parsed = Number.parseInt(route.query.page, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
});

const hasActiveFilters = computed(
  () => urlStatus.value !== "" || urlSeverity.value !== "",
);

const newBugPath = computed(
  () => `/projects/${encodeURIComponent(projectId.value)}/bugs/new`,
);

const bugs = ref<Bug[]>([]);
const total = ref(0);
const currentPage = ref(1);
const pageSize = ref(DEFAULT_PAGE_SIZE);
const loaded = ref(false);
const loading = ref(true);
const loadError = ref<string | null>(null);

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)));

const columns: DataTableColumn<Bug>[] = [
  { key: "key", label: "ID", place: "before" },
  { key: "title", label: "Title" },
  { key: "severity", label: "Severity", narrow: true, bare: true },
  {
    key: "status",
    label: "Status",
    narrow: true,
    bare: true,
    value: (b) => BUG_STATUS_LABEL[b.status],
  },
  { key: "updated", label: "Updated", align: "right", narrow: true, bare: true },
];

const dateFormatter = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

function formatDate(iso: string): string {
  return dateFormatter.format(new Date(iso));
}

function bugPath(bugId: string): string {
  return `/projects/${encodeURIComponent(projectId.value)}/bugs/${encodeURIComponent(bugId)}`;
}

function buildQuery(
  status: "" | BugStatusFilter,
  severity: "" | Severity,
  page: number,
): LocationQueryRaw {
  const query: LocationQueryRaw = {};
  if (status) query.status = status;
  if (severity) query.severity = severity;
  if (page > 1) query.page = String(page);
  return query;
}

function handleStatusChange(event: Event): void {
  const value = parseStatusFilter((event.target as HTMLSelectElement).value);
  if (value === urlStatus.value && urlPage.value === 1) return;
  void router.replace({ query: buildQuery(value, urlSeverity.value, 1) });
}

function handleSeverityChange(event: Event): void {
  const value = parseSeverityFilter((event.target as HTMLSelectElement).value);
  if (value === urlSeverity.value && urlPage.value === 1) return;
  void router.replace({ query: buildQuery(urlStatus.value, value, 1) });
}

function clearFilters(): void {
  void router.replace({ query: {} });
}

function goToPage(page: number): void {
  const clamped = Math.min(Math.max(page, 1), totalPages.value);
  if (clamped === urlPage.value) return;
  void router.push({ query: buildQuery(urlStatus.value, urlSeverity.value, clamped) });
}

let fetchToken = 0;
let left = false;

async function fetchBugs(): Promise<void> {
  const pid = projectId.value;
  if (!pid) return;

  const token = ++fetchToken;
  loading.value = true;
  loadError.value = null;

  const status = urlStatus.value || undefined;
  const severity = urlSeverity.value || undefined;
  const page = urlPage.value;

  try {
    const res = await api.listBugs(pid, { status, severity, page });
    if (token !== fetchToken || left) return;

    const pages = Math.max(1, Math.ceil(res.total / res.pageSize));
    if (res.page > pages) {
      void router.replace({ query: buildQuery(urlStatus.value, urlSeverity.value, pages) });
      return;
    }

    bugs.value = res.items;
    total.value = res.total;
    currentPage.value = res.page;
    pageSize.value = res.pageSize;
    loaded.value = true;
  } catch (err) {
    if (token !== fetchToken || left) return;
    if (err instanceof ApiError && err.status === 401) return;
    loadError.value = "Could not load bugs. Please try again.";
  } finally {
    if (token === fetchToken && !left) {
      loading.value = false;
    }
  }
}

watch(projectId, (next, prev) => {
  if (prev && next !== prev) {
    loaded.value = false;
    bugs.value = [];
    total.value = 0;
    loadError.value = null;
  }
});

watch(
  [projectId, urlStatus, urlSeverity, urlPage],
  () => {
    void fetchBugs();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  left = true;
});
</script>

<template>
  <PageHeader title="Bugs">
    <template #actions>
      <RouterLink :to="newBugPath" class="btn btn-primary"><IconAdd />New bug</RouterLink>
    </template>
  </PageHeader>

  <div class="page-body bugs-page">
    <form
      class="filters-bar"
      role="search"
      aria-label="Filter bugs"
      @submit.prevent
    >
      <FormField id="bugs-status" label="Status">
        <template #default="{ inputId }">
          <select
            :id="inputId"
            class="select"
            :value="urlStatus"
            @change="handleStatusChange"
          >
            <option
              v-for="opt in BUG_STATUS_FILTER_OPTIONS"
              :key="opt.value || 'any'"
              :value="opt.value"
            >
              {{ opt.label }}
            </option>
          </select>
        </template>
      </FormField>

      <FormField id="bugs-severity" label="Severity">
        <template #default="{ inputId }">
          <select
            :id="inputId"
            class="select"
            :value="urlSeverity"
            @change="handleSeverityChange"
          >
            <option value="">Any</option>
            <option v-for="level in BUG_SEVERITIES" :key="level" :value="level">
              {{ level }}
            </option>
          </select>
        </template>
      </FormField>
    </form>

    <div :aria-busy="loading && loaded ? 'true' : undefined">
      <AsyncState
        :loading="loading && !loaded"
        :error="loadError"
        :empty="bugs.length === 0"
        :empty-title="hasActiveFilters ? 'No bug matches' : 'No bugs yet'"
        :empty-description="
          hasActiveFilters
            ? 'Try a different status or severity, or clear the filters to see all bugs.'
            : 'File a bug report on its own or from a failed case during a run.'
        "
        @retry="fetchBugs"
      >
        <template #empty-action>
          <button v-if="hasActiveFilters" type="button" class="btn" @click="clearFilters">
            <IconClearFilters />Clear filters
          </button>
          <RouterLink v-else :to="newBugPath" class="btn btn-primary"><IconAdd />New bug</RouterLink>
        </template>

        <DataTable
          :columns="columns"
          :rows="bugs"
          :row-key="(b) => b.id"
          caption="Bug reports"
        >
          <template #cell-key="{ row }">
            <span class="id">{{ row.key }}</span>
          </template>

          <template #cell-title="{ row }">
            <RouterLink :to="bugPath(row.id)" class="bug-title wrap-anywhere" :lang="langOf(row.title)">{{ row.title }}</RouterLink>
            <span v-if="row.caseTitle" class="bug-case muted wrap-anywhere" :lang="langOf(row.caseTitle)">{{ row.caseTitle }}</span>
          </template>

          <template #cell-severity="{ row }">
            <span :class="{ 'is-blocker': row.severity === 'blocker' }">{{ row.severity }}</span>
          </template>

          <template #cell-updated="{ row }">
            <time :datetime="row.updatedAt" class="date muted">{{ formatDate(row.updatedAt) }}</time>
          </template>
        </DataTable>

        <nav v-if="totalPages > 1" class="pagination" aria-label="Bugs pagination">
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
</template>

<style scoped>
.bugs-page {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.filters-bar {
  display: grid;
  gap: var(--space-3) var(--space-4);
}

.bug-title {
  display: block;
  width: fit-content;
  max-width: 100%;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
  line-height: 1.35;
  letter-spacing: -0.015em;
  text-decoration: none;
}

.bug-title:hover {
  text-decoration: underline;
}

.bug-case {
  display: block;
  font-size: var(--font-size-xs);
}

.is-blocker {
  font-weight: var(--font-weight-bold);
}

.date {
  white-space: nowrap;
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
    grid-template-columns: repeat(2, minmax(0, 260px));
  }
}
</style>
