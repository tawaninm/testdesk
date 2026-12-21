// C3 Projects and members (docs/test-plan.md A01, AC2 for the project routes; concurrency and the
// last-owner rule from AGENTS.md Precision 9). The "two accounts" part of authz.test.ts needs cases,
// runs and bugs (C4-C6), so the non-member 404 for the project routes is checked here as well.
// Runs and bugs are inserted with SQL, because their APIs come in later slices.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { expectError, newProject, ok, pool, signup, uniqueEmail, type S } from "./helpers.ts";

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

async function team() {
  const owner = await signup("Owner");
  const member = await signup("Member");
  const p = await newProject(owner.client);
  ok(await owner.client.post(`/projects/${p.id}/members`, { email: member.email }), 201);
  return { owner, member, p };
}

async function insertRun(projectId: string, userId: string, createdAt: string) {
  await pool.query(
    "insert into runs (project_id, name, type, created_by, created_at) values ($1, 'Run', 'smoke', $2, $3)",
    [projectId, userId, createdAt],
  );
}

let bugNo = 0;
async function insertBug(projectId: string, userId: string, status: string, deleted = false) {
  await pool.query(
    `insert into bugs (project_id, bug_no, title, steps_to_reproduce, expected, actual, severity, status,
                       idempotency_key, created_by, deleted_at)
     values ($1, $2, 'Bug', '1. step', 'works', 'broken', 'major', $3, $4, $5, $6)`,
    [projectId, ++bugNo, status, randomUUID(), userId, deleted ? new Date().toISOString() : null],
  );
}

describe("create a project", () => {
  it("returns the project with me as owner, an empty description and createdAt", async () => {
    const { client } = await signup();
    const p = ok<S["Project"]>(await client.post("/projects", { name: "Checkout" }), 201);
    expect(p).toEqual({ id: expect.any(String), name: "Checkout", description: "", myRole: "owner", createdAt: expect.stringMatching(ISO) });
  });

  it("the creator is the only member, as owner", async () => {
    const { client, user, email } = await signup("Ploy");
    const p = await newProject(client);
    const members = ok<S["Member"][]>(await client.get(`/projects/${p.id}/members`), 200);
    expect(members).toEqual([{ userId: user.id, email, displayName: "Ploy", role: "owner" }]);
  });

  it("keeps the description", async () => {
    const { client } = await signup();
    const p = ok<S["Project"]>(await client.post("/projects", { name: "Cart", description: "Web shop cart" }), 201);
    expect(ok<S["Project"]>(await client.get(`/projects/${p.id}`), 200).description).toBe("Web shop cart");
  });

  it.each([
    ["an empty name", { name: "" }],
    ["a name of 121 characters", { name: "x".repeat(121) }],
    ["a description of 1001 characters", { name: "Ok", description: "x".repeat(1001) }],
    ["an extra field", { name: "Ok", ownerId: randomUUID() }],
  ])("refuses %s with 400", async (_why, body) => {
    const { client } = await signup();
    expectError(await client.post("/projects", body), 400, "validation_failed");
  });
});

describe("list my projects", () => {
  it("a new project has openBugs 0 and lastRunAt null", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const list = ok<S["ProjectSummary"][]>(await client.get("/projects"), 200);
    expect(list).toEqual([{ ...p, openBugs: 0, lastRunAt: null }]);
  });

  it("shows projects I own and projects I was added to, newest first, with my role", async () => {
    const { owner, member, p } = await team();
    const own = await newProject(member.client, "Member's own");
    const list = ok<S["ProjectSummary"][]>(await member.client.get("/projects"), 200);
    expect(list.map((x) => [x.id, x.myRole])).toEqual([[own.id, "owner"], [p.id, "member"]]);
    expect(ok<S["ProjectSummary"][]>(await owner.client.get("/projects"), 200).map((x) => x.id)).toEqual([p.id]);
  });

  it("openBugs counts open, in_progress and reopened bugs that are not deleted", async () => {
    const { client, user } = await signup();
    const p = await newProject(client);
    for (const s of ["open", "in_progress", "reopened", "fixed", "verified", "closed"]) await insertBug(p.id, user.id, s);
    await insertBug(p.id, user.id, "open", true);
    const [summary] = ok<S["ProjectSummary"][]>(await client.get("/projects"), 200);
    expect(summary!.openBugs).toBe(3);
  });

  it("lastRunAt is the time of the newest run", async () => {
    const { client, user } = await signup();
    const p = await newProject(client);
    await insertRun(p.id, user.id, "2026-12-01T10:00:00Z");
    await insertRun(p.id, user.id, "2026-12-05T08:30:00Z");
    await insertRun(p.id, user.id, "2026-12-03T12:00:00Z");
    const [summary] = ok<S["ProjectSummary"][]>(await client.get("/projects"), 200);
    expect(Date.parse(summary!.lastRunAt!)).toBe(Date.parse("2026-12-05T08:30:00Z"));
  });

  it("counts belong to their own project", async () => {
    const { client, user } = await signup();
    const a = await newProject(client, "A");
    const b = await newProject(client, "B");
    await insertBug(a.id, user.id, "open");
    await insertBug(a.id, user.id, "open");
    await insertRun(a.id, user.id, "2026-12-05T08:30:00Z");
    const byId = Object.fromEntries(ok<S["ProjectSummary"][]>(await client.get("/projects"), 200).map((x) => [x.id, x]));
    expect([byId[a.id]!.openBugs, byId[b.id]!.openBugs, byId[b.id]!.lastRunAt]).toEqual([2, 0, null]);
  });
});

describe("get a project", () => {
  it("a member gets it with myRole member", async () => {
    const { member, p } = await team();
    expect(ok<S["Project"]>(await member.client.get(`/projects/${p.id}`), 200)).toEqual({ ...p, myRole: "member" });
  });

  it("a project that does not exist and a malformed id both get 404, not 500", async () => {
    const { client } = await signup();
    expectError(await client.get(`/projects/${randomUUID()}`), 404, "not_found");
    expectError(await client.get("/projects/not-a-uuid"), 404, "not_found");
    expectError(await client.get("/projects/not-a-uuid/members"), 404, "not_found");
  });

  it("a non-member gets 404 on the project and its members, the same as a missing project", async () => {
    const { p } = await team();
    const outsider = await signup();
    for (const res of [
      await outsider.client.get(`/projects/${p.id}`),
      await outsider.client.get(`/projects/${p.id}/members`),
      await outsider.client.post(`/projects/${p.id}/members`, { email: outsider.email }),
      await outsider.client.delete(`/projects/${p.id}`),
    ]) expectError(res, 404, "not_found");
  });
});

describe("delete a project", () => {
  it("the owner soft-deletes it: 204, then 404 for everyone and gone from lists, but the row stays", async () => {
    const { owner, member, p } = await team();
    ok(await owner.client.delete(`/projects/${p.id}`), 204);
    expectError(await owner.client.get(`/projects/${p.id}`), 404, "not_found");
    expectError(await member.client.get(`/projects/${p.id}/members`), 404, "not_found");
    expect(ok<S["ProjectSummary"][]>(await member.client.get("/projects"), 200)).toEqual([]);
    const row = await pool.query<{ deleted_at: Date | null }>("select deleted_at from projects where id = $1", [p.id]);
    expect(row.rows[0]?.deleted_at).toBeInstanceOf(Date);
  });

  it("deleting it again gets 404", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    ok(await client.delete(`/projects/${p.id}`), 204);
    expectError(await client.delete(`/projects/${p.id}`), 404, "not_found");
  });
});

describe("members", () => {
  it("the owner adds a registered user by email, ignoring case; the default role is member", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const other = await signup("Mint");
    const m = ok<S["Member"]>(await client.post(`/projects/${p.id}/members`, { email: other.email.toUpperCase() }), 201);
    expect(m).toEqual({ userId: other.user.id, email: other.email, displayName: "Mint", role: "member" });
  });

  it("the owner can add another owner", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const other = await signup();
    expect(ok<S["Member"]>(await client.post(`/projects/${p.id}/members`, { email: other.email, role: "owner" }), 201).role).toBe("owner");
    expect(ok<S["Project"]>(await other.client.get(`/projects/${p.id}`), 200).myRole).toBe("owner");
  });

  it("adding someone who is already a member gets 409", async () => {
    const { owner, member, p } = await team();
    expectError(await owner.client.post(`/projects/${p.id}/members`, { email: member.email }), 409);
  });

  it("adding an email with no account gets 404", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    expectError(await client.post(`/projects/${p.id}/members`, { email: uniqueEmail() }), 404, "not_found");
  });

  it("a member sees the member list with both people", async () => {
    const { owner, member, p } = await team();
    const list = ok<S["Member"][]>(await member.client.get(`/projects/${p.id}/members`), 200);
    expect(list.map((m) => [m.userId, m.role]).sort()).toEqual([[owner.user.id, "owner"], [member.user.id, "member"]].sort());
  });

  it("removing a user who is not a member gets 404", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const stranger = await signup();
    expectError(await client.delete(`/projects/${p.id}/members/${stranger.user.id}`), 404, "not_found");
  });

  it("with two owners one may remove the other; then the one left cannot remove themselves", async () => {
    const { client, user } = await signup();
    const p = await newProject(client);
    const second = await signup();
    ok(await client.post(`/projects/${p.id}/members`, { email: second.email, role: "owner" }), 201);
    ok(await client.delete(`/projects/${p.id}/members/${second.user.id}`), 204);
    expectError(await client.delete(`/projects/${p.id}/members/${user.id}`), 409);
  });

  it("two owners removing each other at once leave exactly one owner", async () => {
    const a = await signup();
    const p = await newProject(a.client);
    const b = await signup();
    ok(await a.client.post(`/projects/${p.id}/members`, { email: b.email, role: "owner" }), 201);
    const [ra, rb] = await Promise.all([
      a.client.delete(`/projects/${p.id}/members/${b.user.id}`),
      b.client.delete(`/projects/${p.id}/members/${a.user.id}`),
    ]);
    // The loser is either refused as the last owner (409) or is already not a member (404)
    const statuses = [ra.status, rb.status].sort();
    expect(statuses[0], `statuses: ${statuses}`).toBe(204);
    expect([404, 409], `statuses: ${statuses}`).toContain(statuses[1]);
    const owners = await pool.query("select 1 from members where project_id = $1 and role = 'owner'", [p.id]);
    expect(owners.rowCount).toBe(1);
  });
});
