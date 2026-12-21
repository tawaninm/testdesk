// C8: dashboard (latest 5 runs with pass rate, open bugs by severity, last 10 activity rows) and the
// activity rows that C4-C6 writes now leave behind. A change that is refused (409) or replayed
// (Idempotency-Key, closing twice) writes no row; rows are scoped to their project (A01).
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { bugInput, expectError, newCase, newProject, newRun, ok, setResult, signup, type Client, type S } from "./helpers.ts";

type Dash = S["Dashboard"];
const dash = async (c: Client, projectId: string) => ok<Dash>(await c.get(`/projects/${projectId}/dashboard`), 200);
const fileBug = (c: Client, projectId: string, over: Partial<S["BugInput"]> = {}, idem: string = randomUUID()) =>
  c.post(`/projects/${projectId}/bugs`, bugInput(over), { "Idempotency-Key": idem });

describe("dashboard", () => {
  it("an empty project has no runs, zero open bugs and no activity", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    expect(await dash(client, p.id)).toEqual({
      recentRuns: [],
      openBugsBySeverity: { minor: 0, major: 0, critical: 0, blocker: 0 },
      activity: [],
    });
  });

  it("shows the latest 5 runs, newest first, each with counts and pass rate", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const tc = await newCase(client, p.id);
    const runs: S["RunDetail"][] = [];
    for (let i = 1; i <= 6; i++) runs.push(await newRun(client, p.id, [tc.id], `Run ${i}`));
    await setResult(client, p.id, runs[5]!, 0, "pass");
    const d = await dash(client, p.id);
    expect(d.recentRuns.map((r) => r.name)).toEqual(["Run 6", "Run 5", "Run 4", "Run 3", "Run 2"]);
    expect(d.recentRuns[0]).toMatchObject({ passRate: 1, counts: { pass: 1, untested: 0 } });
    expect(d.recentRuns[1]).toMatchObject({ passRate: null });
    expect(d.recentRuns[0]).not.toHaveProperty("cases");
  });

  it("counts open, in_progress and reopened bugs by severity; fixed, verified, closed and deleted are not open", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const mk = async (severity: S["Severity"], moves: S["BugStatus"][] = []) => {
      const bug = ok<S["Bug"]>(await fileBug(client, p.id, { severity }), 201);
      for (const to of moves) ok(await client.post(`/projects/${p.id}/bugs/${bug.id}/transition`, { to }), 200);
      return bug;
    };
    await mk("minor");
    await mk("major", ["in_progress"]);
    await mk("major", ["in_progress", "fixed", "reopened"]);
    await mk("critical", ["in_progress", "fixed"]);
    await mk("critical", ["in_progress", "fixed", "verified"]);
    await mk("blocker", ["in_progress", "fixed", "verified", "closed"]);
    const deleted = await mk("blocker");
    ok(await client.delete(`/projects/${p.id}/bugs/${deleted.id}`), 204);
    expect((await dash(client, p.id)).openBugsBySeverity).toEqual({ minor: 1, major: 2, critical: 0, blocker: 0 });
  });

  it("a member can read it; a stranger and a malformed project id get 404", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const member = await signup("Mint");
    ok(await client.post(`/projects/${p.id}/members`, { email: member.email }), 201);
    await dash(member.client, p.id);
    const stranger = await signup("Stranger");
    expectError(await stranger.client.get(`/projects/${p.id}/dashboard`), 404, "not_found");
    expectError(await client.get(`/projects/not-a-uuid/dashboard`), 404, "not_found");
  });
});

describe("activity", () => {
  it("each change writes one row with its kind, the actor's display name and a label naming the item", async () => {
    const { client } = await signup("Ploy");
    const p = await newProject(client);
    const tc = await newCase(client, p.id, { title: "Pay with a saved card" });
    ok(await client.patch(`/projects/${p.id}/cases/${tc.id}`, { priority: "critical" }), 200);
    const run = await newRun(client, p.id, [tc.id], "Release 1.2");
    const failed = await setResult(client, p.id, run, 0, "fail");
    const bug = ok<S["Bug"]>(await fileBug(client, p.id, { runCaseId: failed.id, title: "Pay button does nothing" }), 201);
    ok(await client.post(`/projects/${p.id}/bugs/${bug.id}/transition`, { to: "in_progress" }), 200);
    ok(await client.post(`/projects/${p.id}/runs/${run.id}/close`), 200);

    const { activity } = await dash(client, p.id);
    expect(activity.map((a) => a.kind)).toEqual(["run_closed", "bug_moved", "bug_created", "result_set", "case_edited"]);
    expect(activity.every((a) => a.actor === "Ploy")).toBe(true);
    const label = Object.fromEntries(activity.map((a) => [a.kind, a.label]));
    expect(label.case_edited).toContain(tc.key);
    expect(label.result_set).toContain(tc.key);
    expect(label.result_set).toContain("fail");
    expect(label.bug_created).toContain(bug.key);
    expect(label.bug_moved).toContain(bug.key);
    expect(label.bug_moved).toContain("in_progress");
    expect(label.run_closed).toContain("Release 1.2");
    for (const a of activity) expect(Number.isNaN(Date.parse(a.at))).toBe(false);
  });

  it("shows only the latest 10 rows, newest first", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const tc = await newCase(client, p.id);
    for (let i = 1; i <= 12; i++) ok(await client.patch(`/projects/${p.id}/cases/${tc.id}`, { title: `Title ${i}` }), 200);
    const { activity } = await dash(client, p.id);
    expect(activity).toHaveLength(10);
    expect(activity[0]!.label).toContain("Title 12");
    expect(activity[9]!.label).toContain("Title 3");
  });

  it("a refused change writes nothing: stale version, bad transition", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const tc = await newCase(client, p.id);
    const run = await newRun(client, p.id, [tc.id]);
    await setResult(client, p.id, run, 0, "pass");
    const rc = run.cases[0]!;
    const before = (await dash(client, p.id)).activity.length;
    ok(await client.patch(`/projects/${p.id}/runs/${run.id}/cases/${rc.id}`, { result: "fail", version: 0 }), 409);
    const bug = ok<S["Bug"]>(await fileBug(client, p.id), 201);
    ok(await client.post(`/projects/${p.id}/bugs/${bug.id}/transition`, { to: "closed" }), 409);
    expect((await dash(client, p.id)).activity.length).toBe(before + 1); // only bug_created
  });

  it("a replayed Idempotency-Key and a second close write no second row", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const tc = await newCase(client, p.id);
    const run = await newRun(client, p.id, [tc.id]);
    const idem = randomUUID();
    ok(await fileBug(client, p.id, {}, idem), 201);
    ok(await fileBug(client, p.id, {}, idem), 200);
    ok(await client.post(`/projects/${p.id}/runs/${run.id}/close`), 200);
    ok(await client.post(`/projects/${p.id}/runs/${run.id}/close`), 200);
    const kinds = (await dash(client, p.id)).activity.map((a) => a.kind);
    expect(kinds.filter((k) => k === "bug_created")).toHaveLength(1);
    expect(kinds.filter((k) => k === "run_closed")).toHaveLength(1);
  });

  it("two closes at once still write one run_closed row", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const tc = await newCase(client, p.id);
    const run = await newRun(client, p.id, [tc.id]);
    await Promise.all([client.post(`/projects/${p.id}/runs/${run.id}/close`), client.post(`/projects/${p.id}/runs/${run.id}/close`)]);
    expect((await dash(client, p.id)).activity.filter((a) => a.kind === "run_closed")).toHaveLength(1);
  });

  it("rows stay in their project: my other project's activity is not shown", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const other = await newProject(client, "Other");
    const tc = await newCase(client, other.id, { title: "Secret roadmap case" });
    ok(await client.patch(`/projects/${other.id}/cases/${tc.id}`, { priority: "low" }), 200);
    expect((await dash(client, p.id)).activity).toEqual([]);
  });

  it("the actor is the member who made the change, not the owner", async () => {
    const { client } = await signup("Owner");
    const p = await newProject(client);
    const member = await signup("Mint");
    ok(await client.post(`/projects/${p.id}/members`, { email: member.email }), 201);
    const tc = await newCase(client, p.id);
    ok(await member.client.patch(`/projects/${p.id}/cases/${tc.id}`, { priority: "low" }), 200);
    expect((await dash(client, p.id)).activity[0]).toMatchObject({ kind: "case_edited", actor: "Mint" });
  });

  it("a label keeps HTML and SQL text as written (the page escapes it)", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const tc = await newCase(client, p.id);
    const title = `<img src=x onerror=alert(1)> '); drop table activity; --`;
    ok(await client.patch(`/projects/${p.id}/cases/${tc.id}`, { title }), 200);
    expect((await dash(client, p.id)).activity[0]!.label).toContain(title);
  });
});
