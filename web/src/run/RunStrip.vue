<script setup lang="ts">
// The result strip: one station per case, on the navy band. One Tab stop; the parent moves `current` with the arrow keys.
import { nextTick, ref, watch } from "vue";
import ResultMark from "./ResultMark.vue";
import { RESULT_LABEL, type Result } from "./results.ts";

export interface StripItem {
  id: string;
  title: string;
  result: Result;
}

const props = defineProps<{ items: StripItem[]; current: number | null; label: string }>();
const emit = defineEmits<{ select: [index: number] }>();

const root = ref<HTMLOListElement | null>(null);

function focusCurrent(): void {
  root.value?.querySelector<HTMLButtonElement>('button[tabindex="0"]')?.focus();
}

watch(
  () => props.current,
  async () => {
    const hadFocus = root.value?.contains(document.activeElement);
    await nextTick();
    if (hadFocus && props.current !== null) focusCurrent();
  },
);

defineExpose({ focusCurrent });
</script>

<template>
  <ol ref="root" class="strip" :class="{ 'is-done': current === null }" :aria-label="label">
    <li v-for="(item, i) in items" :key="item.id" :style="{ '--i': i / items.length }">
      <button
        type="button"
        :tabindex="i === (current ?? 0) ? 0 : -1"
        :aria-current="i === current ? 'true' : undefined"
        :aria-label="`${item.id}, ${item.title}, ${RESULT_LABEL[item.result]}`"
        @click="emit('select', i)"
      >
        <span v-if="i === current" class="flag" aria-hidden="true">{{ item.id }}</span>
        <ResultMark :result="item.result" on-band />
      </button>
    </li>
  </ol>
</template>

<style scoped>
.strip {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(36px, 1fr));
  row-gap: var(--space-5);
  padding: var(--space-8) 0 var(--space-3);
  list-style: none;
}

li {
  position: relative;
  display: grid;
  place-items: center;
}

/* The line between stations; the first and last stop at their station */
li::before {
  content: "";
  position: absolute;
  inset-inline: 0;
  height: 6px;
  background-color: var(--color-band-border);
}

li:first-child::before { inset-inline-start: 50%; }
li:last-child::before { inset-inline-end: 50%; }

button {
  position: relative;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: none;
  cursor: pointer;
}

button[aria-current]::after {
  content: "";
  position: absolute;
  inset: 1px;
  border: 3px solid var(--color-here);
  border-radius: 50%;
}

.flag {
  position: absolute;
  bottom: calc(100% + 1px);
  padding: 0 var(--space-1);
  border-radius: 3px;
  background-color: var(--color-here);
  color: var(--color-on-here);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.4;
  white-space: nowrap;
}

/* When the last case gets its result, the run plays back once from first to last */
@media (prefers-reduced-motion: no-preference) {
  .is-done .mark {
    animation: arrive 260ms var(--motion-ease) calc(var(--i) * 900ms) backwards;
  }
}

@keyframes arrive {
  from { scale: 0; }
}
</style>
