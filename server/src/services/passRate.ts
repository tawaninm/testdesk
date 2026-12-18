import type { components } from "../../../shared/api.ts";

export type ResultCounts = components["schemas"]["ResultCounts"];

/** pass / (total - skipped - untested); null when that divisor is 0. */
export function passRate(counts: ResultCounts): number | null {
  void counts;
  throw new Error("not implemented");
}
