// AC2: user B gets 404 on every operation under /projects/{projectId} of user A's project.
// The operation list is read from contract/openapi.yaml, so a new route is covered without editing this file.
// Also the A01 owner/member rules from docs/test-plan.md.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { anon, bugInput, newCase, newProject, newRun, ok, setResult, signup, type S } from "./helpers.ts";

const spec = parse(readFileSync("contract/openapi.yaml", "utf8")) as { paths: Record<string, Record<string, unknown>> };
const METHODS = ["get", "post", "patch", "delete"] as const;
const OPS = Object.entries(spec.paths)
  .filter(([path]) => path.startsWith("/projects/{projectId}"))
  .flatMap(([path, item]) => METHODS.filter((m) => m in item).map((m) => [m, path] as const));

// A's project with one of everything, built once and shared by the tests in this file
let world: Promise<{ ids: Record<string, string> }> | undefined;
function aWorld() {
  world ??= (async () => {
    const a = await signup("Owner A");
    const p = await newProject(a.client);
    const tc = await newCase(a.client, p.id);
    const run = await newRun(a.client, p.id, [tc.id]);
    const failed = await setResult(a.client, p.id, run, 0, "fail");
    const bug = ok<S["Bug"]>(
      await a.client.post(`/projects/${p.id}/bugs`, bugInput({ runCaseId: failed.id }), { "Idempotency-Key": crypto.randomUUID() }),
      201,
    );
    return { ids: { projectId: p.id, caseId: tc.id, runId: run.id, runCaseId: failed.id, bugId: bug.id, userId: a.user.id } };
  })();
  return world;
}

const fill = (path: string, ids: Record<string, string>) => path.replace(/\{(\w+)\}/g, (_, k: string) => ids[k] ?? k);

describe("two accounts", () => {
  it("the contract has the project operations this test expects", () => expect(OPS.length).toBeGreaterThanOrEqual(24));

  it.each(OPS)("B gets 404 on %s %s of A's project", async (method, path) => {
    const { ids } = await aWorld();
    const b = await signup("Outsider B");
    const body = method === "get" ? undefined : {};
    const res = await b.client.send(method, fill(path, ids), body, { "Idempotency-Key": crypto.randomUUID() });
    expect({ status: res.status, code: res.body?.error?.code }).toEqual({ status: 404, code: "not_found" });
  });

  it.each(OPS)("no session gets 401 on %s %s", async (method, path) => {
    const { ids } = await aWorld();
    const res = await anon.send(method, fill(path, ids), method === "get" ? undefined : {});
    expect({ status: res.status, code: res.body?.error?.code }).toMatchObject({ status: 401 });
  });

  it("B's own project list does not show A's project", async () => {
    const { ids } = await aWorld();
    const b = await signup();
    await newProject(b.client, "B's own");
    const mine = ok<S["ProjectSummary"][]>(await b.client.get("/projects"), 200);
    expect(mine.map((p) => p.id)).not.toContain(ids.projectId);
    expect(mine).toHaveLength(1);
  });
});

describe("owner and member", () => {
  async function team() {
    const owner = await signup("Owner");
    const member = await signup("Member");
    const p = await newProject(owner.client);
    ok(await owner.client.post(`/projects/${p.id}/members`, { email: member.email }), 201);
    return { owner, member, p };
  }

  it("a member can read the project but not delete it or change members", async () => {
    const { owner, member, p } = await team();
    expect(ok<S["Project"]>(await member.client.get(`/projects/${p.id}`), 200).myRole).toBe("member");
    ok(await member.client.delete(`/projects/${p.id}`), 403);
    const other = await signup();
    ok(await member.client.post(`/projects/${p.id}/members`, { email: other.email }), 403);
    ok(await member.client.delete(`/projects/${p.id}/members/${owner.user.id}`), 403);
  });

  it("the last owner cannot be removed", async () => {
    const { owner, p } = await team();
    ok(await owner.client.delete(`/projects/${p.id}/members/${owner.user.id}`), 409);
  });

  it("a removed member loses access at once", async () => {
    const { owner, member, p } = await team();
    ok(await owner.client.delete(`/projects/${p.id}/members/${member.user.id}`), 204);
    ok(await member.client.get(`/projects/${p.id}`), 404);
  });
});
