import { getDb } from "../db/connection.js";
import { nowIso } from "./format.js";

export interface AuthUserSummary {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  full_name: string;
  is_superuser: boolean;
  is_staff: boolean;
  is_active: boolean;
  role: "ADMIN" | "NORMAL";
  is_admin: boolean;
  permissions: {
    dashboard: boolean;
    employees: boolean;
    attendance: boolean;
    leave: boolean;
    comp_off: boolean;
    lop: boolean;
    reports: boolean;
    resigned: boolean;
    documents: boolean;
  };
}

export function logAudit(
  actor: AuthUserSummary | { id?: number | null; username?: string } | null | undefined,
  action: string,
  modelName = "",
  objectId: string | number = "",
  summary = ""
): void {
  const db = getDb();
  const userId = actor && "id" in actor && actor.id ? actor.id : null;
  const username = (actor && "username" in actor && actor.username) || "system";
  db.prepare(
    `INSERT INTO hr_auditlog (user_id, username_snapshot, action, model_name, object_id, summary, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(userId, username, action, modelName, String(objectId ?? ""), summary.slice(0, 2000), nowIso());
}

export function logRecordCorrection(
  actor: AuthUserSummary | { id?: number | null; username?: string; full_name?: string } | null | undefined,
  params: {
    moduleName: string;
    recordId: string | number;
    employeeId?: number | null;
    targetDate?: string | null;
    previousValue: string;
    updatedValue: string;
    reason?: string;
  }
): void {
  if (params.previousValue === params.updatedValue) return;
  const db = getDb();
  const userId = actor && "id" in actor && actor.id ? actor.id : null;
  const actorName =
    (actor && "full_name" in actor && actor.full_name) ||
    (actor && "username" in actor && actor.username) ||
    "Admin";
  db.prepare(
    `INSERT INTO hr_recordcorrection (module_name, record_id, employee_id, target_date, previous_value, updated_value, reason, updated_by_id, updated_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.moduleName,
    String(params.recordId ?? ""),
    params.employeeId ?? null,
    params.targetDate || null,
    params.previousValue,
    params.updatedValue,
    String(params.reason || "Updated by HR Administrator").trim(),
    userId,
    actorName,
    nowIso()
  );
}
