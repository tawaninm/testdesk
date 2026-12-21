import express, { type Express } from "express";
import type { Pool } from "pg";
import { csrfOrigin } from "./middleware/csrfOrigin.ts";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.ts";
import { securityHeaders } from "./middleware/securityHeaders.ts";
import { createApiRouter } from "./routes/index.ts";

export interface AppConfig {
  pool: Pool;
  /** Origin of the web app, e.g. https://testdesk.vercel.app. Mutating requests must send it (CSRF guard). */
  origin: string;
}

const MAX_JSON_BODY_BYTES = 100 * 1024;

/**
 * Builds the API. Contract: contract/openapi.yaml, mounted under /api.
 * Middleware order: headers -> CSRF Origin (403) -> JSON parse (400) / 100 KB limit (413)
 * -> API routes (session 401 -> schema validation 400 -> handler) -> 404 not_found -> errorHandler.
 */
export function createApp(config: AppConfig): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(securityHeaders);
  app.use(csrfOrigin(config.origin));
  app.use(express.json({ limit: MAX_JSON_BODY_BYTES, strict: false }));

  app.use("/api", createApiRouter(config.pool));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
