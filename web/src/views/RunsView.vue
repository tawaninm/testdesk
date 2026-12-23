<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter, type LocationQueryRaw } from "vue-router";
import { api, ApiError, type ResultCounts, type RunSummary } from "../api/client.ts";
import AsyncState from "../components/AsyncState.vue";
import DataTable, { type DataTableColumn } from "../components/DataTable.vue";
import PageHeader from "../components/PageHeader.vue";
import { useProjectsStore } from "../stores/projects.ts";

const DEFAULT_PAGE_SIZE = 50;

const route = useRoute();
const router = useRouter();
const projectsStore = useProjectsStore();

const projectId = computed(() => {
  if (projectsStore.currentProject?.id) return projectsStore.currentProject.id;
  return typeof route.params.projectId === "string" ? route.params.projectId : "";
});

const urlPage = computed(() => {
  if (typeof route.query.page !== "string") return 1;
  const parsed = Number.parseInt(route.query.page, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
});

const newRunPath = computed(() => `/projects/${encodeURIComponent(projectId.value)}/runs/new`);

const runs = ref<RunSummary[]>([]);
const total = ref(0);
const currentPage = ref(1);
const pageSize = ref(DEFAULT_PAGE_SIZE);
const loaded = ref(false);
const loading = ref(true);
const loadError = ref<string | null>(null);

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)));

const columns: DataTableColumn<RunSummary>[] = [
  { key: "name", label: "Name" },
  { key: "type", label: "Type", narrow: true, bare: true, value: (r) => r.type },
  { key: "status", label: "Status", narrow: true, bare: true, value: (r) => r.status },
  { key: "passRate", label: "Pass rate", align: "right", narrow: true, bare: true },
  { key: "createdBy", label: "Started by", narrow: true },
  { key: "createdAt", label: "Date", align: "right", narrow: true, bare: true },
];

const dateFormatter = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

function formatDate(iso: string): string {
  return dateFormatter.format(new Date(iso));
}

function formatCounts(counts: ResultCounts): string {
  const parts: string[] = [];
  if (counts.pass > 0) parts.push(`${counts.pass} passed`);
  if (counts.fail > 0) parts.push(`${counts.fail} failed`);
  if (counts.blocked > 0) parts.push(`${counts.blocked} blocked`);
  if (counts.skipped > 0) parts.push(`${counts.skipped} skipped`);
  if (counts.untested > 0) parts.push(`${counts.untested} untested`);
  return parts.join(", ");
}

function formatPassRate(rate: number | null): string {
  return rate === null ? "no results" : `${Math.round(rate * 100)}%`;
}

function runPath(runId: string): string {
  return `/projects/${encodeURIComponent(projectId.value)}/runs/${encodeURIComponent(runId)}`;
}

function buildQuery(page: number): LocationQueryRaw {
  return page > 1 ? { page: String(page) } : {};
}

function goToPage(page: number): void {
  const clamped = Math.min(Math.max(page, 1), totalPages.value);
  if (clamped === urlPage.value) return;
  void router.push({ query: buildQuery(clamped) });
}

let fetchToken = 0;

async function fetchRuns(): Promise<void> {
  const pid = projectId.value;
  if (!pid) return;

  const token = ++fetchToken;
  loading.value = true;
  loadError.value = null;

  try {
    const res = await api.listRuns(pid, urlPage.value);
    if (token !== fetchToken) return;

    const pages = Math.max(1, Math.ceil(res.total / res.pageSize));
    if (res.page > pages) {
      void router.replace({ query: buildQuery(pages) });
      return;
    }

    runs.value = res.items;
    total.value = res.total;
    currentPage.value = res.page;
    pageSize.value = res.pageSize;
    loaded.value = true;
  } catch (err) {
    if (token !== fetchToken) return;
    if (err instanceof ApiError && err.status === 401) return;
    loadError.value = "Could not load runs. Please try again.";
  } finally {
    if (token === fetchToken) {
      loading.value = false;
    }
  }
}

watch(projectId, (next, prev) => {
  if (prev && next !== prev) {
    loaded.value = false;
    runs.value = [];
    total.value = 0;
  }
});

watch(
  [projectId, urlPage],
  () => {
    void fetchRuns();
  },
  { immediate: true },
);
</script>

<template>
  <PageHeader title="Runs">
    <template #actions>
      <RouterLink :to="newRunPath" class="btn btn-primary">New run</RouterLink>
    </template>
  </PageHeader>

  <div class="page-body">
    <div :aria-busy="loading && loaded ? 'true' : undefined">
      <AsyncState
        :loading="loading && !loaded"
        :error="loadError"
        :empty="runs.length === 0"
        empty-title="No runs yet"
        empty-description="Start a run from your test cases to record results and log bugs."
        @retry="fetchRuns"
      >
        <template #empty-action>
          <RouterLink :to="newRunPath" class="btn btn-primary">New run</RouterLink>
        </template>

        <DataTable
          :columns="columns"
          :rows="runs"
          :row-key="(r) => r.id"
          caption="Test runs"
        >
          <template #cell-name="{ row }">
            <RouterLink :to="runPath(row.id)" class="run-title">{{ row.name }}</RouterLink>
            <span v-if="formatCounts(row.counts)" class="run-counts muted">{{ formatCounts(row.counts) }}</span>
          </template>

          <template #cell-passRate="{ row }">
            <span class="id" :class="{ muted: row.passRate === null }">{{ formatPassRate(row.passRate) }}</span>
          </template>

          <template #cell-createdBy="{ row }">
            <span class="started-by">{{ row.createdBy }}</span>
          </template>

          <template #cell-createdAt="{ row }">
            <time :datetime="row.createdAt" class="date muted">{{ formatDate(row.createdAt) }}</time>
          </template>
        </DataTable>

        <nav v-if="totalPages > 1" class="pagination" aria-label="Runs pagination">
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
.run-title {
  display: block;
  width: fit-content;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
  line-height: 1.35;
  letter-spacing: -0.015em;
  text-decoration: none;
}

.run-title:hover {
  text-decoration: underline;
}

.run-counts {
  display: block;
  font-size: var(--font-size-xs);
}

.started-by {
  display: inline-block;
  max-width: 18ch;
  overflow-wrap: anywhere;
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
</style>
