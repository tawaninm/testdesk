// Google and GitHub for the tests: the same requests and answers, on this machine, and anybody can be anybody.
// It checks what the real ones check (client, redirect address, PKCE, a code works once), so a login that skips a step fails.
//
// Integration tests call `approve` and `cancel` with the address that /start redirected to; the browser tests open
// that address and use the form. The app under test talks to the other routes over HTTP, as it does with the real ones.
import { createHash, randomBytes } from "node:crypto";
import express, { type Response, type Router } from "express";
import type { LoginProvider } from "../src/ports.ts";

export interface Person {
  /** Digits, as at both providers. */
  subject: string;
  email: string;
  emailVerified: boolean;
  /** GitHub accounts often have none. */
  name: string | null;
  /** refused: the code is not accepted. down: the provider answers 500. slow: it never answers. */
  fault?: "refused" | "down" | "slow";
}

export const FAKE_CLIENTS = {
  google: { clientId: "fake-google-client", clientSecret: "fake-google-value" },
  github: { clientId: "fake-github-client", clientSecret: "fake-github-value" },
} as const;

/** The same email is the same person every time, unless `over` says otherwise. */
export function person(email: string, over: Partial<Person> = {}): Person {
  const subject = BigInt(`0x${createHash("sha256").update(email).digest("hex").slice(0, 12)}`).toString();
  return { subject, email, emailVerified: true, name: "Ploy P.", ...over };
}

interface Grant {
  provider: LoginProvider;
  person: Person;
  redirectUri: string;
  challenge: string;
}

export interface FakeIdp {
  router: Router;
  /** The user agrees: the address that the provider sends the browser to. */
  approve(authorizeUrl: string, who: Person): string;
  /** The user presses Cancel. */
  cancel(authorizeUrl: string): string;
}

type Form = Record<string, string | undefined>;

const SCOPES: Record<LoginProvider, string[]> = { google: ["openid", "email", "profile"], github: ["read:user", "user:email"] };
const AUTHORIZE = ["/google/authorize", "/github/authorize"];
const newSecret = () => randomBytes(24).toString("base64url");
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** @param appOrigin the app that is registered at the providers, with its two callback addresses */
export function createFakeIdp(appOrigin: string): FakeIdp {
  const codes = new Map<string, Grant>();
  const accessTokens = new Map<string, Grant>();

  /** Throws for a request that Google or GitHub would refuse, or that leaves out a protection. */
  function check(authorizeUrl: string): Omit<Grant, "person"> & { state: string } {
    const url = new URL(authorizeUrl, appOrigin);
    const provider = url.pathname.split("/").at(-2) as LoginProvider;
    if (!(provider in FAKE_CLIENTS)) throw new Error(`the fake provider does not know ${url.pathname}`);
    const q = (name: string) => url.searchParams.get(name) ?? "";
    const redirectUri = `${appOrigin}/api/auth/oauth/${provider}/callback`;
    const problems = [
      q("client_id") !== FAKE_CLIENTS[provider].clientId && "client_id is wrong",
      q("redirect_uri") !== redirectUri && `redirect_uri is not registered: ${q("redirect_uri")}`,
      provider === "google" && q("response_type") !== "code" && "response_type is not code",
      SCOPES[provider].some((scope) => !q("scope").split(" ").includes(scope)) && `scope lacks one of ${SCOPES[provider].join(" ")}`,
      q("code_challenge_method") !== "S256" && "code_challenge_method is not S256",
      !/^[\w-]{43}$/.test(q("code_challenge")) && "code_challenge is not a sha256",
      !/^[\w-]{43,}$/.test(q("state")) && "state is shorter than 32 bytes",
    ].filter(Boolean);
    if (problems.length > 0) throw new Error(`the fake provider refuses this address: ${problems.join("; ")}`);
    return { provider, redirectUri, challenge: q("code_challenge"), state: q("state") };
  }

  const back = (redirectUri: string, answer: Record<string, string>) => `${redirectUri}?${new URLSearchParams(answer)}`;

  function approve(authorizeUrl: string, who: Person): string {
    const { state, ...request } = check(authorizeUrl);
    const code = newSecret();
    codes.set(code, { ...request, person: who });
    return back(request.redirectUri, { code, state });
  }

  function cancel(authorizeUrl: string): string {
    const { redirectUri, state } = check(authorizeUrl);
    return back(redirectUri, { error: "access_denied", state });
  }

  /** Takes the code; it never works again, also after a wrong attempt. */
  function redeem(provider: LoginProvider, form: Form): Grant | null {
    const grant = codes.get(form.code ?? "");
    codes.delete(form.code ?? "");
    const client = FAKE_CLIENTS[provider];
    const good =
      grant &&
      grant.person.fault !== "refused" &&
      grant.provider === provider &&
      grant.redirectUri === form.redirect_uri &&
      grant.challenge === createHash("sha256").update(form.code_verifier ?? "").digest("base64url") &&
      client.clientId === form.client_id &&
      client.clientSecret === form.client_secret;
    return good ? grant : null;
  }

  function issueToken(grant: Grant): string {
    const token = newSecret();
    accessTokens.set(token, grant);
    return token;
  }

  /** Answers for the person the access token belongs to; for a slow one, never. */
  function withPerson(provider: LoginProvider, authorization: string | undefined, res: Response, answer: (who: Person) => object): void {
    const grant = accessTokens.get(/^Bearer (.+)$/i.exec(authorization ?? "")?.[1] ?? "");
    if (!grant || grant.provider !== provider) return void res.status(401).json({ message: "Bad credentials" });
    if (grant.person.fault === "slow") return;
    res.json(answer(grant.person));
  }

  const router = express.Router();
  router.use(express.urlencoded({ extended: false }));

  // The page of the provider, for the browser tests
  router.get(AUTHORIZE, (req, res) => {
    const name = check(req.originalUrl).provider === "google" ? "Google" : "GitHub";
    res.type("html").send(`<!doctype html><html lang="en"><title>Fake ${name}</title><h1>Fake ${name}</h1>
<form method="post" action="${escapeHtml(req.originalUrl)}">
<p><label for="email">Email</label> <input id="email" name="email" type="email" required>
<p><label for="name">Name</label> <input id="name" name="name" value="Ploy P.">
<p><input id="verified" name="verified" type="checkbox" checked> <label for="verified">The provider verified this email</label>
<p><button name="answer" value="allow">Allow</button> <button name="answer" value="cancel" formnovalidate>Cancel</button>
</form></html>`);
  });
  router.post(AUTHORIZE, (req, res) => {
    const { answer, email, name, verified } = req.body as Form;
    const who = person(email ?? "", { name: name || null, emailVerified: verified === "on" });
    res.redirect(answer === "allow" ? approve(req.originalUrl, who) : cancel(req.originalUrl));
  });

  router.post("/google/token", (req, res) => {
    const form = (req.body ?? {}) as Form;
    const grant = form.grant_type === "authorization_code" ? redeem("google", form) : null;
    if (!grant) return void res.status(400).json({ error: "invalid_grant" });
    if (grant.person.fault === "down") return void res.status(500).send("<h1>Server Error</h1>");
    res.json({ access_token: issueToken(grant), token_type: "Bearer", expires_in: 3599, scope: SCOPES.google.join(" "), id_token: "not-used" });
  });
  router.get("/google/userinfo", (req, res) =>
    withPerson("google", req.headers.authorization, res, (who) => ({
      sub: who.subject, email: who.email, email_verified: who.emailVerified, ...(who.name && { name: who.name }),
    })));

  router.post("/github/access_token", (req, res) => {
    const grant = redeem("github", (req.body ?? {}) as Form);
    if (grant?.person.fault === "down") return void res.status(500).send("<h1>Server Error</h1>");
    // GitHub answers 200 also when it refuses, and as a form unless JSON is asked for
    const answer: Record<string, string> = grant
      ? { access_token: issueToken(grant), token_type: "bearer", scope: SCOPES.github.join(",") }
      : { error: "bad_verification_code", error_description: "The code passed is incorrect or expired." };
    if (req.accepts(["application/x-www-form-urlencoded", "json"]) === "json") res.json(answer);
    else res.type("application/x-www-form-urlencoded").send(new URLSearchParams(answer).toString());
  });
  // The id is a number, the public email can be missing, and an old verified address stands before the primary one
  router.get("/github/user", (req, res) =>
    withPerson("github", req.headers.authorization, res, (who) => ({
      id: Number(who.subject), login: "ploy-dev", name: who.name, email: null,
    })));
  router.get("/github/user/emails", (req, res) =>
    withPerson("github", req.headers.authorization, res, (who) => [
      { email: `old-${who.email}`, primary: false, verified: true, visibility: null },
      { email: who.email, primary: true, verified: who.emailVerified, visibility: "private" },
    ]));

  return { router, approve, cancel };
}
