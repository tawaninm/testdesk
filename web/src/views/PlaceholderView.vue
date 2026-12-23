<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";
import PageHeader from "../components/PageHeader.vue";

const route = useRoute();
const heading = computed(() => route.meta.heading ?? route.meta.title ?? "Project");
</script>

<template>
  <PageHeader :title="heading" />
  <div class="page-body">
    <p class="stop-line" data-stop>This screen is not built yet.</p>
  </div>
</template>
