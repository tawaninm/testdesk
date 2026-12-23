// AC5: a bug from a failed run case; the same Idempotency-Key twice (one after the other, or at once)
// gives one bug; a run case that did not fail gives 409. Also the status flow through /transition.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { bugInput, expectError, newCase, newProject, newRun, ok, setResult, signup, type S } from "./helpers.ts";

type Page = { items: S["Bug"][]; total: number };

async function failedCase() {
  const { client } = await signup("Bug reporter");
  const p = await newProject(client);
  const tc = await newCase(client, p.id);
  const other = await newCase(client, p.id, { title: "Refund an order" });
  const run = await newRun(client, p.id, [tc.id, other.id]);
  const failed = await setResult(client, p.id, run, 0, "fail");
  const passed = await setResult(client, p.id, run, 1, "pass");
  const create = (body: S["BugInput"], key: string = randomUUID()) => client.post(`/projects/${p.id}/bugs`, body, { "Idempotency-Key": key });
  return { client, p, tc, run, failed, passed, create };
}

describe("bugs", () => {
  it("creates BUG-1 from a failed run case, linked both ways", async () => {
    const { client, p, tc, run, failed, create } = await failedCase();
    const bug = ok<S["Bug"]>(await create(bugInput({ runCaseId: failed.id })), 201);
    expect(bug).toMatchObject({
      key: "BUG-1",
      status: "open",
      severity: "major",
      runCaseId: failed.id,
      runId: run.id,
      caseTitle: tc.title,
      createdBy: "Bug reporter",
      allowedTransitions: ["in_progress"],
    });
    const detail = ok<S["RunDetail"]>(await client.get(`/projects/${p.id}/runs/${run.id}`), 200);
    expect(detail.cases.find((c) => c.id === failed.id)!.bugs).toEqual([{ id: bug.id, key: "BUG-1" }]);
  });

  it("the same Idempotency-Key twice returns the first bug with 200 and stores one row", async () => {
    const { client, p, failed, create } = await failedCase();
    const key = randomUUID();
    const first = ok<S["Bug"]>(await create(bugInput({ runCaseId: failed.id }), key), 201);
    const again = ok<S["Bug"]>(await create(bugInput({ runCaseId: failed.id, title: "Typed twice" }), key), 200);
    expect(again.id).toBe(first.id);
    expect(again.title).toBe(first.title);
    expect(ok<Page>(await client.get(`/projects/${p.id}/bugs`), 200).total).toBe(1);
  });

  it("the same Idempotency-Key sent twice at once still makes one bug", async () => {
    const { client, p, failed, create } = await failedCase();
    const key = randomUUID();
    const [a, b] = await Promise.all([create(bugInput({ runCaseId: failed.id }), key), create(bugInput({ runCaseId: failed.id }), key)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.id).toBe(b.body.id);
    expect(ok<Page>(await client.get(`/projects/${p.id}/bugs`), 200).total).toBe(1);
  });

  it("a run case that did not fail gets 409", async () => {
    const { passed, create } = await failedCase();
    ok(await create(bugInput({ runCaseId: passed.id })), 409);
  });

  it("a bug without a run case is allowed; caseTitle is null", async () => {
    const { create } = await failedCase();
    const bug = ok<S["Bug"]>(await create(bugInput()), 201);
    expect(bug).toMatchObject({ runCaseId: null, caseTitle: null });
  });

  it("no Idempotency-Key gets 400", async () => {
    const { client, p } = await failedCase();
    ok(await client.post(`/projects/${p.id}/bugs`, bugInput()), 400);
  });

  it("moves along the flow and refuses a skipped step with 409, changing nothing", async () => {
    const { client, p, create } = await failedCase();
    const bug = ok<S["Bug"]>(await create(bugInput()), 201);
    const path = `/projects/${p.id}/bugs/${bug.id}`;
    ok(await client.post(`${path}/transition`, { to: "closed" }), 409);
    expect(ok<S["Bug"]>(await client.get(path), 200).status).toBe("open");
    const moved = ok<S["Bug"]>(await client.post(`${path}/transition`, { to: "in_progress" }), 200);
    expect(moved).toMatchObject({ status: "in_progress", allowedTransitions: ["fixed", "open", "reopened"] });
  });

  it("status cannot be changed through PATCH", async () => {
    const { client, p, create } = await failedCase();
    const bug = ok<S["Bug"]>(await create(bugInput()), 201);
    ok(await client.patch(`/projects/${p.id}/bugs/${bug.id}`, { status: "closed" }), 400);
  });
});

// Added for C6: BUG-n keys under parallel creates, Idempotency-Key rules, runCaseId must be a run case
// of this project, filing from a closed run, concurrency case 3 (two transitions at once from fixed),
// scoping (A01), edit and soft delete, list filters, and bugs on run cases.
describe("keys and idempotency", () => {
  it("10 bugs created at once get BUG-1 to BUG-10 with no repeats or gaps", async () => {
    const { create } = await failedCase();
    const made = await Promise.all(Array.from({ length: 10 }, (_, i) => create(bugInput({ title: `Bug ${i}` }))));
    const keys = made.map((r) => ok<S["Bug"]>(r, 201)["key"]).sort();
    expect(keys).toEqual(Array.from({ length: 10 }, (_, i) => `BUG-${i + 1}`).sort());
  });

  it("each project counts its own keys from BUG-1", async () => {
    const { client, create } = await failedCase();
    await create(bugInput());
    const other = await newProject(client, "Other");
    const bug = ok<S["Bug"]>(await client.post(`/projects/${other.id}/bugs`, bugInput(), { "Idempotency-Key": randomUUID() }), 201);
    expect(bug).toMatchObject({ key: "BUG-1" });
  });

  it("an Idempotency-Key that is not a uuid is 400", async () => {
    const { create } = await failedCase();
    expectError(await create(bugInput(), "not-a-uuid"), 400, "validation_failed");
  });

  it("the same Idempotency-Key in another project makes a separate bug there", async () => {
    const { client, create } = await failedCase();
    const idem = randomUUID();
    const first = ok<S["Bug"]>(await create(bugInput(), idem), 201);
    const other = await newProject(client, "Other");
    const second = ok<S["Bug"]>(await client.post(`/projects/${other.id}/bugs`, bugInput(), { "Idempotency-Key": idem }), 201);
    expect(second.id).not.toBe(first.id);
  });

  it("a replay does not use up a number: the next bug is BUG-2", async () => {
    const { create } = await failedCase();
    const idem = randomUUID();
    ok(await create(bugInput(), idem), 201);
    ok(await create(bugInput(), idem), 200);
    expect(ok<S["Bug"]>(await create(bugInput()), 201)).toMatchObject({ key: "BUG-2" });
  });
});

describe("runCaseId", () => {
  it("a run case of another project is 400 with fields.runCaseId, and no bug is made", async () => {
    const mine = await failedCase();
    const theirs = await failedCase();
    const err = expectError(await mine.create(bugInput({ runCaseId: theirs.failed.id })), 400, "validation_failed");
    expect(err.fields).toHaveProperty("runCaseId");
    expect(ok<Page>(await mine.client.get(`/projects/${mine.p.id}/bugs`), 200).total).toBe(0);
  });

  it("an id that is no run case is 400", async () => {
    const { create } = await failedCase();
    expectError(await create(bugInput({ runCaseId: randomUUID() })), 400, "validation_failed");
  });

  it("a failed case in a closed run can still get a bug", async () => {
    const { client, p, run, failed, create } = await failedCase();
    ok(await client.post(`/projects/${p.id}/runs/${run.id}/close`), 200);
    expect(ok<S["Bug"]>(await create(bugInput({ runCaseId: failed.id })), 201).runCaseId).toBe(failed.id);
  });

  it("the 409 for a case that did not fail has code not_failed", async () => {
    const { passed, create } = await failedCase();
    expectError(await create(bugInput({ runCaseId: passed.id })), 409, "not_failed");
  });

  it("bugs lists every live bug of a run case and is [] for a case with none", async () => {
    const { client, p, run, failed, passed, create } = await failedCase();
    const a = ok<S["Bug"]>(await create(bugInput({ runCaseId: failed.id })), 201);
    const b = ok<S["Bug"]>(await create(bugInput({ runCaseId: failed.id, title: "Second symptom" })), 201);
    const c = ok<S["Bug"]>(await create(bugInput({ runCaseId: failed.id, title: "Deleted later" })), 201);
    ok(await client.delete(`/projects/${p.id}/bugs/${c.id}`), 204);
    const detail = ok<S["RunDetail"]>(await client.get(`/projects/${p.id}/runs/${run.id}`), 200);
    expect(detail.cases.find((x) => x.id === failed.id)!.bugs).toEqual([{ id: a.id, key: "BUG-1" }, { id: b.id, key: "BUG-2" }]);
    expect(detail.cases.find((x) => x.id === passed.id)!.bugs).toEqual([]);
  });
});

describe("transitions", () => {
  async function bugAt(status: "in_progress" | "fixed" | "verified") {
    const ctx = await failedCase();
    const bug = ok<S["Bug"]>(await ctx.create(bugInput()), 201);
    const path = `/projects/${ctx.p.id}/bugs/${bug.id}`;
    const steps = { in_progress: ["in_progress"], fixed: ["in_progress", "fixed"], verified: ["in_progress", "fixed", "verified"] }[status];
    for (const to of steps) ok(await ctx.client.post(`${path}/transition`, { to }), 200);
    return { ...ctx, bug, path };
  }

  it("fixed allows verified, reopened and one step back; reopened goes on to in_progress", async () => {
    const { client, path } = await bugAt("fixed");
    expect([...ok<S["Bug"]>(await client.get(path), 200).allowedTransitions].sort()).toEqual(["in_progress", "reopened", "verified"]);
    ok(await client.post(`${path}/transition`, { to: "reopened" }), 200);
    expect(ok<S["Bug"]>(await client.post(`${path}/transition`, { to: "in_progress" }), 200).status).toBe("in_progress");
  });

  it("goes back step by step from closed to open, and a closed bug can be reopened", async () => {
    const { client, path } = await bugAt("verified");
    ok(await client.post(`${path}/transition`, { to: "closed" }), 200);
    expectError(await client.post(`${path}/transition`, { to: "open" }), 409, "invalid_transition");
    for (const to of ["verified", "fixed", "in_progress", "open"]) {
      expect(ok<S["Bug"]>(await client.post(`${path}/transition`, { to }), 200).status).toBe(to);
    }
    for (const to of ["in_progress", "fixed", "verified", "closed", "reopened"]) ok(await client.post(`${path}/transition`, { to }), 200);
  });

  it("with `from`, a move is refused when a colleague moved the bug first, also when it would be allowed now", async () => {
    const { client, path } = await bugAt("verified");
    ok(await client.post(`${path}/transition`, { from: "verified", to: "reopened" }), 200);
    expectError(await client.post(`${path}/transition`, { from: "verified", to: "fixed" }), 409, "invalid_transition"); // reopened -> fixed is a move
    expect(ok<S["Bug"]>(await client.get(path), 200).status).toBe("reopened");
    expectError(await client.post(`${path}/transition`, { from: "nowhere", to: "fixed" }), 400, "validation_failed");
  });

  it("moving to the status it already has is 409 invalid_transition", async () => {
    const { client, path } = await bugAt("in_progress");
    expectError(await client.post(`${path}/transition`, { to: "in_progress" }), 409, "invalid_transition");
  });

  it("two moves at once from fixed: one 200, one 409, and the bug ends in the winner's status", async () => {
    const { client, path } = await bugAt("fixed");
    const [a, b] = await Promise.all([
      client.post(`${path}/transition`, { to: "verified" }),
      client.post(`${path}/transition`, { to: "in_progress" }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const winner = (a.status === 200 ? a : b).body as S["Bug"];
    expect(ok<S["Bug"]>(await client.get(path), 200).status).toBe(winner.status);
  });

  it("a member (not owner) can move a bug", async () => {
    const { client, p, bug } = await bugAt("in_progress");
    const member = await signup("Mint");
    ok(await client.post(`/projects/${p.id}/members`, { email: member.email }), 201);
    expect(ok<S["Bug"]>(await member.client.post(`/projects/${p.id}/bugs/${bug.id}/transition`, { to: "fixed" }), 200).status).toBe("fixed");
  });
});

describe("edit, delete and scoping", () => {
  it("an edit changes only the fields sent and keeps the key and status", async () => {
    const { client, p, create } = await failedCase();
    const bug = ok<S["Bug"]>(await create(bugInput()), 201);
    const edited = ok<S["Bug"]>(await client.patch(`/projects/${p.id}/bugs/${bug.id}`, { severity: "blocker" }), 200);
    expect(edited).toEqual({ ...bug, severity: "blocker", updatedAt: edited.updatedAt });
    expect(Date.parse(edited.updatedAt)).toBeGreaterThanOrEqual(Date.parse(bug.updatedAt));
    expectError(await client.patch(`/projects/${p.id}/bugs/${bug.id}`, {}), 400, "validation_failed");
  });

  it("a deleted bug is 404 for get, patch, delete and transition, and gone from the list", async () => {
    const { client, p, create } = await failedCase();
    const bug = ok<S["Bug"]>(await create(bugInput()), 201);
    const path = `/projects/${p.id}/bugs/${bug.id}`;
    ok(await client.delete(path), 204);
    expectError(await client.get(path), 404, "not_found");
    expectError(await client.patch(path, { title: "back" }), 404, "not_found");
    expectError(await client.delete(path), 404, "not_found");
    expectError(await client.post(`${path}/transition`, { to: "in_progress" }), 404, "not_found");
    expect(ok<Page>(await client.get(`/projects/${p.id}/bugs`), 200).total).toBe(0);
  });

  it("a bug of my other project is 404 through this project's path; a malformed id is 404", async () => {
    const { client, create } = await failedCase();
    const bug = ok<S["Bug"]>(await create(bugInput()), 201);
    const other = await newProject(client, "Other");
    expectError(await client.get(`/projects/${other.id}/bugs/${bug.id}`), 404, "not_found");
    expectError(await client.patch(`/projects/${other.id}/bugs/${bug.id}`, { title: "x" }), 404, "not_found");
    expectError(await client.post(`/projects/${other.id}/bugs/${bug.id}/transition`, { to: "in_progress" }), 404, "not_found");
    expectError(await client.get(`/projects/${other.id}/bugs/not-a-uuid`), 404, "not_found");
  });
});

describe("listing bugs", () => {
  it("filters by status and severity together, newest first, with paging", async () => {
    const { client, p, create } = await failedCase();
    const a = ok<S["Bug"]>(await create(bugInput({ title: "A", severity: "critical" })), 201);
    const b = ok<S["Bug"]>(await create(bugInput({ title: "B", severity: "critical" })), 201);
    await create(bugInput({ title: "C", severity: "minor" }));
    ok(await client.post(`/projects/${p.id}/bugs/${a.id}/transition`, { to: "in_progress" }), 200);
    const ids = async (q: string) => ok<Page>(await client.get(`/projects/${p.id}/bugs?${q}`), 200).items.map((x) => x.id);
    expect(await ids("severity=critical")).toEqual([b.id, a.id]);
    expect(await ids("severity=critical&status=open")).toEqual([b.id]);
    expect(await ids("severity=critical&pageSize=1&page=2")).toEqual([a.id]);
  });

  // The dashboard counts these three statuses as open and links here: the list has to show the same bugs.
  it("status=not_fixed lists exactly the bugs the dashboard counts as open", async () => {
    const { client, p, create } = await failedCase();
    const at = async (title: string, moves: S["BugStatus"][]) => {
      const bug = ok<S["Bug"]>(await create(bugInput({ title, severity: "critical" })), 201);
      for (const to of moves) ok(await client.post(`/projects/${p.id}/bugs/${bug.id}/transition`, { to }), 200);
    };
    await at("open", []);
    await at("in progress", ["in_progress"]);
    await at("reopened", ["in_progress", "fixed", "reopened"]);
    await at("fixed", ["in_progress", "fixed"]);
    await at("verified", ["in_progress", "fixed", "verified"]);
    await at("closed", ["in_progress", "fixed", "verified", "closed"]);
    const page = ok<Page>(await client.get(`/projects/${p.id}/bugs?status=not_fixed&severity=critical`), 200);
    expect(page.items.map((b) => b.title)).toEqual(["reopened", "in progress", "open"]);
    expect(page.total).toBe(ok<S["Dashboard"]>(await client.get(`/projects/${p.id}/dashboard`), 200).openBugsBySeverity.critical);
  });

  it("not_fixed is a filter, not a status a bug can move to", async () => {
    const { client, p, create } = await failedCase();
    const bug = ok<S["Bug"]>(await create(bugInput()), 201);
    ok(await client.post(`/projects/${p.id}/bugs/${bug.id}/transition`, { to: "not_fixed" }), 400);
  });

  it.each(["status=done", "severity=huge", "pageSize=101"])("%s is 400", async (q) => {
    const { client, p } = await failedCase();
    expectError(await client.get(`/projects/${p.id}/bugs?${q}`), 400, "validation_failed");
  });
});
