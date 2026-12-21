import { Router } from "express";
import type { Pool } from "pg";
import { NotFoundError, UnauthenticatedError } from "../errors.ts";
import { validateBody, validateQuery } from "../middleware/validateBody.ts";
import {
  createCase,
  deleteCase,
  getCase,
  listCases,
  updateCase,
  type ListCasesQuery,
  type TestCaseInput,
  type TestCasePatch,
} from "../services/caseService.ts";

/**
 * Test case routes mounted under `/api/projects/:projectId` after `requireSession`
 * and `requireProjectMember`.
 */
export function createCasesRouter(pool: Pool): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/cases",
    validateQuery("get", "/projects/{projectId}/cases"),
    async (req, res) => {
      if (!req.project) {
        throw new NotFoundError();
      }
      const query = req.validatedQuery as unknown as ListCasesQuery;
      const page = await listCases(pool, req.project.projectId, query);
      res.status(200).json(page);
    },
  );

  router.post(
    "/cases",
    validateBody("post", "/projects/{projectId}/cases"),
    async (req, res) => {
      if (!req.user) {
        throw new UnauthenticatedError();
      }
      if (!req.project) {
        throw new NotFoundError();
      }
      const created = await createCase(
        pool,
        req.project.projectId,
        req.user.id,
        req.body as TestCaseInput,
      );
      res.status(201).json(created);
    },
  );

  router.get("/cases/:caseId", async (req, res) => {
    if (!req.project) {
      throw new NotFoundError();
    }
    const rawCaseId = req.params.caseId;
    const caseId = typeof rawCaseId === "string" ? rawCaseId : "";
    const testCase = await getCase(pool, req.project.projectId, caseId);
    res.status(200).json(testCase);
  });

  router.patch(
    "/cases/:caseId",
    validateBody("patch", "/projects/{projectId}/cases/{caseId}"),
    async (req, res) => {
      if (!req.user) {
        throw new UnauthenticatedError();
      }
      if (!req.project) {
        throw new NotFoundError();
      }
      const rawCaseId = req.params.caseId;
      const caseId = typeof rawCaseId === "string" ? rawCaseId : "";
      const updated = await updateCase(
        pool,
        req.project.projectId,
        caseId,
        req.user.id,
        req.body as TestCasePatch,
      );
      res.status(200).json(updated);
    },
  );

  router.delete("/cases/:caseId", async (req, res) => {
    if (!req.project) {
      throw new NotFoundError();
    }
    const rawCaseId = req.params.caseId;
    const caseId = typeof rawCaseId === "string" ? rawCaseId : "";
    await deleteCase(pool, req.project.projectId, caseId);
    res.status(204).end();
  });

  return router;
}
