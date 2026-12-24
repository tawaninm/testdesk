import type { RequestListener } from "node:http";
import { Router } from "express";
import type { Pool } from "pg";
import type { LogFn } from "../app.ts";
import { createRequireProjectMember, requireProjectTokenAllowed } from "../middleware/projectMember.ts";
import { createRequireAuth, createRequireSession } from "../middleware/session.ts";
import type { Mailer } from "../ports.ts";
import type { ConfiguredProviders } from "../services/oauthService.ts";
import { createAuthRouter } from "./auth.ts";
import { createBugsRouter } from "./bugs.ts";
import { createCasesRouter } from "./cases.ts";
import { createDashboardRouter } from "./dashboard.ts";
import { createHealthRouter } from "./health.ts";
import { createMcpRouter } from "./mcp.ts";
import { createProjectScopedRouter, createProjectsRouter } from "./projects.ts";
import { createRunsRouter } from "./runs.ts";
import { createTokensRouter } from "./tokens.ts";

export interface ApiRouterDeps {
  pool: Pool;
  log: LogFn;
  origin: string;
  signupsPerIp: number;
  providers: ConfiguredProviders;
  oauthPerIp: number;
  mailer?: Mailer;
  dispatch: RequestListener;
}

/**
 * Registers every documented route in contract/openapi.yaml under /api.
 * Order for `/api/projects/:projectId` routes:
 *   auth (401/429) -> membership (404) -> token guards (403) -> owner check where needed (403) -> body validation (400) -> handler.
 * Unknown routes fall through to the 404 not_found handler in app.ts.
 */
export function createApiRouter({ pool, log, origin, signupsPerIp, providers, oauthPerIp, mailer, dispatch }: ApiRouterDeps): Router {
  const router = Router();
  const requireSession = createRequireSession(pool);
  const requireAuth = createRequireAuth(pool);
  const requireProjectMember = createRequireProjectMember(pool);

  // Health (C1), Auth (C2), Projects collection (C3), MCP over HTTP (M2)
  router.use(createHealthRouter(pool));
  router.use(createAuthRouter({ pool, log, origin, requireSession, signupsPerIp, providers, oauthPerIp, mailer }));
  router.use(createProjectsRouter({ pool, requireAuth }));
  router.use("/mcp", createMcpRouter({ requireAuth, dispatch }));

  // All routes under /api/projects/:projectId pass through one auth + membership + token guard mount.
  const projectScopedRouter = Router({ mergeParams: true });

  // Project detail & members (C3)
  projectScopedRouter.use(createProjectScopedRouter(pool));

  // Project API tokens (T1)
  projectScopedRouter.use(createTokensRouter(pool, log));

  // Test cases (C4) and cases export (C7)
  projectScopedRouter.use(createCasesRouter(pool));

  // Test runs (C5) and run export (C7)
  projectScopedRouter.use(createRunsRouter(pool));

  // Bugs (C6)
  projectScopedRouter.use(createBugsRouter(pool));

  // Dashboard (C8)
  projectScopedRouter.use(createDashboardRouter(pool));

  router.use("/projects/:projectId", requireAuth, requireProjectMember, requireProjectTokenAllowed, projectScopedRouter);

  return router;
}
