import { Router } from "express";
import type { Pool } from "pg";
import { NotFoundError, UnauthenticatedError } from "../errors.ts";
import { validateBody, validateQuery } from "../middleware/validateBody.ts";
import {
  createBug,
  deleteBug,
  getBug,
  listBugs,
  transitionBug,
  updateBug,
  type BugInput,
  type BugPatch,
  type ListBugsQuery,
  type TransitionBugInput,
} from "../services/bugService.ts";

/**
 * Bug report routes mounted under `/api/projects/:projectId` after `requireSession`
 * and `requireProjectMember`.
 */
export function createBugsRouter(pool: Pool): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/bugs",
    validateQuery("get", "/projects/{projectId}/bugs"),
    async (req, res) => {
      if (!req.project) {
        throw new NotFoundError();
      }
      const query = req.validatedQuery as unknown as ListBugsQuery;
      const page = await listBugs(pool, req.project.projectId, query);
      res.status(200).json(page);
    },
  );

  router.post(
    "/bugs",
    validateBody("post", "/projects/{projectId}/bugs"),
    async (req, res) => {
      if (!req.user) {
        throw new UnauthenticatedError();
      }
      if (!req.project) {
        throw new NotFoundError();
      }
      const rawKey = req.headers["idempotency-key"];
      const idempotencyKey = typeof rawKey === "string" ? rawKey : undefined;
      const outcome = await createBug(
        pool,
        req.project.projectId,
        req.user.id,
        idempotencyKey,
        req.body as BugInput,
      );
      res.status(outcome.created ? 201 : 200).json(outcome.bug);
    },
  );

  router.get("/bugs/:bugId", async (req, res) => {
    if (!req.project) {
      throw new NotFoundError();
    }
    const rawBugId = req.params.bugId;
    const bugId = typeof rawBugId === "string" ? rawBugId : "";
    const bug = await getBug(pool, req.project.projectId, bugId);
    res.status(200).json(bug);
  });

  router.patch(
    "/bugs/:bugId",
    validateBody("patch", "/projects/{projectId}/bugs/{bugId}"),
    async (req, res) => {
      if (!req.project) {
        throw new NotFoundError();
      }
      const rawBugId = req.params.bugId;
      const bugId = typeof rawBugId === "string" ? rawBugId : "";
      const updated = await updateBug(
        pool,
        req.project.projectId,
        bugId,
        req.body as BugPatch,
      );
      res.status(200).json(updated);
    },
  );

  router.delete("/bugs/:bugId", async (req, res) => {
    if (!req.project) {
      throw new NotFoundError();
    }
    const rawBugId = req.params.bugId;
    const bugId = typeof rawBugId === "string" ? rawBugId : "";
    await deleteBug(pool, req.project.projectId, bugId);
    res.status(204).end();
  });

  router.post(
    "/bugs/:bugId/transition",
    validateBody("post", "/projects/{projectId}/bugs/{bugId}/transition"),
    async (req, res) => {
      if (!req.user) {
        throw new UnauthenticatedError();
      }
      if (!req.project) {
        throw new NotFoundError();
      }
      const rawBugId = req.params.bugId;
      const bugId = typeof rawBugId === "string" ? rawBugId : "";
      const moved = await transitionBug(
        pool,
        req.project.projectId,
        bugId,
        req.user.id,
        req.body as TransitionBugInput,
      );
      res.status(200).json(moved);
    },
  );

  return router;
}
