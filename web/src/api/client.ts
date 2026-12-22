import type { components, operations } from "../../../shared/api.ts";

export type User = components["schemas"]["User"];
export type SignupInput = components["schemas"]["SignupInput"];
export type LoginInput = components["schemas"]["LoginInput"];
export type Project = components["schemas"]["Project"];
export type ProjectInput = components["schemas"]["ProjectInput"];
export type ProjectSummary = components["schemas"]["ProjectSummary"];
export type Member = components["schemas"]["Member"];
export type AddMemberInput = operations["addMember"]["requestBody"]["content"]["application/json"];

type ErrorBody = components["schemas"]["Error"];

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string>;
  readonly retryAfter: number | null;

  constructor(options: {
    status: number;
    code: string;
    message: string;
    fields?: Record<string, string>;
    retryAfter?: number | null;
  }) {
    super(options.message);
    this.name = "ApiError";
    this.status = options.status;
    this.code = options.code;
    this.fields = options.fields ?? {};
    this.retryAfter = options.retryAfter ?? null;
  }
}

type UnauthorizedHandler = () => void;
let onUnauthorized: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler): void {
  onUnauthorized = handler;
}

export interface RequestOptions {
  body?: unknown;
  headers?: Record<string, string>;
  skipAuthRedirect?: boolean;
}

function parseRetryAfter(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number.parseInt(header.trim(), 10);
  if (Number.isFinite(seconds) && seconds > 0) {
    return seconds;
  }
  return null;
}

function isErrorBody(value: unknown): value is ErrorBody {
  if (!value || typeof value !== "object") return false;
  const err = (value as { error?: unknown }).error;
  if (!err || typeof err !== "object") return false;
  const rec = err as { code?: unknown; message?: unknown };
  return typeof rec.code === "string" && typeof rec.message === "string";
}

export async function apiRequest<T>(
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...options.headers,
  };

  let body: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers,
      body,
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError({
      status: 0,
      code: "network_error",
      message: "Unable to connect. Please try again.",
    });
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const retryAfter = parseRetryAfter(response.headers.get("Retry-After"));
    const error = isErrorBody(parsed)
      ? new ApiError({
          status: response.status,
          code: parsed.error.code,
          message: parsed.error.message,
          fields: parsed.error.fields,
          retryAfter,
        })
      : new ApiError({
          status: response.status,
          code: "http_error",
          message: response.statusText || "Request failed",
          retryAfter,
        });

    const isLoginPost = method === "POST" && path === "/auth/login";
    if (response.status === 401 && !isLoginPost && !options.skipAuthRedirect) {
      onUnauthorized?.();
    }

    throw error;
  }

  return parsed as T;
}

export function formatRateLimitMessage(retryAfterSeconds: number | null): string {
  const minutes = Math.max(1, Math.ceil((retryAfterSeconds ?? 60) / 60));
  return `Too many tries, wait ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

export function isTransientError(err: ApiError): boolean {
  return err.status === 0 || err.status === 503 || err.status >= 500;
}

export const api = {
  me(): Promise<User> {
    return apiRequest<User>("GET", "/auth/me", { skipAuthRedirect: true });
  },
  login(input: LoginInput): Promise<User> {
    return apiRequest<User>("POST", "/auth/login", { body: input });
  },
  signup(input: SignupInput): Promise<User> {
    return apiRequest<User>("POST", "/auth/signup", { body: input });
  },
  logout(): Promise<void> {
    return apiRequest<void>("POST", "/auth/logout", { skipAuthRedirect: true });
  },
  listProjects(): Promise<ProjectSummary[]> {
    return apiRequest<ProjectSummary[]>("GET", "/projects");
  },
  createProject(input: ProjectInput): Promise<Project> {
    return apiRequest<Project>("POST", "/projects", { body: input });
  },
  getProject(projectId: string): Promise<Project> {
    return apiRequest<Project>("GET", `/projects/${encodeURIComponent(projectId)}`);
  },
  listMembers(projectId: string): Promise<Member[]> {
    return apiRequest<Member[]>("GET", `/projects/${encodeURIComponent(projectId)}/members`);
  },
  addMember(projectId: string, input: AddMemberInput): Promise<Member> {
    return apiRequest<Member>("POST", `/projects/${encodeURIComponent(projectId)}/members`, {
      body: input,
    });
  },
  removeMember(projectId: string, userId: string): Promise<void> {
    return apiRequest<void>(
      "DELETE",
      `/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`,
    );
  },
};
