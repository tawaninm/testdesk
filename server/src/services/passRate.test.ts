// AC7: pass / (total - skipped - untested); a zero divisor gives null, never NaN or Infinity.
import { describe, expect, it } from "vitest";
import { passRate } from "./passRate.ts";

const counts = (c: Partial<Record<"untested" | "pass" | "fail" | "blocked" | "skipped", number>>) => ({
  untested: 0, pass: 0, fail: 0, blocked: 0, skipped: 0, ...c,
});

describe("pass rate", () => {
  it.each([
    ["all pass", counts({ pass: 4 }), 1],
    ["half", counts({ pass: 2, fail: 2 }), 0.5],
    ["blocked counts against", counts({ pass: 1, blocked: 3 }), 0.25],
    ["skipped and untested are left out", counts({ pass: 3, fail: 1, skipped: 5, untested: 7 }), 0.75],
    ["no pass", counts({ fail: 2 }), 0],
  ])("%s", (_name, c, want) => {
    expect(passRate(c)).toBe(want);
  });

  it.each([
    ["empty run", counts({})],
    ["only untested", counts({ untested: 3 })],
    ["only skipped", counts({ skipped: 2 })],
    ["skipped and untested", counts({ skipped: 2, untested: 1 })],
  ])("%s gives null", (_name, c) => {
    expect(passRate(c)).toBeNull();
  });

  it("stays between 0 and 1 for every small count", () => {
    for (let pass = 0; pass <= 3; pass++)
      for (let fail = 0; fail <= 3; fail++)
        for (let blocked = 0; blocked <= 3; blocked++) {
          const r = passRate(counts({ pass, fail, blocked }));
          if (pass + fail + blocked === 0) expect(r).toBeNull();
          else expect(r! >= 0 && r! <= 1 && !Number.isNaN(r)).toBe(true);
        }
  });
});
