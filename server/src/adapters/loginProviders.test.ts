// The adapters for Google and GitHub, alone: what they send, and what they make of the answers.
// The fake provider refuses what the real ones refuse, so a step that is left out fails here.
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import express, { type Express } from "express";
import { afterAll, describe, expect, it } from "vitest";
import { createFakeIdp, FAKE_CLIENTS, person, type Person } from "../../test/fake-idp.ts";
import type { LoginProvider } from "../ports.ts";
import { createLoginProviders } from "./loginProviders.ts";

const APP = "http://localhost:4173";
const PROVIDERS = ["google", "github"] as const;
const redirectUri = (provider: LoginProvider) => `${APP}/api/auth/oauth/${provider}/callback`;

const servers: { close(): unknown; closeAllConnections(): void }[] = [];
afterAll(() => servers.forEach((s) => { s.close(); s.closeAllConnections(); }));
async function listen(app: Express): Promise<string> {
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const idp = createFakeIdp(APP);
const fakeIdp = await listen(express().use(idp.router));

function begin(provider: LoginProvider, base = fakeIdp) {
  const adapter = createLoginProviders({ oauth: FAKE_CLIENTS, fakeIdp: base })[provider]!;
  const state = randomBytes(32).toString("base64url");
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  const url = adapter.authorizeUrl({ state, codeChallenge, redirectUri: redirectUri(provider) });
  return { adapter, state, codeVerifier, url };
}

function identityOf(provider: LoginProvider, who: Person) {
  const { adapter, url, codeVerifier } = begin(provider);
  const code = new URL(idp.approve(url, who)).searchParams.get("code")!;
  return { code, codeVerifier, identity: adapter.fetchIdentity({ code, codeVerifier, redirectUri: redirectUri(provider) }) };
}

/** The error of a promise that must reject. */
const failure = (promise: Promise<unknown>): Promise<Error> =>
  promise.then(() => { throw new Error("expected a rejection, got an answer"); }, (err: Error) => err);

describe("which providers there are", () => {
  it("only those that are set up, Google first", () => {
    expect(Object.keys(createLoginProviders({}))).toEqual([]);
    expect(Object.keys(createLoginProviders({ oauth: { github: FAKE_CLIENTS.github } }))).toEqual(["github"]);
    expect(Object.keys(createLoginProviders({ oauth: { github: FAKE_CLIENTS.github, google: FAKE_CLIENTS.google } }))).toEqual(["google", "github"]);
  });
});

describe("the address the browser is sent to", () => {
  const request = { state: "s".repeat(43), codeChallenge: "c".repeat(43) };
  const real = (provider: LoginProvider) =>
    new URL(createLoginProviders({ oauth: FAKE_CLIENTS })[provider]!.authorizeUrl({ ...request, redirectUri: redirectUri(provider) }));

  it("is Google's, with PKCE and only the scopes that are needed", () => {
    const url = real("google");
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: FAKE_CLIENTS.google.clientId, redirect_uri: redirectUri("google"), response_type: "code",
      scope: "openid email profile", state: request.state, code_challenge: request.codeChallenge, code_challenge_method: "S256",
    });
  });

  it("is GitHub's, with PKCE and only the scopes that are needed", () => {
    const url = real("github");
    expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: FAKE_CLIENTS.github.clientId, redirect_uri: redirectUri("github"),
      scope: "read:user user:email", state: request.state, code_challenge: request.codeChallenge, code_challenge_method: "S256",
    });
  });

  it.each(PROVIDERS)("never carries the secret of the %s client", (provider) => {
    expect(real(provider).href).not.toContain(FAKE_CLIENTS[provider].clientSecret);
  });
});

describe.each(PROVIDERS)("who %s says it is", (provider) => {
  const identity = (over: Partial<Person> = {}) => identityOf(provider, person("ploy@example.test", over)).identity;

  it("the number, the email, whether it is verified, and the name", async () => {
    const { subject } = person("ploy@example.test");
    expect(await identity()).toEqual({ subject, email: "ploy@example.test", emailVerified: true, displayName: "Ploy P." });
  });

  it("an email that the provider did not verify is not called verified", async () => {
    expect(await identity({ emailVerified: false })).toMatchObject({ email: "ploy@example.test", emailVerified: false });
  });

  it("without a name, or with one that is only spaces, there is another one", async () => {
    const other = provider === "google" ? "ploy" : "ploy-dev";
    expect((await identity({ name: null })).displayName).toBe(other);
    expect((await identity({ name: "  \t " })).displayName).toBe(other);
  });

  it("a long name is cut to 80 characters, never through the middle of one", async () => {
    expect((await identity({ name: "ก".repeat(200) })).displayName).toBe("ก".repeat(80));
    expect((await identity({ name: "😀".repeat(81) })).displayName).toBe("😀".repeat(80));
  });

  it("what Postgres cannot store is left out of the name", async () => {
    expect((await identity({ name: "Pl\u0000oy" })).displayName).toBe("Ploy");
    expect((await identity({ name: "Ploy\ud83d" })).displayName).toBe("Ploy");
  });

  it("a wrong code verifier is refused", async () => {
    const { adapter, url } = begin(provider);
    const code = new URL(idp.approve(url, person("ploy@example.test"))).searchParams.get("code")!;
    const codeVerifier = randomBytes(32).toString("base64url");
    await failure(adapter.fetchIdentity({ code, codeVerifier, redirectUri: redirectUri(provider) }));
  });

  it.each(["refused", "down"] as const)("a provider that is %s rejects, and the error does not repeat a secret", async (fault) => {
    const { code, codeVerifier, identity } = identityOf(provider, person("ploy@example.test", { fault }));
    const err = await failure(identity);
    for (const secret of [code, codeVerifier, FAKE_CLIENTS[provider].clientSecret]) expect(`${err.message} ${err.stack}`).not.toContain(secret);
  });

  it("a provider that never answers rejects after 5 seconds", { timeout: 15_000 }, async () => {
    const started = Date.now();
    await failure(identity({ fault: "slow" }));
    expect(Date.now() - started).toBeGreaterThan(4_000);
    expect(Date.now() - started).toBeLessThan(7_000);
  });
});

describe("answers that are not as promised", () => {
  /** A provider that hands out a token to anybody and then says what the test wants. */
  async function saying(answers: { userinfo?: object; user?: object; emails?: unknown }) {
    const app = express();
    app.post(["/google/token", "/github/access_token"], (_req, res) => void res.json({ access_token: "t", token_type: "bearer" }));
    app.get("/google/userinfo", (_req, res) => void res.json(answers.userinfo));
    app.get("/github/user", (_req, res) => void res.json(answers.user));
    app.get("/github/user/emails", (_req, res) => void res.json(answers.emails));
    const base = await listen(app);
    return (provider: LoginProvider) => {
      const { adapter, codeVerifier } = begin(provider, base);
      return adapter.fetchIdentity({ code: "c", codeVerifier, redirectUri: redirectUri(provider) });
    };
  }

  it("GitHub without a primary address gives no email, whatever else is verified", async () => {
    const ask = await saying({ user: { id: 7, login: "nok", name: null }, emails: [{ email: "old@example.test", primary: false, verified: true }] });
    expect(await ask("github")).toEqual({ subject: "7", email: null, emailVerified: false, displayName: "nok" });
  });

  it("only the value true means verified", async () => {
    const google = await saying({ userinfo: { sub: "7", email: "nok@example.test", email_verified: "false" } });
    expect(await google("google")).toMatchObject({ emailVerified: false });
    const github = await saying({ user: { id: 7, login: "nok" }, emails: [{ email: "nok@example.test", primary: true }] });
    expect(await github("github")).toMatchObject({ emailVerified: false });
  });

  it("an answer without a number is no identity: nobody becomes the account \"undefined\"", async () => {
    await failure((await saying({ userinfo: { email: "nok@example.test", email_verified: true } }))("google"));
    await failure((await saying({ user: { login: "nok" }, emails: [] }))("github"));
    await failure((await saying({ user: { id: null, login: "nok" }, emails: [] }))("github"));
  });
});
