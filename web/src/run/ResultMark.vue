<script setup lang="ts">
// One shape per result, so a result is readable without colour: circle, diamond, square, bar, empty ring.
import type { Result } from "./results.ts";

defineProps<{ result: Result; onBand?: boolean }>();
</script>

<template>
  <span class="mark" :class="[`is-${result}`, { 'on-band': onBand }]" aria-hidden="true">
    <svg v-if="result !== 'untested'" viewBox="0 0 16 16">
      <path v-if="result === 'pass'" d="M3 8.6l3.3 3.3L13 4.6" />
      <path v-else-if="result === 'fail'" d="M4 4l8 8M12 4l-8 8" />
      <path v-else-if="result === 'blocked'" d="M5.5 3.5v9M10.5 3.5v9" />
      <path v-else d="M3.5 4l4 4-4 4M8.5 4l4 4-4 4" />
    </svg>
  </span>
</template>

<style scoped>
.mark {
  --mark: var(--color-untested);
  --glyph: var(--color-surface);
  --hole: var(--color-surface);
  position: relative;
  display: grid;
  place-items: center;
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background-color: var(--mark);
  transition: background-color var(--motion-fast) var(--motion-ease);
}

.on-band {
  --mark: var(--color-band-border);
  --glyph: var(--color-band-on-mark);
  --hole: var(--color-band-surface);
}

.is-pass { --mark: var(--color-pass); }
.is-fail { --mark: var(--color-fail); border-radius: 0; rotate: 45deg; scale: 0.9; }
.is-blocked { --mark: var(--color-blocked); border-radius: 3px; }
.is-skipped { --mark: var(--color-skipped); border-radius: 4px; height: 14px; }
.is-untested { background-color: var(--hole); border: 3px solid var(--mark); }

.on-band.is-pass { --mark: var(--color-band-pass); }
.on-band.is-fail { --mark: var(--color-band-fail); }
.on-band.is-blocked { --mark: var(--color-band-blocked); }
.on-band.is-skipped { --mark: var(--color-band-skipped); }

svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: var(--glyph);
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.is-fail svg { rotate: -45deg; }
</style>
