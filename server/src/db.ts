import pg from "pg";
import type { LogFn } from "./app.ts";

const CONNECT_TIMEOUT_MS = 5_000;
const QUERY_TIMEOUT_MS = 8_000;

/**
 * The connection pool of the API. A database that is away or silent becomes an error the API answers with 503:
 * pg waits for ever by default, and a lost connection that nobody listens to ends the process.
 */
export function createPool(connectionString: string, { max = 3, log = console.log }: { max?: number; log?: LogFn } = {}): pg.Pool {
  // query_timeout and not statement_timeout: Neon's pooled address refuses the latter as a start-up setting
  const pool = new pg.Pool({
    connectionString,
    max,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
  });
  // The pool listens to a client only while it is idle; a client in a transaction needs its own listener.
  // The query under way fails with the same error, so there is nothing more to do here.
  pool.on("connect", (client) => client.on("error", () => {}));
  pool.on("error", (err: Error & { code?: string }) => {
    log(JSON.stringify({ event: "db_connection_lost", code: err.code ?? null, message: err.message, at: new Date().toISOString() }));
  });
  return pool;
}
