import type {
  AddLineRequest,
  AuditResponse,
  Client,
  Country,
  CreateRunRequest,
  CsvImportResponse,
  DashboardResponse,
  DeleteLineResponse,
  DemoResetResponse,
  DemoUsersResponse,
  Employee,
  ImportCsvRequest,
  LineResponse,
  PayrollRunDetail,
  RunListResponse,
  RunResponse,
  UpdateLineRequest,
  UserResponse,
} from "@payrun/contracts";

// Request and response types live in the API package (apps/api/src/contracts.ts)
// so both sides compile against the same shapes.
export type {
  AuditEntry,
  Client,
  Country,
  CsvImportResponse,
  CsvRowError,
  CurrencyTotal,
  DashboardDeadline,
  DemoUser,
  Employee,
  PayrollLine,
  PayrollLineRow,
  PayrollRun,
  PayrollRunDetail,
  PayrollRunStatus,
  PayrollRunSummary,
  User,
  UserRole,
} from "@payrun/contracts";
export type { DashboardResponse as DashboardData } from "@payrun/contracts";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: "include",
  });

  const isJson = res.headers
    .get("content-type")
    ?.toLowerCase()
    .includes("application/json");
  const payload = isJson ? ((await res.json()) as unknown) : null;

  if (!res.ok) {
    const errorObj = (
      payload as {
        error?: { code?: string; message?: string; details?: unknown };
      } | null
    )?.error;
    throw new ApiError(
      res.status,
      errorObj?.code ?? "REQUEST_FAILED",
      errorObj?.message ?? `Request failed with status ${res.status}`,
      errorObj?.details,
    );
  }

  return payload as T;
}

export const api = {
  getDemoUsers: () =>
    apiFetch<DemoUsersResponse>("/api/auth/demo-users"),
  login: (email: string) =>
    apiFetch<UserResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),
  logout: () => apiFetch<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  me: () => apiFetch<UserResponse>("/api/auth/me"),

  resetDemoData: () =>
    apiFetch<DemoResetResponse>("/api/admin/demo-reset", { method: "POST" }),

  getDashboard: () => apiFetch<DashboardResponse>("/api/dashboard"),

  getCountries: () => apiFetch<{ countries: Country[] }>("/api/countries"),
  createCountry: (data: { code: string; name: string; currency: string }) =>
    apiFetch<{ country: Country }>("/api/countries", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  getClients: () => apiFetch<{ clients: Client[] }>("/api/clients"),
  createClient: (data: { name: string; countryCode: string; payDay: number }) =>
    apiFetch<{ client: Client }>("/api/clients", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateClient: (
    id: string,
    data: Partial<{ name: string; countryCode: string; payDay: number }>,
  ) =>
    apiFetch<{ client: Client }>(`/api/clients/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  getEmployees: (clientId?: string) => {
    const qs = clientId ? `?clientId=${encodeURIComponent(clientId)}` : "";
    return apiFetch<{ employees: Employee[] }>(`/api/employees${qs}`);
  },
  createEmployee: (data: {
    clientId: string;
    name: string;
    email: string;
    countryCode: string;
    currency: string;
    monthlyGrossCents: number;
    active?: boolean;
  }) =>
    apiFetch<{ employee: Employee }>("/api/employees", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateEmployee: (
    id: string,
    data: Partial<{
      name: string;
      email: string;
      countryCode: string;
      currency: string;
      monthlyGrossCents: number;
      active: boolean;
    }>,
  ) =>
    apiFetch<{ employee: Employee }>(`/api/employees/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  getRuns: (filters: {
    status?: string;
    clientId?: string;
    periodMonth?: string;
  }) => {
    const params = new URLSearchParams();
    if (filters.status) params.set("status", filters.status);
    if (filters.clientId) params.set("clientId", filters.clientId);
    if (filters.periodMonth) params.set("periodMonth", filters.periodMonth);
    const qs = params.toString();
    return apiFetch<RunListResponse>(
      `/api/runs${qs ? `?${qs}` : ""}`,
    );
  },
  createRun: (data: CreateRunRequest) =>
    apiFetch<PayrollRunDetail>("/api/runs", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getRun: (id: string) => apiFetch<PayrollRunDetail>(`/api/runs/${id}`),
  getRunAudit: (id: string) =>
    apiFetch<AuditResponse>(`/api/runs/${id}/audit`),

  addLine: (
    runId: string,
    data: AddLineRequest,
  ) =>
    apiFetch<LineResponse>(
      `/api/runs/${runId}/lines`,
      {
        method: "POST",
        body: JSON.stringify(data),
      },
    ),
  updateLine: (
    runId: string,
    lineId: string,
    data: UpdateLineRequest,
  ) =>
    apiFetch<LineResponse>(
      `/api/runs/${runId}/lines/${lineId}`,
      {
        method: "PATCH",
        body: JSON.stringify(data),
      },
    ),
  deleteLine: (runId: string, lineId: string, version: number) =>
    apiFetch<DeleteLineResponse>(
      `/api/runs/${runId}/lines/${lineId}`,
      {
        method: "DELETE",
        body: JSON.stringify({ version }),
      },
    ),
  importCsv: (runId: string, data: ImportCsvRequest) =>
    apiFetch<CsvImportResponse>(`/api/runs/${runId}/import-csv`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  submitRun: (id: string, version: number) =>
    apiFetch<RunResponse>(`/api/runs/${id}/submit`, {
      method: "POST",
      body: JSON.stringify({ version }),
    }),
  approveRun: (id: string, version: number, comment?: string) =>
    apiFetch<RunResponse>(`/api/runs/${id}/approve`, {
      method: "POST",
      body: JSON.stringify({ version, comment: comment || null }),
    }),
  rejectRun: (id: string, version: number, comment: string) =>
    apiFetch<RunResponse>(`/api/runs/${id}/reject`, {
      method: "POST",
      body: JSON.stringify({ version, comment }),
    }),
  reopenRun: (id: string, version: number) =>
    apiFetch<RunResponse>(`/api/runs/${id}/reopen`, {
      method: "POST",
      body: JSON.stringify({ version }),
    }),
  payRun: (id: string, version: number, idempotencyKey: string) =>
    apiFetch<RunResponse>(`/api/runs/${id}/pay`, {
      method: "POST",
      headers: {
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({ version }),
    }),
};
