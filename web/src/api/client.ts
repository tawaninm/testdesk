import type { components, operations } from "../../../shared/api.ts";

export type User = components["schemas"]["User"];
export type SignupInput = components["schemas"]["SignupInput"];
export type LoginProvider = components["schemas"]["LoginProvider"];
export type LoginProvidersResponse =
  operations["listLoginProviders"]["responses"]["200"]["content"]["application/json"];
export type LoginInput = components["schemas"]["LoginInput"];
export type Project = components["schemas"]["Project"];
export type ProjectInput = components["schemas"]["ProjectInput"];
export type ProjectSummary = components["schemas"]["ProjectSummary"];
export type Member = components["schemas"]["Member"];
export type AddMemberInput = operations["addMember"]["requestBody"]["content"]["application/json"];
export type TokenScope = components["schemas"]["TokenScope"];
export type ApiTokenInput = components["schemas"]["ApiTokenInput"];
export type ApiToken = components["schemas"]["ApiToken"];
export type NewApiToken = components["schemas"]["NewApiToken"];
export type Priority = components["schemas"]["Priority"];
export type Step = components["schemas"]["Step"];
export type TestCase = components["schemas"]["TestCase"];
export type TestCaseInput = components["schemas"]["TestCaseInput"];
export type TestCasePatch = components["schemas"]["TestCasePatch"];
export type ListCasesResponse =
  operations["listCases"]["responses"]["200"]["content"]["application/json"];
export type RunType = components["schemas"]["RunType"];
export type RunStatus = components["schemas"]["RunStatus"];
export type Result = components["schemas"]["Result"];
export type ResultCounts = components["schemas"]["ResultCounts"];
export type RunSummary = components["schemas"]["RunSummary"];
export type RunCase = components["schemas"]["RunCase"];
export type RunDetail = components["schemas"]["RunDetail"];
export type ListRunsResponse =
  operations["listRuns"]["responses"]["200"]["content"]["application/json"];
export type CreateRunInput =
  operations["createRun"]["requestBody"]["content"]["application/json"];
export type SetResultInput =
  operations["setResult"]["requestBody"]["content"]["application/json"];
export type Severity = components["schemas"]["Severity"];
export type BugStatus = components["schemas"]["BugStatus"];
export type BugStatusFilter = NonNullable<
  NonNullable<operations["listBugs"]["parameters"]["query"]>["status"]
>;
export type Bug = components["schemas"]["Bug"];
export type BugInput = components["schemas"]["BugInput"];
export type BugPatch = components["schemas"]["BugPatch"];
export type ListBugsResponse =
  operations["listBugs"]["responses"]["200"]["content"]["application/json"];
export type TransitionBugInput =
  operations["transitionBug"]["requestBody"]["content"]["application/json"];
export type Dashboard = components["schemas"]["Dashboard"];
export type DashboardActivity = Dashboard["activity"][number];
export type DashboardActivityKind = DashboardActivity["kind"];

export interface ListBugsParams {
  status?: BugStatusFilter;
  severity?: Severity;
  page?: number;
}

export interface ListCasesParams {
  q?: string;
  tag?: string;
  page?: number;
}

export interface ExportCasesParams {
  q?: string;
  tag?: string;
}

type ErrorBody = components["schemas"]["Error"];

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string>;
  readonly retryAfter: number | null;
  readonly current: RunCase | undefined;

  constructor(options: {
    status: number;
    code: string;
    message: string;
    fields?: Record<string, string>;
    retryAfter?: number | null;
    current?: RunCase;
  }) {
    super(options.message);
    this.name = "ApiError";
    this.status = options.status;
    this.code = options.code;
    this.fields = options.fields ?? {};
    this.retryAfter = options.retryAfter ?? null;
    this.current = options.current;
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

/** Asked before every write that is not about logging in. False: it is not sent, and counts as logged out. */
let mayWrite: () => true | Promise<boolean> = () => true;
export function setWriteGuard(guard: typeof mayWrite): void {
  mayWrite = guard;
}

export async function apiRequest<T>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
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

  if (method !== "GET" && !path.startsWith("/auth/")) {
    const allowed = mayWrite();
    if (allowed !== true && !(await allowed)) {
      throw new ApiError({ status: 401, code: "unauthenticated", message: "Your session ended" });
    }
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
    const maybeCurrent =
      parsed && typeof parsed === "object" && "current" in parsed
        ? (parsed as { current?: unknown }).current
        : undefined;
    const current =
      maybeCurrent && typeof maybeCurrent === "object"
        ? (maybeCurrent as RunCase)
        : undefined;
    const error = isErrorBody(parsed)
      ? new ApiError({
          status: response.status,
          code: parsed.error.code,
          message: parsed.error.message,
          fields: parsed.error.fields,
          retryAfter,
          current,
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
  return err.status === 0 || err.status >= 500;
}

export function buildCasesExportUrl(projectId: string, params: ExportCasesParams = {}): string {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.tag) search.set("tag", params.tag);
  const query = search.toString();
  const base = `/api/projects/${encodeURIComponent(projectId)}/cases/export`;
  return query ? `${base}?${query}` : base;
}

export function buildRunExportUrl(projectId: string, runId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}/export`;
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
  loginProviders(): Promise<LoginProvidersResponse> {
    return apiRequest<LoginProvidersResponse>("GET", "/auth/providers", { skipAuthRedirect: true });
  },
  verifyEmail(token: string): Promise<User> {
    return apiRequest<User>("POST", "/auth/verify-email", { body: { token }, skipAuthRedirect: true });
  },
  resendVerification(): Promise<void> {
    return apiRequest<void>("POST", "/auth/verify-email/resend");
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
  deleteProject(projectId: string): Promise<void> {
    return apiRequest<void>("DELETE", `/projects/${encodeURIComponent(projectId)}`);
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
  listTokens(projectId: string): Promise<ApiToken[]> {
    return apiRequest<ApiToken[]>("GET", `/projects/${encodeURIComponent(projectId)}/tokens`);
  },
  createToken(projectId: string, input: ApiTokenInput): Promise<NewApiToken> {
    return apiRequest<NewApiToken>("POST", `/projects/${encodeURIComponent(projectId)}/tokens`, {
      body: input,
    });
  },
  revokeToken(projectId: string, tokenId: string): Promise<void> {
    return apiRequest<void>(
      "DELETE",
      `/projects/${encodeURIComponent(projectId)}/tokens/${encodeURIComponent(tokenId)}`,
    );
  },
  listCases(projectId: string, params: ListCasesParams = {}): Promise<ListCasesResponse> {
    const search = new URLSearchParams();
    if (params.q) search.set("q", params.q);
    if (params.tag) search.set("tag", params.tag);
    if (params.page !== undefined && params.page >= 1) {
      search.set("page", String(params.page));
    }
    const query = search.toString();
    const base = `/projects/${encodeURIComponent(projectId)}/cases`;
    return apiRequest<ListCasesResponse>("GET", query ? `${base}?${query}` : base);
  },
  getCase(projectId: string, caseId: string): Promise<TestCase> {
    return apiRequest<TestCase>(
      "GET",
      `/projects/${encodeURIComponent(projectId)}/cases/${encodeURIComponent(caseId)}`,
    );
  },
  createCase(projectId: string, input: TestCaseInput): Promise<TestCase> {
    return apiRequest<TestCase>("POST", `/projects/${encodeURIComponent(projectId)}/cases`, {
      body: input,
    });
  },
  updateCase(projectId: string, caseId: string, patch: TestCasePatch): Promise<TestCase> {
    return apiRequest<TestCase>(
      "PATCH",
      `/projects/${encodeURIComponent(projectId)}/cases/${encodeURIComponent(caseId)}`,
      { body: patch },
    );
  },
  deleteCase(projectId: string, caseId: string): Promise<void> {
    return apiRequest<void>(
      "DELETE",
      `/projects/${encodeURIComponent(projectId)}/cases/${encodeURIComponent(caseId)}`,
    );
  },
  casesExportUrl: buildCasesExportUrl,
  listRuns(projectId: string, page?: number): Promise<ListRunsResponse> {
    const search = new URLSearchParams();
    if (page !== undefined && page >= 1) {
      search.set("page", String(page));
    }
    const query = search.toString();
    const base = `/projects/${encodeURIComponent(projectId)}/runs`;
    return apiRequest<ListRunsResponse>("GET", query ? `${base}?${query}` : base);
  },
  createRun(projectId: string, input: CreateRunInput): Promise<RunDetail> {
    return apiRequest<RunDetail>("POST", `/projects/${encodeURIComponent(projectId)}/runs`, {
      body: input,
    });
  },
  getRun(projectId: string, runId: string): Promise<RunDetail> {
    return apiRequest<RunDetail>(
      "GET",
      `/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}`,
    );
  },
  setResult(
    projectId: string,
    runId: string,
    runCaseId: string,
    input: SetResultInput,
  ): Promise<RunCase> {
    return apiRequest<RunCase>(
      "PATCH",
      `/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(runCaseId)}`,
      { body: input },
    );
  },
  closeRun(projectId: string, runId: string): Promise<RunDetail> {
    return apiRequest<RunDetail>(
      "POST",
      `/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}/close`,
    );
  },
  runExportUrl: buildRunExportUrl,
  listBugs(projectId: string, params: ListBugsParams = {}): Promise<ListBugsResponse> {
    const search = new URLSearchParams();
    if (params.status) search.set("status", params.status);
    if (params.severity) search.set("severity", params.severity);
    if (params.page !== undefined && params.page >= 1) {
      search.set("page", String(params.page));
    }
    const query = search.toString();
    const base = `/projects/${encodeURIComponent(projectId)}/bugs`;
    return apiRequest<ListBugsResponse>("GET", query ? `${base}?${query}` : base);
  },
  /** The same key twice gives the bug that is already there, with the text it was first sent with. */
  createBug(projectId: string, input: BugInput, idempotencyKey: string): Promise<Bug> {
    return apiRequest<Bug>("POST", `/projects/${encodeURIComponent(projectId)}/bugs`, {
      body: input,
      headers: { "Idempotency-Key": idempotencyKey },
    });
  },
  getBug(projectId: string, bugId: string): Promise<Bug> {
    return apiRequest<Bug>(
      "GET",
      `/projects/${encodeURIComponent(projectId)}/bugs/${encodeURIComponent(bugId)}`,
    );
  },
  updateBug(projectId: string, bugId: string, patch: BugPatch): Promise<Bug> {
    return apiRequest<Bug>(
      "PATCH",
      `/projects/${encodeURIComponent(projectId)}/bugs/${encodeURIComponent(bugId)}`,
      { body: patch },
    );
  },
  transitionBug(projectId: string, bugId: string, from: BugStatus, to: BugStatus): Promise<Bug> {
    const body: TransitionBugInput = { from, to };
    return apiRequest<Bug>(
      "POST",
      `/projects/${encodeURIComponent(projectId)}/bugs/${encodeURIComponent(bugId)}/transition`,
      { body },
    );
  },
  deleteBug(projectId: string, bugId: string): Promise<void> {
    return apiRequest<void>(
      "DELETE",
      `/projects/${encodeURIComponent(projectId)}/bugs/${encodeURIComponent(bugId)}`,
    );
  },
  getDashboard(projectId: string): Promise<Dashboard> {
    return apiRequest<Dashboard>(
      "GET",
      `/projects/${encodeURIComponent(projectId)}/dashboard`,
    );
  },
};
