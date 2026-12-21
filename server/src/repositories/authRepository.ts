import type { Pool } from "pg";

export interface UserRow {
  id: string;
  email: string;
  displayName: string;
}

export interface UserWithPasswordRow extends UserRow {
  passwordHash: string;
}

export interface LoginAttemptStats {
  emailCount: number;
  emailRetrySecs: number | null;
  ipCount: number;
  ipRetrySecs: number | null;
}

export interface CreateUserWithSessionInput {
  email: string;
  passwordHash: string;
  displayName: string;
  sessionHash: Buffer;
}

/**
 * Inserts a new user and its initial 7-day session in a single transaction so a partial
 * failure never leaves an orphan user without a session.
 */
export async function createUserWithSession(
  pool: Pool,
  input: CreateUserWithSessionInput,
): Promise<UserRow> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const userResult = await client.query<UserRow>(
      `INSERT INTO users (email, password_hash, display_name)
       VALUES ($1, $2, $3)
       RETURNING id, email, display_name AS "displayName"`,
      [input.email, input.passwordHash, input.displayName],
    );
    const user = userResult.rows[0];
    if (!user) {
      throw new Error("INSERT INTO users returned no row");
    }

    await client.query(
      `INSERT INTO sessions (id, user_id, expires_at)
       VALUES ($1, $2, now() + interval '7 days')`,
      [input.sessionHash, user.id],
    );
    await client.query("COMMIT");
    return user;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Preserve the original failure (e.g. dropped connection or unique violation).
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function findUserByEmail(pool: Pool, email: string): Promise<UserWithPasswordRow | null> {
  const result = await pool.query<UserWithPasswordRow>(
    `SELECT id, email, display_name AS "displayName", password_hash AS "passwordHash"
     FROM users
     WHERE lower(email) = lower($1)`,
    [email],
  );
  return result.rows[0] ?? null;
}

export async function createSession(pool: Pool, sessionHash: Buffer, userId: string): Promise<void> {
  await pool.query(
    `INSERT INTO sessions (id, user_id, expires_at)
     VALUES ($1, $2, now() + interval '7 days')`,
    [sessionHash, userId],
  );
}

export async function findLiveSessionUser(pool: Pool, sessionHash: Buffer): Promise<UserRow | null> {
  const result = await pool.query<UserRow>(
    `SELECT u.id, u.email, u.display_name AS "displayName"
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.id = $1 AND s.expires_at > now()`,
    [sessionHash],
  );
  return result.rows[0] ?? null;
}

export async function deleteSession(pool: Pool, sessionHash: Buffer): Promise<void> {
  await pool.query("DELETE FROM sessions WHERE id = $1", [sessionHash]);
}

interface LoginAttemptStatsRow {
  emailCount: number;
  emailRetrySecs: number | string | null;
  ipCount: number;
  ipRetrySecs: number | string | null;
}

/**
 * Counts login attempts in the last 15 minutes for lower(email) and for the client IP
 * (including any in-flight attempt already inserted), along with seconds until the oldest
 * counted attempt exits the 15-minute window.
 */
export async function getLoginAttemptStats(
  pool: Pool,
  email: string,
  ip: string,
): Promise<LoginAttemptStats> {
  const result = await pool.query<LoginAttemptStatsRow>(
    `WITH email_window AS (
       SELECT
         count(*)::int AS cnt,
         extract(epoch FROM (min(at) + interval '15 minutes' - now()))::double precision AS retry_secs
       FROM login_attempts
       WHERE lower(email) = lower($1)
         AND at > now() - interval '15 minutes'
     ),
     ip_window AS (
       SELECT
         count(*)::int AS cnt,
         extract(epoch FROM (min(at) + interval '15 minutes' - now()))::double precision AS retry_secs
       FROM login_attempts
       WHERE ip = $2
         AND at > now() - interval '15 minutes'
     )
     SELECT
       e.cnt AS "emailCount",
       e.retry_secs AS "emailRetrySecs",
       i.cnt AS "ipCount",
       i.retry_secs AS "ipRetrySecs"
     FROM email_window e, ip_window i`,
    [email, ip],
  );

  const row = result.rows[0];
  return {
    emailCount: row?.emailCount ?? 0,
    emailRetrySecs: row?.emailRetrySecs === null || row?.emailRetrySecs === undefined ? null : Number(row.emailRetrySecs),
    ipCount: row?.ipCount ?? 0,
    ipRetrySecs: row?.ipRetrySecs === null || row?.ipRetrySecs === undefined ? null : Number(row.ipRetrySecs),
  };
}

export async function insertLoginAttempt(pool: Pool, email: string, ip: string): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO login_attempts (email, ip, at)
     VALUES ($1, $2, now())
     RETURNING id`,
    [email, ip],
  );
  const row = result.rows[0];
  if (!row) {
    throw new Error("INSERT INTO login_attempts returned no row");
  }
  return String(row.id);
}

export async function deleteLoginAttempt(pool: Pool, id: string): Promise<void> {
  await pool.query(
    `DELETE FROM login_attempts WHERE id = $1`,
    [id],
  );
}
