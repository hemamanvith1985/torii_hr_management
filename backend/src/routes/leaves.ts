import { Router } from "express";
import { getDb } from "../db/connection.js";
import { ensureDefaultLeavePolicies } from "../db/schema.js";
import {
  applyYearEndCarryForward,
  checkLeaveShortfall,
  getCompletedServiceInfo,
  getEmployeeLeaveBalance,
  getEmployeeMonthlyLedger,
  previewAutomaticClCredits,
  syncAutomaticClCredits,
  syncLeaveApplicationLopSideEffects,
} from "../services/leaveEngine.js";
import { refreshSavedMonthlyStatementIfAny } from "../services/monthlyStatement.js";
import {
  getModuleRecycleItems,
  softDeleteEmployeeYearLeave,
  softDeleteLeaveApplication,
  softDeleteLeaveCredit,
  softDeleteLeavePolicy,
} from "../services/recycleBin.js";
import { logAudit, logRecordCorrection } from "../utils/audit.js";
import { requireAdmin, requireModuleAccess } from "../utils/auth.js";
import { activeEmployeeCondition, resolveEmployeeOrderClause } from "../utils/employeeSort.js";
import { MONTH_NAMES, nowIso, round2, todayIso } from "../utils/format.js";

const router = Router();

function parseTimeToMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

router.get("/", requireModuleAccess("leave"), (req, res) => {
  const db = getDb();
  ensureDefaultLeavePolicies(db);
  const sys = db.prepare("SELECT * FROM hr_systemsetting WHERE id = 1").get() as Record<string, any>;
  const today = todayIso();
  if (sys?.cl_auto_credit_enabled) {
    syncAutomaticClCredits(today, req.hrUser?.id ?? null, req.hrUser?.username);
  }

  const year = Number(req.query.year || today.slice(0, 4));
  const monthParam = String(req.query.month || "").trim();
  const selectedMonth = monthParam && /^\d+$/.test(monthParam) ? Number(monthParam) : null;
  const empFilter = String(req.query.employee || "").trim();
  const typeFilter = String(req.query.leave_type || "").trim();

  let empSql = `SELECT * FROM hr_employee WHERE ${activeEmployeeCondition()}`;
  const empArgs: any[] = [];
  if (empFilter) {
    empSql += " AND (full_name LIKE ? OR employee_id LIKE ?)";
    empArgs.push(`%${empFilter}%`, `%${empFilter}%`);
  }
  empSql += ` ${resolveEmployeeOrderClause()}`;
  const emps = db.prepare(empSql).all(...empArgs) as Array<Record<string, any>>;

  const balanceRows = emps.map((emp) => {
    const cl = getEmployeeLeaveBalance(emp.id, "CL", year);
    const svc = getCompletedServiceInfo(emp.date_of_joining, today, sys?.cl_first_month_rule || "after_first_month");
    return {
      employee_pk: emp.id,
      employee_id: emp.employee_id,
      full_name: emp.full_name,
      date_of_joining: emp.date_of_joining,
      cl_opening: cl.opening,
      cl_credited: cl.credited,
      cl_total_credited: round2(cl.opening + cl.credited),
      cl_utilised: cl.utilised,
      cl_balance: cl.balance,
      credit_method: svc.credit_method,
      next_cl_credit_date: svc.next_cl_credit_date || null,
    };
  });

  const appClauses = ["CAST(substr(l.from_date,1,4) AS INTEGER) = ?"];
  const appArgs: any[] = [year];
  if (selectedMonth && selectedMonth >= 1 && selectedMonth <= 12) {
    appClauses.push("CAST(substr(l.from_date,6,2) AS INTEGER) = ?");
    appArgs.push(selectedMonth);
  }
  if (empFilter) {
    appClauses.push("(e.full_name LIKE ? OR e.employee_id LIKE ?)");
    appArgs.push(`%${empFilter}%`, `%${empFilter}%`);
  }
  if (typeFilter) {
    appClauses.push("l.leave_type = ?");
    appArgs.push(typeFilter);
  }

  const applications = db
    .prepare(
      `SELECT l.*, e.employee_id AS emp_code, e.full_name AS employee_name
       FROM hr_leaveapplication l JOIN hr_employee e ON e.id = l.employee_id
       WHERE ${activeEmployeeCondition("e")} AND ${appClauses.join(" AND ")}
       ORDER BY l.from_date DESC, l.id DESC LIMIT 200`
    )
    .all(...appArgs);

  const clPolicy = db.prepare("SELECT * FROM hr_leavepolicy WHERE code = 'CL'").get();

  const permClauses = ["p.is_deleted = 0", "CAST(substr(p.permission_date,1,4) AS INTEGER) = ?"];
  const permArgs: any[] = [year];
  if (selectedMonth && selectedMonth >= 1 && selectedMonth <= 12) {
    permClauses.push("CAST(substr(p.permission_date,6,2) AS INTEGER) = ?");
    permArgs.push(selectedMonth);
  }
  if (empFilter) {
    permClauses.push("(e.full_name LIKE ? OR e.employee_id LIKE ?)");
    permArgs.push(`%${empFilter}%`, `%${empFilter}%`);
  }
  const permissions = db
    .prepare(
      `SELECT p.*, e.employee_id AS emp_code, e.full_name AS employee_name
       FROM hr_hourlypermission p JOIN hr_employee e ON e.id = p.employee_id
       WHERE ${activeEmployeeCondition("e")} AND ${permClauses.join(" AND ")}
       ORDER BY p.permission_date DESC, p.from_time DESC LIMIT 200`
    )
    .all(...permArgs) as Array<Record<string, any>>;

  const permSummaryMap = new Map<number, { employee_pk: number; employee_id: string; employee_name: string; count: number; total_minutes: number }>();
  for (const p of permissions) {
    const cur = permSummaryMap.get(p.employee_id) || {
      employee_pk: p.employee_id,
      employee_id: p.emp_code,
      employee_name: p.employee_name,
      count: 0,
      total_minutes: 0,
    };
    cur.count += 1;
    cur.total_minutes += Number(p.duration_minutes || 0);
    permSummaryMap.set(p.employee_id, cur);
  }
  const permissionSummaries = [...permSummaryMap.values()].map((s) => ({
    ...s,
    total_hours: round2(s.total_minutes / 60),
  }));

  const corrections = db
    .prepare(
      `SELECT c.*, e.employee_id AS emp_code, e.full_name AS employee_name
       FROM hr_recordcorrection c LEFT JOIN hr_employee e ON e.id = c.employee_id
       WHERE (c.employee_id IS NULL OR ${activeEmployeeCondition("e")})
       ORDER BY c.created_at DESC, c.id DESC LIMIT 60`
    )
    .all();

  res.json({
    selected_year: year,
    selected_month: selectedMonth,
    today,
    sys_settings: sys,
    cl_policy: clPolicy,
    balance_rows: balanceRows,
    applications,
    permissions,
    permission_summaries: permissionSummaries,
    corrections,
    all_employees: db
      .prepare(`SELECT id, employee_id, full_name, date_of_joining FROM hr_employee WHERE ${activeEmployeeCondition()} ${resolveEmployeeOrderClause()}`)
      .all(),
    deleted_items: getModuleRecycleItems("leave"),
  });
});

router.post("/apply", requireAdmin, (req, res) => {
  const db = getDb();
  const b = req.body || {};
  const empId = Number(b.employee_pk || b.employee);
  const leaveType = String(b.leave_type || "CL").trim();
  const fromDate = String(b.from_date || b.leave_date || todayIso()).slice(0, 10);
  const toDate = String(b.to_date || fromDate).slice(0, 10);
  const dayUnit = b.day_unit === "Half Day" ? "Half Day" : "Full Day";
  const computedDays = dayUnit === "Half Day" ? 0.5 : Math.max(1, Math.round((new Date(toDate).getTime() - new Date(fromDate).getTime()) / 86400000) + 1);
  const days = Number(b.number_of_days || computedDays) || 1;
  const approvalStatus = String(b.approval_status || "Approved");
  const hrConfirmedLop = Boolean(b.hr_confirmed_lop);
  const allowNegative = Boolean(b.allow_negative_override);
  const yr = Number(fromDate.slice(0, 4)) || Number(todayIso().slice(0, 4));

  if (!empId) {
    res.status(400).json({ error: "Please select an employee." });
    return;
  }

  const check = checkLeaveShortfall(empId, leaveType, days, yr);
  if (check.insufficient && approvalStatus === "Approved" && !hrConfirmedLop && !allowNegative) {
    res.status(409).json({
      shortfall_warning: {
        employee_pk: empId,
        leave_type: leaveType,
        requested: days,
        balance: check.balance,
        shortfall: check.shortfall,
      },
      error: `Insufficient ${leaveType} balance (${check.balance} available, ${days} requested). Confirm LOP conversion or override.`,
    });
    return;
  }

  const now = nowIso();
  const lopConv = check.insufficient && hrConfirmedLop && approvalStatus === "Approved" ? check.shortfall : 0;
  let newId = 0;
  db.transaction(() => {
    const ins = db
      .prepare(
        `INSERT INTO hr_leaveapplication (employee_id, leave_type, from_date, to_date, day_unit, number_of_days, reason, approval_status, lop_converted_days, hr_confirmed_lop, remarks, source, entry_date, created_by_id, approved_by_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Manual', ?, ?, ?, ?, ?)`
      )
      .run(
        empId,
        leaveType,
        fromDate,
        toDate,
        dayUnit,
        days,
        String(b.reason || ""),
        approvalStatus,
        lopConv,
        hrConfirmedLop ? 1 : 0,
        String(b.remarks || ""),
        String(b.entry_date || fromDate).slice(0, 10),
        req.hrUser!.id,
        approvalStatus === "Approved" ? req.hrUser!.id : null,
        now,
        now
      );
    newId = Number(ins.lastInsertRowid);
    syncLeaveApplicationLopSideEffects(newId, req.hrUser!.id);
  })();

  refreshSavedMonthlyStatementIfAny(yr, Number(fromDate.slice(5, 7)));
  logAudit(req.hrUser, "CREATE", "LeaveApplication", newId, `Recorded ${days}d ${leaveType} (${approvalStatus}) for emp #${empId}`);
  res.status(201).json({ ok: true, id: newId });
});

router.put("/application/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const appId = Number(req.params.id);
  const existing = db.prepare("SELECT * FROM hr_leaveapplication WHERE id = ?").get(appId) as Record<string, any> | undefined;
  if (!existing) {
    res.status(404).json({ error: "Leave entry not found." });
    return;
  }
  const b = req.body || {};
  const leaveType = String(b.leave_type || existing.leave_type);
  const fromDate = String(b.from_date || existing.from_date).slice(0, 10);
  const toDate = String(b.to_date || b.from_date || existing.to_date).slice(0, 10);
  const dayUnit = b.day_unit || existing.day_unit;
  const days = Number(b.number_of_days ?? existing.number_of_days);
  const status = String(b.approval_status || existing.approval_status);
  const lopConv = status !== "Approved" ? 0 : Number(b.lop_converted_days ?? existing.lop_converted_days ?? 0);

  db.prepare(
    `UPDATE hr_leaveapplication SET leave_type=?, from_date=?, to_date=?, day_unit=?, number_of_days=?, reason=?, approval_status=?, lop_converted_days=?, remarks=?, updated_at=? WHERE id=?`
  ).run(leaveType, fromDate, toDate, dayUnit, days, String(b.reason ?? existing.reason), status, lopConv, String(b.remarks ?? existing.remarks), nowIso(), appId);

  syncLeaveApplicationLopSideEffects(appId, req.hrUser!.id);
  refreshSavedMonthlyStatementIfAny(Number(fromDate.slice(0, 4)), Number(fromDate.slice(5, 7)));
  logRecordCorrection(req.hrUser, {
    moduleName: "Leave Records",
    recordId: appId,
    employeeId: existing.employee_id,
    targetDate: fromDate,
    previousValue: `${existing.leave_type} ${existing.number_of_days}d (${existing.approval_status})`,
    updatedValue: `${leaveType} ${days}d (${status})`,
    reason: String(b.correction_reason || b.remarks || "Leave record updated"),
  });
  logAudit(req.hrUser, "UPDATE", "LeaveApplication", appId, `Edited leave #${appId} (${leaveType}, ${days}d, ${status})`);
  res.json({ ok: true });
});

// HOURLY PERMISSION LEAVE
router.get("/permissions", requireModuleAccess("leave"), (req, res) => {
  const db = getDb();
  const year = Number(req.query.year || todayIso().slice(0, 4));
  const monthParam = String(req.query.month || "").trim();
  const monthInt = monthParam && /^\d+$/.test(monthParam) ? Number(monthParam) : null;
  const clauses = ["p.is_deleted = 0", "e.is_deleted = 0", "CAST(substr(p.permission_date,1,4) AS INTEGER) = ?"];
  const args: any[] = [year];
  if (monthInt) {
    clauses.push("CAST(substr(p.permission_date,6,2) AS INTEGER) = ?");
    args.push(monthInt);
  }
  const permissions = db
    .prepare(
      `SELECT p.*, e.employee_id AS emp_code, e.full_name AS employee_name
       FROM hr_hourlypermission p JOIN hr_employee e ON e.id = p.employee_id
       WHERE ${clauses.join(" AND ")} ORDER BY p.permission_date DESC, p.from_time DESC`
    )
    .all(...args);
  res.json({ permissions });
});

router.post("/permissions", requireAdmin, (req, res) => {
  const db = getDb();
  const b = req.body || {};
  const empId = Number(b.employee_pk || b.employee_id);
  const permDate = String(b.permission_date || todayIso()).slice(0, 10);
  const permType = String(b.permission_type || "Personal Permission").trim();
  const fromTime = String(b.from_time || "").trim();
  const toTime = String(b.to_time || "").trim();
  if (!empId || !permDate || !fromTime || !toTime) {
    res.status(400).json({ error: "Employee, Permission Date, From Time, and To Time are required." });
    return;
  }
  const fMin = parseTimeToMinutes(fromTime);
  const tMin = parseTimeToMinutes(toTime);
  if (fMin === null || tMin === null || tMin <= fMin) {
    res.status(400).json({ error: "To Time must be later than From Time (HH:MM)." });
    return;
  }
  const overlap = db
    .prepare(
      `SELECT id, from_time, to_time FROM hr_hourlypermission
       WHERE employee_id = ? AND permission_date = ? AND is_deleted = 0
         AND from_time < ? AND to_time > ? LIMIT 1`
    )
    .get(empId, permDate, toTime, fromTime) as { id: number; from_time: string; to_time: string } | undefined;
  if (overlap) {
    res.status(400).json({ error: `Overlapping permission already exists on ${permDate} (${overlap.from_time} - ${overlap.to_time}).` });
    return;
  }
  const durationMinutes = Number(b.duration_minutes) > 0 ? Number(b.duration_minutes) : tMin - fMin;
  const now = nowIso();
  const ins = db
    .prepare(
      `INSERT INTO hr_hourlypermission (employee_id, permission_date, permission_type, from_time, to_time, duration_minutes, reason, remarks, is_deleted, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
    )
    .run(empId, permDate, permType, fromTime, toTime, durationMinutes, String(b.reason || ""), String(b.remarks || ""), req.hrUser!.id, now, now);
  const newId = Number(ins.lastInsertRowid);
  logAudit(req.hrUser, "CREATE", "HourlyPermission", newId, `Recorded ${durationMinutes}m ${permType} on ${permDate} for emp #${empId}`);
  res.status(201).json({ ok: true, id: newId, duration_minutes: durationMinutes });
});

router.put("/permissions/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const permId = Number(req.params.id);
  const ex = db.prepare("SELECT * FROM hr_hourlypermission WHERE id = ? AND is_deleted = 0").get(permId) as Record<string, any> | undefined;
  if (!ex) {
    res.status(404).json({ error: "Permission record not found." });
    return;
  }
  const b = req.body || {};
  const permDate = String(b.permission_date || ex.permission_date).slice(0, 10);
  const permType = String(b.permission_type || ex.permission_type).trim();
  const fromTime = String(b.from_time || ex.from_time).trim();
  const toTime = String(b.to_time || ex.to_time).trim();
  const fMin = parseTimeToMinutes(fromTime);
  const tMin = parseTimeToMinutes(toTime);
  if (fMin === null || tMin === null || tMin <= fMin) {
    res.status(400).json({ error: "To Time must be later than From Time (HH:MM)." });
    return;
  }
  const overlap = db
    .prepare(
      `SELECT id FROM hr_hourlypermission
       WHERE employee_id = ? AND permission_date = ? AND is_deleted = 0 AND id != ?
         AND from_time < ? AND to_time > ? LIMIT 1`
    )
    .get(ex.employee_id, permDate, permId, toTime, fromTime);
  if (overlap) {
    res.status(400).json({ error: `Overlapping hourly permission exists on ${permDate}.` });
    return;
  }
  const durationMinutes = Number(b.duration_minutes) > 0 && (fromTime === ex.from_time && toTime === ex.to_time) ? Number(b.duration_minutes) : tMin - fMin;
  db.prepare(
    `UPDATE hr_hourlypermission SET permission_date=?, permission_type=?, from_time=?, to_time=?, duration_minutes=?, reason=?, remarks=?, updated_at=? WHERE id=?`
  ).run(permDate, permType, fromTime, toTime, durationMinutes, String(b.reason ?? ex.reason), String(b.remarks ?? ex.remarks), nowIso(), permId);

  logRecordCorrection(req.hrUser, {
    moduleName: "Hourly Permission",
    recordId: permId,
    employeeId: ex.employee_id,
    targetDate: permDate,
    previousValue: `${ex.permission_type} ${ex.from_time}-${ex.to_time} (${ex.duration_minutes}m)`,
    updatedValue: `${permType} ${fromTime}-${toTime} (${durationMinutes}m)`,
    reason: String(b.correction_reason || b.remarks || "Hourly permission updated"),
  });
  logAudit(req.hrUser, "UPDATE", "HourlyPermission", permId, `Updated permission #${permId}`);
  res.json({ ok: true });
});

router.delete("/permissions/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const permId = Number(req.params.id);
  const ex = db.prepare("SELECT * FROM hr_hourlypermission WHERE id = ? AND is_deleted = 0").get(permId) as Record<string, any> | undefined;
  if (!ex) {
    res.status(404).json({ error: "Permission record not found." });
    return;
  }
  db.prepare("UPDATE hr_hourlypermission SET is_deleted = 1, deleted_at = ?, updated_at = ? WHERE id = ?").run(nowIso(), nowIso(), permId);
  logAudit(req.hrUser, "DELETE", "HourlyPermission", permId, `Deleted hourly permission #${permId} (${ex.permission_date})`);
  res.json({ ok: true });
});

router.get("/corrections", requireModuleAccess("leave"), (_req, res) => {
  const db = getDb();
  const corrections = db
    .prepare(
      `SELECT c.*, e.employee_id AS emp_code, e.full_name AS employee_name
       FROM hr_recordcorrection c LEFT JOIN hr_employee e ON e.id = c.employee_id
       ORDER BY c.created_at DESC, c.id DESC LIMIT 100`
    )
    .all();
  res.json({ corrections });
});

router.delete("/application/:id", requireAdmin, (req, res) => {
  try {
    const binId = softDeleteLeaveApplication(Number(req.params.id), req.hrUser);
    res.json({ ok: true, recycle_bin_id: binId });
  } catch (err: any) {
    res.status(404).json({ error: err?.message || "Leave entry not found." });
  }
});

router.get("/employee/:id", requireModuleAccess("leave"), (req, res) => {
  const db = getDb();
  const empId = Number(req.params.id);
  const emp = db.prepare("SELECT * FROM hr_employee WHERE id = ? AND is_deleted = 0").get(empId) as Record<string, any> | undefined;
  if (!emp) {
    res.status(404).json({ error: "Employee not found." });
    return;
  }
  const sys = db.prepare("SELECT * FROM hr_systemsetting WHERE id = 1").get() as Record<string, any>;
  const today = todayIso();
  const year = Number(req.query.year || today.slice(0, 4));
  const openings: Record<string, number> = {};
  (db.prepare("SELECT leave_type, opening_balance FROM hr_leaveopeningbalance WHERE employee_id = ? AND year = ?").all(empId, year) as Array<any>).forEach(
    (o) => {
      openings[o.leave_type] = o.opening_balance;
    }
  );
  const credits = db.prepare("SELECT * FROM hr_leavecredit WHERE employee_id = ? AND year = ? ORDER BY month DESC, credit_date DESC").all(empId, year);
  const applications = db
    .prepare("SELECT * FROM hr_leaveapplication WHERE employee_id = ? AND CAST(substr(from_date,1,4) AS INTEGER) = ? ORDER BY from_date DESC")
    .all(empId, year);
  const lopRecords = db.prepare("SELECT * FROM hr_loprecord WHERE employee_id = ? AND year = ? ORDER BY date DESC").all(empId, year);
  const clLedger = getEmployeeMonthlyLedger(empId, "CL", year).map((r) => ({ ...r, month_name: MONTH_NAMES[r.month - 1] }));

  res.json({
    employee: emp,
    selected_year: year,
    service: getCompletedServiceInfo(emp.date_of_joining, today, sys?.cl_first_month_rule || "after_first_month"),
    cl_ledger: clLedger,
    openings,
    credits,
    applications,
    lop_records: lopRecords,
    balances: {
      CL: getEmployeeLeaveBalance(empId, "CL", year),
      EL: getEmployeeLeaveBalance(empId, "EL", year),
      "Comp Off": getEmployeeLeaveBalance(empId, "Comp Off", year),
      PL: getEmployeeLeaveBalance(empId, "PL", year),
    },
  });
});

router.post("/employee/:id/openings", requireAdmin, (req, res) => {
  const db = getDb();
  const empId = Number(req.params.id);
  const year = Number(req.body?.year || todayIso().slice(0, 4));
  const openings = req.body?.openings || {};
  const now = nowIso();
  db.transaction(() => {
    for (const code of ["CL", "EL", "PL", "RH", "SCL"]) {
      if (openings[code] !== undefined && openings[code] !== "") {
        db.prepare(
          `INSERT INTO hr_leaveopeningbalance (employee_id, leave_type, year, opening_balance, notes, updated_at)
           VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(employee_id, leave_type, year) DO UPDATE SET opening_balance = excluded.opening_balance, notes = excluded.notes, updated_at = excluded.updated_at`
        ).run(empId, code, year, Number(openings[code]), `Edited for ${year}`, now);
      }
    }
  })();
  refreshSavedMonthlyStatementIfAny(year, 1);
  logAudit(req.hrUser, "UPDATE", "LeaveOpeningBalance", empId, `Updated ${year} opening balances for emp #${empId}`);
  res.json({ ok: true });
});

router.post("/credit", requireAdmin, (req, res) => {
  const db = getDb();
  const b = req.body || {};
  const empId = Number(b.employee_pk || b.employee);
  const leaveType = String(b.leave_type || "CL");
  const year = Number(b.year || todayIso().slice(0, 4));
  const month = Number(b.month || todayIso().slice(5, 7));
  const credits = Number(b.credits || 0);
  const creditDate = String(b.credit_date || todayIso()).slice(0, 10);
  const info = db
    .prepare(
      `INSERT INTO hr_leavecredit (employee_id, leave_type, year, month, credit_date, credits, source, remarks, created_by_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'Manual', ?, ?, ?)`
    )
    .run(empId, leaveType, year, month, creditDate, credits, String(b.remarks || ""), req.hrUser!.id, nowIso());
  refreshSavedMonthlyStatementIfAny(year, month);
  logAudit(req.hrUser, "CREATE", "LeaveCredit", Number(info.lastInsertRowid), `Credited ${credits} ${leaveType} (${month}/${year})`);
  res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
});

router.delete("/credit/:id", requireAdmin, (req, res) => {
  try {
    const binId = softDeleteLeaveCredit(Number(req.params.id), req.hrUser);
    res.json({ ok: true, recycle_bin_id: binId });
  } catch (err: any) {
    res.status(404).json({ error: err?.message || "Credit not found." });
  }
});

router.post("/employee/:id/clear", requireAdmin, (req, res) => {
  const empId = Number(req.params.id);
  const year = Number(req.body?.year || todayIso().slice(0, 4));
  const modKey = req.body?.next === "annual" ? "annual_reports" : "leave";
  const binId = softDeleteEmployeeYearLeave(empId, year, modKey, req.hrUser);
  res.json({ ok: true, recycle_bin_id: binId });
});

// Leave Policies & Auto CL Configuration (Settings -> Leave Configuration)
router.get("/configuration", requireAdmin, (_req, res) => {
  const db = getDb();
  ensureDefaultLeavePolicies(db);
  const sys = db.prepare("SELECT * FROM hr_systemsetting WHERE id = 1").get();
  const policies = db.prepare("SELECT * FROM hr_leavepolicy ORDER BY id").all();
  const clPreview = previewAutomaticClCredits(todayIso());
  res.json({
    sys_settings: sys,
    policies,
    cl_preview: clPreview,
    deleted_policies: getModuleRecycleItems("leave_policy"),
  });
});

router.post("/policies", requireAdmin, (req, res) => {
  const db = getDb();
  const b = req.body || {};
  const code = String(b.code || "").trim();
  const name = String(b.name || "").trim();
  if (!code || !name) {
    res.status(400).json({ error: "Policy code and name are required." });
    return;
  }
  if (db.prepare("SELECT id FROM hr_leavepolicy WHERE code = ?").get(code)) {
    res.status(400).json({ error: `Leave policy '${code}' already exists.` });
    return;
  }
  const ins = db
    .prepare(
      `INSERT INTO hr_leavepolicy (code, name, annual_credit, monthly_credit, allow_carry_forward, max_carry_forward, expiry_days, allow_half_day, requires_balance_check, is_active, description, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      code, name, Number(b.annual_credit || 0), Number(b.monthly_credit || 0),
      b.allow_carry_forward ? 1 : 0, Number(b.max_carry_forward || 0),
      b.expiry_days ? Number(b.expiry_days) : null,
      b.allow_half_day !== false ? 1 : 0, b.requires_balance_check !== false ? 1 : 0,
      b.is_active !== false ? 1 : 0, String(b.description || ""), nowIso()
    );
  logAudit(req.hrUser, "CREATE", "LeavePolicy", code, `Created leave policy ${code}`);
  res.status(201).json({ ok: true, id: Number(ins.lastInsertRowid) });
});

router.put("/policies/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const polId = Number(req.params.id);
  const existing = db.prepare("SELECT * FROM hr_leavepolicy WHERE id = ?").get(polId) as Record<string, any> | undefined;
  if (!existing) {
    res.status(404).json({ error: "Leave policy not found." });
    return;
  }
  const b = req.body || {};
  db.prepare(
    `UPDATE hr_leavepolicy SET name=?, annual_credit=?, monthly_credit=?, allow_carry_forward=?, max_carry_forward=?, expiry_days=?, allow_half_day=?, requires_balance_check=?, is_active=?, description=?, updated_at=? WHERE id=?`
  ).run(
    String(b.name || existing.name),
    Number(b.annual_credit ?? existing.annual_credit),
    Number(b.monthly_credit ?? existing.monthly_credit),
    b.allow_carry_forward !== undefined ? (b.allow_carry_forward ? 1 : 0) : existing.allow_carry_forward,
    Number(b.max_carry_forward ?? existing.max_carry_forward),
    b.expiry_days === "" || b.expiry_days === null ? null : Number(b.expiry_days ?? existing.expiry_days),
    b.allow_half_day !== undefined ? (b.allow_half_day ? 1 : 0) : existing.allow_half_day,
    b.requires_balance_check !== undefined ? (b.requires_balance_check ? 1 : 0) : existing.requires_balance_check,
    b.is_active !== undefined ? (b.is_active ? 1 : 0) : existing.is_active,
    String(b.description ?? existing.description),
    nowIso(),
    polId
  );
  logAudit(req.hrUser, "UPDATE", "LeavePolicy", existing.code, `Updated leave policy ${existing.code}`);
  res.json({ ok: true });
});

router.delete("/policies/:id", requireAdmin, (req, res) => {
  try {
    const binId = softDeleteLeavePolicy(Number(req.params.id), req.hrUser);
    res.json({ ok: true, recycle_bin_id: binId });
  } catch (err: any) {
    res.status(404).json({ error: err?.message || "Policy not found." });
  }
});

router.post("/auto-cl", requireAdmin, (req, res) => {
  const db = getDb();
  const action = String(req.body?.action || "");
  const today = todayIso();

  if (action === "confirm_activate") {
    const rule = req.body?.cl_first_month_rule === "joining_month" ? "joining_month" : "after_first_month";
    const unusedRule = req.body?.cl_unused_rule === "lapse" ? "lapse" : "carry_forward";
    const effDate = String(req.body?.cl_auto_effective_from || today).slice(0, 10);
    const maxCf = Math.max(0, Number(req.body?.cl_max_carry_forward || 0));
    const expDays = req.body?.cl_expiry_days ? Number(req.body.cl_expiry_days) : null;
    const now = nowIso();

    db.transaction(() => {
      db.prepare(
        `UPDATE hr_systemsetting SET cl_first_month_rule=?, cl_auto_effective_from=?, cl_auto_credit_enabled=1, cl_settings_confirmed_at=?, cl_settings_confirmed_by_id=?, updated_at=? WHERE id=1`
      ).run(rule, effDate, now, req.hrUser!.id, now);
      db.prepare(
        `UPDATE hr_leavepolicy SET allow_carry_forward=?, max_carry_forward=?, expiry_days=?, updated_at=? WHERE code='CL'`
      ).run(unusedRule === "carry_forward" ? 1 : 0, maxCf, expDays, now);
    })();
    logAudit(req.hrUser, "UPDATE", "SystemSetting", 1, `Confirmed Auto CL Policy (1st month=${rule}, unused=${unusedRule})`);
    const syncRes = syncAutomaticClCredits(today, req.hrUser!.id, req.hrUser!.username);
    res.json({ ok: true, ...syncRes });
    return;
  }

  if (action === "pause") {
    db.prepare("UPDATE hr_systemsetting SET cl_auto_credit_enabled = 0, updated_at = ? WHERE id = 1").run(nowIso());
    logAudit(req.hrUser, "UPDATE", "SystemSetting", 1, "Paused Automatic CL Policy");
    res.json({ ok: true, enabled: false });
    return;
  }

  if (action === "sync") {
    const syncRes = syncAutomaticClCredits(today, req.hrUser!.id, req.hrUser!.username);
    res.json({ ok: true, ...syncRes });
    return;
  }

  if (action === "carry_forward") {
    const fromY = Number(req.body?.from_year || Number(today.slice(0, 4)) - 1);
    const toY = Number(req.body?.to_year || Number(today.slice(0, 4)));
    const cfRes = applyYearEndCarryForward(fromY, toY);
    logAudit(req.hrUser, "UPDATE", "LeaveOpeningBalance", `${fromY}->${toY}`, `Applied year-end carry forward`);
    res.json({ ok: true, ...cfRes });
    return;
  }

  res.status(400).json({ error: "Unknown auto-cl action." });
});

export default router;
