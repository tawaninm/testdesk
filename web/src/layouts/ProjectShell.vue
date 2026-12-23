<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from "vue";
import { RouterLink, RouterView, useRoute } from "vue-router";
import PageHeader from "../components/PageHeader.vue";
import AsyncState from "../components/AsyncState.vue";
import { useProjectsStore } from "../stores/projects.ts";
import { IconBack } from "../icons.ts";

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
  <template v-if="projectsStore.currentProjectStatus === 'loading' || projectsStore.currentProjectStatus === 'idle'">
    <PageHeader :title="route.meta.heading ?? route.meta.title ?? ''" />
    <div class="page-body"><AsyncState :loading="true" :error="null" :empty="false" /></div>
  </template>

  <template v-else-if="projectsStore.currentProjectStatus === 'not_found'">
    <PageHeader title="Project not found" />
    <div class="page-body">
      <p>This project does not exist, or you are not a member of it. Ask its owner to add you.</p>
      <RouterLink to="/projects" class="btn"><IconBack />Back to projects</RouterLink>
    </div>
  </template>

  <template v-else-if="projectsStore.currentProjectStatus === 'error'">
    <PageHeader :title="route.meta.heading ?? route.meta.title ?? ''" />
    <div class="page-body">
      <AsyncState :loading="false" :error="projectsStore.currentProjectError" :empty="false" @retry="load" />
    </div>
  </template>

  <RouterView v-else />
</template>

<style scoped>
.btn {
  margin-top: var(--space-4);
}
</style>
