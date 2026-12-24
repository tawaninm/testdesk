// Shared by the integration tests: one app, a cookie-carrying client, and small fixtures.
// Each test signs up its own users (random emails), so tests never depend on each other's data.
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import express, { type Express } from "express";
import pg from "pg";
import request from "supertest";
import { afterAll, inject } from "vitest";
import { parse } from "yaml";
import { createApp } from "../src/app.ts";
import type { components } from "../../shared/api.ts";
import type { LoginProvider } from "../src/ports.ts";
import { captureMail } from "./captured-mail.ts";
import { createFakeIdp, FAKE_CLIENTS, type Person } from "./fake-idp.ts";

export type S = components["schemas"];
export const ORIGIN = "http://localhost:4173";
export const PASSWORD = "correct horse battery";

export const pool = new pg.Pool({ connectionString: inject("databaseUrl"), max: inject("poolMax") });
export const mail = captureMail();
export const idp = createFakeIdp(ORIGIN);
const idpServer = express().use(idp.router).listen(0, "127.0.0.1");
await once(idpServer, "listening");
/** What an app needs for logins with the fake Google and GitHub, and for mails that tests can read. */
export const SOCIAL = {
  oauth: FAKE_CLIENTS,
  oauthPerIp: Infinity,
  mailer: mail,
  fakeIdp: `http://127.0.0.1:${(idpServer.address() as AddressInfo).port}`,
};
export const app = createApp({ pool, origin: ORIGIN, signupsPerIp: Infinity, ...SOCIAL });
afterAll(async () => {
  idpServer.close();
  idpServer.closeAllConnections(); // a slow answer is still open
  await pool.end();
});

type Res = request.Response;

/** Returns the body when the status matches; otherwise fails with the status and error code,
 *  so an unbuilt route reads "got 501 not_implemented" rather than an undefined-property crash. */
export function ok<T>(res: Res, status: number): T {
  if (res.status !== status) {
    const why = res.body?.error?.code ?? res.text?.slice(0, 200);
    throw new Error(`expected ${status}, got ${res.status} ${why}`);
  }
  return res.body as T;
}

const contract = parse(readFileSync(new URL("../../contract/openapi.yaml", import.meta.url), "utf8")) as {
  paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
};
/** Said once for all routes, in the contract's description. */
const FOR_EVERY_ROUTE = new Set(["bad_request", "invalid_origin", "payload_too_large", "service_unavailable",
  "two_credentials", "token_not_allowed", "token_read_only", "token_rate_limited"]);

/** A refusal that the contract does not list for its route would surprise a client. Unknown addresses have no route. */
function expectListed(res: Res, code: string): void {
  const { method, path } = (res as unknown as { req: { method: string; path: string } }).req;
  const parts = path.split("?")[0]!.replace(/^\/api/, "").split("/");
  const fits = (template: string) => {
    const t = template.split("/");
    return t.length === parts.length && t.every((part, i) => part.startsWith("{") || part === parts[i]);
  };
  // "/cases/export" before "/cases/{caseId}"
  const route = Object.keys(contract.paths).filter(fits).sort((x, y) => x.split("{").length - y.split("{").length)[0];
  const operation = route && contract.paths[route]![method.toLowerCase()];
  if (!operation || FOR_EVERY_ROUTE.has(code) || String(res.status) in operation.responses) return;
  throw new Error(`the contract does not list ${res.status} for ${method} ${route}`);
}

/** Every error has the contract's shape `{ error: { code, message, fields? } }` and never leaks internals. */
export function expectError(res: Res, status: number, code?: string): S["Error"]["error"] {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status} ${res.body?.error?.code ?? res.text?.slice(0, 200)}`);
  if (!/application\/json/.test(res.headers["content-type"] ?? "")) throw new Error(`error ${status} is not JSON: ${res.text?.slice(0, 200)}`);
  const err = (res.body as S["Error"])?.error;
  if (typeof err?.code !== "string" || typeof err?.message !== "string") throw new Error(`bad error shape: ${res.text?.slice(0, 200)}`);
  if (code !== undefined && err.code !== code) throw new Error(`expected code ${code}, got ${err.code}`);
  if (/\bat .+:\d+:\d+|node_modules|ECONNREFUSED|SyntaxError/.test(res.text)) throw new Error(`error leaks internals: ${res.text.slice(0, 200)}`);
  expectListed(res, err.code);
  return err;
}

export class Client {
  constructor(readonly sid?: string) {}

  send(method: "get" | "post" | "patch" | "delete", path: string, body?: object, headers: Record<string, string> = {}) {
    let req = request(app)[method](`/api${path}`).set("Origin", ORIGIN);
    if (this.sid) req = req.set("Cookie", `sid=${this.sid}`);
    for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
    return body === undefined ? req : req.send(body);
  }
  get(path: string) { return this.send("get", path); }
  post(path: string, body?: object, headers?: Record<string, string>) { return this.send("post", path, body ?? {}, headers); }
  patch(path: string, body: object) { return this.send("patch", path, body); }
  delete(path: string) { return this.send("delete", path); }
}

export const anon = new Client();
export const uniqueEmail = () => `u-${randomUUID()}@example.test`;
export const sha256 = (s: string) => createHash("sha256").update(s).digest();

export function sidFrom(res: Res): string {
  const cookies = [res.headers["set-cookie"] ?? []].flat() as string[];
  const sid = cookies.find((c) => c.startsWith("sid="));
  if (!sid) throw new Error(`no sid cookie (status ${res.status} ${res.body?.error?.code ?? ""})`);
  return sid.slice(4).split(";")[0]!;
}

/** A new account that is logged in. Its email counts as verified, so it can be added to projects, unless the test is about that. */
export async function signup(displayName = "Tester", { verified = true } = {}) {
  const email = uniqueEmail();
  const res = await anon.post("/auth/signup", { email, password: PASSWORD, displayName });
  const user = ok<S["User"]>(res, 201);
  if (verified) {
    await pool.query("update users set email_verified_at = now() where id = $1", [user.id]);
    user.emailVerified = true;
  }
  return { client: new Client(sidFrom(res)), user, email, setCookie: [res.headers["set-cookie"] ?? []].flat() as string[] };
}

const cookieLines = (res: Res) => [res.headers["set-cookie"] ?? []].flat() as string[];
const OAUTH_COOKIE = "__Host-oauth";

export interface StartedLogin {
  /** Where the browser is sent: the address of the (fake) provider. */
  url: string;
  /** The code verifier, which only this browser has. */
  verifier: string;
  setCookie: string;
}

/** What to ask for: which page afterwards, which app, from which address. */
interface Trip { next?: string | string[]; on?: Express; ip?: string }

function browse(path: string, { on = app, ip }: Trip, cookie?: string) {
  let req = request(on).get(path);
  if (ip) req = req.set("X-Forwarded-For", ip);
  return cookie === undefined ? req : req.set("Cookie", cookie);
}

/** Follows the link "Google" or "GitHub", up to the page of the provider. */
export async function startLogin(provider: LoginProvider, trip: Trip = {}): Promise<StartedLogin> {
  const query = [trip.next ?? []].flat().map((next) => `next=${encodeURIComponent(next)}`).join("&");
  const res = await browse(`/api/auth/oauth/${provider}/start?${query}`, trip);
  ok(res, 302);
  const setCookie = cookieLines(res).find((c) => c.startsWith(`${OAUTH_COOKIE}=`)) ?? "";
  return { url: res.headers.location!, verifier: setCookie.slice(OAUTH_COOKIE.length + 1).split(";")[0]!, setCookie };
}

/** Every answer of the callback ends the login cookie. A browser ignores the line without Secure and Path=/, or with a Domain. */
export function expectLoginCookieCleared(res: Res): void {
  const lines = cookieLines(res).filter((c) => c.startsWith(`${OAUTH_COOKIE}=`));
  const [value, ...flags] = (lines[0] ?? "").split("; ");
  const ended = flags.includes("Max-Age=0") || flags.includes("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  const good = lines.length === 1 && value === `${OAUTH_COOKIE}=` && ended && flags.includes("Secure") && flags.includes("Path=/") && !/domain=/i.test(lines[0]!);
  if (!good) throw new Error(`the login cookie is not cleared: ${lines.join(" | ") || "no such cookie"}`);
}

/** Comes back from the provider, to the address it named, in the browser that has this verifier (undefined: another browser). */
export async function comeBack(address: string, verifier: string | undefined, trip: Trip = {}): Promise<Res> {
  const { pathname, search } = new URL(address);
  const res = await browse(pathname + search, trip, verifier && `${OAUTH_COOKIE}=${verifier}`);
  ok(res, 302);
  expectLoginCookieCleared(res);
  return res;
}

/** The whole way: start, "Allow" at the provider, and back. */
export async function loginWith(provider: LoginProvider, who: Person, trip: Trip = {}): Promise<Res> {
  const { url, verifier } = await startLogin(provider, trip);
  return comeBack(idp.approve(url, who), verifier, trip);
}

/** The browser stands on the login page with this reason, and is not logged in. Returns the page it wanted. */
export function expectRefused(res: Res, reason: string): string | null {
  ok(res, 302);
  const to = new URL(res.headers.location!);
  const got = `${to.origin}${to.pathname}?oauth=${to.searchParams.get("oauth")}`;
  if (got !== `${ORIGIN}/login?oauth=${reason}`) throw new Error(`expected /login?oauth=${reason}, got ${res.headers.location}`);
  if (cookieLines(res).some((c) => c.startsWith("sid="))) throw new Error("a login that was refused sets a session cookie");
  return to.searchParams.get("next");
}

export async function newProject(c: Client, name = "Checkout") {
  return ok<S["Project"]>(await c.post("/projects", { name }), 201);
}

export function caseInput(over: Partial<S["TestCaseInput"]> = {}): S["TestCaseInput"] {
  return {
    title: "Pay with a saved card",
    steps: [{ action: "Open the cart and press Pay", expected: "The card form opens" }],
    expectedResult: "Order is paid and the receipt shows",
    priority: "high",
    tags: ["checkout"],
    ...over,
  };
}

export async function newCase(c: Client, projectId: string, over: Partial<S["TestCaseInput"]> = {}) {
  return ok<S["TestCase"]>(await c.post(`/projects/${projectId}/cases`, caseInput(over)), 201);
}

export async function newRun(c: Client, projectId: string, caseIds: string[], name = "Release 1.2 regression") {
  return ok<S["RunDetail"]>(await c.post(`/projects/${projectId}/runs`, { name, type: "regression", caseIds }), 201);
}

export async function setResult(c: Client, projectId: string, run: S["RunDetail"], i: number, result: S["Result"]) {
  const rc = run.cases[i]!;
  return ok<S["RunCase"]>(await c.patch(`/projects/${projectId}/runs/${run.id}/cases/${rc.id}`, { result, version: rc.version }), 200);
}

export function bugInput(over: Partial<S["BugInput"]> = {}): S["BugInput"] {
  return {
    title: "Pay button does nothing on the second try",
    stepsToReproduce: "1. Pay once and cancel\n2. Press Pay again",
    expected: "The card form opens",
    actual: "Nothing happens",
    severity: "major",
    ...over,
  };
}
