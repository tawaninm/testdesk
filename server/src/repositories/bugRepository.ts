import type { Pool, PoolClient } from "pg";
import type { components } from "../../../shared/api.ts";
import { withTransaction } from "./projectRepository.ts";

export type BugStatus = components["schemas"]["BugStatus"];
export type Severity = components["schemas"]["Severity"];
export type Result = components["schemas"]["Result"];

export interface BugRow {
  id: string;
  bugNo: number;
  title: string;
  stepsToReproduce: string;
  expected: string;
  actual: string;
  severity: Severity;
  status: BugStatus;
  runCaseId: string | null;
  caseTitle: string | null;
  createdBy: string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface CreateBugRowInput {
  projectId: string;
  title: string;
  stepsToReproduce: string;
  expected: string;
  actual: string;
  severity: Severity;
  runCaseId: string | null;
  idempotencyKey: string;
  createdBy: string;
}

export type CreateBugRowResult =
  | { kind: "created"; bug: BugRow }
  | { kind: "existing"; bug: BugRow }
  | { kind: "invalid_run_case" }
  | { kind: "not_failed" }
  | { kind: "project_not_found" };

export interface ListBugsRowQuery {
  projectId: string;
  status?: BugStatus;
  severity?: Severity;
  limit: number;
  offset: number;
}

export interface UpdateBugRowInput {
  projectId: string;
  bugId: string;
  title?: string;
  stepsToReproduce?: string;
  expected?: string;
  actual?: string;
  severity?: Severity;
}

type QueryExecutor = Pool | PoolClient;

const PG_UNIQUE_VIOLATION = "23505";

function isUniqueViolation(err: unknown): boolean {
  return Boolean(
    err && typeof err === "object" && (err as { code?: unknown }).code === PG_UNIQUE_VIOLATION,
  );
}

async function findBugByIdempotencyKey(
  executor: QueryExecutor,
  projectId: string,
  idempotencyKey: string,
): Promise<BugRow | null> {
  const result = await executor.query<BugRow>(
    `SELECT
       b.id,
       b.bug_no AS "bugNo",
       b.title,
       b.steps_to_reproduce AS "stepsToReproduce",
       b.expected,
       b.actual,
       b.severity,
       b.status,
       b.run_case_id AS "runCaseId",
       rc.title AS "caseTitle",
       u.display_name AS "createdBy",
       b.created_at AS "createdAt",
       b.updated_at AS "updatedAt"
     FROM bugs b
     JOIN users u ON u.id = b.created_by
     LEFT JOIN run_cases rc ON rc.id = b.run_case_id
     WHERE b.project_id = $1
       AND b.idempotency_key = $2`,
    [projectId, idempotencyKey],
  );
  return result.rows[0] ?? null;
}

/**
 * Creates a bug idempotently with gapless per-project BUG-n numbering.
 * Replays hit the initial lookup (no counter increment). Concurrent duplicates with the same
 * `(project_id, idempotency_key)` serialize on `UPDATE projects`; the loser hits unique violation
 * `23505`, rolls back (undoing its `next_bug_no` increment), and re-reads the winner's committed row.
 */
export async function createBugRow(
  pool: Pool,
  input: CreateBugRowInput,
): Promise<CreateBugRowResult> {
  try {
    return await withTransaction(pool, async (client) => {
      const existing = await findBugByIdempotencyKey(client, input.projectId, input.idempotencyKey);
      if (existing) {
        return { kind: "existing", bug: existing };
      }

      if (input.runCaseId !== null) {
        const runCaseResult = await client.query<{ result: Result }>(
          `SELECT rc.result
           FROM run_cases rc
           JOIN runs r ON r.id = rc.run_id
           WHERE rc.id = $1
             AND r.project_id = $2`,
          [input.runCaseId, input.projectId],
        );
        const runCase = runCaseResult.rows[0];
        if (!runCase) {
          return { kind: "invalid_run_case" };
        }
        if (runCase.result !== "fail") {
          return { kind: "not_failed" };
        }
      }

      const keyResult = await client.query<{ bugNo: number }>(
        `UPDATE projects
         SET next_bug_no = next_bug_no + 1
         WHERE id = $1
           AND deleted_at IS NULL
         RETURNING next_bug_no - 1 AS "bugNo"`,
        [input.projectId],
      );
      const keyRow = keyResult.rows[0];
      if (!keyRow) {
        return { kind: "project_not_found" };
      }

      const insertResult = await client.query<BugRow>(
        `WITH inserted AS (
           INSERT INTO bugs (
             project_id,
             bug_no,
             title,
             steps_to_reproduce,
             expected,
             actual,
             severity,
             run_case_id,
             idempotency_key,
             created_by
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING
             id,
             bug_no,
             title,
             steps_to_reproduce,
             expected,
             actual,
             severity,
             status,
             run_case_id,
             created_by,
             created_at,
             updated_at
         )
         SELECT
           i.id,
           i.bug_no AS "bugNo",
           i.title,
           i.steps_to_reproduce AS "stepsToReproduce",
           i.expected,
           i.actual,
           i.severity,
           i.status,
           i.run_case_id AS "runCaseId",
           rc.title AS "caseTitle",
           u.display_name AS "createdBy",
           i.created_at AS "createdAt",
           i.updated_at AS "updatedAt"
         FROM inserted i
         JOIN users u ON u.id = i.created_by
         LEFT JOIN run_cases rc ON rc.id = i.run_case_id`,
        [
          input.projectId,
          keyRow.bugNo,
          input.title,
          input.stepsToReproduce,
          input.expected,
          input.actual,
          input.severity,
          input.runCaseId,
          input.idempotencyKey,
          input.createdBy,
        ],
      );
      const bug = insertResult.rows[0];
      if (!bug) {
        throw new Error("INSERT INTO bugs returned no row");
      }

      return { kind: "created", bug };
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const winner = await findBugByIdempotencyKey(pool, input.projectId, input.idempotencyKey);
      if (winner) {
        return { kind: "existing", bug: winner };
      }
    }
    throw err;
  }
}

export async function listProjectBugs(
  pool: Pool,
  query: ListBugsRowQuery,
): Promise<{ rows: BugRow[]; total: number }> {
  const conditions = ["b.project_id = $1", "b.deleted_at IS NULL"];
  const params: unknown[] = [query.projectId];

  if (query.status !== undefined) {
    params.push(query.status);
    conditions.push(`b.status = $${params.length}`);
  }

  if (query.severity !== undefined) {
    params.push(query.severity);
    conditions.push(`b.severity = $${params.length}`);
  }

  const whereClause = conditions.join(" AND ");

  const countResult = await pool.query<{ total: number }>(
    `SELECT count(*)::int AS total
     FROM bugs b
     WHERE ${whereClause}`,
    params,
  );
  const total = countResult.rows[0]?.total ?? 0;

  if (total === 0 || query.offset >= total) {
    return { rows: [], total };
  }

  const limitParam = params.length + 1;
  const offsetParam = params.length + 2;

  const listResult = await pool.query<BugRow>(
    `SELECT
       b.id,
       b.bug_no AS "bugNo",
       b.title,
       b.steps_to_reproduce AS "stepsToReproduce",
       b.expected,
       b.actual,
       b.severity,
       b.status,
       b.run_case_id AS "runCaseId",
       rc.title AS "caseTitle",
       u.display_name AS "createdBy",
       b.created_at AS "createdAt",
       b.updated_at AS "updatedAt"
     FROM bugs b
     JOIN users u ON u.id = b.created_by
     LEFT JOIN run_cases rc ON rc.id = b.run_case_id
     WHERE ${whereClause}
     ORDER BY b.created_at DESC, b.bug_no DESC, b.id DESC
     LIMIT $${limitParam}
     OFFSET $${offsetParam}`,
    [...params, query.limit, query.offset],
  );

  return { rows: listResult.rows, total };
}

export async function findBugById(
  pool: Pool,
  projectId: string,
  bugId: string,
): Promise<BugRow | null> {
  const result = await pool.query<BugRow>(
    `SELECT
       b.id,
       b.bug_no AS "bugNo",
       b.title,
       b.steps_to_reproduce AS "stepsToReproduce",
       b.expected,
       b.actual,
       b.severity,
       b.status,
       b.run_case_id AS "runCaseId",
       rc.title AS "caseTitle",
       u.display_name AS "createdBy",
       b.created_at AS "createdAt",
       b.updated_at AS "updatedAt"
     FROM bugs b
     JOIN users u ON u.id = b.created_by
     LEFT JOIN run_cases rc ON rc.id = b.run_case_id
     WHERE b.id = $1
       AND b.project_id = $2
       AND b.deleted_at IS NULL`,
    [bugId, projectId],
  );
  return result.rows[0] ?? null;
}

export async function updateBugById(
  pool: Pool,
  input: UpdateBugRowInput,
): Promise<BugRow | null> {
  const sets: string[] = [];
  const params: unknown[] = [];

  if (input.title !== undefined) {
    params.push(input.title);
    sets.push(`title = $${params.length}`);
  }
  if (input.stepsToReproduce !== undefined) {
    params.push(input.stepsToReproduce);
    sets.push(`steps_to_reproduce = $${params.length}`);
  }
  if (input.expected !== undefined) {
    params.push(input.expected);
    sets.push(`expected = $${params.length}`);
  }
  if (input.actual !== undefined) {
    params.push(input.actual);
    sets.push(`actual = $${params.length}`);
  }
  if (input.severity !== undefined) {
    params.push(input.severity);
    sets.push(`severity = $${params.length}`);
  }

  sets.push("updated_at = now()");

  params.push(input.bugId, input.projectId);
  const idParam = params.length - 1;
  const projectParam = params.length;

  const result = await pool.query<BugRow>(
    `WITH updated AS (
       UPDATE bugs
       SET ${sets.join(", ")}
       WHERE id = $${idParam}
         AND project_id = $${projectParam}
         AND deleted_at IS NULL
       RETURNING
         id,
         bug_no,
         title,
         steps_to_reproduce,
         expected,
         actual,
         severity,
         status,
         run_case_id,
         created_by,
         created_at,
         updated_at
     )
     SELECT
       u.id,
       u.bug_no AS "bugNo",
       u.title,
       u.steps_to_reproduce AS "stepsToReproduce",
       u.expected,
       u.actual,
       u.severity,
       u.status,
       u.run_case_id AS "runCaseId",
       rc.title AS "caseTitle",
       usr.display_name AS "createdBy",
       u.created_at AS "createdAt",
       u.updated_at AS "updatedAt"
     FROM updated u
     JOIN users usr ON usr.id = u.created_by
     LEFT JOIN run_cases rc ON rc.id = u.run_case_id`,
    params,
  );

  return result.rows[0] ?? null;
}

export async function softDeleteBugById(
  pool: Pool,
  projectId: string,
  bugId: string,
): Promise<boolean> {
  const result = await pool.query<{ id: string }>(
    `UPDATE bugs
     SET deleted_at = now()
     WHERE id = $1
       AND project_id = $2
       AND deleted_at IS NULL
     RETURNING id`,
    [bugId, projectId],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function findBugStatusById(
  pool: Pool,
  projectId: string,
  bugId: string,
): Promise<BugStatus | null> {
  const result = await pool.query<{ status: BugStatus }>(
    `SELECT status
     FROM bugs
     WHERE id = $1
       AND project_id = $2
       AND deleted_at IS NULL`,
    [bugId, projectId],
  );
  return result.rows[0]?.status ?? null;
}

export async function transitionBugStatusById(
  pool: Pool,
  projectId: string,
  bugId: string,
  from: BugStatus,
  to: BugStatus,
): Promise<BugRow | null> {
  const result = await pool.query<BugRow>(
    `WITH updated AS (
       UPDATE bugs
       SET status = $4, updated_at = now()
       WHERE id = $1
         AND project_id = $2
         AND deleted_at IS NULL
         AND status = $3
       RETURNING
         id,
         bug_no,
         title,
         steps_to_reproduce,
         expected,
         actual,
         severity,
         status,
         run_case_id,
         created_by,
         created_at,
         updated_at
     )
     SELECT
       u.id,
       u.bug_no AS "bugNo",
       u.title,
       u.steps_to_reproduce AS "stepsToReproduce",
       u.expected,
       u.actual,
       u.severity,
       u.status,
       u.run_case_id AS "runCaseId",
       rc.title AS "caseTitle",
       usr.display_name AS "createdBy",
       u.created_at AS "createdAt",
       u.updated_at AS "updatedAt"
     FROM updated u
     JOIN users usr ON usr.id = u.created_by
     LEFT JOIN run_cases rc ON rc.id = u.run_case_id`,
    [bugId, projectId, from, to],
  );

  return result.rows[0] ?? null;
}
