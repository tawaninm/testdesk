// A06 Insecure Design, login part (docs/test-plan.md): 5 failed logins per email in 15 minutes,
// or 20 per IP, get 429 with Retry-After. Counts live in `login_attempts` because Vercel
// functions share no memory. The pageSize and 500-case limits are tested with their slices (C4, C5).
// The client IP comes from X-Forwarded-For (one trusted proxy hop, as on Vercel), so each test
// uses its own documentation-range IP and the other test files, which send none, are not counted.
import request from "supertest";
import { describe, expect, it } from "vitest";
import { DEMO_PASSWORD, DEMO_USERS } from "../../shared/demo.ts";
import { seedDemo } from "../demo/seed.ts";
import { createApp } from "../src/app.ts";
import { person } from "./fake-idp.ts";
import {
  anon, comeBack, expectError, expectRefused, idp, loginWith, newProject, ok, ORIGIN, PASSWORD, pool, signup, SOCIAL, startLogin, uniqueEmail,
} from "./helpers.ts";

const WINDOW_SECONDS = 15 * 60;
const login = (email: string, password: string, ip: string) =>
  anon.post("/auth/login", { email, password }, { "X-Forwarded-For": ip });

function retryAfter(res: { headers: Record<string, string | undefined> }): number {
  const raw = res.headers["retry-after"];
  expect(raw, "Retry-After header").toMatch(/^\d+$/);
  return Number(raw);
}

describe("login rate limit per email", () => {
  it("the 6th failed login for one email in 15 minutes gets 429 with Retry-After", async () => {
    const { email } = await signup();
    for (let i = 0; i < 5; i++) ok(await login(email, "not the password", "198.51.100.1"), 401);
    const res = await login(email, "not the password", "198.51.100.1");
    expectError(res, 429, "rate_limited");
    const seconds = retryAfter(res);
    expect(seconds).toBeGreaterThan(0);
    expect(seconds).toBeLessThanOrEqual(WINDOW_SECONDS);
  });

  it("once limited, the right password is refused too, from any IP", async () => {
    const { email } = await signup();
    for (let i = 0; i < 5; i++) ok(await login(email, "not the password", "198.51.100.2"), 401);
    expectError(await login(email, PASSWORD, "198.51.100.2"), 429, "rate_limited");
    expectError(await login(email, PASSWORD, "198.51.100.3"), 429, "rate_limited");
  });

  it("the email is counted without case", async () => {
    const { email } = await signup();
    for (const e of [email, email.toUpperCase(), email, email.toUpperCase(), email]) {
      ok(await login(e, "not the password", "198.51.100.4"), 401);
    }
    expectError(await login(email.toUpperCase(), "not the password", "198.51.100.4"), 429, "rate_limited");
  });

  it("an unknown email is limited the same way, so the limit does not tell which emails exist", async () => {
    const email = uniqueEmail();
    for (let i = 0; i < 5; i++) ok(await login(email, PASSWORD, "198.51.100.5"), 401);
    expectError(await login(email, PASSWORD, "198.51.100.5"), 429, "rate_limited");
  });

  it("successful logins are not counted", async () => {
    const { email } = await signup();
    for (let i = 0; i < 6; i++) ok(await login(email, PASSWORD, "198.51.100.6"), 200);
    ok(await login(email, "not the password", "198.51.100.6"), 401);
  });

  it("failed attempts older than 15 minutes are not counted", async () => {
    const { email } = await signup();
    await pool.query(
      "insert into login_attempts (email, ip, at) select $1, '198.51.100.7', now() - interval '16 minutes' from generate_series(1, 5)",
      [email],
    );
    ok(await login(email, "not the password", "198.51.100.7"), 401);
  });

  it("each failed login is stored in login_attempts with the client IP", async () => {
    const { email } = await signup();
    for (let i = 0; i < 3; i++) ok(await login(email, "not the password", "198.51.100.8"), 401);
    const rows = await pool.query<{ ip: string }>("select ip from login_attempts where lower(email) = lower($1)", [email]);
    expect(rows.rows.map((r) => r.ip)).toEqual(["198.51.100.8", "198.51.100.8", "198.51.100.8"]);
  });
});

describe("the demo accounts", () => {
  it("cannot be locked for everybody by wrong passwords; one address still gets only 20 tries", async () => {
    await seedDemo(pool);
    const [nok] = DEMO_USERS;
    for (let i = 0; i < 20; i++) ok(await login(i % 2 ? nok.email : nok.email.toUpperCase(), "not the password", "198.51.100.40"), 401);
    expectError(await login(nok.email, DEMO_PASSWORD, "198.51.100.40"), 429, "rate_limited");
    ok(await login(nok.email, DEMO_PASSWORD, "198.51.100.41"), 200);
  });
});

describe("login rate limit under parallel requests", () => {
  // A burst must not get more guesses than the limit: the count and the record of an attempt
  // have to be one atomic step, not count -> slow password check -> insert (C2b).
  it("15 wrong logins at once for one email get at most 5 answers of 401; the rest 429", async () => {
    const { email } = await signup();
    const results = await Promise.all(
      Array.from({ length: 15 }, () => login(email, "not the password", "198.51.100.9")),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.every((s) => s === 401 || s === 429), `statuses: ${statuses.join(",")}`).toBe(true);
    expect(statuses.filter((s) => s === 401).length, `statuses: ${statuses.join(",")}`).toBeLessThanOrEqual(5);
  });

  it("21 wrong logins at once from one IP get at most 20 answers of 401", async () => {
    const results = await Promise.all(
      Array.from({ length: 21 }, () => login(uniqueEmail(), "not the password", "203.0.113.4")),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 401).length, `statuses: ${statuses.join(",")}`).toBeLessThanOrEqual(20);
  });
});

describe("login rate limit per IP", () => {
  it("the 21st failed login from one IP in 15 minutes gets 429, even for a new email", async () => {
    for (let i = 0; i < 20; i++) ok(await login(uniqueEmail(), "not the password", "203.0.113.1"), 401);
    const res = await login(uniqueEmail(), "not the password", "203.0.113.1");
    expectError(res, 429, "rate_limited");
    expect(retryAfter(res)).toBeLessThanOrEqual(WINDOW_SECONDS);
  });

  it("another IP is not blocked by it", async () => {
    for (let i = 0; i < 20; i++) ok(await login(uniqueEmail(), "not the password", "203.0.113.2"), 401);
    const { email } = await signup();
    ok(await login(email, PASSWORD, "203.0.113.3"), 200);
  });
});

// Sign-up costs a slow password hash and makes an account for anybody, so it is limited per IP as well.
// The shared app of helpers.ts has no such limit, because the tests sign up hundreds of people from one address.
describe("sign-up rate limit per IP", () => {
  const limited = createApp({ pool, origin: ORIGIN });
  const signupFrom = (ip: string, email = uniqueEmail()) =>
    request(limited).post("/api/auth/signup").set("Origin", ORIGIN).set("X-Forwarded-For", ip)
      .send({ email, password: PASSWORD, displayName: "Tester" });

  it("25 sign-ups at once from one IP make at most 20 accounts; the rest get 429 with Retry-After", async () => {
    const results = await Promise.all(Array.from({ length: 25 }, () => signupFrom("203.0.113.10")));
    const made = results.filter((r) => r.status === 201).length;
    expect(made).toBeGreaterThan(0);
    expect(made).toBeLessThanOrEqual(20);
    for (const res of results.filter((r) => r.status !== 201)) {
      expectError(res, 429, "rate_limited");
      expect(retryAfter(res)).toBeLessThanOrEqual(WINDOW_SECONDS);
    }
    expectError(await signupFrom("203.0.113.10"), 429, "rate_limited");
    ok(await signupFrom("203.0.113.11"), 201);
  });

  it("asking again and again whether an email is taken counts too", async () => {
    const { email } = await signup();
    for (let i = 0; i < 20; i++) ok(await signupFrom("203.0.113.12", email), 409);
    expectError(await signupFrom("203.0.113.12", email), 429, "rate_limited");
  });
});

// "Add member" says whether an address has an account and whether it is verified, and names the person. An owner needs that
// for a team; a stranger with a project of their own could go through a list of addresses with it.
describe("adding members: 30 tries in 15 minutes for each person", () => {
  it("the 31st gets 429, in any project and from any IP, whatever the answers before were; others are not held up", async () => {
    const owner = await signup("Owner");
    const [a, b] = [await newProject(owner.client), await newProject(owner.client)];
    const known = await signup("Known");
    const add = (id: string, email: string, ip = "198.51.100.1") => owner.client.post(`/projects/${id}/members`, { email }, { "X-Forwarded-For": ip });
    ok(await add(a.id, known.email), 201);
    ok(await add(a.id, known.email), 409);
    const answers = await Promise.all(Array.from({ length: 35 }, () => add(b.id, uniqueEmail())));
    expect(answers.filter((r) => r.status === 404)).toHaveLength(28);
    const refused = await add(a.id, known.email, "198.51.100.2");
    expectError(refused, 429, "rate_limited");
    expect(retryAfter(refused)).toBeLessThanOrEqual(WINDOW_SECONDS);

    const other = await signup("Other owner");
    ok(await other.client.post(`/projects/${(await newProject(other.client)).id}/members`, { email: known.email }), 201);
    await pool.query("update member_attempts set at = at - interval '15 minutes' where user_id = $1", [owner.user.id]);
    ok(await add(b.id, known.email), 201);
  });

  it("a member who may not add anybody does not learn more by trying, and is not counted", async () => {
    const owner = await signup("Owner");
    const member = await signup("Member");
    const p = await newProject(owner.client);
    ok(await owner.client.post(`/projects/${p.id}/members`, { email: member.email }), 201);
    expectError(await member.client.post(`/projects/${p.id}/members`, { email: owner.email }), 403, "forbidden");
    expect((await pool.query("select 1 from member_attempts where user_id = $1", [member.user.id])).rows).toHaveLength(0);
  });
});

// Every start writes a row and every callback asks the provider, so both count. The browser opens these addresses itself:
// the answer is the login page with a message, not a 429 as JSON.
describe("Google and GitHub logins per IP: 40 starts and callbacks in 15 minutes", () => {
  const on = createApp({ pool, origin: ORIGIN, ...SOCIAL, oauthPerIp: undefined });
  const rawStart = async (ip: string) => {
    const res = await request(on).get("/api/auth/oauth/google/start").set("X-Forwarded-For", ip);
    ok(res, 302);
    return res;
  };
  const atProvider = (res: { headers: Record<string, string | undefined> }) => res.headers.location!.startsWith(SOCIAL.fakeIdp);

  it("20 whole logins, then neither a start nor a callback, and another IP is not held up", async () => {
    const ip = "203.0.113.20";
    const waiting = await startLogin("google", { on, ip: "203.0.113.21" });
    for (let i = 0; i < 20; i++) {
      const res = await loginWith("google", person("often@example.test"), { on, ip, next: "/projects" });
      expect(res.headers.location).toBe(`${ORIGIN}/projects`);
    }
    expectRefused(await rawStart(ip), "limited");
    // On Vercel the next request may meet another instance, which shares only the database; and it is one limit for both providers
    const instance = createApp({ pool, origin: ORIGIN, ...SOCIAL, oauthPerIp: undefined });
    expectRefused(await request(instance).get("/api/auth/oauth/github/start").set("X-Forwarded-For", ip), "limited");
    const address = idp.approve(waiting.url, person("often@example.test"));
    expectRefused(await comeBack(address, waiting.verifier, { on, ip }), "limited");
    expect(atProvider(await rawStart("203.0.113.22"))).toBe(true);
  });

  it("50 starts at once: at most 40 go to the provider", async () => {
    const results = await Promise.all(Array.from({ length: 50 }, () => rawStart("203.0.113.23")));
    expect(results.filter(atProvider).length).toBeGreaterThan(0);
    expect(results.filter(atProvider).length).toBeLessThanOrEqual(40);
    for (const res of results.filter((r) => !atProvider(r))) expectRefused(res, "limited");
  });

  it("those from more than 15 minutes ago do not count", async () => {
    await pool.query("insert into oauth_attempts (ip, at) select '203.0.113.24', now() - interval '16 minutes' from generate_series(1, 40)");
    expect(atProvider(await rawStart("203.0.113.24"))).toBe(true);
  });
});
