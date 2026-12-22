<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";

const route = useRoute();
const heading = computed(() => route.meta.heading ?? route.meta.title ?? "Project");
</script>

<template>
  <section class="placeholder-page">
    <div class="page-header">
      <h1>{{ heading }}</h1>
    </div>
    <div class="surface-card placeholder-card">
      <p class="muted">This screen will be implemented in an upcoming milestone.</p>
    </div>
  </section>
</template>

<style scoped>
.placeholder-card {
  padding: var(--space-6);
}
</style>
