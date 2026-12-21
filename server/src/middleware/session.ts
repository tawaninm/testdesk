import type { RequestHandler } from "express";
import { UnauthenticatedError } from "../errors.ts";

/**
 * Session guard stub (C1): rejects every authenticated route with 401.
 * Replaced in C2 with SHA-256 session cookie verification against the sessions table.
 */
export const requireSession: RequestHandler = (_req, _res, next) => {
  next(new UnauthenticatedError());
};
