import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { getAppSecret, getDb } from "../db/connection.js";
import { nowIso } from "./format.js";
import type { AuthUserSummary } from "./audit.js";

export const SESSION_COOKIE_NAME = "torii_session";

export function hashPasswordDjangoCompatible(password: string): string {
  const iterations = 870000;
  const salt = crypto.randomBytes(16).toString("base64url").slice(0, 22);
  const derived = crypto.pbkdf2Sync(password, salt, iterations, 32, "sha256").toString("base64");
  return `pbkdf2_sha256$${iterations}$${salt}$${derived}`;
}

export function verifyPasswordDjangoCompatible(password: string, storedHash: string): boolean {
  if (!storedHash || !password) return false;
  const parts = storedHash.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") return false;
  const iterations = Number(parts[1]);
  const salt = parts[2];
  const expectedB64 = parts[3];
  if (!iterations || !salt || !expectedB64) return false;
  const derivedB64 = crypto.pbkdf2Sync(password, salt, iterations, 32, "sha256").toString("base64");
  const a = Buffer.from(derivedB64, "utf-8");
  const b = Buffer.from(expectedB64, "utf-8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

interface SessionPayload {
  uid: number;
  exp: number;
  iat: number;
}

export function signSessionToken(uid: number, timeoutMinutes: number): string {
  const now = Date.now();
  const payload: SessionPayload = {
    uid,
    iat: now,
    exp: now + Math.max(5, timeoutMinutes) * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
  const sig = crypto.createHmac("sha256", getAppSecret()).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined): SessionPayload | null {
  if (!token || !token.includes(".")) return null;
  const [encoded, sig] = token.split(".", 2);
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac("sha256", getAppSecret()).update(encoded).digest("base64url");
  const a = Buffer.from(sig, "utf-8");
  const b = Buffer.from(expectedSig, "utf-8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf-8")) as SessionPayload;
    if (!parsed.uid || !parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function getOrCreateUserSummary(userId: number): AuthUserSummary | null {
  const db = getDb();
  const u = db.prepare("SELECT * FROM auth_user WHERE id = ?").get(userId) as Record<string, any> | undefined;
  if (!u || !u.is_active) return null;
  let p = db.prepare("SELECT * FROM hr_userprofile WHERE user_id = ?").get(userId) as Record<string, any> | undefined;
  if (!p) {
    const role = u.is_superuser ? "ADMIN" : "NORMAL";
    const now = nowIso();
    db.prepare(
      `INSERT INTO hr_userprofile (role, can_view_dashboard, can_view_employees, can_view_attendance, can_view_leave, can_view_comp_off, can_view_lop, can_view_reports, can_view_resigned, can_view_documents, created_at, updated_at, user_id)
       VALUES (?, 1, 1, 1, 1, 1, 1, 1, ?, ?, ?, ?, ?)`
    ).run(role, u.is_superuser ? 1 : 0, u.is_superuser ? 1 : 0, now, now, userId);
    p = db.prepare("SELECT * FROM hr_userprofile WHERE user_id = ?").get(userId) as Record<string, any>;
  }
  const isAdmin = p.role === "ADMIN" || Boolean(u.is_superuser);
  const fullName = `${u.first_name || ""} ${u.last_name || ""}`.trim() || u.email || u.username;
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    first_name: u.first_name || "",
    last_name: u.last_name || "",
    full_name: fullName,
    is_superuser: Boolean(u.is_superuser),
    is_staff: Boolean(u.is_staff),
    is_active: Boolean(u.is_active),
    role: isAdmin ? "ADMIN" : "NORMAL",
    is_admin: isAdmin,
    permissions: {
      dashboard: isAdmin || Boolean(p.can_view_dashboard),
      employees: isAdmin || Boolean(p.can_view_employees),
      attendance: isAdmin || Boolean(p.can_view_attendance),
      leave: isAdmin || Boolean(p.can_view_leave),
      comp_off: isAdmin || Boolean(p.can_view_comp_off),
      lop: isAdmin || Boolean(p.can_view_lop),
      reports: isAdmin || Boolean(p.can_view_reports),
      resigned: isAdmin || Boolean(p.can_view_resigned),
      documents: isAdmin || Boolean(p.can_view_documents),
    },
  };
}

export function getSessionTimeoutMinutes(): number {
  const db = getDb();
  const row = db.prepare("SELECT session_timeout_minutes FROM hr_systemsetting WHERE id = 1").get() as
    | { session_timeout_minutes?: number }
    | undefined;
  return Math.max(5, Number(row?.session_timeout_minutes || 30));
}

export function setSessionCookie(res: Response, userId: number): void {
  const timeoutMin = getSessionTimeoutMinutes();
  const token = signSessionToken(userId, timeoutMin);
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: timeoutMin * 60 * 1000,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
}

declare global {
  namespace Express {
    interface Request {
      hrUser?: AuthUserSummary;
    }
  }
}

export function attachAuth(req: Request, res: Response, next: NextFunction): void {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  const verified = verifySessionToken(token);
  if (verified) {
    const summary = getOrCreateUserSummary(verified.uid);
    if (summary) {
      req.hrUser = summary;
      // Slide idle timeout on authenticated requests
      setSessionCookie(res, summary.id);
    }
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.hrUser) {
    res.status(401).json({ error: "Authentication required." });
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.hrUser) {
    res.status(401).json({ error: "Authentication required." });
    return;
  }
  if (!req.hrUser.is_admin) {
    res.status(403).json({ error: "This action is restricted to HR Administrators only." });
    return;
  }
  next();
}

export type ModulePermKey = keyof AuthUserSummary["permissions"];

export function requireModuleAccess(moduleKey: ModulePermKey) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.hrUser) {
      res.status(401).json({ error: "Authentication required." });
      return;
    }
    if (!req.hrUser.permissions[moduleKey]) {
      res.status(403).json({ error: `You do not have permission to access ${moduleKey}.` });
      return;
    }
    next();
  };
}
