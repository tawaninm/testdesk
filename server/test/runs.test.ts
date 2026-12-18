// AC4: start a run from chosen cases, later case edits do not change the run, record results,
// close the run (twice gives the same run), and a closed run refuses results with 409.
// Concurrency case 1 from docs/test-plan.md section 3: two saves with the same version, one wins.
import { describe, expect, it } from "vitest";
import { newCase, newProject, newRun, ok, setResult, signup, type S } from "./helpers.ts";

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
