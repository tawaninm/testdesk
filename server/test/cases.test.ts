// AC3: create, edit, soft-delete; search by title and tag; a repeated title is flagged, not refused.
// Concurrency case 2 from docs/test-plan.md section 3: keys TC-n stay unique with no gaps.
import { describe, expect, it } from "vitest";
import { newCase, newProject, ok, signup, type S } from "./helpers.ts";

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

  it("20 cases created at once get TC-1 to TC-20 with no repeats or gaps", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const made = await Promise.all(Array.from({ length: 20 }, (_, i) => newCase(client, p.id, { title: `Case ${i}` })));
    const keys = made.map((c) => c["key"]).sort();
    expect(keys).toEqual(Array.from({ length: 20 }, (_, i) => `TC-${i + 1}`).sort());
  });
});
