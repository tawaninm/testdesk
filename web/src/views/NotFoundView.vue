<script setup lang="ts">
import { RouterLink } from "vue-router";
import PageHeader from "../components/PageHeader.vue";
import { IconBack } from "../icons.ts";
</script>

<template>
  <PageHeader title="Page not found" />
  <div class="page-body">
    <p>Nothing lives at this address. Check the link, or start from your projects.</p>
    <RouterLink to="/projects" class="btn"><IconBack />Back to projects</RouterLink>
  </div>
</template>

<style scoped>
.btn {
  margin-top: var(--space-4);
}
</style>
