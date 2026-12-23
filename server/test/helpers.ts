// Shared by the integration tests: one app, a cookie-carrying client, and small fixtures.
// Each test signs up its own users (random emails), so tests never depend on each other's data.
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import express from "express";
import pg from "pg";
import request from "supertest";
import { afterAll, inject } from "vitest";
import { parse } from "yaml";
import { createApp } from "../src/app.ts";
import type { components } from "../../shared/api.ts";
import { captureMail } from "./captured-mail.ts";
import { createFakeIdp, FAKE_CLIENTS } from "./fake-idp.ts";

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
const FOR_EVERY_ROUTE = new Set(["bad_request", "invalid_origin", "payload_too_large", "service_unavailable"]);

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
