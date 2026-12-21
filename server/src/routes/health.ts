import { Router } from "express";
import type { Pool } from "pg";
import { checkHealth } from "../services/healthService.ts";

export function createHealthRouter(pool: Pool): Router {
  const router = Router();

  router.get("/health", async (_req, res) => {
    const result = await checkHealth(pool);
    res.status(200).json(result);
  });

  return router;
}
