import type { Pool } from "pg";
import type { components, operations } from "../../../shared/api.ts";
import { NotFoundError } from "../errors.ts";
import { insertActivity } from "../repositories/activityRepository.ts";
import {
  createCaseRow,
  findCaseById,
  listAllProjectCases,
  listProjectCases,
  softDeleteCaseById,
  updateCaseById,
  type ListCasesFilter,
  type TestCaseRow,
} from "../repositories/caseRepository.ts";
import { withTransaction } from "../repositories/projectRepository.ts";
import { buildCsvBuffer } from "./csv.ts";
import { isValidUuid } from "./projectService.ts";
import { toIsoString } from "../rows.ts";

export type TestCase = components["schemas"]["TestCase"];
export type TestCaseInput = components["schemas"]["TestCaseInput"];
export type TestCasePatch = components["schemas"]["TestCasePatch"];
export type ListCasesResponse =
  operations["listCases"]["responses"]["200"]["content"]["application/json"];

export interface ExportCasesQuery {
  q?: string;
  tag?: string;
}

export interface ListCasesQuery extends ExportCasesQuery {
  page: number;
  pageSize: number;
}

const CASE_EXPORT_COLUMNS = [
  "id",
  "title",
  "priority",
  "tags",
  "preconditions",
  "steps",
  "expected_result",
  "updated_at",
] as const;

function normalizeCaseFilter(projectId: string, query: ExportCasesQuery): ListCasesFilter {
  const qPattern =
    query.q !== undefined && query.q.length > 0 ? `%${escapeLikePattern(query.q)}%` : undefined;
  const tag = query.tag !== undefined && query.tag.length > 0 ? query.tag : undefined;
  const caseNo = /^\s*tc-(\d{1,9})\s*$/i.exec(query.q ?? "")?.[1];
  return { projectId, qPattern, tag, caseNo: caseNo === undefined ? undefined : Number(caseNo) };
}

/** Escapes LIKE/ILIKE wildcards (`%`, `_`, `\`) so user search terms match literally. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\_%]/g, "\\$&");
}

function formatCase(row: TestCaseRow): TestCase {
  return {
    id: row.id,
    key: `TC-${row.caseNo}`,
    title: row.title,
    preconditions: row.preconditions,
    steps: row.steps,
    expectedResult: row.expectedResult,
    priority: row.priority,
    tags: row.tags,
    duplicateTitle: Boolean(row.duplicateTitle),
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

export async function createCase(
  pool: Pool,
  projectId: string,
  userId: string,
  input: TestCaseInput,
): Promise<TestCase> {
  const row = await createCaseRow(pool, {
    projectId,
    title: input.title,
    preconditions: input.preconditions ?? "",
    steps: input.steps,
    expectedResult: input.expectedResult,
    priority: input.priority,
    tags: input.tags ?? [],
    createdBy: userId,
  });

  if (!row) {
    throw new NotFoundError();
  }

  return formatCase(row);
}

export async function listCases(
  pool: Pool,
  projectId: string,
  query: ListCasesQuery,
): Promise<ListCasesResponse> {
  const filter = normalizeCaseFilter(projectId, query);
  const offset = (query.page - 1) * query.pageSize;

  const { rows, total } = await listProjectCases(pool, {
    ...filter,
    limit: query.pageSize,
    offset,
  });

  return {
    items: rows.map(formatCase),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function exportCasesCsv(
  pool: Pool,
  projectId: string,
  query: ExportCasesQuery,
): Promise<{ filename: string; body: Buffer }> {
  const rows = await listAllProjectCases(pool, normalizeCaseFilter(projectId, query));

  const csvRows = rows.map((row) => [
    `TC-${row.caseNo}`,
    row.title,
    row.priority,
    row.tags.join(", "),
    row.preconditions,
    row.steps.map((step, index) => `${index + 1}. ${step.action} -> ${step.expected}`).join("\n"),
    row.expectedResult,
    toIsoString(row.updatedAt),
  ]);

  return {
    filename: `testdesk-cases-${projectId}.csv`,
    body: buildCsvBuffer(CASE_EXPORT_COLUMNS, csvRows),
  };
}

export async function getCase(
  pool: Pool,
  projectId: string,
  caseId: string,
): Promise<TestCase> {
  if (!isValidUuid(caseId)) {
    throw new NotFoundError();
  }

  const row = await findCaseById(pool, projectId, caseId);
  if (!row) {
    throw new NotFoundError();
  }

  return formatCase(row);
}

export async function updateCase(
  pool: Pool,
  projectId: string,
  caseId: string,
  userId: string,
  patch: TestCasePatch,
): Promise<TestCase> {
  if (!isValidUuid(caseId)) {
    throw new NotFoundError();
  }

  return withTransaction(pool, async (client) => {
    const row = await updateCaseById(client, {
      projectId,
      caseId,
      updatedBy: userId,
      title: patch.title,
      preconditions: patch.preconditions,
      steps: patch.steps,
      expectedResult: patch.expectedResult,
      priority: patch.priority,
      tags: patch.tags,
    });
    if (!row) {
      throw new NotFoundError();
    }

    await insertActivity(client, {
      projectId,
      kind: "case_edited",
      label: `TC-${row.caseNo} "${row.title}"`,
      actorId: userId,
    });

    return formatCase(row);
  });
}

export async function deleteCase(
  pool: Pool,
  projectId: string,
  caseId: string,
): Promise<void> {
  if (!isValidUuid(caseId)) {
    throw new NotFoundError();
  }

  const deleted = await softDeleteCaseById(pool, projectId, caseId);
  if (!deleted) {
    throw new NotFoundError();
  }
}
