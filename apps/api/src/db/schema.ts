import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const countries = pgTable("countries", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  currency: text("currency").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const clients = pgTable(
  "clients",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull().unique(),
    countryCode: text("country_code")
      .notNull()
      .references(() => countries.code),
    payDay: smallint("pay_day").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "clients_pay_day_range",
      sql`${t.payDay} >= 1 AND ${t.payDay} <= 28`,
    ),
  ],
);

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: text("email").notNull().unique(),
    name: text("name").notNull(),
    role: text("role").notNull().$type<"admin" | "ops" | "client_approver">(),
    clientId: uuid("client_id").references(() => clients.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "users_role_valid",
      sql`${t.role} IN ('admin', 'ops', 'client_approver')`,
    ),
    check(
      "users_approver_client_scope",
      sql`(${t.role} = 'client_approver' AND ${t.clientId} IS NOT NULL) OR (${t.role} <> 'client_approver' AND ${t.clientId} IS NULL)`,
    ),
  ],
);

export const employees = pgTable(
  "employees",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id),
    name: text("name").notNull(),
    email: text("email").notNull(),
    countryCode: text("country_code")
      .notNull()
      .references(() => countries.code),
    currency: text("currency").notNull(),
    monthlyGrossCents: bigint("monthly_gross_cents", {
      mode: "number",
    }).notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("employees_client_email_unique").on(t.clientId, t.email),
    check("employees_gross_non_negative", sql`${t.monthlyGrossCents} >= 0`),
  ],
);

export const payrollRuns = pgTable(
  "payroll_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id),
    periodMonth: date("period_month", { mode: "string" }).notNull(),
    status: text("status")
      .notNull()
      .default("draft")
      .$type<"draft" | "submitted" | "approved" | "rejected" | "paid">(),
    version: integer("version").notNull().default(1),
    payDate: date("pay_date", { mode: "string" }).notNull(),
    decisionComment: text("decision_comment"),
    approvedBy: uuid("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    paidBy: uuid("paid_by").references(() => users.id),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("payroll_runs_client_period_unique").on(
      t.clientId,
      t.periodMonth,
    ),
    check(
      "payroll_runs_period_first_of_month",
      sql`EXTRACT(DAY FROM ${t.periodMonth}) = 1`,
    ),
    check(
      "payroll_runs_status_valid",
      sql`${t.status} IN ('draft', 'submitted', 'approved', 'rejected', 'paid')`,
    ),
    check("payroll_runs_version_positive", sql`${t.version} >= 1`),
  ],
);

export const payrollLines = pgTable(
  "payroll_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    payrollRunId: uuid("payroll_run_id")
      .notNull()
      .references(() => payrollRuns.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id),
    countryCode: text("country_code")
      .notNull()
      .references(() => countries.code),
    currency: text("currency").notNull(),
    grossCents: bigint("gross_cents", { mode: "number" }).notNull(),
    employerCostCents: bigint("employer_cost_cents", {
      mode: "number",
    }).notNull(),
    notes: text("notes"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("payroll_lines_run_employee_unique").on(
      t.payrollRunId,
      t.employeeId,
    ),
    check("payroll_lines_gross_non_negative", sql`${t.grossCents} >= 0`),
    check(
      "payroll_lines_employer_cost_non_negative",
      sql`${t.employerCostCents} >= 0`,
    ),
  ],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    payrollRunId: uuid("payroll_run_id")
      .notNull()
      .references(() => payrollRuns.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => users.id),
    action: text("action").notNull(),
    beforeState: jsonb("before_state").$type<Record<string, unknown> | null>(),
    afterState: jsonb("after_state").$type<Record<string, unknown> | null>(),
    comment: text("comment"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("audit_logs_run_created_idx").on(t.payrollRunId, t.createdAt)],
);

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    payrollRunId: uuid("payroll_run_id")
      .notNull()
      .references(() => payrollRuns.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    requestHash: text("request_hash").notNull(),
    responseStatus: integer("response_status").notNull(),
    responseBody: jsonb("response_body")
      .$type<Record<string, unknown>>()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({
      columns: [t.payrollRunId, t.key],
      name: "idempotency_keys_run_key_pk",
    }),
  ],
);
