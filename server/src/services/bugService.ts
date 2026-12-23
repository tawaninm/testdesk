import type { Pool } from "pg";
import type { components, operations } from "../../../shared/api.ts";
import { ConflictError, NotFoundError, ValidationError } from "../errors.ts";
import { insertActivity } from "../repositories/activityRepository.ts";
import {
  createBugRow,
  findBugById,
  findBugByIdempotencyKey,
  findBugStatusById,
  isUniqueViolation,
  listProjectBugs,
  softDeleteBugById,
  transitionBugStatusById,
  updateBugById,
  type BugRow,
  type BugStatus,
  type Severity,
} from "../repositories/bugRepository.ts";
import { withTransaction } from "../repositories/projectRepository.ts";
import { canTransition, nextStatuses, OPEN_BUG_STATUSES } from "./bugStatus.ts";
import { isValidUuid } from "./projectService.ts";

export type Bug = components["schemas"]["Bug"];
export type BugInput = components["schemas"]["BugInput"];
export type BugPatch = components["schemas"]["BugPatch"];
export type TransitionBugInput =
  operations["transitionBug"]["requestBody"]["content"]["application/json"];
export type ListBugsResponse =
  operations["listBugs"]["responses"]["200"]["content"]["application/json"];

export interface ListBugsQuery {
  status?: BugStatus | "not_fixed";
  severity?: Severity;
  page: number;
  pageSize: number;
}

export interface CreateBugOutcome {
  bug: Bug;
  created: boolean;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function formatBug(row: BugRow): Bug {
  return {
    id: row.id,
    key: `BUG-${row.bugNo}`,
    title: row.title,
    stepsToReproduce: row.stepsToReproduce,
    expected: row.expected,
    actual: row.actual,
    severity: row.severity,
    status: row.status,
    runCaseId: row.runCaseId,
    caseTitle: row.caseTitle,
    createdBy: row.createdBy,
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
    allowedTransitions: nextStatuses(row.status),
  };
}

export async function createBug(
  pool: Pool,
  projectId: string,
  userId: string,
  idempotencyKey: string | undefined,
  input: BugInput,
): Promise<CreateBugOutcome> {
  if (!idempotencyKey) {
    throw new ValidationError({ "Idempotency-Key": "is required" });
  }
  if (!isValidUuid(idempotencyKey)) {
    throw new ValidationError({ "Idempotency-Key": "must be a valid UUID" });
  }

  let result;
  try {
    result = await withTransaction(pool, async (client) => {
      const outcome = await createBugRow(client, {
        projectId,
        title: input.title,
        stepsToReproduce: input.stepsToReproduce,
        expected: input.expected,
        actual: input.actual,
        severity: input.severity,
        runCaseId: input.runCaseId ?? null,
        idempotencyKey,
        createdBy: userId,
      });

      if (outcome.kind === "created") {
        await insertActivity(client, {
          projectId,
          kind: "bug_created",
          label: `BUG-${outcome.bug.bugNo} "${outcome.bug.title}"`,
          actorId: userId,
        });
      }

      return outcome;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const winner = await findBugByIdempotencyKey(pool, projectId, idempotencyKey);
      if (winner) {
        return { bug: formatBug(winner), created: false };
      }
    }
    throw err;
  }

  switch (result.kind) {
    case "created":
      return { bug: formatBug(result.bug), created: true };
    case "existing":
      return { bug: formatBug(result.bug), created: false };
    case "invalid_run_case":
      throw new ValidationError({
        runCaseId: "must reference a run case of this project",
      });
    case "not_failed":
      throw new ConflictError("not_failed", "Run case must have result 'fail' to file a bug");
    case "project_not_found":
      throw new NotFoundError();
  }
}

export async function listBugs(
  pool: Pool,
  projectId: string,
  query: ListBugsQuery,
): Promise<ListBugsResponse> {
  const offset = (query.page - 1) * query.pageSize;
  const { rows, total } = await listProjectBugs(pool, {
    projectId,
    statuses: query.status === "not_fixed" ? OPEN_BUG_STATUSES : query.status && [query.status],
    severity: query.severity,
    limit: query.pageSize,
    offset,
  });

  return {
    items: rows.map(formatBug),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function getBug(
  pool: Pool,
  projectId: string,
  bugId: string,
): Promise<Bug> {
  if (!isValidUuid(bugId)) {
    throw new NotFoundError();
  }

  const row = await findBugById(pool, projectId, bugId);
  if (!row) {
    throw new NotFoundError();
  }

  return formatBug(row);
}

export async function updateBug(
  pool: Pool,
  projectId: string,
  bugId: string,
  patch: BugPatch,
): Promise<Bug> {
  if (!isValidUuid(bugId)) {
    throw new NotFoundError();
  }

  const row = await updateBugById(pool, {
    projectId,
    bugId,
    title: patch.title,
    stepsToReproduce: patch.stepsToReproduce,
    expected: patch.expected,
    actual: patch.actual,
    severity: patch.severity,
  });
  if (!row) {
    throw new NotFoundError();
  }

  return formatBug(row);
}

export async function deleteBug(
  pool: Pool,
  projectId: string,
  bugId: string,
): Promise<void> {
  if (!isValidUuid(bugId)) {
    throw new NotFoundError();
  }

  const deleted = await softDeleteBugById(pool, projectId, bugId);
  if (!deleted) {
    throw new NotFoundError();
  }
}

export async function transitionBug(
  pool: Pool,
  projectId: string,
  bugId: string,
  userId: string,
  input: TransitionBugInput,
): Promise<Bug> {
  if (!isValidUuid(bugId)) {
    throw new NotFoundError();
  }

  return withTransaction(pool, async (client) => {
    const currentStatus = await findBugStatusById(client, projectId, bugId);
    if (!currentStatus) {
      throw new NotFoundError();
    }

    if (!canTransition(currentStatus, input.to)) {
      throw new ConflictError(
        "invalid_transition",
        `Cannot transition bug from ${currentStatus} to ${input.to}`,
      );
    }

    const updated = await transitionBugStatusById(client, projectId, bugId, currentStatus, input.to);
    if (updated) {
      await insertActivity(client, {
        projectId,
        kind: "bug_moved",
        label: `BUG-${updated.bugNo} -> ${updated.status}`,
        actorId: userId,
      });
      return formatBug(updated);
    }

    const rereadStatus = await findBugStatusById(client, projectId, bugId);
    if (!rereadStatus) {
      throw new NotFoundError();
    }

    throw new ConflictError(
      "invalid_transition",
      `Cannot transition bug from ${rereadStatus} to ${input.to}`,
    );
  });
}
