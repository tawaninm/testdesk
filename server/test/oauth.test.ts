// AC13-AC19 and AC22: login with Google and GitHub. The rules R1-R6 are in docs/requirements.md.
// Every test goes the whole way through the API, as a browser does; the provider is server/test/fake-idp.ts.
import { createHash } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import type { LoginProvider } from "../src/ports.ts";
import { FAKE_CLIENTS, person } from "./fake-idp.ts";
import {
  anon, app, Client, comeBack, expectError, expectRefused, idp, loginWith, newProject, ok, ORIGIN, PASSWORD, pool,
  sha256, sidFrom, signup, SOCIAL, startLogin, uniqueEmail, type S,
} from "./helpers.ts";

const PROVIDERS = ["google", "github"] as const;
type Res = Awaited<ReturnType<typeof comeBack>>;

const clientOf = (res: Res) => new Client(sidFrom(res));
const meOf = async (res: Res) => ok<S["User"]>(await clientOf(res).get("/auth/me"), 200);
const usersWith = async (email: string) =>
  (await pool.query<{ id: string; password_hash: string | null }>("select id, password_hash from users where lower(email) = lower($1)", [email])).rows;
const linksOf = async (subject: string) =>
  (await pool.query<{ provider: string; user_id: string }>("select provider, user_id from oauth_accounts where subject = $1 order by provider", [subject])).rows;
const mailLinksOf = async (userId: string) => (await pool.query("select from email_tokens where user_id = $1", [userId])).rowCount;
const openMailLink = (userId: string) =>
  pool.query("insert into email_tokens (id, user_id, expires_at) values ($1, $2, now() + interval '30 minutes')", [sha256(crypto.randomUUID()), userId]);
/** Each with an address of its own, so the limits of wrong passwords never meet. */
let lastIp = 0;
const passwordLogin = (email: string, password: string) =>
  anon.post("/auth/login", { email, password }, { "X-Forwarded-For": `198.51.100.${100 + (lastIp++ % 100)}` });

describe("which providers are offered", () => {
  const providersOf = async (on: ReturnType<typeof createApp>) => ok<{ providers: string[] }>(await request(on).get("/api/auth/providers"), 200);

  it("those that are set up, Google first", async () => {
    expect(await providersOf(app)).toEqual({ providers: ["google", "github"] });
    expect(await providersOf(createApp({ pool, origin: ORIGIN }))).toEqual({ providers: [] });
    expect(await providersOf(createApp({ pool, origin: ORIGIN, ...SOCIAL, oauth: { github: FAKE_CLIENTS.github } }))).toEqual({ providers: ["github"] });
  });

  it("one that is not set up, and one that does not exist, are not found", async () => {
    const onlyGithub = createApp({ pool, origin: ORIGIN, ...SOCIAL, oauth: { github: FAKE_CLIENTS.github } });
    for (const step of ["start", "callback?state=x&code=y"]) {
      expectError(await request(onlyGithub).get(`/api/auth/oauth/google/${step}`), 404, "not_found");
      for (const name of ["gitlab", "Google", "constructor", "__proto__"]) {
        expectError(await anon.get(`/auth/oauth/${name}/${step}`), 404, "not_found");
      }
    }
  });
});

describe("the start of a login", () => {
  it.each(PROVIDERS)("%s: PKCE, a state, and the verifier only in a cookie of this browser", async (provider) => {
    const { url, verifier, setCookie } = await startLogin(provider);
    expect(verifier).toMatch(/^[\w-]{43}$/);
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=600"]) expect(setCookie.split("; ")).toContain(flag);
    const sent = new URL(url).searchParams;
    expect(sent.get("code_challenge")).toBe(createHash("sha256").update(verifier).digest("base64url"));
    expect(url).not.toContain(verifier);

    const again = await startLogin(provider);
    expect(again.verifier).not.toBe(verifier);
    expect(new URL(again.url).searchParams.get("state")).not.toBe(sent.get("state"));
  });

  it("the database keeps only the sha256 of both, for 10 minutes", async () => {
    const { url, verifier } = await startLogin("google");
    const state = new URL(url).searchParams.get("state")!;
    const { rows } = await pool.query("select *, extract(epoch from expires_at - now())::int as seconds from oauth_states where id = $1", [sha256(state)]);
    expect(rows).toHaveLength(1);
    expect(rows[0].browser_hash).toEqual(sha256(verifier));
    expect(rows[0].seconds).toBeGreaterThan(590);
    expect(rows[0].seconds).toBeLessThanOrEqual(600);
    const everything = JSON.stringify(rows);
    expect(everything).not.toContain(state);
    expect(everything).not.toContain(verifier);
  });

  it("the way back comes from the configuration, not from a header of the request", async () => {
    const res = await request(app).get("/api/auth/oauth/google/start").set("Host", "evil.test").set("X-Forwarded-Host", "evil.test").set("X-Forwarded-Proto", "http");
    ok(res, 302);
    expect(new URL(res.headers.location!).searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/oauth/google/callback`);
  });
});

describe.each(PROVIDERS)("AC13 the first login with %s", (provider) => {
  it("makes one verified account without a password, and logs in", async () => {
    const who = person(uniqueEmail(), { name: "Ploy P." });
    const res = await loginWith(provider, who, { next: "/projects" });
    expect(res.headers.location).toBe(`${ORIGIN}/projects`);
    const cookies = [res.headers["set-cookie"] ?? []].flat() as string[];
    const sid = cookies.find((c) => c.startsWith("sid="))!;
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Max-Age=604800"]) expect(sid).toContain(flag);
    expect(cookies.find((c) => c.startsWith("__Host-oauth=")), "the login cookie is cleared").toMatch(/^__Host-oauth=;.*Max-Age=0/);

    const me = await meOf(res);
    expect(me).toEqual({ id: expect.any(String), email: who.email, displayName: "Ploy P.", emailVerified: true });
    expect(await usersWith(who.email)).toEqual([{ id: me.id, password_hash: null }]);
    expect(await linksOf(who.subject)).toEqual([{ provider, user_id: me.id }]);
    ok(await clientOf(res).post("/projects", { name: "Checkout" }), 201);
  });

  it("R1: the second one opens the same account, also when the email there is another one now, or not verified any more", async () => {
    const who = person(uniqueEmail());
    const first = await loginWith(provider, who);
    const me = await meOf(first);
    const email = uniqueEmail();
    const second = await loginWith(provider, { ...who, email, emailVerified: false, name: "Changed" });
    expect(await meOf(second)).toEqual(me);
    expect(sidFrom(second)).not.toBe(sidFrom(first));
    expect(await usersWith(email)).toEqual([]);
  });

  it("R1: somebody else who has that email there now does not get the first person's account by number", async () => {
    const email = uniqueEmail();
    const first = await meOf(await loginWith(provider, person(email)));
    const stranger = person(email, { subject: "424242", emailVerified: false });
    expectRefused(await loginWith(provider, stranger), "unverified");
    expect(await linksOf(stranger.subject)).toEqual([]);
    expect((await usersWith(email)).map((u) => u.id)).toEqual([first.id]);
  });
});

describe("AC14 the email belongs to a verified account here", () => {
  it.each(PROVIDERS)("%s is linked to it, ignoring case; password, sessions, name and projects stay", async (provider) => {
    const { client, user, email } = await signup("Nok");
    const project = await newProject(client);
    const res = await loginWith(provider, person(email.toUpperCase(), { name: "Somebody Else" }));
    expect(await meOf(res)).toEqual(user);
    ok(await clientOf(res).get(`/projects/${project.id}`), 200);
    ok(await client.get("/auth/me"), 200);
    ok(await passwordLogin(email, PASSWORD), 200);
    expect(await usersWith(email)).toHaveLength(1);
  });

  it("Google and GitHub with the same verified email are one account", async () => {
    const email = uniqueEmail();
    const google = await meOf(await loginWith("google", person(email)));
    const github = await meOf(await loginWith("github", person(email)));
    expect(github).toEqual(google);
    expect((await linksOf(person(email).subject)).map((l) => l.provider)).toEqual(["github", "google"]);
  });
});

describe("AC15 the provider has not verified the email", () => {
  it.each(PROVIDERS)("%s: an account that exists is not linked and not changed", async (provider) => {
    const { client, email } = await signup("Nok", { verified: false });
    const who = person(email, { emailVerified: false });
    expect(expectRefused(await loginWith(provider, who, { next: "/projects?x=1" }), "unverified")).toBe("/projects?x=1");
    expect(await linksOf(who.subject)).toEqual([]);
    expect(ok<S["User"]>(await client.get("/auth/me"), 200)).toMatchObject({ displayName: "Nok", emailVerified: false });
    ok(await passwordLogin(email, PASSWORD), 200);
  });

  it.each(PROVIDERS)("%s: no account is made", async (provider) => {
    const who = person(uniqueEmail(), { emailVerified: false });
    expectRefused(await loginWith(provider, who), "unverified");
    expect(await usersWith(who.email)).toEqual([]);
    expect(await linksOf(who.subject)).toEqual([]);
  });

  it("GitHub: another verified address in the list opens nothing; only the primary one counts", async () => {
    const primary = uniqueEmail();
    const old = `old-${primary}`; // the fake lists it first, as verified and not primary
    const owner = ok<S["User"]>(await anon.post("/auth/signup", { email: old, password: PASSWORD, displayName: "Owner of the old address" }), 201);
    expectRefused(await loginWith("github", person(primary, { emailVerified: false })), "unverified");
    const me = await meOf(await loginWith("github", person(primary)));
    expect(me.email).toBe(primary);
    expect(me.id).not.toBe(owner.id);
  });
});

describe("AC16 the email belongs to an account that never verified it", () => {
  it.each(PROVIDERS)("%s: whoever made that account is out; the project in it stays", async (provider) => {
    const { client, user, email } = await signup("Stranger", { verified: false });
    const project = await newProject(client);
    const second = new Client(sidFrom(await passwordLogin(email, PASSWORD)));
    ok(await second.get("/auth/me"), 200);
    await openMailLink(user.id);

    const res = await loginWith(provider, person(email.toUpperCase(), { name: "Real Nok" }));
    expect(await meOf(res)).toEqual({ id: user.id, email, displayName: "Real Nok", emailVerified: true });
    ok(await clientOf(res).get(`/projects/${project.id}`), 200);
    expectError(await client.get("/auth/me"), 401);
    expectError(await second.get("/auth/me"), 401);
    expectError(await passwordLogin(email, PASSWORD), 401, "invalid_credentials");
    expect(await mailLinksOf(user.id)).toBe(0);
  });

  it("happens all at once or not at all: when the link cannot be saved, the account is as it was", async () => {
    const { client, user, email } = await signup("Nok", { verified: false });
    const who = person(email, { name: "Real Nok" });
    await openMailLink(user.id);
    const links = await mailLinksOf(user.id);
    const started = await startLogin("google");
    // ends every insert into oauth_accounts, as a database that goes away in the middle would
    await pool.query("alter table oauth_accounts add constraint no_new_links check (false) not valid");
    try {
      expectRefused(await comeBack(idp.approve(started.url, who), started.verifier), "failed");
    } finally {
      await pool.query("alter table oauth_accounts drop constraint no_new_links");
    }
    expect(ok<S["User"]>(await client.get("/auth/me"), 200)).toEqual(user);
    ok(await passwordLogin(email, PASSWORD), 200);
    expect(await mailLinksOf(user.id)).toBe(links);
  });
});

describe("AC17 a callback that does not belong to this login", () => {
  const who = () => person(uniqueEmail());
  async function expectNothingHappened(email: string) {
    expect(await usersWith(email)).toEqual([]);
  }

  it("no state, an empty one, an unknown one, or two of them", async () => {
    const { verifier } = await startLogin("google");
    for (const query of ["", "?code=abc", "?state=&code=abc", "?state=made-up&code=abc", "?state=a&state=b&code=abc", "?error=access_denied"]) {
      expectRefused(await comeBack(`${ORIGIN}/api/auth/oauth/google/callback${query}`, verifier), "expired");
    }
  });

  it("a state older than 10 minutes", async () => {
    const p = who();
    const { url, verifier } = await startLogin("google");
    await pool.query("update oauth_states set expires_at = now() - interval '1 second' where id = $1", [sha256(new URL(url).searchParams.get("state")!)]);
    expectRefused(await comeBack(idp.approve(url, p), verifier), "expired");
    await expectNothingHappened(p.email);
  });

  it("the same callback a second time: one account, and no second session", async () => {
    const p = who();
    const { url, verifier } = await startLogin("github");
    const address = idp.approve(url, p);
    const me = await meOf(await comeBack(address, verifier));
    expectRefused(await comeBack(address, verifier), "expired");
    expect((await usersWith(p.email)).map((u) => u.id)).toEqual([me.id]);
    expect((await pool.query("select from sessions where user_id = $1", [me.id])).rowCount).toBe(1);
  });

  it("the same callback five times at once: one gets in", async () => {
    const { url, verifier } = await startLogin("google");
    const address = idp.approve(url, who());
    const results = await Promise.all(Array.from({ length: 5 }, () => comeBack(address, verifier)));
    const refused = results.filter((r) => new URL(r.headers.location!).searchParams.has("oauth"));
    expect(refused).toHaveLength(4);
    for (const res of refused) expectRefused(res, "expired");
  });

  it("a state of the other provider", async () => {
    const p = who();
    const { url, verifier } = await startLogin("google");
    expectRefused(await comeBack(idp.approve(url, p).replace("/google/", "/github/"), verifier), "expired");
    await expectNothingHappened(p.email);
  });

  // Login CSRF: an attacker sends the victim the address of the attacker's own finished login,
  // and the victim then types private things into the attacker's account.
  it("a browser that did not start it: without the cookie, or with the one of its own login", async () => {
    const attacker = who();
    const theirs = idp.approve((await startLogin("google")).url, attacker);
    expectRefused(await comeBack(theirs, undefined), "expired");
    const again = idp.approve((await startLogin("google")).url, attacker);
    expectRefused(await comeBack(again, (await startLogin("google")).verifier), "expired");
    await expectNothingHappened(attacker.email);
  });

  it("clears the login cookie, and leaves the session of somebody who is logged in alone", async () => {
    const { client } = await signup();
    const res = await client.get("/auth/oauth/google/callback?state=made-up&code=abc");
    expectRefused(res, "expired");
    expect(String(res.headers["set-cookie"])).toMatch(/__Host-oauth=;.*Max-Age=0/);
    ok(await client.get("/auth/me"), 200);
  });
});

describe("AC18 the page after the login", () => {
  const landing = async (next: string | string[]) => (await loginWith("google", person("next@example.test"), { next })).headers.location!;

  it.each([
    "/projects/7/cases?q=saved%20card&tag=a&tag=b#top",
    "/verify-email",
    `/${"a".repeat(1999)}`,
  ])("is the one that was asked for, with query and hash: %.50s", async (next) => {
    expect(await landing(next)).toBe(ORIGIN + next);
  });

  it("can hold Thai", async () => {
    const to = new URL(await landing("/projects/7/cases?q=จ่ายเงิน"));
    expect(to.origin + to.pathname).toBe(`${ORIGIN}/projects/7/cases`);
    expect(to.searchParams.get("q")).toBe("จ่ายเงิน");
  });

  it.each([
    ["another website", "https://evil.test/"],
    ["another website without a scheme", "//evil.test"],
    ["a backslash, which browsers read as a slash", "/\\evil.test"],
    ["a tab, which browsers leave out", "/\t/evil.test"],
    ["a line break, which browsers leave out", "/\n/evil.test"],
    ["a script", "javascript:alert(1)"],
    ["our own API", "/api/auth/logout"],
    ["our own API, the long way round", "/projects/../api/auth/me"],
    ["the API itself", "/api"],
    ["no path", "projects"],
    ["nothing", ""],
    ["more than 2,000 characters", `/${"a".repeat(2000)}`],
  ])("is the start page for %s", async (_what, next) => {
    expect(await landing(next)).toBe(`${ORIGIN}/`);
  });

  it("is the start page when none or two are named", async () => {
    expect(await landing([])).toBe(`${ORIGIN}/`);
    expect(await landing(["/projects", "/docs"])).toBe(`${ORIGIN}/`);
  });
});

describe("AC19 an account without a password", () => {
  it("answers a password login exactly like a wrong password, and just as slowly", async () => {
    const { email: withPassword } = await signup();
    const withoutPassword = uniqueEmail();
    await meOf(await loginWith("google", person(withoutPassword)));

    async function wrong(email: string) {
      const times: number[] = [];
      const bodies: unknown[] = [];
      for (let i = 0; i < 4; i++) {
        const started = performance.now();
        const res = await passwordLogin(email, "not the password");
        times.push(performance.now() - started);
        expectError(res, 401, "invalid_credentials");
        bodies.push(res.body);
      }
      return { fastest: Math.min(...times), bodies };
    }
    const a = await wrong(withPassword);
    const b = await wrong(withoutPassword);
    expect(b.bodies).toEqual(a.bodies);
    // The password check is most of the time; without it the answer comes in a small part of it
    expect(b.fastest).toBeGreaterThan(a.fastest * 0.5);
  });
});

describe("AC22 two logins of one person at the same moment", () => {
  const both = async (first: LoginProvider, second: LoginProvider, email: string) => {
    const starts = [await startLogin(first), await startLogin(second)];
    const results = await Promise.all(starts.map(({ url, verifier }) => comeBack(idp.approve(url, person(email)), verifier)));
    return Promise.all(results.map(meOf));
  };

  it.each([["google", "google"], ["github", "github"], ["google", "github"]] as const)("a new person with %s and %s: one account, both are logged in", async (first, second) => {
    const email = uniqueEmail();
    const [a, b] = await both(first, second, email);
    expect(a).toEqual(b);
    expect(await usersWith(email)).toHaveLength(1);
    expect(await linksOf(person(email).subject)).toHaveLength(new Set([first, second]).size);
  });

  it("an account that never verified its email: the second login does not end the session of the first", async () => {
    const { user, email } = await signup("Stranger", { verified: false });
    const [a, b] = await both("google", "github", email);
    expect(a).toEqual(b);
    expect(a!.id).toBe(user.id);
  });
});

describe("a login that ends at the provider", () => {
  it.each(PROVIDERS)("%s: Cancel leads back to the login page, which keeps the page that was wanted", async (provider) => {
    const { url, verifier } = await startLogin(provider, { next: "/projects/7/runs" });
    const address = idp.cancel(url);
    expect(expectRefused(await comeBack(address, verifier), "cancelled")).toBe("/projects/7/runs");
    expectRefused(await comeBack(address, verifier), "expired");
  });

  it.each(PROVIDERS)("%s: refuses the code, or breaks: failed", async (provider) => {
    for (const fault of ["refused", "down"] as const) {
      const p = person(uniqueEmail(), { fault });
      expect(expectRefused(await loginWith(provider, p, { next: "/projects/7/runs" }), "failed")).toBe("/projects/7/runs");
      expect(await usersWith(p.email)).toEqual([]);
    }
  });

  it("does not answer: failed after about 5 seconds, and other people are served meanwhile", async () => {
    const started = Date.now();
    const slow = PROVIDERS.map((provider) => loginWith(provider, person(uniqueEmail(), { fault: "slow" })));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    // No database connection may wait for the provider: with one connection in the pool this would hang
    ok(await anon.get("/health"), 200);
    expect(Date.now() - started).toBeLessThan(3_000);
    for (const res of await Promise.all(slow)) expectRefused(res, "failed");
    expect(Date.now() - started).toBeLessThan(9_000);
  });
});
