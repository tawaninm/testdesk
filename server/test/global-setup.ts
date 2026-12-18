// Gives the integration tests an empty database with every migration applied.
// CI sets TEST_DATABASE_URL to its Postgres service; on a machine without Postgres, PGlite runs in-process.
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import pg from "pg";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
    poolMax: number;
  }
}

// Wiping the schema is only allowed on a throwaway database, never on Neon
const THROWAWAY_HOSTS = new Set(["localhost", "127.0.0.1", "postgres"]);

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

export default async function setup(project: TestProject) {
  let url = process.env.TEST_DATABASE_URL;
  let poolMax = 10;
  let stop = async () => {};

  if (!url) {
    const { PGlite } = await import("@electric-sql/pglite");
    const { PGLiteSocketServer } = await import("@electric-sql/pglite-socket");
    const db = await PGlite.create();
    const port = await freePort();
    const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1" });
    await server.start();
    url = `postgres://postgres@127.0.0.1:${port}/postgres?sslmode=disable`;
    poolMax = 1; // PGlite is one connection; concurrency cases get their real check on CI Postgres
    stop = async () => {
      await server.stop();
      await db.close();
    };
  }

  const host = new URL(url).hostname;
  if (!THROWAWAY_HOSTS.has(host)) throw new Error(`refusing to wipe database on ${host}; tests run only on a throwaway Postgres`);

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query("drop schema if exists public cascade; create schema public");
  for (const file of readdirSync("db/migrations").filter((f) => f.endsWith(".sql")).sort()) {
    await client.query(readFileSync(`db/migrations/${file}`, "utf8"));
  }
  await client.end();

  project.provide("databaseUrl", url);
  project.provide("poolMax", poolMax);
  return stop;
}
