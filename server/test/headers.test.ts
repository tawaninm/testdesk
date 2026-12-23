// A02 Security Misconfiguration (docs/test-plan.md): security headers on every API response,
// success or error, and no x-powered-by. The web page CSP is checked after deploy (S8).
import request from "supertest";
import { describe, expect, it } from "vitest";
import { anon, app, expectError, ok, ORIGIN } from "./helpers.ts";

const responses = {
  "200 health": [200, () => anon.get("/health")],
  "404 unknown route": [404, () => anon.get("/no-such-route")],
  "401 no session": [401, () => anon.get("/projects")],
  "403 foreign origin": [403, () => request(app).post("/api/auth/login").set("Origin", "http://evil.test").send({})],
  "400 invalid body": [400, () => anon.post("/auth/signup", { email: "a@example.test" })],
  "400 malformed JSON": [
    400,
    () => request(app).post("/api/auth/login").set("Origin", ORIGIN).set("Content-Type", "application/json").send("{oops"),
  ],
} as const;

describe("security headers", () => {
  for (const [name, [status, send]] of Object.entries(responses)) {
    it(`are set on ${name}`, async () => {
      const res = await send();
      if (status === 200) ok(res, 200);
      else expectError(res, status); // first prove this is the response we mean
      const h = res.headers;
      const maxAge = Number(/max-age=(\d+)/.exec(h["strict-transport-security"] ?? "")?.[1]);
      expect(maxAge, "Strict-Transport-Security max-age of at least 180 days").toBeGreaterThanOrEqual(15_552_000);
      expect(h["x-content-type-options"]).toBe("nosniff");
      expect(h["x-frame-options"]).toBe("DENY");
      expect(["no-referrer", "strict-origin-when-cross-origin", "same-origin"]).toContain(h["referrer-policy"]);
      expect(h["content-security-policy"] ?? "").toContain("frame-ancestors 'none'");
      expect(h["x-powered-by"]).toBeUndefined();
      expect(h["cache-control"], "private answers stay out of every cache").toBe("no-store");
    });
  }
});
