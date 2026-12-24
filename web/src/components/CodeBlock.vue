<script setup lang="ts">
// Something to type elsewhere, with a button that copies it. The answer is said next to it, because a dialog makes the toast inert.
import { ref } from "vue";
import { IconCopy } from "../icons.ts";

const props = defineProps<{ code: string; label: string }>();

const answer = ref("");

async function copy(): Promise<void> {
  answer.value = "";
  try {
    await navigator.clipboard.writeText(props.code);
    answer.value = "Copied";
  } catch {
    answer.value = "Could not copy. Select it and copy it by hand.";
  }
}
</script>

<template>
  <div class="code-block">
    <!-- Long lines scroll inside the block, so the keyboard has to reach it -->
    <pre tabindex="0" role="region" :aria-label="label"><code>{{ code }}</code></pre>
    <div class="code-actions">
      <button type="button" class="btn btn-sm" @click="copy"><IconCopy />Copy<span class="sr-only">: {{ label }}</span></button>
      <span aria-live="polite">{{ answer }}</span>
    </div>
  </div>
</template>

<style scoped>
.code-block {
  min-width: 0;
  margin-bottom: var(--space-4);
}

pre {
  margin: 0;
  padding: var(--space-4);
  overflow-x: auto;
  background-color: var(--color-surface-muted);
}

code {
  font-family: ui-monospace, Consolas, monospace;
  font-size: 0.9em;
}

.code-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  margin-top: var(--space-2);
}
</style>
