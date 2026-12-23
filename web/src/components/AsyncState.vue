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
  <div v-if="loading" role="status" aria-busy="true">
    <span class="sr-only">Loading</span>
    <div v-for="n in skeletonRows" :key="n" class="skeleton-row stop-line" data-stop>
      <div class="skeleton-bar" />
      <div class="skeleton-bar" />
    </div>
  </div>

  <div v-else-if="error" class="notice" role="status" aria-live="polite">
    <p class="notice-title stop-line" data-stop>{{ error }}</p>
    <button type="button" class="btn" @click="emit('retry')">Retry</button>
  </div>

  <div v-else-if="empty" class="notice">
    <p class="notice-title stop-line" data-stop>{{ emptyTitle }}</p>
    <p v-if="emptyDescription" class="notice-text">{{ emptyDescription }}</p>
    <slot name="empty-action" />
  </div>

  <slot v-else />
</template>

<style scoped>
.skeleton-row {
  display: grid;
  grid-template-columns: 3fr 1fr;
  gap: 20%;
  align-items: center;
  min-height: 60px;
  border-bottom: 1px solid var(--color-rule);
}

.skeleton-bar {
  height: var(--space-5);
  background-color: var(--color-surface-muted);
}

.notice {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-3);
  padding-top: var(--space-2);
}

.notice-title {
  font-size: 1.5rem;
  font-weight: var(--font-weight-bold);
  line-height: var(--font-line-height-snug);
  letter-spacing: var(--font-tracking-tight);
}

.notice-text {
  max-width: 60ch;
}
</style>
