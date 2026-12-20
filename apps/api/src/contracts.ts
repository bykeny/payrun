/**
 * HTTP contract shared by the API and the web app.
 *
 * Type-only: this file has no imports and no runtime code, so the web app can
 * import it (`@payrun/contracts`) without pulling server code into the bundle.
 *
 * Timestamps are `Date` objects on the server and ISO strings after JSON
 * serialisation, so types that carry timestamps take the timestamp type as a
 * parameter. The default (`string`) is what the client receives; the API
 * checks its responses against the `<Date>` variant.
 */

export type UserRole = "admin" | "ops" | "client_approver";

export type PayrollRunStatus =
  | "draft"
  | "submitted"
  | "approved"
  | "rejected"
  | "paid";

// ---------------------------------------------------------------------------
// Entities
// ---------------------------------------------------------------------------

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

export interface Country<T = string> {
  code: string;
  name: string;
  currency: string;
  createdAt: T;
}

export interface Client<T = string> {
  id: string;
  name: string;
  countryCode: string;
  payDay: number;
  createdAt: T;
}

export interface Employee<T = string> {
  id: string;
  clientId: string;
  name: string;
  email: string;
  countryCode: string;
  currency: string;
  monthlyGrossCents: number;
  active: boolean;
  createdAt: T;
}

export interface CurrencyTotal {
  currency: string;
  grossCents: number;
  employerCostCents: number;
  totalCents: number;
  lineCount: number;
}

export interface PayrollRun<T = string> {
  id: string;
  clientId: string;
  periodMonth: string;
  status: PayrollRunStatus;
  version: number;
  payDate: string;
  decisionComment: string | null;
  approvedBy: string | null;
  approvedAt: T | null;
  paidBy: string | null;
  paidAt: T | null;
  createdBy: string;
  createdAt: T;
  updatedAt: T;
}

export interface PayrollRunSummary<T = string> extends PayrollRun<T> {
  clientName: string;
  lineCount: number;
  totalsByCurrency: CurrencyTotal[];
}

/** A payroll line as stored (returned by the line add/update endpoints). */
export interface PayrollLineRow<T = string> {
  id: string;
  payrollRunId: string;
  employeeId: string;
  countryCode: string;
  currency: string;
  grossCents: number;
  employerCostCents: number;
  notes: string | null;
  updatedAt: T;
}

/** A payroll line joined with its employee (returned with run details). */
export interface PayrollLine<T = string> extends PayrollLineRow<T> {
  employeeName: string;
  employeeEmail: string;
}

export interface AuditEntry<T = string> {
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
  createdAt: T;
}

export interface CsvRowError {
  row: number;
  field: string;
  message: string;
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

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export interface CreateRunRequest {
  clientId: string;
  periodMonth: string;
}

/**
 * Every write to a run's lines carries the run `version` the client last saw.
 * A mismatch is rejected with 409 STALE_VERSION (optimistic locking).
 */
export interface AddLineRequest {
  employeeId: string;
  grossCents: number;
  notes?: string | null;
  version: number;
}

export interface UpdateLineRequest {
  grossCents?: number;
  notes?: string | null;
  version: number;
}

export interface DeleteLineRequest {
  version: number;
}

export interface ImportCsvRequest {
  csv: string;
  version: number;
}

export interface TransitionRequest {
  version: number;
  comment?: string | null;
}

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export interface DemoResetResponse {
  summary: {
    countries: number;
    clients: number;
    users: number;
    employees: number;
    runsCreated: number;
  };
}

export interface UserResponse {
  user: User;
}

export interface DemoUsersResponse {
  demoOnly: boolean;
  users: DemoUser[];
}

export interface DashboardResponse {
  countsByStatus: Record<PayrollRunStatus, number>;
  upcomingDeadlines: DashboardDeadline[];
}

export interface RunListResponse<T = string> {
  runs: PayrollRunSummary<T>[];
}

/** `GET /api/runs/:id` and `POST /api/runs` return the same shape. */
export interface PayrollRunDetail<T = string> {
  run: PayrollRun<T>;
  client: Client<T>;
  lines: PayrollLine<T>[];
  totalsByCurrency: CurrencyTotal[];
}

export interface RunResponse<T = string> {
  run: PayrollRun<T>;
}

export interface AuditResponse<T = string> {
  entries: AuditEntry<T>[];
}

export interface LineResponse<T = string> {
  line: PayrollLineRow<T>;
  runVersion: number;
}

export interface DeleteLineResponse {
  deletedId: string;
  runVersion: number;
}

export interface CsvImportResponse<T = string> {
  run: PayrollRun<T>;
  lines: PayrollLine<T>[];
  totalsByCurrency: CurrencyTotal[];
  previousLineCount: number;
  importedLineCount: number;
}
