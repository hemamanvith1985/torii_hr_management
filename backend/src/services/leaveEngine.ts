import { getDb } from "../db/connection.js";
import { resolveEmployeeOrderClause } from "../utils/employeeSort.js";
import { fmtDateShort, nowIso, parseIsoDate, round2, toIsoDate, todayIso } from "../utils/format.js";

export const ATTENDANCE_STATUS_CHOICES = [
  "Present",
  "Absent",
  "Casual Leave (CL)",
  "Earned Leave (EL)",
  "Comp Off",
  "Half Day Comp Off",
  "Loss of Pay (LOP)",
  "Half Day CL",
  "Half Day LOP",
  "PL",
  "RH",
  "SCL",
  "OOD",
  "Work From Home",
  "Holiday",
  "Weekly Off",
] as const;

export const STATUS_TO_LEAVE_INFO: Record<string, { leaveType: string; days: number }> = {
  "Casual Leave (CL)": { leaveType: "CL", days: 1.0 },
  "Half Day CL": { leaveType: "CL", days: 0.5 },
  "Earned Leave (EL)": { leaveType: "EL", days: 1.0 },
  PL: { leaveType: "PL", days: 1.0 },
  RH: { leaveType: "RH", days: 1.0 },
  SCL: { leaveType: "SCL", days: 1.0 },
  "Comp Off": { leaveType: "Comp Off", days: 1.0 },
  "Half Day Comp Off": { leaveType: "Comp Off", days: 0.5 },
};

export interface LedgerMonthRow {
  month: number;
  opening_balance: number;
  credited: number;
  available: number;
  utilised: number;
  expired?: number;
  closing_balance: number;
}

export function splitLeaveDaysByMonth(
  app: { from_date: string; to_date: string; number_of_days: number; lop_converted_days?: number },
  targetYear: number
): Record<number, number> {
  const fromDt = parseIsoDate(app.from_date);
  const toDt = parseIsoDate(app.to_date);
  if (!fromDt || !toDt) return {};
  if (toDt.getFullYear() < targetYear || fromDt.getFullYear() > targetYear) return {};

  const effective = Math.max(0, round2(Number(app.number_of_days || 0) - Number(app.lop_converted_days || 0)));
  if (
    fromDt.getFullYear() === targetYear &&
    toDt.getFullYear() === targetYear &&
    fromDt.getMonth() === toDt.getMonth()
  ) {
    return { [fromDt.getMonth() + 1]: effective };
  }

  const totalSpan = Math.floor((toDt.getTime() - fromDt.getTime()) / 86400000) + 1;
  if (totalSpan <= 0) return {};

  const yearStart = new Date(targetYear, 0, 1);
  const yearEnd = new Date(targetYear, 11, 31);
  const cur = new Date(Math.max(fromDt.getTime(), yearStart.getTime()));
  const end = new Date(Math.min(toDt.getTime(), yearEnd.getTime()));
  const result: Record<number, number> = {};
  while (cur <= end) {
    const m = cur.getMonth() + 1;
    result[m] = (result[m] || 0) + effective / totalSpan;
    cur.setDate(cur.getDate() + 1);
  }
  for (const k of Object.keys(result)) {
    result[Number(k)] = round2(result[Number(k)]);
  }
  return result;
}

export function getCompOffSummary(employeeId: number, asOfDate?: string) {
  const db = getDb();
  const ref = asOfDate || todayIso();
  const rows = db
    .prepare(
      `SELECT id, worked_date, comp_off_earned, comp_off_utilised, expiry_date
       FROM hr_compoffrecord
       WHERE employee_id = ? AND approval_status = 'Approved'
       ORDER BY worked_date ASC, id ASC`
    )
    .all(employeeId) as Array<{
      id: number;
      worked_date: string;
      comp_off_earned: number;
      comp_off_utilised: number;
      expiry_date: string | null;
    }>;

  const appRow = db
    .prepare(
      `SELECT COALESCE(SUM(number_of_days), 0) AS total FROM hr_leaveapplication
       WHERE employee_id = ? AND leave_type = 'Comp Off' AND approval_status = 'Approved'`
    )
    .get(employeeId) as { total: number };
  let appPool = round2(Number(appRow?.total || 0));

  let earned = 0;
  let directUtilised = 0;
  let expired = 0;
  for (const rec of rows) {
    const e = Number(rec.comp_off_earned || 0);
    const u = Number(rec.comp_off_utilised || 0);
    earned += e;
    directUtilised += u;
    let rem = Math.max(0, round2(e - u));
    const isExpired = Boolean(rec.expiry_date && ref > rec.expiry_date);
    if (!isExpired && appPool > 0 && rem > 0) {
      const consume = Math.min(rem, appPool);
      rem = round2(rem - consume);
      appPool = round2(appPool - consume);
    }
    if (isExpired) {
      expired += rem;
    }
  }
  const utilised = round2(directUtilised + round2(Number(appRow?.total || 0)));
  const balance = Math.max(0, round2(earned - utilised - expired));
  return {
    earned: round2(earned),
    utilised,
    expired: round2(expired),
    balance,
  };
}

export function getUpcomingCompOffExpiries(asOfDate?: string, daysAhead = 14) {
  const db = getDb();
  const ref = asOfDate || todayIso();
  const refDt = parseIsoDate(ref) || new Date();
  const limDt = new Date(refDt);
  limDt.setDate(limDt.getDate() + daysAhead);
  const limIso = toIsoDate(limDt);

  const rows = db
    .prepare(
      `SELECT c.*, e.employee_id AS emp_code, e.full_name, e.department
       FROM hr_compoffrecord c JOIN hr_employee e ON e.id = c.employee_id
       WHERE e.is_deleted = 0 AND c.approval_status = 'Approved'
         AND c.expiry_date IS NOT NULL AND c.expiry_date >= ? AND c.expiry_date <= ?
         AND (c.comp_off_earned - c.comp_off_utilised) > 0
       ORDER BY c.expiry_date ASC`
    )
    .all(ref, limIso) as Array<Record<string, any>>;

  return rows.map((r) => {
    const expDt = parseIsoDate(r.expiry_date) || refDt;
    const daysLeft = Math.round((expDt.getTime() - refDt.getTime()) / 86400000);
    return {
      id: r.id,
      employee_pk: r.employee_id,
      employee_id: r.emp_code,
      full_name: r.full_name,
      department: r.department || "",
      worked_date: r.worked_date,
      expiry_date: r.expiry_date,
      remaining_days: round2(Math.max(0, Number(r.comp_off_earned || 0) - Number(r.comp_off_utilised || 0))),
      days_left: daysLeft,
    };
  });
}

function getCompOffMonthlyLedger(employeeId: number, year: number): LedgerMonthRow[] {
  const db = getDb();
  const jan1 = `${year}-01-01`;
  const priorRows = db
    .prepare(
      `SELECT comp_off_earned, comp_off_utilised, availed_date, expiry_date
       FROM hr_compoffrecord
       WHERE employee_id = ? AND approval_status = 'Approved' AND worked_date < ?`
    )
    .all(employeeId, jan1) as Array<any>;

  let priorBal = 0;
  for (const rec of priorRows) {
    if (rec.expiry_date && rec.expiry_date < jan1) continue;
    const utilBefore = rec.availed_date && rec.availed_date < jan1 ? Number(rec.comp_off_utilised || 0) : 0;
    priorBal += Math.max(0, Number(rec.comp_off_earned || 0) - utilBefore);
  }

  const earnedM: Record<number, number> = {};
  const utilisedM: Record<number, number> = {};
  const expiredM: Record<number, number> = {};
  for (let m = 1; m <= 12; m++) {
    earnedM[m] = 0;
    utilisedM[m] = 0;
    expiredM[m] = 0;
  }

  const yrStart = `${year}-01-01`;
  const yrEnd = `${year}-12-31`;

  for (const rec of db
    .prepare(
      `SELECT worked_date, comp_off_earned FROM hr_compoffrecord
       WHERE employee_id = ? AND approval_status = 'Approved' AND worked_date BETWEEN ? AND ?`
    )
    .all(employeeId, yrStart, yrEnd) as Array<any>) {
    const dt = parseIsoDate(rec.worked_date);
    if (dt) earnedM[dt.getMonth() + 1] += Number(rec.comp_off_earned || 0);
  }

  for (const rec of db
    .prepare(
      `SELECT availed_date, comp_off_utilised FROM hr_compoffrecord
       WHERE employee_id = ? AND approval_status = 'Approved' AND availed_date BETWEEN ? AND ?`
    )
    .all(employeeId, yrStart, yrEnd) as Array<any>) {
    const dt = parseIsoDate(rec.availed_date);
    if (dt) utilisedM[dt.getMonth() + 1] += Number(rec.comp_off_utilised || 0);
  }

  for (const app of db
    .prepare(
      `SELECT from_date, to_date, number_of_days, lop_converted_days FROM hr_leaveapplication
       WHERE employee_id = ? AND leave_type = 'Comp Off' AND approval_status = 'Approved'
         AND substr(from_date,1,4) <= ? AND substr(to_date,1,4) >= ?`
    )
    .all(employeeId, String(year), String(year)) as Array<any>) {
    const split = splitLeaveDaysByMonth(app, year);
    for (const [m, d] of Object.entries(split)) {
      utilisedM[Number(m)] += d;
    }
  }

  const today = todayIso();
  for (const rec of db
    .prepare(
      `SELECT expiry_date, comp_off_earned, comp_off_utilised FROM hr_compoffrecord
       WHERE employee_id = ? AND approval_status = 'Approved' AND expiry_date BETWEEN ? AND ?`
    )
    .all(employeeId, yrStart, yrEnd) as Array<any>) {
    if (today > rec.expiry_date) {
      const dt = parseIsoDate(rec.expiry_date);
      if (dt) {
        expiredM[dt.getMonth() + 1] += Math.max(0, Number(rec.comp_off_earned || 0) - Number(rec.comp_off_utilised || 0));
      }
    }
  }

  const ledger: LedgerMonthRow[] = [];
  let runningOpen = round2(priorBal);
  for (let m = 1; m <= 12; m++) {
    const cred = round2(earnedM[m]);
    const util = round2(utilisedM[m]);
    const exp = round2(expiredM[m]);
    const avail = round2(runningOpen + cred);
    const closing = round2(avail - util - exp);
    ledger.push({
      month: m,
      opening_balance: runningOpen,
      credited: cred,
      available: avail,
      utilised: util,
      expired: exp,
      closing_balance: closing,
    });
    runningOpen = closing;
  }
  return ledger;
}

export function getEmployeeMonthlyLedger(employeeId: number, leaveType: string, year: number): LedgerMonthRow[] {
  if (leaveType === "Comp Off") {
    return getCompOffMonthlyLedger(employeeId, year);
  }
  const db = getDb();
  const openObj = db
    .prepare("SELECT opening_balance FROM hr_leaveopeningbalance WHERE employee_id = ? AND leave_type = ? AND year = ?")
    .get(employeeId, leaveType, year) as { opening_balance: number } | undefined;
  const yearOpening = round2(Number(openObj?.opening_balance || 0));

  const creditsByMonth: Record<number, number> = {};
  const utilisedByMonth: Record<number, number> = {};
  for (let m = 1; m <= 12; m++) {
    creditsByMonth[m] = 0;
    utilisedByMonth[m] = 0;
  }

  const creditRows = db
    .prepare(
      `SELECT month, SUM(credits) AS total FROM hr_leavecredit
       WHERE employee_id = ? AND leave_type = ? AND year = ?
       GROUP BY month`
    )
    .all(employeeId, leaveType, year) as Array<{ month: number; total: number }>;
  for (const r of creditRows) {
    if (r.month >= 1 && r.month <= 12) {
      creditsByMonth[r.month] = round2(Number(r.total || 0));
    }
  }

  const apps = db
    .prepare(
      `SELECT from_date, to_date, number_of_days, lop_converted_days FROM hr_leaveapplication
       WHERE employee_id = ? AND leave_type = ? AND approval_status = 'Approved'
         AND CAST(substr(from_date,1,4) AS INTEGER) <= ? AND CAST(substr(to_date,1,4) AS INTEGER) >= ?`
    )
    .all(employeeId, leaveType, year, year) as Array<any>;

  for (const app of apps) {
    const split = splitLeaveDaysByMonth(app, year);
    for (const [m, d] of Object.entries(split)) {
      utilisedByMonth[Number(m)] = round2(utilisedByMonth[Number(m)] + d);
    }
  }

  const ledger: LedgerMonthRow[] = [];
  let runningOpen = yearOpening;
  for (let m = 1; m <= 12; m++) {
    const newCred = round2(creditsByMonth[m]);
    const avail = round2(runningOpen + newCred);
    const util = round2(utilisedByMonth[m]);
    const closing = round2(avail - util);
    ledger.push({
      month: m,
      opening_balance: runningOpen,
      credited: newCred,
      available: avail,
      utilised: util,
      closing_balance: closing,
    });
    runningOpen = closing;
  }
  return ledger;
}

export function getEmployeeLeaveBalance(employeeId: number, leaveType: string, year: number, upToMonth = 12) {
  if (leaveType === "Comp Off") {
    const summary = getCompOffSummary(employeeId);
    return {
      opening: 0,
      credited: summary.earned,
      available: summary.earned,
      utilised: summary.utilised,
      expired: summary.expired,
      balance: summary.balance,
    };
  }
  const ledger = getEmployeeMonthlyLedger(employeeId, leaveType, year);
  const clamped = Math.max(0, Math.min(11, upToMonth - 1));
  const totalCredited = round2(ledger.slice(0, upToMonth).reduce((s, r) => s + r.credited, 0));
  const totalUtilised = round2(ledger.slice(0, upToMonth).reduce((s, r) => s + r.utilised, 0));
  const yearOpening = ledger[0].opening_balance;
  return {
    opening: yearOpening,
    credited: totalCredited,
    available: round2(yearOpening + totalCredited),
    utilised: totalUtilised,
    expired: 0,
    balance: ledger[clamped].closing_balance,
  };
}

export function checkLeaveShortfall(employeeId: number, leaveType: string, days: number, year: number) {
  const db = getDb();
  const policy = db.prepare("SELECT * FROM hr_leavepolicy WHERE code = ?").get(leaveType) as Record<string, any> | undefined;
  if (!policy || !policy.requires_balance_check || leaveType === "LOP" || leaveType === "OD") {
    return { insufficient: false, balance: null as number | null, shortfall: 0 };
  }

  if (leaveType === "SCL") {
    const hasCredit = db
      .prepare("SELECT 1 FROM hr_leavecredit WHERE employee_id = ? AND leave_type = 'SCL' AND year = ? LIMIT 1")
      .get(employeeId, year);
    const hasOpen = db
      .prepare("SELECT 1 FROM hr_leaveopeningbalance WHERE employee_id = ? AND leave_type = 'SCL' AND year = ? LIMIT 1")
      .get(employeeId, year);
    if (Number(policy.annual_credit || 0) <= 0 && Number(policy.monthly_credit || 0) <= 0 && !hasCredit && !hasOpen) {
      return { insufficient: false, balance: null as number | null, shortfall: 0 };
    }
  }

  const info = getEmployeeLeaveBalance(employeeId, leaveType, year);
  if (days > info.balance) {
    return {
      insufficient: true,
      balance: info.balance,
      shortfall: round2(days - Math.max(0, info.balance)),
    };
  }
  return { insufficient: false, balance: info.balance, shortfall: 0 };
}

export function syncAttendanceSideEffects(attendanceId: number, actorId: number | null = null): void {
  const db = getDb();
  const att = db.prepare("SELECT * FROM hr_dailyattendance WHERE id = ?").get(attendanceId) as Record<string, any> | undefined;
  if (!att) return;
  const now = nowIso();
  const dt = parseIsoDate(att.date);
  const year = dt ? dt.getFullYear() : new Date().getFullYear();
  const month = dt ? dt.getMonth() + 1 : 1;

  if (att.attendance_status === "Loss of Pay (LOP)" || att.attendance_status === "Half Day LOP") {
    const days = att.attendance_status === "Half Day LOP" ? 0.5 : 1.0;
    const existingLop = db.prepare("SELECT id FROM hr_loprecord WHERE attendance_ref_id = ?").get(att.id) as { id: number } | undefined;
    if (existingLop) {
      db.prepare(
        `UPDATE hr_loprecord SET employee_id = ?, date = ?, month = ?, year = ?, days = ?, reason = ?, remarks = ?, source = 'Daily Attendance', updated_at = ? WHERE id = ?`
      ).run(att.employee_id, att.date, month, year, days, att.attendance_status, att.remarks || "Recorded via Daily Attendance", now, existingLop.id);
    } else {
      db.prepare(
        `INSERT INTO hr_loprecord (employee_id, date, month, year, days, reason, remarks, source, attendance_ref_id, created_by_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'Daily Attendance', ?, ?, ?, ?)`
      ).run(att.employee_id, att.date, month, year, days, att.attendance_status, att.remarks || "Recorded via Daily Attendance", att.id, actorId, now, now);
    }
  } else {
    db.prepare("DELETE FROM hr_loprecord WHERE attendance_ref_id = ?").run(att.id);
  }

  const mapped = STATUS_TO_LEAVE_INFO[att.attendance_status];
  const existingSynced = db
    .prepare(
      `SELECT id FROM hr_leaveapplication WHERE employee_id = ? AND from_date = ? AND to_date = ? AND source = 'Daily Attendance'`
    )
    .get(att.employee_id, att.date, att.date) as { id: number } | undefined;

  if (mapped) {
    const alreadyCovered = db
      .prepare(
        `SELECT id FROM hr_leaveapplication
         WHERE employee_id = ? AND leave_type = ? AND approval_status = 'Approved'
           AND from_date <= ? AND to_date >= ? AND source != 'Daily Attendance' LIMIT 1`
      )
      .get(att.employee_id, mapped.leaveType, att.date, att.date);

    if (alreadyCovered) {
      if (existingSynced) db.prepare("DELETE FROM hr_leaveapplication WHERE id = ?").run(existingSynced.id);
      return;
    }

    const dayUnit = mapped.days === 0.5 ? "Half Day" : "Full Day";
    if (existingSynced) {
      db.prepare(
        `UPDATE hr_leaveapplication SET leave_type = ?, number_of_days = ?, day_unit = ?, remarks = ?, approval_status = 'Approved', updated_at = ? WHERE id = ?`
      ).run(mapped.leaveType, mapped.days, dayUnit, att.remarks || "", now, existingSynced.id);
    } else {
      db.prepare(
        `INSERT INTO hr_leaveapplication (employee_id, leave_type, from_date, to_date, day_unit, number_of_days, reason, approval_status, lop_converted_days, hr_confirmed_lop, remarks, source, entry_date, created_by_id, approved_by_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'Approved', 0, 0, ?, 'Daily Attendance', ?, ?, ?, ?, ?)`
      ).run(
        att.employee_id,
        mapped.leaveType,
        att.date,
        att.date,
        dayUnit,
        mapped.days,
        `Daily Attendance: ${att.attendance_status}`,
        att.remarks || "",
        att.date,
        actorId,
        actorId,
        now,
        now
      );
    }
  } else if (existingSynced) {
    db.prepare("DELETE FROM hr_leaveapplication WHERE id = ?").run(existingSynced.id);
  }
}

export function clearAttendanceSideEffects(employeeId: number, attDate: string, attendanceId?: number): void {
  const db = getDb();
  if (attendanceId) {
    db.prepare("DELETE FROM hr_loprecord WHERE attendance_ref_id = ?").run(attendanceId);
  }
  db.prepare(
    `DELETE FROM hr_leaveapplication WHERE employee_id = ? AND from_date = ? AND to_date = ? AND source = 'Daily Attendance'`
  ).run(employeeId, attDate, attDate);
}

export function syncLeaveApplicationLopSideEffects(leaveId: number, actorId: number | null = null): void {
  const db = getDb();
  const app = db.prepare("SELECT * FROM hr_leaveapplication WHERE id = ?").get(leaveId) as Record<string, any> | undefined;
  if (!app) return;
  const now = nowIso();

  if (app.approval_status === "Approved") {
    let lopDays = 0;
    let reason = "";
    let src = "Manual";
    if (app.leave_type === "LOP") {
      lopDays = Number(app.number_of_days || 0);
      reason = app.reason || "Recorded as LOP Leave";
      src = "Manual";
    } else if (Number(app.lop_converted_days || 0) > 0) {
      lopDays = Number(app.lop_converted_days);
      reason = `HR-confirmed LOP conversion from ${app.leave_type}`;
      src = "Leave Conversion";
    } else {
      db.prepare("DELETE FROM hr_loprecord WHERE leave_ref_id = ?").run(app.id);
      return;
    }

    const dt = parseIsoDate(app.from_date) || new Date();
    const year = dt.getFullYear();
    const month = dt.getMonth() + 1;
    const existing = db.prepare("SELECT id FROM hr_loprecord WHERE leave_ref_id = ?").get(app.id) as { id: number } | undefined;
    if (existing) {
      db.prepare(
        `UPDATE hr_loprecord SET employee_id = ?, date = ?, month = ?, year = ?, days = ?, reason = ?, remarks = ?, source = ?, updated_at = ? WHERE id = ?`
      ).run(app.employee_id, app.from_date, month, year, lopDays, reason, app.remarks || "", src, now, existing.id);
    } else {
      db.prepare(
        `INSERT INTO hr_loprecord (employee_id, date, month, year, days, reason, remarks, source, leave_ref_id, created_by_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(app.employee_id, app.from_date, month, year, lopDays, reason, app.remarks || "", src, app.id, actorId, now, now);
    }
  } else {
    db.prepare("DELETE FROM hr_loprecord WHERE leave_ref_id = ?").run(app.id);
  }
}

export function addMonths(d: Date, months: number): Date {
  const totalM = d.getMonth() + months;
  const ty = d.getFullYear() + Math.floor(totalM / 12);
  const tm = ((totalM % 12) + 12) % 12;
  const maxDay = new Date(ty, tm + 1, 0).getDate();
  return new Date(ty, tm, Math.min(d.getDate(), maxDay));
}

export function computeMonthlyClDates(doj: Date, firstMonthRule: string): Date[] {
  const firstAnniv = addMonths(doj, 12);
  const annivYm = firstAnniv.getFullYear() * 100 + (firstAnniv.getMonth() + 1);
  const dates: Date[] = [];

  if (firstMonthRule === "joining_month") {
    const dojYm = doj.getFullYear() * 100 + (doj.getMonth() + 1);
    if (dojYm < annivYm) dates.push(new Date(doj));
    let cur = new Date(doj.getFullYear(), doj.getMonth(), 1);
    for (let i = 0; i < 12; i++) {
      cur = addMonths(cur, 1);
      const curYm = cur.getFullYear() * 100 + (cur.getMonth() + 1);
      if (curYm >= annivYm) break;
      dates.push(cur);
    }
  } else {
    for (let k = 1; k < 12; k++) {
      const cand = addMonths(doj, k);
      const candYm = cand.getFullYear() * 100 + (cand.getMonth() + 1);
      if (candYm >= annivYm || cand >= firstAnniv) break;
      dates.push(cand);
    }
  }
  return dates;
}

export function getCompletedServiceInfo(
  dojStr: string | null | undefined,
  asOfDateStr?: string,
  firstMonthRule = "after_first_month"
) {
  const ref = parseIsoDate(asOfDateStr || todayIso()) || new Date();
  const doj = parseIsoDate(dojStr);
  if (!doj) {
    return {
      years: 0,
      months: 0,
      days: 0,
      duration_label: "DOJ Not Set",
      completed_one_year: false,
      credit_method: "DOJ Required",
      eligibility_label: "Set Date of Joining",
      first_anniversary: null as string | null,
      next_cl_credit_date: null as string | null,
      next_cl_credit_amount: 0,
      next_cl_credit_method: "—",
      completing_one_year_soon: false,
    };
  }

  const firstAnniv = addMonths(doj, 12);
  if (ref < doj) {
    const firstDt = firstMonthRule === "joining_month" ? doj : addMonths(doj, 1);
    return {
      years: 0,
      months: 0,
      days: 0,
      duration_label: "Not Joined Yet",
      completed_one_year: false,
      credit_method: "Pending DOJ",
      eligibility_label: `Starts on ${fmtDateShort(doj)}`,
      first_anniversary: toIsoDate(firstAnniv),
      next_cl_credit_date: toIsoDate(firstDt),
      next_cl_credit_amount: 1,
      next_cl_credit_method: "Monthly",
      completing_one_year_soon: false,
    };
  }

  let y = ref.getFullYear() - doj.getFullYear();
  let m = ref.getMonth() - doj.getMonth();
  let d = ref.getDate() - doj.getDate();
  if (d < 0) {
    const prevLast = new Date(ref.getFullYear(), ref.getMonth(), 0).getDate();
    d += prevLast;
    m -= 1;
  }
  if (m < 0) {
    m += 12;
    y -= 1;
  }

  const parts: string[] = [];
  if (y) parts.push(`${y} Year${y !== 1 ? "s" : ""}`);
  if (m) parts.push(`${m} Month${m !== 1 ? "s" : ""}`);
  if (!y && (d || !parts.length)) parts.push(`${d} Day${d !== 1 ? "s" : ""}`);
  const durationLabel = parts.join(" ") || "0 Days";

  const completedOneYear = ref >= firstAnniv;
  const daysToAnniv = Math.floor((firstAnniv.getTime() - ref.getTime()) / 86400000);
  const completingSoon = !completedOneYear && daysToAnniv >= 0 && daysToAnniv <= 45;

  if (!completedOneYear) {
    const monthlyDates = computeMonthlyClDates(doj, firstMonthRule);
    const nextMonthly = monthlyDates.find((dt) => dt > ref);
    return {
      years: y,
      months: m,
      days: d,
      duration_label: durationLabel,
      completed_one_year: false,
      credit_method: "Monthly",
      eligibility_label: "Eligible (< 1 Yr: 1 CL/Month)",
      first_anniversary: toIsoDate(firstAnniv),
      next_cl_credit_date: toIsoDate(nextMonthly || firstAnniv),
      next_cl_credit_amount: nextMonthly ? 1 : 12,
      next_cl_credit_method: nextMonthly ? "Monthly" : "Annual",
      completing_one_year_soon: completingSoon,
    };
  }

  let n = 1;
  let nextAnniv = addMonths(doj, 12 * n);
  while (nextAnniv <= ref) {
    n += 1;
    nextAnniv = addMonths(doj, 12 * n);
  }
  return {
    years: y,
    months: m,
    days: d,
    duration_label: durationLabel,
    completed_one_year: true,
    credit_method: "Annual",
    eligibility_label: "Eligible (1+ Yr: 12 CL/Year)",
    first_anniversary: toIsoDate(firstAnniv),
    next_cl_credit_date: toIsoDate(nextAnniv),
    next_cl_credit_amount: 12,
    next_cl_credit_method: "Annual",
    completing_one_year_soon: false,
  };
}

export function previewAutomaticClCredits(asOfDateStr?: string, firstMonthRule?: string, effectiveFromStr?: string) {
  const db = getDb();
  const sys = db.prepare("SELECT * FROM hr_systemsetting WHERE id = 1").get() as Record<string, any>;
  const refStr = asOfDateStr || todayIso();
  const ref = parseIsoDate(refStr) || new Date();
  const rule = firstMonthRule || sys?.cl_first_month_rule || "after_first_month";
  const effFrom = parseIsoDate(effectiveFromStr || sys?.cl_auto_effective_from || `${ref.getFullYear()}-01-01`) || new Date(ref.getFullYear(), 0, 1);

  const employees = db
    .prepare(
      `SELECT * FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0 AND employee_status IN ('Active', 'On Notice') ${resolveEmployeeOrderClause()}`
    )
    .all() as Array<Record<string, any>>;

  const readyEvents: Array<any> = [];
  const skippedItems: Array<any> = [];
  const missingDoj: Array<any> = [];

  for (const emp of employees) {
    const doj = parseIsoDate(emp.date_of_joining);
    if (!doj) {
      missingDoj.push(emp);
      continue;
    }
    if (ref < doj) continue;
    const effStart = doj > effFrom ? doj : effFrom;
    if (effStart > ref) continue;

    const firstAnniv = addMonths(doj, 12);
    const annivYm = firstAnniv.getFullYear() * 100 + (firstAnniv.getMonth() + 1);
    const events: Array<any> = [];

    for (const dt of computeMonthlyClDates(doj, rule)) {
      if (dt >= effStart && dt <= ref) {
        const y = dt.getFullYear();
        const m = dt.getMonth() + 1;
        events.push({
          employee_pk: emp.id,
          employee_id: emp.employee_id,
          full_name: emp.full_name,
          year: y,
          month: m,
          credit_date: toIsoDate(dt),
          credits: 1,
          source: "Monthly Policy",
          unique_key: `AUTO_CL_M_${emp.id}_${y}_${String(m).padStart(2, "0")}`,
          remarks: `Auto Monthly CL (1st year, DOJ ${fmtDateShort(doj)})`,
        });
      }
    }

    let annivNum = 1;
    while (true) {
      const annivDt = addMonths(doj, 12 * annivNum);
      if (annivDt > ref) break;
      if (annivDt >= effStart) {
        const y = annivDt.getFullYear();
        const m = annivDt.getMonth() + 1;
        const ordinal = annivNum === 1 ? "1st" : annivNum === 2 ? "2nd" : annivNum === 3 ? "3rd" : `${annivNum}th`;
        events.push({
          employee_pk: emp.id,
          employee_id: emp.employee_id,
          full_name: emp.full_name,
          year: y,
          month: m,
          credit_date: toIsoDate(annivDt),
          credits: 12,
          source: "Annual Policy",
          unique_key: `AUTO_CL_A_${emp.id}_${y}_${String(m).padStart(2, "0")}_${annivNum}`,
          remarks: `Auto Annual CL (${ordinal} service anniversary, DOJ ${fmtDateShort(doj)})`,
        });
      }
      annivNum += 1;
    }

    for (const ev of events) {
      const byKey = db.prepare("SELECT id FROM hr_leavecredit WHERE unique_key = ?").get(ev.unique_key);
      if (byKey) {
        skippedItems.push({ ...ev, reason: "Already synced (unique key present)" });
        continue;
      }
      const existingMonth = db
        .prepare("SELECT id FROM hr_leavecredit WHERE employee_id = ? AND leave_type = 'CL' AND year = ? AND month = ? LIMIT 1")
        .get(emp.id, ev.year, ev.month);
      if (existingMonth) {
        skippedItems.push({ ...ev, reason: "Historical/manual CL credit already exists for month" });
        continue;
      }
      const evYm = ev.year * 100 + ev.month;
      const annualExists = db
        .prepare(
          "SELECT id FROM hr_leavecredit WHERE employee_id = ? AND leave_type = 'CL' AND year = ? AND month = ? AND source = 'Annual Policy' LIMIT 1"
        )
        .get(emp.id, ev.year, ev.month);
      if (ev.source === "Monthly Policy" && (evYm === annivYm || annualExists)) {
        skippedItems.push({ ...ev, reason: "Blocked monthly/annual overlap on anniversary" });
        continue;
      }
      readyEvents.push(ev);
    }
  }

  return {
    as_of_date: refStr,
    first_month_rule: rule,
    effective_from: toIsoDate(effFrom),
    ready_events: readyEvents,
    skipped_items: skippedItems,
    missing_doj: missingDoj,
    ready_count: readyEvents.length,
    skipped_count: skippedItems.length,
    missing_doj_count: missingDoj.length,
  };
}

export function syncAutomaticClCredits(asOfDateStr?: string, actorId: number | null = null, actorUsername = "System (Auto CL Policy)", force = false) {
  const db = getDb();
  const sys = db.prepare("SELECT * FROM hr_systemsetting WHERE id = 1").get() as Record<string, any>;
  if (!force && !sys?.cl_auto_credit_enabled) {
    return { enabled: false, created: 0, skipped: 0, missing_doj: 0 };
  }
  const refStr = asOfDateStr || todayIso();
  const refYear = Number(refStr.slice(0, 4));
  const preview = previewAutomaticClCredits(
    refStr,
    sys?.cl_first_month_rule || "after_first_month",
    sys?.cl_auto_effective_from || `${refYear}-01-01`
  );

  let created = 0;
  const now = nowIso();
  const runTx = db.transaction(() => {
    for (const ev of preview.ready_events) {
      if (db.prepare("SELECT id FROM hr_leavecredit WHERE unique_key = ?").get(ev.unique_key)) continue;
      if (
        db
          .prepare("SELECT id FROM hr_leavecredit WHERE employee_id = ? AND leave_type = 'CL' AND year = ? AND month = ? LIMIT 1")
          .get(ev.employee_pk, ev.year, ev.month)
      ) {
        continue;
      }
      db.prepare(
        `INSERT INTO hr_leavecredit (employee_id, leave_type, year, month, credit_date, credits, source, unique_key, remarks, created_by_id, created_at)
         VALUES (?, 'CL', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(ev.employee_pk, ev.year, ev.month, ev.credit_date, ev.credits, ev.source, ev.unique_key, ev.remarks, actorId, now);
      created += 1;
    }
    if (created > 0) {
      db.prepare(
        `INSERT INTO hr_auditlog (user_id, username_snapshot, action, model_name, object_id, summary, created_at)
         VALUES (?, ?, 'CREATE', 'LeaveCredit', 'AUTO_CL', ?, ?)`
      ).run(
        actorId,
        actorUsername,
        `Auto-credited ${created} CL entry(s) up to ${preview.as_of_date} (skipped ${preview.skipped_count} existing)`,
        now
      );
    }
  });
  runTx();

  return {
    enabled: true,
    created,
    skipped: preview.skipped_count,
    missing_doj: preview.missing_doj_count,
  };
}

export function applyYearEndCarryForward(fromYear: number, toYear: number) {
  const db = getDb();
  const policies = db.prepare("SELECT * FROM hr_leavepolicy WHERE is_active = 1").all() as Array<Record<string, any>>;
  const emps = db.prepare("SELECT id FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0 AND employee_status = 'Active'").all() as Array<{ id: number }>;
  const now = nowIso();
  let updatedCount = 0;
  let lapsedCount = 0;

  const tx = db.transaction(() => {
    for (const pol of policies) {
      if (pol.code === "Comp Off" || pol.code === "LOP") continue;
      if (!pol.allow_carry_forward && pol.code !== "CL") continue;
      for (const emp of emps) {
        const closing = getEmployeeLeaveBalance(emp.id, pol.code, fromYear).balance;
        let carry = 0;
        let note = "";
        if (pol.allow_carry_forward) {
          carry = Math.max(0, closing);
          if (Number(pol.max_carry_forward || 0) > 0) {
            carry = Math.min(carry, Number(pol.max_carry_forward));
          }
          note = `Carried forward from ${fromYear} (Policy max: ${pol.max_carry_forward})`;
        } else {
          const lapsed = Math.max(0, closing);
          note = `Unused ${pol.code} (${lapsed}) expired/lapsed after ${fromYear} per policy`;
          if (lapsed > 0) lapsedCount += 1;
        }
        const existing = db
          .prepare("SELECT id FROM hr_leaveopeningbalance WHERE employee_id = ? AND leave_type = ? AND year = ?")
          .get(emp.id, pol.code, toYear) as { id: number } | undefined;
        if (existing) {
          db.prepare("UPDATE hr_leaveopeningbalance SET opening_balance = ?, notes = ?, updated_at = ? WHERE id = ?").run(
            carry,
            note,
            now,
            existing.id
          );
        } else {
          db.prepare(
            "INSERT INTO hr_leaveopeningbalance (employee_id, leave_type, year, opening_balance, notes, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
          ).run(emp.id, pol.code, toYear, carry, note, now);
        }
        updatedCount += 1;
      }
    }
  });
  tx();
  return { updated_records: updatedCount, lapsed_records: lapsedCount };
}

export function buildMonthlyAttendanceReport(year: number, month: number, department = "", search = "") {
  const db = getDb();
  let sql = `SELECT e.*, r.last_working_date FROM hr_employee e
             LEFT JOIN hr_resignedemployee r ON r.employee_id = e.id
             WHERE e.is_deleted = 0 AND e.is_archived = 0`;
  const params: any[] = [];
  if (department) {
    sql += " AND lower(e.department) = lower(?)";
    params.push(department);
  }
  if (search) {
    sql += " AND (e.full_name LIKE ? OR e.employee_id LIKE ?)";
    params.push(`%${search}%`, `%${search}%`);
  }
  sql += ` ${resolveEmployeeOrderClause(undefined, "e")}`;
  const emps = db.prepare(sql).all(...params) as Array<Record<string, any>>;

  const rows: Array<any> = [];
  let idx = 0;
  for (const emp of emps) {
    if (emp.employee_status === "Resigned" && emp.last_working_date) {
      const lwd = parseIsoDate(emp.last_working_date);
      if (lwd && (lwd.getFullYear() < year || (lwd.getFullYear() === year && lwd.getMonth() + 1 < month))) {
        const hasLeave = db
          .prepare(
            `SELECT 1 FROM hr_leaveapplication WHERE employee_id = ? AND CAST(substr(from_date,1,4) AS INTEGER) = ? AND CAST(substr(from_date,6,2) AS INTEGER) = ? LIMIT 1`
          )
          .get(emp.id, year, month);
        const hasLop = db.prepare("SELECT 1 FROM hr_loprecord WHERE employee_id = ? AND year = ? AND month = ? LIMIT 1").get(emp.id, year, month);
        if (!hasLeave && !hasLop) continue;
      }
    }
    idx += 1;
    const cl = getEmployeeMonthlyLedger(emp.id, "CL", year)[month - 1];
    const el = getEmployeeMonthlyLedger(emp.id, "EL", year)[month - 1];
    const co = getEmployeeMonthlyLedger(emp.id, "Comp Off", year)[month - 1];
    const pl = getEmployeeMonthlyLedger(emp.id, "PL", year)[month - 1].utilised;
    const rh = getEmployeeMonthlyLedger(emp.id, "RH", year)[month - 1].utilised;
    const scl = getEmployeeMonthlyLedger(emp.id, "SCL", year)[month - 1].utilised;

    const lopRow = db
      .prepare("SELECT COALESCE(SUM(days), 0) AS total FROM hr_loprecord WHERE employee_id = ? AND year = ? AND month = ?")
      .get(emp.id, year, month) as { total: number };
    const lopDays = round2(Number(lopRow?.total || 0));
    const totalLeave = round2(cl.utilised + co.utilised + el.utilised + pl + rh + scl + lopDays);

    const remarksParts: string[] = [];
    if (emp.employee_status === "Resigned" && emp.last_working_date) {
      const lwd = parseIsoDate(emp.last_working_date);
      if (lwd && lwd.getFullYear() === year && lwd.getMonth() + 1 === month) {
        remarksParts.push(`Resigned on ${fmtDateShort(lwd)}`);
      }
    }
    if (scl > 0) remarksParts.push(`SCL: ${scl}`);

    rows.push({
      sl_no: idx,
      employee_pk: emp.id,
      employee_id: emp.employee_id,
      employee_name: emp.full_name,
      department: emp.department || "",
      cl_opening: cl.opening_balance,
      cl_credited: cl.credited,
      cl_utilised: cl.utilised,
      cl_balance: cl.closing_balance,
      comp_off_earned: co.credited,
      comp_off_utilised: co.utilised,
      comp_off_balance: co.closing_balance,
      el_opening: el.opening_balance,
      el_credited: el.credited,
      el_utilised: el.utilised,
      el_balance: el.closing_balance,
      pl_taken: pl,
      rh_taken: rh,
      lop_days: lopDays,
      total_leave_days: totalLeave,
      remarks: remarksParts.join("; "),
    });
  }
  return rows;
}

export function buildAnnualLeaveSummary(year: number, department = "", search = "") {
  const db = getDb();
  let sql = "SELECT * FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0";
  const params: any[] = [];
  if (department) {
    sql += " AND lower(department) = lower(?)";
    params.push(department);
  }
  if (search) {
    sql += " AND (full_name LIKE ? OR employee_id LIKE ?)";
    params.push(`%${search}%`, `%${search}%`);
  }
  sql += ` ${resolveEmployeeOrderClause()}`;
  const emps = db.prepare(sql).all(...params) as Array<Record<string, any>>;

  return emps.map((emp) => {
    const clLedger = getEmployeeMonthlyLedger(emp.id, "CL", year);
    const elLedger = getEmployeeMonthlyLedger(emp.id, "EL", year);
    const coLedger = getEmployeeMonthlyLedger(emp.id, "Comp Off", year);
    const plLedger = getEmployeeMonthlyLedger(emp.id, "PL", year);
    const rhLedger = getEmployeeMonthlyLedger(emp.id, "RH", year);

    const clCred = round2(clLedger[0].opening_balance + clLedger.reduce((s, r) => s + r.credited, 0));
    const clUtil = round2(clLedger.reduce((s, r) => s + r.utilised, 0));
    const clBal = clLedger[11].closing_balance;

    const elCred = round2(elLedger[0].opening_balance + elLedger.reduce((s, r) => s + r.credited, 0));
    const elUtil = round2(elLedger.reduce((s, r) => s + r.utilised, 0));
    const elBal = elLedger[11].closing_balance;

    const coCred = round2(coLedger[0].opening_balance + coLedger.reduce((s, r) => s + r.credited, 0));
    const coUtil = round2(coLedger.reduce((s, r) => s + r.utilised, 0));
    const coBal = coLedger[11].closing_balance;

    const plTotal = round2(plLedger.reduce((s, r) => s + r.utilised, 0));
    const rhTotal = round2(rhLedger.reduce((s, r) => s + r.utilised, 0));
    const lopRow = db
      .prepare("SELECT COALESCE(SUM(days), 0) AS total FROM hr_loprecord WHERE employee_id = ? AND year = ?")
      .get(emp.id, year) as { total: number };
    const lopTotal = round2(Number(lopRow?.total || 0));
    const overall = round2(clUtil + elUtil + coUtil + plTotal + rhTotal + lopTotal);

    return {
      employee_pk: emp.id,
      employee_id: emp.employee_id,
      employee_name: emp.full_name,
      department: emp.department || "",
      status: emp.employee_status,
      total_cl_credited: clCred,
      total_cl_utilised: clUtil,
      cl_balance: clBal,
      total_el_credited: elCred,
      total_el_utilised: elUtil,
      el_balance: elBal,
      total_comp_off_earned: coCred,
      total_comp_off_utilised: coUtil,
      comp_off_balance: coBal,
      total_pl: plTotal,
      total_rh: rhTotal,
      total_lop: lopTotal,
      overall_leave_days: overall,
    };
  });
}
