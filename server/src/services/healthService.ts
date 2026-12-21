import type { Pool } from "pg";
import { ServiceUnavailableError } from "../errors.ts";
import { pingDatabase } from "../repositories/healthRepository.ts";

export async function checkHealth(pool: Pool): Promise<{ ok: true }> {
  try {
    await pingDatabase(pool);
    return { ok: true };
  } catch (err) {
    throw new ServiceUnavailableError("Service temporarily unavailable", err);
  }
}
