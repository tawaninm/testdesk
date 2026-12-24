<script setup lang="ts">
// The tour: the page goes dark, one spot stays lit, and a card joined to it by a piece of the line says what it is for.
// A native modal dialog keeps focus and the keys of the page out of the way.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from "vue";
import { useRoute } from "vue-router";
import { useTourStore } from "../stores/tour.ts";
import { placeCard, spotOf, type Box } from "./place.ts";
import { TOURS, type TourStep } from "./steps.ts";
import { IconBack, IconCancel, IconDone, IconForward } from "../icons.ts";

const tour = useTourStore();
const route = useRoute();

const dialog = ref<HTMLDialogElement | null>(null);
const card = ref<HTMLElement | null>(null);
const forward = ref<HTMLButtonElement | null>(null);
const titleId = useId();
const textId = useId();

const steps = shallowRef<readonly TourStep[]>([]);
const index = ref(0);
const step = computed(() => steps.value[index.value]);
const isLast = computed(() => index.value === steps.value.length - 1);

const spot = shallowRef<Box | null>(null);
const place = shallowRef<ReturnType<typeof placeCard> | null>(null);

const px = (box: Partial<Box>): Record<string, string> =>
  Object.fromEntries(Object.entries(box).map(([side, value]) => [side, `${value}px`]));

const onPage = (all: readonly TourStep[]): TourStep[] => all.filter((s) => document.querySelector(s.target));

function draw(): void {
  const target = step.value && document.querySelector(step.value.target);
  if (!target || !card.value) return;
  const view = { width: document.documentElement.clientWidth, height: window.innerHeight };
  spot.value = spotOf(target.getBoundingClientRect(), view);
  place.value = placeCard(spot.value, { width: card.value.offsetWidth, height: card.value.offsetHeight }, view);
}

async function show(next: number): Promise<void> {
  index.value = next;
  await nextTick();
  if (!step.value) return;
  document.querySelector(step.value.target)?.scrollIntoView({ block: "center" });
  draw();
  forward.value?.focus();
}

watch(() => tour.active, async (name) => {
  if (!name) {
    // Back to the top, where it was started from; the title may stand in a part of the page that scrolls on its own
    document.querySelector("main h1")?.scrollIntoView({ block: "nearest" });
    window.scrollTo(0, 0);
    dialog.value?.close(); // gives focus back to where it was
    steps.value = [];
    spot.value = place.value = null;
    return;
  }
  await nextTick();
  const here = onPage(TOURS[name]);
  steps.value = here.length > 0 ? here : onPage(TOURS.project);
  if (steps.value.length === 0) return tour.leave();
  dialog.value?.showModal();
  await show(0);
});

watch(() => route.path, tour.leave);

let frame = 0;
function redraw(): void {
  if (!tour.active) return;
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(draw);
}

onMounted(() => {
  window.addEventListener("resize", redraw);
  window.addEventListener("scroll", redraw, { capture: true, passive: true });
});
onBeforeUnmount(() => {
  cancelAnimationFrame(frame);
  window.removeEventListener("resize", redraw);
  window.removeEventListener("scroll", redraw, { capture: true });
  tour.leave();
});
</script>

<template>
  <dialog
    ref="dialog"
    class="tour"
    :aria-labelledby="titleId"
    :aria-describedby="textId"
    @cancel.prevent="tour.skip()"
    @close="tour.active && tour.skip()"
  >
    <template v-if="step">
      <div v-if="spot" class="tour-spot" data-tour-spot :style="px(spot)" />
      <div v-if="place?.line" class="tour-line" :class="{ 'is-project': route.params.projectId }" :style="px(place.line)" />
      <div ref="card" class="tour-card" data-tour-card :style="place ? px({ left: place.left, top: place.top }) : undefined">
        <div aria-live="polite" aria-atomic="true">
          <div class="tour-title plate">
            <h2 :id="titleId">{{ step.title }}</h2>
            <span v-if="steps.length > 1" class="tour-count id">{{ index + 1 }} of {{ steps.length }}</span>
          </div>
          <p :id="textId" class="tour-text">{{ step.text }}</p>
        </div>
        <div class="tour-actions">
          <button v-if="!isLast" type="button" class="btn btn-sm tour-skip" @click="tour.skip()"><IconCancel />Skip tour</button>
          <button v-if="index > 0" type="button" class="btn btn-sm" @click="show(index - 1)"><IconBack />Back</button>
          <button ref="forward" type="button" class="btn btn-sm btn-primary" @click="isLast ? tour.finish() : show(index + 1)">
            <IconDone v-if="isLast" />{{ isLast ? "Done" : "Next" }}<IconForward v-if="!isLast" />
          </button>
        </div>
      </div>
    </template>
  </dialog>
</template>

<style scoped>
.tour {
  width: 100%;
  max-width: none;
  height: 100%;
  max-height: none;
  padding: 0;
  overflow: clip;
  border: 0;
  background: none;
  color: var(--color-text);
}

.tour::backdrop {
  background: none; /* the spot darkens everything around itself */
}

.tour-spot,
.tour-line,
.tour-card {
  position: fixed;
  transition-duration: 240ms;
  transition-property: top, left, width, height;
  transition-timing-function: var(--motion-ease);
}

.tour-spot {
  outline: 3px solid var(--color-surface);
  box-shadow: 0 0 0 200vmax color-mix(in srgb, var(--color-text) 78%, transparent);
}

.tour-line {
  background-color: var(--color-surface);
}

.tour-line.is-project {
  background-color: var(--line);
}

.tour-card {
  width: min(400px, 100% - 2 * var(--space-4));
  border: 2px solid var(--color-surface);
  background-color: var(--color-surface);
}

.tour-title {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-4);
  padding: var(--space-3) var(--space-4);
}

.tour-title h2 {
  font-size: var(--font-size-lg);
  line-height: var(--font-line-height-snug);
}

.tour-count {
  color: var(--color-on-text-muted);
  font-size: var(--font-size-xs);
}

.tour-text {
  padding: var(--space-4) var(--space-4) 0;
}

.tour-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
  padding: var(--space-4);
}

.tour-skip {
  margin-right: auto;
}
</style>
