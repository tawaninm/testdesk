import { Router } from "express";
import type { Pool } from "pg";
import { NotFoundError } from "../errors.ts";
import { getDashboard } from "../services/dashboardService.ts";

/**
 * Dashboard route mounted under `/api/projects/:projectId` after `requireSession`
 * and `requireProjectMember`.
 */
export function createDashboardRouter(pool: Pool): Router {
  const router = Router({ mergeParams: true });

  router.get("/dashboard", async (req, res) => {
    if (!req.project) {
      throw new NotFoundError();
    }
    const dashboard = await getDashboard(pool, req.project.projectId);
    res.status(200).json(dashboard);
  });

  return router;
}
