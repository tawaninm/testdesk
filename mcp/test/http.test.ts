// The same tools at one address, /api/mcp, for assistants without the source code. The token of each request decides
// everything: nothing is kept between two requests, and the rules are those of the API behind it.
import { once } from "node:events";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createInProcessFetch } from "../../server/src/adapters/inProcessFetch.ts";
import { createApp } from "../../server/src/app.ts";
import { INSTRUCTIONS } from "../src/instructions.ts";
import { newCase, newProject, ok, ORIGIN, pool, signup, SOCIAL, type S } from "../../server/test/helpers.ts";

const MADE_UP = `td_${"a".repeat(43)}`;
const TOOLS = ["create_case", "file_bug", "get_case", "get_project", "get_run", "list_bugs", "list_cases", "list_runs", "record_result", "start_run"];
const logged: string[] = [];
const cleanup: (() => unknown)[] = [];
let server: Server;
let url = "";

beforeAll(async () => {
  server = createServer(createApp({ pool, origin: ORIGIN, signupsPerIp: Infinity, ...SOCIAL, log: (line) => logged.push(line) }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/mcp`;
});
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step();
});
afterAll(() => {
  server.close();
  server.closeAllConnections();
});

async function connect(token: string) {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  cleanup.push(() => client.close());
  async function raw(name: string, args: Record<string, unknown> = {}) {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content.map((c) => (c.type === "text" ? c.text : "")).join("");
    expect(text).not.toContain(token);
    return { failed: res.isError === true, json: JSON.parse(text) as unknown };
  }
  return {
    client,
    async call<T>(name: string, args?: Record<string, unknown>): Promise<T> {
      const { failed, json } = await raw(name, args);
      if (failed) throw new Error(`${name} failed: ${JSON.stringify(json)}`);
      return json as T;
    },
    async refused(name: string, args?: Record<string, unknown>): Promise<string> {
      const { failed, json } = await raw(name, args);
      expect(failed, JSON.stringify(json)).toBe(true);
      return (json as S["Error"]).error.code;
    },
  };
}

async function project(scope: S["TokenScope"] = "write") {
  const { client: owner } = await signup("Nok");
  const { id } = await newProject(owner);
  const made = ok<S["NewApiToken"]>(await owner.post(`/projects/${id}/tokens`, { name: "Claude Code", scope }), 201);
  return { owner, id, token: made.token, tokenId: made.id };
}

const listTools = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };
const post = (headers: Record<string, string>, body: unknown = listTools) => fetch(url, {
  method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
  headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
});

async function expectRefusal(res: Response, status: number, code: string) {
  const text = await res.text();
  expect(res.status, text).toBe(status);
  expect((JSON.parse(text) as S["Error"]).error.code).toBe(code);
  return text;
}

describe("the tools at /api/mcp", () => {
  it("are the ones of the program, with the same instructions", async () => {
    const { client } = await connect((await project()).token);
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual(TOOLS);
    expect(client.getInstructions()).toBe(INSTRUCTIONS);
  });

  it("test a case from start to finish, a result somebody else changed comes back, and a bug sent twice is one", async () => {
    const { owner, id, token } = await project();
    const tc = await newCase(owner, id, { title: "Pay by card" });
    const ai = await connect(token);
    expect((await ai.call<S["ProjectSummary"]>("get_project")).id).toBe(id);
    const run = await ai.call<S["RunDetail"]>("start_run", { name: "Night run", type: "smoke", caseIds: [tc.id] });
    const [item] = run.cases;
    const args = { runId: run.id, runCaseId: item!.id, result: "fail", note: "no answer", version: item!.version };
    expect(await ai.call<S["RunCase"]>("record_result", args)).toMatchObject({ result: "fail", version: item!.version + 1 });
    expect(await ai.refused("record_result", { ...args, result: "pass" })).toBe("version_conflict");
    const bug = { title: "Pay does nothing", stepsToReproduce: "1. Press Pay", expected: "Receipt", actual: "No answer",
      severity: "major", runCaseId: item!.id, requestId: "pay" };
    expect(await ai.call("file_bug", bug)).toMatchObject({ created: true });
    expect(await ai.call("file_bug", bug)).toMatchObject({ created: false });
  });
});

describe("who gets in", () => {
  it("nobody without a token that works; a session cookie is not one", async () => {
    const { owner, id, token, tokenId } = await project();
    const hint = await expectRefusal(await post({}), 401, "unauthenticated");
    expect(hint).toContain("Members"); // where a token is made
    await expectRefusal(await post({ Authorization: `Bearer ${MADE_UP}` }), 401, "unauthenticated");
    await expectRefusal(await post({ Cookie: `sid=${owner.sid}`, Origin: ORIGIN }), 401, "unauthenticated");
    await expectRefusal(await post({ Cookie: `sid=${owner.sid}`, Authorization: `Bearer ${token}` }), 400, "two_credentials");
    expect((await post({ Authorization: `Bearer ${token}` })).status).toBe(200);
    ok(await owner.delete(`/projects/${id}/tokens/${tokenId}`), 204);
    await expectRefusal(await post({ Authorization: `Bearer ${token}` }), 401, "unauthenticated");
  });

  it("a read token reads and does not write", async () => {
    const { owner, id, token } = await project("read");
    const tc = await newCase(owner, id);
    const ai = await connect(token);
    expect((await ai.call<{ total: number }>("list_cases")).total).toBe(1);
    expect(await ai.refused("start_run", { name: "Run", type: "smoke", caseIds: [tc.id] })).toBe("token_read_only");
  });

  it("two people at the same moment each see their own project only", async () => {
    const [a, b] = [await project(), await project()];
    const [asA, asB] = [await connect(a.token), await connect(b.token)];
    const seen = await Promise.all(Array.from({ length: 20 }, async () => {
      const [x, y] = await Promise.all([asA.call<S["ProjectSummary"]>("get_project"), asB.call<S["ProjectSummary"]>("get_project")]);
      return [x.id, y.id];
    }));
    expect(seen).toEqual(seen.map(() => [a.id, b.id]));
    const foreign = await newCase(b.owner, b.id);
    expect(await asA.refused("get_case", { caseId: foreign.id })).toBe("not_found");
  });

  it("no website: another origin gets no permission to read the answer", async () => {
    const { token } = await project();
    const res = await post({ Authorization: `Bearer ${token}`, Origin: "https://evil.example" });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    await res.body?.cancel();
  });
});

describe("the address itself", () => {
  it("answers broken and unusual requests with a 4xx and keeps working", async () => {
    const { token } = await project();
    const auth = { Authorization: `Bearer ${token}` };
    await expectRefusal(await post(auth, "{ not json"), 400, "invalid_json");
    await expectRefusal(await post(auth, { ...listTools, params: { x: "y".repeat(110_000) } }), 413, "payload_too_large");
    for (const method of ["GET", "DELETE"]) {
      const res = await fetch(url, { method, headers: { ...auth, Accept: "text/event-stream" } });
      expect(res.status, method).toBe(405);
      await res.body?.cancel();
    }
    const unknown = await post(auth, { ...listTools, method: "tools/none" });
    expect(unknown.status).toBeLessThan(500);
    await unknown.body?.cancel();
    expect((await post(auth)).status).toBe(200);
  });

  it("takes one message at a time, so the limit of requests counts what is done", async () => {
    const { token } = await project();
    const batch = await post({ Authorization: `Bearer ${token}` }, Array.from({ length: 100 }, (_, i) => ({ ...listTools, id: i })));
    expect(batch.status).toBe(400);
    expect(((await batch.json()) as { error: { code: number } }).error.code).toBe(-32600);
  });

  it("keeps no line open: a subscription is refused at once", async () => {
    const { token } = await project();
    const version = "2026-07-28";
    const res = await fetch(url, {
      method: "POST", signal: AbortSignal.timeout(5_000),
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}`,
        "MCP-Protocol-Version": version, "MCP-Method": "subscriptions/listen" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "subscriptions/listen", params: { notifications: { toolsListChanged: true }, _meta: {
        "io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientInfo": { name: "probe", version: "1.0.0" },
        "io.modelcontextprotocol/clientCapabilities": {} } } }),
    });
    expect(await res.json()).toMatchObject({ id: 7, error: { code: -32601 } });
  });

  it("has written no token into the log", async () => {
    const { token } = await project();
    await (await connect(token)).call("list_cases");
    expect(logged.join("\n")).not.toContain(token);
    expect(logged.join("\n")).not.toMatch(/td_[A-Za-z0-9_-]{43}/);
  });
});

describe("the way from a tool to the API, inside the process", () => {
  const call = (dispatch: RequestListener, path = "/api/projects/1", init: RequestInit = {}) =>
    createInProcessFetch(dispatch)(`http://in-process.invalid${path}`, init);

  it("reaches the project API only", async () => {
    let reached = 0;
    const count: RequestListener = (_req, res) => { reached++; res.end(); };
    for (const path of ["/api/auth/me", "/api/projects/../auth/me", "/api/projects/%2e%2e/auth/me", "/api/projectsx/1", "/api/mcp"]) {
      await expect(call(count, path), path).rejects.toThrow("Only the project API");
    }
    expect(reached).toBe(0);
  });

  it("carries the body both ways, also Thai text in parts", async () => {
    const echo: RequestListener = (req, res) => {
      res.statusCode = 201;
      res.setHeader("X-Length", req.headers["content-length"]!);
      req.on("data", (part: Buffer) => res.write(part)).on("end", () => res.end("จบ"));
    };
    const res = await call(echo, undefined, { method: "POST", body: "กาแฟ " });
    expect([res.status, res.headers.get("x-length"), await res.text()]).toEqual([201, "13", "กาแฟ จบ"]);
  });

  it("always ends: when the app throws, closes early or gives no answer in time", async () => {
    await expect(call(() => { throw new Error("broken"); })).rejects.toThrow("broken");
    await expect(call((_req, res) => res.destroy())).rejects.toThrow("closed before");
    await expect(call(() => {}, undefined, { signal: AbortSignal.timeout(50) })).rejects.toThrow(/timeout/i);
    await expect(call(() => {}, undefined, { signal: AbortSignal.abort() })).rejects.toThrow(/abort/i);
  });
});
