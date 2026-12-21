// AC4: start a run from chosen cases, later case edits do not change the run, record results,
// close the run (twice gives the same run), and a closed run refuses results with 409.
// Concurrency case 1 from docs/test-plan.md section 3: two saves with the same version, one wins.
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { expectError, newCase, newProject, newRun, ok, pool, setResult, signup, type S } from "./helpers.ts";

async function runOfTwo() {
  const { client, user } = await signup("Runner");
  const p = await newProject(client);
  const pay = await newCase(client, p.id, { title: "Pay with a saved card" });
  const refund = await newCase(client, p.id, { title: "Refund an order", priority: "medium" });
  const run = await newRun(client, p.id, [pay.id, refund.id]);
  return { client, user, p, pay, refund, run };
}

describe("test runs", () => {
  it("copies each chosen case into the run as untested", async () => {
    const { run, pay } = await runOfTwo();
    expect(run).toMatchObject({
      status: "open",
      type: "regression",
      closedAt: null,
      passRate: null,
      counts: { untested: 2, pass: 0, fail: 0, blocked: 0, skipped: 0 },
    });
    expect(run.cases).toHaveLength(2);
    expect(run.cases[0]).toMatchObject({ caseId: pay.id, title: pay.title, steps: pay.steps, result: "untested", version: 0, note: "" });
  });

  it("editing the case after the run started leaves the run's copy alone", async () => {
    const { client, p, pay, run } = await runOfTwo();
    ok(await client.patch(`/projects/${p.id}/cases/${pay.id}`, { title: "Pay with Apple Pay" }), 200);
    const again = ok<S["RunDetail"]>(await client.get(`/projects/${p.id}/runs/${run.id}`), 200);
    expect(again.cases.find((c) => c.caseId === pay.id)!.title).toBe("Pay with a saved card");
  });

  it("records a result, bumps the version and updates counts and pass rate", async () => {
    const { client, user, p, run } = await runOfTwo();
    const saved = await setResult(client, p.id, run, 0, "pass");
    expect(saved).toMatchObject({ result: "pass", version: 1, updatedBy: user.displayName });
    await setResult(client, p.id, run, 1, "fail");
    const after = ok<S["RunDetail"]>(await client.get(`/projects/${p.id}/runs/${run.id}`), 200);
    expect(after.counts).toEqual({ untested: 0, pass: 1, fail: 1, blocked: 0, skipped: 0 });
    expect(after.passRate).toBe(0.5);
  });

  it("a stale version gets 409 with the current run case and changes nothing", async () => {
    const { client, p, run } = await runOfTwo();
    await setResult(client, p.id, run, 0, "pass");
    const rc = run.cases[0]!;
    const res = await client.patch(`/projects/${p.id}/runs/${run.id}/cases/${rc.id}`, { result: "fail", version: 0 });
    const body = ok<S["Error"] & { current: S["RunCase"] }>(res, 409);
    expect(body.current).toMatchObject({ id: rc.id, result: "pass", version: 1 });
  });

  it("two saves with the same version at once: one 200, one 409", async () => {
    const { client, p, run } = await runOfTwo();
    const rc = run.cases[0]!;
    const path = `/projects/${p.id}/runs/${run.id}/cases/${rc.id}`;
    const [a, b] = await Promise.all([
      client.patch(path, { result: "pass", version: 0 }),
      client.patch(path, { result: "fail", version: 0 }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });

  it("closing is final and closing twice returns the same run", async () => {
    const { client, p, run } = await runOfTwo();
    const closed = ok<S["RunDetail"]>(await client.post(`/projects/${p.id}/runs/${run.id}/close`), 200);
    expect(closed.status).toBe("closed");
    expect(closed.closedAt).not.toBeNull();
    const twice = ok<S["RunDetail"]>(await client.post(`/projects/${p.id}/runs/${run.id}/close`), 200);
    expect(twice.closedAt).toBe(closed.closedAt);
    const rc = run.cases[0]!;
    const late = await client.patch(`/projects/${p.id}/runs/${run.id}/cases/${rc.id}`, { result: "pass", version: 0 });
    ok(late, 409);
  });

  it("lists runs newest first with counts", async () => {
    const { client, p, pay, run } = await runOfTwo();
    const second = await newRun(client, p.id, [pay.id], "Smoke after hotfix");
    const page = ok<{ items: S["RunSummary"][]; total: number }>(await client.get(`/projects/${p.id}/runs`), 200);
    expect(page.total).toBe(2);
    expect(page.items.map((r) => r.id)).toEqual([second.id, run.id]);
  });
});

// Added for C5: limits (A06: at most 500 cases), case ids must be live cases of this project and
// nothing is half-made, scoping of runs and run cases (A01), order, members, the two 409 codes,
// closing twice at once (idempotency), and the pass rate divisor.
type RunPage = { items: S["RunSummary"][]; total: number; page: number; pageSize: number };

/** n live cases inserted with SQL, so the 500-case test does not need 500 API calls. */
async function bulkCases(projectId: string, userId: string, n: number): Promise<string[]> {
  const res = await pool.query<{ id: string }>(
    `insert into test_cases (project_id, case_no, title, steps, expected_result, priority, created_by, updated_by)
     select $1, 1000 + g, 'Bulk ' || g, '[{"action":"a","expected":"b"}]'::jsonb, 'ok', 'low', $2, $2
     from generate_series(1, $3) g returning id`,
    [projectId, userId, n],
  );
  return res.rows.map((r) => r.id);
}

describe("creating a run", () => {
  it("takes 500 cases, and 501 is 400", async () => {
    const { client, user } = await signup();
    const p = await newProject(client);
    const ids = await bulkCases(p.id, user.id, 501);
    const big = await newRun(client, p.id, ids.slice(0, 500));
    expect([big.cases.length, big.counts.untested]).toEqual([500, 500]);
    const err = expectError(await client.post(`/projects/${p.id}/runs`, { name: "Too big", type: "smoke", caseIds: ids }), 400, "validation_failed");
    expect(err.fields).toHaveProperty("caseIds");
  });

  it("keeps the order of caseIds", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const a = await newCase(client, p.id, { title: "A" });
    const b = await newCase(client, p.id, { title: "B" });
    const c = await newCase(client, p.id, { title: "C" });
    const run = await newRun(client, p.id, [c.id, a.id, b.id]);
    expect(run.cases.map((rc) => rc.title)).toEqual(["C", "A", "B"]);
    const again = ok<S["RunDetail"]>(await client.get(`/projects/${p.id}/runs/${run.id}`), 200);
    expect(again.cases.map((rc) => rc.title)).toEqual(["C", "A", "B"]);
  });

  it("starts with createdBy, untested cases with no updatedBy, and copies every field", async () => {
    const { client, user } = await signup("Ploy");
    const p = await newProject(client);
    const tc = await newCase(client, p.id, { preconditions: "Signed in", priority: "critical" });
    const run = await newRun(client, p.id, [tc.id]);
    expect(run.createdBy).toBe(user.displayName);
    expect(run.cases[0]).toMatchObject({
      caseId: tc.id, title: tc.title, preconditions: "Signed in", steps: tc.steps,
      expectedResult: tc.expectedResult, priority: "critical", result: "untested", updatedBy: null,
    });
  });

  it.each([
    ["a case of another project", "other"],
    ["a deleted case", "deleted"],
    ["an id that is no case", "random"],
  ])("%s in caseIds is 400 with fields.caseIds, and no run is made", async (_why, kind) => {
    const { client } = await signup();
    const p = await newProject(client);
    const good = await newCase(client, p.id);
    let bad: string = randomUUID();
    if (kind === "other") bad = (await newCase(client, (await newProject(client, "Other")).id)).id;
    if (kind === "deleted") {
      bad = (await newCase(client, p.id, { title: "Gone" })).id;
      ok(await client.delete(`/projects/${p.id}/cases/${bad}`), 204);
    }
    const err = expectError(await client.post(`/projects/${p.id}/runs`, { name: "R", type: "smoke", caseIds: [good.id, bad] }), 400, "validation_failed");
    expect(err.fields).toHaveProperty("caseIds");
    expect(ok<RunPage>(await client.get(`/projects/${p.id}/runs`), 200).total).toBe(0);
  });

  it("a case deleted after the run started stays in the run", async () => {
    const { client, p, pay, run } = await runOfTwo();
    ok(await client.delete(`/projects/${p.id}/cases/${pay.id}`), 204);
    const again = ok<S["RunDetail"]>(await client.get(`/projects/${p.id}/runs/${run.id}`), 200);
    expect(again.cases.map((rc) => rc.title)).toContain("Pay with a saved card");
  });
});

describe("a run belongs to one project", () => {
  it("a run of my other project is 404 through this project's path", async () => {
    const { client, run } = await runOfTwo();
    const other = await newProject(client, "Other");
    const rc = run.cases[0]!;
    expectError(await client.get(`/projects/${other.id}/runs/${run.id}`), 404, "not_found");
    expectError(await client.patch(`/projects/${other.id}/runs/${run.id}/cases/${rc.id}`, { result: "pass", version: 0 }), 404, "not_found");
    expectError(await client.post(`/projects/${other.id}/runs/${run.id}/close`), 404, "not_found");
  });

  it("a run case of another run is 404 through this run's path", async () => {
    const { client, p, pay, run } = await runOfTwo();
    const second = await newRun(client, p.id, [pay.id], "Second");
    const foreign = second.cases[0]!;
    expectError(await client.patch(`/projects/${p.id}/runs/${run.id}/cases/${foreign.id}`, { result: "pass", version: 0 }), 404, "not_found");
    expect(ok<S["RunDetail"]>(await client.get(`/projects/${p.id}/runs/${second.id}`), 200).cases[0]!.result).toBe("untested");
  });

  it("malformed run and run case ids are 404, not 500", async () => {
    const { client, p, run } = await runOfTwo();
    expectError(await client.get(`/projects/${p.id}/runs/not-a-uuid`), 404, "not_found");
    expectError(await client.post(`/projects/${p.id}/runs/not-a-uuid/close`), 404, "not_found");
    expectError(await client.patch(`/projects/${p.id}/runs/${run.id}/cases/not-a-uuid`, { result: "pass", version: 0 }), 404, "not_found");
  });
});

describe("recording results", () => {
  it("a member (not owner) can record a result and is named as updatedBy, with the note kept", async () => {
    const { client, p, run } = await runOfTwo();
    const member = await signup("Mint");
    ok(await client.post(`/projects/${p.id}/members`, { email: member.email }), 201);
    const rc = run.cases[0]!;
    const saved = ok<S["RunCase"]>(
      await member.client.patch(`/projects/${p.id}/runs/${run.id}/cases/${rc.id}`, { result: "blocked", note: "Payment sandbox is down", version: 0 }),
      200,
    );
    expect(saved).toMatchObject({ result: "blocked", note: "Payment sandbox is down", updatedBy: "Mint", version: 1 });
  });

  it("a stale version is 409 version_conflict; a closed run is 409 run_closed with no change", async () => {
    const { client, p, run } = await runOfTwo();
    await setResult(client, p.id, run, 0, "pass");
    const rc = run.cases[0]!;
    expectError(await client.patch(`/projects/${p.id}/runs/${run.id}/cases/${rc.id}`, { result: "fail", version: 0 }), 409, "version_conflict");
    ok(await client.post(`/projects/${p.id}/runs/${run.id}/close`), 200);
    expectError(await client.patch(`/projects/${p.id}/runs/${run.id}/cases/${rc.id}`, { result: "fail", version: 1 }), 409, "run_closed");
    const after = ok<S["RunDetail"]>(await client.get(`/projects/${p.id}/runs/${run.id}`), 200);
    expect(after.cases[0]).toMatchObject({ result: "pass", version: 1 });
  });

  it("pass rate counts blocked in the divisor and leaves out skipped and untested", async () => {
    const { client, user } = await signup();
    const p = await newProject(client);
    const ids = await bulkCases(p.id, user.id, 4);
    let run = await newRun(client, p.id, ids);
    await setResult(client, p.id, run, 0, "pass");
    await setResult(client, p.id, run, 1, "blocked");
    await setResult(client, p.id, run, 2, "skipped");
    run = ok<S["RunDetail"]>(await client.get(`/projects/${p.id}/runs/${run.id}`), 200);
    expect(run.counts).toEqual({ untested: 1, pass: 1, fail: 0, blocked: 1, skipped: 1 });
    expect(run.passRate).toBe(0.5);
  });

  it("all skipped or untested gives passRate null, not NaN", async () => {
    const { client, p, run } = await runOfTwo();
    await setResult(client, p.id, run, 0, "skipped");
    expect(ok<S["RunDetail"]>(await client.get(`/projects/${p.id}/runs/${run.id}`), 200).passRate).toBeNull();
  });
});

describe("closing and listing", () => {
  it("two closes at once both answer 200 with the same closedAt", async () => {
    const { client, p, run } = await runOfTwo();
    const [a, b] = await Promise.all([
      client.post(`/projects/${p.id}/runs/${run.id}/close`),
      client.post(`/projects/${p.id}/runs/${run.id}/close`),
    ]);
    const [ra, rb] = [ok<S["RunDetail"]>(a, 200), ok<S["RunDetail"]>(b, 200)];
    expect(ra.closedAt).not.toBeNull();
    expect(ra.closedAt).toBe(rb.closedAt);
  });

  it("the list pages, and each summary has counts and passRate but no cases", async () => {
    const { client, p, pay, run } = await runOfTwo();
    await setResult(client, p.id, run, 0, "pass");
    const second = await newRun(client, p.id, [pay.id], "Second");
    const one = ok<RunPage>(await client.get(`/projects/${p.id}/runs?pageSize=1`), 200);
    expect(one).toMatchObject({ total: 2, page: 1, pageSize: 1 });
    expect(one.items.map((r) => r.id)).toEqual([second.id]);
    const two = ok<RunPage>(await client.get(`/projects/${p.id}/runs?pageSize=1&page=2`), 200);
    expect(two.items[0]).toMatchObject({ id: run.id, passRate: 1, counts: { pass: 1, untested: 1 } });
    expect(two.items[0]).not.toHaveProperty("cases");
    expectError(await client.get(`/projects/${p.id}/runs?pageSize=101`), 400, "validation_failed");
  });
});
