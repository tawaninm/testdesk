// A10 Mishandling of Exceptional Conditions (docs/test-plan.md) and the platform basics of C1:
// one JSON error shape, health, 503 with no internals when the database is down, and the session stub.
import { createServer } from "node:net";
import pg from "pg";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { anon, app, caseInput, comeBack, expectError, expectRefused, newCase, newProject, newRun, ok, ORIGIN, signup, SOCIAL } from "./helpers.ts";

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
const down = createApp({ pool: deadPool, origin: ORIGIN, ...SOCIAL });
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

describe("Google and GitHub with the database down", () => {
  it("lead back to the login page with a message, not to a page of JSON", async () => {
    expectRefused(await request(down).get("/api/auth/oauth/google/start"), "failed");
    expectRefused(await comeBack(`${ORIGIN}/api/auth/oauth/google/callback?state=${"s".repeat(43)}&code=c`, "v".repeat(43), { on: down }), "failed");
  });
});

describe("input the framework or the database refuses", () => {
  const send = (path: string, sid: string, headers: Record<string, string>, body = "{}") => {
    let req = request(app).post(`/api${path}`).set("Origin", ORIGIN).set("Cookie", `sid=${sid}`).set("Content-Type", "application/json");
    for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
    return req.send(body);
  };

  it("is the caller's mistake, so 4xx in the same shape and not 500", async () => {
    const { client } = await signup();
    const { id } = await newProject(client);
    const made = await newCase(client, id);
    const run = await newRun(client, id, [made.id]);
    const sid = client.sid!;
    expectError(await client.get("/projects/%E0%A4%A"), 400);
    expectError(await send("/projects", sid, { "Content-Type": "application/json; charset=foo" }), 415);
    expectError(await send("/projects", sid, { "Content-Encoding": "foo" }), 415);
    expectError(await client.patch(`/projects/${id}/runs/${run.id}/cases/${run.cases[0]!.id}`, { result: "pass", version: 99_999_999_999 }), 400, "validation_failed");
    const half = JSON.stringify(caseInput()).replace("The card form opens", "\\ud83d");
    expect(expectError(await send(`/projects/${id}/cases`, sid, {}, half), 400, "validation_failed").fields).toHaveProperty(["steps.0.expected"]);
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
