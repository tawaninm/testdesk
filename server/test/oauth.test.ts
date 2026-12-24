// AC13-AC19 and AC22: login with Google and GitHub. The rules R1-R6 are in docs/requirements.md.
// Every test goes the whole way through the API, as a browser does; the provider is server/test/fake-idp.ts.
import { createHash } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import type { LoginProvider } from "../src/ports.ts";
import { FAKE_CLIENTS, person } from "./fake-idp.ts";
import {
  anon, app, Client, comeBack, expectError, expectLoginCookieCleared, expectRefused, idp, loginWith, newProject, ok, ORIGIN, PASSWORD, pool,
  sha256, sidFrom, signup, SOCIAL, startLogin, uniqueEmail, type S,
} from "./helpers.ts";

const PROVIDERS = ["google", "github"] as const;
type Res = Awaited<ReturnType<typeof comeBack>>;

const clientOf = (res: Res) => new Client(sidFrom(res));
const meOf = async (res: Res) => ok<S["User"]>(await clientOf(res).get("/auth/me"), 200);
const usersWith = async (email: string) =>
  (await pool.query<{ id: string; password_hash: string | null }>("select id, password_hash from users where lower(email) = lower($1)", [email])).rows;
/** The same person at Google and at GitHub has two numbers that have nothing to do with each other. */
const personAt = (provider: LoginProvider, email: string) => person(email, { subject: person(`${provider} ${email}`).subject });
/** Somebody new who was given an address that another person had at the same provider. */
const newOwnerOf = (email: string) => person(email, { subject: String(Math.floor(Math.random() * 1e15)) });
const linkedProviders = async (userId: string) =>
  (await pool.query<{ provider: string }>("select provider from oauth_accounts where user_id = $1 order by provider", [userId])).rows.map((r) => r.provider);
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
  const providersOf = async (on: ReturnType<typeof createApp>) => ok<{ providers: string[]; mail: boolean }>(await request(on).get("/api/auth/providers"), 200);

  it("those that are set up, Google first, and whether mails go out", async () => {
    expect(await providersOf(app)).toEqual({ providers: ["google", "github"], mail: true });
    const { google, github } = FAKE_CLIENTS;
    expect(await providersOf(createApp({ pool, origin: ORIGIN, ...SOCIAL, oauth: { github, google } }))).toEqual({ providers: ["google", "github"], mail: true });
    expect(await providersOf(createApp({ pool, origin: ORIGIN }))).toEqual({ providers: [], mail: false });
    expect(await providersOf(createApp({ pool, origin: ORIGIN, ...SOCIAL, oauth: { github: FAKE_CLIENTS.github }, mailer: undefined }))).toEqual({ providers: ["github"], mail: false });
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

  it("R1: nor when the provider has verified it for them: the address was given to somebody new", async () => {
    const email = uniqueEmail();
    const first = person(email);
    const me = await meOf(await loginWith(provider, first));
    const newOwner = newOwnerOf(email);
    expectRefused(await loginWith(provider, newOwner), "taken");
    expect(await linksOf(newOwner.subject)).toEqual([]);
    expect(await meOf(await loginWith(provider, first))).toEqual(me);
  });

  it("R1: two such logins at once link one of them", async () => {
    const { user, email } = await signup();
    const two = [newOwnerOf(email), newOwnerOf(email)];
    const results = await Promise.all(two.map((who) => loginWith(provider, who)));
    expect(results.map((r) => new URL(r.headers.location!).searchParams.get("oauth")).sort()).toEqual([null, "taken"]);
    expect(await linkedProviders(user.id)).toEqual([provider]);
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
    const google = await meOf(await loginWith("google", personAt("google", email)));
    const github = await meOf(await loginWith("github", personAt("github", email)));
    expect(github).toEqual(google);
    expect(await linkedProviders(google.id)).toEqual(["github", "google"]);
  });

  it("R1: the same number at Google and at GitHub is two people", async () => {
    const [a, b] = [person(uniqueEmail()), person(uniqueEmail())];
    const google = await meOf(await loginWith("google", a));
    const github = await meOf(await loginWith("github", { ...b, subject: a.subject }));
    expect(github.email).toBe(b.email);
    expect(github.id).not.toBe(google.id);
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

  // Checking a password takes a tenth of a second, and whoever knows it can always have one check on its way
  it("R3: an API token that the stranger made stops with everything else, and what they tested stays", async () => {
    const { client, email } = await signup("Stranger", { verified: false });
    const project = await newProject(client);
    const { token } = ok<S["NewApiToken"]>(await client.post(`/projects/${project.id}/tokens`, { name: "Way back in", scope: "write" }), 201);
    const asProgram = () => request(app).get("/api/projects").set("Authorization", `Bearer ${token}`);
    ok(await asProgram(), 200);
    const owner = clientOf(await loginWith("google", person(email)));
    expectError(await asProgram(), 401, "unauthenticated");
    expect(ok<S["ApiToken"][]>(await owner.get(`/projects/${project.id}/tokens`), 200)).toEqual([]);
  });

  it("R3: a login with the old password that began before the link does not get in after it", async () => {
    const { user, email } = await signup("Stranger", { verified: false });
    let owner: Res | undefined;
    const meanwhile = new Proxy(pool, {
      get(target, name) {
        if (name !== "query") return Reflect.get(target, name, target) as unknown;
        return async (...args: Parameters<typeof pool.query>) => {
          const found = await target.query(...args) as unknown as { rows: { passwordHash?: string }[] };
          if (found.rows[0]?.passwordHash) owner ??= await loginWith("google", person(email));
          return found;
        };
      },
    });
    const res = await request(createApp({ pool: meanwhile, origin: ORIGIN, ...SOCIAL }))
      .post("/api/auth/login").set("Origin", ORIGIN).set("X-Forwarded-For", "198.51.100.99").send({ email, password: PASSWORD });
    ok(await clientOf(owner!).get("/auth/me"), 200);
    expectError(res, 401, "invalid_credentials");
    expect((await pool.query("select from sessions where user_id = $1", [user.id])).rowCount).toBe(1);
  });

  // Each of these ends one kind of statement, as a database that goes away in the middle would. Without a transaction
  // one of the two leaves half of it behind, whatever comes first.
  it.each([
    ["the link", "oauth_accounts", "check (false)"],
    ["the account", "users", "check (email_verified_at is null)"],
  ])("happens all at once or not at all: when %s cannot be saved, everything is as it was", async (_what, table, rule) => {
    const { client, user, email } = await signup("Nok", { verified: false });
    const who = person(email, { name: "Real Nok" });
    await openMailLink(user.id);
    const links = await mailLinksOf(user.id);
    const started = await startLogin("google");
    await pool.query(`alter table ${table} add constraint goes_away ${rule} not valid`);
    try {
      expectRefused(await comeBack(idp.approve(started.url, who), started.verifier), "failed");
    } finally {
      await pool.query(`alter table ${table} drop constraint goes_away`);
    }
    expect(await linksOf(who.subject)).toEqual([]);
    expect(ok<S["User"]>(await client.get("/auth/me"), 200)).toEqual(user);
    ok(await passwordLogin(email, PASSWORD), 200);
    expect(await mailLinksOf(user.id)).toBe(links);
  });
});

describe("AC17 a callback that does not belong to this login", () => {
  // The browser itself opens this address, so the 400 that a NUL gets everywhere else would be a page of JSON
  it("a NUL character in the address goes back to the login page, and the login cookie is cleared", async () => {
    const { verifier } = await startLogin("google");
    expectRefused(await comeBack(`${ORIGIN}/api/auth/oauth/google/callback?state=a%00&code=b&x=%00`, verifier), "expired");
  });

  const who = () => person(uniqueEmail());
  async function expectNothingHappened(email: string) {
    expect(await usersWith(email)).toEqual([]);
  }

  it("no state, an empty one, an unknown one, or two of them", async () => {
    const { verifier } = await startLogin("google");
    for (const query of ["", "?code=abc", "?state=&code=abc", "?state=made-up&code=abc", "?error=access_denied"]) {
      expectRefused(await comeBack(`${ORIGIN}/api/auth/oauth/google/callback${query}`, verifier), "expired");
    }
    const p = who();
    for (const twice of [(a: string) => `${a}&state=extra`, (a: string) => a.replace("?", "?state=extra&")]) {
      const started = await startLogin("google");
      expectRefused(await comeBack(twice(idp.approve(started.url, p)), started.verifier), "expired");
    }
    await expectNothingHappened(p.email);
  });

  it("a state older than 10 minutes", async () => {
    const p = who();
    const { url, verifier } = await startLogin("google", { next: "/projects/7/runs" });
    await pool.query("update oauth_states set expires_at = now() - interval '1 second' where id = $1", [sha256(new URL(url).searchParams.get("state")!)]);
    expect(expectRefused(await comeBack(idp.approve(url, p), verifier), "expired")).toBeNull();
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
    const { url, verifier } = await startLogin("google", { next: "/projects/7/runs" });
    expect(expectRefused(await comeBack(idp.approve(url, p).replace("/google/", "/github/"), verifier), "expired")).toBeNull();
    await expectNothingHappened(p.email);
  });

  // Login CSRF: an attacker sends the victim the address of the attacker's own finished login,
  // and the victim then types private things into the attacker's account.
  it("a browser that did not start it: without the cookie, or with the one of its own login", async () => {
    const attacker = who();
    const theirs = async () => idp.approve((await startLogin("google", { next: "/projects/7/runs" })).url, attacker);
    // The page that the other browser asked for is none of this browser's business
    expect(expectRefused(await comeBack(await theirs(), undefined), "expired")).toBeNull();
    expect(expectRefused(await comeBack(await theirs(), (await startLogin("google")).verifier), "expired")).toBeNull();
    await expectNothingHappened(attacker.email);
  });

  it("clears the login cookie, and leaves the session of somebody who is logged in alone", async () => {
    const { client } = await signup();
    const res = await client.get("/auth/oauth/google/callback?state=made-up&code=abc");
    expectRefused(res, "expired");
    expectLoginCookieCleared(res);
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

  it.each(["/verify-email#token=abc", "/Verify-Email/#token=abc", "/x/../verify-email?a=1#token=abc"])("never carries the token of a mail link: %s", async (next) => {
    const to = await landing(next);
    expect(to.toLowerCase()).toContain("/verify-email");
    expect(to).not.toContain("token");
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
    ["our own API in capitals, which Express takes too", "/API/auth/me"],
    ["our own API, the long way round", "/projects/../api/auth/me"],
    ["the API itself", "/api"],
    ["no path", "projects"],
    ["nothing", ""],
    ["more than 2,000 characters", `/${"a".repeat(2000)}`],
    ["a NUL character", "/projects\u0000"],
  ])("is the start page for %s", async (_what, next) => {
    expect(await landing(next)).toBe(`${ORIGIN}/`);
  });

  it("is checked before it is stored, so a login that fails does not carry a bad one either", async () => {
    const { url, verifier } = await startLogin("google", { next: "//evil.test" });
    const { rows } = await pool.query("select next from oauth_states where id = $1", [sha256(new URL(url).searchParams.get("state")!)]);
    expect(rows).toEqual([{ next: "/" }]);
    const res = await comeBack(idp.cancel(url), verifier);
    expectRefused(res, "cancelled");
    expect(res.headers.location).not.toContain("evil.test");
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
      const started = performance.now();
      const res = await passwordLogin(email, "not the password");
      const ms = performance.now() - started;
      expectError(res, 401, "invalid_credentials");
      return { ms, body: res.body as unknown };
    }
    const [a, b]: number[][] = [[], []];
    for (let i = 0; i < 5; i++) { // in turns, so a busy moment of the machine meets both
      const [x, y] = [await wrong(withPassword), await wrong(withoutPassword)];
      expect(y.body).toEqual(x.body);
      a!.push(x.ms);
      b!.push(y.ms);
    }
    const median = (times: number[]) => times.toSorted((x, y) => x - y)[2]!;
    // The password check is most of the time; without it the answer comes in a small part of it
    expect(median(b!)).toBeGreaterThan(median(a!) * 0.5);
  });
});

describe("AC22 two logins of one person at the same moment", () => {
  const both = async (first: LoginProvider, second: LoginProvider, email: string) => {
    const starts = [{ at: first, ...await startLogin(first) }, { at: second, ...await startLogin(second) }];
    const results = await Promise.all(starts.map(({ at, url, verifier }) => comeBack(idp.approve(url, personAt(at, email)), verifier)));
    return Promise.all(results.map(meOf));
  };

  it.each([["google", "google"], ["github", "github"], ["google", "github"]] as const)("a new person with %s and %s: one account, both are logged in", async (first, second) => {
    const email = uniqueEmail();
    const [a, b] = await both(first, second, email);
    expect(a).toEqual(b);
    expect(await usersWith(email)).toHaveLength(1);
    expect(await linkedProviders(a!.id)).toEqual([...new Set([first, second])].sort());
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

  it("with another error than Cancel, or without a code: failed", async () => {
    for (const answer of ["&error=server_error", ""]) {
      const { url, verifier } = await startLogin("google", { next: "/projects/7/runs" });
      const state = new URL(url).searchParams.get("state")!;
      const res = await comeBack(`${ORIGIN}/api/auth/oauth/google/callback?state=${state}${answer}`, verifier);
      expect(expectRefused(res, "failed")).toBe("/projects/7/runs");
    }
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
