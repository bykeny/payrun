import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  Download,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { Skeleton, TableSkeleton } from "../components/Skeleton";
import { StatusBadge } from "../components/StatusBadge";
import { useToast } from "../components/Toast";
import {
  api,
  ApiError,
  type CsvRowError,
  type PayrollLine,
  type User,
} from "../lib/api";
import {
  centsToMajorString,
  computeAuditDiff,
  formatAuditAction,
  formatDateTime,
  formatMoney,
  formatPeriod,
  formatRoleLabel,
  parseMajorToCents,
} from "../lib/format";

type DecisionMode = "approve" | "reject" | null;

export function RunDetailPage({ user }: { user: User }) {
  const { id = "" } = useParams();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [conflictBanner, setConflictBanner] = useState(false);
  const [decisionMode, setDecisionMode] = useState<DecisionMode>(null);
  const [decisionComment, setDecisionComment] = useState("");
  const [decisionError, setDecisionError] = useState<string | null>(null);

  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [editGross, setEditGross] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [lineError, setLineError] = useState<string | null>(null);

  const [addEmpId, setAddEmpId] = useState("");
  const [addGross, setAddGross] = useState("");
  const [addNotes, setAddNotes] = useState("");
  const [selectedCsvName, setSelectedCsvName] = useState<string | null>(null);
  const [csvText, setCsvText] = useState("");
  const [showCsvPaste, setShowCsvPaste] = useState(false);
  const [csvErrors, setCsvErrors] = useState<CsvRowError[]>([]);
  const [csvErrorSummary, setCsvErrorSummary] = useState<string | null>(null);

  const runQuery = useQuery({
    queryKey: ["run", id],
    queryFn: () => api.getRun(id),
    enabled: Boolean(id),
  });

  const auditQuery = useQuery({
    queryKey: ["run-audit", id],
    queryFn: () => api.getRunAudit(id),
    enabled: Boolean(id),
  });

  const clientId = runQuery.data?.run.clientId;
  const isDraftOps =
    runQuery.data?.run.status === "draft" && user.role === "ops";

  const employeesQuery = useQuery({
    queryKey: ["employees", clientId],
    queryFn: () => api.getEmployees(clientId),
    enabled: Boolean(clientId && isDraftOps),
  });

  async function refreshRun() {
    setConflictBanner(false);
    setEditingLineId(null);
    setLineError(null);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["run", id] }),
      queryClient.invalidateQueries({ queryKey: ["run-audit", id] }),
      queryClient.invalidateQueries({ queryKey: ["runs"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
    ]);
  }

  function handleMutationError(err: unknown, fallback: string) {
    if (err instanceof ApiError && err.status === 409) {
      setConflictBanner(true);
      setDecisionMode(null);
      return;
    }
    const msg = err instanceof ApiError ? err.message : fallback;
    pushToast(msg, "error");
  }

  const transitionMutation = useMutation({
    mutationFn: async (params: {
      action: "submit" | "approve" | "reject" | "reopen" | "pay";
      version: number;
      comment?: string;
    }) => {
      switch (params.action) {
        case "submit":
          return api.submitRun(id, params.version);
        case "approve":
          return api.approveRun(id, params.version, params.comment);
        case "reject":
          return api.rejectRun(id, params.version, params.comment ?? "");
        case "reopen":
          return api.reopenRun(id, params.version);
        case "pay":
          return api.payRun(id, params.version);
      }
    },
    onSuccess: async (_res, vars) => {
      setDecisionMode(null);
      setDecisionComment("");
      setDecisionError(null);
      await refreshRun();
      pushToast(`Run ${formatAuditAction(`run_${vars.action === "submit" ? "submitted" : vars.action === "approve" ? "approved" : vars.action === "reject" ? "rejected" : vars.action === "reopen" ? "reopened" : "paid"}`).toLowerCase()}`);
    },
    onError: (err, vars) => {
      if (
        vars.action === "reject" &&
        err instanceof ApiError &&
        err.status === 400
      ) {
        setDecisionError(err.message);
        return;
      }
      handleMutationError(err, "Transition failed");
    },
  });

  const updateLineMutation = useMutation({
    mutationFn: (params: {
      lineId: string;
      grossCents: number;
      notes: string | null;
      version: number;
    }) =>
      api.updateLine(id, params.lineId, {
        grossCents: params.grossCents,
        notes: params.notes,
        version: params.version,
      }),
    onSuccess: async () => {
      setEditingLineId(null);
      setLineError(null);
      await refreshRun();
      pushToast("Payroll line updated");
    },
    onError: (err) => handleMutationError(err, "Failed to update line"),
  });

  const deleteLineMutation = useMutation({
    mutationFn: (params: { lineId: string; version: number }) =>
      api.deleteLine(id, params.lineId, params.version),
    onSuccess: async () => {
      await refreshRun();
      pushToast("Payroll line removed");
    },
    onError: (err) => handleMutationError(err, "Failed to remove line"),
  });

  const addLineMutation = useMutation({
    mutationFn: (params: {
      employeeId: string;
      grossCents: number;
      notes: string | null;
      version: number;
    }) => api.addLine(id, params),
    onSuccess: async () => {
      setAddEmpId("");
      setAddGross("");
      setAddNotes("");
      setLineError(null);
      await refreshRun();
      pushToast("Employee added to payroll run");
    },
    onError: (err) => handleMutationError(err, "Failed to add employee line"),
  });

  const importCsvMutation = useMutation({
    mutationFn: (params: { csv: string; version: number }) =>
      api.importCsv(id, params),
    onSuccess: async (res) => {
      setCsvText("");
      setSelectedCsvName(null);
      setShowCsvPaste(false);
      setCsvErrors([]);
      setCsvErrorSummary(null);
      await refreshRun();
      pushToast(
        `Imported ${res.importedLineCount} line${res.importedLineCount === 1 ? "" : "s"} (replaced ${res.previousLineCount})`,
      );
    },
    onError: (err) => {
      if (
        err instanceof ApiError &&
        err.code === "CSV_VALIDATION_ERROR" &&
        Array.isArray(err.details)
      ) {
        setCsvErrorSummary(err.message);
        setCsvErrors(err.details as CsvRowError[]);
        return;
      }
      handleMutationError(err, "CSV import failed");
    },
  });

  function startEdit(line: PayrollLine) {
    setLineError(null);
    setEditingLineId(line.id);
    setEditGross(centsToMajorString(line.grossCents));
    setEditNotes(line.notes ?? "");
  }

  function submitEdit(line: PayrollLine) {
    if (!runQuery.data) return;
    const cents = parseMajorToCents(editGross);
    if (cents === null) {
      setLineError("Enter a valid non-negative gross amount (up to 2 decimals).");
      return;
    }
    setLineError(null);
    updateLineMutation.mutate({
      lineId: line.id,
      grossCents: cents,
      notes: editNotes.trim() || null,
      version: runQuery.data.run.version,
    });
  }

  function handleAddLine(e: FormEvent) {
    e.preventDefault();
    if (!runQuery.data) return;
    if (!addEmpId) {
      setLineError("Select an employee to add.");
      return;
    }
    const cents = parseMajorToCents(addGross);
    if (cents === null) {
      setLineError("Enter a valid non-negative gross amount (up to 2 decimals).");
      return;
    }
    setLineError(null);
    addLineMutation.mutate({
      employeeId: addEmpId,
      grossCents: cents,
      notes: addNotes.trim() || null,
      version: runQuery.data.run.version,
    });
  }

  function handleDecisionSubmit(e: FormEvent) {
    e.preventDefault();
    if (!runQuery.data || !decisionMode) return;
    const trimmed = decisionComment.trim();
    if (decisionMode === "reject" && trimmed.length === 0) {
      setDecisionError("A comment is required when rejecting a payroll run.");
      return;
    }
    setDecisionError(null);
    transitionMutation.mutate({
      action: decisionMode,
      version: runQuery.data.run.version,
      comment: trimmed || undefined,
    });
  }

  function downloadTemplate() {
    if (!runQuery.data) return;
    const header = "employee_email,gross_amount,notes";
    const rows = runQuery.data.lines.map((line) => {
      const escapedNotes = (line.notes ?? "").replaceAll('"', '""');
      const notesCell = escapedNotes ? `"${escapedNotes}"` : "";
      return `${line.employeeEmail},${centsToMajorString(line.grossCents)},${notesCell}`;
    });
    const csv = [header, ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `payrun-${formatPeriod(runQuery.data.run.periodMonth)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (runQuery.isLoading) {
    return (
      <div className="mx-auto max-w-7xl space-y-6">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-8 w-80" />
        <TableSkeleton rows={5} columns={6} />
      </div>
    );
  }

  if (runQuery.isError || !runQuery.data) {
    const isNotFound =
      runQuery.error instanceof ApiError && runQuery.error.status === 404;
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Link
          to="/runs"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink"
        >
          <ArrowLeft size={16} strokeWidth={1.75} />
          <span>Back to payroll runs</span>
        </Link>
        <div className="flex items-center justify-between gap-4 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-sm text-danger">
          <div className="flex items-center gap-2">
            <AlertCircle size={16} strokeWidth={1.75} />
            <span>
              {isNotFound
                ? "Payroll run not found or you do not have access to it."
                : "Failed to load payroll run."}
            </span>
          </div>
          {!isNotFound && (
            <button
              type="button"
              onClick={() => void runQuery.refetch()}
              className="h-7 rounded-[4px] border border-danger-border bg-surface px-2.5 text-xs font-medium text-danger"
            >
              Retry
            </button>
          )}
        </div>
      </div>
    );
  }

  const { run, client, lines, totalsByCurrency } = runQuery.data;

  const canSubmit =
    run.status === "draft" && user.role === "ops" && lines.length > 0;
  const canApproveOrReject =
    run.status === "submitted" &&
    user.role === "client_approver" &&
    user.clientId === run.clientId;
  const canReopen = run.status === "rejected" && user.role === "ops";
  const isApproverOfRun = run.approvedBy !== null && run.approvedBy === user.id;
  const canPay =
    run.status === "approved" &&
    (user.role === "ops" || user.role === "admin") &&
    !isApproverOfRun;

  const existingEmployeeIds = new Set(lines.map((l) => l.employeeId));
  const availableEmployees = (employeesQuery.data?.employees ?? []).filter(
    (emp) => emp.active && !existingEmployeeIds.has(emp.id),
  );

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {conflictBanner && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-status-submitted-border bg-status-submitted-bg px-4 py-3 text-sm text-status-submitted-text"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle size={16} strokeWidth={1.75} className="shrink-0" />
            <span className="font-medium">
              This run was changed by someone else. Reload to see the latest
              version.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void refreshRun()}
            className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-status-submitted-border bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-subtle"
          >
            <RefreshCw size={16} strokeWidth={1.75} />
            <span>Reload</span>
          </button>
        </div>
      )}

      <div>
        <Link
          to="/runs"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink"
        >
          <ArrowLeft size={16} strokeWidth={1.75} />
          <span>Payroll runs</span>
        </Link>

        <div className="mt-2 flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold leading-7 tracking-tight text-ink">
                {client.name}
              </h1>
              <span className="num text-base font-medium text-ink-muted">
                {formatPeriod(run.periodMonth)}
              </span>
              <StatusBadge status={run.status} />
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-4 text-xs text-ink-muted">
              <span>
                Pay date <span className="num text-ink">{run.payDate}</span>
              </span>
              <span>
                Version <span className="num text-ink">v{run.version}</span>
              </span>
              <span>
                Employees{" "}
                <span className="num text-ink">{lines.length}</span>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canSubmit && (
              <button
                type="button"
                disabled={transitionMutation.isPending}
                onClick={() =>
                  transitionMutation.mutate({
                    action: "submit",
                    version: run.version,
                  })
                }
                className="h-8 rounded-[4px] bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
              >
                Submit for approval
              </button>
            )}

            {run.status === "draft" &&
              user.role === "ops" &&
              lines.length === 0 && (
                <span className="text-xs text-ink-subtle">
                  Add at least one employee line to submit.
                </span>
              )}

            {canApproveOrReject && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setDecisionError(null);
                    setDecisionComment("");
                    setDecisionMode("reject");
                  }}
                  className="h-8 rounded-[4px] border border-danger-border bg-surface px-3 text-xs font-medium text-danger hover:bg-danger-bg"
                >
                  Reject
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDecisionError(null);
                    setDecisionComment("");
                    setDecisionMode("approve");
                  }}
                  className="h-8 rounded-[4px] bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover"
                >
                  Approve
                </button>
              </>
            )}

            {canReopen && (
              <button
                type="button"
                disabled={transitionMutation.isPending}
                onClick={() =>
                  transitionMutation.mutate({
                    action: "reopen",
                    version: run.version,
                  })
                }
                className="h-8 rounded-[4px] bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
              >
                Reopen as draft
              </button>
            )}

            {canPay && (
              <button
                type="button"
                disabled={transitionMutation.isPending}
                onClick={() =>
                  transitionMutation.mutate({
                    action: "pay",
                    version: run.version,
                  })
                }
                className="h-8 rounded-[4px] bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
              >
                Mark as paid
              </button>
            )}

            {run.status === "approved" &&
              (user.role === "ops" || user.role === "admin") &&
              isApproverOfRun && (
                <span className="text-xs text-ink-muted">
                  Separation of duties: you approved this run and cannot mark it
                  paid.
                </span>
              )}
          </div>
        </div>
      </div>

      {run.decisionComment && (
        <div
          className={`rounded-[6px] border px-4 py-2.5 text-xs ${
            run.status === "rejected"
              ? "border-status-rejected-border bg-status-rejected-bg text-status-rejected-text"
              : "border-border bg-surface-subtle text-ink-muted"
          }`}
        >
          <span className="font-medium">Decision comment: </span>
          <span>{run.decisionComment}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-6">
          <section aria-labelledby="totals-heading">
            <div className="mb-2 flex items-baseline justify-between gap-4">
              <h2
                id="totals-heading"
                className="text-base font-semibold text-ink"
              >
                Totals by currency
              </h2>
              <span className="text-xs text-ink-subtle">
                Employer costs use illustrative demo rates, not tax advice.
              </span>
            </div>

            {totalsByCurrency.length === 0 ? (
              <div className="rounded-[6px] border border-border bg-surface px-4 py-4 text-xs text-ink-subtle">
                No payroll lines yet.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-[6px] border border-border bg-surface">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="border-b border-border bg-surface-subtle text-xs font-medium text-ink-muted">
                    <tr>
                      <th className="px-4 py-2">Currency</th>
                      <th className="px-4 py-2 text-right">Employees</th>
                      <th className="px-4 py-2 text-right">Gross</th>
                      <th className="px-4 py-2 text-right">
                        Employer cost (est.)
                      </th>
                      <th className="px-4 py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {totalsByCurrency.map((t) => (
                      <tr key={t.currency}>
                        <td className="num px-4 py-2 text-xs font-medium text-ink">
                          {t.currency}
                        </td>
                        <td className="num px-4 py-2 text-right text-xs text-ink-muted">
                          {t.lineCount}
                        </td>
                        <td className="num px-4 py-2 text-right text-xs text-ink">
                          {formatMoney(t.grossCents, t.currency)}
                        </td>
                        <td className="num px-4 py-2 text-right text-xs text-ink-muted">
                          {formatMoney(t.employerCostCents, t.currency)}
                        </td>
                        <td className="num px-4 py-2 text-right text-xs font-semibold text-ink">
                          {formatMoney(t.totalCents, t.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section aria-labelledby="lines-heading" className="space-y-3">
            <h2 id="lines-heading" className="text-base font-semibold text-ink">
              Payroll lines
            </h2>

            {lineError && (
              <div className="rounded-[4px] border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
                {lineError}
              </div>
            )}

            <div className="overflow-x-auto rounded-[6px] border border-border bg-surface">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="border-b border-border bg-surface-subtle text-xs font-medium text-ink-muted">
                  <tr>
                    <th className="px-3 py-2">Employee</th>
                    <th className="px-2 py-2">Country</th>
                    <th className="px-2 py-2 text-right">Gross</th>
                    <th className="px-2 py-2 text-right whitespace-nowrap">
                      Employer cost
                    </th>
                    <th className="px-2 py-2 text-right">Total</th>
                    <th className="px-2 py-2">Notes</th>
                    {isDraftOps && (
                      <th className="px-3 py-2 text-right">Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {lines.length === 0 ? (
                    <tr>
                      <td
                        colSpan={isDraftOps ? 7 : 6}
                        className="px-4 py-6 text-center text-xs text-ink-subtle"
                      >
                        No employee lines in this run.
                      </td>
                    </tr>
                  ) : (
                    lines.map((line) => {
                      const isEditing = editingLineId === line.id;
                      return (
                        <tr key={line.id} className="hover:bg-surface-subtle/40">
                          <td className="px-3 py-2">
                            <div className="font-medium text-ink whitespace-nowrap">
                              {line.employeeName}
                            </div>
                            <div
                              className="num max-w-[160px] truncate text-xs text-ink-subtle"
                              title={line.employeeEmail}
                            >
                              {line.employeeEmail}
                            </div>
                          </td>
                          <td className="num px-2 py-2 text-xs text-ink-muted">
                            {line.countryCode}
                          </td>
                          <td className="num px-2 py-2 text-right text-xs text-ink whitespace-nowrap">
                            {isEditing ? (
                              <input
                                type="text"
                                inputMode="decimal"
                                aria-label={`Gross salary for ${line.employeeName}`}
                                value={editGross}
                                onChange={(e) => setEditGross(e.target.value)}
                                className="num h-7 w-24 rounded-[4px] border border-border-strong bg-surface px-1.5 text-right text-xs text-ink"
                              />
                            ) : (
                              formatMoney(line.grossCents, line.currency)
                            )}
                          </td>
                          <td className="num px-2 py-2 text-right text-xs text-ink-muted whitespace-nowrap">
                            {formatMoney(line.employerCostCents, line.currency)}
                          </td>
                          <td className="num px-2 py-2 text-right text-xs font-medium text-ink whitespace-nowrap">
                            {formatMoney(
                              line.grossCents + line.employerCostCents,
                              line.currency,
                            )}
                          </td>
                          <td className="px-2 py-2 text-xs text-ink-muted">
                            {isEditing ? (
                              <input
                                type="text"
                                aria-label={`Notes for ${line.employeeName}`}
                                value={editNotes}
                                onChange={(e) => setEditNotes(e.target.value)}
                                placeholder="Note"
                                className="h-7 w-28 rounded-[4px] border border-border-strong bg-surface px-1.5 text-xs text-ink"
                              />
                            ) : (
                              line.notes || (
                                <span className="text-ink-subtle">—</span>
                              )
                            )}
                          </td>
                          {isDraftOps && (
                            <td className="px-3 py-2 text-right">
                              {isEditing ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={updateLineMutation.isPending}
                                    onClick={() => submitEdit(line)}
                                    aria-label="Save line"
                                    className="rounded-[4px] bg-accent p-1 text-white hover:bg-accent-hover disabled:opacity-60"
                                  >
                                    <Check size={16} strokeWidth={1.75} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingLineId(null);
                                      setLineError(null);
                                    }}
                                    aria-label="Cancel edit"
                                    className="rounded-[4px] border border-border bg-surface p-1 text-ink-muted hover:text-ink"
                                  >
                                    <X size={16} strokeWidth={1.75} />
                                  </button>
                                </div>
                              ) : (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => startEdit(line)}
                                    aria-label={`Edit ${line.employeeName}`}
                                    className="rounded-[4px] p-1 text-ink-muted hover:bg-surface-subtle hover:text-ink"
                                  >
                                    <Pencil size={16} strokeWidth={1.75} />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={deleteLineMutation.isPending}
                                    onClick={() =>
                                      deleteLineMutation.mutate({
                                        lineId: line.id,
                                        version: run.version,
                                      })
                                    }
                                    aria-label={`Remove ${line.employeeName}`}
                                    className="rounded-[4px] p-1 text-ink-muted hover:bg-danger-bg hover:text-danger disabled:opacity-60"
                                  >
                                    <Trash2 size={16} strokeWidth={1.75} />
                                  </button>
                                </div>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {isDraftOps && availableEmployees.length > 0 && (
              <form
                onSubmit={handleAddLine}
                className="flex flex-wrap items-end gap-2 rounded-[6px] border border-border bg-surface p-3"
              >
                <div className="min-w-[200px] flex-1">
                  <label
                    htmlFor="add-emp"
                    className="mb-1 block text-xs font-medium text-ink-muted"
                  >
                    Add employee
                  </label>
                  <select
                    id="add-emp"
                    value={addEmpId}
                    onChange={(e) => {
                      const empId = e.target.value;
                      setAddEmpId(empId);
                      const found = availableEmployees.find(
                        (emp) => emp.id === empId,
                      );
                      if (found) {
                        setAddGross(
                          centsToMajorString(found.monthlyGrossCents),
                        );
                      }
                    }}
                    className="h-8 w-full rounded-[4px] border border-border bg-surface px-2 text-xs text-ink"
                  >
                    <option value="">Select active employee…</option>
                    {availableEmployees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name} ({emp.countryCode}/{emp.currency})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="add-gross"
                    className="mb-1 block text-xs font-medium text-ink-muted"
                  >
                    Gross amount
                  </label>
                  <input
                    id="add-gross"
                    type="text"
                    inputMode="decimal"
                    value={addGross}
                    onChange={(e) => setAddGross(e.target.value)}
                    placeholder="4200.00"
                    className="num h-8 w-28 rounded-[4px] border border-border bg-surface px-2 text-right text-xs text-ink"
                  />
                </div>

                <div>
                  <label
                    htmlFor="add-notes"
                    className="mb-1 block text-xs font-medium text-ink-muted"
                  >
                    Notes
                  </label>
                  <input
                    id="add-notes"
                    type="text"
                    value={addNotes}
                    onChange={(e) => setAddNotes(e.target.value)}
                    placeholder="Optional"
                    className="h-8 w-36 rounded-[4px] border border-border bg-surface px-2 text-xs text-ink"
                  />
                </div>

                <button
                  type="submit"
                  disabled={addLineMutation.isPending}
                  className="inline-flex h-8 items-center gap-1 rounded-[4px] border border-border-strong bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-subtle disabled:opacity-60"
                >
                  <Plus size={16} strokeWidth={1.75} />
                  <span>Add</span>
                </button>
              </form>
            )}
          </section>

          {isDraftOps && (
            <section
              aria-labelledby="csv-heading"
              className="rounded-[6px] border border-border bg-surface p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2
                    id="csv-heading"
                    className="text-base font-semibold text-ink"
                  >
                    CSV import
                  </h2>
                  <p className="mt-1 text-xs text-ink-muted">
                    Expected columns:{" "}
                    <span className="num text-ink">
                      employee_email,gross_amount,notes
                    </span>
                    . Imports replace all draft lines in a single transaction
                    (all or nothing).
                  </p>
                </div>

                <button
                  type="button"
                  onClick={downloadTemplate}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-border bg-surface px-3 text-xs font-medium text-ink-muted hover:border-border-strong hover:text-ink"
                >
                  <Download size={16} strokeWidth={1.75} />
                  <span>Download template</span>
                </button>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-dashed border-border-strong bg-surface-subtle/50 px-4 py-3">
                <div className="flex items-center gap-2 text-xs text-ink-muted">
                  <Upload size={16} strokeWidth={1.75} />
                  <span>
                    {selectedCsvName
                      ? `Loaded: ${selectedCsvName}`
                      : csvText.trim().length > 0
                        ? "CSV text ready to import."
                        : "Upload a CSV file or paste CSV rows."}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCsvPaste((prev) => !prev)}
                    className="inline-flex h-8 items-center rounded-[4px] border border-border bg-surface px-3 text-xs font-medium text-ink-muted hover:border-border-strong hover:text-ink"
                  >
                    {showCsvPaste ? "Hide paste box" : "Paste CSV text"}
                  </button>
                  <label className="inline-flex h-8 cursor-pointer items-center rounded-[4px] border border-border bg-surface px-3 text-xs font-medium text-ink hover:border-border-strong">
                    <span>Select CSV file</span>
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      className="sr-only"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const content = await file.text();
                        setSelectedCsvName(file.name);
                        setCsvText(content);
                        setCsvErrors([]);
                        setCsvErrorSummary(null);
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>
              </div>

              {showCsvPaste && (
                <div className="mt-3">
                  <label
                    htmlFor="csv-paste-input"
                    className="mb-1 block text-xs font-medium text-ink-muted"
                  >
                    CSV content
                  </label>
                  <textarea
                    id="csv-paste-input"
                    rows={5}
                    value={csvText}
                    onChange={(e) => {
                      setSelectedCsvName(null);
                      setCsvText(e.target.value);
                      if (csvErrors.length > 0) {
                        setCsvErrors([]);
                        setCsvErrorSummary(null);
                      }
                    }}
                    placeholder={"employee_email,gross_amount,notes\nhuimin.chua@globexasia.demo,7500.00,Monthly salary"}
                    className="num w-full rounded-[4px] border border-border bg-surface p-2 text-xs text-ink"
                  />
                </div>
              )}

              {csvText.trim().length > 0 && (
                <div className="mt-3 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCsvText("");
                      setSelectedCsvName(null);
                      setCsvErrors([]);
                      setCsvErrorSummary(null);
                    }}
                    className="h-8 rounded-[4px] border border-border bg-surface px-3 text-xs font-medium text-ink-muted hover:border-border-strong hover:text-ink"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    disabled={importCsvMutation.isPending}
                    onClick={() => {
                      setCsvErrors([]);
                      setCsvErrorSummary(null);
                      importCsvMutation.mutate({
                        csv: csvText,
                        version: run.version,
                      });
                    }}
                    className="h-8 rounded-[4px] bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                  >
                    {importCsvMutation.isPending
                      ? "Importing…"
                      : "Import and replace lines"}
                  </button>
                </div>
              )}

              {csvErrors.length > 0 && (
                <div
                  role="alert"
                  className="mt-3 rounded-[4px] border border-danger-border bg-danger-bg"
                >
                  <div className="flex items-center gap-2 border-b border-danger-border px-3 py-2 text-xs font-medium text-danger">
                    <AlertCircle size={16} strokeWidth={1.75} />
                    <span>
                      {csvErrorSummary ??
                        "CSV contains validation errors; no lines were changed."}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead className="border-b border-danger-border text-danger">
                        <tr>
                          <th className="w-16 px-3 py-1.5 text-right font-medium">
                            Row
                          </th>
                          <th className="w-36 px-3 py-1.5 font-medium">
                            Field
                          </th>
                          <th className="px-3 py-1.5 font-medium">Message</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-danger-border/60 bg-surface text-ink">
                        {csvErrors.map((err, idx) => (
                          <tr key={`${err.row}-${err.field}-${idx}`}>
                            <td className="num px-3 py-1.5 text-right text-danger">
                              {err.row}
                            </td>
                            <td className="num px-3 py-1.5 text-ink-muted">
                              {err.field}
                            </td>
                            <td className="px-3 py-1.5 text-ink">
                              {err.message}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>

        <aside aria-labelledby="audit-heading" className="min-w-0">
          <div className="rounded-[6px] border border-border bg-surface">
            <div className="border-b border-border px-4 py-3">
              <h2 id="audit-heading" className="text-base font-semibold text-ink">
                Audit timeline
              </h2>
              <p className="text-xs text-ink-subtle">
                Append-only history of changes to this run
              </p>
            </div>

            {auditQuery.isLoading ? (
              <div className="space-y-3 p-4">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : auditQuery.isError ? (
              <p className="p-4 text-xs text-danger">
                Could not load audit log.
              </p>
            ) : (auditQuery.data?.entries.length ?? 0) === 0 ? (
              <p className="p-4 text-xs text-ink-subtle">
                No audit entries recorded.
              </p>
            ) : (
              <ol className="divide-y divide-border">
                {auditQuery.data?.entries.map((entry) => {
                  const diffs = computeAuditDiff(
                    entry.beforeState,
                    entry.afterState,
                  );
                  return (
                    <li key={entry.id} className="px-4 py-3 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-medium text-ink">
                          {formatAuditAction(entry.action)}
                        </span>
                        <span className="num shrink-0 text-ink-subtle">
                          {formatDateTime(entry.createdAt)}
                        </span>
                      </div>

                      <div className="mt-0.5 text-ink-muted">
                        {entry.actorName}{" "}
                        <span className="text-ink-subtle">
                          ({formatRoleLabel(entry.actorRole)})
                        </span>
                      </div>

                      {entry.comment && (
                        <p className="mt-1.5 rounded-[4px] border border-border bg-surface-subtle px-2 py-1 text-ink">
                          {entry.comment}
                        </p>
                      )}

                      {diffs.length > 0 && (
                        <ul className="mt-1.5 space-y-0.5">
                          {diffs.map((diff) => (
                            <li
                              key={diff.field}
                              className="flex items-baseline justify-between gap-2 text-ink-muted"
                            >
                              <span className="truncate">{diff.field}</span>
                              <span className="num shrink-0 text-right">
                                <span className="text-ink-subtle">
                                  {diff.before}
                                </span>
                                <span className="mx-1 text-border-strong">
                                  →
                                </span>
                                <span className="text-ink">{diff.after}</span>
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </aside>
      </div>

      {decisionMode && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-ink/30 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="decision-modal-title"
        >
          <div className="w-full max-w-md rounded-[6px] border border-border bg-surface">
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <h2
                id="decision-modal-title"
                className="text-base font-semibold text-ink"
              >
                {decisionMode === "approve"
                  ? "Approve payroll run"
                  : "Reject payroll run"}
              </h2>
              <button
                type="button"
                onClick={() => setDecisionMode(null)}
                aria-label="Close modal"
                className="rounded-[4px] p-1 text-ink-subtle hover:bg-surface-subtle hover:text-ink"
              >
                <X size={16} strokeWidth={1.75} />
              </button>
            </div>

            <form onSubmit={handleDecisionSubmit} className="space-y-4 p-4">
              <p className="text-xs text-ink-muted">
                {client.name} ·{" "}
                <span className="num">{formatPeriod(run.periodMonth)}</span> ·{" "}
                <span className="num">v{run.version}</span>
              </p>

              <div>
                <label
                  htmlFor="decision-comment"
                  className="mb-1 block text-xs font-medium text-ink-muted"
                >
                  Comment{" "}
                  {decisionMode === "reject" ? (
                    <span className="text-danger">(required)</span>
                  ) : (
                    <span className="text-ink-subtle">(optional)</span>
                  )}
                </label>
                <textarea
                  id="decision-comment"
                  rows={3}
                  value={decisionComment}
                  onChange={(e) => setDecisionComment(e.target.value)}
                  placeholder={
                    decisionMode === "reject"
                      ? "Explain what needs to be fixed before resubmission."
                      : "Optional approval note."
                  }
                  className="w-full rounded-[4px] border border-border bg-surface px-3 py-2 text-sm text-ink"
                  required={decisionMode === "reject"}
                />
              </div>

              {decisionError && (
                <div className="rounded-[4px] border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
                  {decisionError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => setDecisionMode(null)}
                  className="h-8 rounded-[4px] border border-border bg-surface px-3 text-xs font-medium text-ink-muted hover:border-border-strong hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={transitionMutation.isPending}
                  className={`h-8 rounded-[4px] px-3 text-xs font-medium text-white disabled:opacity-60 ${
                    decisionMode === "reject"
                      ? "bg-danger hover:opacity-90"
                      : "bg-accent hover:bg-accent-hover"
                  }`}
                >
                  {transitionMutation.isPending
                    ? "Saving…"
                    : decisionMode === "reject"
                      ? "Confirm rejection"
                      : "Confirm approval"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
