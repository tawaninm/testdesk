// A10 (docs/test-plan.md) with the pool production uses: a connection that drops, and a database that never answers.
// The app talks to the test database through a small proxy, so a test can cut the line.
// Own pool only: PGlite has one connection, so the shared pool of helpers.ts must stay unused in this file.
import { connect, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createApp } from "../src/app.ts";
import { createPool } from "../src/db.ts";
import { caseInput, expectError, ORIGIN, PASSWORD, sidFrom, uniqueEmail } from "./helpers.ts";

const listen = (server: Server) => new Promise<number>((resolve) => {
  server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
});

describe("a connection that drops", () => {
  const target = new URL(inject("databaseUrl"));
  const open = new Set<Socket>();
  const logged: string[] = [];
  let cutWhen: string | null = null;
  let pool: Pool;
  let app: ReturnType<typeof createApp>;

  const proxy = createServer((client) => {
    const db = connect(Number(target.port), target.hostname);
    for (const [from, to] of [[client, db], [db, client]] as const) {
      open.add(from);
      from.on("error", () => {}).on("close", () => {
        open.delete(from);
        to.destroy();
      });
    }
    client.on("data", (chunk) => {
      if (cutWhen && chunk.includes(cutWhen)) {
        cutWhen = null;
        client.destroy();
      } else db.write(chunk);
    });
    db.on("data", (chunk) => client.write(chunk));
  });

  beforeAll(async () => {
    const url = new URL(target);
    url.port = String(await listen(proxy));
    const log = (line: string) => logged.push(line);
    pool = createPool(url.href, { max: inject("poolMax"), log });
    app = createApp({ pool, origin: ORIGIN, log, signupsPerIp: Infinity });
  });
  afterAll(async () => {
    await pool.end();
    proxy.close();
  });

  const post = (path: string, body: object, sid = "") =>
    request(app).post(`/api${path}`).set("Origin", ORIGIN).set("Cookie", `sid=${sid}`).send(body);
  const healthy = () => expect.poll(async () => (await request(app).get("/api/health")).status, { timeout: 5000 }).toBe(200);

  it("while idle, it is replaced and noted in the log, and the API goes on", async () => {
    await healthy();
    for (const socket of open) socket.destroy();
    await expect.poll(() => logged.map((l) => (JSON.parse(l) as { event: string }).event)).toContain("db_connection_lost");
    await healthy();
  });

  it("in the middle of a transaction, the request gets 503 and the next one works", async () => {
    const signup = await post("/auth/signup", { email: uniqueEmail(), password: PASSWORD, displayName: "Tester" });
    const sid = sidFrom(signup);
    const { id } = (await post("/projects", { name: "Cut" }, sid)).body as { id: string };
    cutWhen = "next_case_no";
    expectError(await post(`/projects/${id}/cases`, caseInput(), sid), 503, "service_unavailable");
    await healthy();
    const saved = await post(`/projects/${id}/cases`, caseInput(), sid);
    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({ key: "TC-1" });
  });
});

describe("a database that takes the call and never answers", () => {
  const sockets = new Set<Socket>();
  const silent = createServer((socket) => {
    sockets.add(socket.on("error", () => {}));
  });
  let pool: Pool;

  beforeAll(async () => {
    pool = createPool(`postgres://postgres@127.0.0.1:${await listen(silent)}/postgres?sslmode=disable`);
  });
  afterAll(async () => {
    for (const socket of sockets) socket.destroy();
    await pool.end();
    silent.close();
  });

  it("gives 503 within 10 seconds, not a request that hangs", async () => {
    const started = Date.now();
    expectError(await request(createApp({ pool, origin: ORIGIN })).get("/api/health"), 503, "service_unavailable");
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 15_000);
});
