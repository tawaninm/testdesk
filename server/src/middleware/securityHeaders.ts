import type { RequestHandler } from "express";

/**
 * Sets OWASP-recommended security headers on every response (success and error).
 * Runs first in the middleware stack so early rejections (403, 400, 413, 404, 401) carry them too.
 */
export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  res.setHeader("Cache-Control", "no-store"); // private data: not in the cache of a shared computer
  next();
};
