import type { components } from "../../../shared/api.ts";

export type ResultCounts = components["schemas"]["ResultCounts"];

/** pass / (total - skipped - untested); null when that divisor is 0. */
export function passRate(counts: ResultCounts): number | null {
  const divisor = counts.pass + counts.fail + counts.blocked;
  if (divisor <= 0) {
    return null;
  }
  return counts.pass / divisor;
}
