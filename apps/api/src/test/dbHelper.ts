import { config } from "../config";
import { createDb, type Database } from "../db";
import { runMigrations } from "../db/migrate";
import { resetDemoData } from "../db/seed";

export async function setupTestDb() {
  await runMigrations(config.TEST_DATABASE_URL);
  return createDb(config.TEST_DATABASE_URL);
}

export async function resetTestDb(db: Database) {
  return resetDemoData(db);
}
