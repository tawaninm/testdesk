import type { Pool } from "pg";

/** Executes a lightweight query to verify database connectivity. */
export async function pingDatabase(pool: Pool): Promise<void> {
  await pool.query("SELECT 1");
}
