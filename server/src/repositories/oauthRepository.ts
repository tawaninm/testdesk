import type { Pool, PoolClient } from "pg";
import type { Identity, LoginProvider } from "../ports.ts";
import { withTransaction } from "./projectRepository.ts";

// Distinct advisory lock key spaces so locks across concerns never collide,
// and (provider, subject) is always acquired before lower(email).
const LOCK_PROVIDER_SUBJECT = 1;
const LOCK_EMAIL = 2;
const LOCK_OAUTH_ATTEMPT = 3;

export interface CreateOAuthStateInput {
  stateHash: Buffer;
  provider: LoginProvider;
  browserHash: Buffer;
  next: string;
}

export interface CompleteOAuthLoginInput {
  provider: LoginProvider;
  identity: Identity;
  sessionHash: Buffer;
}

export type CompleteOAuthLoginResult =
  | { status: "ok"; userId: string }
  | { status: "unverified" | "taken" };

interface LockedUserRow {
  id: string;
  emailVerified: boolean;
}

/**
 * Takes one of the OAuth starts/callbacks an IP may make in 15 minutes, cleaning up old attempts
 * and expired states on the way. Returns true when allowed, false when over the limit.
 */
export async function takeOAuthAttempt(pool: Pool, ip: string, limit: number): Promise<boolean> {
  return withTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock($1, hashtext($2))", [LOCK_OAUTH_ATTEMPT, ip]);
    await client.query("DELETE FROM oauth_attempts WHERE at < now() - interval '15 minutes'");
    await client.query("DELETE FROM oauth_states WHERE expires_at <= now()");
    const result = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM oauth_attempts WHERE ip = $1",
      [ip],
    );
    if (result.rows[0]!.count >= limit) return false;
    await client.query("INSERT INTO oauth_attempts (ip) VALUES ($1)", [ip]);
    return true;
  });
}

export async function insertOAuthState(pool: Pool, input: CreateOAuthStateInput): Promise<void> {
  await pool.query(
    `INSERT INTO oauth_states (id, provider, browser_hash, next, expires_at)
     VALUES ($1, $2, $3, $4, now() + interval '10 minutes')`,
    [input.stateHash, input.provider, input.browserHash, input.next],
  );
}

/**
 * Atomically consumes a live OAuth state bound to this provider and browser cookie.
 * Returns the validated `next` path if found, or null if missing, expired, wrong provider, or wrong browser.
 */
export async function consumeOAuthState(
  pool: Pool,
  stateHash: Buffer,
  provider: LoginProvider,
  browserHash: Buffer,
): Promise<string | null> {
  const result = await pool.query<{ next: string }>(
    `DELETE FROM oauth_states
     WHERE id = $1
       AND provider = $2
       AND browser_hash = $3
       AND expires_at > now()
     RETURNING next`,
    [stateHash, provider, browserHash],
  );
  return result.rows[0]?.next ?? null;
}

async function lockUserByEmail(client: PoolClient, email: string): Promise<LockedUserRow | null> {
  const result = await client.query<LockedUserRow>(
    `SELECT id, email_verified_at IS NOT NULL AS "emailVerified"
     FROM users
     WHERE lower(email) = lower($1)
     FOR UPDATE`,
    [email],
  );
  return result.rows[0] ?? null;
}

async function insertOAuthAccount(
  client: PoolClient,
  provider: LoginProvider,
  subject: string,
  userId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO oauth_accounts (provider, subject, user_id)
     VALUES ($1, $2, $3)`,
    [provider, subject, userId],
  );
}

async function insertSession(client: PoolClient, sessionHash: Buffer, userId: string): Promise<void> {
  await client.query(
    `INSERT INTO sessions (id, user_id, expires_at)
     VALUES ($1, $2, now() + interval '7 days')`,
    [sessionHash, userId],
  );
}

/**
 * Resolves the account according to the five contract rules, links the provider identity when new,
 * and creates a 7-day session, all inside one transaction.
 */
export async function completeOAuthLogin(
  pool: Pool,
  input: CompleteOAuthLoginInput,
): Promise<CompleteOAuthLoginResult> {
  const { provider, identity, sessionHash } = input;

  return withTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock($1, hashtext($2))", [
      LOCK_PROVIDER_SUBJECT,
      `${provider}:${identity.subject}`,
    ]);
    if (identity.email !== null) {
      await client.query("SELECT pg_advisory_xact_lock($1, hashtext(lower($2)))", [
        LOCK_EMAIL,
        identity.email,
      ]);
    }

    // Rule 1: known (provider, subject) opens that account regardless of current email.
    const linked = await client.query<{ userId: string }>(
      `SELECT user_id AS "userId"
       FROM oauth_accounts
       WHERE provider = $1 AND subject = $2`,
      [provider, identity.subject],
    );
    if (linked.rows[0]) {
      const { userId } = linked.rows[0];
      await insertSession(client, sessionHash, userId);
      return { status: "ok", userId };
    }

    // Rule 2: unlinked login requires a verified email from the provider.
    if (!identity.emailVerified || identity.email === null) {
      return { status: "unverified" };
    }

    let user = await lockUserByEmail(client, identity.email);

    // Rule 5: no account exists yet; insert with ON CONFLICT DO NOTHING in case an ordinary
    // sign-up (which does not take OAuth advisory locks) committed in between.
    if (!user) {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, display_name, email_verified_at)
         VALUES ($1, NULL, $2, now())
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [identity.email, identity.displayName],
      );
      if (inserted.rows[0]) {
        const userId = inserted.rows[0].id;
        await insertOAuthAccount(client, provider, identity.subject, userId);
        await insertSession(client, sessionHash, userId);
        return { status: "ok", userId };
      }

      user = await lockUserByEmail(client, identity.email);
      if (!user) {
        throw new Error("User row not found after email conflict");
      }
    }

    // An address can be given to another person at the provider; the first one's account stays theirs (R1).
    const sameProvider = await client.query("SELECT 1 FROM oauth_accounts WHERE user_id = $1 AND provider = $2", [user.id, provider]);
    if (sameProvider.rows.length > 0) return { status: "taken" };

    // Rule 4: unverified existing account is taken over atomically before creating the new session.
    if (!user.emailVerified) {
      await client.query(
        `UPDATE users
         SET password_hash = NULL,
             display_name = $2,
             email_verified_at = now()
         WHERE id = $1`,
        [user.id, identity.displayName],
      );
      await client.query("DELETE FROM sessions WHERE user_id = $1", [user.id]);
      await client.query("DELETE FROM email_tokens WHERE user_id = $1", [user.id]);
      await client.query("UPDATE api_tokens SET revoked_at = now() WHERE created_by = $1 AND revoked_at IS NULL", [user.id]);
    }

    // Rule 3 (already verified) and Rule 4 (just verified above) both link and create a session.
    await insertOAuthAccount(client, provider, identity.subject, user.id);
    await insertSession(client, sessionHash, user.id);
    return { status: "ok", userId: user.id };
  });
}
