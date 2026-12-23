// AC23: with the fake provider anybody can log in as anybody, so an app that others can reach must not start with it.
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.ts";

const start = (origin: string, fakeIdp?: string) => () => createApp({ pool: {} as Pool, origin, fakeIdp });
const FAKE = "http://127.0.0.1:9999";
afterEach(() => vi.unstubAllEnvs());

describe("the fake provider", () => {
  it("is for an app on this machine", () => {
    vi.stubEnv("VERCEL", undefined);
    for (const origin of ["http://localhost:4173", "http://localhost", "http://127.0.0.1:4173"]) expect(start(origin, FAKE)).not.toThrow();
  });

  it.each([
    "https://testdesk-five.vercel.app",
    "https://localhost.evil.test",
    "https://127.0.0.1.evil.test",
    "https://evil.test/localhost",
    "https://localhost@evil.test",
    "http://192.168.1.20:4173",
    "not an address",
  ])("stops an app on %s from starting", (origin) => {
    vi.stubEnv("VERCEL", undefined);
    expect(start(origin, FAKE)).toThrow(/fake/i);
    expect(start(origin)).not.toThrow();
  });

  it("stops every app on Vercel from starting, whatever its address says", () => {
    vi.stubEnv("VERCEL", "1");
    expect(start("http://localhost:4173", FAKE)).toThrow(/fake/i);
    expect(start("https://testdesk-five.vercel.app")).not.toThrow();
  });

  it("is not known to the deployed app", () => {
    expect(readFileSync("api/index.ts", "utf8")).not.toMatch(/fake|server\/test/i);
  });
});
