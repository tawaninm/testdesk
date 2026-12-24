import type { Pool } from "pg";
import { withTransaction } from "./projectRepository.ts";
import { insertEmailToken } from "./verificationRepository.ts";

export interface UserRow {
  id: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
}

export interface UserWithPasswordRow extends UserRow {
  passwordHash: string | null;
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
  emailTokenHash?: Buffer;
}

/**
 * Inserts a new user and its initial 7-day session in a single transaction so a partial
 * failure never leaves an orphan user without a session.
 */
export async function createUserWithSession(
  pool: Pool,
  input: CreateUserWithSessionInput,
): Promise<UserRow> {
  return withTransaction(pool, async (client) => {
    const userResult = await client.query<UserRow>(
      `INSERT INTO users (email, password_hash, display_name)
       VALUES ($1, $2, $3)
       RETURNING id, email, display_name AS "displayName", email_verified_at IS NOT NULL AS "emailVerified"`,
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
    if (input.emailTokenHash) {
      await insertEmailToken(client, input.emailTokenHash, user.id);
    }
    return user;
  });
}

export async function findUserByEmail(pool: Pool, email: string): Promise<UserWithPasswordRow | null> {
  const result = await pool.query<UserWithPasswordRow>(
    `SELECT id, email, display_name AS "displayName", email_verified_at IS NOT NULL AS "emailVerified", password_hash AS "passwordHash"
     FROM users
     WHERE lower(email) = lower($1)`,
    [email],
  );
  return result.rows[0] ?? null;
}

/**
 * Starts a session for whoever gave the right password. False when that password is not the account's any more: a login
 * with Google or GitHub can remove it while it is being checked, and ends the sessions there are at that moment.
 * FOR SHARE waits for such a login to finish.
 */
export async function createSessionForPassword(
  pool: Pool,
  sessionHash: Buffer,
  userId: string,
  passwordHash: string,
): Promise<boolean> {
  const result = await pool.query(
    `INSERT INTO sessions (id, user_id, expires_at)
     SELECT $1, id, now() + interval '7 days'
     FROM (SELECT id FROM users WHERE id = $2 AND password_hash = $3 FOR SHARE) AS owner`,
    [sessionHash, userId, passwordHash],
  );
  return result.rowCount === 1;
}

export async function findLiveSessionUser(pool: Pool, sessionHash: Buffer): Promise<UserRow | null> {
  const result = await pool.query<UserRow>(
    `SELECT u.id, u.email, u.display_name AS "displayName", u.email_verified_at IS NOT NULL AS "emailVerified"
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

/**
 * Takes one of the sign-ups an IP may ask for in 15 minutes. Returns null when it got one, otherwise the seconds
 * until the next is free. One request per IP at a time, so a burst gets exactly the limit.
 */
export async function takeSignupAttempt(pool: Pool, ip: string, limit: number): Promise<number | null> {
  return withTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('signup ' || $1))", [ip]);
    await client.query("DELETE FROM signup_attempts WHERE at < now() - interval '15 minutes'");
    const result = await client.query<{ count: number; retrySecs: number | string }>(
      `SELECT count(*)::int AS count,
              coalesce(extract(epoch FROM (min(at) + interval '15 minutes' - now())), 0) AS "retrySecs"
       FROM signup_attempts WHERE ip = $1`,
      [ip],
    );
    const { count, retrySecs } = result.rows[0]!;
    if (count >= limit) return Number(retrySecs);
    await client.query("INSERT INTO signup_attempts (ip) VALUES ($1)", [ip]);
    return null;
  });
}

/** Like takeSignupAttempt, for one of the 30 tries a person has in 15 minutes to add a member. */
export async function takeMemberAttempt(pool: Pool, userId: string, limit: number): Promise<number | null> {
  return withTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('member ' || $1))", [userId]);
    await client.query("DELETE FROM member_attempts WHERE user_id = $1 AND at <= now() - interval '15 minutes'", [userId]);
    const result = await client.query<{ count: number; retrySecs: number | string }>(
      `SELECT count(*)::int AS count,
              coalesce(extract(epoch FROM (min(at) + interval '15 minutes' - now())), 0) AS "retrySecs"
       FROM member_attempts WHERE user_id = $1`,
      [userId],
    );
    const { count, retrySecs } = result.rows[0]!;
    if (count >= limit) return Number(retrySecs);
    await client.query("INSERT INTO member_attempts (user_id) VALUES ($1)", [userId]);
    return null;
  });
}

/** What log-in no longer needs: sessions that have ended, and attempts and mail links older than the time they are counted for. */
export async function deleteExpiredAuthRows(pool: Pool): Promise<void> {
  await pool.query("DELETE FROM sessions WHERE expires_at < now()");
  await pool.query("DELETE FROM login_attempts WHERE at < now() - interval '15 minutes'");
  await pool.query("DELETE FROM email_tokens WHERE created_at < now() - interval '1 hour'");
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
