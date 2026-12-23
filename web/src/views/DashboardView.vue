<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { RouterLink, useRoute } from "vue-router";
import { api, ApiError, type Dashboard, type Severity } from "../api/client.ts";
import AsyncState from "../components/AsyncState.vue";
import { langOf } from "../components/lang.ts";
import MixedText from "../components/MixedText.vue";
import PageHeader from "../components/PageHeader.vue";
import { formatActivitySentence } from "../dashboard/activity.ts";
import { countsInWords, wholePercent } from "../run/results.ts";
import { useProjectsStore } from "../stores/projects.ts";
import { useTourStore } from "../stores/tour.ts";
import { IconAdd, IconBack, IconStart } from "../icons.ts";

const SEVERITIES: readonly Severity[] = ["blocker", "critical", "major", "minor"];

const dateTimeFormatter = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
});

const route = useRoute();
const projectsStore = useProjectsStore();
const tour = useTourStore();

const projectId = computed(() =>
  typeof route.params.projectId === "string" ? route.params.projectId : "",
);

const newCasePath = computed(() => `/projects/${encodeURIComponent(projectId.value)}/cases/new`);
const newRunPath = computed(() => `/projects/${encodeURIComponent(projectId.value)}/runs/new`);

const dashboard = ref<Dashboard | null>(null);
const caseTotal = ref<number | null>(null);
const loading = ref(true);
const loadError = ref<string | null>(null);
const notFound = ref(false);

let fetchToken = 0;
let left = false;

function runPath(runId: string): string {
  return `/projects/${encodeURIComponent(projectId.value)}/runs/${encodeURIComponent(runId)}`;
}

function bugSeverityPath(severity: Severity): string {
  return `/projects/${encodeURIComponent(projectId.value)}/bugs?status=not_fixed&severity=${severity}`;
}

function bugCount(severity: Severity): number {
  return dashboard.value?.openBugsBySeverity[severity] ?? 0;
}

const hasBugs = computed(() => SEVERITIES.some((severity) => bugCount(severity) > 0));

function formatDateTime(iso: string): string {
  return dateTimeFormatter.format(new Date(iso));
}

async function fetchDashboard(): Promise<void> {
  const pid = projectId.value;
  if (!pid) return;

  const token = ++fetchToken;
  loading.value = true;
  loadError.value = null;
  notFound.value = false;

  try {
    const data = await api.getDashboard(pid);
    if (token !== fetchToken || left || projectId.value !== pid) return;

    let totalCases: number | null = null;
    if (data.recentRuns.length === 0) {
      const casesRes = await api.listCases(pid, { page: 1 });
      if (token !== fetchToken || left || projectId.value !== pid) return;
      totalCases = casesRes.total;
    }

    dashboard.value = data;
    tour.offer("project");
    caseTotal.value = totalCases;
  } catch (err) {
    if (token !== fetchToken || left || projectId.value !== pid) return;
    if (err instanceof ApiError && err.status === 401) return;
    if (err instanceof ApiError && err.status === 404) {
      notFound.value = true;
      return;
    }
    loadError.value = "Could not load dashboard. Please try again.";
  } finally {
    if (token === fetchToken && !left && projectId.value === pid) {
      loading.value = false;
    }
  }
}

watch(
  projectId,
  () => {
    dashboard.value = null;
    caseTotal.value = null;
    loadError.value = null;
    notFound.value = false;
    void fetchDashboard();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  left = true;
  fetchToken += 1;
});
</script>

<template>
  <PageHeader :title="notFound ? 'Project not found' : 'Dashboard'" />

  <div class="page-body">
    <div v-if="notFound" class="empty-block">
      <p class="empty-title stop-line" data-stop>
        This project does not exist, or you are not a member of it.
      </p>
      <RouterLink to="/projects" class="btn"><IconBack />Back to projects</RouterLink>
    </div>

    <AsyncState
      v-else
      :loading="loading"
      :error="loadError"
      :empty="false"
      @retry="fetchDashboard"
    >
      <div v-if="dashboard" class="dashboard">
        <p
          v-if="projectsStore.currentProject?.description"
          class="project-description muted wrap-anywhere"
          :lang="langOf(projectsStore.currentProject.description)"
        >{{ projectsStore.currentProject.description }}</p>
        <section
          v-if="dashboard.recentRuns.length > 0 || hasBugs"
          class="dashboard-section"
          aria-labelledby="dashboard-bugs-heading"
        >
          <h2 id="dashboard-bugs-heading" class="section-heading stop-line" data-stop>
            Bugs not fixed yet
          </h2>

          <ul class="bugs-list" aria-label="Bugs not fixed yet">
            <li v-for="sev in SEVERITIES" :key="sev" class="bug-item">
              <RouterLink
                :to="bugSeverityPath(sev)"
                class="bug-link"
                :class="{ 'is-zero': bugCount(sev) === 0 }"
              >
                <span class="bug-count id">{{ bugCount(sev) }}</span>{{ " " }}<span class="bug-word">{{ sev }}</span>
              </RouterLink>
            </li>
          </ul>
        </section>

        <section class="dashboard-section" aria-labelledby="dashboard-runs-heading">
          <h2 id="dashboard-runs-heading" class="section-heading">Latest runs</h2>

          <div v-if="dashboard.recentRuns.length === 0" class="empty-block">
            <p class="empty-title stop-line" data-stop>
              {{ caseTotal === 0 ? "No test cases yet" : "No runs yet" }}
            </p>
            <p class="empty-text muted">
              {{
                caseTotal === 0
                  ? "Write test cases first, then start a run to track pass rates."
                  : "Start a run from your test cases to track pass rates."
              }}
            </p>
            <RouterLink
              :to="caseTotal === 0 ? newCasePath : newRunPath"
              class="btn btn-primary"
            >
              <component :is="caseTotal === 0 ? IconAdd : IconStart" />{{ caseTotal === 0 ? "Write your first test case" : "Start your first run" }}
            </RouterLink>
          </div>

          <ol v-else class="runs-list" aria-label="Latest runs">
            <li
              v-for="item in dashboard.recentRuns"
              :key="item.id"
              class="run-row stop-line"
              data-stop
            >
              <div class="run-info">
                <RouterLink :to="runPath(item.id)" class="run-name wrap-anywhere" :lang="langOf(item.name)">{{ item.name }}</RouterLink>
                <p class="run-counts muted">{{ countsInWords(item.counts) }}</p>
              </div>
              <div class="run-metric" :class="{ 'is-empty': item.passRate === null }">
                <span v-if="item.passRate !== null" class="run-rate id">{{ wholePercent(item.passRate) }}%</span>
                <span v-else class="run-no-results muted">no results</span>
                <div v-if="item.passRate !== null" class="run-bar-track" aria-hidden="true">
                  <div class="run-bar-fill" data-bar :style="{ width: `${wholePercent(item.passRate)}%` }" />
                </div>
              </div>
            </li>
          </ol>
        </section>

        <section
          v-if="dashboard.activity.length > 0"
          class="dashboard-section"
          aria-labelledby="dashboard-activity-heading"
        >
          <h2 id="dashboard-activity-heading" class="section-heading stop-line" data-stop>
            Recent activity
          </h2>

          <ol class="activity-list" aria-label="Recent activity">
            <li
              v-for="(item, index) in dashboard.activity"
              :key="`${item.at}-${item.kind}-${index}`"
              class="activity-row"
            >
              <span class="activity-text wrap-anywhere"><MixedText :text="formatActivitySentence(item)" /></span>{{ " " }}<time :datetime="item.at" class="activity-time muted">{{ formatDateTime(item.at) }}</time>
            </li>
          </ol>
        </section>
      </div>
    </AsyncState>
  </div>
</template>

<style scoped>
.dashboard {
  display: flex;
  flex-direction: column;
  gap: var(--space-8);
}

.project-description {
  max-width: 70ch;
  margin-top: calc(-1 * var(--space-3)); /* belongs to the title above it */
  white-space: pre-line;
}

.dashboard-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
}

.section-heading {
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
  line-height: var(--font-line-height-snug);
  letter-spacing: var(--font-tracking-tight);
}

.empty-block {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-1) 0 var(--space-5);
  border-bottom: 1px solid var(--color-rule);
}

.empty-title {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-bold);
  line-height: var(--font-line-height-snug);
  letter-spacing: var(--font-tracking-tight);
}

.empty-text {
  max-width: 60ch;
}

.runs-list {
  display: flex;
  flex-direction: column;
}

.run-row {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding-block: var(--space-4);
  border-bottom: 1px solid var(--color-rule);
}

.run-row:first-child {
  padding-top: var(--space-2);
}

.run-info {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.run-name {
  display: block;
  width: fit-content;
  max-width: 100%;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
  line-height: var(--font-line-height-snug);
  letter-spacing: var(--font-tracking-tight);
  text-decoration: none;
}

.run-name:hover {
  text-decoration: underline;
}

.run-counts {
  font-size: var(--font-size-xs);
  overflow-wrap: anywhere;
}

.run-metric {
  display: grid;
  grid-template-columns: 5.75rem minmax(0, 1fr);
  align-items: center;
  gap: var(--space-3);
}

.run-metric.is-empty {
  display: flex;
  align-items: center;
}

.run-rate {
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-bold);
  line-height: var(--font-line-height-tight);
  letter-spacing: var(--font-tracking-tight);
}

.run-no-results {
  font-size: var(--font-size-sm);
  white-space: nowrap;
}

.run-bar-track {
  width: 100%;
  height: var(--space-3);
  padding: 0;
  border: 0;
  border-radius: var(--radius-none);
  background-color: var(--color-surface-muted);
}

.run-bar-fill {
  height: 100%;
  border-radius: var(--radius-none);
  background-color: var(--color-text);
}

.bugs-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2) var(--space-6);
}

.bug-item {
  min-width: 0;
}

.bug-link {
  display: inline-flex;
  align-items: baseline;
  gap: var(--space-2);
  min-height: var(--control-height-md);
  text-decoration: none;
}

.bug-link:hover .bug-word {
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 4px;
}

.bug-link.is-zero {
  color: var(--color-text-muted);
}

.bug-count {
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-bold);
  line-height: var(--font-line-height-tight);
  letter-spacing: var(--font-tracking-tight);
}

.bug-link.is-zero .bug-count {
  font-weight: var(--font-weight-medium);
}

.bug-word {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  line-height: var(--font-line-height-snug);
}

.activity-list {
  display: flex;
  flex-direction: column;
}

.activity-row {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding-block: var(--space-3);
  border-bottom: 1px solid var(--color-rule);
}

.activity-row:first-child {
  padding-top: var(--space-1);
}

.activity-text {
  min-width: 0;
  font-size: var(--font-size-sm);
  line-height: var(--font-line-height-normal);
}

.activity-time {
  font-size: var(--font-size-xs);
  white-space: nowrap;
}

@media (min-width: 520px) {
  .bugs-list {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

@media (min-width: 768px) {
  .dashboard {
    gap: var(--space-10);
  }

  .run-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(260px, 380px);
    align-items: center;
    gap: var(--space-3) var(--space-8);
  }

  .run-metric,
  .run-metric.is-empty {
    display: grid;
    grid-template-columns: 6.5rem minmax(0, 1fr);
    gap: var(--space-4);
  }

  .run-rate,
  .run-no-results {
    text-align: right;
  }

  .activity-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: baseline;
    gap: var(--space-1) var(--space-6);
  }
}
</style>
