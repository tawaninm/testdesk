import { Router, type RequestHandler } from "express";
import type { Pool } from "pg";
import type { LogFn } from "../app.ts";
import { UnauthenticatedError } from "../errors.ts";
import { validateBody } from "../middleware/validateBody.ts";
import {
  formatClearSessionCookie,
  formatSessionCookie,
  loginUser,
  logoutSession,
  signupUser,
  type LoginInput,
  type SignupInput,
} from "../services/authService.ts";

export interface AuthRouterDeps {
  pool: Pool;
  log: LogFn;
  requireSession: RequestHandler;
  signupsPerIp: number;
}

export function createAuthRouter({ pool, log, requireSession, signupsPerIp }: AuthRouterDeps): Router {
  const router = Router();

  router.post("/auth/signup", validateBody("post", "/auth/signup"), async (req, res) => {
    const { user, sid } = await signupUser(pool, req.body as SignupInput, req.ip ?? "unknown", signupsPerIp);
    res.setHeader("Set-Cookie", formatSessionCookie(sid));
    res.status(201).json(user);
  });

  router.post("/auth/login", validateBody("post", "/auth/login"), async (req, res) => {
    const ip = req.ip ?? "unknown";
    const { user, sid } = await loginUser(pool, log, req.body as LoginInput, ip);
    res.setHeader("Set-Cookie", formatSessionCookie(sid));
    res.status(200).json(user);
  });

  router.post("/auth/logout", requireSession, async (req, res) => {
    if (!req.sessionHash) {
      throw new UnauthenticatedError();
    }
    await logoutSession(pool, req.sessionHash);
    res.setHeader("Set-Cookie", formatClearSessionCookie());
    res.status(204).end();
  });

  router.get("/auth/me", requireSession, (req, res) => {
    if (!req.user) {
      throw new UnauthenticatedError();
    }
    res.status(200).json(req.user);
  });

  return router;
}
