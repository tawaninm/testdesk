import type { components } from "../../shared/api.ts";
import type { Config } from "./config.ts";

type ApiError = components["schemas"]["Error"];
type ProjectSummary = components["schemas"]["ProjectSummary"];
type RunCase = components["schemas"]["RunCase"];

const REQUEST_TIMEOUT_MS = 20_000;
const UNREACHABLE_MESSAGE =
  "Could not reach testdesk at TESTDESK_URL; check that the address is correct and the server is running.";

export type ErrorPayload = ApiError & {
  current?: RunCase;
  retryAfterSeconds?: number;
};

export type ApiResult<T> =
  | { readonly ok: true; readonly status: number; readonly data: T }
  | { readonly ok: false; readonly status: number; readonly error: ErrorPayload };

export interface RequestOptions {
  readonly method: "GET" | "POST" | "PATCH";
  readonly segments: readonly string[];
  readonly query?: Readonly<Record<string, string | number | undefined>>;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

export type FetchFn = (address: string, init: RequestInit) => Promise<Response>;

export interface ApiClientConfig extends Config {
  readonly fetch?: FetchFn;
  readonly projectId?: string;
}

export interface ApiClient {
  getProject(): Promise<ApiResult<ProjectSummary>>;
  projectRequest<T>(options: RequestOptions): Promise<ApiResult<T>>;
}

function unreachable(): ApiResult<never> {
  return {
    ok: false,
    status: 0,
    error: { error: { code: "unreachable", message: UNREACHABLE_MESSAGE } },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isApiErrorBody(value: unknown): value is ApiError & { current?: RunCase } {
  if (!isRecord(value) || !isRecord(value.error)) return false;
  return typeof value.error.code === "string" && typeof value.error.message === "string";
}

function parseRetryAfter(header: string | null): number | undefined {
  if (header === null) return undefined;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    return Number.isSafeInteger(seconds) ? seconds : undefined;
  }
  const timestamp = Date.parse(trimmed);
  if (!Number.isNaN(timestamp)) {
    return Math.max(0, Math.ceil((timestamp - Date.now()) / 1000));
  }
  return undefined;
}

function extractFirstProject(res: ApiResult<ProjectSummary[]>): ApiResult<ProjectSummary> {
  if (!res.ok) return res;
  if (!Array.isArray(res.data)) return unreachable();
  const first = res.data[0];
  if (!first || !isRecord(first) || typeof first.id !== "string") return unreachable();
  return { ok: true, status: res.status, data: first };
}

export function createApiClient(config: ApiClientConfig): ApiClient {
  const fetchImpl = config.fetch ?? fetch;
  // When the caller already authenticated the token (e.g. /api/mcp), reuse its project ID instead of looking it up.
  let projectIdPromise: Promise<ApiResult<string>> | null =
    config.projectId !== undefined
      ? Promise.resolve({ ok: true, status: 200, data: config.projectId })
      : null;

  async function request<T>(options: RequestOptions): Promise<ApiResult<T>> {
    const encodedPath = `/api/${options.segments.map(encodeURIComponent).join("/")}`;
    const params = new URLSearchParams();
    if (options.query) {
      for (const [key, value] of Object.entries(options.query)) {
        if (value !== undefined) params.set(key, String(value));
      }
    }
    const queryString = params.toString();
    const url = `${config.baseUrl}${encodedPath}${queryString ? `?${queryString}` : ""}`;

    const headers: Record<string, string> = {
      ...options.headers,
      Accept: "application/json",
      Authorization: `Bearer ${config.token}`,
    };

    let body: string | undefined;
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.body);
    }

    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: options.method,
        headers,
        body,
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      return unreachable();
    }

    if (response.status >= 300 && response.status < 400) {
      return unreachable();
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return unreachable();
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch {
      return unreachable();
    }

    if (response.ok) {
      if (typeof json !== "object" || json === null) {
        return unreachable();
      }
      return { ok: true, status: response.status, data: json as T };
    }

    if (!isApiErrorBody(json)) {
      return unreachable();
    }

    const payload: ErrorPayload = { error: json.error };
    if (json.current !== undefined) {
      payload.current = json.current;
    }
    const retryAfterSeconds = parseRetryAfter(response.headers.get("retry-after"));
    if (retryAfterSeconds !== undefined) {
      payload.retryAfterSeconds = retryAfterSeconds;
    }

    return { ok: false, status: response.status, error: payload };
  }

  function getProjectId(): Promise<ApiResult<string>> {
    if (projectIdPromise === null) {
      const pending = request<ProjectSummary[]>({ method: "GET", segments: ["projects"] }).then(
        (raw): ApiResult<string> => {
          const res = extractFirstProject(raw);
          if (!res.ok) {
            // Clear only our own failed promise so the next call retries lookup.
            if (projectIdPromise === pending) projectIdPromise = null;
            return res;
          }
          return { ok: true, status: res.status, data: res.data.id };
        },
      );
      projectIdPromise = pending;
    }
    return projectIdPromise;
  }

  async function getProject(): Promise<ApiResult<ProjectSummary>> {
    const res = extractFirstProject(
      await request<ProjectSummary[]>({ method: "GET", segments: ["projects"] }),
    );
    if (res.ok && projectIdPromise === null) {
      projectIdPromise = Promise.resolve({ ok: true, status: res.status, data: res.data.id });
    }
    return res;
  }

  async function projectRequest<T>(options: RequestOptions): Promise<ApiResult<T>> {
    const project = await getProjectId();
    if (!project.ok) return project;
    return request<T>({
      ...options,
      segments: ["projects", project.data, ...options.segments],
    });
  }

  return { getProject, projectRequest };
}
