import type { Pool, PoolClient } from "pg";
import type { components } from "../../../shared/api.ts";
import { withTransaction } from "./projectRepository.ts";

export type Priority = components["schemas"]["Priority"];
export type Result = components["schemas"]["Result"];
export type RunStatus = components["schemas"]["RunStatus"];
export type RunType = components["schemas"]["RunType"];
export type Step = components["schemas"]["Step"];

export interface RunRow {
  id: string;
  name: string;
  type: RunType;
  status: RunStatus;
  createdBy: string;
  createdAt: Date | string;
  closedAt: Date | string | null;
}

export interface RunCaseRow {
  id: string;
  caseId: string | null;
  title: string;
  preconditions: string;
  steps: Step[];
  expectedResult: string;
  priority: Priority;
  result: Result;
  note: string;
  version: number;
  updatedBy: string | null;
  updatedAt: Date | string;
  position: number;
  bugIds: string[];
}

export interface RunDetailRow {
  run: RunRow;
  cases: RunCaseRow[];
}

export interface RunResultCountRow {
  runId: string;
  result: Result;
  count: number;
}

export interface CreateRunRowInput {
  projectId: string;
  name: string;
  type: RunType;
  caseIds: string[];
  createdBy: string;
}

export type CreateRunRowResult =
  | { kind: "created"; run: RunRow; cases: RunCaseRow[] }
  | { kind: "invalid_cases" };

export interface ListRunsRowQuery {
  projectId: string;
  limit: number;
  offset: number;
}

export interface UpdateRunCaseResultInput {
  projectId: string;
  runId: string;
  runCaseId: string;
  result: Result;
  note?: string;
  version: number;
  updatedBy: string;
}

export type UpdateRunCaseResultRow =
  | { kind: "updated"; runCase: RunCaseRow; caseNo: number | null; runName: string }
  | { kind: "not_found" }
  | { kind: "run_closed" }
  | { kind: "version_conflict"; current: RunCaseRow };

export interface CloseRunRowResult {
  run: RunRow;
  cases: RunCaseRow[];
  closedNow: boolean;
}

type QueryExecutor = Pool | PoolClient;

class InvalidCaseIdsRollback extends Error {
  constructor() {
    super("invalid_cases");
  }
}

async function findRunRow(
  executor: QueryExecutor,
  projectId: string,
  runId: string,
): Promise<RunRow | null> {
  const result = await executor.query<RunRow>(
    `SELECT
       r.id,
       r.name,
       r.type,
       r.status,
       u.display_name AS "createdBy",
       r.created_at AS "createdAt",
       r.closed_at AS "closedAt"
     FROM runs r
     JOIN users u ON u.id = r.created_by
     WHERE r.id = $1
       AND r.project_id = $2`,
    [runId, projectId],
  );
  return result.rows[0] ?? null;
}

async function findRunCaseRows(
  executor: QueryExecutor,
  projectId: string,
  runId: string,
): Promise<RunCaseRow[]> {
  const result = await executor.query<RunCaseRow>(
    `WITH run_bugs AS (
       SELECT
         b.run_case_id,
         array_agg(b.id::text ORDER BY b.created_at ASC, b.bug_no ASC, b.id ASC) AS bug_ids
       FROM bugs b
       JOIN run_cases rc ON rc.id = b.run_case_id
       WHERE rc.run_id = $1
         AND b.project_id = $2
         AND b.deleted_at IS NULL
       GROUP BY b.run_case_id
     )
     SELECT
       rc.id,
       rc.case_id AS "caseId",
       rc.title,
       rc.preconditions,
       rc.steps,
       rc.expected_result AS "expectedResult",
       rc.priority,
       rc.result,
       rc.note,
       rc.version,
       u.display_name AS "updatedBy",
       rc.updated_at AS "updatedAt",
       rc.position,
       COALESCE(rb.bug_ids, ARRAY[]::text[]) AS "bugIds"
     FROM run_cases rc
     LEFT JOIN users u ON u.id = rc.updated_by
     LEFT JOIN run_bugs rb ON rb.run_case_id = rc.id
     WHERE rc.run_id = $1
     ORDER BY rc.position ASC, rc.id ASC`,
    [runId, projectId],
  );
  return result.rows;
}

async function findRunCaseRow(
  executor: QueryExecutor,
  projectId: string,
  runId: string,
  runCaseId: string,
): Promise<RunCaseRow | null> {
  const result = await executor.query<RunCaseRow>(
    `SELECT
       rc.id,
       rc.case_id AS "caseId",
       rc.title,
       rc.preconditions,
       rc.steps,
       rc.expected_result AS "expectedResult",
       rc.priority,
       rc.result,
       rc.note,
       rc.version,
       u.display_name AS "updatedBy",
       rc.updated_at AS "updatedAt",
       rc.position,
       COALESCE(
         (
           SELECT array_agg(b.id::text ORDER BY b.created_at ASC, b.bug_no ASC, b.id ASC)
           FROM bugs b
           WHERE b.run_case_id = rc.id
             AND b.project_id = $3
             AND b.deleted_at IS NULL
         ),
         ARRAY[]::text[]
       ) AS "bugIds"
     FROM run_cases rc
     LEFT JOIN users u ON u.id = rc.updated_by
     WHERE rc.id = $1
       AND rc.run_id = $2`,
    [runCaseId, runId, projectId],
  );
  return result.rows[0] ?? null;
}

export async function createRunWithCases(
  pool: Pool,
  input: CreateRunRowInput,
): Promise<CreateRunRowResult> {
  try {
    return await withTransaction(pool, async (client) => {
      const checkResult = await client.query<{ found: number }>(
        `SELECT count(*)::int AS found
         FROM test_cases
         WHERE project_id = $1
           AND deleted_at IS NULL
           AND id = ANY($2::uuid[])`,
        [input.projectId, input.caseIds],
      );
      if ((checkResult.rows[0]?.found ?? 0) !== input.caseIds.length) {
        return { kind: "invalid_cases" };
      }

      const runResult = await client.query<RunRow>(
        `WITH inserted AS (
           INSERT INTO runs (project_id, name, type, created_by)
           VALUES ($1, $2, $3, $4)
           RETURNING id, name, type, status, created_by, created_at, closed_at
         )
         SELECT
           i.id,
           i.name,
           i.type,
           i.status,
           u.display_name AS "createdBy",
           i.created_at AS "createdAt",
           i.closed_at AS "closedAt"
         FROM inserted i
         JOIN users u ON u.id = i.created_by`,
        [input.projectId, input.name, input.type, input.createdBy],
      );
      const run = runResult.rows[0];
      if (!run) {
        throw new Error("INSERT INTO runs returned no row");
      }

      const casesResult = await client.query<RunCaseRow>(
        `INSERT INTO run_cases (
           run_id,
           case_id,
           title,
           preconditions,
           steps,
           expected_result,
           priority,
           position
         )
         SELECT
           $1,
           tc.id,
           tc.title,
           tc.preconditions,
           tc.steps,
           tc.expected_result,
           tc.priority,
           (u.ord - 1)::int
         FROM unnest($2::uuid[]) WITH ORDINALITY AS u(case_id, ord)
         JOIN test_cases tc
           ON tc.id = u.case_id
          AND tc.project_id = $3
          AND tc.deleted_at IS NULL
         ORDER BY u.ord
         RETURNING
           id,
           case_id AS "caseId",
           title,
           preconditions,
           steps,
           expected_result AS "expectedResult",
           priority,
           result,
           note,
           version,
           NULL::text AS "updatedBy",
           updated_at AS "updatedAt",
           position,
           ARRAY[]::text[] AS "bugIds"`,
        [run.id, input.caseIds, input.projectId],
      );

      // Guard against a concurrent soft-delete between the count check and INSERT ... SELECT.
      if (casesResult.rows.length !== input.caseIds.length) {
        throw new InvalidCaseIdsRollback();
      }

      const cases = [...casesResult.rows].sort((a, b) => a.position - b.position);
      return { kind: "created", run, cases };
    });
  } catch (err) {
    if (err instanceof InvalidCaseIdsRollback) {
      return { kind: "invalid_cases" };
    }
    throw err;
  }
}

export async function findRunDetail(
  pool: Pool,
  projectId: string,
  runId: string,
): Promise<RunDetailRow | null> {
  const run = await findRunRow(pool, projectId, runId);
  if (!run) {
    return null;
  }
  const cases = await findRunCaseRows(pool, projectId, run.id);
  return { run, cases };
}

async function findRunResultCounts(
  executor: QueryExecutor,
  runIds: string[],
): Promise<RunResultCountRow[]> {
  if (runIds.length === 0) {
    return [];
  }
  const countsResult = await executor.query<RunResultCountRow>(
    `SELECT
       rc.run_id AS "runId",
       rc.result,
       count(*)::int AS count
     FROM run_cases rc
     WHERE rc.run_id = ANY($1::uuid[])
     GROUP BY rc.run_id, rc.result`,
    [runIds],
  );
  return countsResult.rows;
}

export async function listProjectRuns(
  pool: Pool,
  query: ListRunsRowQuery,
): Promise<{ runs: RunRow[]; counts: RunResultCountRow[]; total: number }> {
  const countResult = await pool.query<{ total: number }>(
    `SELECT count(*)::int AS total
     FROM runs
     WHERE project_id = $1`,
    [query.projectId],
  );
  const total = countResult.rows[0]?.total ?? 0;

  if (total === 0 || query.offset >= total) {
    return { runs: [], counts: [], total };
  }

  const runsResult = await pool.query<RunRow>(
    `SELECT
       r.id,
       r.name,
       r.type,
       r.status,
       u.display_name AS "createdBy",
       r.created_at AS "createdAt",
       r.closed_at AS "closedAt"
     FROM runs r
     JOIN users u ON u.id = r.created_by
     WHERE r.project_id = $1
     ORDER BY r.created_at DESC, r.id DESC
     LIMIT $2
     OFFSET $3`,
    [query.projectId, query.limit, query.offset],
  );

  const runs = runsResult.rows;
  if (runs.length === 0) {
    return { runs: [], counts: [], total };
  }

  const counts = await findRunResultCounts(
    pool,
    runs.map((r) => r.id),
  );

  return { runs, counts, total };
}

export async function listRecentProjectRuns(
  pool: Pool,
  projectId: string,
  limit: number,
): Promise<{ runs: RunRow[]; counts: RunResultCountRow[] }> {
  const runsResult = await pool.query<RunRow>(
    `SELECT
       r.id,
       r.name,
       r.type,
       r.status,
       u.display_name AS "createdBy",
       r.created_at AS "createdAt",
       r.closed_at AS "closedAt"
     FROM runs r
     JOIN users u ON u.id = r.created_by
     WHERE r.project_id = $1
     ORDER BY r.created_at DESC, r.id DESC
     LIMIT $2`,
    [projectId, limit],
  );

  const runs = runsResult.rows;
  if (runs.length === 0) {
    return { runs: [], counts: [] };
  }

  const counts = await findRunResultCounts(
    pool,
    runs.map((r) => r.id),
  );

  return { runs, counts };
}

/**
 * Updates one run case's result with optimistic concurrency and run-open protection.
 * Must be called inside the caller's transaction so any follow-up activity write is atomic.
 * Locks the parent run row `FOR SHARE` so concurrent result writes can run in parallel
 * while serializing cleanly against a concurrent `closeRunById` (`UPDATE runs`).
 */
export async function updateRunCaseResult(
  client: PoolClient,
  input: UpdateRunCaseResultInput,
): Promise<UpdateRunCaseResultRow> {
  const runResult = await client.query<{ status: RunStatus; name: string }>(
    `SELECT status, name
     FROM runs
     WHERE id = $1
       AND project_id = $2
     FOR SHARE`,
    [input.runId, input.projectId],
  );
  const runRow = runResult.rows[0];
  if (!runRow) {
    return { kind: "not_found" };
  }

  const updateResult = await client.query<RunCaseRow & { caseNo: number | null }>(
    `WITH updated AS (
       UPDATE run_cases rc
       SET
         result = $3,
         note = COALESCE($4::text, rc.note),
         version = rc.version + 1,
         updated_by = $5,
         updated_at = now()
       WHERE rc.id = $1
         AND rc.run_id = $2
         AND rc.version = $6
         AND EXISTS (
           SELECT 1
           FROM runs r
           WHERE r.id = $2
             AND r.project_id = $7
             AND r.status = 'open'
         )
       RETURNING
         rc.id,
         rc.case_id AS "caseId",
         rc.title,
         rc.preconditions,
         rc.steps,
         rc.expected_result AS "expectedResult",
         rc.priority,
         rc.result,
         rc.note,
         rc.version,
         rc.updated_by AS "updatedById",
         rc.updated_at AS "updatedAt",
         rc.position
     )
     SELECT
       u.id,
       u."caseId",
       tc.case_no AS "caseNo",
       u.title,
       u.preconditions,
       u.steps,
       u."expectedResult",
       u.priority,
       u.result,
       u.note,
       u.version,
       usr.display_name AS "updatedBy",
       u."updatedAt",
       u.position,
       COALESCE(
         (
           SELECT array_agg(b.id::text ORDER BY b.created_at ASC, b.bug_no ASC, b.id ASC)
           FROM bugs b
           WHERE b.run_case_id = u.id
             AND b.project_id = $7
             AND b.deleted_at IS NULL
         ),
         ARRAY[]::text[]
       ) AS "bugIds"
     FROM updated u
     LEFT JOIN users usr ON usr.id = u."updatedById"
     LEFT JOIN test_cases tc ON tc.id = u."caseId"`,
    [
      input.runCaseId,
      input.runId,
      input.result,
      input.note ?? null,
      input.updatedBy,
      input.version,
      input.projectId,
    ],
  );

  const updated = updateResult.rows[0];
  if (updated) {
    const { caseNo, ...runCase } = updated;
    return { kind: "updated", runCase, caseNo, runName: runRow.name };
  }

  const current = await findRunCaseRow(client, input.projectId, input.runId, input.runCaseId);
  if (!current) {
    return { kind: "not_found" };
  }

  if (runRow.status === "closed") {
    return { kind: "run_closed" };
  }

  return { kind: "version_conflict", current };
}

/**
 * Closes a run idempotently and race-safely inside the caller's transaction.
 * Conditional `UPDATE ... WHERE status = 'open'` locks the run row against concurrent closes
 * and `setResult` (`FOR SHARE`) so only the winning close gets `closedNow: true` and both
 * simultaneous closes see the same `closedAt` and final state.
 */
export async function closeRunById(
  client: PoolClient,
  projectId: string,
  runId: string,
): Promise<CloseRunRowResult | null> {
  const updateResult = await client.query<{ id: string }>(
    `UPDATE runs
     SET status = 'closed', closed_at = now()
     WHERE id = $1
       AND project_id = $2
       AND status = 'open'
     RETURNING id`,
    [runId, projectId],
  );
  const closedNow = (updateResult.rowCount ?? 0) > 0;

  const run = await findRunRow(client, projectId, runId);
  if (!run) {
    return null;
  }

  const cases = await findRunCaseRows(client, projectId, run.id);
  return { run, cases, closedNow };
}
