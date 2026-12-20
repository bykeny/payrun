import { and, eq, sql } from "drizzle-orm";
import {
  calculateEmployerCostCents,
  computePayDate,
  normalizePeriodMonth,
} from "../domain/countryRules";
import { config } from "../config";
import { createDb, type Database } from "./index";
import {
  auditLogs,
  clients,
  countries,
  employees,
  payrollLines,
  payrollRuns,
  users,
} from "./schema";

export interface SeedSummary {
  countries: number;
  clients: number;
  users: number;
  employees: number;
  runsCreated: number;
}

const SEED_COUNTRIES = [
  { code: "EE", name: "Estonia", currency: "EUR" },
  { code: "SG", name: "Singapore", currency: "SGD" },
  { code: "PH", name: "Philippines", currency: "PHP" },
  { code: "US", name: "United States", currency: "USD" },
] as const;

/** Accepts the database or a transaction. */
type SeedExecutor = Pick<Database, "select" | "insert">;

/**
 * Fixed ids for the demo users. They keep a login cookie valid across a demo
 * reset, because the JWT carries the user id.
 */
const DEMO_USER_IDS = {
  admin: "00000000-0000-4000-8000-000000000001",
  ops: "00000000-0000-4000-8000-000000000002",
  approverAcme: "00000000-0000-4000-8000-000000000003",
  approverGlobex: "00000000-0000-4000-8000-000000000004",
} as const;

/**
 * Wipes every table and reseeds the demo data, in one transaction: a failure
 * leaves the previous data untouched.
 */
export async function resetDemoData(db: Database): Promise<SeedSummary> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`TRUNCATE TABLE idempotency_keys, audit_logs, payroll_lines, payroll_runs, employees, users, clients, countries RESTART IDENTITY CASCADE`,
    );
    return seedDatabase(tx);
  });
}

export async function seedDatabase(db: SeedExecutor): Promise<SeedSummary> {
  await db
    .insert(countries)
    .values([...SEED_COUNTRIES])
    .onConflictDoNothing({ target: countries.code });

  const clientDefs = [
    { name: "Acme Nordic OÜ", countryCode: "EE", payDay: 25 },
    { name: "Globex Asia Pte Ltd", countryCode: "SG", payDay: 28 },
  ] as const;

  await db
    .insert(clients)
    .values([...clientDefs])
    .onConflictDoNothing({ target: clients.name });

  const allClients = await db.select().from(clients);
  const clientByName = new Map(allClients.map((c) => [c.name, c]));
  const acme = clientByName.get("Acme Nordic OÜ");
  const globex = clientByName.get("Globex Asia Pte Ltd");

  if (!acme || !globex) {
    throw new Error("Failed to load seeded clients.");
  }

  const userDefs = [
    {
      id: DEMO_USER_IDS.admin,
      email: "admin@payrun.demo",
      name: "Maya Lind",
      role: "admin" as const,
      clientId: null,
    },
    {
      id: DEMO_USER_IDS.ops,
      email: "ops@payrun.demo",
      name: "Rasmus Tamm",
      role: "ops" as const,
      clientId: null,
    },
    {
      id: DEMO_USER_IDS.approverAcme,
      email: "approver.acme@payrun.demo",
      name: "Katri Kask",
      role: "client_approver" as const,
      clientId: acme.id,
    },
    {
      id: DEMO_USER_IDS.approverGlobex,
      email: "approver.globex@payrun.demo",
      name: "Wei Lin Tan",
      role: "client_approver" as const,
      clientId: globex.id,
    },
  ];

  await db
    .insert(users)
    .values(userDefs)
    .onConflictDoNothing({ target: users.email });

  const allUsers = await db.select().from(users);
  const userByEmail = new Map(allUsers.map((u) => [u.email, u]));
  const opsUser = userByEmail.get("ops@payrun.demo");
  const acmeApprover = userByEmail.get("approver.acme@payrun.demo");

  if (!opsUser || !acmeApprover) {
    throw new Error("Failed to load seeded users.");
  }

  const employeeDefs = [
    {
      clientId: acme.id,
      name: "Liisa Mägi",
      email: "liisa.magi@acmenordic.demo",
      countryCode: "EE",
      currency: "EUR",
      monthlyGrossCents: 420_000,
    },
    {
      clientId: acme.id,
      name: "Markus Kivi",
      email: "markus.kivi@acmenordic.demo",
      countryCode: "EE",
      currency: "EUR",
      monthlyGrossCents: 550_000,
    },
    {
      clientId: acme.id,
      name: "Ana Santos",
      email: "ana.santos@acmenordic.demo",
      countryCode: "PH",
      currency: "PHP",
      monthlyGrossCents: 12_000_000,
    },
    {
      clientId: acme.id,
      name: "Jordan Taylor",
      email: "jordan.taylor@acmenordic.demo",
      countryCode: "US",
      currency: "USD",
      monthlyGrossCents: 680_000,
    },
    {
      clientId: globex.id,
      name: "Hui Min Chua",
      email: "huimin.chua@globexasia.demo",
      countryCode: "SG",
      currency: "SGD",
      monthlyGrossCents: 750_000,
    },
    {
      clientId: globex.id,
      name: "Daniel Lim",
      email: "daniel.lim@globexasia.demo",
      countryCode: "SG",
      currency: "SGD",
      monthlyGrossCents: 620_000,
    },
    {
      clientId: globex.id,
      name: "Miguel Reyes",
      email: "miguel.reyes@globexasia.demo",
      countryCode: "PH",
      currency: "PHP",
      monthlyGrossCents: 9_500_000,
    },
    {
      clientId: globex.id,
      name: "Claire Brooks",
      email: "claire.brooks@globexasia.demo",
      countryCode: "US",
      currency: "USD",
      monthlyGrossCents: 720_000,
    },
  ];

  await db
    .insert(employees)
    .values(employeeDefs)
    .onConflictDoNothing({ target: [employees.clientId, employees.email] });

  const sampleRuns = [
    {
      client: acme,
      periodMonth: normalizePeriodMonth("2026-11"),
      status: "paid" as const,
      version: 4,
      decisionComment: "Approved for November disbursement.",
      approvedBy: acmeApprover.id,
      approvedAt: new Date("2026-11-20T10:00:00Z"),
      paidBy: opsUser.id,
      paidAt: new Date("2026-11-25T09:00:00Z"),
      createdBy: opsUser.id,
    },
    {
      client: acme,
      periodMonth: normalizePeriodMonth("2026-12"),
      status: "submitted" as const,
      version: 2,
      decisionComment: null,
      approvedBy: null,
      approvedAt: null,
      paidBy: null,
      paidAt: null,
      createdBy: opsUser.id,
    },
    {
      client: globex,
      periodMonth: normalizePeriodMonth("2026-12"),
      status: "draft" as const,
      version: 1,
      decisionComment: null,
      approvedBy: null,
      approvedAt: null,
      paidBy: null,
      paidAt: null,
      createdBy: opsUser.id,
    },
  ];

  let runsCreated = 0;

  for (const sample of sampleRuns) {
    const payDate = computePayDate(sample.periodMonth, sample.client.payDay);

    const insertedRuns = await db
      .insert(payrollRuns)
      .values({
        clientId: sample.client.id,
        periodMonth: sample.periodMonth,
        status: sample.status,
        version: sample.version,
        payDate,
        decisionComment: sample.decisionComment,
        approvedBy: sample.approvedBy,
        approvedAt: sample.approvedAt,
        paidBy: sample.paidBy,
        paidAt: sample.paidAt,
        createdBy: sample.createdBy,
      })
      .onConflictDoNothing({
        target: [payrollRuns.clientId, payrollRuns.periodMonth],
      })
      .returning();

    const run = insertedRuns[0];
    if (!run) {
      continue;
    }

    runsCreated += 1;

    const clientEmployees = await db
      .select()
      .from(employees)
      .where(
        and(
          eq(employees.clientId, sample.client.id),
          eq(employees.active, true),
        ),
      );

    if (clientEmployees.length > 0) {
      await db.insert(payrollLines).values(
        clientEmployees.map((emp) => ({
          payrollRunId: run.id,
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

    const baseCreatedAt =
      sample.status === "paid"
        ? new Date("2026-11-18T08:30:00Z")
        : sample.status === "submitted"
          ? new Date("2026-12-14T09:00:00Z")
          : new Date("2026-12-16T10:15:00Z");

    const auditEntries: Array<typeof auditLogs.$inferInsert> = [
      {
        payrollRunId: run.id,
        actorId: opsUser.id,
        action: "run_created",
        beforeState: null,
        afterState: {
          status: "draft",
          version: 1,
          periodMonth: sample.periodMonth,
          lineCount: clientEmployees.length,
          payDate,
        },
        comment: "Seeded demo payroll run",
        createdAt: baseCreatedAt,
      },
    ];

    if (sample.status === "submitted") {
      auditEntries.push({
        payrollRunId: run.id,
        actorId: opsUser.id,
        action: "run_submitted",
        beforeState: { status: "draft", version: 1 },
        afterState: { status: "submitted", version: 2 },
        comment: null,
        createdAt: new Date("2026-12-15T14:20:00Z"),
      });
    } else if (sample.status === "paid") {
      auditEntries.push(
        {
          payrollRunId: run.id,
          actorId: opsUser.id,
          action: "run_submitted",
          beforeState: { status: "draft", version: 1 },
          afterState: { status: "submitted", version: 2 },
          comment: null,
          createdAt: new Date("2026-11-19T11:10:00Z"),
        },
        {
          payrollRunId: run.id,
          actorId: acmeApprover.id,
          action: "run_approved",
          beforeState: { status: "submitted", version: 2 },
          afterState: {
            status: "approved",
            version: 3,
            decisionComment: sample.decisionComment,
            approvedBy: acmeApprover.id,
          },
          comment: sample.decisionComment,
          createdAt: sample.approvedAt ?? new Date("2026-11-20T10:00:00Z"),
        },
        {
          payrollRunId: run.id,
          actorId: opsUser.id,
          action: "run_paid",
          beforeState: { status: "approved", version: 3 },
          afterState: {
            status: "paid",
            version: 4,
            paidBy: opsUser.id,
          },
          comment: null,
          createdAt: sample.paidAt ?? new Date("2026-11-25T09:00:00Z"),
        },
      );
    }

    await db.insert(auditLogs).values(auditEntries);
  }

  return {
    countries: SEED_COUNTRIES.length,
    clients: clientDefs.length,
    users: userDefs.length,
    employees: employeeDefs.length,
    runsCreated,
  };
}

if (require.main === module) {
  const { db, pool } = createDb();
  const reset = config.DEMO_RESET_ON_BOOT;
  (reset ? resetDemoData(db) : seedDatabase(db))
    .then((summary) => {
      console.log(reset ? "Demo data reset:" : "Seed complete:", summary);
    })
    .catch((err: unknown) => {
      console.error("Seed failed:", err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await pool.end();
    });
}
