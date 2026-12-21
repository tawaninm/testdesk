import { Router, type RequestHandler } from "express";
import type { Pool } from "pg";
import { NotImplementedError } from "../errors.ts";
import { requireSession } from "../middleware/session.ts";
import { validateBody } from "../middleware/validateBody.ts";
import { createHealthRouter } from "./health.ts";

const notImplemented: RequestHandler = (_req, _res, next) => {
  next(new NotImplementedError());
};

/**
 * Registers every documented route in contract/openapi.yaml under /api.
 * Order per route: session check (401) -> OpenAPI body validation (400) -> handler (501 until built).
 * Unknown routes fall through to the 404 not_found handler in app.ts.
 */
export function createApiRouter(pool: Pool): Router {
  const router = Router();

  // Public routes (security: [])
  router.use(createHealthRouter(pool));
  router.post("/auth/signup", validateBody("post", "/auth/signup"), notImplemented);
  router.post("/auth/login", validateBody("post", "/auth/login"), notImplemented);

  // Auth (C2)
  router.post("/auth/logout", requireSession, notImplemented);
  router.get("/auth/me", requireSession, notImplemented);

  // Projects and members (C3)
  router.get("/projects", requireSession, notImplemented);
  router.post("/projects", requireSession, validateBody("post", "/projects"), notImplemented);
  router.get("/projects/:projectId", requireSession, notImplemented);
  router.delete("/projects/:projectId", requireSession, notImplemented);
  router.get("/projects/:projectId/members", requireSession, notImplemented);
  router.post(
    "/projects/:projectId/members",
    requireSession,
    validateBody("post", "/projects/{projectId}/members"),
    notImplemented,
  );
  router.delete("/projects/:projectId/members/:userId", requireSession, notImplemented);

  // Test cases (C4) and cases export (C7)
  router.get("/projects/:projectId/cases", requireSession, notImplemented);
  router.post(
    "/projects/:projectId/cases",
    requireSession,
    validateBody("post", "/projects/{projectId}/cases"),
    notImplemented,
  );
  router.get("/projects/:projectId/cases/export", requireSession, notImplemented);
  router.get("/projects/:projectId/cases/:caseId", requireSession, notImplemented);
  router.patch(
    "/projects/:projectId/cases/:caseId",
    requireSession,
    validateBody("patch", "/projects/{projectId}/cases/{caseId}"),
    notImplemented,
  );
  router.delete("/projects/:projectId/cases/:caseId", requireSession, notImplemented);

  // Test runs (C5) and run export (C7)
  router.get("/projects/:projectId/runs", requireSession, notImplemented);
  router.post(
    "/projects/:projectId/runs",
    requireSession,
    validateBody("post", "/projects/{projectId}/runs"),
    notImplemented,
  );
  router.get("/projects/:projectId/runs/:runId", requireSession, notImplemented);
  router.patch(
    "/projects/:projectId/runs/:runId/cases/:runCaseId",
    requireSession,
    validateBody("patch", "/projects/{projectId}/runs/{runId}/cases/{runCaseId}"),
    notImplemented,
  );
  router.post("/projects/:projectId/runs/:runId/close", requireSession, notImplemented);
  router.get("/projects/:projectId/runs/:runId/export", requireSession, notImplemented);

  // Bugs (C6)
  router.get("/projects/:projectId/bugs", requireSession, notImplemented);
  router.post(
    "/projects/:projectId/bugs",
    requireSession,
    validateBody("post", "/projects/{projectId}/bugs"),
    notImplemented,
  );
  router.get("/projects/:projectId/bugs/:bugId", requireSession, notImplemented);
  router.patch(
    "/projects/:projectId/bugs/:bugId",
    requireSession,
    validateBody("patch", "/projects/{projectId}/bugs/{bugId}"),
    notImplemented,
  );
  router.delete("/projects/:projectId/bugs/:bugId", requireSession, notImplemented);
  router.post(
    "/projects/:projectId/bugs/:bugId/transition",
    requireSession,
    validateBody("post", "/projects/{projectId}/bugs/{bugId}/transition"),
    notImplemented,
  );

  // Dashboard (C8)
  router.get("/projects/:projectId/dashboard", requireSession, notImplemented);

  return router;
}
