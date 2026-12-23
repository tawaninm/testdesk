// A09 Security Logging and Alerting Failures (docs/test-plan.md): a failed login writes one JSON
// log line with a masked email, the client IP and the time; no log line holds the password,
// the cookie or the Authorization header.
// The app writes logs through `AppConfig.log(line)` (default: one line to stdout, which Vercel keeps),
// so this file builds its own app and reads the lines it was given.
import request from "supertest";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { ORIGIN, PASSWORD, pool, signup } from "./helpers.ts";

const lines: string[] = [];
const app = createApp({ pool, origin: ORIGIN, log: (line: string) => lines.push(line) });
beforeEach(() => { lines.length = 0; });

const login = (body: object, headers: Record<string, string> = {}) => {
  let req = request(app).post("/api/auth/login").set("Origin", ORIGIN).set("X-Forwarded-For", "192.0.2.10");
  for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
  return req.send(body);
};

type Entry = { event?: string; email?: string; ip?: string; at?: string };
const entries = (): Entry[] => lines.map((l) => {
  expect(() => JSON.parse(l), `log line is not JSON: ${l.slice(0, 120)}`).not.toThrow();
  return JSON.parse(l) as Entry;
});
const failed = () => entries().filter((e) => e.event === "login_failed");

describe("failed login log", () => {
  it("a wrong password writes one JSON line with the masked email, the IP and the time", async () => {
    const { email } = await signup();
    const before = Date.now();
    expect((await login({ email, password: "not the password" })).status).toBe(401);
    const [entry, ...rest] = failed();
    expect(rest).toHaveLength(0);
    expect(entry).toMatchObject({ event: "login_failed", ip: "192.0.2.10" });
    expect(entry!.email).toBe(`u***@example.test`);
    const at = Date.parse(entry!.at ?? "");
    expect(at).toBeGreaterThanOrEqual(before - 1000);
    expect(at).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it("an unknown email is logged the same way, masked as first letter + *** + domain", async () => {
    const email = `ploy-${randomUUID()}@Example.Test`;
    expect((await login({ email, password: PASSWORD })).status).toBe(401);
    expect(failed()).toEqual([expect.objectContaining({ event: "login_failed", email: "p***@example.test" })]);
  });

  it("a rate-limited login is logged as failed too", async () => {
    const { email } = await signup();
    for (let i = 0; i < 6; i++) await login({ email, password: "not the password" }, { "X-Forwarded-For": "192.0.2.11" });
    expect(failed()).toHaveLength(6);
  });

  it("a successful login writes no login_failed line", async () => {
    const { email } = await signup();
    expect((await login({ email, password: PASSWORD })).status).toBe(200);
    expect(failed()).toHaveLength(0);
  });
});

describe("a request that fails on our side", () => {
  it("writes one JSON line with what is needed to find the cause, and nothing the user sent", async () => {
    const secret = `secret-${randomUUID()}`;
    const broken = { query: () => Promise.reject(Object.assign(new Error("column nope does not exist"), { code: "42703" })) } as unknown as typeof pool;
    const res = await request(createApp({ pool: broken, origin: ORIGIN, log: (line) => lines.push(line) }))
      .post("/api/auth/login?q=private").set("Origin", ORIGIN).set("Cookie", `sid=${secret}`).send({ email: "somebody@example.test", password: secret });
    expect(res.status).toBe(500);
    const [entry, ...rest] = entries().filter((e) => e.event === "request_failed");
    expect(rest).toHaveLength(0);
    expect(entry).toMatchObject({ method: "POST", path: "/api/auth/login", status: 500, code: "42703", message: "column nope does not exist" });
    expect(entry).toHaveProperty("stack");
    const all = lines.join("\n");
    for (const text of [secret, "somebody@example.test", "private"]) expect(all).not.toContain(text);
  });

  it("a mistake of the caller writes none", async () => {
    await request(app).get("/api/no-such-route");
    expect(entries()).toEqual([]);
  });
});

describe("no secrets in logs", () => {
  it("no line holds the password, the cookie, the Authorization header or the full email", async () => {
    const { email, client } = await signup();
    const password = `secret-${randomUUID()}`;
    const bearer = `Bearer tok-${randomUUID()}`;
    await login({ email, password }, { Cookie: `sid=${client.sid}`, Authorization: bearer });
    await login({ email, password, remember: password }, { Cookie: `sid=${client.sid}`, Authorization: bearer });
    expect(lines.length).toBeGreaterThan(0);
    const all = lines.join("\n");
    expect(all).not.toContain(password);
    expect(all).not.toContain(client.sid!);
    expect(all).not.toContain(bearer.slice("Bearer ".length));
    expect(all.toLowerCase()).not.toContain(email.toLowerCase());
  });
});
