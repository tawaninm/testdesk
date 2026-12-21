import { Router } from "express";
import type { Pool } from "pg";
import { NotFoundError, UnauthenticatedError } from "../errors.ts";
import { validateBody, validateQuery } from "../middleware/validateBody.ts";
import { buildCsvContentDisposition, CSV_CONTENT_TYPE } from "../services/csv.ts";
import {
  closeRun,
  createRun,
  exportRunCsv,
  getRun,
  listRuns,
  setRunCaseResult,
  type CreateRunInput,
  type ListRunsQuery,
  type SetResultInput,
} from "../services/runService.ts";

/**
 * Test run routes mounted under `/api/projects/:projectId` after `requireSession`
 * and `requireProjectMember`.
 */
export function createRunsRouter(pool: Pool): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/runs",
    validateQuery("get", "/projects/{projectId}/runs"),
    async (req, res) => {
      if (!req.project) {
        throw new NotFoundError();
      }
      const query = req.validatedQuery as unknown as ListRunsQuery;
      const page = await listRuns(pool, req.project.projectId, query);
      res.status(200).json(page);
    },
  );

  router.post(
    "/runs",
    validateBody("post", "/projects/{projectId}/runs"),
    async (req, res) => {
      if (!req.user) {
        throw new UnauthenticatedError();
      }
      if (!req.project) {
        throw new NotFoundError();
      }
      const created = await createRun(
        pool,
        req.project.projectId,
        req.user.id,
        req.body as CreateRunInput,
      );
      res.status(201).json(created);
    },
  );

  router.get("/runs/:runId", async (req, res) => {
    if (!req.project) {
      throw new NotFoundError();
    }
    const rawRunId = req.params.runId;
    const runId = typeof rawRunId === "string" ? rawRunId : "";
    const run = await getRun(pool, req.project.projectId, runId);
    res.status(200).json(run);
  });

  router.get("/runs/:runId/export", async (req, res) => {
    if (!req.project) {
      throw new NotFoundError();
    }
    const rawRunId = req.params.runId;
    const runId = typeof rawRunId === "string" ? rawRunId : "";
    const { filename, body } = await exportRunCsv(pool, req.project.projectId, runId);
    res.setHeader("Content-Type", CSV_CONTENT_TYPE);
    res.setHeader("Content-Disposition", buildCsvContentDisposition(filename));
    res.status(200).send(body);
  });

  router.patch(
    "/runs/:runId/cases/:runCaseId",
    validateBody("patch", "/projects/{projectId}/runs/{runId}/cases/{runCaseId}"),
    async (req, res) => {
      if (!req.user) {
        throw new UnauthenticatedError();
      }
      if (!req.project) {
        throw new NotFoundError();
      }
      const rawRunId = req.params.runId;
      const runId = typeof rawRunId === "string" ? rawRunId : "";
      const rawRunCaseId = req.params.runCaseId;
      const runCaseId = typeof rawRunCaseId === "string" ? rawRunCaseId : "";
      const saved = await setRunCaseResult(
        pool,
        req.project.projectId,
        runId,
        runCaseId,
        req.user.id,
        req.body as SetResultInput,
      );
      res.status(200).json(saved);
    },
  );

  router.post("/runs/:runId/close", async (req, res) => {
    if (!req.user) {
      throw new UnauthenticatedError();
    }
    if (!req.project) {
      throw new NotFoundError();
    }
    const rawRunId = req.params.runId;
    const runId = typeof rawRunId === "string" ? rawRunId : "";
    const closed = await closeRun(pool, req.project.projectId, runId, req.user.id);
    res.status(200).json(closed);
  });

  return router;
}
