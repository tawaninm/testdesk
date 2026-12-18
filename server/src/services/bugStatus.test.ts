// AC6: every (from, to) pair; only the 6 moves in contract/openapi.yaml (transitionBug) are allowed.
import { describe, expect, it } from "vitest";
import { canTransition, nextStatuses, type BugStatus } from "./bugStatus.ts";

const ALL: BugStatus[] = ["open", "in_progress", "fixed", "verified", "closed", "reopened"];
const ALLOWED = new Set([
  "open>in_progress",
  "in_progress>fixed",
  "fixed>verified",
  "verified>closed",
  "fixed>reopened",
  "reopened>in_progress",
]);
const PAIRS = ALL.flatMap((from) => ALL.map((to) => [from, to] as const));

describe("bug status flow", () => {
  it("covers 36 pairs", () => expect(PAIRS).toHaveLength(36));

  it.each(PAIRS)("%s -> %s", (from, to) => {
    expect(canTransition(from, to)).toBe(ALLOWED.has(`${from}>${to}`));
  });

  it.each(ALL)("nextStatuses(%s) matches canTransition", (from) => {
    expect(nextStatuses(from).sort()).toEqual(ALL.filter((to) => ALLOWED.has(`${from}>${to}`)).sort());
  });

  it("closed is final", () => expect(nextStatuses("closed")).toEqual([]));
});
