import type { RequestHandler } from "express";
import type { Pool } from "pg";
import type { components } from "../../../shared/api.ts";
import { UnauthenticatedError } from "../errors.ts";
import { authenticateSession, SESSION_COOKIE_NAME } from "../services/authService.ts";

export type AuthUser = components["schemas"]["User"];

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthUser;
    sessionHash?: Buffer;
  }
}

export function readCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      const value = part.slice(eq + 1).trim();
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

/**
 * Verifies the `sid` cookie by looking up its SHA-256 hash against live rows in `sessions`.
 * Attaches `req.user` and `req.sessionHash` on success, or forwards 401 on missing/invalid/expired cookie.
 * Database errors propagate untouched so `errorHandler` answers 503.
 */
export function createRequireSession(pool: Pool): RequestHandler {
  return async (req, _res, next) => {
    const rawSid = readCookie(req.headers.cookie, SESSION_COOKIE_NAME);
    if (!rawSid) {
      next(new UnauthenticatedError());
      return;
    }

    const session = await authenticateSession(pool, rawSid);
    if (!session) {
      next(new UnauthenticatedError());
      return;
    }

    req.user = session.user;
    req.sessionHash = session.sessionHash;
    next();
  };
}
