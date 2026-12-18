import { eq } from "drizzle-orm";
import type { Express } from "express";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app";
import type { Database } from "./db";
import { payrollRuns, users } from "./db/schema";
import { resetTestDb, setupTestDb } from "./test/dbHelper";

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

  describe("payroll run creation, snapshotted payDate, transitions & audit log", () => {
    it("auto-populates lines, snapshots payDate, runs full lifecycle, and records atomic audit trail", async () => {
      const admin = await loginAs("admin@payrun.demo");
      const ops = await loginAs("ops@payrun.demo");
      const acmeApprover = await loginAs("approver.acme@payrun.demo");

      const clientsRes = await ops.get("/api/clients");
      const acme = clientsRes.body.clients.find(
        (c: { name: string }) => c.name === "Acme Nordic OÜ",
      );
      expect(acme).toBeDefined();

      // Create run for 2027-01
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
  });

  describe("optimistic locking, role errors, and separation of duties", () => {
    it("returns 409 STALE_VERSION when submitting or approving with a stale version", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const acmeApprover = await loginAs("approver.acme@payrun.demo");

      const runsRes = await ops.get("/api/runs?status=submitted");
      const submittedRun = runsRes.body.runs[0];
      expect(submittedRun).toBeDefined();

      // First approver acts on current version
      const firstApprove = await acmeApprover
        .post(`/api/runs/${submittedRun.id}/approve`)
        .send({ version: submittedRun.version });
      expect(firstApprove.status).toBe(200);

      // Second concurrent approver acting with the old version gets 409 STALE_VERSION
      const staleReject = await acmeApprover
        .post(`/api/runs/${submittedRun.id}/reject`)
        .send({ version: submittedRun.version, comment: "Too late" });
      expect(staleReject.status).toBe(409);
      expect(staleReject.body.error.code).toBe("STALE_VERSION");

      // Also check draft line edit + stale submit
      const draftRunsRes = await ops.get("/api/runs?status=draft");
      const draftRun = draftRunsRes.body.runs[0];
      const detailRes = await ops.get(`/api/runs/${draftRun.id}`);
      const lineId = detailRes.body.lines[0].id as string;

      const patchRes = await ops
        .patch(`/api/runs/${draftRun.id}/lines/${lineId}`)
        .send({ notes: "Updated", version: draftRun.version });
      expect(patchRes.status).toBe(200);

      const staleSubmit = await ops
        .post(`/api/runs/${draftRun.id}/submit`)
        .send({ version: draftRun.version });
      expect(staleSubmit.status).toBe(409);
      expect(staleSubmit.body.error.code).toBe("STALE_VERSION");
    });

    it("enforces role permissions (403) and invalid state transitions (409) and reject comment (400)", async () => {
      const admin = await loginAs("admin@payrun.demo");
      const ops = await loginAs("ops@payrun.demo");
      const acmeApprover = await loginAs("approver.acme@payrun.demo");

      const submittedRuns = await ops.get("/api/runs?status=submitted");
      const submittedRun = submittedRuns.body.runs[0];

      const draftRuns = await ops.get("/api/runs?status=draft");
      const draftRun = draftRuns.body.runs[0];

      // Wrong roles -> 403
      const opsApprove = await ops
        .post(`/api/runs/${submittedRun.id}/approve`)
        .send({ version: submittedRun.version });
      expect(opsApprove.status).toBe(403);
      expect(opsApprove.body.error.code).toBe("FORBIDDEN_ROLE");

      const adminSubmit = await admin
        .post(`/api/runs/${draftRun.id}/submit`)
        .send({ version: draftRun.version });
      expect(adminSubmit.status).toBe(403);
      expect(adminSubmit.body.error.code).toBe("FORBIDDEN_ROLE");

      const approverPay = await acmeApprover
        .post(`/api/runs/${submittedRun.id}/pay`)
        .send({ version: submittedRun.version });
      expect(approverPay.status).toBe(403);
      expect(approverPay.body.error.code).toBe("FORBIDDEN_ROLE");

      // Reject without comment -> 400 COMMENT_REQUIRED
      const blankReject = await acmeApprover
        .post(`/api/runs/${submittedRun.id}/reject`)
        .send({ version: submittedRun.version, comment: "   " });
      expect(blankReject.status).toBe(400);
      expect(blankReject.body.error.code).toBe("COMMENT_REQUIRED");

      // Invalid transition (pay on draft) -> 409 INVALID_TRANSITION
      const payDraft = await ops
        .post(`/api/runs/${draftRun.id}/pay`)
        .send({ version: draftRun.version });
      expect(payDraft.status).toBe(409);
      expect(payDraft.body.error.code).toBe("INVALID_TRANSITION");
    });

    it("forbids the user who approved a run from marking it paid (403 APPROVER_CANNOT_PAY)", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const admin = await loginAs("admin@payrun.demo");
      const acmeApprover = await loginAs("approver.acme@payrun.demo");

      const submittedRuns = await ops.get("/api/runs?status=submitted");
      const run = submittedRuns.body.runs[0];

      const approveRes = await acmeApprover
        .post(`/api/runs/${run.id}/approve`)
        .send({ version: run.version });
      expect(approveRes.status).toBe(200);

      // Simulate approved_by matching ops user ID to verify separation-of-duties guard in API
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
        .send({ version: approveRes.body.run.version });
      expect(sameUserPay.status).toBe(403);
      expect(sameUserPay.body.error.code).toBe("APPROVER_CANNOT_PAY");

      // Status remains approved and another user (admin) can pay it
      const adminPay = await admin
        .post(`/api/runs/${run.id}/pay`)
        .send({ version: approveRes.body.run.version });
      expect(adminPay.status).toBe(200);
      expect(adminPay.body.run.status).toBe("paid");
    });
  });

  describe("cross-client data scoping", () => {
    it("scopes lists to approver's client and returns 404 when accessing another client's run", async () => {
      const ops = await loginAs("ops@payrun.demo");
      const acmeApprover = await loginAs("approver.acme@payrun.demo");

      const allRunsRes = await ops.get("/api/runs");
      const globexRun = allRunsRes.body.runs.find(
        (r: { clientName: string }) => r.clientName === "Globex Asia Pte Ltd",
      );
      expect(globexRun).toBeDefined();

      // Acme approver list only includes Acme runs
      const acmeRunsRes = await acmeApprover.get("/api/runs");
      expect(acmeRunsRes.status).toBe(200);
      expect(
        acmeRunsRes.body.runs.every(
          (r: { clientName: string }) => r.clientName === "Acme Nordic OÜ",
        ),
      ).toBe(true);

      // Dashboard also excludes Globex runs
      const dashRes = await acmeApprover.get("/api/dashboard");
      expect(dashRes.status).toBe(200);
      expect(
        dashRes.body.upcomingDeadlines.every(
          (d: { clientName: string }) => d.clientName === "Acme Nordic OÜ",
        ),
      ).toBe(true);

      // Direct access to Globex run, audit, or transitions returns 404 NOT_FOUND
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

      // Cross-client employee query returns 404
      const empCrossClient = await acmeApprover.get(
        `/api/employees?clientId=${globexRun.clientId}`,
      );
      expect(empCrossClient.status).toBe(404);
      expect(empCrossClient.body.error.code).toBe("NOT_FOUND");
    });
  });
});
