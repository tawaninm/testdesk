import express, { type Express } from "express";
import type { Pool } from "pg";

export interface AppConfig {
  pool: Pool;
  /** Origin of the web app, e.g. https://testdesk.vercel.app. Mutating requests must send it (CSRF guard). */
  origin: string;
}

/** Builds the API. Contract: contract/openapi.yaml, mounted under /api. */
export function createApp(config: AppConfig): Express {
  void config;
  const app = express();
  // Every route answers 501 until its slice is built (code tickets C1-C8)
  app.use("/api", (_req, res) => {
    res.status(501).json({ error: { code: "not_implemented", message: "not implemented" } });
  });
  return app;
}
