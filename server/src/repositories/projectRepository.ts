import type { Pool, PoolClient } from "pg";
import type { components } from "../../../shared/api.ts";
import { isDatabaseUnavailableError } from "../errors.ts";

export type Role = components["schemas"]["Role"];
export type BugStatus = components["schemas"]["BugStatus"];

export interface ProjectRow {
  id: string;
  name: string;
  description: string;
  createdAt: Date | string;
}

export interface ProjectSummaryRow extends ProjectRow {
  myRole: Role;
  openBugs: number;
  lastRunAt: Date | string | null;
}

export interface MemberRow {
  userId: string;
  email: string;
  displayName: string;
  role: Role;
}

export interface UserBasicRow {
  id: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
}

export interface LockedProjectRow {
  id: string;
  deletedAt: Date | string | null;
}

export interface MemberRoleRow {
  userId: string;
  role: Role;
}

export interface CreateProjectRowInput {
  name: string;
  description: string;
  createdBy: string;
}

/**
 * Runs a callback inside a single database transaction using one checked-out client.
 * Never call pool.query() inside fn (deadlocks when poolMax = 1 under PGlite).
 */
export async function withTransaction<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    // A connection that is lost or silent is thrown away; closing it rolls the transaction back.
    broken = isDatabaseUnavailableError(err);
    if (!broken) {
      try {
        await client.query("ROLLBACK");
      } catch {
        broken = true; // and preserve the original failure
      }
    }
    throw err;
  } finally {
    client.release(broken);
  }
}

export async function findProjectMembership(
  pool: Pool,
  projectId: string,
  userId: string,
): Promise<Role | null> {
  const result = await pool.query<{ role: Role }>(
    `SELECT m.role
     FROM members m
     JOIN projects p ON p.id = m.project_id
     WHERE m.project_id = $1
       AND m.user_id = $2
       AND p.deleted_at IS NULL`,
    [projectId, userId],
  );
  return result.rows[0]?.role ?? null;
}

export async function createProjectWithOwner(
  pool: Pool,
  input: CreateProjectRowInput,
): Promise<ProjectRow> {
  return withTransaction(pool, async (client) => {
    const projectResult = await client.query<ProjectRow>(
      `INSERT INTO projects (name, description, created_by)
       VALUES ($1, $2, $3)
       RETURNING id, name, description, created_at AS "createdAt"`,
      [input.name, input.description, input.createdBy],
    );
    const project = projectResult.rows[0];
    if (!project) {
      throw new Error("INSERT INTO projects returned no row");
    }

    await client.query(
      `INSERT INTO members (project_id, user_id, role)
       VALUES ($1, $2, 'owner')`,
      [project.id, input.createdBy],
    );

    return project;
  });
}

export async function listUserProjects(
  pool: Pool,
  userId: string,
  openStatuses: readonly BugStatus[],
  onlyProjectId?: string,
): Promise<ProjectSummaryRow[]> {
  const result = await pool.query<ProjectSummaryRow>(
    `SELECT
       p.id,
       p.name,
       p.description,
       m.role AS "myRole",
       p.created_at AS "createdAt",
       (
         SELECT count(*)::int
         FROM bugs b
         WHERE b.project_id = p.id
           AND b.deleted_at IS NULL
           AND b.status = ANY($2::text[])
       ) AS "openBugs",
       (
         SELECT max(r.created_at)
         FROM runs r
         WHERE r.project_id = p.id
       ) AS "lastRunAt"
     FROM members m
     JOIN projects p ON p.id = m.project_id
     WHERE m.user_id = $1
       AND p.deleted_at IS NULL
       AND ($3::uuid IS NULL OR p.id = $3)
     ORDER BY p.created_at DESC`,
    [userId, openStatuses, onlyProjectId ?? null],
  );
  return result.rows;
}

export async function findActiveProjectById(
  pool: Pool,
  projectId: string,
): Promise<ProjectRow | null> {
  const result = await pool.query<ProjectRow>(
    `SELECT id, name, description, created_at AS "createdAt"
     FROM projects
     WHERE id = $1 AND deleted_at IS NULL`,
    [projectId],
  );
  return result.rows[0] ?? null;
}

export async function softDeleteProject(
  pool: Pool,
  projectId: string,
): Promise<boolean> {
  const result = await pool.query<{ id: string }>(
    `UPDATE projects
     SET deleted_at = now()
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING id`,
    [projectId],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function listProjectMembers(
  pool: Pool,
  projectId: string,
): Promise<MemberRow[]> {
  const result = await pool.query<MemberRow>(
    `SELECT
       m.user_id AS "userId",
       u.email,
       u.display_name AS "displayName",
       m.role
     FROM members m
     JOIN users u ON u.id = m.user_id
     WHERE m.project_id = $1
     ORDER BY m.added_at ASC, u.id ASC`,
    [projectId],
  );
  return result.rows;
}

export async function findUserByEmailIgnoreCase(
  pool: Pool,
  email: string,
): Promise<UserBasicRow | null> {
  const result = await pool.query<UserBasicRow>(
    `SELECT id, email, display_name AS "displayName", email_verified_at IS NOT NULL AS "emailVerified"
     FROM users
     WHERE lower(email) = lower($1)`,
    [email],
  );
  return result.rows[0] ?? null;
}

export async function insertMember(
  pool: Pool,
  projectId: string,
  userId: string,
  role: Role,
): Promise<void> {
  await pool.query(
    `INSERT INTO members (project_id, user_id, role)
     VALUES ($1, $2, $3)`,
    [projectId, userId, role],
  );
}

export async function lockProjectRow(
  client: PoolClient,
  projectId: string,
): Promise<LockedProjectRow | null> {
  const result = await client.query<LockedProjectRow>(
    `SELECT id, deleted_at AS "deletedAt"
     FROM projects
     WHERE id = $1
     FOR UPDATE`,
    [projectId],
  );
  return result.rows[0] ?? null;
}

export async function findMembersForRemovalCheck(
  client: PoolClient,
  projectId: string,
  requesterId: string,
  targetUserId: string,
): Promise<MemberRoleRow[]> {
  const result = await client.query<MemberRoleRow>(
    `SELECT user_id AS "userId", role
     FROM members
     WHERE project_id = $1
       AND (user_id = $2 OR user_id = $3 OR role = 'owner')`,
    [projectId, requesterId, targetUserId],
  );
  return result.rows;
}

export async function deleteMember(
  client: PoolClient,
  projectId: string,
  userId: string,
): Promise<void> {
  await client.query(
    `DELETE FROM members
     WHERE project_id = $1 AND user_id = $2`,
    [projectId, userId],
  );
  // Otherwise the tokens would work again on the day this person is added back
  await client.query(
    `UPDATE api_tokens SET revoked_at = now()
     WHERE project_id = $1 AND created_by = $2 AND revoked_at IS NULL`,
    [projectId, userId],
  );
}
