import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createApiClient } from "./api.ts";
import { loadConfig } from "./config.ts";
import { registerTools } from "./tools.ts";

const config = loadConfig();
const api = createApiClient(config);

function buildServer(): McpServer {
  const server = new McpServer(
    { name: "testdesk-mcp", version: "0.1.0" },
    { logger: { warn: (...args) => console.error(...args) } },
  );
  registerTools(server, api);
  return server;
}

serveStdio(() => buildServer());
