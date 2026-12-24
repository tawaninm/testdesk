import { McpServer } from "@modelcontextprotocol/server";
import type { ApiClient } from "./api.ts";
import { INSTRUCTIONS } from "./instructions.ts";
import { registerTools } from "./tools.ts";

export function createTestdeskServer(api: ApiClient): McpServer {
  const server = new McpServer(
    { name: "testdesk-mcp", version: "0.2.0" },
    { instructions: INSTRUCTIONS, logger: { warn: (...args) => console.error(...args) } },
  );
  registerTools(server, api);
  return server;
}
