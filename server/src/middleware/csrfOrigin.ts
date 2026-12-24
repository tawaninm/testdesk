import type { RequestHandler } from "express";
import { ForbiddenError } from "../errors.ts";
import { isMcpPath } from "./session.ts";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * CSRF Origin guard (A01): mutating requests must carry an Origin header that matches
 * the configured app origin character-for-character (scheme + host + port), except
 * cookie-free API token requests under `/api/projects` and `/api/mcp` where cookies are ignored.
 * Runs before body parsing, routing, and session checks.
 */
export function csrfOrigin(expectedOrigin: string): RequestHandler {
  return (req, _res, next) => {
    if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    if (req.credential?.kind === "token" || isMcpPath(req.path)) {
      next();
      return;
    }

    const origin = req.headers.origin;
    if (typeof origin !== "string" || origin !== expectedOrigin) {
      next(new ForbiddenError("invalid_origin", "Invalid or missing Origin header"));
      return;
    }

    next();
  };
}
