import { sql } from "drizzle-orm";
import { config } from "../config";
import { createDb, type Database } from "../db";
import { runMigrations } from "../db/migrate";
import { seedDatabase } from "../db/seed";

export async function setupTestDb() {
  await runMigrations(config.TEST_DATABASE_URL);
  return createDb(config.TEST_DATABASE_URL);
}

export async function resetTestDb(db: Database) {
  await db.execute(
    sql`TRUNCATE TABLE idempotency_keys, audit_logs, payroll_lines, payroll_runs, employees, users, clients, countries RESTART IDENTITY CASCADE`,
  );
  return seedDatabase(db);
}
