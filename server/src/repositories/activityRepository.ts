import type { Pool, PoolClient } from "pg";
import type { components } from "../../../shared/api.ts";

export type ActivityItem = components["schemas"]["Dashboard"]["activity"][number];
export type ActivityKind = ActivityItem["kind"];

export interface InsertActivityInput {
  projectId: string;
  kind: ActivityKind;
  label: string;
  actorId: string;
}

export interface ActivityRow {
  kind: ActivityKind;
  label: string;
  actor: string;
  at: Date | string;
}

/**
 * Inserts one project activity entry inside the caller's existing transaction.
 * Takes `PoolClient` (not `Pool`) so activity rows are always atomic with the change they record.
 */
export async function insertActivity(
  client: PoolClient,
  input: InsertActivityInput,
): Promise<void> {
  await client.query(
    `INSERT INTO activity (project_id, kind, label, actor_id)
     VALUES ($1, $2, $3, $4)`,
    [input.projectId, input.kind, input.label, input.actorId],
  );
}

/**
 * Lists the most recent activity entries for one project, newest first.
 * `id DESC` breaks ties when multiple rows share the same `at` timestamp.
 */
export async function listRecentActivity(
  pool: Pool,
  projectId: string,
  limit: number,
): Promise<ActivityRow[]> {
  const result = await pool.query<ActivityRow>(
    `SELECT
       a.kind,
       a.label,
       u.display_name AS actor,
       a.at
     FROM activity a
     JOIN users u ON u.id = a.actor_id
     WHERE a.project_id = $1
     ORDER BY a.at DESC, a.id DESC
     LIMIT $2`,
    [projectId, limit],
  );
  return result.rows;
}
