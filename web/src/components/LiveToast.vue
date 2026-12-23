<script setup lang="ts">
import { useToastStore } from "../stores/toast.ts";
import MixedText from "./MixedText.vue";
import { IconCancel, IconUndo } from "../icons.ts";

const toast = useToastStore();

function runAction(): void {
  const action = toast.action;
  toast.clear();
  action?.run();
}
</script>

<template>
  <div class="live-toast-region" aria-live="polite" aria-atomic="true">
    <div
      v-if="toast.message"
      class="live-toast plate"
    >
      <p class="wrap-anywhere"><MixedText :text="toast.message" /></p>
      <button v-if="toast.action" type="button" class="btn btn-sm" @click="runAction">
        <IconUndo />{{ toast.action.label }}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        aria-label="Dismiss notification"
        @click="toast.clear()"
      >
        <IconCancel />Dismiss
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
  width: 420px;
  max-width: calc(100% - var(--space-8));
  pointer-events: none;
}

/* The bottom of a run belongs to the result sign, so there the message comes in at the top */
:global(body:has(.dock.has-sign) .live-toast-region) {
  top: var(--space-4);
  bottom: auto;
}

/* The white edge keeps it apart from another black plate behind it */
.live-toast {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  padding: var(--space-3) var(--space-3) var(--space-3) var(--space-5);
  box-shadow: 0 0 0 2px var(--color-surface);
  font-weight: var(--font-weight-bold);
  pointer-events: auto;
}

.live-toast p {
  flex: 1;
}

.btn {
  flex-shrink: 0;
}
</style>
