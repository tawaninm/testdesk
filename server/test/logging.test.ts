// A09 Security Logging and Alerting Failures (docs/test-plan.md): a failed login writes one JSON
// log line with a masked email, the client IP and the time; no log line holds the password,
// the cookie or the Authorization header.
// The app writes logs through `AppConfig.log(line)` (default: one line to stdout, which Vercel keeps),
// so this file builds its own app and reads the lines it was given.
import request from "supertest";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import type { Mail } from "../src/ports.ts";
import { tokenIn } from "./captured-mail.ts";
import { FAKE_CLIENTS, person } from "./fake-idp.ts";
import { comeBack, idp, mail, ORIGIN, PASSWORD, pool, sidFrom, signup, SOCIAL, startLogin, uniqueEmail } from "./helpers.ts";

const lines: string[] = [];
const app = createApp({ pool, origin: ORIGIN, ...SOCIAL, log: (line: string) => lines.push(line) });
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

describe("login with Google and GitHub, and the mails", () => {
  const events = (event: string) => entries().filter((e) => e.event === event);

  it.each(["google", "github"] as const)("%s breaks: one line says so, without the code, the state, the verifier, the secret or the email", async (provider) => {
    const email = uniqueEmail();
    const secrets = [email, FAKE_CLIENTS[provider].clientSecret];
    for (const fault of ["refused", "down"] as const) {
      lines.length = 0;
      const { url, verifier } = await startLogin(provider, { on: app });
      const address = idp.approve(url, person(email, { fault }));
      const { searchParams } = new URL(address);
      secrets.push(verifier, searchParams.get("code")!, searchParams.get("state")!);
      await comeBack(address, verifier, { on: app, ip: "192.0.2.20" });
      expect(events("oauth_failed")).toEqual([expect.objectContaining({ provider, ip: "192.0.2.20", at: expect.any(String), message: expect.any(String) })]);
      for (const secret of secrets) expect(lines.join("\n")).not.toContain(secret);
    }
  });

  it("a callback with a made-up state writes nothing secret either, and what works writes no failure", async () => {
    const { url, verifier } = await startLogin("google", { on: app });
    await comeBack(`${ORIGIN}/api/auth/oauth/google/callback?state=guessed-state&code=guessed-code`, verifier, { on: app });
    expect(lines.join("\n")).not.toMatch(/guessed-/);
    lines.length = 0;
    const res = await comeBack(idp.approve(url, person(uniqueEmail())), verifier, { on: app });
    expect(res.headers.location).toBe(`${ORIGIN}/`);
    expect(lines).toEqual([]);
  });

  it("a mail that could not be sent writes one line, with the address masked and without the token", async () => {
    const email = uniqueEmail();
    const refused: Mail[] = [];
    const broken = createApp({
      pool, origin: ORIGIN, ...SOCIAL, log: (line) => lines.push(line),
      mailer: { send: async (m) => { refused.push(m); throw new Error("the mail service refused"); } },
    });
    const post = (path: string, body: object, cookie = "") =>
      request(broken).post(`/api${path}`).set("Origin", ORIGIN).set("X-Forwarded-For", "192.0.2.30").set("Cookie", cookie).send(body);
    const line = expect.objectContaining({ email: "u***@example.test", at: expect.any(String), message: expect.any(String) });

    const res = await post("/auth/signup", { email, password: PASSWORD, displayName: "Nok" });
    expect(res.status).toBe(201);
    expect(events("mail_failed")).toEqual([line]);
    expect((await post("/auth/verify-email/resend", {}, `sid=${sidFrom(res)}`)).status).toBe(502);
    expect(events("mail_failed")).toEqual([line, line]);
    expect(refused).toHaveLength(2);
    for (const secret of [email, ...refused.map(tokenIn)]) expect(lines.join("\n")).not.toContain(secret);
  });

  it("\"Send again\" without a mail service writes one line, so a forgotten setting shows up", async () => {
    const { client } = await signup("Nok", { verified: false });
    const none = createApp({ pool, origin: ORIGIN, signupsPerIp: Infinity, log: (line) => lines.push(line) });
    const res = await request(none).post("/api/auth/verify-email/resend").set("Origin", ORIGIN).set("Cookie", `sid=${client.sid}`).send({});
    expect(res.status).toBe(502);
    expect(entries()).toEqual([expect.objectContaining({ event: "mail_failed", email: "u***@example.test", message: expect.stringMatching(/not set up/) })]);
  });

  it("neither a mail that was sent nor its link, right or wrong, leaves a token in the log", async () => {
    const email = uniqueEmail();
    const post = (path: string, body: object, cookie = "") =>
      request(app).post(`/api${path}`).set("Origin", ORIGIN).set("X-Forwarded-For", "192.0.2.30").set("Cookie", cookie).send(body);
    const sid = `sid=${sidFrom(await post("/auth/signup", { email, password: PASSWORD, displayName: "Nok" }))}`;
    const token = tokenIn(mail.to(email)[0]);
    expect((await post("/auth/verify-email", { token: "guessed-token" }, sid)).status).toBe(400);
    expect((await post("/auth/verify-email", { token }, sid)).status).toBe(200);
    for (const secret of [email, token, "guessed-token"]) expect(lines.join("\n")).not.toContain(secret);
  });
});
