import { useQuery } from "@tanstack/react-query";
import { AlertCircle, ArrowRight, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { CreateRunModal } from "../components/CreateRunModal";
import { Skeleton, TableSkeleton } from "../components/Skeleton";
import { StatusBadge } from "../components/StatusBadge";
import { api, type PayrollRunStatus, type User } from "../lib/api";
import {
  formatPeriod,
  formatStatusLabel,
  getDaysRemaining,
} from "../lib/format";

const STATUS_ORDER: PayrollRunStatus[] = [
  "draft",
  "submitted",
  "approved",
  "rejected",
  "paid",
];

export function DashboardPage({ user }: { user: User }) {
  const [createOpen, setCreateOpen] = useState(false);

  const dashboardQuery = useQuery({
    queryKey: ["dashboard"],
    queryFn: api.getDashboard,
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold leading-7 tracking-tight text-ink">
            Dashboard
          </h1>
          <p className="mt-1 text-xs text-ink-muted">
            Payroll run status overview and upcoming payment deadlines.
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

      {dashboardQuery.isLoading ? (
        <>
          <div className="grid grid-cols-2 divide-y divide-border rounded-[6px] border border-border bg-surface sm:grid-cols-5 sm:divide-x sm:divide-y-0">
            {STATUS_ORDER.map((status) => (
              <div key={status} className="p-4">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="mt-2 h-6 w-10" />
              </div>
            ))}
          </div>
          <TableSkeleton rows={4} columns={5} />
        </>
      ) : dashboardQuery.isError ? (
        <div className="flex items-center justify-between gap-4 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-sm text-danger">
          <div className="flex items-center gap-2">
            <AlertCircle size={16} strokeWidth={1.75} />
            <span>Could not load dashboard metrics.</span>
          </div>
          <button
            type="button"
            onClick={() => void dashboardQuery.refetch()}
            className="h-7 rounded-[4px] border border-danger-border bg-surface px-2.5 text-xs font-medium text-danger hover:bg-danger-bg"
          >
            Retry
          </button>
        </div>
      ) : (
        <>
          <section
            aria-label="Payroll runs by status"
            className="grid grid-cols-2 divide-y divide-border rounded-[6px] border border-border bg-surface sm:grid-cols-5 sm:divide-x sm:divide-y-0"
          >
            {STATUS_ORDER.map((status) => (
              <Link
                key={status}
                to={`/runs?status=${status}`}
                className="flex flex-col px-4 py-3 transition-colors hover:bg-surface-subtle"
              >
                <span className="text-xs font-medium text-ink-muted">
                  {formatStatusLabel(status)}
                </span>
                <span className="num mt-1 text-2xl font-semibold leading-7 text-ink">
                  {dashboardQuery.data?.countsByStatus[status] ?? 0}
                </span>
              </Link>
            ))}
          </section>

          <section aria-labelledby="upcoming-heading">
            <div className="mb-2 flex items-center justify-between">
              <h2
                id="upcoming-heading"
                className="text-base font-semibold text-ink"
              >
                Upcoming pay dates
              </h2>
              <Link
                to="/runs"
                className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover"
              >
                <span>View all runs</span>
                <ArrowRight size={16} strokeWidth={1.75} />
              </Link>
            </div>

            {(dashboardQuery.data?.upcomingDeadlines.length ?? 0) === 0 ? (
              <div className="rounded-[6px] border border-border bg-surface px-6 py-8 text-center">
                <p className="text-sm font-medium text-ink">
                  No unpaid payroll runs scheduled.
                </p>
                <p className="mt-1 text-xs text-ink-muted">
                  All active payroll runs are paid.
                </p>
                {user.role === "ops" && (
                  <button
                    type="button"
                    onClick={() => setCreateOpen(true)}
                    className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-[4px] bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover"
                  >
                    <Plus size={16} strokeWidth={1.75} />
                    <span>Create payroll run</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-[6px] border border-border bg-surface">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="border-b border-border bg-surface-subtle text-xs font-medium text-ink-muted">
                    <tr>
                      <th className="px-4 py-2">Client</th>
                      <th className="px-4 py-2">Period</th>
                      <th className="px-4 py-2">Pay date</th>
                      <th className="px-4 py-2 text-right">Days remaining</th>
                      <th className="px-4 py-2">Status</th>
                      <th className="px-4 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {dashboardQuery.data?.upcomingDeadlines.map((row) => {
                      const remaining = getDaysRemaining(row.payDate);
                      return (
                        <tr
                          key={row.id}
                          className={
                            remaining.isOverdue
                              ? "bg-danger-bg hover:bg-danger-bg/80"
                              : "hover:bg-surface-subtle/60"
                          }
                        >
                          <td className="px-4 py-2.5 font-medium text-ink">
                            {row.clientName}
                          </td>
                          <td className="num px-4 py-2.5 text-xs text-ink-muted">
                            {formatPeriod(row.periodMonth)}
                          </td>
                          <td className="num px-4 py-2.5 text-xs text-ink">
                            {row.payDate}
                          </td>
                          <td
                            className={`num px-4 py-2.5 text-right text-xs font-medium ${
                              remaining.isOverdue
                                ? "text-danger"
                                : "text-ink-muted"
                            }`}
                          >
                            {remaining.label}
                          </td>
                          <td className="px-4 py-2.5">
                            <StatusBadge status={row.status} />
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <Link
                              to={`/runs/${row.id}`}
                              className="text-xs font-medium text-accent hover:text-accent-hover"
                            >
                              Open
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      <CreateRunModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  );
}
