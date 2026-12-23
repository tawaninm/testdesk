// AC6: every (from, to) pair; only the 8 forward moves in contract/openapi.yaml (transitionBug) and their reverses are allowed.
import { describe, expect, it } from "vitest";
import { canTransition, nextStatuses, type BugStatus } from "./bugStatus.ts";

const ALL: BugStatus[] = ["open", "in_progress", "fixed", "verified", "closed", "reopened"];
const FORWARD = [
  "open>in_progress",
  "in_progress>fixed",
  "fixed>verified",
  "verified>closed",
  "fixed>reopened",
  "verified>reopened",
  "closed>reopened",
  "reopened>in_progress",
];
const ALLOWED = new Set([...FORWARD, ...FORWARD.map((move) => move.split(">").reverse().join(">"))]);
const PAIRS = ALL.flatMap((from) => ALL.map((to) => [from, to] as const));

describe("bug status flow", () => {
  it("covers 36 pairs", () => expect(PAIRS).toHaveLength(36));

  it.each(PAIRS)("%s -> %s", (from, to) => {
    expect(canTransition(from, to)).toBe(ALLOWED.has(`${from}>${to}`));
  });

  it.each(ALL)("nextStatuses(%s) matches canTransition", (from) => {
    expect(nextStatuses(from).sort()).toEqual(ALL.filter((to) => ALLOWED.has(`${from}>${to}`)).sort());
  });

  it.each([
    ["open", "in_progress"], ["in_progress", "fixed"], ["fixed", "verified"],
    ["verified", "closed"], ["closed", "reopened"], ["reopened", "in_progress"],
  ] as const)("the first move offered from %s is %s, the usual next step", (from, to) => {
    expect(nextStatuses(from)[0]).toBe(to);
  });
});
