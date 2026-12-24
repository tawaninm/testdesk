import type { Pool, PoolClient } from "pg";
import type { UserRow } from "./authRepository.ts";
import { withTransaction } from "./projectRepository.ts";

export type VerifyEmailOutcome =
  | { status: "verified"; user: UserRow }
  | { status: "invalid_token" }
  | { status: "missing" };

export type PrepareResendOutcome =
  | { status: "send"; email: string }
  | { status: "already_verified" }
  | { status: "no_mailer"; email: string }
  | { status: "rate_limited"; retrySecs: number }
  | { status: "missing" };

interface LockedResendUserRow {
  id: string;
  email: string;
  emailVerified: boolean;
}

interface ResendCountRow {
  count: number;
  retrySecs: number | string | null;
}

/**
 * Inserts a 30-minute verification token inside the caller's transaction.
 * During sign-up this shares `now()` with `users.created_at`, which is how
 * resend rate limiting tells the sign-up mail apart from "Send again".
 */
export async function insertEmailToken(
  client: PoolClient,
  tokenHash: Buffer,
  userId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO email_tokens (id, user_id, expires_at)
     VALUES ($1, $2, now() + interval '30 minutes')`,
    [tokenHash, userId],
  );
}

/**
 * Confirms the user's email in a single transaction, locking the user row so
 * concurrent OAuth linking and email verification serialize cleanly.
 */
export async function verifyEmailByToken(
  pool: Pool,
  userId: string,
  sessionHash: Buffer,
  tokenHash: Buffer,
): Promise<VerifyEmailOutcome> {
  return withTransaction(pool, async (client) => {
    const locked = await client.query<UserRow>(
      `SELECT id, email, display_name AS "displayName", email_verified_at IS NOT NULL AS "emailVerified"
       FROM users
       WHERE id = $1
       FOR UPDATE`,
      [userId],
    );
    const user = locked.rows[0];
    if (!user) return { status: "missing" };

    // A login with Google or GitHub may have ended this session while we waited for the lock. A statement of its own,
    // because a join in the one above would still see the session as it was before the wait.
    const session = await client.query("SELECT FROM sessions WHERE id = $1 AND expires_at > now()", [sessionHash]);
    if (session.rowCount !== 1) return { status: "missing" };
    if (user.emailVerified) return { status: "verified", user };

    const consumed = await client.query<{ id: Buffer }>(
      `DELETE FROM email_tokens
       WHERE id = $1
         AND user_id = $2
         AND expires_at > now()
       RETURNING id`,
      [tokenHash, user.id],
    );
    if (consumed.rowCount !== 1) return { status: "invalid_token" };

    const updated = await client.query<UserRow>(
      `UPDATE users
       SET email_verified_at = now()
       WHERE id = $1
       RETURNING id, email, display_name AS "displayName", email_verified_at IS NOT NULL AS "emailVerified"`,
      [user.id],
    );
    await client.query("DELETE FROM email_tokens WHERE user_id = $1", [user.id]);

    return { status: "verified", user: updated.rows[0]! };
  });
}

/**
 * Checks verification status and hourly resend limit under the user's row lock,
 * then records the new token before returning so no DB connection is held while sending mail.
 */
export async function prepareVerificationResend(
  pool: Pool,
  userId: string,
  tokenHash: Buffer,
  hasMailer: boolean,
  limitPerHour: number,
): Promise<PrepareResendOutcome> {
  return withTransaction(pool, async (client) => {
    const locked = await client.query<LockedResendUserRow>(
      `SELECT id, email, email_verified_at IS NOT NULL AS "emailVerified"
       FROM users
       WHERE id = $1
       FOR UPDATE`,
      [userId],
    );
    const user = locked.rows[0];
    if (!user) return { status: "missing" };
    if (user.emailVerified) return { status: "already_verified" };
    if (!hasMailer) return { status: "no_mailer", email: user.email };

    await client.query(
      `DELETE FROM email_tokens
       WHERE user_id = $1
         AND created_at <= now() - interval '1 hour'`,
      [user.id],
    );

    const stats = await client.query<ResendCountRow>(
      `SELECT
         count(*)::int AS count,
         extract(epoch FROM (min(et.created_at) + interval '1 hour' - now()))::double precision AS "retrySecs"
       FROM email_tokens et
       JOIN users u ON u.id = et.user_id
       WHERE et.user_id = $1
         AND et.created_at > now() - interval '1 hour'
         AND et.created_at <> u.created_at`,
      [user.id],
    );
    const row = stats.rows[0]!;
    if (row.count >= limitPerHour) {
      return {
        status: "rate_limited",
        retrySecs: row.retrySecs === null ? 3600 : Number(row.retrySecs),
      };
    }

    await insertEmailToken(client, tokenHash, user.id);
    return { status: "send", email: user.email };
  });
}
