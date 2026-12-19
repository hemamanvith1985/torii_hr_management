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
