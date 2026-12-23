<script setup lang="ts">
// One shape per result: ringed tick, diamond with a cross, square with two bars, short bar, plain dot. Black and white
// only, because colour belongs to the line. It is drawn in currentColor on the colour of --mark-on.
import type { Result } from "./results.ts";

defineProps<{ result: Result }>();
</script>

<template>
  <svg viewBox="0 0 36 36" aria-hidden="true">
    <circle v-if="result === 'untested'" class="on" cx="18" cy="18" r="7" />
    <template v-else-if="result === 'pass'">
      <circle class="on ring" cx="18" cy="18" r="15" />
      <path class="ink-stroke" d="m11.500 18.500 4.500 4.500 8.500-9.500" />
    </template>
    <template v-else-if="result === 'fail'">
      <path class="ink" d="M18-3 39 18 18 39-3 18Z" />
      <path class="on-stroke" d="m11.500 11.500 13 13m0-13-13 13" />
    </template>
    <template v-else-if="result === 'blocked'">
      <path class="ink" d="M2 2h32v32H2Z" />
      <path class="on-stroke" d="M13 9v18M23 9v18" />
    </template>
    <template v-else>
      <path class="ink" d="M-1 11h38v14H-1Z" />
      <path class="on-stroke" d="M8 18h20" />
    </template>
  </svg>
</template>

<style scoped>
svg {
  display: block;
  width: 36px;
  height: 36px;
  overflow: visible;
  fill: none;
  stroke-width: 4.5;
}

.on {
  fill: var(--mark-on, var(--color-surface));
}

.ink {
  fill: currentColor;
}

.ring {
  stroke: currentColor;
  stroke-width: 6;
}

.ink-stroke {
  stroke: currentColor;
}

.on-stroke {
  stroke: var(--mark-on, var(--color-surface));
}
</style>
