import type { RequestHandler } from "express";
import type { Pool } from "pg";
import { ForbiddenError, NotFoundError, UnauthenticatedError } from "../errors.ts";
import { checkProjectMembership, type ProjectMembership } from "../services/projectService.ts";

export type { ProjectMembership };

declare module "express-serve-static-core" {
  interface Request {
    project?: ProjectMembership;
  }
}

/**
 * Single membership guard for all routes under `/api/projects/:projectId`.
 * Rejects malformed UUIDs, missing projects, soft-deleted projects, and non-members
 * with the same 404 `not_found` response so project IDs never leak.
 * Attaches `req.project = { projectId, role }` for downstream middleware and handlers.
 */
export function createRequireProjectMember(pool: Pool): RequestHandler {
  return async (req, _res, next) => {
    if (!req.user) {
      next(new UnauthenticatedError());
      return;
    }

    const rawProjectId = req.params.projectId;
    const projectId = typeof rawProjectId === "string" ? rawProjectId : "";

    const membership = await checkProjectMembership(pool, projectId, req.user.id);
    if (!membership) {
      next(new NotFoundError());
      return;
    }

    req.project = membership;
    next();
  };
}

/**
 * Restricts a project-scoped route to project owners. Must run after `requireProjectMember`.
 */
export const requireProjectOwner: RequestHandler = (req, _res, next) => {
  if (!req.project) {
    next(new NotFoundError());
    return;
  }

  if (req.project.role !== "owner") {
    next(new ForbiddenError("forbidden", "Owner role required"));
    return;
  }

  next();
};
