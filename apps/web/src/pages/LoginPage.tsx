import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Info } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Skeleton } from "../components/Skeleton";
import { api, ApiError } from "../lib/api";
import { formatRoleLabel } from "../lib/format";

export function LoginPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const demoUsersQuery = useQuery({
    queryKey: ["demo-users"],
    queryFn: api.getDemoUsers,
  });

  const loginMutation = useMutation({
    mutationFn: (targetEmail: string) => api.login(targetEmail),
    onSuccess: ({ user }) => {
      queryClient.setQueryData(["me"], { user });
      navigate("/", { replace: true });
    },
    onError: (err) => {
      setErrorMsg(
        err instanceof ApiError ? err.message : "Could not sign in.",
      );
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    loginMutation.mutate(email.trim());
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-6">
      <div className="w-full max-w-md rounded-[6px] border border-border bg-surface p-6">
        <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
          <div>
            <h1 className="text-xl font-semibold leading-6 tracking-tight text-ink">
              PayRun
            </h1>
            <p className="mt-1 text-xs text-ink-muted">
              Employer-of-Record payroll operations
            </p>
          </div>
          <span className="rounded-[4px] border border-border bg-surface-subtle px-2 py-0.5 text-xs font-medium text-ink-muted whitespace-nowrap">
            Demo login
          </span>
        </div>

        <div className="mt-4 flex items-start gap-2 rounded-[4px] border border-border bg-surface-subtle p-3 text-xs text-ink-muted">
          <Info size={16} strokeWidth={1.75} className="mt-0.5 shrink-0" />
          <p>
            Passwordless email-only sign-in for local and portfolio evaluation
            only. Production deployments require password or SSO authentication.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label
              htmlFor="login-email"
              className="mb-1 block text-xs font-medium text-ink-muted"
            >
              Demo account email
            </label>
            <input
              id="login-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ops@payrun.demo"
              className="num h-9 w-full rounded-[4px] border border-border bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle"
              required
            />
          </div>

          {errorMsg && (
            <div className="rounded-[4px] border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={loginMutation.isPending}
            className="flex h-9 w-full items-center justify-center rounded-[4px] bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
          >
            {loginMutation.isPending ? "Signing in…" : "Sign in"}
          </button>
        </form>

        <div className="mt-6 border-t border-border pt-4">
          <h2 className="text-xs font-medium uppercase tracking-wide text-ink-subtle">
            Seeded demo accounts
          </h2>

          {demoUsersQuery.isLoading ? (
            <div className="mt-3 space-y-2">
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-full" />
            </div>
          ) : demoUsersQuery.isError ? (
            <p className="mt-2 text-xs text-danger">
              Failed to load demo accounts. Check that the API is running.
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-border rounded-[4px] border border-border">
              {(demoUsersQuery.data?.users ?? []).map((demo) => (
                <li key={demo.id}>
                  <button
                    type="button"
                    disabled={loginMutation.isPending}
                    onClick={() => {
                      setErrorMsg(null);
                      setEmail(demo.email);
                      loginMutation.mutate(demo.email);
                    }}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-surface-subtle disabled:opacity-60"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-ink">
                        {demo.name}
                        <span className="ml-2 text-xs font-normal text-ink-muted">
                          {formatRoleLabel(demo.role)}
                          {demo.clientName ? ` · ${demo.clientName}` : ""}
                        </span>
                      </div>
                      <div className="num truncate text-xs text-ink-subtle">
                        {demo.email}
                      </div>
                    </div>
                    <ArrowRight
                      size={16}
                      strokeWidth={1.75}
                      className="shrink-0 text-ink-subtle"
                    />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </main>
  );
}
