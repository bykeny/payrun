import type { PayrollRunStatus } from "../lib/api";
import { formatStatusLabel } from "../lib/format";

const STATUS_CLASSES: Record<PayrollRunStatus, string> = {
  draft:
    "bg-status-draft-bg text-status-draft-text border-status-draft-border",
  submitted:
    "bg-status-submitted-bg text-status-submitted-text border-status-submitted-border",
  approved:
    "bg-status-approved-bg text-status-approved-text border-status-approved-border",
  rejected:
    "bg-status-rejected-bg text-status-rejected-text border-status-rejected-border",
  paid: "bg-status-paid-bg text-status-paid-text border-status-paid-border",
};

export function StatusBadge({ status }: { status: PayrollRunStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-[4px] border px-2 py-0.5 text-xs font-medium leading-4 whitespace-nowrap ${STATUS_CLASSES[status]}`}
    >
      {formatStatusLabel(status)}
    </span>
  );
}
