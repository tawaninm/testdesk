<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { RouterLink, RouterView, useRoute, useRouter } from "vue-router";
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
    <header class="app-header">
      <div class="header-inner">
        <div class="header-left">
          <RouterLink to="/projects" class="app-brand">testdesk</RouterLink>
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
          <button type="button" class="btn btn-sm" :disabled="loggingOut" @click="handleLogout">
            Log out
          </button>
        </div>
      </div>
    </header>

    <div class="shell-body" :class="{ 'has-nav': showProjectNav }">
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

      <main class="app-main">
        <div class="main-inner">
          <RouterView />
        </div>
      </main>
    </div>
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}

.app-header {
  background-color: var(--color-surface);
  border-bottom: 1px solid var(--color-border);
}

.header-inner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  min-width: 0;
}

.header-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
  flex: 1 1 auto;
}

.app-brand {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  color: var(--color-text);
  text-decoration: none;
  white-space: nowrap;
  padding: var(--space-1) 0;
  min-height: var(--control-height-sm);
  display: inline-flex;
  align-items: center;
}

.app-brand:hover {
  color: var(--color-accent);
}

.switcher {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  flex: 1 1 auto;
  max-width: 100%;
}

.switcher-label {
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-muted);
  white-space: nowrap;
  flex-shrink: 0;
}

.switcher-select {
  min-height: var(--control-height-sm);
  min-width: 0;
  width: 100%;
  max-width: calc(var(--space-10) * 6);
  overflow: hidden;
  text-overflow: ellipsis;
}

.header-right {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
  max-width: 100%;
}

.user-name {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  color: var(--color-text);
  max-width: calc(var(--space-10) * 4);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shell-body {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.project-nav {
  background-color: var(--color-surface);
  border-bottom: 1px solid var(--color-border);
  overflow-x: auto;
  max-width: 100%;
}

.nav-list {
  list-style: none;
  padding: var(--space-2) var(--space-4);
  display: flex;
  flex-direction: row;
  gap: var(--space-1);
}

.nav-item {
  flex-shrink: 0;
}

.nav-link {
  display: inline-flex;
  align-items: center;
  min-height: var(--control-height-sm);
  padding: 0 var(--space-3);
  border-radius: var(--radius-sm);
  color: var(--color-text-muted);
  text-decoration: none;
  font-weight: var(--font-weight-medium);
  white-space: nowrap;
}

.nav-link:hover {
  background-color: var(--color-surface-muted);
  color: var(--color-text);
}

.nav-link[aria-current="page"] {
  background-color: var(--color-surface-muted);
  color: var(--color-accent);
  font-weight: var(--font-weight-semibold);
}

.app-main {
  flex: 1 1 auto;
  min-width: 0;
  padding: var(--space-4);
}

.main-inner {
  width: 100%;
  max-width: calc(var(--space-10) * 30);
  margin: 0 auto;
  min-width: 0;
}

@media (min-width: 1024px) {
  .header-inner {
    padding: var(--space-3) var(--space-6);
  }

  .shell-body.has-nav {
    display: grid;
    grid-template-columns: calc(var(--space-10) * 5) minmax(0, 1fr);
    align-items: stretch;
  }

  .project-nav {
    border-bottom: 0;
    border-right: 1px solid var(--color-border);
    overflow-x: visible;
  }

  .nav-list {
    flex-direction: column;
    padding: var(--space-4) var(--space-3);
    gap: var(--space-1);
  }

  .nav-link {
    width: 100%;
  }

  .app-main {
    padding: var(--space-6);
  }
}
</style>
