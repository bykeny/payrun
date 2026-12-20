import type { PayrollRunStatus, UserRole } from "./api";

export function formatMoney(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase(),
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
}

export function centsToMajorString(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** Mirrors MAX_AMOUNT_CENTS in the API (apps/api/src/domain/countryRules.ts). */
export const MAX_AMOUNT_CENTS = 100_000_000_000;

export function parseMajorToCents(raw: string): number | null {
  const cleaned = raw.trim().replaceAll(",", "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
    return null;
  }
  const value = Math.round(Number(cleaned) * 100);
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_AMOUNT_CENTS) {
    return null;
  }
  return value;
}

export function formatPeriod(periodMonth: string): string {
  return periodMonth.slice(0, 7);
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export function getDaysRemaining(payDate: string): {
  days: number;
  isOverdue: boolean;
  label: string;
} {
  const [y, m, d] = payDate.split("-").map(Number);
  if (!y || !m || !d) {
    return { days: 0, isOverdue: false, label: payDate };
  }
  const now = new Date();
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const targetUtc = Date.UTC(y, m - 1, d);
  const diffDays = Math.round((targetUtc - todayUtc) / 86_400_000);

  if (diffDays < 0) {
    return {
      days: diffDays,
      isOverdue: true,
      label: `Overdue by ${Math.abs(diffDays)}d`,
    };
  }
  if (diffDays === 0) {
    return { days: 0, isOverdue: false, label: "Due today" };
  }
  return { days: diffDays, isOverdue: false, label: `In ${diffDays}d` };
}

export function formatRoleLabel(role: UserRole): string {
  switch (role) {
    case "admin":
      return "Admin";
    case "ops":
      return "Ops specialist";
    case "client_approver":
      return "Client approver";
  }
}

export function formatStatusLabel(status: PayrollRunStatus): string {
  switch (status) {
    case "draft":
      return "Draft";
    case "submitted":
      return "Submitted";
    case "approved":
      return "Approved";
    case "rejected":
      return "Rejected";
    case "paid":
      return "Paid";
  }
}

export function formatAuditAction(action: string): string {
  switch (action) {
    case "run_created":
      return "Run created";
    case "run_submitted":
      return "Submitted for approval";
    case "run_approved":
      return "Approved";
    case "run_rejected":
      return "Rejected";
    case "run_reopened":
      return "Reopened as draft";
    case "run_paid":
      return "Marked as paid";
    case "line_added":
      return "Employee line added";
    case "line_updated":
      return "Employee line updated";
    case "line_deleted":
      return "Employee line removed";
    case "csv_imported":
      return "CSV imported";
    default:
      return action.replaceAll("_", " ");
  }
}

function formatAuditValue(
  key: string,
  value: unknown,
  currency?: string,
): string {
  if (value === null || value === undefined) {
    return "—";
  }
  if (typeof value === "number" && key.endsWith("Cents")) {
    return currency ? formatMoney(value, currency) : (value / 100).toFixed(2);
  }
  if (key === "status" && typeof value === "string") {
    return formatStatusLabel(value as PayrollRunStatus);
  }
  if (key === "version" && typeof value === "number") {
    return `v${value}`;
  }
  if (typeof value === "string") {
    return value.length > 28 ? `${value.slice(0, 26)}…` : value;
  }
  if (typeof value === "boolean" || typeof value === "number") {
    return String(value);
  }
  return JSON.stringify(value);
}

const IGNORED_DIFF_KEYS = new Set([
  "lineId",
  "employeeId",
  "employeeName",
  "currency",
  "runVersion",
  "approvedBy",
  "paidBy",
]);

export function getAuditSubject(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): string | null {
  const candidate = after?.employeeName ?? before?.employeeName;
  return typeof candidate === "string" && candidate.trim().length > 0
    ? candidate
    : null;
}

export function computeAuditDiff(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): Array<{ field: string; before: string; after: string }> {
  if (!before && !after) {
    return [];
  }

  const rawCurrency = after?.currency ?? before?.currency;
  const currency = typeof rawCurrency === "string" ? rawCurrency : undefined;

  const keys = new Set([
    ...Object.keys(before ?? {}),
    ...Object.keys(after ?? {}),
  ]);

  const diffs: Array<{ field: string; before: string; after: string }> = [];

  for (const key of keys) {
    if (IGNORED_DIFF_KEYS.has(key)) {
      continue;
    }
    const prev = before?.[key];
    const next = after?.[key];
    if (prev === next) {
      continue;
    }
    if (prev === undefined && next === null) {
      continue;
    }
    if (prev === null && next === undefined) {
      continue;
    }
    const label = key
      .replace(/Cents$/, "")
      .replace(/([A-Z])/g, " $1")
      .toLowerCase();
    diffs.push({
      field: label,
      before: formatAuditValue(key, prev, currency),
      after: formatAuditValue(key, next, currency),
    });
  }

  return diffs;
}
