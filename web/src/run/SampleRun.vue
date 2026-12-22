<script setup lang="ts">
// A run a visitor can try before signing up. The cases test the login page itself, so there is something real to check.
// Everything stays in this component; nothing is sent to the API.
import { computed, nextTick, ref } from "vue";
import ResultButtons from "./ResultButtons.vue";
import { nextUntested, passRate, RESULT_LABEL, runKey, type Result, type SetResult } from "./results.ts";
import RunStrip from "./RunStrip.vue";

const CASES = [
  { title: "Log in with nothing filled in", step: "Leave both fields empty and press Log in.", expected: "A message under each field, and the cursor is in Email." },
  { title: "Email without an @", step: "Type nok.example in Email and press Log in.", expected: "The page asks for a valid address and keeps what you typed." },
  { title: "Switch tabs from the keyboard", step: "Press Tab until Log in at the top has a ring, then the right arrow.", expected: "Sign up opens and shows three fields." },
  { title: "Password that is too short", step: "On Sign up, fill in every field with a 5-character password and press Sign up.", expected: "The message says how long the password must be." },
  { title: "On a narrow screen", step: "Make the window as narrow as a phone.", expected: "Nothing is cut off, and the page does not scroll sideways." },
  { title: "Always see where you are", step: "Press Tab from the top of the page to the last button.", expected: "Every stop has a clear ring around it." },
];

const results = ref<Result[]>(CASES.map(() => "untested"));
const current = ref<number | null>(0);
const announcement = ref("");
const undo = ref<{ index: number; result: Result } | null>(null);
const strip = ref<InstanceType<typeof RunStrip> | null>(null);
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
  void nextTick(() => strip.value?.focusCurrent());
}

function startAgain(): void {
  results.value = CASES.map(() => "untested");
  current.value = 0;
  undo.value = null;
  announcement.value = "";
  void nextTick(() => strip.value?.focusCurrent());
}

function onKeydown(event: KeyboardEvent): void {
  const action = runKey(event);
  if (!action) return;
  event.preventDefault();
  if (action === "undo") takeBack();
  else if (action === "next" || action === "previous") {
    const step = action === "next" ? 1 : -1;
    current.value = Math.min(Math.max((current.value ?? 0) + step, 0), CASES.length - 1);
  } else set(action);
}
</script>

<template>
  <section class="sample on-band" aria-labelledby="sample-title" @keydown="onKeydown">
    <div class="intro">
      <h2 id="sample-title">Try a test run</h2>
      <p class="count">{{ left }} left</p>
    </div>
    <p class="muted">Six checks on the page you are looking at. Do each one, then give it a result.</p>

    <RunStrip ref="strip" :items="items" :current="current" label="Cases in the sample run" @select="current = $event" />

    <div class="case surface-card">
      <template v-if="shown && current !== null">
        <div>
          <p class="muted id">TC-{{ current + 1 }}</p>
          <h3>{{ shown.title }}</h3>
        </div>
        <dl>
          <div><dt>Do this</dt><dd>{{ shown.step }}</dd></div>
          <div><dt>You should see</dt><dd>{{ shown.expected }}</dd></div>
        </dl>
        <ResultButtons :result="results[current] ?? 'untested'" @set="set" />
        <p class="keys muted">In this panel, P F B S set the result, the arrow keys move and U undoes.</p>
      </template>

      <template v-else>
        <h3 ref="doneHeading" tabindex="-1" class="rate">
          {{ rate.percent === null ? "Nothing was run" : `${rate.percent}% passed` }}
        </h3>
        <p v-if="rate.percent !== null">{{ rate.passed }} of {{ rate.ran }} cases that ran passed. Skipped cases are not counted.</p>
        <p v-else>Every case was skipped, so there is no pass rate.</p>
        <p v-if="failed.length">
          You marked {{ failed.map((c) => c.id).join(", ") }} as failed. In a real run, the next step is a bug report with the steps already filled in.
        </p>
        <div class="actions">
          <button type="button" class="btn btn-primary" @click="startAgain">Start again</button>
          <button v-if="undo" type="button" class="btn" @click="takeBack">Undo last result</button>
        </div>
      </template>
    </div>
    <p class="sr-only" aria-live="polite">{{ announcement }}</p>
  </section>
</template>

<style scoped>
.intro {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-4);
}

.count { font-variant-numeric: tabular-nums; white-space: nowrap; }

.case {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  margin-top: var(--space-3);
  padding: var(--space-5);
}

h3 {
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  line-height: var(--font-line-height-tight);
  margin: 0;
}

dl { display: grid; gap: var(--space-4); margin: 0; }
dt { font-weight: var(--font-weight-semibold); }
dd { margin: 0; }
.keys { font-size: var(--font-size-xs); }
.rate { font-size: var(--font-size-xl); }
.actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }

@media (width < 768px) {
  .keys { display: none; }
}

@media (min-width: 768px) {
  .case { padding: var(--space-6); }
  dl { grid-template-columns: 1fr 1fr; min-height: calc(var(--space-10) * 2.5); }
}
</style>
