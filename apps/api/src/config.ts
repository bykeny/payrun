import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config();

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
  JWT_SECRET: z.string().min(1).default("dev-only-change-me-in-production"),
  CORS_ORIGIN: z.string().min(1).default("http://localhost:5173"),
});

export const config = envSchema.parse(process.env);
