import { and, asc, count, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import type {
  AddLineRequest,
  AuditResponse,
  CreateRunRequest,
  CsvImportResponse,
  DeleteLineRequest,
  DeleteLineResponse,
  ImportCsvRequest,
  LineResponse,
  PayrollRunDetail,
  RunListResponse,
  RunResponse,
  TransitionRequest,
  UpdateLineRequest,
} from "../contracts";
import type { Database } from "../db";
import {
  auditLogs,
  clients,
  employees,
  idempotencyKeys,
  payrollLines,
  payrollRuns,
  users,
} from "../db/schema";
import {
  calculateEmployerCostCents,
  computePayDate,
  MAX_AMOUNT_CENTS,
  normalizePeriodMonth,
  summarizeTotalsByCurrency,
} from "../domain/countryRules";
import { parseAndValidatePayrollCsv } from "../domain/csvImport";
import { hashIdempotentPayload } from "../domain/idempotency";
import {
  canEditLines,
  evaluateTransition,
  PAYROLL_RUN_STATUSES,
  TRANSITION_RULES,
  type PayrollRunStatus,
  type TransitionAction,
} from "../domain/stateMachine";
import {
  clientScopeOf,
  requireAuth,
  requireRole,
  type AuthUser,
} from "../http/auth";
import { AppError, asyncHandler } from "../http/errors";

type DbExecutor = Pick<Database, "select" | "insert" | "update" | "delete">;

const uuidSchema = z.string().uuid();

const createRunSchema = z.object({
  clientId: z.string().uuid(),
  periodMonth: z.string().min(1),
}) satisfies z.ZodType<CreateRunRequest>;

const grossCentsSchema = z.number().int().min(0).max(MAX_AMOUNT_CENTS);

// `version` is required on every line write: without it the server could not
// tell a stale client from a current one, and a stale write would win.
const versionSchema = z.number().int().min(1);

const createLineSchema = z.object({
  employeeId: z.string().uuid(),
  grossCents: grossCentsSchema,
  notes: z.string().trim().max(500).nullable().optional(),
  version: versionSchema,
}) satisfies z.ZodType<AddLineRequest>;

const updateLineSchema = z
  .object({
    grossCents: grossCentsSchema.optional(),
    notes: z.string().trim().max(500).nullable().optional(),
    version: versionSchema,
  })
  .refine(
    (data) => data.grossCents !== undefined || data.notes !== undefined,
    { message: "At least grossCents or notes must be provided" },
  ) satisfies z.ZodType<UpdateLineRequest>;

const deleteLineBodySchema = z.object({
  version: versionSchema,
}) satisfies z.ZodType<DeleteLineRequest>;

const transitionBodySchema = z.object({
  version: versionSchema,
  comment: z.string().max(1000).nullable().optional(),
}) satisfies z.ZodType<TransitionRequest>;

const importCsvSchema = z.object({
  csv: z.string(),
  version: versionSchema,
}) satisfies z.ZodType<ImportCsvRequest>;

const AUDIT_ACTION_BY_TRANSITION: Record<TransitionAction, string> = {
  submit: "run_submitted",
  approve: "run_approved",
  reject: "run_rejected",
  reopen: "run_reopened",
  pay: "run_paid",
};

function parseUuid(raw: string, label: string): string {
  const parsed = uuidSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(400, "INVALID_ID", `Invalid ${label} UUID`);
  }
  return parsed.data;
}

async function loadScopedRun(
  executor: DbExecutor,
  runId: string,
  user: AuthUser,
) {
  const conditions: SQL[] = [eq(payrollRuns.id, runId)];
  const scopeClientId = clientScopeOf(user);
  if (scopeClientId) {
    conditions.push(eq(payrollRuns.clientId, scopeClientId));
  }

  const [run] = await executor
    .select()
    .from(payrollRuns)
    .where(and(...conditions));

  if (!run) {
    throw new AppError(404, "NOT_FOUND", "Payroll run not found");
  }

  return run;
}

async function bumpRunVersion(
  executor: DbExecutor,
  runId: string,
  expectedVersion: number,
) {
  const [updated] = await executor
    .update(payrollRuns)
    .set({
      version: sql`${payrollRuns.version} + 1`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(payrollRuns.id, runId),
        eq(payrollRuns.version, expectedVersion),
      ),
    )
    .returning();

  if (!updated) {
    throw new AppError(
      409,
      "STALE_VERSION",
      "Payroll run was modified concurrently. Refresh and retry.",
    );
  }

  return updated;
}

/** Lines of a run joined with their employee, in display order. */
function loadRunLines(executor: DbExecutor, runId: string) {
  return executor
    .select({
      id: payrollLines.id,
      payrollRunId: payrollLines.payrollRunId,
      employeeId: payrollLines.employeeId,
      employeeName: employees.name,
      employeeEmail: employees.email,
      countryCode: payrollLines.countryCode,
      currency: payrollLines.currency,
      grossCents: payrollLines.grossCents,
      employerCostCents: payrollLines.employerCostCents,
      notes: payrollLines.notes,
      updatedAt: payrollLines.updatedAt,
    })
    .from(payrollLines)
    .innerJoin(employees, eq(payrollLines.employeeId, employees.id))
    .where(eq(payrollLines.payrollRunId, runId))
    .orderBy(asc(employees.name));
}

export function createRunsRouter(db: Database): Router {
  const router = Router();
  router.use(requireAuth(db));

  router.get(
    "/",
    asyncHandler(async (req, res) => {
      const user = req.user!;
      const rawStatus =
        typeof req.query.status === "string" && req.query.status.length > 0
          ? req.query.status
          : undefined;
      const rawClientId =
        typeof req.query.clientId === "string" && req.query.clientId.length > 0
          ? req.query.clientId
          : undefined;
      const rawPeriodMonth =
        typeof req.query.periodMonth === "string" &&
        req.query.periodMonth.length > 0
          ? req.query.periodMonth
          : typeof req.query.month === "string" && req.query.month.length > 0
            ? req.query.month
            : undefined;

      let statusFilter: PayrollRunStatus | undefined;
      if (rawStatus) {
        if (
          !(PAYROLL_RUN_STATUSES as readonly string[]).includes(rawStatus)
        ) {
          throw new AppError(
            400,
            "VALIDATION_ERROR",
            `Invalid status filter "${rawStatus}"`,
          );
        }
        statusFilter = rawStatus as PayrollRunStatus;
      }

      let periodMonthFilter: string | undefined;
      if (rawPeriodMonth) {
        try {
          periodMonthFilter = normalizePeriodMonth(rawPeriodMonth);
        } catch (err) {
          throw new AppError(
            400,
            "VALIDATION_ERROR",
            err instanceof Error ? err.message : "Invalid periodMonth filter",
          );
        }
      }

      const requestedClientId = rawClientId
        ? parseUuid(rawClientId, "clientId")
        : undefined;

      const scopeClientId = clientScopeOf(user);
      if (
        scopeClientId &&
        requestedClientId &&
        requestedClientId !== scopeClientId
      ) {
        res.json({ runs: [] });
        return;
      }

      const conditions: SQL[] = [];
      if (statusFilter) {
        conditions.push(eq(payrollRuns.status, statusFilter));
      }
      if (periodMonthFilter) {
        conditions.push(eq(payrollRuns.periodMonth, periodMonthFilter));
      }
      if (scopeClientId) {
        conditions.push(eq(payrollRuns.clientId, scopeClientId));
      } else if (requestedClientId) {
        conditions.push(eq(payrollRuns.clientId, requestedClientId));
      }

      const rows = await db
        .select({
          id: payrollRuns.id,
          clientId: payrollRuns.clientId,
          clientName: clients.name,
          periodMonth: payrollRuns.periodMonth,
          status: payrollRuns.status,
          version: payrollRuns.version,
          payDate: payrollRuns.payDate,
          decisionComment: payrollRuns.decisionComment,
          approvedBy: payrollRuns.approvedBy,
          approvedAt: payrollRuns.approvedAt,
          paidBy: payrollRuns.paidBy,
          paidAt: payrollRuns.paidAt,
          createdBy: payrollRuns.createdBy,
          createdAt: payrollRuns.createdAt,
          updatedAt: payrollRuns.updatedAt,
        })
        .from(payrollRuns)
        .innerJoin(clients, eq(payrollRuns.clientId, clients.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(payrollRuns.periodMonth), desc(payrollRuns.createdAt));

      if (rows.length === 0) {
        res.json({ runs: [] });
        return;
      }

      const runIds = rows.map((r) => r.id);
      const lines = await db
        .select({
          payrollRunId: payrollLines.payrollRunId,
          currency: payrollLines.currency,
          grossCents: payrollLines.grossCents,
          employerCostCents: payrollLines.employerCostCents,
        })
        .from(payrollLines)
        .where(inArray(payrollLines.payrollRunId, runIds));

      const linesByRun = new Map<string, typeof lines>();
      for (const line of lines) {
        const list = linesByRun.get(line.payrollRunId);
        if (list) {
          list.push(line);
        } else {
          linesByRun.set(line.payrollRunId, [line]);
        }
      }

      const enriched = rows.map((row) => {
        const runLines = linesByRun.get(row.id) ?? [];
        return {
          ...row,
          lineCount: runLines.length,
          totalsByCurrency: summarizeTotalsByCurrency(runLines),
        };
      });

      res.json({ runs: enriched } satisfies RunListResponse<Date>);
    }),
  );

  router.post(
    "/",
    requireRole("ops"),
    asyncHandler(async (req, res) => {
      const user = req.user!;
      const body = createRunSchema.parse(req.body);

      let periodMonth: string;
      try {
        periodMonth = normalizePeriodMonth(body.periodMonth);
      } catch (err) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          err instanceof Error ? err.message : "Invalid periodMonth",
        );
      }

      const result = await db.transaction(async (tx) => {
        const [client] = await tx
          .select()
          .from(clients)
          .where(eq(clients.id, body.clientId));

        if (!client) {
          throw new AppError(404, "NOT_FOUND", "Client not found");
        }

        const payDate = computePayDate(periodMonth, client.payDay);

        const [createdRun] = await tx
          .insert(payrollRuns)
          .values({
            clientId: client.id,
            periodMonth,
            status: "draft",
            version: 1,
            payDate,
            createdBy: user.id,
          })
          .returning();

        if (!createdRun) {
          throw new Error("Failed to create payroll run");
        }

        const activeEmployees = await tx
          .select()
          .from(employees)
          .where(
            and(
              eq(employees.clientId, client.id),
              eq(employees.active, true),
            ),
          )
          .orderBy(asc(employees.name));

        if (activeEmployees.length > 0) {
          await tx.insert(payrollLines).values(
            activeEmployees.map((emp) => ({
              payrollRunId: createdRun.id,
              employeeId: emp.id,
              countryCode: emp.countryCode,
              currency: emp.currency,
              grossCents: emp.monthlyGrossCents,
              employerCostCents: calculateEmployerCostCents(
                emp.countryCode,
                emp.monthlyGrossCents,
              ),
            })),
          );
        }
        const lines = await loadRunLines(tx, createdRun.id);

        await tx.insert(auditLogs).values({
          payrollRunId: createdRun.id,
          actorId: user.id,
          action: "run_created",
          beforeState: null,
          afterState: {
            status: createdRun.status,
            version: createdRun.version,
            periodMonth: createdRun.periodMonth,
            payDate: createdRun.payDate,
            lineCount: lines.length,
          },
          comment: null,
        });

        // Same shape as GET /api/runs/:id, so the client can render it as-is.
        return {
          run: createdRun,
          client,
          lines,
          totalsByCurrency: summarizeTotalsByCurrency(lines),
        } satisfies PayrollRunDetail<Date>;
      });

      res.status(201).json(result);
    }),
  );

  router.get(
    "/:id",
    asyncHandler(async (req, res) => {
      const user = req.user!;
      const runId = parseUuid(req.params.id ?? "", "run");
      const run = await loadScopedRun(db, runId, user);

      const [client] = await db
        .select()
        .from(clients)
        .where(eq(clients.id, run.clientId));
      if (!client) {
        throw new Error(`Client ${run.clientId} of run ${run.id} is missing`);
      }

      const lines = await loadRunLines(db, run.id);

      res.json({
        run,
        client,
        lines,
        totalsByCurrency: summarizeTotalsByCurrency(lines),
      } satisfies PayrollRunDetail<Date>);
    }),
  );

  router.get(
    "/:id/audit",
    asyncHandler(async (req, res) => {
      const user = req.user!;
      const runId = parseUuid(req.params.id ?? "", "run");
      await loadScopedRun(db, runId, user);

      const entries = await db
        .select({
          id: auditLogs.id,
          payrollRunId: auditLogs.payrollRunId,
          actorId: auditLogs.actorId,
          actorName: users.name,
          actorEmail: users.email,
          actorRole: users.role,
          action: auditLogs.action,
          beforeState: auditLogs.beforeState,
          afterState: auditLogs.afterState,
          comment: auditLogs.comment,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .innerJoin(users, eq(auditLogs.actorId, users.id))
        .where(eq(auditLogs.payrollRunId, runId))
        .orderBy(asc(auditLogs.createdAt), asc(auditLogs.id));

      res.json({ entries } satisfies AuditResponse<Date>);
    }),
  );

  router.post(
    "/:id/lines",
    requireRole("ops"),
    asyncHandler(async (req, res) => {
      const user = req.user!;
      const runId = parseUuid(req.params.id ?? "", "run");
      const body = createLineSchema.parse(req.body);

      const result = await db.transaction(async (tx) => {
        const run = await loadScopedRun(tx, runId, user);

        if (!canEditLines(run.status, user.role)) {
          throw new AppError(
            409,
            "RUN_NOT_EDITABLE",
            "Lines can only be modified when the payroll run is in draft status",
          );
        }

        const updatedRun = await bumpRunVersion(tx, run.id, body.version);

        const [employee] = await tx
          .select()
          .from(employees)
          .where(
            and(
              eq(employees.id, body.employeeId),
              eq(employees.clientId, run.clientId),
            ),
          );

        if (!employee) {
          throw new AppError(
            404,
            "NOT_FOUND",
            "Employee not found for this client",
          );
        }

        const employerCostCents = calculateEmployerCostCents(
          employee.countryCode,
          body.grossCents,
        );

        const [line] = await tx
          .insert(payrollLines)
          .values({
            payrollRunId: run.id,
            employeeId: employee.id,
            countryCode: employee.countryCode,
            currency: employee.currency,
            grossCents: body.grossCents,
            employerCostCents,
            notes: body.notes ?? null,
          })
          .returning();

        if (!line) {
          throw new Error("Failed to insert payroll line");
        }

        await tx.insert(auditLogs).values({
          payrollRunId: run.id,
          actorId: user.id,
          action: "line_added",
          beforeState: null,
          afterState: {
            lineId: line.id,
            employeeId: line.employeeId,
            employeeName: employee.name,
            grossCents: line.grossCents,
            employerCostCents: line.employerCostCents,
            currency: line.currency,
            notes: line.notes,
            runVersion: updatedRun.version,
          },
          comment: null,
        });

        return {
          line,
          runVersion: updatedRun.version,
        } satisfies LineResponse<Date>;
      });

      res.status(201).json(result);
    }),
  );

  router.patch(
    "/:id/lines/:lineId",
    requireRole("ops"),
    asyncHandler(async (req, res) => {
      const user = req.user!;
      const runId = parseUuid(req.params.id ?? "", "run");
      const lineId = parseUuid(req.params.lineId ?? "", "line");
      const body = updateLineSchema.parse(req.body);

      const result = await db.transaction(async (tx) => {
        const run = await loadScopedRun(tx, runId, user);

        if (!canEditLines(run.status, user.role)) {
          throw new AppError(
            409,
            "RUN_NOT_EDITABLE",
            "Lines can only be modified when the payroll run is in draft status",
          );
        }

        const updatedRun = await bumpRunVersion(tx, run.id, body.version);

        const [existingLine] = await tx
          .select({
            id: payrollLines.id,
            employeeId: payrollLines.employeeId,
            employeeName: employees.name,
            countryCode: payrollLines.countryCode,
            currency: payrollLines.currency,
            grossCents: payrollLines.grossCents,
            employerCostCents: payrollLines.employerCostCents,
            notes: payrollLines.notes,
          })
          .from(payrollLines)
          .innerJoin(employees, eq(payrollLines.employeeId, employees.id))
          .where(
            and(
              eq(payrollLines.id, lineId),
              eq(payrollLines.payrollRunId, run.id),
            ),
          );

        if (!existingLine) {
          throw new AppError(404, "NOT_FOUND", "Payroll line not found");
        }

        const nextGross = body.grossCents ?? existingLine.grossCents;
        const nextEmployerCost =
          body.grossCents !== undefined
            ? calculateEmployerCostCents(existingLine.countryCode, nextGross)
            : existingLine.employerCostCents;
        const nextNotes =
          body.notes !== undefined ? body.notes : existingLine.notes;

        const [updatedLine] = await tx
          .update(payrollLines)
          .set({
            grossCents: nextGross,
            employerCostCents: nextEmployerCost,
            notes: nextNotes,
            updatedAt: new Date(),
          })
          .where(eq(payrollLines.id, existingLine.id))
          .returning();

        if (!updatedLine) {
          throw new Error("Failed to update payroll line");
        }

        await tx.insert(auditLogs).values({
          payrollRunId: run.id,
          actorId: user.id,
          action: "line_updated",
          beforeState: {
            lineId: existingLine.id,
            employeeId: existingLine.employeeId,
            employeeName: existingLine.employeeName,
            currency: existingLine.currency,
            grossCents: existingLine.grossCents,
            employerCostCents: existingLine.employerCostCents,
            notes: existingLine.notes,
            runVersion: run.version,
          },
          afterState: {
            lineId: updatedLine.id,
            employeeId: updatedLine.employeeId,
            employeeName: existingLine.employeeName,
            currency: updatedLine.currency,
            grossCents: updatedLine.grossCents,
            employerCostCents: updatedLine.employerCostCents,
            notes: updatedLine.notes,
            runVersion: updatedRun.version,
          },
          comment: null,
        });

        return {
          line: updatedLine,
          runVersion: updatedRun.version,
        } satisfies LineResponse<Date>;
      });

      res.json(result);
    }),
  );

  router.delete(
    "/:id/lines/:lineId",
    requireRole("ops"),
    asyncHandler(async (req, res) => {
      const user = req.user!;
      const runId = parseUuid(req.params.id ?? "", "run");
      const lineId = parseUuid(req.params.lineId ?? "", "line");
      const body = deleteLineBodySchema.parse(req.body);

      const result = await db.transaction(async (tx) => {
        const run = await loadScopedRun(tx, runId, user);

        if (!canEditLines(run.status, user.role)) {
          throw new AppError(
            409,
            "RUN_NOT_EDITABLE",
            "Lines can only be modified when the payroll run is in draft status",
          );
        }

        const updatedRun = await bumpRunVersion(tx, run.id, body.version);

        const [deletedLine] = await tx
          .delete(payrollLines)
          .where(
            and(
              eq(payrollLines.id, lineId),
              eq(payrollLines.payrollRunId, run.id),
            ),
          )
          .returning();

        if (!deletedLine) {
          throw new AppError(404, "NOT_FOUND", "Payroll line not found");
        }

        const [employee] = await tx
          .select({ name: employees.name })
          .from(employees)
          .where(eq(employees.id, deletedLine.employeeId));

        await tx.insert(auditLogs).values({
          payrollRunId: run.id,
          actorId: user.id,
          action: "line_deleted",
          beforeState: {
            lineId: deletedLine.id,
            employeeId: deletedLine.employeeId,
            employeeName: employee?.name ?? null,
            currency: deletedLine.currency,
            grossCents: deletedLine.grossCents,
            employerCostCents: deletedLine.employerCostCents,
            notes: deletedLine.notes,
            runVersion: run.version,
          },
          afterState: {
            employeeName: employee?.name ?? null,
            runVersion: updatedRun.version,
          },
          comment: null,
        });

        return {
          deletedId: deletedLine.id,
          runVersion: updatedRun.version,
        } satisfies DeleteLineResponse;
      });

      res.json(result);
    }),
  );

  function transitionHandler(action: TransitionAction) {
    return asyncHandler(async (req, res) => {
      const user = req.user!;
      const runId = parseUuid(req.params.id ?? "", "run");
      const body = transitionBodySchema.parse(req.body);
      const trimmedComment = body.comment?.trim() || null;

      const updatedRun = await db.transaction(async (tx) => {
        const run = await loadScopedRun(tx, runId, user);

        const rule = TRANSITION_RULES[action];
        if (!rule.allowedRoles.includes(user.role)) {
          throw new AppError(
            403,
            "FORBIDDEN_ROLE",
            `Role "${user.role}" is not allowed to perform "${action}".`,
          );
        }

        if (run.version !== body.version) {
          throw new AppError(
            409,
            "STALE_VERSION",
            "Payroll run was modified concurrently. Refresh and retry.",
          );
        }

        let lineCount: number | undefined;
        if (action === "submit") {
          const [counted] = await tx
            .select({ total: count() })
            .from(payrollLines)
            .where(eq(payrollLines.payrollRunId, run.id));
          lineCount = Number(counted?.total ?? 0);
        }

        const evaluation = evaluateTransition({
          action,
          actor: user,
          run: {
            status: run.status,
            clientId: run.clientId,
            approvedBy: run.approvedBy,
            lineCount,
          },
          comment: trimmedComment,
        });

        if (!evaluation.ok) {
          throw new AppError(
            evaluation.statusCode,
            evaluation.code,
            evaluation.message,
          );
        }

        const now = new Date();
        const updateValues: Omit<
          Partial<typeof payrollRuns.$inferInsert>,
          "version"
        > & {
          version: SQL<number>;
        } = {
          status: evaluation.nextStatus,
          version: sql`${payrollRuns.version} + 1`,
          updatedAt: now,
        };

        if (action === "approve") {
          updateValues.approvedBy = user.id;
          updateValues.approvedAt = now;
          updateValues.decisionComment = trimmedComment;
        } else if (action === "reject") {
          updateValues.decisionComment = trimmedComment;
        } else if (action === "pay") {
          updateValues.paidBy = user.id;
          updateValues.paidAt = now;
        }

        const [updated] = await tx
          .update(payrollRuns)
          .set(updateValues)
          .where(
            and(
              eq(payrollRuns.id, run.id),
              eq(payrollRuns.version, body.version),
            ),
          )
          .returning();

        if (!updated) {
          throw new AppError(
            409,
            "STALE_VERSION",
            "Payroll run was modified concurrently. Refresh and retry.",
          );
        }

        await tx.insert(auditLogs).values({
          payrollRunId: run.id,
          actorId: user.id,
          action: AUDIT_ACTION_BY_TRANSITION[action],
          beforeState: {
            status: run.status,
            version: run.version,
            decisionComment: run.decisionComment,
            approvedBy: run.approvedBy,
            paidBy: run.paidBy,
          },
          afterState: {
            status: updated.status,
            version: updated.version,
            decisionComment: updated.decisionComment,
            approvedBy: updated.approvedBy,
            paidBy: updated.paidBy,
          },
          comment: trimmedComment,
        });

        return updated;
      });

      res.json({ run: updatedRun } satisfies RunResponse<Date>);
    });
  }

  router.post(
    "/:id/import-csv",
    requireRole("ops"),
    asyncHandler(async (req, res) => {
      const user = req.user!;
      const runId = parseUuid(req.params.id ?? "", "run");
      const body = importCsvSchema.parse(req.body);

      const result = await db.transaction(async (tx) => {
        const run = await loadScopedRun(tx, runId, user);

        if (!canEditLines(run.status, user.role)) {
          throw new AppError(
            409,
            "RUN_NOT_EDITABLE",
            "CSV import is only allowed while the payroll run is in draft status",
          );
        }

        const clientEmployees = await tx
          .select({
            id: employees.id,
            email: employees.email,
            countryCode: employees.countryCode,
            currency: employees.currency,
            active: employees.active,
          })
          .from(employees)
          .where(eq(employees.clientId, run.clientId));

        const parsed = parseAndValidatePayrollCsv(body.csv, clientEmployees);
        if (!parsed.ok) {
          throw new AppError(
            400,
            "CSV_VALIDATION_ERROR",
            "CSV contains validation errors; no lines were changed",
            parsed.errors,
          );
        }

        const updatedRun = await bumpRunVersion(tx, run.id, body.version);

        const [beforeCountRow] = await tx
          .select({ total: count() })
          .from(payrollLines)
          .where(eq(payrollLines.payrollRunId, run.id));
        const beforeLineCount = Number(beforeCountRow?.total ?? 0);

        await tx
          .delete(payrollLines)
          .where(eq(payrollLines.payrollRunId, run.id));

        await tx.insert(payrollLines).values(
          parsed.lines.map((line) => ({
            payrollRunId: run.id,
            employeeId: line.employeeId,
            countryCode: line.countryCode,
            currency: line.currency,
            grossCents: line.grossCents,
            employerCostCents: line.employerCostCents,
            notes: line.notes,
          })),
        );

        await tx.insert(auditLogs).values({
          payrollRunId: run.id,
          actorId: user.id,
          action: "csv_imported",
          beforeState: {
            lineCount: beforeLineCount,
            runVersion: run.version,
          },
          afterState: {
            lineCount: parsed.lines.length,
            runVersion: updatedRun.version,
          },
          comment: null,
        });

        const hydratedLines = await loadRunLines(tx, run.id);

        return {
          run: updatedRun,
          lines: hydratedLines,
          totalsByCurrency: summarizeTotalsByCurrency(hydratedLines),
          previousLineCount: beforeLineCount,
          importedLineCount: parsed.lines.length,
        } satisfies CsvImportResponse<Date>;
      });

      res.json(result);
    }),
  );

  router.post("/:id/submit", transitionHandler("submit"));
  router.post("/:id/approve", transitionHandler("approve"));
  router.post("/:id/reject", transitionHandler("reject"));
  router.post("/:id/reopen", transitionHandler("reopen"));

  router.post(
    "/:id/pay",
    asyncHandler(async (req, res) => {
      const user = req.user!;
      const runId = parseUuid(req.params.id ?? "", "run");
      const body = transitionBodySchema.parse(req.body);
      const trimmedComment = body.comment?.trim() || null;

      if (!TRANSITION_RULES.pay.allowedRoles.includes(user.role)) {
        await loadScopedRun(db, runId, user);
        throw new AppError(
          403,
          "FORBIDDEN_ROLE",
          `Role "${user.role}" is not allowed to perform "pay".`,
        );
      }

      const rawKey = req.header("Idempotency-Key")?.trim();
      if (!rawKey || rawKey.length > 255) {
        throw new AppError(
          400,
          "IDEMPOTENCY_KEY_REQUIRED",
          "Idempotency-Key header is required (1–255 characters) when marking a payroll run as paid.",
        );
      }

      const requestHash = hashIdempotentPayload({
        version: body.version,
        comment: trimmedComment,
      });

      const outcome = await db.transaction(async (tx) => {
        const [run] = await tx
          .select()
          .from(payrollRuns)
          .where(eq(payrollRuns.id, runId))
          .for("update");

        if (!run) {
          throw new AppError(404, "NOT_FOUND", "Payroll run not found");
        }

        const [existingKey] = await tx
          .select()
          .from(idempotencyKeys)
          .where(
            and(
              eq(idempotencyKeys.payrollRunId, run.id),
              eq(idempotencyKeys.key, rawKey),
            ),
          );

        if (existingKey) {
          if (existingKey.requestHash !== requestHash) {
            throw new AppError(
              422,
              "IDEMPOTENCY_KEY_CONFLICT",
              "Idempotency-Key was already used with a different request body.",
            );
          }

          return {
            status: existingKey.responseStatus,
            body: existingKey.responseBody,
            replayed: true,
          };
        }

        if (run.version !== body.version) {
          throw new AppError(
            409,
            "STALE_VERSION",
            "Payroll run was modified concurrently. Refresh and retry.",
          );
        }

        const evaluation = evaluateTransition({
          action: "pay",
          actor: user,
          run: {
            status: run.status,
            clientId: run.clientId,
            approvedBy: run.approvedBy,
          },
          comment: trimmedComment,
        });

        if (!evaluation.ok) {
          throw new AppError(
            evaluation.statusCode,
            evaluation.code,
            evaluation.message,
          );
        }

        const now = new Date();
        const [updated] = await tx
          .update(payrollRuns)
          .set({
            status: evaluation.nextStatus,
            version: sql`${payrollRuns.version} + 1`,
            paidBy: user.id,
            paidAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(payrollRuns.id, run.id),
              eq(payrollRuns.version, body.version),
            ),
          )
          .returning();

        if (!updated) {
          throw new AppError(
            409,
            "STALE_VERSION",
            "Payroll run was modified concurrently. Refresh and retry.",
          );
        }

        await tx.insert(auditLogs).values({
          payrollRunId: run.id,
          actorId: user.id,
          action: "run_paid",
          beforeState: {
            status: run.status,
            version: run.version,
            decisionComment: run.decisionComment,
            approvedBy: run.approvedBy,
            paidBy: run.paidBy,
          },
          afterState: {
            status: updated.status,
            version: updated.version,
            decisionComment: updated.decisionComment,
            approvedBy: updated.approvedBy,
            paidBy: updated.paidBy,
          },
          comment: trimmedComment,
        });

        const responseBody = JSON.parse(
          JSON.stringify({ run: updated } satisfies RunResponse<Date>),
        ) as Record<string, unknown>;

        await tx.insert(idempotencyKeys).values({
          payrollRunId: run.id,
          key: rawKey,
          requestHash,
          responseStatus: 200,
          responseBody,
        });

        return {
          status: 200,
          body: responseBody,
          replayed: false,
        };
      });

      if (outcome.replayed) {
        res.setHeader("Idempotency-Replayed", "true");
      }
      res.status(outcome.status).json(outcome.body);
    }),
  );

  return router;
}
