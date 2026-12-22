<script setup lang="ts">
import { useToastStore } from "../stores/toast.ts";

const toast = useToastStore();
</script>

<template>
  <div class="live-toast-region" aria-live="polite" aria-atomic="true">
    <div
      v-if="toast.message"
      class="live-toast surface-card"
      :class="{ 'live-toast-error': toast.tone === 'error' }"
    >
      <p class="live-toast-text wrap-anywhere">{{ toast.message }}</p>
      <button
        type="button"
        class="btn btn-sm live-toast-dismiss"
        aria-label="Dismiss notification"
        @click="toast.clear()"
      >
        Dismiss
      </button>
    </div>
  </div>
</template>

<style scoped>
.live-toast-region {
  position: fixed;
  right: var(--space-4);
  bottom: var(--space-4);
  z-index: 20;
  max-width: calc(100% - var(--space-8));
  width: calc(var(--space-10) * 9);
  pointer-events: none;
}

.live-toast {
  pointer-events: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-color: var(--color-border-strong);
}

.live-toast-error {
  border-color: var(--color-danger);
}

.live-toast-error .live-toast-text {
  color: var(--color-danger);
  font-weight: var(--font-weight-medium);
}

.live-toast-text {
  font-size: var(--font-size-sm);
}

.live-toast-dismiss {
  flex-shrink: 0;
}
</style>
