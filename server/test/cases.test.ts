// AC3: create, edit, soft-delete; search by title and tag; a repeated title is flagged, not refused.
// Concurrency case 2 from docs/test-plan.md section 3: keys TC-n stay unique with no gaps.
import { describe, expect, it } from "vitest";
import { expectError, newCase, newProject, ok, signup, type S } from "./helpers.ts";

type Page = { items: S["TestCase"][]; total: number; page: number; pageSize: number };

describe("test cases", () => {
  it("creates TC-1 with every field echoed back", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const tc = await newCase(client, p.id, { preconditions: "Logged in as a buyer", tags: ["checkout", "smoke"] });
    expect(tc).toMatchObject({
      key: "TC-1",
      title: "Pay with a saved card",
      preconditions: "Logged in as a buyer",
      priority: "high",
      tags: ["checkout", "smoke"],
      duplicateTitle: false,
    });
    expect(tc.steps).toEqual([{ action: "Open the cart and press Pay", expected: "The card form opens" }]);
  });

  it("a second case with the same title is created and flagged", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    await newCase(client, p.id);
    const twin = await newCase(client, p.id);
    expect(twin).toMatchObject({ key: "TC-2", duplicateTitle: true });
  });

  it("edits a case", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const tc = await newCase(client, p.id);
    const edited = ok<S["TestCase"]>(
      await client.patch(`/projects/${p.id}/cases/${tc.id}`, { title: "Pay with a new card", priority: "critical" }),
      200,
    );
    expect(edited).toMatchObject({ id: tc.id, key: "TC-1", title: "Pay with a new card", priority: "critical" });
    expect(Date.parse(edited.updatedAt)).toBeGreaterThanOrEqual(Date.parse(tc.updatedAt));
  });

  it("a deleted case is gone from get and list", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const tc = await newCase(client, p.id);
    ok(await client.delete(`/projects/${p.id}/cases/${tc.id}`), 204);
    ok(await client.get(`/projects/${p.id}/cases/${tc.id}`), 404);
    expect(ok<Page>(await client.get(`/projects/${p.id}/cases`), 200).total).toBe(0);
  });

  it("searches by part of the title, ignoring case, and filters by tag", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const pay = await newCase(client, p.id, { title: "Pay with a saved card", tags: ["checkout"] });
    const login = await newCase(client, p.id, { title: "Log in with Google", tags: ["auth", "smoke"] });
    const byTitle = ok<Page>(await client.get(`/projects/${p.id}/cases?q=SAVED`), 200);
    expect(byTitle.items.map((c) => c.id)).toEqual([pay.id]);
    const byTag = ok<Page>(await client.get(`/projects/${p.id}/cases?tag=smoke`), 200);
    expect(byTag.items.map((c) => c.id)).toEqual([login.id]);
    const all = ok<Page>(await client.get(`/projects/${p.id}/cases`), 200);
    expect(all).toMatchObject({ total: 2, page: 1, pageSize: 50 });
    expect(all.items.map((c) => c.id)).toEqual([login.id, pay.id]); // newest first
  });

  it("finds a case by its id as well, and only that one", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const made: Record<string, unknown>[] = [];
    for (let i = 0; i < 11; i++) made.push(await newCase(client, p.id, { title: `Case ${i}` }));
    const mention = await newCase(client, p.id, { title: "Same as TC-1 with a new card" });
    const ids = async (q: string) => ok<Page>(await client.get(`/projects/${p.id}/cases?q=${encodeURIComponent(q)}`), 200).items.map((c) => c.id);
    expect(await ids("TC-1")).toEqual([mention.id, made[0]!["id"]]); // not TC-10, TC-11 or TC-12
    expect(await ids(" tc-10 ")).toEqual([made[9]!["id"]]);
    expect(await ids("TC-99999999999999999999")).toEqual([]);
    expect((await client.get(`/projects/${p.id}/cases/export?q=tc-10`)).text).toContain("Case 9");
  });

  it("20 cases created at once get TC-1 to TC-20 with no repeats or gaps", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const made = await Promise.all(Array.from({ length: 20 }, (_, i) => newCase(client, p.id, { title: `Case ${i}` })));
    const keys = made.map((c) => c["key"]).sort();
    expect(keys).toEqual(Array.from({ length: 20 }, (_, i) => `TC-${i + 1}`).sort());
  });
});

// Added for C4: paging and query validation (A06 pageSize), cases are reached only through their
// own project (A01 inside one account), malformed ids, and the duplicateTitle rule.
describe("paging", () => {
  async function five() {
    const { client } = await signup();
    const p = await newProject(client);
    const made: S["TestCase"][] = [];
    for (let i = 1; i <= 5; i++) made.push(await newCase(client, p.id, { title: `Case ${i}` }));
    return { client, p, newest: made.reverse().map((c) => c.id) };
  }

  it("pages through cases newest first with total, page and pageSize", async () => {
    const { client, p, newest } = await five();
    const one = ok<Page>(await client.get(`/projects/${p.id}/cases?pageSize=2`), 200);
    const three = ok<Page>(await client.get(`/projects/${p.id}/cases?pageSize=2&page=3`), 200);
    expect(one).toMatchObject({ total: 5, page: 1, pageSize: 2 });
    expect(one.items.map((c) => c.id)).toEqual(newest.slice(0, 2));
    expect(three.items.map((c) => c.id)).toEqual(newest.slice(4));
  });

  it("a page past the end is empty, with the real total", async () => {
    const { client, p } = await five();
    expect(ok<Page>(await client.get(`/projects/${p.id}/cases?page=9`), 200)).toMatchObject({ items: [], total: 5, page: 9 });
  });

  it("q and tag together must both match, and total counts only matches", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const both = await newCase(client, p.id, { title: "Pay by card", tags: ["smoke"] });
    await newCase(client, p.id, { title: "Pay by cash", tags: ["regression"] });
    await newCase(client, p.id, { title: "Log out", tags: ["smoke"] });
    const res = ok<Page>(await client.get(`/projects/${p.id}/cases?q=pay&tag=smoke`), 200);
    expect([res.total, res.items.map((c) => c.id)]).toEqual([1, [both.id]]);
  });

  it.each([
    ["pageSize=101", "pageSize"],
    ["pageSize=0", "pageSize"],
    ["pageSize=abc", "pageSize"],
    ["page=0", "page"],
    ["page=1.5", "page"],
    [`q=${"x".repeat(201)}`, "q"],
    [`tag=${"x".repeat(51)}`, "tag"],
  ])("%s is 400 with the field named", async (query, field) => {
    const { client } = await signup();
    const p = await newProject(client);
    const err = expectError(await client.get(`/projects/${p.id}/cases?${query}`), 400, "validation_failed");
    expect(err.fields).toHaveProperty(field);
  });
});

describe("a case belongs to one project", () => {
  it("a case of my other project is 404 through this project's path, for get, edit and delete", async () => {
    const { client } = await signup();
    const a = await newProject(client, "A");
    const b = await newProject(client, "B");
    const tcB = await newCase(client, b.id);
    expectError(await client.get(`/projects/${a.id}/cases/${tcB.id}`), 404, "not_found");
    expectError(await client.patch(`/projects/${a.id}/cases/${tcB.id}`, { title: "moved?" }), 404, "not_found");
    expectError(await client.delete(`/projects/${a.id}/cases/${tcB.id}`), 404, "not_found");
    expect(ok<S["TestCase"]>(await client.get(`/projects/${b.id}/cases/${tcB.id}`), 200).title).toBe(tcB.title);
  });

  it("each project counts its own keys from TC-1", async () => {
    const { client } = await signup();
    const a = await newProject(client, "A");
    const b = await newProject(client, "B");
    await newCase(client, a.id);
    expect((await newCase(client, b.id)).key).toBe("TC-1");
  });

  it("a malformed case id is 404, not 500", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    expectError(await client.get(`/projects/${p.id}/cases/not-a-uuid`), 404, "not_found");
    expectError(await client.patch(`/projects/${p.id}/cases/not-a-uuid`, { title: "x" }), 404, "not_found");
  });
});

describe("edit and delete details", () => {
  it("an edit keeps the key and the fields it did not send", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const tc = await newCase(client, p.id, { tags: ["checkout"] });
    const edited = ok<S["TestCase"]>(await client.patch(`/projects/${p.id}/cases/${tc.id}`, { priority: "low" }), 200);
    expect(edited).toEqual({ ...tc, priority: "low", updatedAt: edited.updatedAt });
  });

  it("an empty edit is 400", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const tc = await newCase(client, p.id);
    expectError(await client.patch(`/projects/${p.id}/cases/${tc.id}`, {}), 400, "validation_failed");
  });

  it("a deleted case cannot be edited or deleted again, and its key is not reused", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const tc = await newCase(client, p.id);
    ok(await client.delete(`/projects/${p.id}/cases/${tc.id}`), 204);
    expectError(await client.patch(`/projects/${p.id}/cases/${tc.id}`, { title: "back" }), 404, "not_found");
    expectError(await client.delete(`/projects/${p.id}/cases/${tc.id}`), 404, "not_found");
    expect((await newCase(client, p.id)).key).toBe("TC-2");
  });

  it("a deleted case does not make a title a duplicate", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const first = await newCase(client, p.id);
    ok(await client.delete(`/projects/${p.id}/cases/${first.id}`), 204);
    expect((await newCase(client, p.id)).duplicateTitle).toBe(false);
  });

  it("duplicateTitle is shown on both cases that share a title, in get and list", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const first = await newCase(client, p.id);
    await newCase(client, p.id);
    expect(ok<S["TestCase"]>(await client.get(`/projects/${p.id}/cases/${first.id}`), 200).duplicateTitle).toBe(true);
    expect(ok<Page>(await client.get(`/projects/${p.id}/cases`), 200).items.every((c) => c.duplicateTitle)).toBe(true);
  });
});
