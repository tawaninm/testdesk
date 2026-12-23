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

    if (req.tokenScope !== undefined) {
      if (!req.project || projectId.toLowerCase() !== req.project.projectId.toLowerCase()) {
        next(new NotFoundError());
        return;
      }
      next();
      return;
    }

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

/**
 * Deny-by-default allowlist of routes under `/projects/:projectId` that API tokens may reach.
 * Any route added later stays closed to tokens until explicitly listed here.
 */
const TOKEN_OPEN_PROJECT_ROUTES: readonly { method: string; path: RegExp }[] = [
  { method: "GET", path: /^\/$/ },
  { method: "GET", path: /^\/dashboard$/i },
  { method: "GET", path: /^\/cases$/i },
  { method: "POST", path: /^\/cases$/i },
  { method: "GET", path: /^\/cases\/export$/i },
  { method: "GET", path: /^\/cases\/[^/]+$/i },
  { method: "PATCH", path: /^\/cases\/[^/]+$/i },
  { method: "GET", path: /^\/runs$/i },
  { method: "POST", path: /^\/runs$/i },
  { method: "GET", path: /^\/runs\/[^/]+$/i },
  { method: "GET", path: /^\/runs\/[^/]+\/export$/i },
  { method: "PATCH", path: /^\/runs\/[^/]+\/cases\/[^/]+$/i },
  { method: "POST", path: /^\/runs\/[^/]+\/close$/i },
  { method: "GET", path: /^\/bugs$/i },
  { method: "POST", path: /^\/bugs$/i },
  { method: "GET", path: /^\/bugs\/[^/]+$/i },
  { method: "PATCH", path: /^\/bugs\/[^/]+$/i },
  { method: "POST", path: /^\/bugs\/[^/]+\/transition$/i },
];

function normalizeSubpath(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

/**
 * Enforces token route allowlist (`token_not_allowed`) and read-only scope (`token_read_only`)
 * on routes under `/api/projects/:projectId`. Runs after `requireProjectMember` and before validation.
 */
export const requireProjectTokenAllowed: RequestHandler = (req, _res, next) => {
  if (req.tokenScope === undefined) {
    next();
    return;
  }

  const method = req.method.toUpperCase();
  const subpath = normalizeSubpath(req.path);
  const allowed = TOKEN_OPEN_PROJECT_ROUTES.some(
    (route) => route.method === method && route.path.test(subpath),
  );

  if (!allowed) {
    next(new ForbiddenError("token_not_allowed", "API tokens cannot perform this action"));
    return;
  }

  if (req.tokenScope === "read" && method !== "GET") {
    next(new ForbiddenError("token_read_only", "This API token has read-only scope"));
    return;
  }

  next();
};

/**
 * Rejects API tokens on collection routes they may never call (such as `POST /projects`).
 */
export const rejectToken: RequestHandler = (req, _res, next) => {
  if (req.tokenScope !== undefined) {
    next(new ForbiddenError("token_not_allowed", "API tokens cannot perform this action"));
    return;
  }

  next();
};
