import { useQuery } from "@tanstack/react-query";
import { AlertCircle, Plus, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CreateRunModal } from "../components/CreateRunModal";
import { TableSkeleton } from "../components/Skeleton";
import { StatusBadge } from "../components/StatusBadge";
import { api, type PayrollRunStatus, type User } from "../lib/api";
import {
  formatMoney,
  formatPeriod,
  formatStatusLabel,
} from "../lib/format";

const STATUS_OPTIONS: PayrollRunStatus[] = [
  "draft",
  "submitted",
  "approved",
  "rejected",
  "paid",
];

export function RunsListPage({ user }: { user: User }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [createOpen, setCreateOpen] = useState(false);

  const clientId = searchParams.get("clientId") ?? "";
  const status = searchParams.get("status") ?? "";
  const periodMonth = searchParams.get("periodMonth") ?? "";

  const clientsQuery = useQuery({
    queryKey: ["clients"],
    queryFn: api.getClients,
    enabled: user.role !== "client_approver",
  });

  const runsQuery = useQuery({
    queryKey: ["runs", { clientId, status, periodMonth }],
    queryFn: () => api.getRuns({ clientId, status, periodMonth }),
  });

  function updateFilter(key: string, value: string) {
    const next = new URLSearchParams(searchParams);
    if (value) {
      next.set(key, value);
    } else {
      next.delete(key);
    }
    setSearchParams(next, { replace: true });
  }

  function resetFilters() {
    setSearchParams({}, { replace: true });
  }

  const hasFilters = Boolean(clientId || status || periodMonth);

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold leading-7 tracking-tight text-ink">
            Payroll runs
          </h1>
          <p className="mt-1 text-xs text-ink-muted">
            Monthly payroll cycles with per-currency totals and approval state.
          </p>
        </div>

        {user.role === "ops" && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-[4px] bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover"
          >
            <Plus size={16} strokeWidth={1.75} />
            <span>New payroll run</span>
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-[6px] border border-border bg-surface p-3">
        {user.role !== "client_approver" && (
          <div>
            <label
              htmlFor="filter-client"
              className="mb-1 block text-xs font-medium text-ink-muted"
            >
              Client
            </label>
            <select
              id="filter-client"
              value={clientId}
              onChange={(e) => updateFilter("clientId", e.target.value)}
              className="h-8 min-w-[180px] rounded-[4px] border border-border bg-surface px-2 text-xs text-ink"
            >
              <option value="">All clients</option>
              {(clientsQuery.data?.clients ?? []).map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label
            htmlFor="filter-status"
            className="mb-1 block text-xs font-medium text-ink-muted"
          >
            Status
          </label>
          <select
            id="filter-status"
            value={status}
            onChange={(e) => updateFilter("status", e.target.value)}
            className="h-8 min-w-[140px] rounded-[4px] border border-border bg-surface px-2 text-xs text-ink"
          >
            <option value="">All statuses</option>
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {formatStatusLabel(opt)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="filter-month"
            className="mb-1 block text-xs font-medium text-ink-muted"
          >
            Month
          </label>
          <input
            id="filter-month"
            type="month"
            value={periodMonth}
            onChange={(e) => updateFilter("periodMonth", e.target.value)}
            className="num h-8 rounded-[4px] border border-border bg-surface px-2 text-xs text-ink"
          />
        </div>

        {hasFilters && (
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex h-8 items-center gap-1 rounded-[4px] border border-border bg-surface px-2.5 text-xs font-medium text-ink-muted hover:border-border-strong hover:text-ink"
          >
            <RotateCcw size={16} strokeWidth={1.75} />
            <span>Reset</span>
          </button>
        )}
      </div>

      {runsQuery.isLoading ? (
        <TableSkeleton rows={6} columns={7} />
      ) : runsQuery.isError ? (
        <div className="flex items-center justify-between gap-4 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-sm text-danger">
          <div className="flex items-center gap-2">
            <AlertCircle size={16} strokeWidth={1.75} />
            <span>Could not load payroll runs.</span>
          </div>
          <button
            type="button"
            onClick={() => void runsQuery.refetch()}
            className="h-7 rounded-[4px] border border-danger-border bg-surface px-2.5 text-xs font-medium text-danger hover:bg-danger-bg"
          >
            Retry
          </button>
        </div>
      ) : (runsQuery.data?.runs.length ?? 0) === 0 ? (
        <div className="rounded-[6px] border border-border bg-surface px-6 py-10 text-center">
          <p className="text-sm font-medium text-ink">
            No payroll runs match these filters.
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            {hasFilters
              ? "Try clearing your filters to view all available runs."
              : "Create a monthly payroll run to get started."}
          </p>
          <div className="mt-4 flex items-center justify-center gap-2">
            {hasFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="h-8 rounded-[4px] border border-border bg-surface px-3 text-xs font-medium text-ink-muted hover:border-border-strong hover:text-ink"
              >
                Clear filters
              </button>
            )}
            {user.role === "ops" && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-[4px] bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover"
              >
                <Plus size={16} strokeWidth={1.75} />
                <span>New payroll run</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="max-h-[calc(100vh-240px)] overflow-auto rounded-[6px] border border-border bg-surface">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="sticky top-0 z-10 border-b border-border bg-surface-subtle text-xs font-medium text-ink-muted">
              <tr>
                <th className="px-4 py-2">Client</th>
                <th className="px-4 py-2">Period</th>
                <th className="px-4 py-2">Pay date</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2 text-right">Lines</th>
                <th className="px-4 py-2 text-right">Totals by currency</th>
                <th className="px-4 py-2 text-right">Version</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {runsQuery.data?.runs.map((run) => (
                <tr key={run.id} className="hover:bg-surface-subtle/60">
                  <td className="px-4 py-2.5 font-medium text-ink">
                    <Link
                      to={`/runs/${run.id}`}
                      className="hover:text-accent hover:underline"
                    >
                      {run.clientName}
                    </Link>
                  </td>
                  <td className="num px-4 py-2.5 text-xs text-ink-muted">
                    {formatPeriod(run.periodMonth)}
                  </td>
                  <td className="num px-4 py-2.5 text-xs text-ink">
                    {run.payDate}
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusBadge status={run.status} />
                  </td>
                  <td className="num px-4 py-2.5 text-right text-xs text-ink-muted">
                    {run.lineCount}
                  </td>
                  <td className="num px-4 py-2.5 text-right text-xs text-ink">
                    {run.totalsByCurrency.length === 0 ? (
                      <span className="text-ink-subtle">—</span>
                    ) : (
                      <div className="flex flex-col items-end gap-0.5">
                        {run.totalsByCurrency.map((t) => (
                          <span key={t.currency}>
                            {formatMoney(t.totalCents, t.currency)}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="num px-4 py-2.5 text-right text-xs text-ink-subtle">
                    v{run.version}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <CreateRunModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  );
}
