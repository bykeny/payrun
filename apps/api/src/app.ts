import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { config } from "./config";
import { db as defaultDb, type Database } from "./db";
import { errorMiddleware, sendError } from "./http/errors";
import { createAdminRouter } from "./routes/admin";
import { createAuthRouter } from "./routes/auth";
import { createDashboardRouter } from "./routes/dashboard";
import { createRunsRouter } from "./routes/runs";

export function createApp(database: Database = defaultDb) {
  const app = express();

  app.use(
    cors({
      origin: config.CORS_ORIGIN,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", service: "payrun-api" });
  });

  app.use("/api/auth", createAuthRouter(database));
  app.use("/api/dashboard", createDashboardRouter(database));
  app.use("/api/runs", createRunsRouter(database));
  app.use("/api", createAdminRouter(database));

  app.use((_req, res) => {
    sendError(res, 404, "NOT_FOUND", "Not found");
  });

  app.use(errorMiddleware);

  return app;
}
