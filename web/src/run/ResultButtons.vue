<script setup lang="ts">
// The result sign: one black plate with four plain words.
import ResultMark from "./ResultMark.vue";
import { RESULTS, type Result, type SetResult } from "./results.ts";

defineProps<{ result: Result; disabled?: boolean }>();
const emit = defineEmits<{ set: [result: SetResult] }>();
</script>

<template>
  <div class="sign" role="group" aria-label="Result">
    <button
      v-for="r in RESULTS"
      :key="r.value"
      type="button"
      :aria-pressed="result === r.value"
      :aria-keyshortcuts="r.key.toUpperCase()"
      :disabled="disabled"
      @click="emit('set', r.value)"
    >
      <ResultMark :result="r.value" />
      <span>{{ r.action }}</span>
      <kbd aria-hidden="true">{{ r.key.toUpperCase() }}</kbd>
    </button>
  </div>
</template>

<style scoped>
.sign {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  padding-top: 7px;
  background-color: var(--color-text);
}

button {
  --mark-on: var(--color-text);
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 22px var(--space-2);
  align-items: end;
  padding: 14px var(--space-4) 15px;
  border: 0;
  border-top: 2px solid var(--color-on-text);
  background-color: var(--color-text);
  color: var(--color-on-text);
  font-size: 1.5rem;
  font-weight: var(--font-weight-bold);
  line-height: var(--font-line-height-tight);
  letter-spacing: var(--font-tracking-tight);
  text-align: left;
  cursor: pointer;
  transition: background-color var(--motion-fast);
}

button + button {
  border-left: 1px solid var(--color-on-text-rule);
}

svg {
  grid-column: 1 / -1;
  width: 30px;
  height: 30px;
}

kbd {
  color: var(--color-on-text-muted);
  font: var(--font-weight-medium) 1rem/1 var(--font-sans);
}

@media (hover: hover) {
  button:hover:not(:disabled) {
    --mark-on: var(--line);
    background-color: var(--line);
  }
}

button:is(:active, [aria-pressed="true"]):not(:disabled) {
  --mark-on: var(--color-surface);
  background-color: var(--color-surface);
  color: var(--color-text);
}

button:is(:hover, :active, [aria-pressed="true"]) kbd {
  color: inherit;
}

button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

button:focus-visible {
  outline: var(--focus-ring-on-ink);
  outline-offset: -8px;
  box-shadow: none;
}

button[aria-pressed="true"]:focus-visible {
  outline-color: var(--color-text);
}

@media (width <= 1240px) {
  .sign {
    grid-template-columns: 1fr 1fr;
  }

  button {
    gap: 10px var(--space-2);
    padding-inline: var(--space-3);
    font-size: var(--font-size-lg);
  }

  button:nth-child(3) {
    border-left: 0;
  }
}

/* No key hints where there is no keyboard to speak of */
@media (width < 768px) {
  button {
    grid-template-columns: auto 1fr;
    gap: var(--space-3);
    align-items: center;
    min-height: 58px;
    padding: 10px 14px;
  }

  svg {
    grid-column: auto;
    width: 26px;
    height: 26px;
  }

  kbd {
    display: none;
  }
}
</style>
