import fs from "node:fs";
import path from "node:path";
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

  if (config.NODE_ENV === "production") {
    app.set("trust proxy", 1);
  }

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

  app.use("/api", (_req, res) => {
    sendError(res, 404, "NOT_FOUND", "Not found");
  });

  if (config.NODE_ENV === "production") {
    const webDist = path.resolve(__dirname, "../../web/dist");
    const indexHtml = path.join(webDist, "index.html");
    if (fs.existsSync(indexHtml)) {
      app.use(express.static(webDist));
      app.get("*", (_req, res) => {
        res.sendFile(indexHtml);
      });
    }
  }

  app.use((_req, res) => {
    sendError(res, 404, "NOT_FOUND", "Not found");
  });

  app.use(errorMiddleware);

  return app;
}
