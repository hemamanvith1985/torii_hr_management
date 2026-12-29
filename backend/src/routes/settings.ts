import { Router } from "express";
import { getDb } from "../db/connection.js";
import { createBackup } from "../services/backup.js";
import {
  MODULE_LABELS,
  bulkPermanentDeleteRecycleBinItems,
  bulkRestoreRecycleBinItems,
  checkPermanentDeleteDependencies,
  permanentlyDeleteRecycleBinItem,
  restoreRecycleBinItem,
} from "../services/recycleBin.js";
import { logAudit } from "../utils/audit.js";
import { getOrCreateUserSummary, hashPasswordDjangoCompatible, requireAdmin, verifyPasswordDjangoCompatible } from "../utils/auth.js";
import { nowIso } from "../utils/format.js";

const router = Router();

router.get("/", requireAdmin, (_req, res) => {
  const db = getDb();
  const sys = db.prepare("SELECT * FROM hr_systemsetting WHERE id = 1").get();
  const rawUsers = db.prepare("SELECT id, last_login, is_active, date_joined FROM auth_user ORDER BY email, id").all() as Array<any>;
  const users = rawUsers
    .map((u) => {
      const s = getOrCreateUserSummary(u.id);
      if (!s) {
        const inactive = db.prepare("SELECT * FROM auth_user WHERE id = ?").get(u.id) as any;
        return {
          id: inactive.id,
          username: inactive.username,
          email: inactive.email,
          full_name: `${inactive.first_name || ""} ${inactive.last_name || ""}`.trim() || inactive.email,
          is_active: false,
          role: "NORMAL",
          is_admin: false,
          last_login: inactive.last_login,
          permissions: {},
        };
      }
      return { ...s, last_login: u.last_login };
    });
  const recentLogs = db.prepare("SELECT * FROM hr_auditlog ORDER BY created_at DESC, id DESC LIMIT 60").all();
  res.json({ sys_settings: sys, users, recent_logs: recentLogs });
});

router.put("/system", requireAdmin, (req, res) => {
  const db = getDb();
  const b = req.body || {};
  const weeklyOffDays = Array.isArray(b.weekly_off_days)
    ? b.weekly_off_days.map((d: any) => String(d)).join(",")
    : String(b.weekly_off_days ?? "0").trim() || "0";
  const compOffExpiry = Math.max(0, Number(b.comp_off_expiry_days ?? 90));
  db.prepare(
    `UPDATE hr_systemsetting SET company_name=?, session_timeout_minutes=?, auto_backup_enabled=?, custom_backup_dir=?, weekly_off_days=?, comp_off_expiry_days=?, updated_at=? WHERE id=1`
  ).run(
    String(b.company_name || "Torii Minds LLP").trim(),
    Math.max(5, Number(b.session_timeout_minutes || 30)),
    b.auto_backup_enabled ? 1 : 0,
    String(b.custom_backup_dir || "").trim(),
    weeklyOffDays,
    compOffExpiry,
    nowIso()
  );
  logAudit(req.hrUser, "UPDATE", "SystemSetting", 1, `Updated system settings (weekly offs=${weeklyOffDays}, comp off expiry=${compOffExpiry}d)`);
  res.json({ ok: true });
});

router.post("/users", requireAdmin, (req, res) => {
  const db = getDb();
  const b = req.body || {};
  const email = String(b.email || "").trim().toLowerCase();
  const fullName = String(b.full_name || "").trim();
  const password = String(b.password || "");
  const role = b.role === "ADMIN" ? "ADMIN" : "NORMAL";

  if (!email || email.length < 3) {
    res.status(400).json({ error: "Valid User ID or Email (min 3 characters) is required." });
    return;
  }
  if (!fullName || password.length < 6) {
    res.status(400).json({ error: "Full name and password (min 6 chars) are required." });
    return;
  }
  if (db.prepare("SELECT id FROM auth_user WHERE lower(username) = ? OR lower(email) = ?").get(email, email)) {
    res.status(400).json({ error: "A user with this User ID or email already exists." });
    return;
  }

  const parts = fullName.split(/\s+/, 2);
  const firstName = parts[0] || "";
  const lastName = fullName.slice(firstName.length).trim();
  const now = nowIso();
  const isAdminFlag = role === "ADMIN" ? 1 : 0;

  let newId = 0;
  db.transaction(() => {
    const uRes = db
      .prepare(
        `INSERT INTO auth_user (password, is_superuser, username, first_name, last_name, email, is_staff, is_active, date_joined)
         VALUES (?, 0, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(hashPasswordDjangoCompatible(password), email, firstName, lastName, email, isAdminFlag, now);
    newId = Number(uRes.lastInsertRowid);
    db.prepare(
      `INSERT INTO hr_userprofile (role, can_view_dashboard, can_view_employees, can_view_attendance, can_view_leave, can_view_comp_off, can_view_lop, can_view_reports, can_view_resigned, can_view_documents, created_at, updated_at, user_id)
       VALUES (?, 1, 1, 1, 1, 1, 1, 1, ?, ?, ?, ?, ?)`
    ).run(role, isAdminFlag, isAdminFlag, now, now, newId);
  })();

  logAudit(req.hrUser, "CREATE", "User", newId, `Created ${role} user ${email}`);
  res.status(201).json({ ok: true, id: newId });
});

router.get("/users/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const uId = Number(req.params.id);
  const u = db.prepare("SELECT * FROM auth_user WHERE id = ?").get(uId) as Record<string, any> | undefined;
  if (!u) {
    res.status(404).json({ error: "User not found." });
    return;
  }
  const prof = db.prepare("SELECT * FROM hr_userprofile WHERE user_id = ?").get(uId) as Record<string, any> | undefined;
  res.json({
    user: {
      id: u.id,
      email: u.email,
      username: u.username,
      full_name: `${u.first_name || ""} ${u.last_name || ""}`.trim() || u.email,
      is_active: Boolean(u.is_active),
      role: prof?.role || "NORMAL",
      can_view_dashboard: Boolean(prof?.can_view_dashboard ?? true),
      can_view_employees: Boolean(prof?.can_view_employees ?? true),
      can_view_attendance: Boolean(prof?.can_view_attendance ?? true),
      can_view_leave: Boolean(prof?.can_view_leave ?? true),
      can_view_comp_off: Boolean(prof?.can_view_comp_off ?? true),
      can_view_lop: Boolean(prof?.can_view_lop ?? true),
      can_view_reports: Boolean(prof?.can_view_reports ?? true),
      can_view_resigned: Boolean(prof?.can_view_resigned ?? false),
      can_view_documents: Boolean(prof?.can_view_documents ?? false),
    },
  });
});

router.put("/users/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const uId = Number(req.params.id);
  const u = db.prepare("SELECT * FROM auth_user WHERE id = ?").get(uId) as Record<string, any> | undefined;
  if (!u) {
    res.status(404).json({ error: "User not found." });
    return;
  }
  const b = req.body || {};
  const isActive = b.is_active !== false;
  if (uId === req.hrUser!.id && !isActive) {
    res.status(400).json({ error: "You cannot deactivate your own active Admin account." });
    return;
  }
  const role = b.role === "ADMIN" ? "ADMIN" : "NORMAL";
  const now = nowIso();

  db.transaction(() => {
    db.prepare("UPDATE auth_user SET is_active=?, is_staff=? WHERE id=?").run(isActive ? 1 : 0, role === "ADMIN" ? 1 : 0, uId);
    db.prepare(
      `UPDATE hr_userprofile SET role=?, can_view_dashboard=?, can_view_employees=?, can_view_attendance=?, can_view_leave=?, can_view_comp_off=?, can_view_lop=?, can_view_reports=?, can_view_resigned=?, can_view_documents=?, updated_at=? WHERE user_id=?`
    ).run(
      role,
      b.can_view_dashboard ? 1 : 0,
      b.can_view_employees ? 1 : 0,
      b.can_view_attendance ? 1 : 0,
      b.can_view_leave ? 1 : 0,
      b.can_view_comp_off ? 1 : 0,
      b.can_view_lop ? 1 : 0,
      b.can_view_reports ? 1 : 0,
      b.can_view_resigned ? 1 : 0,
      b.can_view_documents ? 1 : 0,
      now,
      uId
    );
  })();

  logAudit(req.hrUser, "PERMISSION_CHANGE", "UserProfile", uId, `Updated permissions/role (${role}) for ${u.email}`);
  res.json({ ok: true });
});

router.post("/users/:id/reset-password", requireAdmin, (req, res) => {
  const db = getDb();
  const uId = Number(req.params.id);
  const u = db.prepare("SELECT * FROM auth_user WHERE id = ?").get(uId) as Record<string, any> | undefined;
  if (!u) {
    res.status(404).json({ error: "User not found." });
    return;
  }
  const newPw = String(req.body?.new_password || "");
  if (newPw.length < 6) {
    res.status(400).json({ error: "New password must be at least 6 characters long." });
    return;
  }
  db.prepare("UPDATE auth_user SET password = ? WHERE id = ?").run(hashPasswordDjangoCompatible(newPw), uId);
  logAudit(req.hrUser, "PASSWORD_RESET", "User", uId, `Admin reset password for ${u.email || u.username}`);
  res.json({ ok: true, message: `Password updated for ${u.email || u.username}.` });
});

// RECYCLE BIN
router.get("/recycle-bin", requireAdmin, (req, res) => {
  const db = getDb();
  const moduleF = String(req.query.module || "").trim();
  const showHistory = req.query.history === "1";

  const clauses: string[] = [];
  const args: any[] = [];
  if (!showHistory) {
    clauses.push("is_restored = 0 AND is_permanently_deleted = 0");
  }
  if (moduleF) {
    clauses.push("module_key = ?");
    args.push(moduleF);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const items = (
    db.prepare(`SELECT * FROM hr_recyclebinitem ${where} ORDER BY deleted_at DESC, id DESC LIMIT 150`).all(...args) as Array<Record<string, any>>
  ).map((it) => ({
    ...it,
    blockers: !it.is_restored && !it.is_permanently_deleted ? checkPermanentDeleteDependencies(it) : [],
  }));

  res.json({
    items,
    module_choices: Object.entries(MODULE_LABELS).map(([value, label]) => ({ value, label })),
  });
});

router.post("/recycle-bin/bulk-delete", requireAdmin, async (req, res) => {
  const db = getDb();
  const b = req.body || {};
  const adminPassword = String(b.admin_password || "");
  const userRow = db.prepare("SELECT password FROM auth_user WHERE id = ?").get(req.hrUser!.id) as { password?: string } | undefined;
  if (!adminPassword || !userRow?.password || !verifyPasswordDjangoCompatible(adminPassword, userRow.password)) {
    res.status(403).json({ error: "Security check failed: please enter your valid HR Admin password to permanently delete records." });
    return;
  }

  const safety = await createBackup({
    backupType: "Safety",
    actorId: req.hrUser!.id,
    includeDocuments: true,
    notes: "Pre-Recycle-Bin permanent delete automatic safety snapshot",
  });

  const result = bulkPermanentDeleteRecycleBinItems(
    {
      ids: Array.isArray(b.ids) ? b.ids : [],
      deleteAll: Boolean(b.delete_all),
      moduleKey: b.module_key ? String(b.module_key) : undefined,
      forceCascade: b.force !== false,
    },
    req.hrUser
  );
  if (!result.ok) {
    res.status(400).json({ error: result.message });
    return;
  }
  res.json({
    ...result,
    safety_backup: safety.filename,
    message: `${result.message} Safety backup saved: ${safety.filename}`,
  });
});

router.post("/recycle-bin/bulk-restore", requireAdmin, (req, res) => {
  const b = req.body || {};
  const result = bulkRestoreRecycleBinItems(Array.isArray(b.ids) ? b.ids : [], req.hrUser);
  if (!result.ok) {
    res.status(400).json({ error: result.message });
    return;
  }
  res.json(result);
});

router.post("/recycle-bin/:id/restore", requireAdmin, (req, res) => {
  const result = restoreRecycleBinItem(Number(req.params.id), req.hrUser);
  if (!result.ok) {
    res.status(400).json({ error: result.message });
    return;
  }
  res.json(result);
});

router.post("/recycle-bin/:id/permanent-delete", requireAdmin, (req, res) => {
  const result = permanentlyDeleteRecycleBinItem(Number(req.params.id), req.hrUser);
  if (!result.ok) {
    res.status(400).json({ error: result.message });
    return;
  }
  res.json(result);
});

export default router;
