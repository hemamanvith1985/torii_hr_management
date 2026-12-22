import { Router } from "express";
import { getDb } from "../db/connection.js";
import {
  ATTENDANCE_STATUS_CHOICES,
  STATUS_TO_LEAVE_INFO,
  syncAttendanceSideEffects,
} from "../services/leaveEngine.js";
import { getModuleRecycleItems, softDeleteAttendance } from "../services/recycleBin.js";
import { logAudit } from "../utils/audit.js";
import { requireAdmin, requireModuleAccess } from "../utils/auth.js";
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

  let sql = `SELECT * FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0 AND employee_status IN ('Active', 'On Notice')`;
  const args: any[] = [];
  if (dept) {
    sql += " AND lower(department) = lower(?)";
    args.push(dept);
  }
  if (q) {
    sql += " AND (full_name LIKE ? OR employee_id LIKE ? OR department LIKE ? OR designation LIKE ?)";
    args.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql += " ORDER BY full_name, employee_id";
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

  const overrides = db
    .prepare("SELECT date, day_type, title FROM hr_calendarday WHERE date LIKE ?")
    .all(`${prefix}-%`) as Array<{ date: string; day_type: string; title: string }>;
  const overrideMap = new Map(overrides.map((o) => [o.date, o]));

  const attCounts = db
    .prepare("SELECT date, COUNT(*) AS cnt FROM hr_dailyattendance WHERE date LIKE ? GROUP BY date")
    .all(`${prefix}-%`) as Array<{ date: string; cnt: number }>;
  const attCountMap = new Map(attCounts.map((a) => [a.date, a.cnt]));

  const days: Array<any> = [];
  let workingDays = 0;
  let holidays = 0;
  let weeklyOffs = 0;

  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(year, month - 1, d);
    const iso = `${prefix}-${String(d).padStart(2, "0")}`;
    const dow = dt.getDay(); // 0 = Sun
    const ov = overrideMap.get(iso);
    const dayType = ov ? ov.day_type : dow === 0 ? "Weekly Off" : "Working Day";
    const title = ov ? ov.title : dow === 0 ? "Sunday Weekly Off" : "";
    if (dayType === "Holiday") holidays += 1;
    else if (dayType === "Weekly Off") weeklyOffs += 1;
    else workingDays += 1;

    days.push({
      date: iso,
      day: d,
      weekday: dow,
      day_type: dayType,
      title,
      recorded_count: attCountMap.get(iso) || 0,
    });
  }

  res.json({
    year,
    month,
    first_weekday: new Date(year, month - 1, 1).getDay(),
    summary: { total_days: daysInMonth, working_days: workingDays, holidays, weekly_offs: weeklyOffs },
    days,
  });
});

router.post("/calendar", requireAdmin, (req, res) => {
  const db = getDb();
  const dateStr = String(req.body?.date || "").slice(0, 10);
  const dayType = String(req.body?.day_type || "Working Day").trim();
  const title = String(req.body?.title || "").trim();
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
    db.prepare("UPDATE hr_calendarday SET day_type = ?, title = ?, updated_at = ? WHERE id = ?").run(dayType, title, now, existing.id);
  } else {
    db.prepare("INSERT INTO hr_calendarday (date, day_type, title, updated_at) VALUES (?, ?, ?, ?)").run(dateStr, dayType, title, now);
  }
  logAudit(req.hrUser, "UPDATE", "CalendarDay", dateStr, `Set ${dateStr} as ${dayType}${title ? ` (${title})` : ""}`);
  res.json({ ok: true });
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
  db.prepare(
    `UPDATE hr_dailyattendance SET attendance_status = ?, leave_type = ?, day_mode = ?, day_fraction = ?, remarks = ?, updated_by_id = ?, updated_at = ? WHERE id = ?`
  ).run(statusVal, derived.leaveType, derived.dayMode, derived.dayFraction, remarks, req.hrUser!.id, nowIso(), attId);
  syncAttendanceSideEffects(attId, req.hrUser!.id);
  logAudit(req.hrUser, "UPDATE", "DailyAttendance", attId, `Edited attendance #${attId} (${statusVal})`);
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
