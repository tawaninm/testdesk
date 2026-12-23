import type { Pool, PoolClient } from "pg";
import type { components } from "../../../shared/api.ts";
import { withTransaction } from "./projectRepository.ts";

export type Priority = components["schemas"]["Priority"];
export type Step = components["schemas"]["Step"];

export interface TestCaseRow {
  id: string;
  caseNo: number;
  title: string;
  preconditions: string;
  steps: Step[];
  expectedResult: string;
  priority: Priority;
  tags: string[];
  duplicateTitle: boolean;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export type TestCaseBaseRow = Omit<TestCaseRow, "duplicateTitle">;

export interface CreateCaseRowInput {
  projectId: string;
  title: string;
  preconditions: string;
  steps: Step[];
  expectedResult: string;
  priority: Priority;
  tags: string[];
  createdBy: string;
}

export interface ListCasesFilter {
  projectId: string;
  qPattern?: string;
  /** The number in a searched id such as TC-5; that case is found as well. */
  caseNo?: number;
  tag?: string;
}

export interface ListCasesRowQuery extends ListCasesFilter {
  limit: number;
  offset: number;
}

export interface UpdateCaseRowInput {
  projectId: string;
  caseId: string;
  updatedBy: string;
  title?: string;
  preconditions?: string;
  steps?: Step[];
  expectedResult?: string;
  priority?: Priority;
  tags?: string[];
}

export async function createCaseRow(
  pool: Pool,
  input: CreateCaseRowInput,
): Promise<TestCaseRow | null> {
  return withTransaction(pool, async (client) => {
    const keyResult = await client.query<{ caseNo: number }>(
      `UPDATE projects
       SET next_case_no = next_case_no + 1
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING next_case_no - 1 AS "caseNo"`,
      [input.projectId],
    );
    const keyRow = keyResult.rows[0];
    if (!keyRow) {
      return null;
    }

    const insertResult = await client.query<TestCaseBaseRow>(
      `INSERT INTO test_cases (
         project_id,
         case_no,
         title,
         preconditions,
         steps,
         expected_result,
         priority,
         tags,
         created_by,
         updated_by
       )
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8::text[], $9, $9)
       RETURNING
         id,
         case_no AS "caseNo",
         title,
         preconditions,
         steps,
         expected_result AS "expectedResult",
         priority,
         tags,
         created_at AS "createdAt",
         updated_at AS "updatedAt"`,
      [
        input.projectId,
        keyRow.caseNo,
        input.title,
        input.preconditions,
        JSON.stringify(input.steps),
        input.expectedResult,
        input.priority,
        input.tags,
        input.createdBy,
      ],
    );
    const inserted = insertResult.rows[0];
    if (!inserted) {
      throw new Error("INSERT INTO test_cases returned no row");
    }

    const dupResult = await client.query<{ duplicateTitle: boolean }>(
      `SELECT EXISTS (
         SELECT 1
         FROM test_cases
         WHERE project_id = $1
           AND deleted_at IS NULL
           AND title = $2
           AND id <> $3
       ) AS "duplicateTitle"`,
      [input.projectId, inserted.title, inserted.id],
    );

    return {
      ...inserted,
      duplicateTitle: Boolean(dupResult.rows[0]?.duplicateTitle),
    };
  });
}

function buildCaseFilterWhere(filter: ListCasesFilter): {
  whereClause: string;
  params: unknown[];
} {
  const conditions = ["tc.project_id = $1", "tc.deleted_at IS NULL"];
  const params: unknown[] = [filter.projectId];

  if (filter.qPattern !== undefined) {
    params.push(filter.qPattern);
    const inTitle = `tc.title ILIKE $${params.length} ESCAPE '\\'`;
    if (filter.caseNo === undefined) {
      conditions.push(inTitle);
    } else {
      params.push(filter.caseNo);
      conditions.push(`(${inTitle} OR tc.case_no = $${params.length})`);
    }
  }

  if (filter.tag !== undefined) {
    params.push(filter.tag);
    conditions.push(`$${params.length} = ANY(tc.tags)`);
  }

  return { whereClause: conditions.join(" AND "), params };
}

export async function listProjectCases(
  pool: Pool,
  query: ListCasesRowQuery,
): Promise<{ rows: TestCaseRow[]; total: number }> {
  const { whereClause, params } = buildCaseFilterWhere(query);

  const countResult = await pool.query<{ total: number }>(
    `SELECT count(*)::int AS total
     FROM test_cases tc
     WHERE ${whereClause}`,
    params,
  );
  const total = countResult.rows[0]?.total ?? 0;

  if (total === 0 || query.offset >= total) {
    return { rows: [], total };
  }

  const limitParam = params.length + 1;
  const offsetParam = params.length + 2;

  const listResult = await pool.query<TestCaseRow>(
    `SELECT
       tc.id,
       tc.case_no AS "caseNo",
       tc.title,
       tc.preconditions,
       tc.steps,
       tc.expected_result AS "expectedResult",
       tc.priority,
       tc.tags,
       EXISTS (
         SELECT 1
         FROM test_cases other
         WHERE other.project_id = tc.project_id
           AND other.deleted_at IS NULL
           AND other.title = tc.title
           AND other.id <> tc.id
       ) AS "duplicateTitle",
       tc.created_at AS "createdAt",
       tc.updated_at AS "updatedAt"
     FROM test_cases tc
     WHERE ${whereClause}
     ORDER BY tc.created_at DESC, tc.case_no DESC, tc.id DESC
     LIMIT $${limitParam}
     OFFSET $${offsetParam}`,
    [...params, query.limit, query.offset],
  );

  return { rows: listResult.rows, total };
}

export async function listAllProjectCases(
  pool: Pool,
  filter: ListCasesFilter,
): Promise<TestCaseBaseRow[]> {
  const { whereClause, params } = buildCaseFilterWhere(filter);

  const result = await pool.query<TestCaseBaseRow>(
    `SELECT
       tc.id,
       tc.case_no AS "caseNo",
       tc.title,
       tc.preconditions,
       tc.steps,
       tc.expected_result AS "expectedResult",
       tc.priority,
       tc.tags,
       tc.created_at AS "createdAt",
       tc.updated_at AS "updatedAt"
     FROM test_cases tc
     WHERE ${whereClause}
     ORDER BY tc.created_at DESC, tc.case_no DESC, tc.id DESC`,
    params,
  );

  return result.rows;
}

export async function findCaseById(
  pool: Pool,
  projectId: string,
  caseId: string,
): Promise<TestCaseRow | null> {
  const result = await pool.query<TestCaseRow>(
    `SELECT
       tc.id,
       tc.case_no AS "caseNo",
       tc.title,
       tc.preconditions,
       tc.steps,
       tc.expected_result AS "expectedResult",
       tc.priority,
       tc.tags,
       EXISTS (
         SELECT 1
         FROM test_cases other
         WHERE other.project_id = tc.project_id
           AND other.deleted_at IS NULL
           AND other.title = tc.title
           AND other.id <> tc.id
       ) AS "duplicateTitle",
       tc.created_at AS "createdAt",
       tc.updated_at AS "updatedAt"
     FROM test_cases tc
     WHERE tc.id = $1
       AND tc.project_id = $2
       AND tc.deleted_at IS NULL`,
    [caseId, projectId],
  );
  return result.rows[0] ?? null;
}

export async function updateCaseById(
  client: PoolClient,
  input: UpdateCaseRowInput,
): Promise<TestCaseRow | null> {
  const sets: string[] = [];
  const params: unknown[] = [];

  if (input.title !== undefined) {
    params.push(input.title);
    sets.push(`title = $${params.length}`);
  }
  if (input.preconditions !== undefined) {
    params.push(input.preconditions);
    sets.push(`preconditions = $${params.length}`);
  }
  if (input.steps !== undefined) {
    params.push(JSON.stringify(input.steps));
    sets.push(`steps = $${params.length}::jsonb`);
  }
  if (input.expectedResult !== undefined) {
    params.push(input.expectedResult);
    sets.push(`expected_result = $${params.length}`);
  }
  if (input.priority !== undefined) {
    params.push(input.priority);
    sets.push(`priority = $${params.length}`);
  }
  if (input.tags !== undefined) {
    params.push(input.tags);
    sets.push(`tags = $${params.length}::text[]`);
  }

  params.push(input.updatedBy);
  sets.push(`updated_by = $${params.length}`);
  sets.push("updated_at = now()");

  params.push(input.caseId, input.projectId);
  const idParam = params.length - 1;
  const projectParam = params.length;

  const result = await client.query<TestCaseRow>(
    `WITH updated AS (
       UPDATE test_cases
       SET ${sets.join(", ")}
       WHERE id = $${idParam}
         AND project_id = $${projectParam}
         AND deleted_at IS NULL
       RETURNING
         id,
         project_id,
         case_no,
         title,
         preconditions,
         steps,
         expected_result,
         priority,
         tags,
         created_at,
         updated_at
     )
     SELECT
       u.id,
       u.case_no AS "caseNo",
       u.title,
       u.preconditions,
       u.steps,
       u.expected_result AS "expectedResult",
       u.priority,
       u.tags,
       EXISTS (
         SELECT 1
         FROM test_cases other
         WHERE other.project_id = u.project_id
           AND other.deleted_at IS NULL
           AND other.title = u.title
           AND other.id <> u.id
       ) AS "duplicateTitle",
       u.created_at AS "createdAt",
       u.updated_at AS "updatedAt"
     FROM updated u`,
    params,
  );

  return result.rows[0] ?? null;
}

export async function softDeleteCaseById(
  pool: Pool,
  projectId: string,
  caseId: string,
): Promise<boolean> {
  const result = await pool.query<{ id: string }>(
    `UPDATE test_cases
     SET deleted_at = now()
     WHERE id = $1
       AND project_id = $2
       AND deleted_at IS NULL
     RETURNING id`,
    [caseId, projectId],
  );
  return (result.rowCount ?? 0) > 0;
}
