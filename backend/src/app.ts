import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { getOrCreateRecoveryCode } from "./config/env.js";
import { getDb } from "./db/connection.js";
import { runAutomaticDailyBackup } from "./services/backup.js";
import { attachAuth } from "./utils/auth.js";
import attendanceRoutes from "./routes/attendance.js";
import authRoutes from "./routes/auth.js";
import backupRoutes from "./routes/backup.js";
import compOffLopRoutes from "./routes/compOffLop.js";
import dashboardRoutes from "./routes/dashboard.js";
import employeeRoutes from "./routes/employees.js";
import hrAdminRoutes from "./routes/hrAdmin.js";
import importExportRoutes from "./routes/importExport.js";
import leaveRoutes from "./routes/leaves.js";
import reportRoutes from "./routes/reports.js";
import settingsRoutes from "./routes/settings.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");

  app.use(
    cors({
      origin: true,
      credentials: true,
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: "20mb" }));
  app.use(express.urlencoded({ extended: true, limit: "20mb" }));

  // Initialize DB schema & local recovery key once on startup
  getDb();
  getOrCreateRecoveryCode();

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    next();
  });

  app.use(attachAuth);

  // Trigger automatic daily local backup silently once per day on authenticated requests (not in tests)
  app.use((req, _res, next) => {
    if (req.hrUser && process.env.NODE_ENV !== "test") {
      void runAutomaticDailyBackup().catch(() => {});
    }
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, service: "torii-hrms-backend" });
  });

  app.use("/api/auth", authRoutes);
  app.use("/api/dashboard", dashboardRoutes);
  app.use("/api/employees", employeeRoutes);
  app.use("/api/attendance", attendanceRoutes);
  app.use("/api/leaves", leaveRoutes);
  app.use("/api/time-off", compOffLopRoutes);
  app.use("/api/reports", reportRoutes);
  app.use("/api/hr-admin", hrAdminRoutes);
  app.use("/api/import-export", importExportRoutes);
  app.use("/api/backup", backupRoutes);
  app.use("/api/settings", settingsRoutes);

  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error("[Torii Backend Error]", err);
    res.status(err?.status || 500).json({ error: err?.message || "Internal server error" });
  });

  return app;
}
