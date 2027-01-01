import { Router } from "express";
import { getDb } from "../db/connection.js";
import {
  ATTENDANCE_STATUS_CHOICES,
  STATUS_TO_LEAVE_INFO,
  checkLeaveShortfall,
  syncAttendanceSideEffects,
} from "../services/leaveEngine.js";
import { refreshSavedMonthlyStatementIfAny } from "../services/monthlyStatement.js";
import { getModuleRecycleItems, softDeleteAttendance } from "../services/recycleBin.js";
import { logAudit, logRecordCorrection } from "../utils/audit.js";
import { requireAdmin, requireModuleAccess } from "../utils/auth.js";
import { resolveEmployeeOrderClause } from "../utils/employeeSort.js";
import { nowIso, todayIso } from "../utils/format.js";

const router = Router();

function deriveLeaveFields(status: string, dayMode: string, leaveType: string) {
  if (STATUS_TO_LEAVE_INFO[status]) {
    const mapped = STATUS_TO_LEAVE_INFO[status];
    const effMode = mapped.days === 0.5 ? "Half Day" : dayMode || "Full Day";
    const frac = effMode === "Half Day" ? 0.5 : 1.0;
    return { leaveType: mapped.leaveType, dayMode: effMode, dayFraction: frac };
  }
  if (status === "Half Day LOP") return { leaveType: "LOP", dayMode: "Half Day", dayFraction: 0.5 };
  if (status === "Loss of Pay (LOP)") {
    const effMode = dayMode || "Full Day";
    return { leaveType: "LOP", dayMode: effMode, dayFraction: effMode === "Half Day" ? 0.5 : 1.0 };
  }
  const effMode = dayMode || "Full Day";
  return { leaveType, dayMode: effMode, dayFraction: effMode === "Half Day" ? 0.5 : 1.0 };
}

router.get("/", requireModuleAccess("attendance"), (req, res) => {
  const db = getDb();
  const selectedDate = String(req.query.date || todayIso()).slice(0, 10);
  const dept = String(req.query.department || "").trim();
  const q = String(req.query.q || "").trim();

  let sql = `SELECT * FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0 AND employee_status IN ('Active', 'On Notice') AND NOT EXISTS (SELECT 1 FROM hr_resignedemployee res_chk WHERE res_chk.employee_id = hr_employee.id)`;
  const args: any[] = [];
  if (dept) {
    sql += " AND lower(department) = lower(?)";
    args.push(dept);
  }
  if (q) {
    sql += " AND (full_name LIKE ? OR employee_id LIKE ? OR department LIKE ? OR designation LIKE ?)";
    args.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql += ` ${resolveEmployeeOrderClause()}`;
  const emps = db.prepare(sql).all(...args) as Array<Record<string, any>>;

  const attRows = db.prepare("SELECT * FROM hr_dailyattendance WHERE date = ?").all(selectedDate) as Array<Record<string, any>>;
  const attByEmp = new Map(attRows.map((a) => [a.employee_id, a]));

  let recorded = 0;
  const rows = emps.map((emp) => {
    const rec = attByEmp.get(emp.id) || null;
    if (rec) recorded += 1;
    return {
      employee_pk: emp.id,
      employee_id: emp.employee_id,
      full_name: emp.full_name,
      department: emp.department || "",
      record: rec,
    };
  });

  const departments = (
    db.prepare("SELECT DISTINCT department FROM hr_employee WHERE is_deleted = 0 AND department != '' ORDER BY department").all() as Array<{
      department: string;
    }>
  ).map((d) => d.department);

  res.json({
    selected_date: selectedDate,
    rows,
    recorded_count: recorded,
    unrecorded_count: rows.length - recorded,
    status_choices: [...ATTENDANCE_STATUS_CHOICES],
    leave_type_choices: ["", "CL", "EL", "Comp Off", "LOP", "PL", "RH", "SCL", "OOD", "Other"],
    day_mode_choices: ["Full Day", "Half Day"],
    departments,
    deleted_items: getModuleRecycleItems("daily_attendance"),
  });
});

router.post("/", requireAdmin, (req, res) => {
  const db = getDb();
  const dateStr = String(req.body?.date || todayIso()).slice(0, 10);
  const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
  const now = nowIso();
  let savedCount = 0;

  db.transaction(() => {
    for (const item of entries) {
      const empPk = Number(item.employee_pk);
      const statusVal = String(item.attendance_status || "").trim();
      if (!empPk || !statusVal || statusVal === "UNRECORDED") continue;
      if (!db.prepare("SELECT id FROM hr_employee WHERE id = ? AND is_deleted = 0").get(empPk)) continue;

      const derived = deriveLeaveFields(statusVal, String(item.day_mode || "Full Day"), String(item.leave_type || ""));
      const remarks = String(item.remarks || "").trim();
      const existing = db.prepare("SELECT id FROM hr_dailyattendance WHERE employee_id = ? AND date = ?").get(empPk, dateStr) as
        | { id: number }
        | undefined;
      let attId: number;
      if (existing) {
        db.prepare(
          `UPDATE hr_dailyattendance SET attendance_status = ?, leave_type = ?, day_mode = ?, day_fraction = ?, remarks = ?, updated_by_id = ?, updated_at = ? WHERE id = ?`
        ).run(statusVal, derived.leaveType, derived.dayMode, derived.dayFraction, remarks, req.hrUser!.id, now, existing.id);
        attId = existing.id;
      } else {
        const ins = db
          .prepare(
            `INSERT INTO hr_dailyattendance (employee_id, date, attendance_status, leave_type, day_mode, day_fraction, remarks, updated_by_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(empPk, dateStr, statusVal, derived.leaveType, derived.dayMode, derived.dayFraction, remarks, req.hrUser!.id, now, now);
        attId = Number(ins.lastInsertRowid);
      }
      syncAttendanceSideEffects(attId, req.hrUser!.id);
      savedCount += 1;
    }
  })();

  logAudit(req.hrUser, "UPDATE", "DailyAttendance", dateStr, `Saved daily attendance for ${savedCount} employee(s) on ${dateStr}`);
  res.json({ ok: true, saved_count: savedCount });
});

router.get("/calendar", requireModuleAccess("attendance"), (req, res) => {
  const db = getDb();
  const today = todayIso();
  const year = Number(req.query.year || today.slice(0, 4));
  const month = Math.min(12, Math.max(1, Number(req.query.month || today.slice(5, 7))));
  const prefix = `${year}-${String(month).padStart(2, "0")}`;
  const daysInMonth = new Date(year, month, 0).getDate();

  const sys = db.prepare("SELECT weekly_off_days FROM hr_systemsetting WHERE id = 1").get() as { weekly_off_days?: string } | undefined;
  const weeklyOffSet = new Set(
    String(sys?.weekly_off_days ?? "0")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => !Number.isNaN(n) && n >= 0 && n <= 6)
  );
  if (weeklyOffSet.size === 0) weeklyOffSet.add(0);

  const overrides = db
    .prepare("SELECT date, day_type, holiday_type, title, remarks FROM hr_calendarday WHERE date LIKE ?")
    .all(`${prefix}-%`) as Array<{ date: string; day_type: string; holiday_type: string; title: string; remarks: string }>;
  const overrideMap = new Map(overrides.map((o) => [o.date, o]));

  const attCounts = db
    .prepare("SELECT date, COUNT(*) AS cnt FROM hr_dailyattendance WHERE date LIKE ? GROUP BY date")
    .all(`${prefix}-%`) as Array<{ date: string; cnt: number }>;
  const attCountMap = new Map(attCounts.map((a) => [a.date, a.cnt]));

  const activeEmps = db
    .prepare(
      `SELECT e.id, e.employee_id, e.full_name, e.department, e.date_of_joining, e.employee_status, r.last_working_date
       FROM hr_employee e LEFT JOIN hr_resignedemployee r ON r.employee_id = e.id
       WHERE e.is_deleted = 0 AND e.is_archived = 0 ${resolveEmployeeOrderClause(undefined, "e")}`
    )
    .all() as Array<Record<string, any>>;

  const days: Array<any> = [];
  let sundays = 0;
  let weeklyOffs = 0;
  let holidays = 0;
  let workingDays = 0;

  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(year, month - 1, d);
    const iso = `${prefix}-${String(d).padStart(2, "0")}`;
    const dow = dt.getDay();
    const isSunday = dow === 0;
    if (isSunday) sundays += 1;

    const ov = overrideMap.get(iso);
    const isConfiguredOff = weeklyOffSet.has(dow);
    const dayType = ov ? ov.day_type : isConfiguredOff ? "Weekly Off" : "Working Day";
    const holidayType = ov?.holiday_type || (dayType === "Weekly Off" ? "Weekly Off" : dayType === "Holiday" ? "Company Holiday" : "Working Day");
    const title = ov ? ov.title : isSunday ? "Sunday Weekly Off" : isConfiguredOff ? "Weekly Off" : "";

    // If a holiday falls on Sunday / configured weekly off, do not deduct twice from working days
    if (dayType === "Weekly Off") {
      weeklyOffs += 1;
    } else if (dayType === "Holiday") {
      holidays += 1;
      if (isConfiguredOff) weeklyOffs += 1;
    } else {
      workingDays += 1;
    }

    const eligibleCount = activeEmps.filter((e) => {
      if (e.date_of_joining && iso < e.date_of_joining) return false;
      if (e.employee_status === "Resigned" && e.last_working_date && iso > e.last_working_date) return false;
      if (e.employee_status === "Resigned" && !e.last_working_date) return false;
      return true;
    }).length;
    const recCnt = attCountMap.get(iso) || 0;
    let attendanceState = "pending";
    if (dayType === "Holiday") attendanceState = "holiday";
    else if (dayType === "Weekly Off") attendanceState = "off";
    else if (eligibleCount > 0 && recCnt >= eligibleCount) attendanceState = "completed";
    else if (recCnt > 0) attendanceState = "partial";

    days.push({
      date: iso,
      day: d,
      weekday: dow,
      is_sunday: isSunday,
      day_type: dayType,
      holiday_type: holidayType,
      title,
      remarks: ov?.remarks || "",
      recorded_count: recCnt,
      eligible_count: eligibleCount,
      attendance_state: attendanceState,
    });
  }

  // Employee-specific working days using Date of Joining and Last Working Date
  const employeeWorkingDays = activeEmps
    .map((emp) => {
      let empWork = 0;
      for (const dayInfo of days) {
        if (dayInfo.day_type !== "Working Day") continue;
        if (emp.date_of_joining && dayInfo.date < emp.date_of_joining) continue;
        if (emp.employee_status === "Resigned") {
          if (emp.last_working_date && dayInfo.date > emp.last_working_date) continue;
          if (!emp.last_working_date) continue;
        }
        empWork += 1;
      }
      return {
        employee_pk: emp.id,
        employee_id: emp.employee_id,
        full_name: emp.full_name,
        department: emp.department || "",
        date_of_joining: emp.date_of_joining,
        last_working_date: emp.last_working_date || null,
        working_days: empWork,
      };
    })
    .filter((e) => e.working_days > 0 || e.date_of_joining?.startsWith(prefix));

  const holidayEntries = db
    .prepare("SELECT * FROM hr_calendarday WHERE day_type IN ('Holiday', 'Weekly Off') ORDER BY date DESC LIMIT 100")
    .all();

  res.json({
    year,
    month,
    first_weekday: new Date(year, month - 1, 1).getDay(),
    weekly_off_days: [...weeklyOffSet],
    summary: {
      total_days: daysInMonth,
      sundays,
      weekly_offs: weeklyOffs,
      holidays,
      working_days: workingDays,
    },
    days,
    employee_working_days: employeeWorkingDays,
    holiday_entries: holidayEntries,
  });
});

router.post("/calendar", requireAdmin, (req, res) => {
  const db = getDb();
  const dateStr = String(req.body?.date || "").slice(0, 10);
  const dayType = String(req.body?.day_type || "Working Day").trim();
  const holidayType = String(req.body?.holiday_type || (dayType === "Holiday" ? "Company Holiday" : dayType)).trim();
  const title = String(req.body?.title || "").trim();
  const remarks = String(req.body?.remarks || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    res.status(400).json({ error: "Valid YYYY-MM-DD date is required." });
    return;
  }
  if (!["Working Day", "Holiday", "Weekly Off"].includes(dayType)) {
    res.status(400).json({ error: "Invalid day type." });
    return;
  }
  const now = nowIso();
  const existing = db.prepare("SELECT id FROM hr_calendarday WHERE date = ?").get(dateStr) as { id: number } | undefined;
  if (existing) {
    db.prepare("UPDATE hr_calendarday SET day_type = ?, holiday_type = ?, title = ?, remarks = ?, updated_at = ? WHERE id = ?").run(
      dayType,
      holidayType,
      title,
      remarks,
      now,
      existing.id
    );
  } else {
    db.prepare("INSERT INTO hr_calendarday (date, day_type, holiday_type, title, remarks, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(
      dateStr,
      dayType,
      holidayType,
      title,
      remarks,
      now
    );
  }
  logAudit(req.hrUser, "UPDATE", "CalendarDay", dateStr, `Set ${dateStr} as ${dayType}${title ? ` (${title})` : ""}`);
  res.json({ ok: true });
});

router.delete("/calendar/:date", requireAdmin, (req, res) => {
  const db = getDb();
  const dateStr = String(req.params.date || "").slice(0, 10);
  db.prepare("DELETE FROM hr_calendarday WHERE date = ?").run(dateStr);
  logAudit(req.hrUser, "DELETE", "CalendarDay", dateStr, `Removed calendar override for ${dateStr}`);
  res.json({ ok: true });
});

router.put("/weekly-offs", requireAdmin, (req, res) => {
  const db = getDb();
  const arr = Array.isArray(req.body?.weekly_off_days) ? req.body.weekly_off_days : [0];
  const normalized = [...new Set(arr.map((n: any) => Number(n)).filter((n: number) => !Number.isNaN(n) && n >= 0 && n <= 6))];
  if (normalized.length === 0) normalized.push(0);
  const val = normalized.join(",");
  db.prepare("UPDATE hr_systemsetting SET weekly_off_days = ?, updated_at = ? WHERE id = 1").run(val, nowIso());
  logAudit(req.hrUser, "UPDATE", "SystemSetting", 1, `Updated Weekly Off weekdays: ${val}`);
  res.json({ ok: true, weekly_off_days: normalized });
});

router.put("/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const attId = Number(req.params.id);
  const existing = db.prepare("SELECT * FROM hr_dailyattendance WHERE id = ?").get(attId) as Record<string, any> | undefined;
  if (!existing) {
    res.status(404).json({ error: "Attendance record not found." });
    return;
  }
  const statusVal = String(req.body?.attendance_status || existing.attendance_status).trim();
  const derived = deriveLeaveFields(statusVal, String(req.body?.day_mode || existing.day_mode), String(req.body?.leave_type ?? existing.leave_type));
  const remarks = String(req.body?.remarks ?? existing.remarks).trim();
  const correctionReason = String(req.body?.correction_reason || remarks || "Previous-date attendance correction").trim();
  const year = Number(String(existing.date).slice(0, 4)) || new Date().getFullYear();

  // When changing to Comp Off, verify eligible unexpired Comp Off balance exists (excluding this record's own previous Comp Off if any)
  if ((statusVal === "Comp Off" || statusVal === "Half Day Comp Off") && existing.attendance_status !== statusVal) {
    const reqDays = statusVal === "Half Day Comp Off" ? 0.5 : 1.0;
    const prevCo = existing.attendance_status === "Comp Off" ? 1.0 : existing.attendance_status === "Half Day Comp Off" ? 0.5 : 0;
    const netNeed = Math.max(0, reqDays - prevCo);
    if (netNeed > 0) {
      const chk = checkLeaveShortfall(existing.employee_id, "Comp Off", netNeed, year);
      if (chk.insufficient) {
        res.status(400).json({ error: `Insufficient unexpired Comp Off balance (${chk.balance || 0} available, ${netNeed} needed).` });
        return;
      }
    }
  }

  db.prepare(
    `UPDATE hr_dailyattendance SET attendance_status = ?, leave_type = ?, day_mode = ?, day_fraction = ?, remarks = ?, updated_by_id = ?, updated_at = ? WHERE id = ?`
  ).run(statusVal, derived.leaveType, derived.dayMode, derived.dayFraction, remarks, req.hrUser!.id, nowIso(), attId);
  syncAttendanceSideEffects(attId, req.hrUser!.id);
  refreshSavedMonthlyStatementIfAny(year, Number(String(existing.date).slice(5, 7)));

  const prevLabel = `${existing.attendance_status} (${existing.day_mode})`;
  const nextLabel = `${statusVal} (${derived.dayMode})`;
  logRecordCorrection(req.hrUser, {
    moduleName: "Daily Attendance",
    recordId: attId,
    employeeId: existing.employee_id,
    targetDate: existing.date,
    previousValue: prevLabel,
    updatedValue: nextLabel,
    reason: correctionReason,
  });
  logAudit(req.hrUser, "UPDATE", "DailyAttendance", attId, `Edited attendance #${attId} (${prevLabel} -> ${nextLabel})`);
  res.json({ ok: true });
});

router.delete("/:id", requireAdmin, (req, res) => {
  try {
    const binId = softDeleteAttendance(Number(req.params.id), req.hrUser);
    res.json({ ok: true, recycle_bin_id: binId });
  } catch (err: any) {
    res.status(404).json({ error: err?.message || "Attendance record not found." });
  }
});

export default router;
