import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config();

export const DEFAULT_DEV_JWT_SECRET = "dev-only-change-me-in-production";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgres://payrun:payrun@localhost:5433/payrun"),
  TEST_DATABASE_URL: z
    .string()
    .min(1)
    .default("postgres://payrun:payrun@localhost:5433/payrun_test"),
  JWT_SECRET: z.string().optional(),
  CORS_ORIGIN: z.string().min(1).default("http://localhost:5173"),
  // Public demo only: wipe and reseed the database on every boot, so each
  // (cold) start shows the same clean demo data.
  DEMO_RESET_ON_BOOT: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
});

export interface AppConfig {
  NODE_ENV: "development" | "test" | "production";
  PORT: number;
  DATABASE_URL: string;
  TEST_DATABASE_URL: string;
  JWT_SECRET: string;
  CORS_ORIGIN: string;
  DEMO_RESET_ON_BOOT: boolean;
}

export function parseConfig(env: NodeJS.ProcessEnv): AppConfig {
  const parsed = envSchema.parse(env);
  const rawSecret = parsed.JWT_SECRET?.trim() ?? "";

  if (parsed.NODE_ENV === "production") {
    if (!rawSecret || rawSecret === DEFAULT_DEV_JWT_SECRET) {
      throw new Error(
        "Invalid configuration: JWT_SECRET must be set to a non-default value in production.",
      );
    }
    return { ...parsed, JWT_SECRET: rawSecret };
  }

  return {
    ...parsed,
    JWT_SECRET: rawSecret || DEFAULT_DEV_JWT_SECRET,
  };
}

export const config = parseConfig(process.env);
