import type { components } from "../../../shared/api.ts";

export type BugStatus = components["schemas"]["BugStatus"];

/** Statuses counted as "open" for project summaries and the dashboard open-bugs breakdown. */
export const OPEN_BUG_STATUSES: readonly BugStatus[] = ["open", "in_progress", "reopened"];

// Forward moves first (the first one is the usual next step), then the reverse of every move that leads here
const TRANSITIONS: Record<BugStatus, readonly BugStatus[]> = {
  open: ["in_progress"],
  in_progress: ["fixed", "open", "reopened"],
  fixed: ["verified", "reopened", "in_progress"],
  verified: ["closed", "reopened", "fixed"],
  closed: ["reopened", "verified"],
  reopened: ["in_progress", "fixed", "verified", "closed"],
};

/** True when the status flow in contract/openapi.yaml (transitionBug) allows from -> to. */
export function canTransition(from: BugStatus, to: BugStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Statuses reachable from `from` in one move, for Bug.allowedTransitions. */
export function nextStatuses(from: BugStatus): BugStatus[] {
  return [...TRANSITIONS[from]];
}
