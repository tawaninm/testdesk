// AC11: API tokens of a project (rules T1-T6 in docs/requirements.md). A token is a key for a program: it opens one
// project, never its members, tokens or deletions, and stops at once when it is revoked.
import { readFileSync } from "node:fs";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { createApp } from "../src/app.ts";
import { anon, app, bugInput, caseInput, Client, expectError, newCase, newProject, newRun, ok, ORIGIN, pool, setResult, sha256, signup, type S } from "./helpers.ts";

type Method = "get" | "post" | "patch" | "delete";
const spec = parse(readFileSync("contract/openapi.yaml", "utf8")) as { paths: Record<string, Record<string, { security?: object[] }>> };
const OPS = Object.entries(spec.paths)
  .filter(([path]) => path.startsWith("/projects/{projectId}"))
  .flatMap(([path, item]) => (["get", "post", "patch", "delete"] as const).filter((m) => m in item).map((m) => ({ method: m, path, forTokens: !item[m]!.security })));
const FOR_TOKENS = OPS.filter((op) => op.forTokens);
const NEVER = OPS.filter((op) => !op.forTokens);

/** A program: only the token, no Origin and no cookie. */
function program(token: string, on = app) {
  const send = (method: Method, path: string, body?: object, headers: Record<string, string> = {}) => {
    let req = request(on)[method](`/api${path}`).set("Authorization", `Bearer ${token}`);
    for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
    return body === undefined ? req : req.send(body);
  };
  return { send, get: (path: string) => send("get", path) };
}

async function newToken(c: Client, projectId: string, scope: S["TokenScope"] = "write", name = "Claude Code") {
  return ok<S["NewApiToken"]>(await c.post(`/projects/${projectId}/tokens`, { name, scope }), 201);
}

async function owned() {
  const owner = await signup("Nok");
  const project = await newProject(owner.client);
  return { ...owner, project, tokens: `/projects/${project.id}/tokens`, cases: `/projects/${project.id}/cases` };
}

/** A project with one of everything, for tests that go through all operations. */
async function world() {
  const o = await owned();
  const tc = await newCase(o.client, o.project.id);
  const run = await newRun(o.client, o.project.id, [tc.id]);
  const failed = await setResult(o.client, o.project.id, run, 0, "fail");
  const bug = ok<S["Bug"]>(await o.client.post(`/projects/${o.project.id}/bugs`, bugInput({ runCaseId: failed.id }), { "Idempotency-Key": crypto.randomUUID() }), 201);
  const spare = await newToken(o.client, o.project.id, "read", "spare");
  const ids: Record<string, string> = { projectId: o.project.id, caseId: tc.id, runId: run.id, runCaseId: failed.id, bugId: bug.id, userId: o.user.id, tokenId: spare.id };
  return { ...o, fill: (path: string) => path.replace(/\{(\w+)\}/g, (_, k: string) => ids[k] ?? k) };
}

describe("the owner's list of tokens", () => {
  it("the value is shown once, and the database holds only its sha256", async () => {
    const { client, project, tokens, user } = await owned();
    const made = await newToken(client, project.id, "read", "CI");
    expect(made.token).toMatch(/^td_[A-Za-z0-9_-]{43}$/);
    expect(made).toMatchObject({ name: "CI", scope: "read", prefix: made.token.slice(0, 9), createdBy: "Nok", lastUsedAt: null });
    const { rows } = await pool.query("select t.*, t::text as everything from api_tokens t where id = $1", [made.id]);
    expect(rows[0]).toMatchObject({ project_id: project.id, created_by: user.id, token_hash: sha256(made.token) });
    expect(rows[0].everything).not.toContain(made.token.slice(9));
    const list = await client.get(tokens);
    expect(ok<S["ApiToken"][]>(list, 200).map((shown) => ({ ...shown, token: made.token }))).toEqual([made]);
    expect(list.text).not.toContain(made.token);
  });

  it("newest first, and two tokens may have the same name", async () => {
    const { client, project, tokens } = await owned();
    const first = await newToken(client, project.id);
    const second = await newToken(client, project.id);
    expect(second.token).not.toBe(first.token);
    expect(ok<S["ApiToken"][]>(await client.get(tokens), 200).map((t) => t.id)).toEqual([second.id, first.id]);
  });

  it.each([
    ["no name", { scope: "read" }],
    ["an empty name", { name: "", scope: "read" }],
    ["a name over 80 characters", { name: "x".repeat(81), scope: "read" }],
    ["no scope", { name: "CI" }],
    ["a scope that does not exist", { name: "CI", scope: "admin" }],
    ["a field that is not asked for", { name: "CI", scope: "read", projectId: crypto.randomUUID() }],
  ])("%s is refused", async (_what, body) => {
    const { client, tokens } = await owned();
    expectError(await client.post(tokens, body), 400, "validation_failed");
    expect(ok<unknown[]>(await client.get(tokens), 200)).toEqual([]);
  });

  it("a member who is not an owner sees, makes and revokes none", async () => {
    const { client, project, tokens } = await owned();
    const made = await newToken(client, project.id);
    const member = await signup("Mint");
    ok(await client.post(`/projects/${project.id}/members`, { email: member.email }), 201);
    expectError(await member.client.get(tokens), 403, "forbidden");
    expectError(await member.client.post(tokens, { name: "mine", scope: "write" }), 403, "forbidden");
    expectError(await member.client.delete(`${tokens}/${made.id}`), 403, "forbidden");
    ok(await program(made.token).get(`/projects/${project.id}`), 200);
  });

  it("revoking works at once, takes the token off the list, and a second time is a 404", async () => {
    const { client, project, tokens, cases } = await owned();
    const made = await newToken(client, project.id);
    const other = await newToken(client, project.id);
    ok(await program(made.token).get(cases), 200);
    ok(await client.delete(`${tokens}/${made.id}`), 204);
    expectError(await program(made.token).get(cases), 401, "unauthenticated");
    expect(ok<S["ApiToken"][]>(await client.get(tokens), 200).map((t) => t.id)).toEqual([other.id]);
    expectError(await client.delete(`${tokens}/${made.id}`), 404, "not_found");
    ok(await program(other.token).get(cases), 200);
  });

  it("a token is revoked only through its own project", async () => {
    const a = await owned();
    const b = await owned();
    const made = await newToken(a.client, a.project.id);
    expectError(await b.client.delete(`${b.tokens}/${made.id}`), 404, "not_found");
    expectError(await a.client.delete(`${a.tokens}/not-a-uuid`), 404, "not_found");
    ok(await program(made.token).get(a.cases), 200);
  });
});

describe("what a token opens", () => {
  it("the contract has operations for tokens and operations without them", () => {
    expect(FOR_TOKENS.length).toBeGreaterThanOrEqual(17);
    expect(NEVER.map((op) => `${op.method} ${op.path.slice("/projects/{projectId}".length)}`).sort()).toEqual([
      "delete ", "delete /bugs/{bugId}", "delete /cases/{caseId}", "delete /members/{userId}", "delete /tokens/{tokenId}",
      "get /members", "get /tokens", "post /members", "post /tokens",
    ]);
  });

  it("a write token runs a test and reports the bug, in the name of its owner", async () => {
    const { client, project, tokens, user } = await owned();
    const made = await newToken(client, project.id);
    const p = program(made.token);
    const at = `/projects/${project.id}`;
    const tc = ok<S["TestCase"]>(await p.send("post", `${at}/cases`, caseInput()), 201);
    ok(await p.send("patch", `${at}/cases/${tc.id}`, { title: "Pay twice" }), 200);
    const run = ok<S["RunDetail"]>(await p.send("post", `${at}/runs`, { name: "Nightly", type: "smoke", caseIds: [tc.id] }), 201);
    const rc = run.cases[0]!;
    ok(await p.send("patch", `${at}/runs/${run.id}/cases/${rc.id}`, { result: "fail", version: rc.version }), 200);
    const key = { "Idempotency-Key": crypto.randomUUID() };
    const bug = ok<S["Bug"]>(await p.send("post", `${at}/bugs`, bugInput({ runCaseId: rc.id }), key), 201);
    expect(ok<S["Bug"]>(await p.send("post", `${at}/bugs`, bugInput({ runCaseId: rc.id }), key), 200).id).toBe(bug.id);
    const { rows } = await pool.query("select distinct created_by from bugs where project_id = $1", [project.id]);
    expect(rows).toEqual([{ created_by: user.id }]);
    const [listed] = ok<S["ApiToken"][]>(await client.get(tokens), 200);
    expect(Math.abs(Date.now() - Date.parse(listed!.lastUsedAt ?? ""))).toBeLessThan(60_000);
  });

  it("a read token reads everything a token may read, and every write is a 403", async () => {
    const w = await world();
    const p = program((await newToken(w.client, w.project.id, "read")).token);
    for (const { method, path } of FOR_TOKENS) {
      const res = await p.send(method, w.fill(path), method === "get" ? undefined : {});
      if (method === "get") ok(res, 200);
      else expectError(res, 403, "token_read_only");
    }
  });

  it("members, tokens and every deletion are closed to a write token too, and nothing is gone", async () => {
    const w = await world();
    const p = program((await newToken(w.client, w.project.id)).token);
    for (const { method, path } of NEVER) {
      expectError(await p.send(method, w.fill(path), method === "get" ? undefined : {}), 403, "token_not_allowed");
    }
    for (const { path } of FOR_TOKENS.filter((op) => op.method === "get")) ok(await w.client.get(w.fill(path)), 200);
    expect(ok<unknown[]>(await w.client.get(w.tokens), 200)).toHaveLength(2);
  });

  it("another project is a 404, also when the same person owns it", async () => {
    const w = await world();
    const elsewhere = await newProject(w.client, "Other");
    const p = program((await newToken(w.client, elsewhere.id)).token);
    for (const { method, path } of OPS) {
      expectError(await p.send(method, w.fill(path), method === "get" ? undefined : {}), 404, "not_found");
    }
  });

  it("the list of projects holds only its own, and it makes no new ones", async () => {
    const { client, project } = await owned();
    await newProject(client, "Other");
    const p = program((await newToken(client, project.id)).token);
    expect(ok<S["ProjectSummary"][]>(await p.get("/projects"), 200).map((x) => x.id)).toEqual([project.id]);
    expectError(await p.send("post", "/projects", { name: "Mine" }), 403, "token_not_allowed");
    expect(ok<unknown[]>(await client.get("/projects"), 200)).toHaveLength(2);
  });

  it("the account behind it stays closed: a token is no login", async () => {
    const { client, project } = await owned();
    const p = program((await newToken(client, project.id)).token);
    expect((await p.get("/auth/me")).status).toBe(401);
    for (const path of ["/auth/logout", "/auth/verify-email", "/auth/verify-email/resend", "/auth/login", "/auth/signup"]) {
      expectError(await p.send("post", path, {}), 403, "invalid_origin");
    }
    for (const path of ["/auth/logout", "/auth/verify-email/resend"]) {
      expectError(await p.send("post", path, {}, { Origin: ORIGIN }), 401, "unauthenticated");
    }
    ok(await client.get("/auth/me"), 200);
  });
});

describe("a request with a token", () => {
  it("together with a session cookie is refused, so no page can borrow one for the other", async () => {
    const { client, project, cases } = await owned();
    const made = await newToken(client, project.id);
    const both = { Authorization: `Bearer ${made.token}` };
    expectError(await client.send("get", cases, undefined, both), 400, "two_credentials");
    expectError(await client.post(cases, caseInput(), both), 400, "two_credentials");
    expectError(await client.post(cases, caseInput(), { ...both, Origin: "http://evil.test" }), 400, "two_credentials");
    expectError(await client.post(cases, caseInput(), { Authorization: "Bearer made-up", Origin: "http://evil.test" }), 400, "two_credentials");
    expect(ok<S["TestCase"][] | { items: unknown[] }>(await client.get(cases), 200)).toMatchObject({ items: [] });
  });

  it("a session cookie alone still needs the right Origin", async () => {
    const { client, cases } = await owned();
    expectError(await client.post(cases, caseInput(), { Origin: "http://evil.test" }), 403, "invalid_origin");
    expectError(await client.post(cases, caseInput(), { Origin: "http://evil.test", Authorization: "Basic abc" }), 403, "invalid_origin");
  });

  it.each(["Bearer", "Bearer ", "Bearer td_", `Bearer td_${"A".repeat(43)}`, `Bearer td_${"A".repeat(5000)}`, "Bearer ' or 1=1 --", "Token td_x"])(
    "%s opens nothing", async (header) => {
      const { cases } = await owned();
      const res = await anon.send("get", cases, undefined, { Authorization: header });
      expectError(res, 401, "unauthenticated");
    });

  it("the scheme may be written in small letters, as HTTP allows", async () => {
    const { client, project, cases } = await owned();
    const made = await newToken(client, project.id);
    ok(await anon.send("get", cases, undefined, { Authorization: `bearer ${made.token}` }), 200);
    expectError(await anon.send("get", cases, undefined, { Authorization: `Bearer ${made.token.toLowerCase()}` }), 401);
  });

  it("stops when its owner leaves the project, or the project is deleted", async () => {
    const { client, project, cases, user } = await owned();
    const second = await signup("Mint");
    ok(await client.post(`/projects/${project.id}/members`, { email: second.email, role: "owner" }), 201);
    const made = await newToken(client, project.id);
    const hers = await newToken(second.client, project.id);
    ok(await second.client.delete(`/projects/${project.id}/members/${user.id}`), 204);
    expectError(await program(made.token).get(cases), 401, "unauthenticated");
    expectError(await program(made.token).get("/projects"), 401, "unauthenticated");
    ok(await program(hers.token).get(cases), 200);
    ok(await second.client.delete(`/projects/${project.id}`), 204);
    expectError(await program(hers.token).get(cases), 401, "unauthenticated");
  });

  it("works for an owner only: it stops when that person becomes a member", async () => {
    const { client, project, cases, user } = await owned();
    const made = await newToken(client, project.id);
    await pool.query("update members set role = 'member' where project_id = $1 and user_id = $2", [project.id, user.id]);
    expectError(await program(made.token).get(cases), 401, "unauthenticated");
  });

  // Between the check who is asking and the moment the token is saved, something else can finish
  describe("is not made any more when, while it was asked for,", () => {
    async function askWhile(client: Client, projectId: string, event: () => Promise<unknown>) {
      let done = false;
      const meanwhile = new Proxy(pool, {
        get(target, name) {
          if (name !== "query") return Reflect.get(target, name, target) as unknown;
          return async (...args: Parameters<typeof pool.query>) => {
            const found = await target.query(...args) as unknown;
            if (!done && /\bmembers\b/i.test(String(args[0]))) { done = true; await event(); }
            return found;
          };
        },
      });
      const res = await request(createApp({ pool: meanwhile, origin: ORIGIN }))
        .post(`/api/projects/${projectId}/tokens`).set("Origin", ORIGIN).set("Cookie", `sid=${client.sid}`).send({ name: "Late", scope: "write" });
      expect(done).toBe(true);
      expect((await pool.query("select from api_tokens where project_id = $1", [projectId])).rowCount).toBe(0);
      return res;
    }

    it("the session ended, as when the real owner of the email takes the account over (R3)", async () => {
      const { client, project, user } = await owned();
      const res = await askWhile(client, project.id, () => pool.query("delete from sessions where user_id = $1", [user.id]));
      expectError(res, 401, "unauthenticated");
    });

    it("its owner was removed from the project", async () => {
      const { client, project, user } = await owned();
      const second = await signup("Mint");
      ok(await client.post(`/projects/${project.id}/members`, { email: second.email, role: "owner" }), 201);
      expectError(await askWhile(client, project.id, () => second.client.delete(`/projects/${project.id}/members/${user.id}`)), 404);
    });

    it("the project was deleted", async () => {
      const { client, project } = await owned();
      expectError(await askWhile(client, project.id, () => client.delete(`/projects/${project.id}`)), 404);
    });
  });

  it("does not come back to life when its owner is added to the project again", async () => {
    const { client, project, cases, user, email, tokens } = await owned();
    const second = await signup("Mint");
    ok(await client.post(`/projects/${project.id}/members`, { email: second.email, role: "owner" }), 201);
    const made = await newToken(client, project.id);
    ok(await second.client.delete(`/projects/${project.id}/members/${user.id}`), 204);
    expect(ok<S["ApiToken"][]>(await second.client.get(tokens), 200)).toEqual([]);
    ok(await second.client.post(`/projects/${project.id}/members`, { email, role: "owner" }), 201);
    expectError(await program(made.token).get(cases), 401, "unauthenticated");
  });

  it("120 a minute for each token, counted also when they come at once", async () => {
    const { client, project, cases } = await owned();
    const made = await newToken(client, project.id);
    const other = await newToken(client, project.id);
    await pool.query("update api_tokens set window_count = 110, window_started_at = now() where id = $1", [made.id]);
    const answers = await Promise.all(Array.from({ length: 20 }, () => program(made.token).get(cases)));
    expect(answers.filter((r) => r.status === 200)).toHaveLength(10);
    const refused = answers.find((r) => r.status !== 200)!;
    expectError(refused, 429, "token_rate_limited");
    expect(Number(refused.headers["retry-after"])).toBeGreaterThan(0);
    expect(Number(refused.headers["retry-after"])).toBeLessThanOrEqual(60);
    ok(await program(other.token).get(cases), 200);
    await pool.query("update api_tokens set window_started_at = now() - interval '61 seconds' where id = $1", [made.id]);
    ok(await program(made.token).get(cases), 200);
  });
});

it("the log says who made and revoked which token, and never holds a token", async () => {
  const lines: string[] = [];
  const logged = createApp({ pool, origin: ORIGIN, log: (line) => lines.push(line) });
  const { client, project, tokens, user } = await owned();
  const as = (method: "post" | "delete", path: string) => request(logged)[method](`/api${path}`).set("Origin", ORIGIN).set("Cookie", `sid=${client.sid}`);
  const made = ok<S["NewApiToken"]>(await as("post", tokens).send({ name: "CI", scope: "write" }), 201);
  ok(await program(made.token, logged).get(`/projects/${project.id}`), 200);
  ok(await as("delete", `${tokens}/${made.id}`), 204);
  expectError(await program(made.token, logged).get(`/projects/${project.id}`), 401);
  const about = { prefix: made.prefix, projectId: project.id, userId: user.id, at: expect.stringMatching(/^\d{4}-/) };
  expect(lines.map((l) => JSON.parse(l) as object)).toEqual([
    { event: "token_created", scope: "write", ...about },
    { event: "token_revoked", scope: "write", ...about },
  ]);
  expect(lines.join("\n")).not.toContain(made.token.slice(9));
});
