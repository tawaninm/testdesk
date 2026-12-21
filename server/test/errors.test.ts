// A10 Mishandling of Exceptional Conditions (docs/test-plan.md) and the platform basics of C1:
// one JSON error shape, health, 503 with no internals when the database is down, and the session stub.
import { createServer } from "node:net";
import pg from "pg";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { anon, expectError, ok, ORIGIN } from "./helpers.ts";

/** A port nothing listens on, so connecting to it is refused like a database that is down. */
async function deadPort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

const deadPool = new pg.Pool({
  connectionString: `postgres://postgres@127.0.0.1:${await deadPort()}/postgres?sslmode=disable`,
  connectionTimeoutMillis: 3000,
  max: 1,
});
const down = createApp({ pool: deadPool, origin: ORIGIN });
afterAll(() => deadPool.end());

describe("health", () => {
  it("answers ok when the database answers", async () => {
    expect(ok(await anon.get("/health"), 200)).toEqual({ ok: true });
  });

  it("answers 503 with a short message and no internals when the database is down", async () => {
    const err = expectError(await request(down).get("/api/health"), 503);
    expect(err.message.length).toBeLessThanOrEqual(120);
    expect(JSON.stringify(err)).not.toMatch(/127\.0\.0\.1|postgres|\d{4,5}/);
  });

  it("login with the database down gets 503 with no internals, not 401 or 500", async () => {
    const res = await request(down).post("/api/auth/login").set("Origin", ORIGIN)
      .send({ email: "someone@example.test", password: "correct horse battery" });
    const err = expectError(res, 503);
    expect(JSON.stringify(err)).not.toMatch(/127\.0\.0\.1|postgres|\d{4,5}/);
  });
});

describe("one error shape", () => {
  it("an unknown API route gets 404 not_found as JSON", async () => {
    expectError(await anon.get("/no-such-route"), 404, "not_found");
    expectError(await anon.post("/no-such-route", {}), 404, "not_found");
  });

  it("a route that needs a session gets 401 without one", async () => {
    expectError(await anon.get("/projects"), 401);
    expectError(await anon.get("/auth/me"), 401);
  });

  it("a session cookie that does not exist gets 401", async () => {
    const forged = await anon.send("get", "/projects", undefined, { Cookie: "sid=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" });
    expectError(forged, 401);
  });

  it("public routes do not ask for a session", async () => {
    ok(await anon.get("/health"), 200);
    expect((await anon.post("/auth/signup", { email: "a@example.test" })).status).not.toBe(401);
    expect((await anon.post("/auth/login", { email: "a@example.test" })).status).not.toBe(401);
  });
});
