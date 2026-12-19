import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useToast } from "./Toast";

function defaultPeriodMonth(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function CreateRunModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [clientId, setClientId] = useState("");
  const [periodMonth, setPeriodMonth] = useState(defaultPeriodMonth);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const clientsQuery = useQuery({
    queryKey: ["clients"],
    queryFn: api.getClients,
    enabled: open,
  });

  const effectiveClientId =
    clientId || clientsQuery.data?.clients[0]?.id || "";

  const createMutation = useMutation({
    mutationFn: () =>
      api.createRun({ clientId: effectiveClientId, periodMonth }),
    onSuccess: async (detail) => {
      await queryClient.invalidateQueries({ queryKey: ["runs"] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      pushToast(`Created payroll run for ${detail.client.name}`);
      onClose();
      navigate(`/runs/${detail.run.id}`);
    },
    onError: (err) => {
      setErrorMsg(
        err instanceof ApiError
          ? err.message
          : "Could not create payroll run",
      );
    },
  });

  if (!open) {
    return null;
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    if (!effectiveClientId) {
      setErrorMsg("Select a client company.");
      return;
    }
    createMutation.mutate();
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-ink/30 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-run-title"
    >
      <div className="w-full max-w-md rounded-[6px] border border-border bg-surface">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2
            id="create-run-title"
            className="text-base font-semibold text-ink"
          >
            New payroll run
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-[4px] p-1 text-ink-subtle hover:bg-surface-subtle hover:text-ink"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-4">
          <p className="text-xs text-ink-muted">
            Draft lines are auto-populated from the client&apos;s active
            employees and the pay date is snapshotted from the client&apos;s pay
            day.
          </p>

          <div>
            <label
              htmlFor="new-run-client"
              className="mb-1 block text-xs font-medium text-ink-muted"
            >
              Client
            </label>
            <select
              id="new-run-client"
              value={effectiveClientId}
              onChange={(e) => setClientId(e.target.value)}
              className="h-9 w-full rounded-[4px] border border-border bg-surface px-3 text-sm text-ink"
              required
            >
              {(clientsQuery.data?.clients ?? []).map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name} (pay day {client.payDay})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="new-run-month"
              className="mb-1 block text-xs font-medium text-ink-muted"
            >
              Payroll period
            </label>
            <input
              id="new-run-month"
              type="month"
              value={periodMonth}
              onChange={(e) => setPeriodMonth(e.target.value)}
              className="num h-9 w-full rounded-[4px] border border-border bg-surface px-3 text-sm text-ink"
              required
            />
          </div>

          {errorMsg && (
            <div className="rounded-[4px] border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-[4px] border border-border bg-surface px-3 text-xs font-medium text-ink-muted hover:border-border-strong hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="h-8 rounded-[4px] bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              {createMutation.isPending ? "Creating…" : "Create draft run"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
