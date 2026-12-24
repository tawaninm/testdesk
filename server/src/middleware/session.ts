import type { RequestHandler } from "express";
import type { Pool } from "pg";
import type { components } from "../../../shared/api.ts";
import { AppError, UnauthenticatedError } from "../errors.ts";
import { authenticateSession, SESSION_COOKIE_NAME } from "../services/authService.ts";
import { authenticateToken, type TokenScope } from "../services/tokenService.ts";

export type AuthUser = components["schemas"]["User"];

export type RequestCredential =
  | { kind: "none" }
  | { kind: "session"; sid: string }
  | { kind: "token"; token: string };

declare module "express-serve-static-core" {
  interface Request {
    credential?: RequestCredential;
    user?: AuthUser;
    sessionHash?: Buffer;
    tokenScope?: TokenScope;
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

const BEARER_RE = /^bearer(?:\s+(.*))?$/i;

function parseBearerToken(authorization: string | undefined): string | null {
  if (typeof authorization !== "string") return null;
  const match = BEARER_RE.exec(authorization.trim());
  if (!match) return null;
  return match[1] ?? "";
}

function isProjectsPath(path: string): boolean {
  const lower = path.toLowerCase();
  return lower === "/api/projects" || lower.startsWith("/api/projects/");
}

export function isMcpPath(path: string): boolean {
  const lower = path.toLowerCase();
  return lower === "/api/mcp" || lower === "/api/mcp/";
}

/**
 * Decides the single credential of a request before CSRF checks run.
 * Tokens exist under `/api/projects` and `/api/mcp`. `/api/mcp` never accepts a session cookie
 * (cookie alone counts as no credential, cookie + bearer is 400 `two_credentials`).
 * Everywhere else (including `/api/auth/*`) an Authorization header means nothing so Origin checks
 * and session-only routes stay unchanged.
 */
export const resolveCredential: RequestHandler = (req, _res, next) => {
  const sid = readCookie(req.headers.cookie, SESSION_COOKIE_NAME);

  if (isMcpPath(req.path)) {
    const bearer = parseBearerToken(req.headers.authorization);
    if (bearer !== null && sid !== null) {
      next(new AppError(400, "two_credentials", "Send either a session cookie or an API token, not both"));
      return;
    }
    req.credential = bearer !== null ? { kind: "token", token: bearer } : { kind: "none" };
    next();
    return;
  }

  if (isProjectsPath(req.path)) {
    const bearer = parseBearerToken(req.headers.authorization);
    if (bearer !== null && sid !== null) {
      next(new AppError(400, "two_credentials", "Send either a session cookie or an API token, not both"));
      return;
    }
    if (bearer !== null) {
      req.credential = { kind: "token", token: bearer };
      next();
      return;
    }
  }

  req.credential = sid !== null ? { kind: "session", sid } : { kind: "none" };
  next();
};

/**
 * Verifies the `sid` cookie by looking up its SHA-256 hash against live rows in `sessions`.
 * Attaches `req.user` and `req.sessionHash` on success, or forwards 401 on missing/invalid/expired cookie.
 * Database errors propagate untouched so `errorHandler` answers 503.
 */
export function createRequireSession(pool: Pool): RequestHandler {
  return async (req, _res, next) => {
    const rawSid = req.credential?.kind === "session" ? req.credential.sid : null;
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

/**
 * Authenticates either a session cookie or a project API token based on `req.credential`.
 * Populates `req.user` (and `req.project` + `req.tokenScope` for tokens, or `req.sessionHash` for sessions).
 */
export function createRequireAuth(pool: Pool): RequestHandler {
  return async (req, _res, next) => {
    const credential = req.credential;
    if (!credential || credential.kind === "none") {
      next(new UnauthenticatedError());
      return;
    }

    if (credential.kind === "session") {
      const session = await authenticateSession(pool, credential.sid);
      if (!session) {
        next(new UnauthenticatedError());
        return;
      }
      req.user = session.user;
      req.sessionHash = session.sessionHash;
      next();
      return;
    }

    const tokenAuth = await authenticateToken(pool, credential.token);
    if (!tokenAuth) {
      next(new UnauthenticatedError());
      return;
    }

    req.user = tokenAuth.user;
    req.project = tokenAuth.project;
    req.tokenScope = tokenAuth.scope;
    next();
  };
}
