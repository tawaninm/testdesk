<script setup lang="ts">
// A run a visitor can try before signing up. The cases test the login page itself: the line runs past the form, and the
// first four stops are level with the part they test (elements marked data-part on the page).
// Everything stays in this component; nothing is sent to the API.
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import { centreOf, type Point } from "../line/geometry.ts";
import LineRoute from "../line/LineRoute.vue";
import { useRedraw } from "../line/use-redraw.ts";
import ResultButtons from "./ResultButtons.vue";
import { nextUntested, passRate, RESULT_LABEL, runKey, type Result, type SetResult } from "./results.ts";
import RunStops from "./RunStops.vue";
import { IconRetry, IconUndo } from "../icons.ts";

const CASES = [
  { part: "tabs", title: "Switch tabs from the keyboard", step: "Press Tab until Log in has a ring, then press the right arrow.", expected: "Sign up opens, with one more field." },
  { part: "email", title: "Type an email without an @", step: "Type nok.example in Email and press the button.", expected: "The page asks for a valid address and keeps what you typed." },
  { part: "password", title: "Use a 5-letter password", step: "On Sign up, type a 5-letter password and press the button.", expected: "The message says how long it must be." },
  { part: "send", title: "Send the form empty", step: "Leave every field empty and press the button.", expected: "A message under each field. The cursor is in the first one." },
  { title: "Make the window narrow", step: "Drag the window until it is as narrow as a phone.", expected: "Nothing is cut off and nothing scrolls sideways." },
  { title: "Tab to the last button", step: "Press Tab from the top of the page to the end.", expected: "Every stop has a clear ring around it." },
];

const results = ref<Result[]>(CASES.map(() => "untested"));
const current = ref<number | null>(0);
const announcement = ref("");
const undo = ref<{ index: number; result: Result } | null>(null);
const stops = ref<InstanceType<typeof RunStops> | null>(null);
const doneHeading = ref<HTMLHeadingElement | null>(null);

const items = computed(() => CASES.map((c, i) => ({ id: `TC-${i + 1}`, title: c.title, result: results.value[i] ?? "untested" })));
const left = computed(() => results.value.filter((r) => r === "untested").length);
const rate = computed(() => passRate(results.value));
const failed = computed(() => items.value.filter((c) => c.result === "fail"));
const shown = computed(() => (current.value === null ? null : CASES[current.value]));

function set(result: SetResult): void {
  const index = current.value;
  if (index === null) return;
  undo.value = { index, result: results.value[index] ?? "untested" };
  results.value[index] = result;
  announcement.value = `TC-${index + 1} ${RESULT_LABEL[result].toLowerCase()}. ${left.value} left`;
  current.value = nextUntested(results.value, index);
  if (current.value === null) void nextTick(() => doneHeading.value?.focus());
}

function takeBack(): void {
  if (!undo.value) return;
  const { index, result } = undo.value;
  results.value[index] = result;
  current.value = index;
  undo.value = null;
  announcement.value = `TC-${index + 1} is ${RESULT_LABEL[result].toLowerCase()} again`;
  void nextTick(() => stops.value?.focusCurrent());
}

function startAgain(): void {
  results.value = CASES.map(() => "untested");
  current.value = 0;
  undo.value = null;
  announcement.value = "";
  void nextTick(() => stops.value?.focusCurrent());
}

function onKeydown(event: KeyboardEvent): void {
  const action = runKey(event);
  if (!action || action === "note") return; // the sample has no notes
  event.preventDefault();
  if (action === "undo") takeBack();
  else if (action === "next" || action === "previous") {
    const step = action === "next" ? 1 : -1;
    current.value = Math.min(Math.max((current.value ?? 0) + step, 0), CASES.length - 1);
  } else set(action);
}

/* ---------- the line ---------- */
const PARTS = CASES.flatMap((c) => c.part ?? []);
const wide = window.matchMedia("(min-width: 1101px)");
const panel = ref<HTMLElement | null>(null);

interface Layout {
  route: Point[];
  places: Point[];
  end: Point;
  beside: boolean; // names and bug plates have room beside the stops
}
const layout = shallowRef<Layout>({ route: [], places: [], end: [0, 0], beside: false });

/** The part of the form that is on screen now; both tabs have an Email and a Password. */
function visiblePart(stage: HTMLElement, name: string): Element | undefined {
  return [...stage.querySelectorAll(`[data-part="${name}"]`)].find((el) => el.getClientRects().length > 0);
}

function draw(): void {
  const box = panel.value;
  const stage = box?.closest("main");
  if (!stage || !box) return;
  const parts = PARTS.map((name) => visiblePart(stage, name));
  if (parts.some((el) => !el)) return;
  const levels = parts.map((el) => centreOf(el!, stage)[1]);
  const origin = stage.getBoundingClientRect();
  const width = stage.clientWidth;
  const area = box.getBoundingClientRect();

  if (!wide.matches) {
    // One column: the line runs down the right edge, to the result buttons
    const x = width - 36;
    const top = area.top - origin.top;
    const controls = box.querySelector("[data-controls]")!.getBoundingClientRect().top - origin.top;
    const end: Point = [x, controls];
    const beside: Point[] = [[x, top + 90], [x, top + (controls - top) * 0.62]];
    layout.value = { route: [[x, -40], end], places: [...levels.map((y): Point => [x, y]), ...beside], end, beside: false };
    return;
  }
  // Two columns: down past the form, then along under the case to the result
  const form = parts[3]!.getBoundingClientRect();
  const x = form.right - origin.left + 58;
  const from = area.left - origin.left;
  const y = Math.max(levels[3]! + 110, area.bottom - origin.top + 78);
  const end: Point = [width - 48 - 86, y];
  const corner = 64;
  layout.value = {
    route: [[x, -40], [x, y - corner], [x + corner, y], end],
    places: [...levels.map((level): Point => [x, level]), [from + 24, y], [from + (end[0] - from) * 0.52, y]],
    end,
    beside: true,
  };
}

const redraw = useRedraw(draw, () => {
  const stage = panel.value?.closest("main");
  return [stage, ...(stage?.children ?? []), panel.value]; // the form grows with its errors, the case with its text
});
watch(current, redraw, { flush: "post" });

const train = computed<Point | null>(() => {
  const { route, places, end, beside } = layout.value;
  if (!route.length) return null;
  if (current.value !== null) return places[current.value] ?? null;
  return beside ? [end[0] - 34, end[1]] : [end[0], end[1] - 34];
});
const trainFull = computed(() => current.value !== null && results.value[current.value] !== "untested");

/** A failed case turns off the line to its bug plate: down and across, further where the line is horizontal. */
const spurs = computed(() => {
  const { places, beside } = layout.value;
  if (!beside) return [];
  return places.flatMap((place, i): Point[][] => {
    if (results.value[i] !== "fail") return [];
    const [x, y] = place;
    const [across, down] = i < PARTS.length ? [58, 20] : [74, 38];
    return [[[x, y], [x + down + 14, y + down], [x + across, y + down]]];
  });
});
</script>

<template>
  <section aria-label="Sample run" @keydown="onKeydown">
    <LineRoute
      v-if="layout.route.length"
      :points="layout.route"
      :radius="46"
      :spurs="spurs"
      :train="train"
      :train-key="current ?? 'end'"
      :train-full="trainFull"
      draw-key="login"
      :draw-ms="1100"
    />
    <RunStops
      ref="stops"
      :items="items"
      :current="current"
      :places="layout.places"
      label="Cases in the sample run"
      @select="current = $event"
    >
      <template #default="{ item, index }">
        <span
          v-if="layout.beside"
          class="name"
          :class="{ 'is-above': index >= PARTS.length, 'has-bug': item.result === 'fail' }"
          aria-hidden="true"
        >{{ item.title }}</span>
        <span
          v-if="layout.beside && item.result === 'fail'"
          class="bug plate"
          :class="{ 'is-below': index >= PARTS.length }"
          aria-hidden="true"
        >Bug</span>
      </template>
    </RunStops>
    <span
      v-if="layout.beside"
      class="terminus plate"
      :style="{ left: `${layout.end[0] - 4}px`, top: `${layout.end[1]}px` }"
      aria-hidden="true"
    >Result</span>

    <div ref="panel" class="case">
      <div class="lead">
        <h2>Test this page before you sign up.</h2>
        <p class="id">{{ left }} left</p>
      </div>
      <template v-if="shown && current !== null">
        <h3>{{ shown.title }}</h3>
        <dl>
          <div><dt>Do this</dt><dd>{{ shown.step }}</dd></div>
          <div><dt>You should see</dt><dd>{{ shown.expected }}</dd></div>
        </dl>
        <ResultButtons data-controls :result="results[current] ?? 'untested'" @set="set" />
      </template>

      <template v-else>
        <h3 ref="doneHeading" tabindex="-1">
          {{ rate.percent === null ? "Nothing was run" : `${rate.percent}% passed` }}
        </h3>
        <div class="outcome">
          <p v-if="rate.percent !== null">{{ rate.passed }} of {{ rate.ran }} cases that ran passed. Skipped cases are not counted.</p>
          <p v-else>Every case was skipped, so there is no pass rate.</p>
          <p v-if="failed.length">
            You failed {{ failed.map((c) => c.id).join(", ") }}. In a project, each one turns off the line into a bug report with the steps already written.
          </p>
        </div>
        <div class="actions" data-controls>
          <button type="button" class="btn btn-primary" @click="startAgain"><IconRetry />Start again</button>
          <button v-if="undo" type="button" class="btn" @click="takeBack"><IconUndo />Undo last result</button>
        </div>
      </template>
    </div>
    <p class="sr-only" aria-live="polite">{{ announcement }}</p>
  </section>
</template>

<style scoped>
.name {
  position: absolute;
  top: -18px;
  left: 38px;
  width: 132px;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  line-height: 1.2;
  pointer-events: none;
}

.name.has-bug {
  top: -40px;
}

.name.is-above {
  top: auto;
  bottom: 24px;
  left: -16px;
  width: 190px;
}

.bug,
.terminus {
  position: absolute;
  z-index: 1;
  padding: 4px 9px 5px;
  font-size: 0.875rem;
  font-weight: var(--font-weight-bold);
  line-height: 1.25;
}

.bug {
  top: 7px;
  left: 56px;
}

.bug.is-below {
  top: 25px;
  left: 72px;
}

.terminus {
  padding: 7px 14px 8px;
  font-size: var(--font-size-md);
  transform: translateY(-50%);
}

.case {
  display: flex;
  flex-direction: column;
  gap: 28px;
}

.lead {
  display: flex;
  justify-content: space-between;
  gap: var(--space-4);
  font-size: var(--font-size-lg);
  line-height: var(--font-line-height-snug);
}

h2 {
  letter-spacing: 0;
}

h3 {
  padding-bottom: 0.06em;
  font-size: clamp(2.5rem, 5.4vw, 4.5rem);
  line-height: 1;
}

dl {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-8);
  font-size: var(--font-size-md);
}

dt {
  padding-top: 10px;
  border-top: 2px solid var(--color-text);
  font-weight: var(--font-weight-bold);
}

dd {
  margin-top: var(--space-1);
  font-weight: var(--font-weight-regular);
}

.outcome {
  display: grid;
  gap: var(--space-3);
  max-width: 52ch;
  font-size: var(--font-size-md);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}

/* Room for two lines of title and three of text, so the buttons and the line stay put from case to case */
@media (min-width: 1101px) {
  h3:not([tabindex]) {
    min-height: 2.06em;
  }

  dl {
    min-height: 126px;
  }
}

@media (width < 768px) {
  dl {
    grid-template-columns: 1fr;
    gap: var(--space-4);
    font-size: 1.0625rem;
  }

  dt {
    padding-top: 6px;
  }
}
</style>
