import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Settings2,
} from "lucide-react";
import type { ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { api, ApiError, type User } from "../lib/api";
import { formatRoleLabel } from "../lib/format";
import { useToast } from "./Toast";

export function AppShell({
  user,
  children,
}: {
  user: User;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const { pushToast } = useToast();

  const demoUsersQuery = useQuery({
    queryKey: ["demo-users"],
    queryFn: api.getDemoUsers,
    staleTime: 60_000,
  });

  const switchRoleMutation = useMutation({
    mutationFn: (email: string) => api.login(email),
    onSuccess: async ({ user: nextUser }) => {
      queryClient.setQueryData(["me"], { user: nextUser });
      queryClient.removeQueries({
        predicate: (query) =>
          query.queryKey[0] !== "me" && query.queryKey[0] !== "demo-users",
      });
      if (location.pathname.startsWith("/admin") && nextUser.role !== "admin") {
        navigate("/", { replace: true });
      } else if (
        location.pathname.startsWith("/runs/") &&
        nextUser.role === "client_approver"
      ) {
        navigate("/runs", { replace: true });
      }
      pushToast(
        `Switched to ${nextUser.name} (${formatRoleLabel(nextUser.role)})`,
      );
    },
    onError: (err) => {
      pushToast(
        err instanceof ApiError ? err.message : "Failed to switch user",
        "error",
      );
    },
  });

  const logoutMutation = useMutation({
    mutationFn: api.logout,
    onSuccess: () => {
      queryClient.clear();
      navigate("/login", { replace: true });
    },
  });

  const navItems = [
    { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
    { to: "/runs", label: "Payroll runs", icon: FileSpreadsheet, end: false },
    ...(user.role === "admin"
      ? [{ to: "/admin", label: "Admin", icon: Settings2, end: false }]
      : []),
  ];

  return (
    <div className="flex min-h-screen bg-canvas text-ink">
      <aside className="flex w-48 shrink-0 flex-col border-r border-border bg-surface-subtle lg:w-52">
        <div className="flex h-14 flex-col justify-center border-b border-border px-4">
          <span className="text-base font-semibold leading-5 tracking-tight text-ink">
            PayRun
          </span>
          <span className="text-xs leading-4 text-ink-subtle">
            Payroll operations
          </span>
        </div>

        <nav aria-label="Main navigation" className="flex-1 p-2">
          <ul className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) =>
                      `flex items-center gap-2 rounded-[4px] px-3 py-2 text-sm font-medium transition-colors ${
                        isActive
                          ? "bg-surface text-ink border border-border"
                          : "text-ink-muted border border-transparent hover:bg-surface/60 hover:text-ink"
                      }`
                    }
                  >
                    <Icon size={16} strokeWidth={1.75} className="shrink-0" />
                    <span>{item.label}</span>
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="border-t border-border p-4 text-xs text-ink-subtle">
          <div>Illustrative tax rates</div>
          <div className="mt-0.5 num text-ink-muted">v1 · Local demo</div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-border bg-surface px-6">
          <div className="flex min-w-0 items-center gap-2 text-xs text-ink-muted">
            <span className="truncate font-medium text-ink">{user.name}</span>
            <span aria-hidden="true" className="text-border-strong">
              /
            </span>
            <span>{formatRoleLabel(user.role)}</span>
          </div>

          <div className="flex items-center gap-3">
            <span className="rounded-[4px] border border-border bg-surface-subtle px-2 py-1 text-xs font-medium text-ink-muted whitespace-nowrap">
              Demo login
            </span>

            <label className="sr-only" htmlFor="role-switcher">
              Switch demo user
            </label>
            <select
              id="role-switcher"
              value={user.email}
              disabled={switchRoleMutation.isPending}
              onChange={(e) => switchRoleMutation.mutate(e.target.value)}
              className="h-8 rounded-[4px] border border-border bg-surface px-2 text-xs text-ink hover:border-border-strong disabled:opacity-60"
            >
              {(demoUsersQuery.data?.users ?? [user]).map((demo) => (
                <option key={demo.email} value={demo.email}>
                  {demo.name} — {formatRoleLabel(demo.role)}
                  {"clientName" in demo && demo.clientName
                    ? ` (${demo.clientName})`
                    : ""}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => logoutMutation.mutate()}
              aria-label="Sign out"
              title="Sign out"
              className="flex h-8 w-8 items-center justify-center rounded-[4px] border border-border bg-surface text-ink-muted hover:border-border-strong hover:text-ink"
            >
              <LogOut size={16} strokeWidth={1.75} />
            </button>
          </div>
        </header>

        <main className="min-w-0 flex-1 px-5 py-6">{children}</main>
      </div>
    </div>
  );
}
