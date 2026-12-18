// AC5: a bug from a failed run case; the same Idempotency-Key twice (one after the other, or at once)
// gives one bug; a run case that did not fail gives 409. Also the status flow through /transition.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { bugInput, newCase, newProject, newRun, ok, setResult, signup, type S } from "./helpers.ts";

type Page = { items: S["Bug"][]; total: number };

async function failedCase() {
  const { client } = await signup("Bug reporter");
  const p = await newProject(client);
  const tc = await newCase(client, p.id);
  const other = await newCase(client, p.id, { title: "Refund an order" });
  const run = await newRun(client, p.id, [tc.id, other.id]);
  const failed = await setResult(client, p.id, run, 0, "fail");
  const passed = await setResult(client, p.id, run, 1, "pass");
  const create = (body: S["BugInput"], key = randomUUID()) => client.post(`/projects/${p.id}/bugs`, body, { "Idempotency-Key": key });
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
      caseTitle: tc.title,
      createdBy: "Bug reporter",
      allowedTransitions: ["in_progress"],
    });
    const detail = ok<S["RunDetail"]>(await client.get(`/projects/${p.id}/runs/${run.id}`), 200);
    expect(detail.cases.find((c) => c.id === failed.id)!.bugIds).toEqual([bug.id]);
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
    expect(moved).toMatchObject({ status: "in_progress", allowedTransitions: ["fixed"] });
  });

  it("status cannot be changed through PATCH", async () => {
    const { client, p, create } = await failedCase();
    const bug = ok<S["Bug"]>(await create(bugInput()), 201);
    ok(await client.patch(`/projects/${p.id}/bugs/${bug.id}`, { status: "closed" }), 400);
  });
});
