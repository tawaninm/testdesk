import type { components } from "../../../shared/api.ts";

export type Result = components["schemas"]["Result"];
export type SetResult = Exclude<Result, "untested">;

/** The four results a tester can give, in the order of the buttons and keys. */
export const RESULTS: readonly { value: SetResult; key: string; action: string }[] = [
  { value: "pass", key: "p", action: "Pass" },
  { value: "fail", key: "f", action: "Fail" },
  { value: "blocked", key: "b", action: "Blocked" },
  { value: "skipped", key: "s", action: "Skip" },
];

export const RESULT_LABEL: Record<Result, string> = {
  pass: "Passed",
  fail: "Failed",
  blocked: "Blocked",
  skipped: "Skipped",
  untested: "Untested",
};

export const RUN_TYPE_LABEL: Record<components["schemas"]["RunType"], string> = { regression: "regression", smoke: "smoke", uat: "UAT" };

/** "3 passed, 1 failed": every count that is not zero. */
export function countsInWords(counts: Record<Result, number>): string {
  return [...RESULTS.map((r) => r.value), "untested" as const]
    .filter((result) => counts[result] > 0)
    .map((result) => `${counts[result]} ${RESULT_LABEL[result].toLowerCase()}`)
    .join(", ");
}

/** Whole percent. 100 only when everything passed and 0 only when nothing did: 299 of 300 is 99, not 100. */
export function wholePercent(rate: number): number {
  if (rate <= 0 || rate >= 1) return rate <= 0 ? 0 : 100;
  return Math.min(99, Math.max(1, Math.round(rate * 100)));
}

/** The next untested case after `from`, wrapping round to the start; null when every case has a result. */
export function nextUntested(results: readonly Result[], from: number): number | null {
  for (let step = 1; step <= results.length; step++) {
    const i = (from + step) % results.length;
    if (results[i] === "untested") return i;
  }
  return null;
}

/** Same rule as the API: pass / (total - skipped - untested); null when nothing ran. */
export function passRate(results: readonly Result[]): { passed: number; ran: number; percent: number | null } {
  const ran = results.filter((r) => r !== "skipped" && r !== "untested").length;
  const passed = results.filter((r) => r === "pass").length;
  return { passed, ran, percent: ran ? wholePercent(passed / ran) : null };
}

/** What a key press in a run means. Modifier combinations and typing in a field are left alone. */
export function runKey(event: KeyboardEvent): SetResult | "next" | "previous" | "undo" | "note" | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (event.target instanceof Element && event.target.closest("input, select, textarea")) return null;
  if (event.key === "ArrowRight" || event.key === "ArrowDown") return "next";
  if (event.key === "ArrowLeft" || event.key === "ArrowUp") return "previous";
  // On a Thai layout the P key gives another letter: then the place of the key counts
  const key = (/^[a-z]$/i.test(event.key) ? event.key : event.code.replace(/^Key/, "")).toLowerCase();
  if (key === "u" || key === "n") return key === "u" ? "undo" : "note";
  return (RESULTS.find((r) => r.key === key)?.value ?? null);
}
