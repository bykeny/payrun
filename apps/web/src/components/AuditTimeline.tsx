import {
  ArrowDownUp,
  BadgeCheck,
  Banknote,
  ChevronDown,
  ChevronRight,
  FilePlus2,
  Pencil,
  RotateCcw,
  Send,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import type { AuditEntry } from "../lib/api";
import {
  computeAuditDiff,
  formatAuditAction,
  formatDateTime,
  formatRoleLabel,
  getAuditSubject,
} from "../lib/format";
import { Skeleton } from "./Skeleton";

function ActionIcon({ action }: { action: string }) {
  const cls = "shrink-0";
  switch (action) {
    case "run_created":
      return <FilePlus2 size={16} strokeWidth={1.75} className={cls} />;
    case "run_submitted":
      return <Send size={16} strokeWidth={1.75} className={cls} />;
    case "run_approved":
      return <BadgeCheck size={16} strokeWidth={1.75} className={cls} />;
    case "run_rejected":
      return <XCircle size={16} strokeWidth={1.75} className={cls} />;
    case "run_reopened":
      return <RotateCcw size={16} strokeWidth={1.75} className={cls} />;
    case "run_paid":
      return <Banknote size={16} strokeWidth={1.75} className={cls} />;
    case "csv_imported":
      return <Upload size={16} strokeWidth={1.75} className={cls} />;
    case "line_deleted":
      return <Trash2 size={16} strokeWidth={1.75} className={cls} />;
    case "line_added":
      return <FilePlus2 size={16} strokeWidth={1.75} className={cls} />;
    case "line_updated":
      return <Pencil size={16} strokeWidth={1.75} className={cls} />;
    default:
      return <Pencil size={16} strokeWidth={1.75} className={cls} />;
  }
}

export function AuditTimeline({
  entries,
  isLoading,
  isError,
  onRetry,
}: {
  entries: AuditEntry[];
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}) {
  const [newestFirst, setNewestFirst] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const ordered = newestFirst ? [...entries].reverse() : entries;

  return (
    <aside aria-labelledby="audit-heading" className="min-w-0">
      <div className="rounded-[6px] border border-border bg-surface">
        <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
          <div>
            <h2 id="audit-heading" className="text-base font-semibold text-ink">
              Audit timeline
            </h2>
            <p className="text-xs text-ink-subtle">
              <span className="num">{entries.length}</span>{" "}
              {entries.length === 1 ? "event" : "events"} · Append-only
            </p>
          </div>

          {entries.length > 1 && (
            <button
              type="button"
              onClick={() => setNewestFirst((prev) => !prev)}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[4px] border border-border bg-surface px-2 text-xs text-ink-muted hover:border-border-strong hover:text-ink"
              title="Toggle timeline order"
            >
              <ArrowDownUp size={16} strokeWidth={1.75} />
              <span>{newestFirst ? "Newest" : "Oldest"}</span>
            </button>
          )}
        </div>

        {isLoading ? (
          <div className="space-y-3 p-4">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : isError ? (
          <div className="space-y-2 p-4 text-xs text-danger">
            <p>Could not load audit log.</p>
            <button
              type="button"
              onClick={onRetry}
              className="h-7 rounded-[4px] border border-danger-border bg-surface px-2.5 font-medium text-danger hover:bg-danger-bg"
            >
              Retry
            </button>
          </div>
        ) : ordered.length === 0 ? (
          <p className="p-4 text-xs text-ink-subtle">
            No audit entries recorded yet.
          </p>
        ) : (
          <ol className="divide-y divide-border">
            {ordered.map((entry) => {
              // The decision comment is already shown above as the entry's
              // comment; repeating it as a diff row only adds noise.
              const diffs = computeAuditDiff(
                entry.beforeState,
                entry.afterState,
              ).filter(
                (diff) => !(entry.comment && diff.field === "decision comment"),
              );
              const subject = getAuditSubject(
                entry.beforeState,
                entry.afterState,
              );
              const isExpanded = expandedId === entry.id;
              const hasRaw =
                entry.beforeState !== null || entry.afterState !== null;

              return (
                <li key={entry.id} className="px-3.5 py-3 text-xs">
                  <div className="flex items-start gap-2.5">
                    <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] border border-border bg-surface-subtle text-ink-muted">
                      <ActionIcon action={entry.action} />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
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
                          · {formatRoleLabel(entry.actorRole)}
                        </span>
                      </div>

                      {subject && (
                        <div className="mt-1 inline-block rounded-[4px] border border-border bg-surface-subtle px-1.5 py-0.5 text-xs text-ink">
                          {subject}
                        </div>
                      )}

                      {entry.comment && (
                        <p className="mt-1.5 rounded-[4px] border border-border bg-surface-subtle px-2 py-1 text-ink">
                          {entry.comment}
                        </p>
                      )}

                      {diffs.length > 0 && (
                        <ul className="mt-1.5 space-y-0.5 border-l border-border pl-2">
                          {diffs.map((diff) => (
                            <li
                              key={diff.field}
                              className="flex items-baseline justify-between gap-2 text-ink-muted"
                            >
                              <span className="shrink-0">{diff.field}</span>
                              <span className="num min-w-0 text-right break-words">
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

                      {hasRaw && (
                        <div className="mt-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedId(isExpanded ? null : entry.id)
                            }
                            className="inline-flex items-center gap-0.5 text-xs text-ink-subtle hover:text-ink"
                          >
                            {isExpanded ? (
                              <ChevronDown size={16} strokeWidth={1.75} />
                            ) : (
                              <ChevronRight size={16} strokeWidth={1.75} />
                            )}
                            <span>{isExpanded ? "Hide state" : "Raw state"}</span>
                          </button>

                          {isExpanded && (
                            <pre className="num mt-1 max-h-40 overflow-auto rounded-[4px] border border-border bg-surface-subtle p-2 text-[11px] leading-4 text-ink-muted">
                              {JSON.stringify(
                                {
                                  before: entry.beforeState,
                                  after: entry.afterState,
                                },
                                null,
                                2,
                              )}
                            </pre>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </aside>
  );
}
