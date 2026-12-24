// A05 Injection, API part (docs/test-plan.md): SQL text in every text field and in `q`/`tag` is
// stored and returned as written and never changes a query; LIKE wildcards in `q` match themselves;
// HTML comes back as plain text in JSON (the Vue side shows it as text, checked in cypress/e2e/xss.cy.ts);
// a NUL character, which Postgres text cannot hold, is a 400 and never a 500.
import { describe, expect, it } from "vitest";
import { anon, caseInput, expectError, newCase, newProject, ok, PASSWORD, pool, signup, uniqueEmail, type S } from "./helpers.ts";

type Page = { items: S["TestCase"][]; total: number };

const PAYLOADS = [
  "' OR 1=1 --",
  "'); drop table users; --",
  "\"; select pg_sleep(5); --",
  "<img src=x onerror=alert(1)>",
  "$1 $2 ${title} \\ \\' \\\\",
  "ทดสอบภาษาไทย 🙂",
];

describe("text fields are stored as written", () => {
  it.each(PAYLOADS)("a case full of %s comes back unchanged", async (s) => {
    const { client } = await signup();
    const p = await newProject(client);
    const tc = await newCase(client, p.id, {
      title: s,
      preconditions: s,
      steps: [{ action: s, expected: s }],
      expectedResult: s,
      tags: [s.replaceAll(",", ";")],
    });
    const again = ok<S["TestCase"]>(await client.get(`/projects/${p.id}/cases/${tc.id}`), 200);
    expect(again).toMatchObject({
      title: s,
      preconditions: s,
      steps: [{ action: s, expected: s }],
      expectedResult: s,
      tags: [s.replaceAll(",", ";")],
    });
  });

  it("the same text in a project name, a description and a display name comes back unchanged", async () => {
    const s = PAYLOADS[1]!;
    const email = uniqueEmail();
    const user = ok<S["User"]>(await anon.post("/auth/signup", { email, password: PASSWORD, displayName: s }), 201);
    expect(user.displayName).toBe(s);
    const { client } = await signup();
    const p = ok<S["Project"]>(await client.post("/projects", { name: s, description: s }), 201);
    expect(p).toMatchObject({ name: s, description: s });
  });

  it("after all of that the users table is still there and login still works", async () => {
    const { email } = await signup();
    expect((await pool.query("select count(*)::int as n from users")).rows[0].n).toBeGreaterThan(0);
    ok(await anon.post("/auth/login", { email, password: PASSWORD }), 200);
  });

  it("an edit with SQL text is stored as written", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const tc = await newCase(client, p.id);
    const s = PAYLOADS[0]!;
    expect(ok<S["TestCase"]>(await client.patch(`/projects/${p.id}/cases/${tc.id}`, { title: s }), 200).title).toBe(s);
  });
});

describe("search does not run what it is given", () => {
  async function three() {
    const { client } = await signup();
    const p = await newProject(client);
    const pct = await newCase(client, p.id, { title: "100% done", tags: ["a%"] });
    const under = await newCase(client, p.id, { title: "snake_case name", tags: ["a_b"] });
    await newCase(client, p.id, { title: "plain title", tags: ["plain"] });
    return { client, p, pct, under };
  }
  const ids = async (c: Awaited<ReturnType<typeof three>>["client"], path: string) =>
    ok<Page>(await c.get(path), 200).items.map((x) => x.id);

  it.each(["' OR 1=1 --", "'); drop table users; --", "%' OR '1'='1"])("q = %s finds nothing", async (q) => {
    const { client, p } = await three();
    expect(await ids(client, `/projects/${p.id}/cases?q=${encodeURIComponent(q)}`)).toEqual([]);
  });

  it.each(["' OR 1=1 --", "plain' OR 'x'='x"])("tag = %s finds nothing", async (tag) => {
    const { client, p } = await three();
    expect(await ids(client, `/projects/${p.id}/cases?tag=${encodeURIComponent(tag)}`)).toEqual([]);
  });

  it("% and _ in q match only themselves, not any text", async () => {
    const { client, p, pct, under } = await three();
    expect(await ids(client, `/projects/${p.id}/cases?q=${encodeURIComponent("%")}`)).toEqual([pct.id]);
    expect(await ids(client, `/projects/${p.id}/cases?q=_`)).toEqual([under.id]);
  });

  it("a backslash in q matches a backslash", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    const slash = await newCase(client, p.id, { title: "C:\\temp path" });
    await newCase(client, p.id, { title: "C:temp path" });
    expect(await ids(client, `/projects/${p.id}/cases?q=${encodeURIComponent(":\\t")}`)).toEqual([slash.id]);
  });

  it("tag must match a whole tag, so a wildcard or a prefix finds nothing", async () => {
    const { client, p } = await three();
    expect(await ids(client, `/projects/${p.id}/cases?tag=${encodeURIComponent("%")}`)).toEqual([]);
    expect(await ids(client, `/projects/${p.id}/cases?tag=pla`)).toEqual([]);
  });
});

describe("a NUL character is refused, not a 500", () => {
  it("in a case title", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    expectError(await client.post(`/projects/${p.id}/cases`, caseInput({ title: "bad\u0000title" })), 400, "validation_failed");
  });

  it("in a step and in a tag", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    expectError(await client.post(`/projects/${p.id}/cases`, caseInput({ steps: [{ action: "a\u0000", expected: "" }] })), 400, "validation_failed");
    expectError(await client.post(`/projects/${p.id}/cases`, caseInput({ tags: ["t\u0000"] })), 400, "validation_failed");
  });

  it("in q", async () => {
    const { client } = await signup();
    const p = await newProject(client);
    expectError(await client.get(`/projects/${p.id}/cases?q=a%00b`), 400, "validation_failed");
    expectError(await client.get(`/projects/${p.id}/cases?toString=%00`), 400, "validation_failed"); // a name every object has
  });

  it("in a project name", async () => {
    const { client } = await signup();
    expectError(await client.post("/projects", { name: "x\u0000" }), 400, "validation_failed");
  });
});
