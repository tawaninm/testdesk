// The skill and the short instructions tell an assistant how to work. A tool or value they name must exist.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { createApiClient } from "../src/api.ts";
import { INSTRUCTIONS } from "../src/instructions.ts";
import { createTestdeskServer } from "../src/server.ts";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/client";

const skill = readFileSync("skills/testdesk/SKILL.md", "utf8").replaceAll("\r\n", "\n");
const [, head = "", body = ""] = /^---\n([\s\S]+?)\n---\n([\s\S]+)$/.exec(skill) ?? [];

async function connected() {
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await createTestdeskServer(createApiClient({ baseUrl: "http://127.0.0.1:1", token: "none" })).connect(theirs);
  await client.connect(ours);
  return client;
}

/** Everything a tool takes: its name, its fields and the values a field allows. */
async function vocabulary() {
  const { tools } = await (await connected()).listTools();
  const words = new Set<string>(["current", "created", "created: false", "token_read_only", "TC-5"]); // from the answers
  for (const tool of tools) {
    words.add(tool.name);
    for (const [field, schema] of Object.entries(tool.inputSchema.properties ?? {})) {
      words.add(field);
      for (const value of (schema as { enum?: string[] }).enum ?? []) words.add(value);
    }
  }
  return { words, tools: tools.map((t) => t.name) };
}

describe("the skill", () => {
  it("has a name like its folder and a description that a listing does not cut", () => {
    const { name, description } = parse(head) as { name: string; description: string };
    expect(name).toBe("testdesk");
    expect(description.length).toBeGreaterThan(80);
    expect(description.length).toBeLessThan(1024);
  });

  it("names only tools, fields and values that exist, and every tool that writes", async () => {
    const { words, tools } = await vocabulary();
    const quoted = [...body.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!);
    expect(quoted.filter((word) => !words.has(word))).toEqual([]);
    for (const tool of ["start_run", "record_result", "file_bug", "create_case"]) {
      expect(tools, tool).toContain(tool);
      expect(quoted, tool).toContain(tool);
    }
  });
});

describe("the instructions", () => {
  it("reach the assistant, are short, and name only tools that exist", async () => {
    expect((await connected()).getInstructions()).toBe(INSTRUCTIONS);
    expect(INSTRUCTIONS.length).toBeLessThan(2_000);
    const { words } = await vocabulary();
    const named = INSTRUCTIONS.match(/\b[a-z]+_[a-z_]+\b/g) ?? [];
    expect(named.filter((word) => !words.has(word))).toEqual([]);
  });
});

describe("the plugin", () => {
  const json = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;

  it("has the version of the server, asks for the token as a secret, and holds none", () => {
    const plugin = json(".claude-plugin/plugin.json");
    expect(plugin.version).toBe(json("mcp/package.json").version);
    expect(plugin.userConfig).toMatchObject({ api_token: { sensitive: true } });
    expect(plugin.mcpServers).toMatchObject({ testdesk: { headers: { Authorization: "Bearer ${user_config.api_token}" } } });
  });
});
