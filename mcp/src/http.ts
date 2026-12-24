import { createMcpHandler } from "@modelcontextprotocol/server";
import type { ApiClient } from "./api.ts";
import { createTestdeskServer } from "./server.ts";

/**
 * Handles one stateless MCP HTTP request using a fresh server instance per request.
 * All `@modelcontextprotocol/server` imports stay inside `mcp/src` so the root app
 * and `mcp/` never mix two copies of the SDK.
 */
export async function handleMcpHttpRequest(api: ApiClient, request: Request): Promise<Response> {
  const handler = createMcpHandler(() => createTestdeskServer(api), {
    responseMode: "json",
    // Silence the per-handler startup notice for responseMode: "json" since a new handler serves each request.
    logger: { warn: () => {} },
  });
  return handler.fetch(request);
}
