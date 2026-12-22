<script setup lang="ts">
import { RESULTS, type Result, type SetResult } from "./results.ts";

defineProps<{ result: Result; disabled?: boolean }>();
const emit = defineEmits<{ set: [result: SetResult] }>();
</script>

<template>
  <div class="results" role="group" aria-label="Result">
    <button
      v-for="r in RESULTS"
      :key="r.value"
      type="button"
      :class="`is-${r.value}`"
      :aria-pressed="result === r.value"
      :aria-keyshortcuts="r.key.toUpperCase()"
      :disabled="disabled"
      @click="emit('set', r.value)"
    >
      <kbd aria-hidden="true">{{ r.key.toUpperCase() }}</kbd><span>{{ r.action }}</span>
    </button>
  </div>
</template>

<style scoped>
.results {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: var(--space-2);
}

button {
  --tone: var(--color-text);
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 48px;
  min-width: 0;
  padding: 0 var(--space-2);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background-color: var(--color-surface);
  color: var(--color-text);
  font-weight: var(--font-weight-semibold);
  cursor: pointer;
  transition: background-color var(--motion-fast) var(--motion-ease);
}

.is-pass { --tone: var(--color-pass); }
.is-fail { --tone: var(--color-fail); }
.is-blocked { --tone: var(--color-blocked); }
.is-skipped { --tone: var(--color-skipped); }

kbd {
  display: grid;
  place-items: center;
  flex: none;
  width: 32px;
  height: 32px;
  border-radius: 4px;
  background-color: var(--tone);
  color: var(--color-surface);
  font: inherit;
}

@media (hover: hover) {
  button:hover:not(:disabled) {
    border-color: var(--tone);
    box-shadow: inset 0 0 0 1px var(--tone);
  }
}

button[aria-pressed="true"] {
  border-color: var(--tone);
  background-color: var(--tone);
  color: var(--color-surface);
}

button[aria-pressed="true"] kbd {
  background-color: var(--color-surface);
  color: var(--tone);
}

/* No key hints where there is no keyboard to speak of; the words need the room */
@media (width < 768px) {
  button { justify-content: center; border-color: var(--tone); color: var(--tone); }
  kbd { display: none; }
}
</style>
