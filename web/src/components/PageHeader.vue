<script setup lang="ts">
// Page title on the navy band, joined to the shell above it. Actions go on the right, anything else (the result strip) below.
import { onMounted, ref } from "vue";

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
  <div class="page-header on-band">
    <div class="page-header-inner">
      <h1 ref="heading" tabindex="-1" class="wrap-anywhere">{{ title }}</h1>
      <div v-if="$slots.actions" class="page-header-actions"><slot name="actions" /></div>
    </div>
    <slot />
  </div>
</template>

<style scoped>
.page-header {
  padding: var(--space-5) var(--page-gutter) var(--space-6);
}

.page-header-inner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  max-width: var(--page-width);
  margin: 0 auto;
}

h1 { min-width: 0; }

.page-header-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
</style>
