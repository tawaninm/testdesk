// Applies the files of db/migrations that this database has not had yet, in order: npm run migrate
// DATABASE_URL says where. All of them or none: a file that fails leaves the database as it was.
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query("begin");
  await client.query("set local lock_timeout = '3s'"); // a table in use: give up, instead of holding up every request behind us
  await client.query("select pg_advisory_xact_lock(hashtext('testdesk migrations'))"); // two deploys at once: the second waits
  await client.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
  const { rows } = await client.query<{ name: string }>("select name from schema_migrations");
  const done = new Set(rows.map((r) => r.name));
  const files = readdirSync("db/migrations").filter((f) => f.endsWith(".sql") && !done.has(f)).sort();
  for (const file of files) {
    await client.query(readFileSync(`db/migrations/${file}`, "utf8"));
    await client.query("insert into schema_migrations (name) values ($1)", [file]);
  }
  await client.query("commit");
  console.log(files.length ? `applied ${files.join(", ")}` : "nothing to apply");
} finally {
  await client.end(); // an open transaction is rolled back with the connection
}
