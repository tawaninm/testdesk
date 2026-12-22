<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from "vue";
import { RouterLink, RouterView, useRoute } from "vue-router";
import AsyncState from "../components/AsyncState.vue";
import { useProjectsStore } from "../stores/projects.ts";

const route = useRoute();
const projectsStore = useProjectsStore();

const projectId = computed(() => {
  const param = route.params.projectId;
  return typeof param === "string" ? param : "";
});

function load(): void {
  if (!projectId.value) return;
  void projectsStore.loadProject(projectId.value);
}

watch(projectId, () => load(), { immediate: true });

onBeforeUnmount(() => {
  projectsStore.clearCurrentProject();
});
</script>

<template>
  <AsyncState
    v-if="projectsStore.currentProjectStatus === 'loading' || projectsStore.currentProjectStatus === 'idle'"
    :loading="true"
    :error="null"
    :empty="false"
  />

  <section
    v-else-if="projectsStore.currentProjectStatus === 'not_found'"
    class="surface-card not-found-card"
  >
    <h1>Project not found</h1>
    <p class="muted">This project does not exist or you do not have access to it.</p>
    <RouterLink to="/projects" class="btn">Back to projects</RouterLink>
  </section>

  <AsyncState
    v-else-if="projectsStore.currentProjectStatus === 'error'"
    :loading="false"
    :error="projectsStore.currentProjectError"
    :empty="false"
    @retry="load"
  />

  <RouterView v-else />
</template>

<style scoped>
.not-found-card {
  padding: var(--space-6);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-3);
}
</style>
