import { Router } from "express";
import type { Pool } from "pg";
import type { LogFn } from "../app.ts";
import { NotFoundError, UnauthenticatedError } from "../errors.ts";
import { requireProjectOwner } from "../middleware/projectMember.ts";
import { validateBody } from "../middleware/validateBody.ts";
import {
  createToken,
  listTokens,
  revokeToken,
  type ApiTokenInput,
} from "../services/tokenService.ts";

/**
 * API token routes mounted under `/api/projects/:projectId`, owner-only and session-only.
 */
export function createTokensRouter(pool: Pool, log: LogFn): Router {
  const router = Router({ mergeParams: true });

  router.get("/tokens", requireProjectOwner, async (req, res) => {
    if (!req.project) {
      throw new NotFoundError();
    }
    const tokens = await listTokens(pool, req.project.projectId);
    res.status(200).json(tokens);
  });

  router.post(
    "/tokens",
    requireProjectOwner,
    validateBody("post", "/projects/{projectId}/tokens"),
    async (req, res) => {
      if (!req.user || !req.sessionHash) {
        throw new UnauthenticatedError();
      }
      if (!req.project) {
        throw new NotFoundError();
      }
      const created = await createToken(
        pool,
        log,
        req.project.projectId,
        req.user,
        req.sessionHash,
        req.body as ApiTokenInput,
      );
      res.status(201).json(created);
    },
  );

  router.delete("/tokens/:tokenId", requireProjectOwner, async (req, res) => {
    if (!req.user) {
      throw new UnauthenticatedError();
    }
    if (!req.project) {
      throw new NotFoundError();
    }
    const rawTokenId = req.params.tokenId;
    const tokenId = typeof rawTokenId === "string" ? rawTokenId : "";
    await revokeToken(pool, log, req.project.projectId, tokenId, req.user.id);
    res.status(204).end();
  });

  return router;
}
