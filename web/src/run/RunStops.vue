<script setup lang="ts">
// The cases of a run as stops on the line. One Tab stop; from there arrows, Home and End move `current`. With `places`
// each stop is put on a point of the stage; without it they are plain rows. The slot is what stands beside a stop.
import { nextTick, ref, watch } from "vue";
import type { Point } from "../line/geometry.ts";
import ResultMark from "./ResultMark.vue";
import { RESULT_LABEL, type Result } from "./results.ts";

export interface RunStop {
  id: string;
  title: string;
  result: Result;
}

const props = defineProps<{ items: RunStop[]; current: number | null; label: string; places?: readonly Point[] }>();
const emit = defineEmits<{ select: [index: number] }>();
defineSlots<{ default?(props: { item: RunStop; index: number }): unknown }>();

const root = ref<HTMLOListElement | null>(null);

function focusCurrent(): void {
  root.value?.querySelector<HTMLButtonElement>('button[tabindex="0"]')?.focus();
}

/** Scrolls just enough to have the current stop on screen. */
function showCurrent(): void {
  root.value?.querySelector('button[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
}

/** Always there, also in a closed run and with the shortcuts of the page turned off (WCAG 2.1.1). */
function onKeydown(event: KeyboardEvent): void {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const last = props.items.length - 1;
  const targets: Record<string, number> = {
    ArrowDown: (props.current ?? -1) + 1,
    ArrowRight: (props.current ?? -1) + 1,
    ArrowUp: (props.current ?? last + 1) - 1,
    ArrowLeft: (props.current ?? last + 1) - 1,
    Home: 0,
    End: last,
  };
  const target = targets[event.key];
  if (target === undefined) return;
  event.preventDefault();
  event.stopPropagation(); // the page has these keys as well
  emit("select", Math.min(Math.max(target, 0), last));
}

function placeOf(index: number): { left: string; top: string } | undefined {
  const point = props.places?.[index];
  return point && { left: `${point[0]}px`, top: `${point[1]}px` };
}

watch(
  () => props.current,
  async () => {
    const hadFocus = root.value?.contains(document.activeElement);
    await nextTick();
    if (hadFocus && props.current !== null) focusCurrent();
  },
);

defineExpose({ focusCurrent, showCurrent });
</script>

<template>
  <ol ref="root" :aria-label="label" @keydown="onKeydown">
    <li
      v-for="(item, i) in items"
      :key="item.id"
      :class="{ 'is-placed': places, 'is-current': i === current }"
      :data-stop="places ? undefined : ''"
      :style="placeOf(i)"
    >
      <button
        type="button"
        :tabindex="i === (current ?? 0) ? 0 : -1"
        :aria-current="i === current ? 'true' : undefined"
        :aria-label="`${item.id}, ${item.title}, ${RESULT_LABEL[item.result]}`"
        @click="emit('select', i)"
      >
        <ResultMark :result="item.result" />
      </button>
      <slot :item="item" :index="i" />
    </li>
  </ol>
</template>

<style scoped>
/* A placed stop has no size of its own: its button is centred on the point, and the slot positions from there */
.is-placed {
  position: absolute;
  z-index: 1;
}

.is-placed button {
  position: absolute;
  top: -22px;
  left: -22px;
}

button {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
}

button:focus-visible {
  border-radius: 50%;
}

svg {
  transition: transform var(--motion-fast) var(--motion-ease);
}

button:hover svg {
  transform: scale(1.12);
}
</style>
