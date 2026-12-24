import type { Pool } from "pg";
import type { components } from "../../../shared/api.ts";
import { withTransaction, type Role } from "./projectRepository.ts";

export type TokenScope = components["schemas"]["TokenScope"];

export interface TokenRow {
  id: string;
  name: string;
  scope: TokenScope;
  prefix: string;
  createdBy: string;
  createdAt: Date | string;
  lastUsedAt: Date | string | null;
}

export interface InsertTokenRowInput {
  projectId: string;
  name: string;
  scope: TokenScope;
  tokenHash: Buffer;
  prefix: string;
  createdBy: string;
  sessionHash: Buffer;
}

export interface InsertedTokenRow {
  id: string;
  name: string;
  scope: TokenScope;
  prefix: string;
  createdAt: Date | string;
  lastUsedAt: Date | string | null;
}

export interface RevokedTokenRow {
  prefix: string;
  scope: TokenScope;
}

export interface AuthenticatedTokenRow {
  userId: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  projectId: string;
  role: Role;
  scope: TokenScope;
  windowCount: number;
  retrySecs: number;
}

export async function listActiveTokenRows(pool: Pool, projectId: string): Promise<TokenRow[]> {
  const result = await pool.query<TokenRow>(
    `SELECT
       t.id,
       t.name,
       t.scope,
       t.prefix,
       u.display_name AS "createdBy",
       t.created_at AS "createdAt",
       t.last_used_at AS "lastUsedAt"
     FROM api_tokens t
     JOIN users u ON u.id = t.created_by
     WHERE t.project_id = $1
       AND t.revoked_at IS NULL
     ORDER BY t.created_at DESC`,
    [projectId],
  );
  return result.rows;
}

/**
 * Saves a token only while its maker is still logged in and still an owner. The request was allowed a moment ago, and
 * since then an account takeover, a removal or a deletion can have revoked every token there was. The locks wait for
 * such a change to finish (or make it wait for this one), and the second statement sees what it did.
 */
export async function insertTokenRow(
  pool: Pool,
  input: InsertTokenRowInput,
): Promise<InsertedTokenRow | "session_ended" | "not_owner"> {
  return withTransaction(pool, async (client) => {
    await client.query("SELECT 1 FROM projects WHERE id = $1 FOR SHARE", [input.projectId]);
    await client.query("SELECT 1 FROM users WHERE id = $1 FOR SHARE", [input.createdBy]);
    const now = await client.query<{ session: boolean; owner: boolean }>(
      `SELECT
         EXISTS (SELECT 1 FROM sessions WHERE id = $1 AND user_id = $2 AND expires_at > now()) AS session,
         EXISTS (SELECT 1 FROM members m JOIN projects p ON p.id = m.project_id
                 WHERE m.project_id = $3 AND m.user_id = $2 AND m.role = 'owner' AND p.deleted_at IS NULL) AS owner`,
      [input.sessionHash, input.createdBy, input.projectId],
    );
    if (!now.rows[0]?.session) return "session_ended";
    if (!now.rows[0].owner) return "not_owner";

    const result = await client.query<InsertedTokenRow>(
      `INSERT INTO api_tokens (project_id, name, scope, token_hash, prefix, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING
         id,
         name,
         scope,
         prefix,
         created_at AS "createdAt",
         last_used_at AS "lastUsedAt"`,
      [input.projectId, input.name, input.scope, input.tokenHash, input.prefix, input.createdBy],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error("INSERT INTO api_tokens returned no row");
    }
    return row;
  });
}

export async function revokeTokenRow(
  pool: Pool,
  projectId: string,
  tokenId: string,
): Promise<RevokedTokenRow | null> {
  const result = await pool.query<RevokedTokenRow>(
    `UPDATE api_tokens
     SET revoked_at = now()
     WHERE id = $1
       AND project_id = $2
       AND revoked_at IS NULL
     RETURNING prefix, scope`,
    [tokenId, projectId],
  );
  return result.rows[0] ?? null;
}

interface AuthenticatedTokenQueryRow extends Omit<AuthenticatedTokenRow, "retrySecs"> {
  retrySecs: number | string;
}

/**
 * Authenticates a token and counts its request in the 60-second window in a single atomic statement.
 * Capping window_count at limit + 1 prevents 32-bit integer overflow under sustained floods.
 */
export async function authenticateTokenRow(
  pool: Pool,
  tokenHash: Buffer,
  limitPerMinute: number,
): Promise<AuthenticatedTokenRow | null> {
  const result = await pool.query<AuthenticatedTokenQueryRow>(
    `UPDATE api_tokens AS t
     SET
       window_started_at = CASE
         WHEN now() - t.window_started_at > interval '60 seconds' THEN now()
         ELSE t.window_started_at
       END,
       window_count = CASE
         WHEN now() - t.window_started_at > interval '60 seconds' THEN 1
         WHEN t.window_count > $2 THEN t.window_count
         ELSE t.window_count + 1
       END,
       last_used_at = CASE
         WHEN now() - t.window_started_at > interval '60 seconds' OR t.window_count < $2 THEN now()
         ELSE t.last_used_at
       END
     FROM members m
     JOIN projects p ON p.id = m.project_id
     JOIN users u ON u.id = m.user_id
     WHERE t.token_hash = $1
       AND t.revoked_at IS NULL
       AND m.project_id = t.project_id
       AND m.user_id = t.created_by
       AND m.role = 'owner'
       AND p.deleted_at IS NULL
     RETURNING
       u.id AS "userId",
       u.email,
       u.display_name AS "displayName",
       u.email_verified_at IS NOT NULL AS "emailVerified",
       t.project_id AS "projectId",
       m.role,
       t.scope,
       t.window_count AS "windowCount",
       extract(epoch FROM (t.window_started_at + interval '60 seconds' - now()))::double precision AS "retrySecs"`,
    [tokenHash, limitPerMinute],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    ...row,
    retrySecs: Number(row.retrySecs),
  };
}
