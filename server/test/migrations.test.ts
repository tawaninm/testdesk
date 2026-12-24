// A migration meets the data of the live app, which an empty test database does not have.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { pool } from "./helpers.ts";

const migration = (name: string) => readFileSync(`db/migrations/${name}.sql`, "utf8");

it("002: accounts from before count as verified and keep their password; later ones do not count as verified", async () => {
  const client = await pool.connect();
  try {
    await client.query("begin; create schema before_002; set local search_path to before_002");
    await client.query(migration("001_init"));
    await client.query("insert into users (email, password_hash, display_name, created_at) values ('old@example.test', 'hash', 'Old', '2026-01-02')");
    await client.query("insert into projects (name, created_by) select 'Checkout', id from users");
    await client.query(migration("002_social_login"));
    // As the version of the app that still runs after the migration does it
    await client.query("insert into users (email, password_hash, display_name) values ('new@example.test', 'hash', 'New')");
    const { rows } = await client.query("select email, password_hash, email_verified_at = created_at as verified from users order by email");
    expect(rows).toEqual([
      { email: "new@example.test", password_hash: "hash", verified: null },
      { email: "old@example.test", password_hash: "hash", verified: true },
    ]);
  } finally {
    await client.query("rollback");
    client.release();
  }
});
