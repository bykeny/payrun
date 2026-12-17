import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { config } from "../config";
import { createDb } from "./index";

export async function runMigrations(
  connectionString = config.DATABASE_URL,
): Promise<void> {
  const { db, pool } = createDb(connectionString);
  const migrationsFolder = path.resolve(__dirname, "../../drizzle");

  try {
    await migrate(db, { migrationsFolder });
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  runMigrations()
    .then(() => {
      console.log("Database migrations applied.");
    })
    .catch((err: unknown) => {
      console.error("Migration failed:", err);
      process.exitCode = 1;
    });
}
