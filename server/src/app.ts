import express, { type Express } from "express";
import type { Pool } from "pg";
import { csrfOrigin } from "./middleware/csrfOrigin.ts";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.ts";
import { securityHeaders } from "./middleware/securityHeaders.ts";
import { rejectUnstorableText } from "./middleware/validateBody.ts";
import { createApiRouter } from "./routes/index.ts";
import { SIGNUPS_PER_IP } from "./services/authService.ts";

export type LogFn = (line: string) => void;

export interface AppConfig {
  pool: Pool;
  /** Origin of the web app, e.g. https://testdesk.vercel.app. Mutating requests must send it (CSRF guard). */
  origin: string;
  /** Structured log sink (one JSON line per call). Defaults to stdout via console.log. */
  log?: LogFn;
  /** Sign-ups allowed from one IP in 15 minutes. Tests, which all come from one address, set it higher. */
  signupsPerIp?: number;
}

const MAX_JSON_BODY_BYTES = 100 * 1024;
const defaultLog: LogFn = (line) => {
  console.log(line);
};

/**
 * Builds the API. Contract: contract/openapi.yaml, mounted under /api.
 * Middleware order: headers -> CSRF Origin (403) -> JSON parse (400) / 100 KB limit (413)
 * -> text Postgres cannot store (400) -> API routes (session 401 -> schema validation 400 -> handler)
 * -> 404 not_found -> errorHandler.
 */
export function createApp(config: AppConfig): Express {
  const app = express();
  const log = config.log ?? defaultLog;

  // ponytail: Vercel sits one proxy hop in front of Express and sets X-Forwarded-For; trust exactly one hop.
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(securityHeaders);
  app.use(csrfOrigin(config.origin));
  app.use(express.json({ limit: MAX_JSON_BODY_BYTES, strict: false }));
  app.use(rejectUnstorableText);

  app.use("/api", createApiRouter({ pool: config.pool, log, signupsPerIp: config.signupsPerIp ?? SIGNUPS_PER_IP }));

  app.use(notFoundHandler);
  app.use(createErrorHandler(log));

  return app;
}
