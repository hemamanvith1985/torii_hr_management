import { Router } from "express";
import { getDb } from "../db/connection.js";
import { getCompletedServiceInfo, getEmployeeLeaveBalance, getUpcomingCompOffExpiries, syncAutomaticClCredits } from "../services/leaveEngine.js";
import { requireModuleAccess } from "../utils/auth.js";
import { MONTH_SHORT_NAMES, parseIsoDate, round2, toIsoDate, todayIso } from "../utils/format.js";

const router = Router();

function upcomingEvents(todayStr: string, fieldName: "date_of_birth" | "date_of_joining", daysAhead = 45) {
  const db = getDb();
  const today = parseIsoDate(todayStr) || new Date();
  const emps = db
    .prepare(
      `SELECT id, employee_id, full_name, department, designation, ${fieldName} AS event_raw
       FROM hr_employee
       WHERE is_deleted = 0 AND is_archived = 0 AND employee_status = 'Active' AND ${fieldName} IS NOT NULL AND ${fieldName} != ''`
    )
    .all() as Array<Record<string, any>>;

  const events: Array<any> = [];
  for (const emp of emps) {
    const dt = parseIsoDate(emp.event_raw);
    if (!dt) continue;
    let nextOcc = new Date(today.getFullYear(), dt.getMonth(), Math.min(dt.getDate(), new Date(today.getFullYear(), dt.getMonth() + 1, 0).getDate()));
    if (nextOcc < today) {
      nextOcc = new Date(today.getFullYear() + 1, dt.getMonth(), Math.min(dt.getDate(), new Date(today.getFullYear() + 1, dt.getMonth() + 1, 0).getDate()));
    }
    const delta = Math.round((nextOcc.getTime() - today.getTime()) / 86400000);
    if (delta >= 0 && delta <= daysAhead) {
      events.push({
        employee_pk: emp.id,
        employee_id: emp.employee_id,
        full_name: emp.full_name,
        department: emp.department || "",
        event_date: toIsoDate(nextOcc),
        days_left: delta,
        years_count: nextOcc.getFullYear() - dt.getFullYear(),
      });
    }
  }
  events.sort((a, b) => a.days_left - b.days_left);
  return events.slice(0, 10);
}

router.get("/", requireModuleAccess("dashboard"), (req, res) => {
  const db = getDb();
  syncAutomaticClCredits();
  const today = todayIso();
  const todayDate = parseIsoDate(today) || new Date();
  const year = Number(req.query.year || todayDate.getFullYear());
  const thirtyAgo = new Date(todayDate);
  thirtyAgo.setDate(thirtyAgo.getDate() - 30);
  const thirtyAgoStr = toIsoDate(thirtyAgo);

  const totalEmployees = (db.prepare("SELECT COUNT(*) AS c FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0").get() as any).c;
  const activeEmployees = (
    db.prepare("SELECT COUNT(*) AS c FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0 AND employee_status = 'Active'").get() as any
  ).c;
  const resignedEmployees = (
    db.prepare("SELECT COUNT(*) AS c FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0 AND employee_status = 'Resigned'").get() as any
  ).c;
  const newJoiners = (
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0 AND date_of_joining >= ? AND date_of_joining <= ?`
      )
      .get(thirtyAgoStr, today) as any
  ).c;

  const presentStatuses = ["Present", "Work From Home", "OOD"];
  const leaveStatuses = [
    "Casual Leave (CL)",
    "Half Day CL",
    "Earned Leave (EL)",
    "Comp Off",
    "Loss of Pay (LOP)",
    "Half Day LOP",
    "PL",
    "RH",
    "SCL",
  ];

  const todayAtt = db.prepare("SELECT employee_id, attendance_status FROM hr_dailyattendance WHERE date = ?").all(today) as Array<{
    employee_id: number;
    attendance_status: string;
  }>;
  const presentToday = todayAtt.filter((a) => presentStatuses.includes(a.attendance_status)).length;
  const leaveSet = new Set<number>(todayAtt.filter((a) => leaveStatuses.includes(a.attendance_status)).map((a) => a.employee_id));
  const leaveAppsToday = db
    .prepare("SELECT employee_id FROM hr_leaveapplication WHERE approval_status = 'Approved' AND from_date <= ? AND to_date >= ?")
    .all(today, today) as Array<{ employee_id: number }>;
  leaveAppsToday.forEach((l) => leaveSet.add(l.employee_id));

  const sumLeaveType = (ltype: string) =>
    round2(
      Number(
        (
          db
            .prepare(
              `SELECT COALESCE(SUM(number_of_days), 0) AS total FROM hr_leaveapplication
               WHERE leave_type = ? AND approval_status = 'Approved' AND CAST(substr(from_date,1,4) AS INTEGER) = ?`
            )
            .get(ltype, year) as any
        ).total || 0
      )
    );

  const clTaken = sumLeaveType("CL");
  const elTaken = sumLeaveType("EL");
  const compOffRecUtil = Number(
    (
      db
        .prepare(
          `SELECT COALESCE(SUM(comp_off_utilised), 0) AS total FROM hr_compoffrecord
           WHERE approval_status = 'Approved' AND availed_date IS NOT NULL AND CAST(substr(availed_date,1,4) AS INTEGER) = ?`
        )
        .get(year) as any
    ).total || 0
  );
  const compOffAvailed = round2(compOffRecUtil + sumLeaveType("Comp Off"));
  const lopDays = round2(
    Number((db.prepare("SELECT COALESCE(SUM(days), 0) AS total FROM hr_loprecord WHERE year = ?").get(year) as any).total || 0)
  );
  const pendingDocs = (db.prepare("SELECT COUNT(*) AS c FROM hr_employeedocument WHERE status = 'Pending'").get() as any).c;

  const monthlyPresent: number[] = [];
  const monthlyLeave: number[] = [];
  const monthlyLop: number[] = [];
  for (let m = 1; m <= 12; m++) {
    const mAtt = db
      .prepare(
        `SELECT attendance_status FROM hr_dailyattendance
         WHERE CAST(substr(date,1,4) AS INTEGER) = ? AND CAST(substr(date,6,2) AS INTEGER) = ?`
      )
      .all(year, m) as Array<{ attendance_status: string }>;
    monthlyPresent.push(mAtt.filter((a) => presentStatuses.includes(a.attendance_status)).length);
    const mLeave = Number(
      (
        db
          .prepare(
            `SELECT COALESCE(SUM(number_of_days), 0) AS total FROM hr_leaveapplication
             WHERE approval_status = 'Approved' AND CAST(substr(from_date,1,4) AS INTEGER) = ? AND CAST(substr(from_date,6,2) AS INTEGER) = ?`
          )
          .get(year, m) as any
      ).total || 0
    );
    monthlyLeave.push(round2(mLeave));
    const mLop = Number(
      (db.prepare("SELECT COALESCE(SUM(days), 0) AS total FROM hr_loprecord WHERE year = ? AND month = ?").get(year, m) as any).total || 0
    );
    monthlyLop.push(round2(mLop));
  }

  const leaveBreakdown = ["CL", "EL", "Comp Off", "PL", "RH", "SCL"].map((ltype) => ({
    label: ltype,
    value: ltype === "Comp Off" ? compOffAvailed : sumLeaveType(ltype),
  }));
  leaveBreakdown.push({ label: "LOP", value: lopDays });

  const statusRows = db
    .prepare(
      "SELECT employee_status AS label, COUNT(*) AS value FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0 GROUP BY employee_status"
    )
    .all() as Array<{ label: string; value: number }>;

  const sys = db.prepare("SELECT cl_first_month_rule FROM hr_systemsetting WHERE id = 1").get() as { cl_first_month_rule?: string } | undefined;
  const activeEmps = db
    .prepare("SELECT id, employee_id, full_name, department, date_of_joining FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0 AND employee_status = 'Active' ORDER BY full_name")
    .all() as Array<{ id: number; employee_id: string; full_name: string; department: string; date_of_joining: string | null }>;

  const upcomingClCredits: Array<any> = [];
  const exhaustedClEmployees: Array<any> = [];
  for (const emp of activeEmps) {
    const clBal = getEmployeeLeaveBalance(emp.id, "CL", year);
    if (clBal.balance <= 0) {
      exhaustedClEmployees.push({
        employee_pk: emp.id,
        employee_id: emp.employee_id,
        full_name: emp.full_name,
        department: emp.department || "",
        cl_balance: clBal.balance,
      });
    }
    if (emp.date_of_joining) {
      const svc = getCompletedServiceInfo(emp.date_of_joining, today, sys?.cl_first_month_rule || "after_first_month");
      if (svc.next_cl_credit_date) {
        const nextDt = parseIsoDate(svc.next_cl_credit_date);
        if (nextDt) {
          const daysLeft = Math.round((nextDt.getTime() - todayDate.getTime()) / 86400000);
          if (daysLeft >= 0 && daysLeft <= 45) {
            upcomingClCredits.push({
              employee_pk: emp.id,
              employee_id: emp.employee_id,
              full_name: emp.full_name,
              department: emp.department || "",
              credit_date: svc.next_cl_credit_date,
              credit_method: svc.credit_method,
              days_left: daysLeft,
            });
          }
        }
      }
    }
  }
  upcomingClCredits.sort((a, b) => a.days_left - b.days_left);

  const pendingDocsList = db
    .prepare(
      `SELECT d.id, d.category, e.id AS employee_pk, e.employee_id AS emp_code, e.full_name
       FROM hr_employeedocument d JOIN hr_employee e ON e.id = d.employee_id
       WHERE d.status = 'Pending' AND e.is_deleted = 0 ORDER BY d.id DESC LIMIT 8`
    )
    .all();

  const recordedTodaySet = new Set(todayAtt.map((a) => a.employee_id));
  const pendingAttendanceToday = activeEmps.filter((e) => !recordedTodaySet.has(e.id)).length;
  const permissionToday = (
    db.prepare("SELECT COUNT(*) AS c FROM hr_hourlypermission WHERE permission_date = ? AND is_deleted = 0").get(today) as { c: number }
  ).c;
  const upcomingCompOffExpiries = getUpcomingCompOffExpiries(today, 14);

  const upcomingAnniversariesWithCl = upcomingEvents(today, "date_of_joining", 45).map((ev) => {
    const svc = getCompletedServiceInfo(
      activeEmps.find((e) => e.id === ev.employee_pk)?.date_of_joining,
      today,
      sys?.cl_first_month_rule || "after_first_month"
    );
    return {
      ...ev,
      approaching_one_year: ev.years_count === 1,
      annual_cl_credit_date: svc.first_anniversary || ev.event_date,
    };
  });

  res.json({
    today,
    selected_year: year,
    kpis: {
      total_employees: totalEmployees,
      active_employees: activeEmployees,
      resigned_employees: resignedEmployees,
      new_joiners: newJoiners,
      present_today: presentToday,
      on_leave_today: leaveSet.size,
      permission_today: permissionToday,
      cl_taken: clTaken,
      comp_off_availed: compOffAvailed,
      el_taken: elTaken,
      lop_days: lopDays,
      pending_docs: pendingDocs,
      pending_attendance_today: pendingAttendanceToday,
    },
    upcoming_birthdays: upcomingEvents(today, "date_of_birth", 45),
    upcoming_anniversaries: upcomingAnniversariesWithCl,
    upcoming_cl_credits: upcomingClCredits.slice(0, 10),
    upcoming_comp_off_expiries: upcomingCompOffExpiries.slice(0, 8),
    exhausted_cl_employees: exhaustedClEmployees.slice(0, 10),
    pending_docs_list: pendingDocsList,
    charts: {
      monthLabels: [...MONTH_SHORT_NAMES],
      monthlyPresent,
      monthlyLeave,
      monthlyLop,
      leaveBreakdown,
      statusBreakdown: statusRows,
    },
  });
});

export default router;
