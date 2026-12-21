import type { Pool } from "pg";
import type { components, operations } from "../../../shared/api.ts";
import { ConflictError, NotFoundError, ValidationError } from "../errors.ts";
import { insertActivity } from "../repositories/activityRepository.ts";
import { withTransaction } from "../repositories/projectRepository.ts";
import {
  closeRunById,
  createRunWithCases,
  findRunDetail,
  listProjectRuns,
  listRecentProjectRuns,
  updateRunCaseResult,
  type RunCaseRow,
  type RunResultCountRow,
  type RunRow,
} from "../repositories/runRepository.ts";
import { buildCsvBuffer } from "./csv.ts";
import { passRate, type ResultCounts } from "./passRate.ts";
import { isValidUuid } from "./projectService.ts";

const RUN_EXPORT_COLUMNS = [
  "case_title",
  "priority",
  "result",
  "note",
  "updated_by",
  "updated_at",
] as const;

export type RunSummary = components["schemas"]["RunSummary"];
export type RunCase = components["schemas"]["RunCase"];
export type RunDetail = components["schemas"]["RunDetail"];
export type CreateRunInput =
  operations["createRun"]["requestBody"]["content"]["application/json"];
export type SetResultInput =
  operations["setResult"]["requestBody"]["content"]["application/json"];
export type ListRunsResponse =
  operations["listRuns"]["responses"]["200"]["content"]["application/json"];

export interface ListRunsQuery {
  page: number;
  pageSize: number;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function emptyCounts(): ResultCounts {
  return { untested: 0, pass: 0, fail: 0, blocked: 0, skipped: 0 };
}

function countRunCases(cases: readonly RunCaseRow[]): ResultCounts {
  const counts = emptyCounts();
  for (const rc of cases) {
    counts[rc.result] += 1;
  }
  return counts;
}

function formatRunCase(row: RunCaseRow): RunCase {
  return {
    id: row.id,
    caseId: row.caseId,
    title: row.title,
    preconditions: row.preconditions,
    steps: row.steps,
    expectedResult: row.expectedResult,
    priority: row.priority,
    result: row.result,
    note: row.note,
    version: row.version,
    updatedBy: row.updatedBy,
    updatedAt: toIsoString(row.updatedAt),
    bugIds: row.bugIds,
  };
}

function formatRunSummary(row: RunRow, counts: ResultCounts): RunSummary {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    status: row.status,
    counts,
    passRate: passRate(counts),
    createdBy: row.createdBy,
    createdAt: toIsoString(row.createdAt),
    closedAt: row.closedAt === null ? null : toIsoString(row.closedAt),
  };
}

function formatRunDetail(row: RunRow, cases: readonly RunCaseRow[]): RunDetail {
  const counts = countRunCases(cases);
  return {
    ...formatRunSummary(row, counts),
    cases: cases.map(formatRunCase),
  };
}

export async function createRun(
  pool: Pool,
  projectId: string,
  userId: string,
  input: CreateRunInput,
): Promise<RunDetail> {
  const created = await createRunWithCases(pool, {
    projectId,
    name: input.name,
    type: input.type,
    caseIds: input.caseIds,
    createdBy: userId,
  });

  if (created.kind === "invalid_cases") {
    throw new ValidationError({
      caseIds: "must reference active test cases of this project",
    });
  }

  return formatRunDetail(created.run, created.cases);
}

function mapRunSummaries(
  runs: readonly RunRow[],
  counts: readonly RunResultCountRow[],
): RunSummary[] {
  const countsByRun = new Map<string, ResultCounts>();
  for (const row of counts) {
    let entry = countsByRun.get(row.runId);
    if (!entry) {
      entry = emptyCounts();
      countsByRun.set(row.runId, entry);
    }
    entry[row.result] = Number(row.count);
  }

  return runs.map((run) => formatRunSummary(run, countsByRun.get(run.id) ?? emptyCounts()));
}

export async function listRuns(
  pool: Pool,
  projectId: string,
  query: ListRunsQuery,
): Promise<ListRunsResponse> {
  const offset = (query.page - 1) * query.pageSize;
  const { runs, counts, total } = await listProjectRuns(pool, {
    projectId,
    limit: query.pageSize,
    offset,
  });

  return {
    items: mapRunSummaries(runs, counts),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function listRecentRuns(
  pool: Pool,
  projectId: string,
  limit: number,
): Promise<RunSummary[]> {
  const { runs, counts } = await listRecentProjectRuns(pool, projectId, limit);
  return mapRunSummaries(runs, counts);
}

export async function getRun(
  pool: Pool,
  projectId: string,
  runId: string,
): Promise<RunDetail> {
  if (!isValidUuid(runId)) {
    throw new NotFoundError();
  }

  const detail = await findRunDetail(pool, projectId, runId);
  if (!detail) {
    throw new NotFoundError();
  }

  return formatRunDetail(detail.run, detail.cases);
}

export async function setRunCaseResult(
  pool: Pool,
  projectId: string,
  runId: string,
  runCaseId: string,
  userId: string,
  input: SetResultInput,
): Promise<RunCase> {
  if (!isValidUuid(runId) || !isValidUuid(runCaseId)) {
    throw new NotFoundError();
  }

  return withTransaction(pool, async (client) => {
    const outcome = await updateRunCaseResult(client, {
      projectId,
      runId,
      runCaseId,
      result: input.result,
      note: input.note,
      version: input.version,
      updatedBy: userId,
    });

    switch (outcome.kind) {
      case "updated": {
        const caseRef = outcome.caseNo !== null ? `TC-${outcome.caseNo}` : outcome.runCase.title;
        await insertActivity(client, {
          projectId,
          kind: "result_set",
          label: `${caseRef} ${outcome.runCase.result} in ${outcome.runName}`,
          actorId: userId,
        });
        return formatRunCase(outcome.runCase);
      }
      case "not_found":
        throw new NotFoundError();
      case "run_closed":
        throw new ConflictError("run_closed", "Run is closed");
      case "version_conflict":
        throw new ConflictError("version_conflict", "Run case was modified by another request", {
          current: formatRunCase(outcome.current),
        });
    }
  });
}

export async function closeRun(
  pool: Pool,
  projectId: string,
  runId: string,
  userId: string,
): Promise<RunDetail> {
  if (!isValidUuid(runId)) {
    throw new NotFoundError();
  }

  return withTransaction(pool, async (client) => {
    const detail = await closeRunById(client, projectId, runId);
    if (!detail) {
      throw new NotFoundError();
    }

    if (detail.closedNow) {
      await insertActivity(client, {
        projectId,
        kind: "run_closed",
        label: `Closed ${detail.run.name}`,
        actorId: userId,
      });
    }

    return formatRunDetail(detail.run, detail.cases);
  });
}

export async function exportRunCsv(
  pool: Pool,
  projectId: string,
  runId: string,
): Promise<{ filename: string; body: Buffer }> {
  const run = await getRun(pool, projectId, runId);

  const csvRows = run.cases.map((rc) => [
    rc.title,
    rc.priority,
    rc.result,
    rc.note,
    rc.updatedBy ?? "",
    rc.updatedAt,
  ]);

  return {
    filename: `testdesk-run-${run.id}.csv`,
    body: buildCsvBuffer(RUN_EXPORT_COLUMNS, csvRows),
  };
}
