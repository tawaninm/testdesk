import { Router, type RequestHandler } from "express";
import type { Pool } from "pg";
import { ForbiddenError, NotFoundError, UnauthenticatedError } from "../errors.ts";
import { rejectToken, requireProjectOwner } from "../middleware/projectMember.ts";
import { validateBody } from "../middleware/validateBody.ts";
import { limitMemberTries } from "../services/authService.ts";
import {
  addMember,
  createProject,
  deleteProject,
  getProject,
  listMembers,
  listProjects,
  removeMember,
  type AddMemberInput,
  type ProjectInput,
} from "../services/projectService.ts";

export interface ProjectsRouterDeps {
  pool: Pool;
  requireAuth: RequestHandler;
}

/**
 * Collection routes for `/api/projects` (session or API token, not scoped to one projectId).
 */
export function createProjectsRouter({ pool, requireAuth }: ProjectsRouterDeps): Router {
  const router = Router();

  router.get("/projects", requireAuth, async (req, res) => {
    if (!req.user) {
      throw new UnauthenticatedError();
    }
    if (req.tokenScope !== undefined && !req.project) {
      throw new UnauthenticatedError();
    }
    const onlyProjectId = req.tokenScope !== undefined ? req.project?.projectId : undefined;
    const projects = await listProjects(pool, req.user.id, onlyProjectId);
    res.status(200).json(projects);
  });

  router.post("/projects", requireAuth, rejectToken, validateBody("post", "/projects"), async (req, res) => {
    if (!req.user) {
      throw new UnauthenticatedError();
    }
    const project = await createProject(pool, req.user.id, req.body as ProjectInput);
    res.status(201).json(project);
  });

  return router;
}

/**
 * Project and member routes mounted under `/api/projects/:projectId` after `requireSession`
 * and `requireProjectMember`.
 */
export function createProjectScopedRouter(pool: Pool): Router {
  const router = Router({ mergeParams: true });

  router.get("/", async (req, res) => {
    if (!req.project) {
      throw new NotFoundError();
    }
    const project = await getProject(pool, req.project.projectId, req.project.role);
    res.status(200).json(project);
  });

  router.delete("/", requireProjectOwner, async (req, res) => {
    if (!req.project) {
      throw new NotFoundError();
    }
    await deleteProject(pool, req.project.projectId);
    res.status(204).end();
  });

  router.get("/members", async (req, res) => {
    if (!req.project) {
      throw new NotFoundError();
    }
    const members = await listMembers(pool, req.project.projectId);
    res.status(200).json(members);
  });

  router.post(
    "/members",
    requireProjectOwner,
    validateBody("post", "/projects/{projectId}/members"),
    async (req, res) => {
      if (!req.project) {
        throw new NotFoundError();
      }
      if (!req.user) {
        throw new UnauthenticatedError();
      }
      if (!req.user.emailVerified) { // before anything is looked up: the answer tells nothing about the address
        throw new ForbiddenError("own_email_not_verified", "Verify your own email first");
      }
      await limitMemberTries(pool, req.user.id);
      const member = await addMember(pool, req.project.projectId, req.body as AddMemberInput);
      res.status(201).json(member);
    },
  );

  router.delete("/members/:userId", requireProjectOwner, async (req, res) => {
    if (!req.user) {
      throw new UnauthenticatedError();
    }
    if (!req.project) {
      throw new NotFoundError();
    }
    const rawUserId = req.params.userId;
    const targetUserId = typeof rawUserId === "string" ? rawUserId : "";
    await removeMember(pool, req.project.projectId, req.user.id, targetUserId);
    res.status(204).end();
  });

  return router;
}
