import type { components } from "../../../shared/api.ts";

export type BugStatus = components["schemas"]["BugStatus"];

/** Statuses counted as "open" for project summaries and the dashboard open-bugs breakdown. */
export const OPEN_BUG_STATUSES: readonly BugStatus[] = ["open", "in_progress", "reopened"];

const TRANSITIONS: Record<BugStatus, readonly BugStatus[]> = {
  open: ["in_progress"],
  in_progress: ["fixed"],
  fixed: ["verified", "reopened"],
  verified: ["closed"],
  closed: [],
  reopened: ["in_progress"],
};

/** True when the status flow in contract/openapi.yaml (transitionBug) allows from -> to. */
export function canTransition(from: BugStatus, to: BugStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Statuses reachable from `from` in one move, for Bug.allowedTransitions. */
export function nextStatuses(from: BugStatus): BugStatus[] {
  return [...TRANSITIONS[from]];
}
