import { Router, type RequestHandler } from "express";
import type { Pool } from "pg";
import type { LogFn } from "../app.ts";
import { NotImplementedError } from "../errors.ts";
import { createRequireProjectMember } from "../middleware/projectMember.ts";
import { createRequireSession } from "../middleware/session.ts";
import { validateBody } from "../middleware/validateBody.ts";
import { createAuthRouter } from "./auth.ts";
import { createHealthRouter } from "./health.ts";
import { createProjectScopedRouter, createProjectsRouter } from "./projects.ts";

export interface ApiRouterDeps {
  pool: Pool;
  log: LogFn;
}

const notImplemented: RequestHandler = (_req, _res, next) => {
  next(new NotImplementedError());
};

/**
 * Registers every documented route in contract/openapi.yaml under /api.
 * Order for `/api/projects/:projectId` routes:
 *   session (401) -> membership (404) -> owner check where needed (403) -> body validation (400) -> handler.
 * Unknown routes fall through to the 404 not_found handler in app.ts.
 */
export function createApiRouter({ pool, log }: ApiRouterDeps): Router {
  const router = Router();
  const requireSession = createRequireSession(pool);
  const requireProjectMember = createRequireProjectMember(pool);

  // Health (C1), Auth (C2), Projects collection (C3)
  router.use(createHealthRouter(pool));
  router.use(createAuthRouter({ pool, log, requireSession }));
  router.use(createProjectsRouter({ pool, requireSession }));

  // All routes under /api/projects/:projectId pass through one session + membership mount.
  const projectScopedRouter = Router({ mergeParams: true });

  // Project detail & members (C3)
  projectScopedRouter.use(createProjectScopedRouter(pool));

  // Test cases (C4) and cases export (C7)
  projectScopedRouter.get("/cases", notImplemented);
  projectScopedRouter.post("/cases", validateBody("post", "/projects/{projectId}/cases"), notImplemented);
  projectScopedRouter.get("/cases/export", notImplemented);
  projectScopedRouter.get("/cases/:caseId", notImplemented);
  projectScopedRouter.patch(
    "/cases/:caseId",
    validateBody("patch", "/projects/{projectId}/cases/{caseId}"),
    notImplemented,
  );
  projectScopedRouter.delete("/cases/:caseId", notImplemented);

  // Test runs (C5) and run export (C7)
  projectScopedRouter.get("/runs", notImplemented);
  projectScopedRouter.post("/runs", validateBody("post", "/projects/{projectId}/runs"), notImplemented);
  projectScopedRouter.get("/runs/:runId", notImplemented);
  projectScopedRouter.patch(
    "/runs/:runId/cases/:runCaseId",
    validateBody("patch", "/projects/{projectId}/runs/{runId}/cases/{runCaseId}"),
    notImplemented,
  );
  projectScopedRouter.post("/runs/:runId/close", notImplemented);
  projectScopedRouter.get("/runs/:runId/export", notImplemented);

  // Bugs (C6)
  projectScopedRouter.get("/bugs", notImplemented);
  projectScopedRouter.post("/bugs", validateBody("post", "/projects/{projectId}/bugs"), notImplemented);
  projectScopedRouter.get("/bugs/:bugId", notImplemented);
  projectScopedRouter.patch(
    "/bugs/:bugId",
    validateBody("patch", "/projects/{projectId}/bugs/{bugId}"),
    notImplemented,
  );
  projectScopedRouter.delete("/bugs/:bugId", notImplemented);
  projectScopedRouter.post(
    "/bugs/:bugId/transition",
    validateBody("post", "/projects/{projectId}/bugs/{bugId}/transition"),
    notImplemented,
  );

  // Dashboard (C8)
  projectScopedRouter.get("/dashboard", notImplemented);

  router.use("/projects/:projectId", requireSession, requireProjectMember, projectScopedRouter);

  return router;
}
