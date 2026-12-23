<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch, type Component } from "vue";
import { RouterLink, RouterView, useRoute, useRouter } from "vue-router";
import { langOf } from "../components/lang.ts";
import { centreOf, type Point } from "../line/geometry.ts";
import LineRoute from "../line/LineRoute.vue";
import { projectLine } from "../line/project-line.ts";
import { useRedraw } from "../line/use-redraw.ts";
import { useAuthStore } from "../stores/auth.ts";
import { useProjectsStore } from "../stores/projects.ts";
import { useToastStore } from "../stores/toast.ts";
import { useTourStore } from "../stores/tour.ts";
import { useUnsavedStore } from "../stores/unsaved.ts";
import type { TourName } from "../tour/steps.ts";
import TourGuide from "../tour/TourGuide.vue";
import SessionEndedDialog from "../unsaved/SessionEndedDialog.vue";
import UnsavedDialog from "../unsaved/UnsavedDialog.vue";
import { IconBug, IconCases, IconDashboard, IconDocs, IconLogOut, IconMembers, IconRuns, IconTour } from "../icons.ts";

const auth = useAuthStore();
const projectsStore = useProjectsStore();
const toast = useToastStore();
const tour = useTourStore();
const unsaved = useUnsavedStore();
const route = useRoute();
const router = useRouter();

const loggingOut = ref(false);

onMounted(() => {
  void projectsStore.ensureListLoaded();
});

const routeProjectId = computed(() => {
  const param = route.params.projectId;
  return typeof param === "string" ? param : null;
});

const switcherOptions = computed(() => {
  const list = projectsStore.projects;
  const current = projectsStore.currentProject;
  if (current && !list.some((p) => p.id === current.id)) {
    return [{ id: current.id, name: current.name }, ...list];
  }
  return list;
});

const selectedProjectId = computed(() => {
  if (!routeProjectId.value) return "";
  if (projectsStore.currentProject?.id === routeProjectId.value) {
    return projectsStore.currentProject.id;
  }
  if (switcherOptions.value.some((p) => p.id === routeProjectId.value)) {
    return routeProjectId.value;
  }
  return "";
});

const showProjectNav = computed(
  () => Boolean(routeProjectId.value) && !["not_found", "error"].includes(projectsStore.currentProjectStatus),
);
const lineColour = computed(() => (routeProjectId.value ? projectLine(routeProjectId.value) : undefined));

/** What the Tour button shows on this page. */
const tourHere = computed<TourName | null>(() => {
  if (route.name === "projects") return "projects";
  if (!showProjectNav.value) return null;
  return route.name === "project-run-detail" ? "run" : "project";
});

interface NavItem {
  name: string;
  icon: Component;
  to: string;
  exact: boolean;
}

const navItems = computed<NavItem[]>(() => {
  const id = routeProjectId.value;
  if (!id) return [];
  const base = `/projects/${encodeURIComponent(id)}`;
  return [
    { name: "Dashboard", icon: IconDashboard, to: base, exact: true },
    { name: "Test cases", icon: IconCases, to: `${base}/cases`, exact: false },
    { name: "Runs", icon: IconRuns, to: `${base}/runs`, exact: false },
    { name: "Bugs", icon: IconBug, to: `${base}/bugs`, exact: false },
    { name: "Members", icon: IconMembers, to: `${base}/members`, exact: false },
  ];
});

function isNavActive(item: NavItem): boolean {
  if (item.exact) {
    return route.path === item.to;
  }
  return route.path === item.to || route.path.startsWith(`${item.to}/`);
}

async function handleProjectChange(event: Event): Promise<void> {
  const target = event.target as HTMLSelectElement;
  if (target.value) await router.push(`/projects/${encodeURIComponent(target.value)}`);
  target.value = selectedProjectId.value; // after "Keep editing" the page is still the old project
}

// The nav is the line, and the page hangs from its own stop. Where that stop is decides where the content starts
// (--spine). When that would leave the content too narrow, the line turns and runs down the left edge instead.
const MIN_CONTENT = 520;
const PAST_LAST_STOP = 24;

const shell = ref<HTMLElement | null>(null);
const main = ref<HTMLElement | null>(null);
const branch = shallowRef<Point[]>([]);
const trunk = shallowRef<Point[]>([]);
const turned = ref(false);
const turn = ref(12);

function draw(): void {
  const stage = shell.value;
  const page = main.value;
  if (!stage || !page) return;
  const stop = stage.querySelector("[aria-current] [data-nav-stop]");
  if (!stop) {
    stage.style.removeProperty("--spine");
    branch.value = trunk.value = [];
    turned.value = false;
    return;
  }
  const width = stage.clientWidth;
  const phone = width < 768;
  const [x, y] = centreOf(stop, stage);
  const edge = phone ? 28 : 46;
  const r = phone ? 12 : 17;
  const turns = x - edge > 2 * r && (phone || width - x < MIN_CONTENT + 64);
  const spine = turns ? edge : x;
  turn.value = r;
  turned.value = turns;
  stage.style.setProperty("--spine", `${spine}px`);

  const last = [...page.querySelectorAll("[data-stop]")].at(-1);
  const end = last ? centreOf(last, stage)[1] + PAST_LAST_STOP : page.getBoundingClientRect().bottom - stage.getBoundingClientRect().top;
  trunk.value = [[-20, y], [width + 20, y]];
  branch.value = turns
    ? [[x, y], [x, y + r], [x - r, y + 2 * r], [spine + r, y + 2 * r], [spine, y + 3 * r], [spine, end]]
    : [[x, y], [x, end]];
}

const redraw = useRedraw(draw, () => [shell.value, main.value]);
watch([() => route.path, showProjectNav], redraw, { flush: "post" });

async function handleLogout(): Promise<void> {
  if (loggingOut.value || !(await unsaved.confirmLeave())) return;
  loggingOut.value = true;
  try {
    await auth.logout();
    projectsStore.reset();
    toast.clear();
    await router.push({ name: "login" });
  } catch {
    toast.announce("Could not log out. Please try again.", "error");
  } finally {
    loggingOut.value = false;
  }
}
</script>

<template>
  <div ref="shell" class="app-shell" :class="{ 'is-turned': turned }" :style="{ '--line': lineColour }">
    <LineRoute v-if="branch.length" :points="branch" :trunk="trunk" :radius="turn" cap :draw-key="route.path" />
    <header class="app-header">
      <RouterLink to="/projects" class="wordmark">testdesk</RouterLink>
      <div class="switcher">
        <span v-if="lineColour" class="switcher-line" data-line />
        <label class="sr-only" for="project-switcher">Project</label>
        <select
          id="project-switcher"
          class="switcher-select"
          :value="selectedProjectId"
          @change="handleProjectChange"
        >
          <option value="" disabled>Select project</option>
          <option v-for="proj in switcherOptions" :key="proj.id" :value="proj.id" :lang="langOf(proj.name)">{{ proj.name }}</option>
        </select>
      </div>
      <span class="user-name muted" :lang="langOf(auth.user?.displayName)">{{ auth.user?.displayName }}</span>
      <RouterLink to="/docs" class="docs-link"><IconDocs />Docs</RouterLink>
      <div class="header-actions words-on-phone">
        <button v-if="tourHere" type="button" class="btn btn-sm" @click="tour.start(tourHere)"><IconTour />Tour</button>
        <button type="button" class="btn btn-sm" :disabled="loggingOut" @click="handleLogout"><IconLogOut />Log out</button>
      </div>
    </header>
    <nav v-if="showProjectNav" class="project-nav" aria-label="Project navigation">
      <ul class="nav-list">
        <li v-for="item in navItems" :key="item.to">
          <RouterLink :to="item.to" custom v-slot="{ href, navigate }">
            <a
              :href="href"
              class="nav-link"
              :aria-current="isNavActive(item) ? 'page' : undefined"
              @click="navigate"
            >
              <component :is="item.icon" />{{ item.name }}<span class="nav-stop" data-nav-stop />
            </a>
          </RouterLink>
        </li>
      </ul>
    </nav>
    <main ref="main">
      <RouterView />
    </main>
    <UnsavedDialog />
    <SessionEndedDialog />
    <TourGuide />
  </div>
</template>

<style scoped>
.app-shell {
  --line-width: var(--line-width-app);
  --reach: 36px;
  --spine: 120px;
  --hang: calc(var(--spine) + var(--reach));
  --header-top: 28px;
  position: relative;
  min-height: 100dvh;
}

/* The line passes above the title on its way to the edge */
.is-turned {
  --header-top: 56px;
}

.app-header {
  display: flex;
  align-items: center;
  gap: var(--space-4) var(--space-8);
  padding: var(--space-5) var(--page-gutter) 18px;
}

.wordmark:hover {
  text-decoration: underline;
}

.switcher {
  display: flex;
  flex: 0 1 auto;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.switcher-line {
  flex: none;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background-color: var(--line);
}

.switcher-select {
  min-width: 0;
  max-width: min(420px, 100%);
  min-height: var(--control-height-sm);
  padding: 0 2px;
  border: 0;
  border-bottom: 2px solid var(--color-text);
  background-color: var(--color-surface);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
  text-overflow: ellipsis;
  cursor: pointer;
}

.user-name {
  flex: 0 100 auto;
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.docs-link {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 6px;
}

.docs-link:not(:hover) {
  text-decoration: none;
}

.header-actions {
  display: flex;
  flex: none;
  gap: var(--space-2);
}

.nav-list {
  display: flex;
  gap: var(--space-6);
  padding: 0 var(--page-gutter);
}

/* The label and its stop are one link; the line runs behind the stop */
.nav-link {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 2px 0 46px;
  font-size: 1.1875rem;
  text-decoration: none;
  white-space: nowrap;
}

.nav-link:hover {
  text-decoration: underline;
  text-decoration-thickness: 2px;
}

.nav-link[aria-current="page"] {
  font-weight: var(--font-weight-bold);
}

.nav-stop {
  position: absolute;
  bottom: 14px;
  left: 0.625em; /* the middle of the icon */
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background-color: var(--color-surface);
  transform: translate(-50%, 50%);
}

[aria-current="page"] .nav-stop {
  width: 32px;
  height: 32px;
  border: 6px solid var(--color-text);
}

@media (min-width: 1000px) {
  .nav-list {
    gap: var(--space-10);
  }
}

@media (width < 768px) {
  .app-shell {
    --line-width: var(--line-width-narrow);
    --reach: 28px;
    --spine: 28px;
    --header-top: 40px;
  }

  .app-header {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    column-gap: var(--space-4);
    padding-block: 14px;
  }

  .user-name {
    max-width: 100%;
  }

  .switcher {
    order: 3;
    grid-column: 1 / 3;
  }

  .docs-link {
    order: 4;
    justify-self: end;
    padding: var(--space-2);
  }

  .switcher-select {
    flex: 1;
    max-width: none;
    min-height: var(--control-height-md);
  }

  .nav-list {
    justify-content: space-between;
    gap: 0;
  }

  .nav-link {
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: 6px 0 38px;
    font-size: clamp(0.75rem, 3.7vw, 0.9375rem);
  }

  .nav-stop {
    bottom: 11px;
    width: 10px;
    height: 10px;
  }

  [aria-current="page"] .nav-stop {
    width: 26px;
    height: 26px;
    border-width: 5px;
  }
}
</style>
