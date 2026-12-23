<script setup lang="ts">
// Draws the line of a page behind its content: the route itself, an optional trunk it leaves from, black spurs to bug
// plates, and the train that stands on the current case. It only draws; the page works out where everything is.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { lengthAt, linePath, type Point } from "./geometry.ts";

const props = defineProps<{
  points: readonly Point[];
  radius: number;
  trunk?: readonly Point[];
  spurs?: readonly (readonly Point[])[];
  /** A black bar across the last point: the end of the line. The route has to end going down. */
  cap?: boolean;
  /** Where the train stands. */
  train?: Point | null;
  /** The train drives when this changes, and just stays on its stop when only the layout moved. */
  trainKey?: string | number;
  /** The current stop already shows a result, so the train has no windows to draw around it. */
  trainFull?: boolean;
  /** The route is drawn from its first point when this changes. */
  drawKey?: string;
  drawMs?: number;
}>();

const route = ref<SVGPathElement | null>(null);
const carriage = ref<SVGGElement | null>(null);
const d = computed(() => linePath(props.points, props.radius));
const last = computed(() => props.points.at(-1));
const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

let at = 0;
let trip: { from: number; to: number; start: number; ms: number } | null = null;
let frame = 0;

function place(length: number): void {
  const path = route.value;
  if (!path) return;
  at = length;
  const p = path.getPointAtLength(length);
  const a = path.getPointAtLength(Math.max(0, length - 2));
  const b = path.getPointAtLength(length + 2);
  const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  carriage.value?.setAttribute("transform", `translate(${p.x} ${p.y}) rotate(${angle})`);
}

function drive(now: number): void {
  if (!trip) return;
  const t = Math.min(1, Math.max(0, (now - trip.start) / trip.ms));
  place(trip.from + (trip.to - trip.from) * (1 - (1 - t) ** 4));
  if (t < 1) frame = requestAnimationFrame(drive);
  else trip = null;
}

function moveTrain(drives: boolean): void {
  if (!props.train || !route.value || !d.value) return;
  const to = lengthAt(route.value, props.train);
  if (trip && !drives) trip.to = to; // the page moved while the train was on its way
  else if (drives && !calm.matches && Math.abs(to - at) > 1) {
    cancelAnimationFrame(frame);
    trip = { from: at, to, start: performance.now(), ms: Math.min(900, 320 + Math.abs(to - at) * 0.7) };
    frame = requestAnimationFrame(drive);
  } else place(to);
}

function drawIn(): void {
  if (!props.drawKey || calm.matches) return;
  route.value?.animate(
    [{ strokeDasharray: "1 1", strokeDashoffset: 1 }, { strokeDasharray: "1 1", strokeDashoffset: 0 }],
    { duration: props.drawMs ?? 420, easing: "cubic-bezier(.3,.7,.1,1)" },
  );
}

onMounted(() => {
  moveTrain(false);
  drawIn();
});
watch([d, () => props.train, () => props.trainKey], ([, , key], [, , before]) => moveTrain(key !== before), { flush: "post" });
watch(() => props.drawKey, drawIn, { flush: "post" });
onBeforeUnmount(() => cancelAnimationFrame(frame));
</script>

<template>
  <svg class="line-route" aria-hidden="true">
    <path ref="route" data-line-path class="line" :d="d" pathLength="1" />
    <path v-if="trunk" class="line" :d="linePath(trunk, radius)" />
    <path v-for="(spur, i) in spurs" :key="i" class="spur" :d="linePath(spur, 8)" />
    <path v-if="cap && last" class="cap" :d="`M${last[0]} ${last[1] - 4}v8`" />
    <g v-if="train" ref="carriage">
      <rect x="-33" y="-21" width="66" height="42" rx="12" />
      <path v-if="!trainFull" class="windows" d="M-23 0h10M13 0h10" />
    </g>
  </svg>
</template>

<style scoped>
.line-route {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  pointer-events: none;
  fill: none;
  stroke-linejoin: round;
}

.line {
  stroke: var(--line);
  stroke-width: var(--line-width);
}

.spur {
  stroke: var(--color-text);
  stroke-width: 8;
}

.cap {
  stroke: var(--color-text);
  stroke-width: calc(var(--line-width) + 14px);
}

rect {
  fill: var(--color-text);
}

.windows {
  stroke: var(--color-on-text);
  stroke-width: 5;
}
</style>
