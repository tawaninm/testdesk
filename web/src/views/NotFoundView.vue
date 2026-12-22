<script setup lang="ts">
import { RouterLink } from "vue-router";
</script>

<template>
  <section class="surface-card not-found-page">
    <h1>Page not found</h1>
    <p class="muted">The page you requested could not be found.</p>
    <RouterLink to="/projects" class="btn">Back to projects</RouterLink>
  </section>
</template>

<style scoped>
.not-found-page {
  padding: var(--space-6);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-3);
}
</style>
