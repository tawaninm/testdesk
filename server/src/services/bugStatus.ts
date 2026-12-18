import type { components } from "../../../shared/api.ts";

export type BugStatus = components["schemas"]["BugStatus"];

/** True when the status flow in contract/openapi.yaml (transitionBug) allows from -> to. */
export function canTransition(from: BugStatus, to: BugStatus): boolean {
  void from;
  void to;
  throw new Error("not implemented");
}

/** Statuses reachable from `from` in one move, for Bug.allowedTransitions. */
export function nextStatuses(from: BugStatus): BugStatus[] {
  void from;
  throw new Error("not implemented");
}
