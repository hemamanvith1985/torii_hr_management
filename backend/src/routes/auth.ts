import crypto from "node:crypto";
import { Router } from "express";
import { getOrCreateRecoveryCode, rotateRecoveryCode, verifyRecoveryCode } from "../config/env.js";
import { ensureDefaultLeavePolicies } from "../db/schema.js";
import { getDb } from "../db/connection.js";
import { logAudit } from "../utils/audit.js";
import {
  clearSessionCookie,
  getOrCreateUserSummary,
  hashPasswordDjangoCompatible,
  requireAdmin,
  requireAuth,
  setSessionCookie,
  verifyPasswordDjangoCompatible,
} from "../utils/auth.js";
import { nowIso } from "../utils/format.js";

const router = Router();

router.get("/setup-status", (_req, res) => {
  const db = getDb();
  const countRow = db.prepare("SELECT COUNT(*) AS c FROM auth_user").get() as { c: number };
  const sys = db.prepare("SELECT company_name FROM hr_systemsetting WHERE id = 1").get() as { company_name?: string } | undefined;
  res.json({
    needs_setup: countRow.c === 0,
    company_name: sys?.company_name || "Torii Minds LLP",
  });
});

router.post("/setup", (req, res) => {
  const db = getDb();
  const countRow = db.prepare("SELECT COUNT(*) AS c FROM auth_user").get() as { c: number };
  if (countRow.c > 0) {
    res.status(400).json({ error: "Initial setup is already completed. Please sign in." });
    return;
  }

  const email = String(req.body?.email || "").trim().toLowerCase();
  const fullName = String(req.body?.full_name || "").trim();
  const password = String(req.body?.password || "");
  if (!email || !email.includes("@")) {
    res.status(400).json({ error: "Please enter a valid email address." });
    return;
  }
  if (!fullName) {
    res.status(400).json({ error: "Please enter your full name." });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: "Password must be at least 6 characters long." });
    return;
  }

  const parts = fullName.split(/\s+/, 2);
  const firstName = parts[0] || "";
  const lastName = fullName.slice(firstName.length).trim();
  const now = nowIso();
  const pwHash = hashPasswordDjangoCompatible(password);

  let userId = 0;
  db.transaction(() => {
    const uRes = db
      .prepare(
        `INSERT INTO auth_user (password, last_login, is_superuser, username, first_name, last_name, email, is_staff, is_active, date_joined)
         VALUES (?, ?, 1, ?, ?, ?, ?, 1, 1, ?)`
      )
      .run(pwHash, now, email, firstName, lastName, email, now);
    userId = Number(uRes.lastInsertRowid);
    db.prepare(
      `INSERT INTO hr_userprofile (role, can_view_dashboard, can_view_employees, can_view_attendance, can_view_leave, can_view_comp_off, can_view_lop, can_view_reports, can_view_resigned, can_view_documents, created_at, updated_at, user_id)
       VALUES ('ADMIN', 1, 1, 1, 1, 1, 1, 1, 1, 1, ?, ?, ?)`
    ).run(now, now, userId);
    ensureDefaultLeavePolicies(db);
  })();

  const user = getOrCreateUserSummary(userId)!;
  setSessionCookie(res, userId);
  logAudit(user, "CREATE", "User", userId, "Initial HR Administrator account created");
  res.json({ user });
});

router.post("/login", (req, res) => {
  const db = getDb();
  const email = String(req.body?.email ?? req.body?.username ?? req.body?.user_id ?? "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!email || !password) {
    res.status(400).json({ error: "User ID / Email and password are required." });
    return;
  }

  const userRow =
    (db.prepare("SELECT * FROM auth_user WHERE lower(email) = ? LIMIT 1").get(email) as Record<string, any> | undefined) ||
    (db.prepare("SELECT * FROM auth_user WHERE lower(username) = ? LIMIT 1").get(email) as Record<string, any> | undefined);

  if (!userRow || !userRow.is_active || !verifyPasswordDjangoCompatible(password, userRow.password)) {
    res.status(401).json({ error: "Invalid User ID / Email or password, or account is inactive." });
    return;
  }

  db.prepare("UPDATE auth_user SET last_login = ? WHERE id = ?").run(nowIso(), userRow.id);
  ensureDefaultLeavePolicies(db);
  const user = getOrCreateUserSummary(userRow.id)!;
  setSessionCookie(res, user.id);
  logAudit(user, "LOGIN", "User", user.id, "User signed in");
  res.json({ user });
});

router.post("/logout", (req, res) => {
  if (req.hrUser) {
    logAudit(req.hrUser, "LOGOUT", "User", req.hrUser.id, "User signed out");
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

router.get("/me", (req, res) => {
  const db = getDb();
  const countRow = db.prepare("SELECT COUNT(*) AS c FROM auth_user").get() as { c: number };
  const sys = db.prepare("SELECT * FROM hr_systemsetting WHERE id = 1").get() as Record<string, any> | undefined;
  const recycleCount = (
    db.prepare("SELECT COUNT(*) AS c FROM hr_recyclebinitem WHERE is_restored = 0 AND is_permanently_deleted = 0").get() as { c: number }
  ).c;

  res.json({
    needs_setup: countRow.c === 0,
    user: req.hrUser || null,
    company_name: sys?.company_name || "Torii Minds LLP",
    recycle_bin_count: recycleCount,
  });
});

router.post("/change-password", requireAuth, (req, res) => {
  const db = getDb();
  const currentPw = String(req.body?.current_password || "");
  const newPw = String(req.body?.new_password || "");
  const confirmPw = String(req.body?.confirm_password || "");

  const userRow = db.prepare("SELECT * FROM auth_user WHERE id = ?").get(req.hrUser!.id) as Record<string, any>;
  if (!verifyPasswordDjangoCompatible(currentPw, userRow.password)) {
    res.status(400).json({ error: "Current password is incorrect." });
    return;
  }
  if (newPw.length < 6) {
    res.status(400).json({ error: "New password must be at least 6 characters long." });
    return;
  }
  if (newPw !== confirmPw) {
    res.status(400).json({ error: "New passwords do not match." });
    return;
  }

  db.prepare("UPDATE auth_user SET password = ? WHERE id = ?").run(hashPasswordDjangoCompatible(newPw), req.hrUser!.id);
  setSessionCookie(res, req.hrUser!.id);
  logAudit(req.hrUser, "PASSWORD_CHANGE", "User", req.hrUser!.id, "User changed own password");
  res.json({ ok: true, message: "Your password has been updated." });
});

function generateReadablePassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const symbols = "@#$%!";
  const all = upper + lower + digits + symbols;
  const pick = (pool: string) => pool[crypto.randomInt(0, pool.length)];
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < 12) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

router.post("/forgot-password", (req, res) => {
  const db = getDb();
  const identifier = String(req.body?.email ?? req.body?.username ?? req.body?.user_id ?? "").trim().toLowerCase();
  const recoveryCode = String(req.body?.recovery_code || "").trim();
  const generateFlag = Boolean(req.body?.generate_password);
  const newPwRaw = String(req.body?.new_password || "");
  const confirmPw = String(req.body?.confirm_password || "");

  if (!identifier) {
    res.status(400).json({ error: "Please enter your User ID or Email Address." });
    return;
  }
  if (!recoveryCode || !verifyRecoveryCode(recoveryCode)) {
    res.status(403).json({
      error: "Invalid Local Recovery Code. Check %LOCALAPPDATA%\\ToriiHRMS\\RECOVERY_CODE.txt or double-click Show Recovery Code.bat.",
    });
    return;
  }

  const userRow =
    (db.prepare("SELECT * FROM auth_user WHERE lower(email) = ? LIMIT 1").get(identifier) as Record<string, any> | undefined) ||
    (db.prepare("SELECT * FROM auth_user WHERE lower(username) = ? LIMIT 1").get(identifier) as Record<string, any> | undefined);

  if (!userRow || !userRow.is_active) {
    res.status(404).json({ error: "No active account found for that User ID or Email Address." });
    return;
  }

  let finalPassword = newPwRaw;
  let generatedPassword: string | null = null;
  if (generateFlag && !finalPassword) {
    generatedPassword = generateReadablePassword();
    finalPassword = generatedPassword;
  } else {
    if (finalPassword.length < 6) {
      res.status(400).json({ error: "New password must be at least 6 characters long." });
      return;
    }
    if (confirmPw && finalPassword !== confirmPw) {
      res.status(400).json({ error: "New password and Confirm password do not match." });
      return;
    }
  }

  db.prepare("UPDATE auth_user SET password = ? WHERE id = ?").run(hashPasswordDjangoCompatible(finalPassword), userRow.id);
  const summary = getOrCreateUserSummary(userRow.id);
  logAudit(summary, "PASSWORD_RESET", "User", userRow.id, `Password regenerated/reset via Local Recovery Code for ${userRow.email || userRow.username}`);

  res.json({
    ok: true,
    username: userRow.email || userRow.username,
    generated_password: generatedPassword,
    message: "Password updated successfully. You can now sign in with your new password.",
  });
});

router.get("/recovery-code", requireAdmin, (_req, res) => {
  res.json({ code: getOrCreateRecoveryCode(), file_name: "RECOVERY_CODE.txt" });
});

router.post("/recovery-code/rotate", requireAdmin, (req, res) => {
  const code = rotateRecoveryCode();
  logAudit(req.hrUser, "UPDATE", "SystemSetting", 1, "Rotated Local Password Recovery Code");
  res.json({ ok: true, code });
});

export default router;
