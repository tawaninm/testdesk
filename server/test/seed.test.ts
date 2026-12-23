// The sample data of the demo: what a visitor finds, and that seeding again restores it and nothing else.
import { beforeAll, describe, expect, it } from "vitest";
import { DEMO_PASSWORD, DEMO_USERS } from "../../shared/demo.ts";
import { seedDemo } from "../demo/seed.ts";
import { anon, caseInput, Client, expectError, newCase, newProject, ok, pool, sidFrom, signup, type S } from "./helpers.ts";

const [NOK, MINT] = DEMO_USERS;
const DAY = 24 * 60 * 60 * 1000;
const age = (iso: string) => (Date.now() - Date.parse(iso)) / DAY;

async function login(email: string, password: string = DEMO_PASSWORD) {
  const res = await anon.post("/auth/login", { email, password });
  ok<S["User"]>(res, 200);
  return new Client(sidFrom(res));
}
const projects = async (c: Client) => ok<S["ProjectSummary"][]>(await c.get("/projects"), 200);
const list = async <T>(c: Client, path: string) => ok<{ items: T[]; total: number }>(await c.get(`${path}?pageSize=100`), 200).items;

/** What a visitor sees of a project, without the ids and times that differ between two seeds. */
async function content(c: Client, p: S["ProjectSummary"]) {
  const cases = await list<S["TestCase"]>(c, `/projects/${p.id}/cases`);
  const runs = await list<S["RunSummary"]>(c, `/projects/${p.id}/runs`);
  const bugs = await list<S["Bug"]>(c, `/projects/${p.id}/bugs`);
  const members = ok<S["Member"][]>(await c.get(`/projects/${p.id}/members`), 200);
  return {
    id: p.id, name: p.name, role: p.myRole,
    cases: cases.map(({ key, title }) => `${key} ${title}`).sort(),
    runs: runs.map(({ name, status, counts }) => ({ name, status, counts })),
    bugs: bugs.map(({ key, title, status }) => `${key} ${title} ${status}`).sort(),
    members: members.map((m) => `${m.email} ${m.role}`).sort(),
  };
}
async function everything(c: Client) {
  const all = [];
  for (const p of await projects(c)) all.push(await content(c, p));
  return all.sort((a, b) => a.id.localeCompare(b.id));
}

describe("the demo", () => {
  let nok: Client;
  let mint: Client;
  let shop: S["ProjectSummary"];

  beforeAll(async () => {
    await seedDemo(pool);
    nok = await login(NOK.email);
    mint = await login(MINT.email);
    shop = (await projects(nok)).find((p) => p.myRole === "owner")!;
  });

  it("gives both accounts one project of their own and one of the other, on lines of different colours", async () => {
    for (const c of [nok, mint]) expect((await projects(c)).map((p) => p.myRole).sort()).toEqual(["member", "owner"]);
    const colours = (await projects(nok)).map((p) => Number.parseInt(p.id.slice(-6), 16) % 6); // projectLine() in web/src/line
    expect(new Set(colours).size).toBe(2);
  });

  it("has a dashboard worth looking at: five rates, bugs of several severities, both people at work", async () => {
    const d = ok<S["Dashboard"]>(await nok.get(`/projects/${shop.id}/dashboard`), 200);
    expect(d.recentRuns).toHaveLength(5);
    expect(new Set(d.recentRuns.map((r) => r.passRate)).size).toBeGreaterThanOrEqual(4);
    expect(Object.values(d.openBugsBySeverity).filter((n) => n > 0).length).toBeGreaterThanOrEqual(3);
    expect(d.activity).toHaveLength(10);
    expect(new Set(d.activity.map((a) => a.actor))).toEqual(new Set([NOK.displayName, MINT.displayName]));
    expect(new Set(d.activity.map((a) => a.kind)).size).toBeGreaterThanOrEqual(3);
  });

  it("has a run to go on with: open, some results in, some cases left", async () => {
    const [latest, ...older] = await list<S["RunSummary"]>(nok, `/projects/${shop.id}/runs`);
    expect(latest!.status).toBe("open");
    expect(latest!.counts.untested).toBeGreaterThanOrEqual(3);
    expect(latest!.counts.fail).toBeGreaterThanOrEqual(1);
    for (const run of older) expect([run.status, run.counts.untested]).toEqual(["closed", 0]);
  });

  it("happened over some weeks, in order, and never in the future", async () => {
    const runs = (await list<S["RunSummary"]>(nok, `/projects/${shop.id}/runs`)).map((r) => age(r.createdAt));
    expect(runs[0]).toBeLessThan(2);
    expect(runs.at(-1)).toBeGreaterThan(14);
    expect(runs).toEqual([...runs].sort((a, b) => a - b));
    const { rows } = await pool.query<{ n: number }>(
      `select count(*)::int as n from (
         select created_at as at from runs union all select closed_at from runs union all select updated_at from run_cases
         union all select created_at from bugs union all select updated_at from bugs union all select updated_at from test_cases
         union all select at from activity) t where at > now()`);
    expect(rows[0]!.n).toBe(0);
    const { rows: wrong } = await pool.query("select name from runs where closed_at < created_at");
    expect(wrong).toEqual([]);
  });

  it("links bugs to the failed result they came from, in several states of the flow", async () => {
    const bugs = await list<S["Bug"]>(nok, `/projects/${shop.id}/bugs`);
    expect(bugs.filter((b) => b.caseTitle !== null).length).toBeGreaterThanOrEqual(4);
    expect(new Set(bugs.map((b) => b.status)).size).toBeGreaterThanOrEqual(4);
  });

  // The seed calls the services, which trust their input: the routes check it. So send the texts through the routes once.
  it("holds only what the API itself accepts", async () => {
    const { client } = await signup();
    const copy = await newProject(client, "Copy");
    for (const p of await projects(nok)) {
      for (const c of await list<S["TestCase"]>(nok, `/projects/${p.id}/cases`)) {
        const { title, preconditions, steps, expectedResult, priority, tags } = c;
        ok(await client.post(`/projects/${copy.id}/cases`, { title, preconditions, steps, expectedResult, priority, tags }), 201);
      }
      for (const b of await list<S["Bug"]>(nok, `/projects/${p.id}/bugs`)) {
        const { title, stepsToReproduce, expected, actual, severity } = b;
        ok(await client.post(`/projects/${copy.id}/bugs`, { title, stepsToReproduce, expected, actual, severity },
          { "Idempotency-Key": crypto.randomUUID() }), 201);
      }
    }
  });
});

describe("seeding again", () => {
  it("restores what visitors changed, under the same addresses", async () => {
    await seedDemo(pool);
    const nok = await login(NOK.email);
    const before = await everything(nok);
    const own = before.find((p) => p.role === "owner")!;

    const stranger = await signup("Visitor");
    await newCase(nok, own.id, { title: "Rude words" });
    const [first] = await list<S["TestCase"]>(nok, `/projects/${own.id}/cases`);
    ok(await nok.delete(`/projects/${own.id}/cases/${first!.id}`), 204);
    ok(await nok.post(`/projects/${own.id}/members`, { email: stranger.email }), 201);
    await newProject(nok, "Left behind");
    await seedDemo(pool);

    expect(await everything(await login(NOK.email))).toEqual(before);
    expect(await projects(stranger.client)).toEqual([]);
  });

  it("takes the demo accounts out of projects that strangers added them to, and leaves those projects", async () => {
    await seedDemo(pool);
    const { client, email } = await signup("Somebody");
    const theirs = await newProject(client, "Mine");
    await newCase(client, theirs.id, caseInput({ title: "Keep me" }));
    ok(await client.post(`/projects/${theirs.id}/members`, { email: NOK.email }), 201);
    const [before] = await everything(client);
    await seedDemo(pool);
    expect(await everything(client)).toEqual([{ ...before, members: [`${email} owner`] }]);
    expect(await projects(await login(NOK.email))).toHaveLength(2);
  });

  it("leaves a project that a demo account made and now shares with another owner", async () => {
    await seedDemo(pool);
    const { client, email } = await signup("Co-owner");
    const nok = await login(NOK.email);
    const shared = await newProject(nok, "Ours");
    ok(await nok.post(`/projects/${shared.id}/members`, { email, role: "owner" }), 201);
    await newCase(client, shared.id, caseInput({ title: "Keep me too" }));
    await seedDemo(pool);
    expect(await everything(client)).toMatchObject([{ name: "Ours", cases: ["TC-1 Keep me too"], members: [`${email} owner`] }]);
  });

  // Sign-up is open: anybody can take a demo address before the first seed
  it("takes the demo address back from whoever had it", async () => {
    await seedDemo(pool);
    await pool.query("update users set email = 'moved-' || id || '@example.test' where email = $1", [MINT.email]);
    const squatter = { email: "Mint@Example.com", password: "my own password", displayName: "Not Mint" };
    const res = await anon.post("/auth/signup", squatter);
    ok(res, 201);
    const theirSession = new Client(sidFrom(res));
    await seedDemo(pool);
    expectError(await theirSession.get("/auth/me"), 401);
    expectError(await anon.post("/auth/login", { email: MINT.email, password: squatter.password }), 401);
    const mint = await login(MINT.email);
    expect(ok<S["User"]>(await mint.get("/auth/me"), 200).displayName).toBe(MINT.displayName);
  });
});
