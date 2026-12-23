import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { components } from "../../shared/api.ts";
import { DEMO_PASSWORD, DEMO_USERS } from "../../shared/demo.ts";
import { hashPassword } from "../src/services/authService.ts";
import { createBug, transitionBug } from "../src/services/bugService.ts";
import { createCase } from "../src/services/caseService.ts";
import { closeRun, createRun, setRunCaseResult } from "../src/services/runService.ts";
import { DEMO_PROJECTS, type DemoProject } from "./content.ts";

type S = components["schemas"];
type People = readonly [string, string];

const RESULTS: Record<string, S["Result"]> = { P: "pass", F: "fail", B: "blocked", S: "skipped" };
const MINUTES_PER_ACTION = 4;

/**
 * Puts the demo accounts and their projects back as they are in content.ts. Everything the demo accounts own
 * alone is replaced. A project with another owner stays, without the demo accounts: anybody can add them to one.
 * Safe to run again, also after a run that broke off halfway.
 */
export async function seedDemo(pool: Pool): Promise<void> {
  const people = await resetUsers(pool);
  await pool.query(
    `delete from projects p where id = any($2) or created_by = any($1)
       and not exists (select from members m where m.project_id = p.id and m.role = 'owner' and m.user_id <> all($1))`,
    [people, DEMO_PROJECTS.map((p) => p.id)],
  );
  await pool.query("delete from members where user_id = any($1)", [people]);
  for (const project of DEMO_PROJECTS) await seedProject(pool, project, people);
}

/** Sign-up is open, so a demo address may belong to somebody: password, name and sessions are always replaced. */
async function resetUsers(pool: Pool): Promise<People> {
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const { rows } = await pool.query<{ id: string }>(
    `insert into users (email, display_name, password_hash, email_verified_at)
     select email, name, $3, now() from unnest($1::text[], $2::text[]) with ordinality as demo (email, name, n) order by n
     on conflict (lower(email)) do update
       set email = excluded.email, display_name = excluded.display_name, password_hash = excluded.password_hash,
           email_verified_at = excluded.email_verified_at
     returning id`,
    [DEMO_USERS.map((u) => u.email), DEMO_USERS.map((u) => u.displayName), passwordHash],
  );
  const people: People = [rows[0]!.id, rows[1]!.id];
  await pool.query("delete from sessions where user_id = any($1)", [people]);
  return people;
}

async function seedProject(pool: Pool, project: DemoProject, people: People): Promise<void> {
  const { id } = project;
  const owner = people[project.owner];
  await pool.query("insert into projects (id, name, description, created_by) values ($1, $2, $3, $4)",
    [id, project.name, project.description, owner]);
  await pool.query("insert into members (project_id, user_id, role) select $1, u, case when u = $2 then 'owner' else 'member' end from unnest($3::uuid[]) u",
    [id, owner, people]);

  // Every action happens now; what is there already is made older before the next one
  const passTime = (minutes: number) => makeOlder(pool, id, minutes);
  const act = async <T>(action: Promise<T>): Promise<T> => {
    const done = await action;
    await passTime(MINUTES_PER_ACTION);
    return done;
  };

  const caseIds: string[] = [];
  for (const input of project.cases) caseIds.push((await act(createCase(pool, id, owner, input))).id);

  const bugIds: string[] = [];
  let daysAgo = project.startedDaysAgo;
  for (const demo of project.runs) {
    await passTime((daysAgo - demo.daysAgo) * 24 * 60);
    daysAgo = demo.daysAgo;

    const tester = people[demo.by];
    const numbers = demo.cases ?? caseIds.map((_, i) => i + 1);
    const run = await act(createRun(pool, id, tester, { name: demo.name, type: demo.type, caseIds: numbers.map((n) => caseIds[n - 1]!) }));
    const runCaseIds = new Map(numbers.map((n) => [n, run.cases.find((c) => c.caseId === caseIds[n - 1])!.id]));

    for (const [i, n] of numbers.entries()) {
      const result = RESULTS[demo.results[i]!];
      if (result) await act(setRunCaseResult(pool, id, run.id, runCaseIds.get(n)!, tester, { result, note: demo.notes[n] ?? "", version: 0 }));
    }
    for (const { case: from, steps, ...bug } of demo.bugs ?? []) {
      const input = { ...bug, stepsToReproduce: steps, ...(from && { runCaseId: runCaseIds.get(from)! }) };
      bugIds.push((await act(createBug(pool, id, tester, randomUUID(), input))).bug.id);
    }
    if (!demo.results.includes(".")) await act(closeRun(pool, id, run.id, tester));
    for (const [n, to] of demo.moves ?? []) {
      const developer = to === "in_progress" || to === "fixed";
      await act(transitionBug(pool, id, bugIds[n - 1]!, people[developer ? 1 : 0], { to }));
    }
  }
  await passTime(daysAgo * 24 * 60);
}

async function makeOlder(pool: Pool, projectId: string, minutes: number): Promise<void> {
  await pool.query(
    `with age as (select make_interval(mins => $2) as by),
       p as (update projects set created_at = created_at - age.by from age where id = $1),
       m as (update members set added_at = added_at - age.by from age where project_id = $1),
       c as (update test_cases set created_at = created_at - age.by, updated_at = updated_at - age.by from age where project_id = $1),
       r as (update runs set created_at = created_at - age.by, closed_at = closed_at - age.by from age where project_id = $1),
       rc as (update run_cases set updated_at = run_cases.updated_at - age.by from age, runs
              where runs.id = run_cases.run_id and runs.project_id = $1),
       b as (update bugs set created_at = created_at - age.by, updated_at = updated_at - age.by from age where project_id = $1)
     update activity set at = at - age.by from age where project_id = $1`,
    [projectId, minutes],
  );
}
