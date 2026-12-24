import type { RequestListener } from "node:http";
import { Router, type Request, type RequestHandler } from "express";
import { createApiClient } from "../../../mcp/src/api.ts";
import { handleMcpHttpRequest } from "../../../mcp/src/http.ts";
import { createInProcessFetch } from "../adapters/inProcessFetch.ts";
import { formatErrorBody, UnauthenticatedError } from "../errors.ts";

export interface McpRouterDeps {
  requireAuth: RequestHandler;
  dispatch: RequestListener;
}

// Fixed internal URL: never use Host or X-Forwarded-* from the incoming request to route tool calls.
const IN_PROCESS_ORIGIN = "http://in-process.invalid";
const IN_PROCESS_MCP_URL = `${IN_PROCESS_ORIGIN}/api/mcp`;

const MISSING_TOKEN_MESSAGE =
  "Bearer API token required; a project owner can create one on the Members page of the project";

const STRIP_REQUEST_HEADERS = new Set([
  "authorization",
  "cookie",
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
]);

const STRIP_RESPONSE_HEADERS = new Set([
  "access-control-allow-origin",
  "access-control-allow-methods",
  "access-control-allow-headers",
  "access-control-allow-credentials",
  "access-control-expose-headers",
  "access-control-max-age",
  // securityHeaders already sets Cache-Control: no-store.
  "cache-control",
  "content-length",
  "transfer-encoding",
]);

function toWebRequest(req: Request, signal: AbortSignal): globalThis.Request {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (STRIP_REQUEST_HEADERS.has(key.toLowerCase()) || value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.set(key, value);
    }
  }

  // express.json already drained the request stream into req.body before this route runs.
  const body = req.body !== undefined ? JSON.stringify(req.body) : undefined;
  return new Request(IN_PROCESS_MCP_URL, {
    method: "POST",
    headers,
    body,
    signal,
  });
}

/**
 * What this address does not take, as a JSON-RPC error: a batch would do a hundred things and count as one request,
 * and a subscription holds its answer open until the function runs out of time.
 */
function refusal(message: unknown) {
  if (Array.isArray(message)) return { id: null, error: { code: -32600, message: "Send one message per request" } };
  const { id = null, method } = (message ?? {}) as { id?: unknown; method?: unknown };
  if (method === "subscriptions/listen") return { id, error: { code: -32601, message: "This server sends no notifications" } };
  return null;
}

const requireBearerPresent: RequestHandler = (req, _res, next) => {
  if (req.credential?.kind !== "token") {
    next(new UnauthenticatedError(MISSING_TOKEN_MESSAGE));
    return;
  }
  next();
};

/**
 * Stateless MCP endpoint mounted at `/api/mcp`.
 * Authenticates via project API token only, builds a fresh ApiClient and MCP server per request,
 * and dispatches tool calls back into the same Express app so every REST permission check applies once.
 */
export function createMcpRouter({ requireAuth, dispatch }: McpRouterDeps): Router {
  const router = Router();

  router.use("/", requireBearerPresent, requireAuth);

  router.all("/", async (req, res) => {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      res.status(405).json(formatErrorBody("method_not_allowed", "Method not allowed"));
      return;
    }

    if (req.credential?.kind !== "token" || !req.project) {
      throw new UnauthenticatedError(MISSING_TOKEN_MESSAGE);
    }

    const refused = refusal(req.body);
    if (refused) {
      res.status(400).json({ jsonrpc: "2.0", ...refused });
      return;
    }

    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on("close", onClose);

    try {
      const api = createApiClient({
        baseUrl: IN_PROCESS_ORIGIN,
        token: req.credential.token,
        projectId: req.project.projectId,
        fetch: createInProcessFetch(dispatch),
      });

      const webResponse = await handleMcpHttpRequest(api, toWebRequest(req, abortController.signal));
      for (const [key, value] of webResponse.headers.entries()) {
        if (!STRIP_RESPONSE_HEADERS.has(key.toLowerCase())) {
          res.setHeader(key, value);
        }
      }

      res.status(webResponse.status);
      if (webResponse.body === null) {
        res.end();
      } else {
        res.end(Buffer.from(await webResponse.arrayBuffer()));
      }
    } finally {
      res.off("close", onClose);
    }
  });

  return router;
}
