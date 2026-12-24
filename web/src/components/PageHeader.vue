<script setup lang="ts">
// The title of a page, next to its line. Actions go on the right.
import { onMounted, ref } from "vue";
import { langOf } from "./lang.ts";

defineProps<{ title: string }>();

const heading = ref<HTMLHeadingElement | null>(null);

function focus(): void {
  heading.value?.focus();
}

// After moving here from another page, the link or button that had focus may be gone; without this, focus is lost
onMounted(() => {
  if (window.history.state?.back && document.activeElement === document.body) focus();
});

defineExpose({ focus });
</script>

<template>
  <div class="page-header">
    <h1 ref="heading" tabindex="-1" class="wrap-anywhere" :lang="langOf(title)">{{ title }}</h1>
    <div v-if="$slots.actions" class="page-header-actions"><slot name="actions" /></div>
  </div>
</template>

<style scoped>
.page-header {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  justify-content: space-between;
  gap: var(--space-4) var(--space-6);
  max-width: calc(var(--hang) + 1120px + var(--page-gutter));
  padding: var(--header-top) var(--page-gutter) var(--space-6) var(--hang);
}

h1 {
  min-width: 0;
}

.page-header-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}

@media (width < 768px) {
  :slotted(.btn) {
    gap: 6px;
    padding-inline: var(--space-3);
  }
}
</style>
