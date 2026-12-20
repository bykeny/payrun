import { eq } from "drizzle-orm";
import type { Express } from "express";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app";
import type { Database } from "./db";
import { payrollRuns, users } from "./db/schema";
import {
  PAYROLL_RUN_STATUSES,
  TRANSITION_ACTIONS,
  TRANSITION_RULES,
  USER_ROLES,
  type PayrollRunStatus,
  type TransitionAction,
  type UserRole,
} from "./domain/stateMachine";
import { resetTestDb, setupTestDb } from "./test/dbHelper";

const ROLE_EMAIL: Record<UserRole, string> = {
  admin: "admin@payrun.demo",
  ops: "ops@payrun.demo",
  client_approver: "approver.acme@payrun.demo",
};

describe("PayRun API integration (PostgreSQL)", () => {
  let db: Database;
  let pool: Pool | undefined;
  let app: Express;

  beforeAll(async () => {
    const setup = await setupTestDb();
    db = setup.db;
    pool = setup.pool;
    app = createApp(db);
  });

  beforeEach(async () => {
    await resetTestDb(db);
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  async function loginAs(email: string) {
    const agent = request.agent(app);
    const res = await agent.post("/api/auth/login").send({ email });
    expect(res.status).toBe(200);
    return agent;
  }

  async function getAcmeRun() {
    const ops = await loginAs("ops@payrun.demo");
    const runsRes = await ops.get("/api/runs?status=submitted");
    const run = runsRes.body.runs[0] as {
      id: string;
      clientId: string;
      version: number;
      status: PayrollRunStatus;
    };
    expect(run).toBeDefined();
    return run;
  }

  describe("auth & consistent error format", () => {
    it("returns 401 UNAUTHORIZED for unauthenticated requests", async () => {
      const res = await request(app).get("/api/runs");
      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        error: {
          code: "UNAUTHORIZED",
          message: "Authentication required",
        },
      });
    });

    it("supports demo-users, login, me, logout, and structured 400 validation errors", async () => {
      const demoRes = await request(app).get("/api/auth/demo-users");
      expect(demoRes.status).toBe(200);
      expect(demoRes.body.demoOnly).toBe(true);
      expect(demoRes.body.users).toHaveLength(4);

      const badLogin = await request(app)
        .post("/api/auth/login")
        .send({ email: "not-an-email" });
      expect(badLogin.status).toBe(400);
      expect(badLogin.body.error.code).toBe("VALIDATION_ERROR");
      expect(Array.isArray(badLogin.body.error.details)).toBe(true);

      const unknownLogin = await request(app)
        .post("/api/auth/login")
        .send({ email: "nobody@payrun.demo" });
      expect(unknownLogin.status).toBe(401);
      expect(unknownLogin.body.error.code).toBe("INVALID_CREDENTIALS");

      const ops = await loginAs("ops@payrun.demo");
      const meRes = await ops.get("/api/auth/me");
      expect(meRes.status).toBe(200);
      expect(meRes.body.user.email).toBe("ops@payrun.demo");
      expect(meRes.body.user.role).toBe("ops");

      const logoutRes = await ops.post("/api/auth/logout");
      expect(logoutRes.status).toBe(200);

      const afterLogout = await ops.get("/api/auth/me");
      expect(afterLogout.status).toBe(401);
    });
  });

  describe("admin CRUD & role authorization", () => {
    it("allows admin to create country, client, and employee, while blocking ops/approver with 403", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const approver = await loginAs("approver.acme@payrun.demo");
      const admin = await loginAs("admin@payrun.demo");

      const opsAttempt = await ops
        .post("/api/countries")
        .send({ code: "DE", name: "Germany", currency: "EUR" });
      expect(opsAttempt.status).toBe(403);
      expect(opsAttempt.body.error.code).toBe("FORBIDDEN_ROLE");

      const approverAttempt = await approver
        .post("/api/clients")
        .send({ name: "Unauthorized Co", countryCode: "EE", payDay: 15 });
      expect(approverAttempt.status).toBe(403);
      expect(approverAttempt.body.error.code).toBe("FORBIDDEN_ROLE");

      const countryRes = await admin
        .post("/api/countries")
        .send({ code: "DE", name: "Germany", currency: "EUR" });
      expect(countryRes.status).toBe(201);
      expect(countryRes.body.country.code).toBe("DE");

      const clientRes = await admin
        .post("/api/clients")
        .send({ name: "Berlin Tech GmbH", countryCode: "DE", payDay: 20 });
      expect(clientRes.status).toBe(201);

      const empRes = await admin.post("/api/employees").send({
        clientId: clientRes.body.client.id,
        name: "Hans Weber",
        email: "hans@berlintech.demo",
        countryCode: "DE",
        currency: "EUR",
        monthlyGrossCents: 600_000,
      });
      expect(empRes.status).toBe(201);
      expect(empRes.body.employee.monthlyGrossCents).toBe(600_000);
    });
  });

  describe("bad input returns 4xx, not 500", () => {
    it("rejects malformed JSON (400) and bodies over 1 MB (413)", async () => {
      const ops = await loginAs("ops@payrun.demo");

      const badJson = await ops
        .post("/api/runs")
        .set("Content-Type", "application/json")
        .send("{bad");
      expect(badJson.status).toBe(400);
      expect(badJson.body.error.code).toBe("INVALID_JSON");

      const tooBig = await ops
        .post("/api/runs")
        .set("Content-Type", "application/json")
        .send(JSON.stringify({ csv: "x".repeat(1_100_000) }));
      expect(tooBig.status).toBe(413);
      expect(tooBig.body.error.code).toBe("PAYLOAD_TOO_LARGE");
    });

    it("rejects amounts above the cap on employees and lines", async () => {
      const admin = await loginAs("admin@payrun.demo");
      const ops = await loginAs("ops@payrun.demo");
      const { clients } = (await admin.get("/api/clients")).body;

      const hugeEmployee = await admin.post("/api/employees").send({
        clientId: clients[0].id,
        name: "Too Rich",
        email: "rich@payrun.demo",
        countryCode: "EE",
        monthlyGrossCents: 1e20,
      });
      expect(hugeEmployee.status).toBe(400);
      expect(hugeEmployee.body.error.code).toBe("VALIDATION_ERROR");

      const [draft] = (await ops.get("/api/runs?status=draft")).body.runs;
      const detail = (await ops.get(`/api/runs/${draft.id}`)).body;
      const line = detail.lines[0];
      const hugeLine = await ops
        .patch(`/api/runs/${draft.id}/lines/${line.id}`)
        .send({ grossCents: Number.MAX_SAFE_INTEGER + 2, version: draft.version });
      expect(hugeLine.status).toBe(400);
      expect(hugeLine.body.error.code).toBe("VALIDATION_ERROR");

      const after = (await ops.get(`/api/runs/${draft.id}`)).body;
      expect(after.run.version).toBe(draft.version);
    });
  });

  describe("version is required on every line write", () => {
    it("rejects add, update, delete and CSV import without version and changes nothing", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const [draft] = (await ops.get("/api/runs?status=draft")).body.runs;
      const before = (await ops.get(`/api/runs/${draft.id}`)).body;
      const line = before.lines[0];
      const { employees } = (
        await ops.get(`/api/employees?clientId=${draft.clientId}`)
      ).body;

      const attempts = [
        ops
          .post(`/api/runs/${draft.id}/lines`)
          .send({ employeeId: employees[0].id, grossCents: 100 }),
        ops
          .patch(`/api/runs/${draft.id}/lines/${line.id}`)
          .send({ grossCents: 100 }),
        ops.delete(`/api/runs/${draft.id}/lines/${line.id}`).send({}),
        ops.delete(`/api/runs/${draft.id}/lines/${line.id}`),
        ops.post(`/api/runs/${draft.id}/import-csv`).send({
          csv: `employee_email,gross_amount\n${line.employeeEmail},1.00`,
        }),
      ];
      for (const res of await Promise.all(attempts)) {
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe("VALIDATION_ERROR");
      }

      const after = (await ops.get(`/api/runs/${draft.id}`)).body;
      expect(after.run.version).toBe(before.run.version);
      expect(after.lines).toEqual(before.lines);
    });
  });

  describe("currency follows the employee's country", () => {
    it("derives the currency, rejects a mismatch, and re-derives it when the country changes", async () => {
      const admin = await loginAs("admin@payrun.demo");
      const { clients } = (await admin.get("/api/clients")).body;
      const clientId = clients[0].id;

      const mismatch = await admin.post("/api/employees").send({
        clientId,
        name: "Yen Paid",
        email: "yen@payrun.demo",
        countryCode: "EE",
        currency: "JPY",
        monthlyGrossCents: 100_000,
      });
      expect(mismatch.status).toBe(400);
      expect(mismatch.body.error.code).toBe("CURRENCY_MISMATCH");

      const derived = await admin.post("/api/employees").send({
        clientId,
        name: "Euro Paid",
        email: "euro@payrun.demo",
        countryCode: "EE",
        monthlyGrossCents: 100_000,
      });
      expect(derived.status).toBe(201);
      expect(derived.body.employee.currency).toBe("EUR");

      const moved = await admin
        .patch(`/api/employees/${derived.body.employee.id}`)
        .send({ countryCode: "SG" });
      expect(moved.status).toBe(200);
      expect(moved.body.employee.currency).toBe("SGD");

      const badCurrencyOnly = await admin
        .patch(`/api/employees/${derived.body.employee.id}`)
        .send({ currency: "EUR" });
      expect(badCurrencyOnly.status).toBe(400);
      expect(badCurrencyOnly.body.error.code).toBe("CURRENCY_MISMATCH");

      const unknownCountry = await admin.post("/api/employees").send({
        clientId,
        name: "Nowhere",
        email: "nowhere@payrun.demo",
        countryCode: "ZZ",
        monthlyGrossCents: 100_000,
      });
      expect(unknownCountry.status).toBe(400);
      expect(unknownCountry.body.error.code).toBe("INVALID_REFERENCE");
    });

    it("only accepts countries whose currency has 2 decimal places", async () => {
      const admin = await loginAs("admin@payrun.demo");
      const japan = await admin
        .post("/api/countries")
        .send({ code: "JP", name: "Japan", currency: "JPY" });
      expect(japan.status).toBe(400);
      expect(japan.body.error.code).toBe("VALIDATION_ERROR");
      expect(japan.body.error.message).toMatch(/2 decimal places/);
    });
  });

  describe("duplicates get a specific 409 message", () => {
    it("names the duplicate run, client, employee, line and country", async () => {
      const admin = await loginAs("admin@payrun.demo");
      const ops = await loginAs("ops@payrun.demo");
      const { clients } = (await admin.get("/api/clients")).body;
      const [existingRun] = (await ops.get("/api/runs?status=draft")).body.runs;
      const detail = (await ops.get(`/api/runs/${existingRun.id}`)).body;

      const cases: Array<[Promise<request.Response>, string]> = [
        [
          ops.post("/api/runs").send({
            clientId: existingRun.clientId,
            periodMonth: existingRun.periodMonth.slice(0, 7),
          }),
          "A payroll run for this client and month already exists.",
        ],
        [
          admin.post("/api/clients").send({
            name: clients[0].name,
            countryCode: "EE",
            payDay: 10,
          }),
          "A client with this name already exists.",
        ],
        [
          admin
            .post("/api/countries")
            .send({ code: "EE", name: "Estonia", currency: "EUR" }),
          "A country with this code already exists.",
        ],
        [
          ops.post(`/api/runs/${existingRun.id}/lines`).send({
            employeeId: detail.lines[0].employeeId,
            grossCents: 100,
            version: existingRun.version,
          }),
          "This employee is already on the payroll run.",
        ],
      ];
      for (const [pending, message] of cases) {
        const res = await pending;
        expect(res.status).toBe(409);
        expect(res.body.error).toEqual({ code: "ALREADY_EXISTS", message });
      }

      const { employees } = (
        await admin.get(`/api/employees?clientId=${existingRun.clientId}`)
      ).body;
      const dupEmployee = await admin.post("/api/employees").send({
        clientId: existingRun.clientId,
        name: "Copy",
        email: employees[0].email,
        countryCode: employees[0].countryCode,
        monthlyGrossCents: 100,
      });
      expect(dupEmployee.status).toBe(409);
      expect(dupEmployee.body.error.message).toBe(
        "An employee with this email already exists for this client.",
      );
    });
  });

  describe("demo reset (POST /api/admin/demo-reset)", () => {
    it("is admin-only, restores the seeded data, and keeps the admin logged in", async () => {
      const admin = await loginAs("admin@payrun.demo");
      const ops = await loginAs("ops@payrun.demo");
      const approver = await loginAs("approver.acme@payrun.demo");

      const seededRuns = (await ops.get("/api/runs")).body.runs;
      const { clients } = (await admin.get("/api/clients")).body;
      await ops
        .post("/api/runs")
        .send({ clientId: clients[0].id, periodMonth: "2027-05" });
      await admin
        .post("/api/clients")
        .send({ name: "Visitor Co", countryCode: "EE", payDay: 5 });
      expect((await ops.get("/api/runs")).body.runs).toHaveLength(
        seededRuns.length + 1,
      );

      for (const agent of [ops, approver]) {
        const denied = await agent.post("/api/admin/demo-reset");
        expect(denied.status).toBe(403);
        expect(denied.body.error.code).toBe("FORBIDDEN_ROLE");
      }

      const reset = await admin.post("/api/admin/demo-reset");
      expect(reset.status).toBe(200);
      expect(reset.body.summary).toEqual({
        countries: 4,
        clients: 2,
        users: 4,
        employees: 8,
        runsCreated: 3,
      });

      // Same seeded runs (by client, month and status), visitor data gone.
      const pick = (runs: Array<{ clientName: string; periodMonth: string; status: string }>) =>
        runs.map((r) => `${r.clientName}|${r.periodMonth}|${r.status}`).sort();
      const afterRuns = await admin.get("/api/runs");
      expect(afterRuns.status).toBe(200);
      expect(pick(afterRuns.body.runs)).toEqual(pick(seededRuns));
      const afterClients = (await admin.get("/api/clients")).body.clients;
      expect(afterClients.map((c: { name: string }) => c.name)).not.toContain(
        "Visitor Co",
      );

      // Fixed demo user ids: existing sessions of other users keep working.
      expect((await ops.get("/api/auth/me")).status).toBe(200);
    });
  });

  describe("runs list filtering", () => {
    it("filters runs by periodMonth and rejects invalid month input with 400", async () => {
      const ops = await loginAs("ops@payrun.demo");

      const decRes = await ops.get("/api/runs?periodMonth=2026-12");
      expect(decRes.status).toBe(200);
      expect(decRes.body.runs).toHaveLength(2);
      expect(
        decRes.body.runs.every(
          (r: { periodMonth: string }) => r.periodMonth === "2026-12-01",
        ),
      ).toBe(true);

      const novRes = await ops.get("/api/runs?periodMonth=2026-11");
      expect(novRes.status).toBe(200);
      expect(novRes.body.runs).toHaveLength(1);
      expect(novRes.body.runs[0].periodMonth).toBe("2026-11-01");

      const badMonth = await ops.get("/api/runs?periodMonth=2026-99");
      expect(badMonth.status).toBe(400);
      expect(badMonth.body.error.code).toBe("VALIDATION_ERROR");
    });
  });

  describe("create run (POST /api/runs)", () => {
    it("returns the run detail shape the web app renders: run, client, employee-joined lines, totals", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const clientsRes = await ops.get("/api/clients");
      const acme = clientsRes.body.clients.find(
        (c: { name: string }) => c.name === "Acme Nordic OÜ",
      );
      expect(acme).toBeDefined();

      const createRes = await ops
        .post("/api/runs")
        .send({ clientId: acme.id, periodMonth: "2027-03" });
      expect(createRes.status).toBe(201);
      expect(Object.keys(createRes.body).sort()).toEqual([
        "client",
        "lines",
        "run",
        "totalsByCurrency",
      ]);
      expect(createRes.body.client).toMatchObject({
        id: acme.id,
        name: "Acme Nordic OÜ",
      });
      expect(createRes.body.run).toMatchObject({
        clientId: acme.id,
        status: "draft",
        version: 1,
      });
      expect(createRes.body.lines.length).toBeGreaterThan(0);
      for (const line of createRes.body.lines) {
        expect(line).toEqual({
          id: expect.any(String),
          payrollRunId: createRes.body.run.id,
          employeeId: expect.any(String),
          employeeName: expect.any(String),
          employeeEmail: expect.any(String),
          countryCode: expect.any(String),
          currency: expect.any(String),
          grossCents: expect.any(Number),
          employerCostCents: expect.any(Number),
          notes: null,
          updatedAt: expect.any(String),
        });
      }

      // The create response must be interchangeable with a fresh GET.
      const getRes = await ops.get(`/api/runs/${createRes.body.run.id}`);
      expect(getRes.status).toBe(200);
      expect(createRes.body).toEqual(getRes.body);
    });
  });

  describe("every allowed transition through the API & audit trail", () => {
    it("runs full lifecycle draft -> submitted -> rejected -> draft -> submitted -> approved -> paid (by ops)", async () => {
      const admin = await loginAs("admin@payrun.demo");
      const ops = await loginAs("ops@payrun.demo");
      const acmeApprover = await loginAs("approver.acme@payrun.demo");

      const clientsRes = await ops.get("/api/clients");
      const acme = clientsRes.body.clients.find(
        (c: { name: string }) => c.name === "Acme Nordic OÜ",
      );
      expect(acme).toBeDefined();

      const createRes = await ops
        .post("/api/runs")
        .send({ clientId: acme.id, periodMonth: "2027-01" });
      expect(createRes.status).toBe(201);
      expect(createRes.body.run.periodMonth).toBe("2027-01-01");
      expect(createRes.body.run.payDate).toBe("2027-01-25");
      expect(createRes.body.run.status).toBe("draft");
      expect(createRes.body.run.version).toBe(1);
      expect(createRes.body.lines).toHaveLength(4);
      expect(createRes.body.totalsByCurrency.length).toBeGreaterThanOrEqual(3);

      const runId = createRes.body.run.id as string;

      // Changing client's payDay later must not alter existing run's snapshotted payDate
      const patchClient = await admin
        .patch(`/api/clients/${acme.id}`)
        .send({ payDay: 10 });
      expect(patchClient.status).toBe(200);

      const getAfterClientChange = await ops.get(`/api/runs/${runId}`);
      expect(getAfterClientChange.body.run.payDate).toBe("2027-01-25");

      // Edit a line -> bumps version from 1 to 2 and records audit entry
      const firstLine = createRes.body.lines[0];
      const patchLineRes = await ops
        .patch(`/api/runs/${runId}/lines/${firstLine.id}`)
        .send({ grossCents: 500_000, notes: "Includes bonus", version: 1 });
      expect(patchLineRes.status).toBe(200);
      expect(patchLineRes.body.runVersion).toBe(2);
      expect(patchLineRes.body.line.grossCents).toBe(500_000);

      // Submit (v2 -> v3)
      const submit1 = await ops
        .post(`/api/runs/${runId}/submit`)
        .send({ version: 2 });
      expect(submit1.status).toBe(200);
      expect(submit1.body.run.status).toBe("submitted");
      expect(submit1.body.run.version).toBe(3);

      // Reject with comment (v3 -> v4)
      const rejectRes = await acmeApprover
        .post(`/api/runs/${runId}/reject`)
        .send({ version: 3, comment: "Bonus needs breakdown" });
      expect(rejectRes.status).toBe(200);
      expect(rejectRes.body.run.status).toBe("rejected");
      expect(rejectRes.body.run.version).toBe(4);
      expect(rejectRes.body.run.decisionComment).toBe("Bonus needs breakdown");

      // Reopen (v4 -> v5)
      const reopenRes = await ops
        .post(`/api/runs/${runId}/reopen`)
        .send({ version: 4 });
      expect(reopenRes.status).toBe(200);
      expect(reopenRes.body.run.status).toBe("draft");
      expect(reopenRes.body.run.version).toBe(5);

      // Re-submit (v5 -> v6)
      const submit2 = await ops
        .post(`/api/runs/${runId}/submit`)
        .send({ version: 5 });
      expect(submit2.status).toBe(200);
      expect(submit2.body.run.status).toBe("submitted");
      expect(submit2.body.run.version).toBe(6);

      // Approve (v6 -> v7), sets approvedBy
      const approveRes = await acmeApprover
        .post(`/api/runs/${runId}/approve`)
        .send({ version: 6, comment: "Approved for January" });
      expect(approveRes.status).toBe(200);
      expect(approveRes.body.run.status).toBe("approved");
      expect(approveRes.body.run.version).toBe(7);
      expect(approveRes.body.run.approvedBy).toBeTruthy();

      // Pay by ops (v7 -> v8)
      const payRes = await ops
        .post(`/api/runs/${runId}/pay`)
        .set("Idempotency-Key", "lifecycle-ops-pay")
        .send({ version: 7 });
      expect(payRes.status).toBe(200);
      expect(payRes.body.run.status).toBe("paid");
      expect(payRes.body.run.version).toBe(8);
      expect(payRes.body.run.paidBy).toBeTruthy();

      // Audit timeline contains all 8 mutations in chronological order
      const auditRes = await ops.get(`/api/runs/${runId}/audit`);
      expect(auditRes.status).toBe(200);
      const actions = auditRes.body.entries.map(
        (e: { action: string }) => e.action,
      );
      expect(actions).toEqual([
        "run_created",
        "line_updated",
        "run_submitted",
        "run_rejected",
        "run_reopened",
        "run_submitted",
        "run_approved",
        "run_paid",
      ]);
    });

    it("allows admin (not approver) to transition approved -> paid", async () => {
      const acmeApprover = await loginAs("approver.acme@payrun.demo");
      const admin = await loginAs("admin@payrun.demo");
      const run = await getAcmeRun();

      const approveRes = await acmeApprover
        .post(`/api/runs/${run.id}/approve`)
        .send({ version: run.version });
      expect(approveRes.status).toBe(200);

      const payRes = await admin
        .post(`/api/runs/${run.id}/pay`)
        .set("Idempotency-Key", "admin-pay-test")
        .send({ version: approveRes.body.run.version });
      expect(payRes.status).toBe(200);
      expect(payRes.body.run.status).toBe("paid");
    });
  });

  describe("exhaustive invalid transitions (409 INVALID_TRANSITION)", () => {
    const invalidCases: Array<{
      status: PayrollRunStatus;
      action: TransitionAction;
    }> = [];

    for (const status of PAYROLL_RUN_STATUSES) {
      for (const action of TRANSITION_ACTIONS) {
        if (TRANSITION_RULES[action].from !== status) {
          invalidCases.push({ status, action });
        }
      }
    }

    it.each(invalidCases)(
      "returns 409 INVALID_TRANSITION when attempting $action on a $status run",
      async ({ status, action }) => {
        const run = await getAcmeRun();
        const [approverUser] = await db
          .select()
          .from(users)
          .where(eq(users.email, "approver.acme@payrun.demo"));

        await db
          .update(payrollRuns)
          .set({
            status,
            approvedBy:
              status === "approved" || status === "paid"
                ? approverUser!.id
                : null,
          })
          .where(eq(payrollRuns.id, run.id));

        const allowedRole = TRANSITION_RULES[action].allowedRoles[0]!;
        const agent = await loginAs(ROLE_EMAIL[allowedRole]);

        const req = agent.post(`/api/runs/${run.id}/${action}`);
        if (action === "pay") {
          req.set("Idempotency-Key", `invalid-${status}-${action}`);
        }
        const res = await req.send({
          version: run.version,
          comment: "Valid comment",
        });

        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe("INVALID_TRANSITION");
      },
    );
  });

  describe("exhaustive wrong role checks (403 FORBIDDEN_ROLE)", () => {
    const forbiddenRoleCases: Array<{
      action: TransitionAction;
      role: UserRole;
    }> = [];

    for (const action of TRANSITION_ACTIONS) {
      for (const role of USER_ROLES) {
        if (!TRANSITION_RULES[action].allowedRoles.includes(role)) {
          forbiddenRoleCases.push({ action, role });
        }
      }
    }

    it.each(forbiddenRoleCases)(
      "returns 403 FORBIDDEN_ROLE when role $role attempts $action",
      async ({ action, role }) => {
        const run = await getAcmeRun();
        const fromStatus = TRANSITION_RULES[action].from;

        await db
          .update(payrollRuns)
          .set({ status: fromStatus })
          .where(eq(payrollRuns.id, run.id));

        const agent = await loginAs(ROLE_EMAIL[role]);
        const res = await agent
          .post(`/api/runs/${run.id}/${action}`)
          .send({ version: run.version, comment: "Unauthorized attempt" });

        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe("FORBIDDEN_ROLE");
      },
    );

    it("returns 403 FORBIDDEN_ROLE when admin or client_approver attempts to edit a payroll line", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const draftRuns = await ops.get("/api/runs?status=draft");
      const draftRun = draftRuns.body.runs[0];
      const detail = await ops.get(`/api/runs/${draftRun.id}`);
      const lineId = detail.body.lines[0].id as string;

      for (const email of ["admin@payrun.demo", "approver.globex@payrun.demo"]) {
        const agent = await loginAs(email);
        const res = await agent
          .patch(`/api/runs/${draftRun.id}/lines/${lineId}`)
          .send({ grossCents: 100_000, version: draftRun.version });
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe("FORBIDDEN_ROLE");
      }
    });
  });

  describe("optimistic locking (409 STALE_VERSION)", () => {
    it("returns 409 STALE_VERSION for stale submit, approve/reject race, reopen, pay, and line edit", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const acmeApprover = await loginAs("approver.acme@payrun.demo");

      // Approve vs concurrent reject race
      const submittedRun = await getAcmeRun();
      const firstApprove = await acmeApprover
        .post(`/api/runs/${submittedRun.id}/approve`)
        .send({ version: submittedRun.version });
      expect(firstApprove.status).toBe(200);

      const staleReject = await acmeApprover
        .post(`/api/runs/${submittedRun.id}/reject`)
        .send({ version: submittedRun.version, comment: "Too late" });
      expect(staleReject.status).toBe(409);
      expect(staleReject.body.error.code).toBe("STALE_VERSION");

      // Stale pay
      const stalePay = await ops
        .post(`/api/runs/${submittedRun.id}/pay`)
        .set("Idempotency-Key", "stale-pay-key")
        .send({ version: submittedRun.version });
      expect(stalePay.status).toBe(409);
      expect(stalePay.body.error.code).toBe("STALE_VERSION");

      // Draft line edit + stale line edit + stale submit
      const draftRunsRes = await ops.get("/api/runs?status=draft");
      const draftRun = draftRunsRes.body.runs[0];
      const detailRes = await ops.get(`/api/runs/${draftRun.id}`);
      const lineId = detailRes.body.lines[0].id as string;

      const patchRes = await ops
        .patch(`/api/runs/${draftRun.id}/lines/${lineId}`)
        .send({ notes: "Updated", version: draftRun.version });
      expect(patchRes.status).toBe(200);

      const staleLinePatch = await ops
        .patch(`/api/runs/${draftRun.id}/lines/${lineId}`)
        .send({ notes: "Stale write", version: draftRun.version });
      expect(staleLinePatch.status).toBe(409);
      expect(staleLinePatch.body.error.code).toBe("STALE_VERSION");

      const staleSubmit = await ops
        .post(`/api/runs/${draftRun.id}/submit`)
        .send({ version: draftRun.version });
      expect(staleSubmit.status).toBe(409);
      expect(staleSubmit.body.error.code).toBe("STALE_VERSION");

      // Stale reopen
      await db
        .update(payrollRuns)
        .set({ status: "rejected" })
        .where(eq(payrollRuns.id, draftRun.id));
      const staleReopen = await ops
        .post(`/api/runs/${draftRun.id}/reopen`)
        .send({ version: draftRun.version });
      expect(staleReopen.status).toBe(409);
      expect(staleReopen.body.error.code).toBe("STALE_VERSION");
    });
  });

  describe("reject comment validation (400 COMMENT_REQUIRED)", () => {
    it.each([
      { label: "omitted", body: {} },
      { label: "empty string", body: { comment: "" } },
      { label: "whitespace only", body: { comment: "   \t\n" } },
    ])(
      "returns 400 COMMENT_REQUIRED when comment is $label",
      async ({ body }) => {
        const acmeApprover = await loginAs("approver.acme@payrun.demo");
        const run = await getAcmeRun();

        const res = await acmeApprover
          .post(`/api/runs/${run.id}/reject`)
          .send({ version: run.version, ...body });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe("COMMENT_REQUIRED");
      },
    );
  });

  describe("separation of duties (403 APPROVER_CANNOT_PAY)", () => {
    it("forbids the user who approved a run from marking it paid and writes no run_paid audit row", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const admin = await loginAs("admin@payrun.demo");
      const acmeApprover = await loginAs("approver.acme@payrun.demo");

      const run = await getAcmeRun();
      const approveRes = await acmeApprover
        .post(`/api/runs/${run.id}/approve`)
        .send({ version: run.version });
      expect(approveRes.status).toBe(200);

      const [opsUser] = await db
        .select()
        .from(users)
        .where(eq(users.email, "ops@payrun.demo"));
      expect(opsUser).toBeDefined();

      await db
        .update(payrollRuns)
        .set({ approvedBy: opsUser!.id })
        .where(eq(payrollRuns.id, run.id));

      const sameUserPay = await ops
        .post(`/api/runs/${run.id}/pay`)
        .set("Idempotency-Key", "sod-ops-attempt")
        .send({ version: approveRes.body.run.version });
      expect(sameUserPay.status).toBe(403);
      expect(sameUserPay.body.error.code).toBe("APPROVER_CANNOT_PAY");

      // Status stays approved and no run_paid audit log was created
      const auditBefore = await ops.get(`/api/runs/${run.id}/audit`);
      expect(
        auditBefore.body.entries.some(
          (e: { action: string }) => e.action === "run_paid",
        ),
      ).toBe(false);

      // Another user (admin) can pay it
      const adminPay = await admin
        .post(`/api/runs/${run.id}/pay`)
        .set("Idempotency-Key", "sod-admin-pay")
        .send({ version: approveRes.body.run.version });
      expect(adminPay.status).toBe(200);
      expect(adminPay.body.run.status).toBe("paid");
    });
  });

  describe("cross-client data scoping (404 NOT_FOUND)", () => {
    it("scopes lists to approver's client and returns 404 when accessing another client's run, lines, or audit", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const acmeApprover = await loginAs("approver.acme@payrun.demo");

      const allRunsRes = await ops.get("/api/runs");
      const globexRun = allRunsRes.body.runs.find(
        (r: { clientName: string }) => r.clientName === "Globex Asia Pte Ltd",
      );
      expect(globexRun).toBeDefined();

      const acmeRunsRes = await acmeApprover.get("/api/runs");
      expect(acmeRunsRes.status).toBe(200);
      expect(
        acmeRunsRes.body.runs.every(
          (r: { clientName: string }) => r.clientName === "Acme Nordic OÜ",
        ),
      ).toBe(true);

      const dashRes = await acmeApprover.get("/api/dashboard");
      expect(dashRes.status).toBe(200);
      expect(
        dashRes.body.upcomingDeadlines.every(
          (d: { clientName: string }) => d.clientName === "Acme Nordic OÜ",
        ),
      ).toBe(true);

      const getGlobex = await acmeApprover.get(`/api/runs/${globexRun.id}`);
      expect(getGlobex.status).toBe(404);
      expect(getGlobex.body.error.code).toBe("NOT_FOUND");

      const getGlobexAudit = await acmeApprover.get(
        `/api/runs/${globexRun.id}/audit`,
      );
      expect(getGlobexAudit.status).toBe(404);
      expect(getGlobexAudit.body.error.code).toBe("NOT_FOUND");

      const approveGlobex = await acmeApprover
        .post(`/api/runs/${globexRun.id}/approve`)
        .send({ version: globexRun.version });
      expect(approveGlobex.status).toBe(404);
      expect(approveGlobex.body.error.code).toBe("NOT_FOUND");

      const rejectGlobex = await acmeApprover
        .post(`/api/runs/${globexRun.id}/reject`)
        .send({ version: globexRun.version, comment: "Cross-client" });
      expect(rejectGlobex.status).toBe(404);
      expect(rejectGlobex.body.error.code).toBe("NOT_FOUND");

      const empCrossClient = await acmeApprover.get(
        `/api/employees?clientId=${globexRun.clientId}`,
      );
      expect(empCrossClient.status).toBe(404);
      expect(empCrossClient.body.error.code).toBe("NOT_FOUND");
    });
  });

  describe("CSV import (POST /api/runs/:id/import-csv)", () => {
    it("replaces all draft lines in one transaction and writes one audit entry with before/after line counts", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const draftRuns = await ops.get("/api/runs?status=draft");
      const draftRun = draftRuns.body.runs[0];
      expect(draftRun.lineCount).toBe(4);

      const csv = [
        "employee_email,gross_amount,notes",
        'huimin.chua@globexasia.demo,8100.50,"Lead bonus, Dec"',
        "daniel.lim@globexasia.demo,6500,Base adjusted",
      ].join("\n");

      const importRes = await ops
        .post(`/api/runs/${draftRun.id}/import-csv`)
        .send({ csv, version: draftRun.version });

      expect(importRes.status).toBe(200);
      expect(importRes.body.run.version).toBe(draftRun.version + 1);
      expect(importRes.body.previousLineCount).toBe(4);
      expect(importRes.body.importedLineCount).toBe(2);
      expect(importRes.body.lines).toHaveLength(2);
      expect(importRes.body.totalsByCurrency).toEqual([
        {
          currency: "SGD",
          grossCents: 1_460_050,
          employerCostCents: 248_209,
          totalCents: 1_708_259,
          lineCount: 2,
        },
      ]);

      const auditRes = await ops.get(`/api/runs/${draftRun.id}/audit`);
      const csvAudits = auditRes.body.entries.filter(
        (e: { action: string }) => e.action === "csv_imported",
      );
      expect(csvAudits).toHaveLength(1);
      expect(csvAudits[0].beforeState).toEqual({
        lineCount: 4,
        runVersion: 1,
      });
      expect(csvAudits[0].afterState).toEqual({
        lineCount: 2,
        runVersion: 2,
      });
    });

    it("rejects a CSV with bad rows atomically with {row, field, message} errors and changes nothing", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const draftRuns = await ops.get("/api/runs?status=draft");
      const draftRun = draftRuns.body.runs[0];

      const csv = [
        "employee_email,gross_amount,notes",
        "huimin.chua@globexasia.demo,7500.00,valid row",
        "unknown@globexasia.demo,5000.00,missing user",
        "daniel.lim@globexasia.demo,-10.00,negative gross",
        "huimin.chua@globexasia.demo,7600.00,duplicate row",
      ].join("\n");

      const importRes = await ops
        .post(`/api/runs/${draftRun.id}/import-csv`)
        .send({ csv, version: draftRun.version });

      expect(importRes.status).toBe(400);
      expect(importRes.body.error.code).toBe("CSV_VALIDATION_ERROR");
      expect(importRes.body.error.details).toEqual([
        {
          row: 3,
          field: "employee_email",
          message: 'Unknown employee "unknown@globexasia.demo" for this client',
        },
        {
          row: 4,
          field: "gross_amount",
          message:
            "gross_amount must be a non-negative number with up to 2 decimal places",
        },
        {
          row: 5,
          field: "employee_email",
          message: "Duplicate employee in CSV (first seen on row 2)",
        },
      ]);

      // Verify existing 4 lines, version, and audit log are untouched
      const afterRun = await ops.get(`/api/runs/${draftRun.id}`);
      expect(afterRun.body.run.version).toBe(draftRun.version);
      expect(afterRun.body.lines).toHaveLength(4);

      const afterAudit = await ops.get(`/api/runs/${draftRun.id}/audit`);
      expect(
        afterAudit.body.entries.some(
          (e: { action: string }) => e.action === "csv_imported",
        ),
      ).toBe(false);
    });

    it("rejects CSV import on non-draft runs (409 RUN_NOT_EDITABLE)", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const submittedRuns = await ops.get("/api/runs?status=submitted");
      const paidRuns = await ops.get("/api/runs?status=paid");

      const csv = "employee_email,gross_amount\nliisa.magi@acmenordic.demo,4200";

      for (const run of [submittedRuns.body.runs[0], paidRuns.body.runs[0]]) {
        const res = await ops
          .post(`/api/runs/${run.id}/import-csv`)
          .send({ csv, version: run.version });
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe("RUN_NOT_EDITABLE");
      }
    });

    it("rejects CSV import from non-ops roles (403) and stale version (409 STALE_VERSION)", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const admin = await loginAs("admin@payrun.demo");
      const globexApprover = await loginAs("approver.globex@payrun.demo");

      const draftRuns = await ops.get("/api/runs?status=draft");
      const draftRun = draftRuns.body.runs[0];
      const csv = "employee_email,gross_amount\nhuimin.chua@globexasia.demo,7500";

      for (const agent of [admin, globexApprover]) {
        const res = await agent
          .post(`/api/runs/${draftRun.id}/import-csv`)
          .send({ csv, version: draftRun.version });
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe("FORBIDDEN_ROLE");
      }

      const staleRes = await ops
        .post(`/api/runs/${draftRun.id}/import-csv`)
        .send({ csv, version: draftRun.version + 99 });
      expect(staleRes.status).toBe(409);
      expect(staleRes.body.error.code).toBe("STALE_VERSION");
    });
  });

  describe("audit log completeness", () => {
    it("records an audit entry with actor and before/after state for every single run mutation", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const acmeApprover = await loginAs("approver.acme@payrun.demo");

      const clientsRes = await ops.get("/api/clients");
      const acme = clientsRes.body.clients.find(
        (c: { name: string }) => c.name === "Acme Nordic OÜ",
      );

      // 1. run_created
      const createRes = await ops
        .post("/api/runs")
        .send({ clientId: acme.id, periodMonth: "2027-02" });
      expect(createRes.status).toBe(201);
      const runId = createRes.body.run.id as string;
      let version = createRes.body.run.version as number;
      const lineToDelete = createRes.body.lines[0];

      // 2. line_deleted
      const delRes = await ops
        .delete(`/api/runs/${runId}/lines/${lineToDelete.id}`)
        .send({ version });
      expect(delRes.status).toBe(200);
      version = delRes.body.runVersion;

      // 3. line_added
      const addRes = await ops.post(`/api/runs/${runId}/lines`).send({
        employeeId: lineToDelete.employeeId,
        grossCents: 430_000,
        notes: "Re-added",
        version,
      });
      expect(addRes.status).toBe(201);
      version = addRes.body.runVersion;
      const addedLineId = addRes.body.line.id as string;

      // 4. line_updated
      const patchRes = await ops
        .patch(`/api/runs/${runId}/lines/${addedLineId}`)
        .send({ grossCents: 440_000, notes: "Adjusted", version });
      expect(patchRes.status).toBe(200);
      version = patchRes.body.runVersion;

      // 5. csv_imported
      const csvRes = await ops.post(`/api/runs/${runId}/import-csv`).send({
        csv: "employee_email,gross_amount,notes\nliisa.magi@acmenordic.demo,4500.00,CSV",
        version,
      });
      expect(csvRes.status).toBe(200);
      version = csvRes.body.run.version;

      // 6. run_submitted
      const sub1 = await ops
        .post(`/api/runs/${runId}/submit`)
        .send({ version });
      expect(sub1.status).toBe(200);
      version = sub1.body.run.version;

      // 7. run_rejected
      const rej = await acmeApprover
        .post(`/api/runs/${runId}/reject`)
        .send({ version, comment: "Need full roster" });
      expect(rej.status).toBe(200);
      version = rej.body.run.version;

      // 8. run_reopened
      const reopen = await ops
        .post(`/api/runs/${runId}/reopen`)
        .send({ version });
      expect(reopen.status).toBe(200);
      version = reopen.body.run.version;

      // 9. run_submitted
      const sub2 = await ops
        .post(`/api/runs/${runId}/submit`)
        .send({ version });
      expect(sub2.status).toBe(200);
      version = sub2.body.run.version;

      // 10. run_approved
      const appRes = await acmeApprover
        .post(`/api/runs/${runId}/approve`)
        .send({ version, comment: "Confirmed" });
      expect(appRes.status).toBe(200);
      version = appRes.body.run.version;

      // 11. run_paid
      const payRes = await ops
        .post(`/api/runs/${runId}/pay`)
        .set("Idempotency-Key", "audit-complete-pay")
        .send({ version });
      expect(payRes.status).toBe(200);

      const auditRes = await ops.get(`/api/runs/${runId}/audit`);
      expect(auditRes.status).toBe(200);
      const entries = auditRes.body.entries as Array<{
        action: string;
        actorEmail: string;
        actorRole: string;
        beforeState: Record<string, unknown> | null;
        afterState: Record<string, unknown> | null;
        createdAt: string;
      }>;

      expect(entries.map((e) => e.action)).toEqual([
        "run_created",
        "line_deleted",
        "line_added",
        "line_updated",
        "csv_imported",
        "run_submitted",
        "run_rejected",
        "run_reopened",
        "run_submitted",
        "run_approved",
        "run_paid",
      ]);

      for (const entry of entries) {
        expect(entry.actorEmail).toBeTruthy();
        expect(entry.actorRole).toBeTruthy();
        expect(entry.createdAt).toBeTruthy();
      }

      const lineDeleted = entries.find((e) => e.action === "line_deleted")!;
      expect(lineDeleted.beforeState?.employeeName).toBeTruthy();
      expect(lineDeleted.beforeState?.currency).toBeTruthy();

      const lineAdded = entries.find((e) => e.action === "line_added")!;
      expect(lineAdded.afterState?.employeeName).toBeTruthy();
      expect(lineAdded.afterState?.currency).toBeTruthy();

      const lineUpdated = entries.find((e) => e.action === "line_updated")!;
      expect(lineUpdated.beforeState?.employeeName).toBeTruthy();
      expect(lineUpdated.beforeState?.currency).toBeTruthy();
      expect(lineUpdated.afterState?.grossCents).toBe(440_000);

      const csvEntry = entries.find((e) => e.action === "csv_imported")!;
      expect(csvEntry.beforeState?.lineCount).toBe(4);
      expect(csvEntry.afterState?.lineCount).toBe(1);
    });
  });

  describe("idempotent pay (POST /api/runs/:id/pay)", () => {
    async function getApprovedAcmeRun() {
      const acmeApprover = await loginAs("approver.acme@payrun.demo");
      const run = await getAcmeRun();
      const approveRes = await acmeApprover
        .post(`/api/runs/${run.id}/approve`)
        .send({ version: run.version });
      expect(approveRes.status).toBe(200);
      return approveRes.body.run as { id: string; version: number };
    }

    it("requires a non-empty Idempotency-Key header (400 IDEMPOTENCY_KEY_REQUIRED)", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const approved = await getApprovedAcmeRun();

      const missingKey = await ops
        .post(`/api/runs/${approved.id}/pay`)
        .send({ version: approved.version });
      expect(missingKey.status).toBe(400);
      expect(missingKey.body.error.code).toBe("IDEMPOTENCY_KEY_REQUIRED");

      const blankKey = await ops
        .post(`/api/runs/${approved.id}/pay`)
        .set("Idempotency-Key", "   ")
        .send({ version: approved.version });
      expect(blankKey.status).toBe(400);
      expect(blankKey.body.error.code).toBe("IDEMPOTENCY_KEY_REQUIRED");
    });

    it("replays the stored response on duplicate submit with same key and body, without paying twice", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const approved = await getApprovedAcmeRun();
      const key = "pay-acme-dec-001";

      const first = await ops
        .post(`/api/runs/${approved.id}/pay`)
        .set("Idempotency-Key", key)
        .send({ version: approved.version });
      expect(first.status).toBe(200);
      expect(first.headers["idempotency-replayed"]).toBeUndefined();
      expect(first.body.run.status).toBe("paid");
      expect(first.body.run.version).toBe(approved.version + 1);

      const second = await ops
        .post(`/api/runs/${approved.id}/pay`)
        .set("Idempotency-Key", key)
        .send({ version: approved.version });
      expect(second.status).toBe(200);
      expect(second.headers["idempotency-replayed"]).toBe("true");
      expect(second.body).toEqual(first.body);

      const auditRes = await ops.get(`/api/runs/${approved.id}/audit`);
      const paidEntries = auditRes.body.entries.filter(
        (e: { action: string }) => e.action === "run_paid",
      );
      expect(paidEntries).toHaveLength(1);
    });

    it("returns 422 IDEMPOTENCY_KEY_CONFLICT when reusing a key with a different request body", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const approved = await getApprovedAcmeRun();
      const key = "pay-acme-dec-conflict";

      const first = await ops
        .post(`/api/runs/${approved.id}/pay`)
        .set("Idempotency-Key", key)
        .send({ version: approved.version, comment: "Batch A" });
      expect(first.status).toBe(200);

      const diffVersion = await ops
        .post(`/api/runs/${approved.id}/pay`)
        .set("Idempotency-Key", key)
        .send({ version: approved.version + 1, comment: "Batch A" });
      expect(diffVersion.status).toBe(422);
      expect(diffVersion.body.error.code).toBe("IDEMPOTENCY_KEY_CONFLICT");

      const diffComment = await ops
        .post(`/api/runs/${approved.id}/pay`)
        .set("Idempotency-Key", key)
        .send({ version: approved.version, comment: "Batch B" });
      expect(diffComment.status).toBe(422);
      expect(diffComment.body.error.code).toBe("IDEMPOTENCY_KEY_CONFLICT");
    });

    it("handles concurrent double-click with the same key safely (both 200, single paid audit entry)", async () => {
      const opsA = await loginAs("ops@payrun.demo");
      const opsB = await loginAs("ops@payrun.demo");
      const approved = await getApprovedAcmeRun();
      const key = "pay-acme-concurrent-click";

      const [resA, resB] = await Promise.all([
        opsA
          .post(`/api/runs/${approved.id}/pay`)
          .set("Idempotency-Key", key)
          .send({ version: approved.version }),
        opsB
          .post(`/api/runs/${approved.id}/pay`)
          .set("Idempotency-Key", key)
          .send({ version: approved.version }),
      ]);

      expect(resA.status).toBe(200);
      expect(resB.status).toBe(200);
      expect(resA.body).toEqual(resB.body);
      expect(resA.body.run.status).toBe("paid");
      expect(resA.body.run.version).toBe(approved.version + 1);

      const auditRes = await opsA.get(`/api/runs/${approved.id}/audit`);
      const paidEntries = auditRes.body.entries.filter(
        (e: { action: string }) => e.action === "run_paid",
      );
      expect(paidEntries).toHaveLength(1);
    });

    it("scopes idempotency keys per payroll_run_id (composite key)", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const globexApprover = await loginAs("approver.globex@payrun.demo");
      const sharedKey = "monthly-wire-batch";

      const approvedAcme = await getApprovedAcmeRun();

      // Prepare an approved Globex run
      const draftRuns = await ops.get("/api/runs?status=draft");
      const globexDraft = draftRuns.body.runs[0];
      const submitGlobex = await ops
        .post(`/api/runs/${globexDraft.id}/submit`)
        .send({ version: globexDraft.version });
      const approveGlobex = await globexApprover
        .post(`/api/runs/${globexDraft.id}/approve`)
        .send({ version: submitGlobex.body.run.version });
      expect(approveGlobex.status).toBe(200);

      const payAcme = await ops
        .post(`/api/runs/${approvedAcme.id}/pay`)
        .set("Idempotency-Key", sharedKey)
        .send({ version: approvedAcme.version });
      const payGlobex = await ops
        .post(`/api/runs/${globexDraft.id}/pay`)
        .set("Idempotency-Key", sharedKey)
        .send({ version: approveGlobex.body.run.version });

      expect(payAcme.status).toBe(200);
      expect(payGlobex.status).toBe(200);
      expect(payAcme.body.run.id).not.toBe(payGlobex.body.run.id);
    });
  });
});
