import { asc, eq } from "drizzle-orm";
import { Router } from "express";
import type { DashboardResponse } from "../contracts";
import type { Database } from "../db";
import { clients, payrollRuns } from "../db/schema";
import type { PayrollRunStatus } from "../domain/stateMachine";
import { clientScopeOf, requireAuth } from "../http/auth";
import { asyncHandler } from "../http/errors";

export function createDashboardRouter(db: Database): Router {
  const router = Router();
  router.use(requireAuth(db));

  router.get(
    "/",
    asyncHandler(async (req, res) => {
      const user = req.user!;
      const scopeClientId = clientScopeOf(user);
      const clientFilter = scopeClientId
        ? eq(payrollRuns.clientId, scopeClientId)
        : undefined;

      const runs = await db
        .select({
          id: payrollRuns.id,
          clientId: payrollRuns.clientId,
          clientName: clients.name,
          periodMonth: payrollRuns.periodMonth,
          status: payrollRuns.status,
          version: payrollRuns.version,
          payDate: payrollRuns.payDate,
        })
        .from(payrollRuns)
        .innerJoin(clients, eq(payrollRuns.clientId, clients.id))
        .where(clientFilter)
        .orderBy(asc(payrollRuns.payDate), asc(payrollRuns.periodMonth));

      const countsByStatus: Record<PayrollRunStatus, number> = {
        draft: 0,
        submitted: 0,
        approved: 0,
        rejected: 0,
        paid: 0,
      };

      const upcomingDeadlines: typeof runs = [];

      for (const run of runs) {
        countsByStatus[run.status] += 1;
        if (run.status !== "paid") {
          upcomingDeadlines.push(run);
        }
      }

      res.json({
        countsByStatus,
        upcomingDeadlines,
      } satisfies DashboardResponse);
    }),
  );

  return router;
}
