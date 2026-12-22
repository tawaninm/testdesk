<script setup lang="ts">
withDefaults(
  defineProps<{
    loading: boolean;
    error: string | null;
    empty: boolean;
    emptyTitle?: string;
    emptyDescription?: string;
    skeletonRows?: number;
  }>(),
  {
    emptyTitle: "Nothing here yet",
    emptyDescription: "",
    skeletonRows: 3,
  },
);

const emit = defineEmits<{
  retry: [];
}>();
</script>

<template>
  <div v-if="loading" class="async-skeleton surface-card" role="status" aria-busy="true">
    <span class="sr-only">Loading</span>
    <div v-for="n in skeletonRows" :key="n" class="skeleton-row">
      <div class="skeleton-bar skeleton-bar-main" />
      <div class="skeleton-bar skeleton-bar-short" />
    </div>
  </div>

  <div v-else-if="error" class="async-error surface-card" role="status" aria-live="polite">
    <p class="async-error-text">{{ error }}</p>
    <button type="button" class="btn btn-sm" @click="emit('retry')">Retry</button>
  </div>

  <div v-else-if="empty" class="async-empty surface-card">
    <p class="async-empty-title">{{ emptyTitle }}</p>
    <p v-if="emptyDescription" class="async-empty-desc muted">{{ emptyDescription }}</p>
    <div v-if="$slots['empty-action']" class="async-empty-action">
      <slot name="empty-action" />
    </div>
  </div>

  <slot v-else />
</template>

<style scoped>
.async-skeleton {
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.skeleton-row {
  display: grid;
  grid-template-columns: 3fr 1fr;
  gap: var(--space-4);
  padding: var(--space-2) 0;
}

.skeleton-bar {
  height: var(--space-4);
  border-radius: var(--radius-sm);
  background-color: var(--color-surface-muted);
}

.async-error {
  padding: var(--space-5);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  border-color: var(--color-danger);
}

.async-error-text {
  color: var(--color-danger);
  font-weight: var(--font-weight-medium);
}

.async-empty {
  padding: var(--space-8) var(--space-6);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
}

.async-empty-title {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
}

.async-empty-desc {
  font-size: var(--font-size-sm);
}

.async-empty-action {
  margin-top: var(--space-2);
}
</style>
