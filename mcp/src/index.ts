import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createApiClient } from "./api.ts";
import { loadConfig } from "./config.ts";
import { createTestdeskServer } from "./server.ts";

const api = createApiClient(loadConfig());

serveStdio(() => createTestdeskServer(api));
