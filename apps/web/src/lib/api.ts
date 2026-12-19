export type UserRole = "admin" | "ops" | "client_approver";

export type PayrollRunStatus =
  | "draft"
  | "submitted"
  | "approved"
  | "rejected"
  | "paid";

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  clientId: string | null;
}

export interface DemoUser extends User {
  clientName: string | null;
}

export interface Country {
  code: string;
  name: string;
  currency: string;
  createdAt: string;
}

export interface Client {
  id: string;
  name: string;
  countryCode: string;
  payDay: number;
  createdAt: string;
}

export interface Employee {
  id: string;
  clientId: string;
  name: string;
  email: string;
  countryCode: string;
  currency: string;
  monthlyGrossCents: number;
  active: boolean;
  createdAt: string;
}

export interface CurrencyTotal {
  currency: string;
  grossCents: number;
  employerCostCents: number;
  totalCents: number;
  lineCount: number;
}

export interface PayrollRun {
  id: string;
  clientId: string;
  periodMonth: string;
  status: PayrollRunStatus;
  version: number;
  payDate: string;
  decisionComment: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  paidBy: string | null;
  paidAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PayrollRunSummary extends PayrollRun {
  clientName: string;
  lineCount: number;
  totalsByCurrency: CurrencyTotal[];
}

export interface PayrollLine {
  id: string;
  payrollRunId: string;
  employeeId: string;
  employeeName: string;
  employeeEmail: string;
  countryCode: string;
  currency: string;
  grossCents: number;
  employerCostCents: number;
  notes: string | null;
  updatedAt: string;
}

export interface PayrollRunDetail {
  run: PayrollRun;
  client: Client;
  lines: PayrollLine[];
  totalsByCurrency: CurrencyTotal[];
}

export interface AuditEntry {
  id: string;
  payrollRunId: string;
  actorId: string;
  actorName: string;
  actorEmail: string;
  actorRole: UserRole;
  action: string;
  beforeState: Record<string, unknown> | null;
  afterState: Record<string, unknown> | null;
  comment: string | null;
  createdAt: string;
}

export interface CsvRowError {
  row: number;
  field: string;
  message: string;
}

export interface CsvImportResponse {
  run: PayrollRun;
  lines: PayrollLine[];
  totalsByCurrency: CurrencyTotal[];
  previousLineCount: number;
  importedLineCount: number;
}

export interface DashboardDeadline {
  id: string;
  clientId: string;
  clientName: string;
  periodMonth: string;
  status: PayrollRunStatus;
  version: number;
  payDate: string;
}

export interface DashboardData {
  countsByStatus: Record<PayrollRunStatus, number>;
  upcomingDeadlines: DashboardDeadline[];
}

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
    apiFetch<{ demoOnly: boolean; users: DemoUser[] }>("/api/auth/demo-users"),
  login: (email: string) =>
    apiFetch<{ user: User }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),
  logout: () => apiFetch<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  me: () => apiFetch<{ user: User }>("/api/auth/me"),

  getDashboard: () => apiFetch<DashboardData>("/api/dashboard"),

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
    return apiFetch<{ runs: PayrollRunSummary[] }>(
      `/api/runs${qs ? `?${qs}` : ""}`,
    );
  },
  createRun: (data: { clientId: string; periodMonth: string }) =>
    apiFetch<PayrollRunDetail>("/api/runs", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getRun: (id: string) => apiFetch<PayrollRunDetail>(`/api/runs/${id}`),
  getRunAudit: (id: string) =>
    apiFetch<{ entries: AuditEntry[] }>(`/api/runs/${id}/audit`),

  addLine: (
    runId: string,
    data: {
      employeeId: string;
      grossCents: number;
      notes?: string | null;
      version: number;
    },
  ) =>
    apiFetch<{ line: PayrollLine; runVersion: number }>(
      `/api/runs/${runId}/lines`,
      {
        method: "POST",
        body: JSON.stringify(data),
      },
    ),
  updateLine: (
    runId: string,
    lineId: string,
    data: { grossCents?: number; notes?: string | null; version: number },
  ) =>
    apiFetch<{ line: PayrollLine; runVersion: number }>(
      `/api/runs/${runId}/lines/${lineId}`,
      {
        method: "PATCH",
        body: JSON.stringify(data),
      },
    ),
  deleteLine: (runId: string, lineId: string, version: number) =>
    apiFetch<{ deletedId: string; runVersion: number }>(
      `/api/runs/${runId}/lines/${lineId}`,
      {
        method: "DELETE",
        body: JSON.stringify({ version }),
      },
    ),
  importCsv: (runId: string, data: { csv: string; version: number }) =>
    apiFetch<CsvImportResponse>(`/api/runs/${runId}/import-csv`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  submitRun: (id: string, version: number) =>
    apiFetch<{ run: PayrollRun }>(`/api/runs/${id}/submit`, {
      method: "POST",
      body: JSON.stringify({ version }),
    }),
  approveRun: (id: string, version: number, comment?: string) =>
    apiFetch<{ run: PayrollRun }>(`/api/runs/${id}/approve`, {
      method: "POST",
      body: JSON.stringify({ version, comment: comment || null }),
    }),
  rejectRun: (id: string, version: number, comment: string) =>
    apiFetch<{ run: PayrollRun }>(`/api/runs/${id}/reject`, {
      method: "POST",
      body: JSON.stringify({ version, comment }),
    }),
  reopenRun: (id: string, version: number) =>
    apiFetch<{ run: PayrollRun }>(`/api/runs/${id}/reopen`, {
      method: "POST",
      body: JSON.stringify({ version }),
    }),
  payRun: (id: string, version: number, idempotencyKey: string) =>
    apiFetch<{ run: PayrollRun }>(`/api/runs/${id}/pay`, {
      method: "POST",
      headers: {
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({ version }),
    }),
};
