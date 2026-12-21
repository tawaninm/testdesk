// A01 CSRF (docs/test-plan.md): a write (POST, PUT, PATCH, DELETE) must carry an Origin equal to the app
// origin exactly, or it gets 403 before anything else runs, logged in or not. Reads need no Origin.
import request from "supertest";
import { describe, expect, it } from "vitest";
import { app, expectError, ok, ORIGIN } from "./helpers.ts";

const ID = "00000000-0000-4000-8000-000000000000";
const writes = [
  ["post", "/api/auth/login"],
  ["post", "/api/auth/signup"],
  ["post", "/api/auth/logout"],
  ["post", "/api/projects"],
  ["patch", `/api/projects/${ID}`],
  ["delete", `/api/projects/${ID}`],
  ["put", `/api/projects/${ID}`],
] as const;

const foreign = [
  "http://evil.test",
  "https://testdesk.test", // same host, other scheme
  "http://testdesk.test:8080", // same host, other port
  "http://testdesk.test.evil.test", // prefix trick
  "null", // sandboxed iframe, file://
];

describe("CSRF origin check", () => {
  for (const [method, path] of writes) {
    it(`${method.toUpperCase()} ${path} without Origin gets 403`, async () => {
      expectError(await request(app)[method](path).send({}), 403);
    });
  }

  for (const origin of foreign) {
    it(`a write from ${origin} gets 403, also with a session cookie`, async () => {
      expectError(await request(app).post("/api/auth/login").set("Origin", origin).send({}), 403);
      expectError(await request(app).post("/api/projects").set("Origin", origin).set("Cookie", "sid=abc").send({ name: "x" }), 403);
    });
  }

  it("a write from the app origin passes the check", async () => {
    const res = await request(app).post("/api/auth/login").set("Origin", ORIGIN).send({ email: "a@example.test", password: "x" });
    expect(res.status).not.toBe(403);
  });

  it("reads need no Origin and accept any Origin", async () => {
    ok(await request(app).get("/api/health"), 200);
    ok(await request(app).get("/api/health").set("Origin", "http://evil.test"), 200);
  });
});
