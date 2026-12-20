import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, RotateCcw } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Modal } from "../components/Modal";
import { TableSkeleton } from "../components/Skeleton";
import { useToast } from "../components/Toast";
import { api, ApiError, type User } from "../lib/api";
import { formatMoney, parseMajorToCents } from "../lib/format";

type AdminTab = "clients" | "employees" | "countries";

export function AdminPage({ user }: { user: User }) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [tab, setTab] = useState<AdminTab>("clients");
  const [confirmReset, setConfirmReset] = useState(false);
  const navigate = useNavigate();

  // Client form state
  const [clientName, setClientName] = useState("");
  const [clientCountry, setClientCountry] = useState("EE");
  const [clientPayDay, setClientPayDay] = useState("25");

  // Employee form state
  const [empClientId, setEmpClientId] = useState("");
  const [empName, setEmpName] = useState("");
  const [empEmail, setEmpEmail] = useState("");
  const [empCountry, setEmpCountry] = useState("EE");
  const [empCurrency, setEmpCurrency] = useState("EUR");
  const [empGross, setEmpGross] = useState("4500.00");

  // Country form state
  const [countryCode, setCountryCode] = useState("");
  const [countryName, setCountryName] = useState("");
  const [countryCurrency, setCountryCurrency] = useState("");

  const countriesQuery = useQuery({
    queryKey: ["countries"],
    queryFn: api.getCountries,
    enabled: user.role === "admin",
  });

  const clientsQuery = useQuery({
    queryKey: ["clients"],
    queryFn: api.getClients,
    enabled: user.role === "admin",
  });

  const employeesQuery = useQuery({
    queryKey: ["employees"],
    queryFn: () => api.getEmployees(),
    enabled: user.role === "admin",
  });

  const resetDemoMutation = useMutation({
    mutationFn: api.resetDemoData,
    onSuccess: async () => {
      setConfirmReset(false);
      // Every cached list and run is now stale.
      await queryClient.invalidateQueries();
      pushToast("Demo data reset to the seeded state");
      navigate("/");
    },
    onError: (err) => {
      setConfirmReset(false);
      pushToast(
        err instanceof ApiError ? err.message : "Failed to reset demo data",
        "error",
      );
    },
  });

  const createClientMutation = useMutation({
    mutationFn: api.createClient,
    onSuccess: async () => {
      setClientName("");
      await queryClient.invalidateQueries({ queryKey: ["clients"] });
      pushToast("Client created");
    },
    onError: (err) =>
      pushToast(
        err instanceof ApiError ? err.message : "Failed to create client",
        "error",
      ),
  });

  const updateClientPayDayMutation = useMutation({
    mutationFn: ({ id, payDay }: { id: string; payDay: number }) =>
      api.updateClient(id, { payDay }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["clients"] });
      pushToast("Client pay day updated");
    },
    onError: (err) =>
      pushToast(
        err instanceof ApiError ? err.message : "Failed to update client",
        "error",
      ),
  });

  const createEmployeeMutation = useMutation({
    mutationFn: api.createEmployee,
    onSuccess: async () => {
      setEmpName("");
      setEmpEmail("");
      await queryClient.invalidateQueries({ queryKey: ["employees"] });
      pushToast("Employee created");
    },
    onError: (err) =>
      pushToast(
        err instanceof ApiError ? err.message : "Failed to create employee",
        "error",
      ),
  });

  const toggleEmployeeActiveMutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      api.updateEmployee(id, { active }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["employees"] });
      pushToast("Employee status updated");
    },
    onError: (err) =>
      pushToast(
        err instanceof ApiError ? err.message : "Failed to update employee",
        "error",
      ),
  });

  const createCountryMutation = useMutation({
    mutationFn: api.createCountry,
    onSuccess: async () => {
      setCountryCode("");
      setCountryName("");
      setCountryCurrency("");
      await queryClient.invalidateQueries({ queryKey: ["countries"] });
      pushToast("Country added");
    },
    onError: (err) =>
      pushToast(
        err instanceof ApiError ? err.message : "Failed to add country",
        "error",
      ),
  });

  if (user.role !== "admin") {
    return (
      <div className="mx-auto max-w-2xl rounded-[6px] border border-border bg-surface p-6">
        <div className="flex items-center gap-2 text-sm font-medium text-ink">
          <AlertCircle size={16} strokeWidth={1.75} className="text-danger" />
          <span>Admin access required</span>
        </div>
        <p className="mt-2 text-xs text-ink-muted">
          Only Admin users can manage clients, employees, and country settings.
        </p>
        <Link
          to="/"
          className="mt-4 inline-flex h-8 items-center rounded-[4px] border border-border bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-subtle"
        >
          Return to Dashboard
        </Link>
      </div>
    );
  }

  const effectiveEmpClientId =
    empClientId || clientsQuery.data?.clients[0]?.id || "";
  const clientNameById = new Map(
    (clientsQuery.data?.clients ?? []).map((c) => [c.id, c.name]),
  );

  function handleClientSubmit(e: FormEvent) {
    e.preventDefault();
    const payDay = Number(clientPayDay);
    if (!Number.isInteger(payDay) || payDay < 1 || payDay > 28) {
      pushToast("Pay day must be between 1 and 28", "error");
      return;
    }
    createClientMutation.mutate({
      name: clientName.trim(),
      countryCode: clientCountry,
      payDay,
    });
  }

  function handleEmployeeSubmit(e: FormEvent) {
    e.preventDefault();
    const cents = parseMajorToCents(empGross);
    if (cents === null) {
      pushToast("Enter a valid gross salary amount", "error");
      return;
    }
    createEmployeeMutation.mutate({
      clientId: effectiveEmpClientId,
      name: empName.trim(),
      email: empEmail.trim(),
      countryCode: empCountry,
      currency: empCurrency,
      monthlyGrossCents: cents,
    });
  }

  function handleCountrySubmit(e: FormEvent) {
    e.preventDefault();
    createCountryMutation.mutate({
      code: countryCode.trim().toUpperCase(),
      name: countryName.trim(),
      currency: countryCurrency.trim().toUpperCase(),
    });
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold leading-7 tracking-tight text-ink">
            Admin
          </h1>
          <p className="mt-1 text-xs text-ink-muted">
            Manage client companies, employees, and supported payroll countries.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setConfirmReset(true)}
          className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-border bg-surface px-3 text-xs font-medium text-ink-muted hover:border-border-strong hover:text-ink"
        >
          <RotateCcw size={16} strokeWidth={1.75} />
          <span>Reset demo data</span>
        </button>
      </div>

      {confirmReset && (
        <Modal
          title="Reset demo data?"
          titleId="reset-demo-title"
          onClose={() => setConfirmReset(false)}
        >
          <div className="space-y-4 p-4">
            <p className="text-sm text-ink-muted">
              This deletes every client, employee, country and payroll run,
              including their audit history, and restores the original demo
              data. It affects everyone using this demo.
            </p>
            <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                data-autofocus
                className="h-8 rounded-[4px] border border-border bg-surface px-3 text-xs font-medium text-ink-muted hover:border-border-strong hover:text-ink"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={resetDemoMutation.isPending}
                onClick={() => resetDemoMutation.mutate()}
                className="h-8 rounded-[4px] bg-danger px-3 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
              >
                {resetDemoMutation.isPending ? "Resetting…" : "Reset demo data"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      <div
        role="tablist"
        aria-label="Admin sections"
        className="flex gap-1 border-b border-border"
      >
        {(["clients", "employees", "countries"] as const).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`border-b-2 px-3 py-2 text-sm font-medium capitalize transition-colors ${
              tab === key
                ? "border-accent text-ink"
                : "border-transparent text-ink-muted hover:text-ink"
            }`}
          >
            {key}
          </button>
        ))}
      </div>

      {tab === "clients" && (
        <div className="space-y-4">
          <form
            onSubmit={handleClientSubmit}
            className="flex flex-wrap items-end gap-3 rounded-[6px] border border-border bg-surface p-3"
          >
            <div className="min-w-[200px] flex-1">
              <label
                htmlFor="client-name"
                className="mb-1 block text-xs font-medium text-ink-muted"
              >
                Client name
              </label>
              <input
                id="client-name"
                type="text"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Nordic Labs OÜ"
                className="h-8 w-full rounded-[4px] border border-border bg-surface px-2.5 text-xs text-ink"
                required
              />
            </div>

            <div>
              <label
                htmlFor="client-country"
                className="mb-1 block text-xs font-medium text-ink-muted"
              >
                Country
              </label>
              <select
                id="client-country"
                value={clientCountry}
                onChange={(e) => setClientCountry(e.target.value)}
                className="num h-8 rounded-[4px] border border-border bg-surface px-2 text-xs text-ink"
              >
                {(countriesQuery.data?.countries ?? []).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="client-payday"
                className="mb-1 block text-xs font-medium text-ink-muted"
              >
                Pay day (1–28)
              </label>
              <input
                id="client-payday"
                type="number"
                min={1}
                max={28}
                value={clientPayDay}
                onChange={(e) => setClientPayDay(e.target.value)}
                className="num h-8 w-20 rounded-[4px] border border-border bg-surface px-2 text-right text-xs text-ink"
                required
              />
            </div>

            <button
              type="submit"
              disabled={createClientMutation.isPending}
              className="h-8 rounded-[4px] bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              Add client
            </button>
          </form>

          {clientsQuery.isLoading ? (
            <TableSkeleton rows={3} columns={3} />
          ) : (
            <div className="overflow-x-auto rounded-[6px] border border-border bg-surface">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="border-b border-border bg-surface-subtle text-xs font-medium text-ink-muted">
                  <tr>
                    <th className="px-4 py-2">Client</th>
                    <th className="px-4 py-2">Country</th>
                    <th className="px-4 py-2 text-right">Pay day</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(clientsQuery.data?.clients ?? []).map((client) => (
                    <tr key={client.id}>
                      <td className="px-4 py-2.5 font-medium text-ink">
                        {client.name}
                      </td>
                      <td className="num px-4 py-2.5 text-xs text-ink-muted">
                        {client.countryCode}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <input
                          type="number"
                          min={1}
                          max={28}
                          aria-label={`Pay day for ${client.name}`}
                          defaultValue={client.payDay}
                          onBlur={(e) => {
                            const nextDay = Number(e.target.value);
                            if (
                              nextDay !== client.payDay &&
                              Number.isInteger(nextDay) &&
                              nextDay >= 1 &&
                              nextDay <= 28
                            ) {
                              updateClientPayDayMutation.mutate({
                                id: client.id,
                                payDay: nextDay,
                              });
                            }
                          }}
                          className="num h-7 w-16 rounded-[4px] border border-border bg-surface px-2 text-right text-xs text-ink"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "employees" && (
        <div className="space-y-4">
          <form
            onSubmit={handleEmployeeSubmit}
            className="grid grid-cols-1 gap-3 rounded-[6px] border border-border bg-surface p-3 md:grid-cols-3 lg:grid-cols-6 lg:items-end"
          >
            <div>
              <label
                htmlFor="emp-client"
                className="mb-1 block text-xs font-medium text-ink-muted"
              >
                Client
              </label>
              <select
                id="emp-client"
                value={effectiveEmpClientId}
                onChange={(e) => setEmpClientId(e.target.value)}
                className="h-8 w-full rounded-[4px] border border-border bg-surface px-2 text-xs text-ink"
              >
                {(clientsQuery.data?.clients ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="emp-name"
                className="mb-1 block text-xs font-medium text-ink-muted"
              >
                Full name
              </label>
              <input
                id="emp-name"
                type="text"
                value={empName}
                onChange={(e) => setEmpName(e.target.value)}
                placeholder="Kertu Saar"
                className="h-8 w-full rounded-[4px] border border-border bg-surface px-2 text-xs text-ink"
                required
              />
            </div>

            <div>
              <label
                htmlFor="emp-email"
                className="mb-1 block text-xs font-medium text-ink-muted"
              >
                Email
              </label>
              <input
                id="emp-email"
                type="email"
                value={empEmail}
                onChange={(e) => setEmpEmail(e.target.value)}
                placeholder="kertu@client.demo"
                className="num h-8 w-full rounded-[4px] border border-border bg-surface px-2 text-xs text-ink"
                required
              />
            </div>

            <div>
              <label
                htmlFor="emp-country"
                className="mb-1 block text-xs font-medium text-ink-muted"
              >
                Country
              </label>
              <select
                id="emp-country"
                value={empCountry}
                onChange={(e) => {
                  const code = e.target.value;
                  setEmpCountry(code);
                  const found = countriesQuery.data?.countries.find(
                    (c) => c.code === code,
                  );
                  if (found) setEmpCurrency(found.currency);
                }}
                className="num h-8 w-full rounded-[4px] border border-border bg-surface px-2 text-xs text-ink"
              >
                {(countriesQuery.data?.countries ?? []).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} ({c.currency})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="emp-gross"
                className="mb-1 block text-xs font-medium text-ink-muted"
              >
                Monthly gross ({empCurrency})
              </label>
              <input
                id="emp-gross"
                type="text"
                inputMode="decimal"
                value={empGross}
                onChange={(e) => setEmpGross(e.target.value)}
                className="num h-8 w-full rounded-[4px] border border-border bg-surface px-2 text-right text-xs text-ink"
                required
              />
            </div>

            <button
              type="submit"
              disabled={createEmployeeMutation.isPending}
              className="h-8 rounded-[4px] bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              Add employee
            </button>
          </form>

          {employeesQuery.isLoading ? (
            <TableSkeleton rows={6} columns={5} />
          ) : (
            <div className="overflow-x-auto rounded-[6px] border border-border bg-surface">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="border-b border-border bg-surface-subtle text-xs font-medium text-ink-muted">
                  <tr>
                    <th className="px-4 py-2">Employee</th>
                    <th className="px-4 py-2">Client</th>
                    <th className="px-4 py-2">Country</th>
                    <th className="px-4 py-2 text-right">Monthly gross</th>
                    <th className="px-4 py-2 text-right">Active</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(employeesQuery.data?.employees ?? []).map((emp) => (
                    <tr key={emp.id}>
                      <td className="px-4 py-2">
                        <div className="font-medium text-ink">{emp.name}</div>
                        <div className="num text-xs text-ink-subtle">
                          {emp.email}
                        </div>
                      </td>
                      <td className="px-4 py-2 text-xs text-ink-muted">
                        {clientNameById.get(emp.clientId) ?? "—"}
                      </td>
                      <td className="num px-4 py-2 text-xs text-ink-muted">
                        {emp.countryCode}
                      </td>
                      <td className="num px-4 py-2 text-right text-xs text-ink">
                        {formatMoney(emp.monthlyGrossCents, emp.currency)}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            toggleEmployeeActiveMutation.mutate({
                              id: emp.id,
                              active: !emp.active,
                            })
                          }
                          className={`rounded-[4px] border px-2 py-0.5 text-xs font-medium ${
                            emp.active
                              ? "border-status-paid-border bg-status-paid-bg text-status-paid-text"
                              : "border-status-draft-border bg-status-draft-bg text-status-draft-text"
                          }`}
                        >
                          {emp.active ? "Active" : "Inactive"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "countries" && (
        <div className="space-y-4">
          <form
            onSubmit={handleCountrySubmit}
            className="flex flex-wrap items-end gap-3 rounded-[6px] border border-border bg-surface p-3"
          >
            <div>
              <label
                htmlFor="country-code"
                className="mb-1 block text-xs font-medium text-ink-muted"
              >
                ISO code
              </label>
              <input
                id="country-code"
                type="text"
                maxLength={2}
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
                placeholder="DE"
                className="num h-8 w-20 rounded-[4px] border border-border bg-surface px-2 text-xs text-ink"
                required
              />
            </div>

            <div className="min-w-[180px] flex-1">
              <label
                htmlFor="country-name"
                className="mb-1 block text-xs font-medium text-ink-muted"
              >
                Country name
              </label>
              <input
                id="country-name"
                type="text"
                value={countryName}
                onChange={(e) => setCountryName(e.target.value)}
                placeholder="Germany"
                className="h-8 w-full rounded-[4px] border border-border bg-surface px-2.5 text-xs text-ink"
                required
              />
            </div>

            <div>
              <label
                htmlFor="country-currency"
                className="mb-1 block text-xs font-medium text-ink-muted"
              >
                Currency
              </label>
              <input
                id="country-currency"
                type="text"
                maxLength={3}
                value={countryCurrency}
                onChange={(e) =>
                  setCountryCurrency(e.target.value.toUpperCase())
                }
                placeholder="EUR"
                className="num h-8 w-20 rounded-[4px] border border-border bg-surface px-2 text-xs text-ink"
                required
              />
            </div>

            <button
              type="submit"
              disabled={createCountryMutation.isPending}
              className="h-8 rounded-[4px] bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              Add country
            </button>
          </form>

          {countriesQuery.isLoading ? (
            <TableSkeleton rows={4} columns={3} />
          ) : (
            <div className="overflow-x-auto rounded-[6px] border border-border bg-surface">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="border-b border-border bg-surface-subtle text-xs font-medium text-ink-muted">
                  <tr>
                    <th className="px-4 py-2">Code</th>
                    <th className="px-4 py-2">Country</th>
                    <th className="px-4 py-2">Currency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(countriesQuery.data?.countries ?? []).map((country) => (
                    <tr key={country.code}>
                      <td className="num px-4 py-2.5 text-xs font-medium text-ink">
                        {country.code}
                      </td>
                      <td className="px-4 py-2.5 text-sm text-ink">
                        {country.name}
                      </td>
                      <td className="num px-4 py-2.5 text-xs text-ink-muted">
                        {country.currency}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
