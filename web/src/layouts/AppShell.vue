<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { RouterLink, RouterView, useRoute, useRouter } from "vue-router";
import BrandMark from "../components/BrandMark.vue";
import { useAuthStore } from "../stores/auth.ts";
import { useProjectsStore } from "../stores/projects.ts";
import { useToastStore } from "../stores/toast.ts";

const auth = useAuthStore();
const projectsStore = useProjectsStore();
const toast = useToastStore();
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
  () => Boolean(routeProjectId.value) && projectsStore.currentProjectStatus === "ready",
);

interface NavItem {
  name: string;
  to: string;
  exact: boolean;
}

const navItems = computed<NavItem[]>(() => {
  const id = routeProjectId.value;
  if (!id) return [];
  const base = `/projects/${encodeURIComponent(id)}`;
  return [
    { name: "Dashboard", to: base, exact: true },
    { name: "Test cases", to: `${base}/cases`, exact: false },
    { name: "Runs", to: `${base}/runs`, exact: false },
    { name: "Bugs", to: `${base}/bugs`, exact: false },
    { name: "Members", to: `${base}/members`, exact: false },
  ];
});

function isNavActive(item: NavItem): boolean {
  if (item.exact) {
    return route.path === item.to;
  }
  return route.path === item.to || route.path.startsWith(`${item.to}/`);
}

function handleProjectChange(event: Event): void {
  const target = event.target as HTMLSelectElement;
  if (target.value) {
    void router.push(`/projects/${encodeURIComponent(target.value)}`);
  }
}

async function handleLogout(): Promise<void> {
  if (loggingOut.value) return;
  loggingOut.value = true;
  try {
    await auth.logout();
    projectsStore.reset();
    toast.clear();
    await router.push({ name: "login" });
  } finally {
    loggingOut.value = false;
  }
}
</script>

<template>
  <div class="app-shell">
    <header class="app-header on-band">
      <div class="header-inner">
        <div class="header-left">
          <RouterLink to="/projects" class="app-brand"><BrandMark /></RouterLink>
          <div class="switcher">
            <label class="switcher-label" for="project-switcher">Project</label>
            <select
              id="project-switcher"
              class="select switcher-select"
              :value="selectedProjectId"
              @change="handleProjectChange"
            >
              <option value="" disabled>Select project</option>
              <option v-for="proj in switcherOptions" :key="proj.id" :value="proj.id">{{ proj.name }}</option>
            </select>
          </div>
        </div>

        <div class="header-right">
          <span class="user-name wrap-anywhere">{{ auth.user?.displayName }}</span>
          <button type="button" class="btn btn-sm log-out" :disabled="loggingOut" @click="handleLogout">
            Log out
          </button>
        </div>
      </div>
      <nav v-if="showProjectNav" class="project-nav" aria-label="Project navigation">
        <ul class="nav-list">
          <li v-for="item in navItems" :key="item.to" class="nav-item">
            <RouterLink :to="item.to" custom v-slot="{ href, navigate }">
              <a
                :href="href"
                class="nav-link"
                :aria-current="isNavActive(item) ? 'page' : undefined"
                @click="navigate"
              >
                {{ item.name }}
              </a>
            </RouterLink>
          </li>
        </ul>
      </nav>
    </header>
    <main class="app-main">
      <RouterView />
    </main>
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}

.header-inner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3) var(--space-6);
  max-width: calc(var(--page-width) + 2 * var(--page-gutter));
  margin: 0 auto;
  padding: var(--space-3) var(--page-gutter);
}

.header-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3) var(--space-6);
  min-width: 0;
  flex: 1 1 auto;
}

.app-brand {
  display: inline-flex;
  align-items: center;
  min-height: var(--control-height-sm);
  color: inherit;
  text-decoration: none;
}

.switcher {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  flex: 0 1 calc(var(--space-10) * 8);
}

.switcher-label {
  color: var(--color-band-text-muted);
}

.switcher-select {
  text-overflow: ellipsis;
  border-color: var(--color-band-border);
  background-color: var(--color-band-surface);
  color: var(--color-band-text);
}

.header-right {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
}

.user-name {
  max-width: calc(var(--space-10) * 4);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-band-text-muted);
}

.log-out {
  border-color: var(--color-band-border);
  background: none;
  color: inherit;
}

.log-out:hover:not(:disabled) {
  background-color: var(--color-band-text);
  color: var(--color-band-surface);
}

.project-nav {
  overflow-x: auto;
}

.nav-list {
  display: flex;
  gap: var(--space-5);
  width: max-content;
  min-width: 100%;
  max-width: none;
  padding: 0 max(var(--page-gutter), calc((100vw - var(--page-width)) / 2));
  list-style: none;
}

.nav-link {
  display: inline-flex;
  align-items: center;
  min-height: var(--control-height-touch);
  color: var(--color-band-text-muted);
  text-decoration: none;
  white-space: nowrap;
}

.nav-link:focus-visible {
  outline-offset: -3px;
}

.nav-link:hover {
  color: var(--color-band-text);
}

/* Yellow marks where you are, here and on the result strip */
.nav-link[aria-current="page"] {
  color: var(--color-band-text);
  font-weight: var(--font-weight-semibold);
  box-shadow: inset 0 -3px 0 var(--color-here);
}

.app-main {
  flex: 1 1 auto;
  min-width: 0;
}

@media (width < 768px) {
  .header-inner { display: grid; grid-template-columns: auto minmax(0, 1fr); }
  .header-left { display: contents; }
  .header-right { justify-self: end; max-width: 100%; }
  .nav-list { gap: var(--space-4); }
  .switcher { order: 3; grid-column: 1 / -1; }
  .switcher-select { min-height: var(--control-height-touch); }
}
</style>
