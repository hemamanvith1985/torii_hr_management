import fs from "node:fs";
import path from "node:path";
import { getDb, getPaths } from "../db/connection.js";
import type { AuthUserSummary } from "../utils/audit.js";
import { logAudit } from "../utils/audit.js";
import { fmtDateShort, nowIso, todayIso } from "../utils/format.js";
import { clearAttendanceSideEffects, syncAttendanceSideEffects, syncLeaveApplicationLopSideEffects } from "./leaveEngine.js";
import { refreshSavedMonthlyStatementIfAny } from "./monthlyStatement.js";

export const MODULE_LABELS: Record<string, string> = {
  employees: "Employee Management",
  daily_attendance: "Daily Attendance",
  leave: "Leave Management",
  comp_off: "Comp Off",
  lop: "LOP Management",
  monthly_hr_statement: "Monthly HR Statement",
  annual_reports: "Annual Reports",
  resigned: "Resigned Employees",
  documents: "Employee Documents",
  salary: "Salary Details",
  leave_policy: "Leave Policy Settings",
};

function createBinItem(
  moduleKey: string,
  modelName: string,
  objectPk: string | number,
  displayTitle: string,
  detailsSummary: string,
  snapshot: Record<string, unknown>,
  actor?: AuthUserSummary | null
) {
  const db = getDb();
  const now = nowIso();
  const res = db
    .prepare(
      `INSERT INTO hr_recyclebinitem (module_key, module_label, model_name, object_pk, display_title, details_summary, snapshot, deleted_by_id, username_snapshot, deleted_at, is_restored, is_permanently_deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`
    )
    .run(
      moduleKey,
      MODULE_LABELS[moduleKey] || moduleKey,
      modelName,
      String(objectPk),
      displayTitle.slice(0, 255),
      detailsSummary,
      JSON.stringify(snapshot),
      actor?.id ?? null,
      actor?.username || "",
      now
    );

  logAudit(actor, "DELETE", modelName, String(objectPk), `Moved to Recycle Bin: ${displayTitle} (${detailsSummary})`);
  return Number(res.lastInsertRowid);
}

export function softDeleteEmployee(empId: number, actor?: AuthUserSummary | null) {
  const db = getDb();
  const emp = db.prepare("SELECT * FROM hr_employee WHERE id = ? AND is_deleted = 0").get(empId) as Record<string, any> | undefined;
  if (!emp) throw new Error("Employee not found.");
  const snap = {
    employee_pk: emp.id,
    employee_id: emp.employee_id,
    full_name: emp.full_name,
    department: emp.department,
    designation: emp.designation,
    date_of_joining: emp.date_of_joining,
    employee_status: emp.employee_status,
    photo_filename: emp.photo_filename,
    is_archived: Boolean(emp.is_archived),
  };
  const now = nowIso();
  db.prepare("UPDATE hr_employee SET is_deleted = 1, deleted_at = ?, updated_at = ? WHERE id = ?").run(now, now, emp.id);
  return createBinItem(
    "employees",
    "Employee",
    emp.id,
    `${emp.employee_id} - ${emp.full_name}`,
    `Dept: ${emp.department || "—"} | Designation: ${emp.designation || "—"} | Status: ${emp.employee_status}`,
    snap,
    actor
  );
}

export function softDeleteAttendance(attId: number, actor?: AuthUserSummary | null) {
  const db = getDb();
  const att = db
    .prepare(
      `SELECT a.*, e.employee_id AS emp_code, e.full_name FROM hr_dailyattendance a JOIN hr_employee e ON e.id = a.employee_id WHERE a.id = ?`
    )
    .get(attId) as Record<string, any> | undefined;
  if (!att) throw new Error("Attendance record not found.");
  const snap = {
    employee_pk: att.employee_id,
    emp_id: att.emp_code,
    emp_name: att.full_name,
    date: att.date,
    attendance_status: att.attendance_status,
    leave_type: att.leave_type,
    day_mode: att.day_mode,
    day_fraction: String(att.day_fraction),
    remarks: att.remarks,
  };
  const itemId = createBinItem(
    "daily_attendance",
    "DailyAttendance",
    att.id,
    `${att.emp_code} - ${att.full_name} (${fmtDateShort(att.date)})`,
    `Status: ${att.attendance_status} | Mode: ${att.day_mode} | Leave: ${att.leave_type || "None"}`,
    snap,
    actor
  );
  clearAttendanceSideEffects(att.employee_id, att.date, att.id);
  db.prepare("DELETE FROM hr_dailyattendance WHERE id = ?").run(att.id);
  return itemId;
}

export function softDeleteLeaveApplication(appId: number, actor?: AuthUserSummary | null) {
  const db = getDb();
  const app = db
    .prepare(
      `SELECT l.*, e.employee_id AS emp_code, e.full_name FROM hr_leaveapplication l JOIN hr_employee e ON e.id = l.employee_id WHERE l.id = ?`
    )
    .get(appId) as Record<string, any> | undefined;
  if (!app) throw new Error("Leave entry not found.");
  const snap = {
    employee_pk: app.employee_id,
    emp_id: app.emp_code,
    emp_name: app.full_name,
    leave_type: app.leave_type,
    from_date: app.from_date,
    to_date: app.to_date,
    day_unit: app.day_unit,
    number_of_days: String(app.number_of_days),
    reason: app.reason,
    approval_status: app.approval_status,
    lop_converted_days: String(app.lop_converted_days || 0),
    hr_confirmed_lop: Boolean(app.hr_confirmed_lop),
    remarks: app.remarks,
    source: app.source,
    entry_date: app.entry_date,
  };
  const itemId = createBinItem(
    "leave",
    "LeaveApplication",
    app.id,
    `Leave: ${app.emp_code} - ${app.leave_type} (${app.number_of_days}d)`,
    `Dates: ${app.from_date} to ${app.to_date} | Status: ${app.approval_status}`,
    snap,
    actor
  );
  db.prepare("DELETE FROM hr_leaveapplication WHERE id = ?").run(app.id);
  if (app.from_date) {
    refreshSavedMonthlyStatementIfAny(Number(app.from_date.slice(0, 4)), Number(app.from_date.slice(5, 7)));
  }
  return itemId;
}

export function softDeleteLeaveCredit(credId: number, actor?: AuthUserSummary | null) {
  const db = getDb();
  const cred = db
    .prepare(`SELECT c.*, e.employee_id AS emp_code, e.full_name FROM hr_leavecredit c JOIN hr_employee e ON e.id = c.employee_id WHERE c.id = ?`)
    .get(credId) as Record<string, any> | undefined;
  if (!cred) throw new Error("Leave credit not found.");
  const snap = {
    employee_pk: cred.employee_id,
    emp_id: cred.emp_code,
    emp_name: cred.full_name,
    leave_type: cred.leave_type,
    year: cred.year,
    month: cred.month,
    credit_date: cred.credit_date,
    credits: String(cred.credits),
    source: cred.source,
    unique_key: cred.unique_key,
    remarks: cred.remarks,
  };
  const itemId = createBinItem(
    "leave",
    "LeaveCredit",
    cred.id,
    `Credit: ${cred.emp_code} +${cred.credits} ${cred.leave_type} (${cred.month}/${cred.year})`,
    `Source: ${cred.source} | Date: ${cred.credit_date}`,
    snap,
    actor
  );
  db.prepare("DELETE FROM hr_leavecredit WHERE id = ?").run(cred.id);
  refreshSavedMonthlyStatementIfAny(cred.year, cred.month);
  return itemId;
}

export function softDeleteEmployeeYearLeave(empId: number, year: number, moduleKey = "leave", actor?: AuthUserSummary | null) {
  const db = getDb();
  const emp = db.prepare("SELECT * FROM hr_employee WHERE id = ?").get(empId) as Record<string, any> | undefined;
  if (!emp) throw new Error("Employee not found.");
  const openings = db.prepare("SELECT leave_type, year, opening_balance, notes FROM hr_leaveopeningbalance WHERE employee_id = ? AND year = ?").all(empId, year);
  const credits = db.prepare("SELECT leave_type, year, month, credit_date, credits, source, unique_key, remarks FROM hr_leavecredit WHERE employee_id = ? AND year = ?").all(empId, year);
  const apps = db
    .prepare(
      `SELECT leave_type, from_date, to_date, day_unit, number_of_days, reason, approval_status, lop_converted_days, hr_confirmed_lop, remarks, source, entry_date
       FROM hr_leaveapplication WHERE employee_id = ? AND CAST(substr(from_date,1,4) AS INTEGER) = ?`
    )
    .all(empId, year);

  const snap = {
    employee_pk: emp.id,
    emp_id: emp.employee_id,
    emp_name: emp.full_name,
    year,
    opening_balances: openings,
    credits,
    applications: apps,
  };
  const itemId = createBinItem(
    moduleKey,
    "EmployeeYearLeave",
    `${emp.id}-${year}`,
    `${year} Leave Bundle: ${emp.employee_id} - ${emp.full_name}`,
    `Opening: ${openings.length} | Credits: ${credits.length} | Transactions: ${apps.length}`,
    snap,
    actor
  );
  db.transaction(() => {
    db.prepare("DELETE FROM hr_leaveopeningbalance WHERE employee_id = ? AND year = ?").run(empId, year);
    db.prepare("DELETE FROM hr_leavecredit WHERE employee_id = ? AND year = ?").run(empId, year);
    db.prepare("DELETE FROM hr_leaveapplication WHERE employee_id = ? AND CAST(substr(from_date,1,4) AS INTEGER) = ?").run(empId, year);
  })();
  refreshSavedMonthlyStatementIfAny(year, 1);
  return itemId;
}

export function softDeleteCompOff(recId: number, actor?: AuthUserSummary | null) {
  const db = getDb();
  const rec = db
    .prepare(`SELECT c.*, e.employee_id AS emp_code, e.full_name FROM hr_compoffrecord c JOIN hr_employee e ON e.id = c.employee_id WHERE c.id = ?`)
    .get(recId) as Record<string, any> | undefined;
  if (!rec) throw new Error("Comp Off record not found.");
  const snap = {
    employee_pk: rec.employee_id,
    emp_id: rec.emp_code,
    emp_name: rec.full_name,
    worked_date: rec.worked_date,
    worked_day: rec.worked_day,
    comp_off_earned: String(rec.comp_off_earned),
    availed_date: rec.availed_date,
    comp_off_utilised: String(rec.comp_off_utilised),
    expiry_date: rec.expiry_date,
    approval_status: rec.approval_status,
    remarks: rec.remarks,
    source: rec.source,
  };
  const itemId = createBinItem(
    "comp_off",
    "CompOffRecord",
    rec.id,
    `Comp Off: ${rec.emp_code} - ${rec.full_name} (${rec.worked_date})`,
    `Earned: ${rec.comp_off_earned} | Utilised: ${rec.comp_off_utilised} | Status: ${rec.approval_status}`,
    snap,
    actor
  );
  db.prepare("DELETE FROM hr_compoffrecord WHERE id = ?").run(rec.id);
  return itemId;
}

export function softDeleteLop(recId: number, actor?: AuthUserSummary | null) {
  const db = getDb();
  const rec = db
    .prepare(`SELECT l.*, e.employee_id AS emp_code, e.full_name FROM hr_loprecord l JOIN hr_employee e ON e.id = l.employee_id WHERE l.id = ?`)
    .get(recId) as Record<string, any> | undefined;
  if (!rec) throw new Error("LOP record not found.");
  const snap = {
    employee_pk: rec.employee_id,
    emp_id: rec.emp_code,
    emp_name: rec.full_name,
    date: rec.date,
    month: rec.month,
    year: rec.year,
    days: String(rec.days),
    reason: rec.reason,
    remarks: rec.remarks,
    source: rec.source,
    attendance_ref_id: rec.attendance_ref_id,
    leave_ref_id: rec.leave_ref_id,
  };
  const itemId = createBinItem(
    "lop",
    "LOPRecord",
    rec.id,
    `LOP: ${rec.emp_code} - ${rec.full_name} (${rec.days}d on ${rec.date})`,
    `Source: ${rec.source} | Reason: ${rec.reason || "—"}`,
    snap,
    actor
  );
  db.prepare("DELETE FROM hr_loprecord WHERE id = ?").run(rec.id);
  refreshSavedMonthlyStatementIfAny(rec.year, rec.month);
  return itemId;
}

export function softDeleteMonthlyStatement(stmtId: number, actor?: AuthUserSummary | null) {
  const db = getDb();
  const stmt = db.prepare("SELECT * FROM hr_monthlyhrstatement WHERE id = ?").get(stmtId) as Record<string, any> | undefined;
  if (!stmt) throw new Error("Monthly HR Statement not found.");
  const rows = db.prepare("SELECT * FROM hr_monthlyhrstatementrow WHERE statement_id = ? ORDER BY sl_no, id").all(stmtId) as Array<Record<string, any>>;
  const snap = {
    year: stmt.year,
    month: stmt.month,
    campus_heading: stmt.campus_heading,
    department_heading: stmt.department_heading,
    source: stmt.source,
    is_finalized: Boolean(stmt.is_finalized),
    rows: rows.map((r) => ({
      sl_no: r.sl_no,
      employee_pk: r.employee_id,
      emp_id: r.emp_id,
      staff_name: r.staff_name,
      department_group: r.department_group,
      cl_credit: String(r.cl_credit),
      cl_utilised: String(r.cl_utilised),
      cl_balance: String(r.cl_balance),
      lop_days: String(r.lop_days),
      remarks: r.remarks,
      discrepancy_note: r.discrepancy_note,
    })),
  };
  const itemId = createBinItem(
    "monthly_hr_statement",
    "MonthlyHRStatement",
    stmt.id,
    `Monthly HR Statement: ${stmt.month}/${stmt.year}`,
    `Rows: ${rows.length} | Source: ${stmt.source} | Finalized: ${stmt.is_finalized ? "Yes" : "No"}`,
    snap,
    actor
  );
  db.prepare("DELETE FROM hr_monthlyhrstatement WHERE id = ?").run(stmt.id);
  return itemId;
}

export function softDeleteResigned(resId: number, actor?: AuthUserSummary | null) {
  const db = getDb();
  const res = db
    .prepare(`SELECT r.*, e.employee_id AS emp_code, e.full_name FROM hr_resignedemployee r JOIN hr_employee e ON e.id = r.employee_id WHERE r.id = ?`)
    .get(resId) as Record<string, any> | undefined;
  if (!res) throw new Error("Resigned record not found.");
  const snap = {
    employee_pk: res.employee_id,
    emp_id: res.emp_code,
    emp_name: res.full_name,
    resignation_date: res.resignation_date,
    last_working_date: res.last_working_date,
    notice_period_served: res.notice_period_served,
    reason_for_resignation: res.reason_for_resignation,
    handover_status: res.handover_status,
    assets_returned: res.assets_returned,
    experience_letter_status: res.experience_letter_status,
    relieving_letter_status: res.relieving_letter_status,
    fnf_settlement_status: res.fnf_settlement_status,
    resignation_letter_filename: res.resignation_letter_filename || "",
    resignation_letter_original_name: res.resignation_letter_original_name || "",
    remarks: res.remarks,
  };
  if (res.resignation_letter_filename) {
    const paths = getPaths();
    const src = path.resolve(paths.documentsDir, res.resignation_letter_filename);
    if (src.startsWith(path.resolve(paths.documentsDir)) && fs.existsSync(src)) {
      fs.renameSync(src, path.resolve(paths.trashFilesDir, res.resignation_letter_filename));
    }
  }
  const itemId = createBinItem(
    "resigned",
    "ResignedEmployee",
    res.id,
    `Resigned: ${res.emp_code} - ${res.full_name}`,
    `LWD: ${res.last_working_date || "—"} | F&F: ${res.fnf_settlement_status}`,
    snap,
    actor
  );
  db.transaction(() => {
    db.prepare("DELETE FROM hr_resignedemployee WHERE id = ?").run(res.id);
    db.prepare("UPDATE hr_employee SET employee_status = 'Active', updated_at = ? WHERE id = ?").run(nowIso(), res.employee_id);
  })();
  return itemId;
}

export function softDeleteDocument(docId: number, actor?: AuthUserSummary | null) {
  const db = getDb();
  const paths = getPaths();
  const doc = db
    .prepare(`SELECT d.*, e.employee_id AS emp_code, e.full_name FROM hr_employeedocument d JOIN hr_employee e ON e.id = d.employee_id WHERE d.id = ?`)
    .get(docId) as Record<string, any> | undefined;
  if (!doc) throw new Error("Document not found.");
  const snap = {
    employee_pk: doc.employee_id,
    emp_id: doc.emp_code,
    emp_name: doc.full_name,
    category: doc.category,
    document_title: doc.document_title,
    status: doc.status,
    stored_filename: doc.stored_filename,
    original_filename: doc.original_filename,
    file_size: doc.file_size,
    remarks: doc.remarks,
  };
  if (doc.stored_filename) {
    const src = path.resolve(paths.documentsDir, doc.stored_filename);
    if (src.startsWith(path.resolve(paths.documentsDir)) && fs.existsSync(src)) {
      const dst = path.resolve(paths.trashFilesDir, doc.stored_filename);
      fs.renameSync(src, dst);
    }
  }
  const itemId = createBinItem(
    "documents",
    "EmployeeDocument",
    doc.id,
    `Doc: ${doc.emp_code} - ${doc.category} (${doc.document_title})`,
    `Status: ${doc.status} | File: ${doc.original_filename || "Tracker only"}`,
    snap,
    actor
  );
  db.prepare("DELETE FROM hr_employeedocument WHERE id = ?").run(doc.id);
  return itemId;
}

export function softDeleteSalary(salId: number, actor?: AuthUserSummary | null) {
  const db = getDb();
  const sal = db
    .prepare(`SELECT s.*, e.employee_id AS emp_code, e.full_name FROM hr_salarydetail s JOIN hr_employee e ON e.id = s.employee_id WHERE s.id = ?`)
    .get(salId) as Record<string, any> | undefined;
  if (!sal) throw new Error("Salary record not found.");
  const snap = {
    employee_pk: sal.employee_id,
    emp_id: sal.emp_code,
    emp_name: sal.full_name,
    monthly_salary: String(sal.monthly_salary),
    annual_ctc: String(sal.annual_ctc),
    effective_date: sal.effective_date,
    remarks: sal.remarks,
  };
  const itemId = createBinItem(
    "salary",
    "SalaryDetail",
    sal.id,
    `Salary: ${sal.emp_code} - ${sal.full_name}`,
    `Monthly: ${sal.monthly_salary} | Annual CTC: ${sal.annual_ctc}`,
    snap,
    actor
  );
  db.prepare("DELETE FROM hr_salarydetail WHERE id = ?").run(sal.id);
  return itemId;
}

export function softDeleteLeavePolicy(polId: number, actor?: AuthUserSummary | null) {
  const db = getDb();
  const pol = db.prepare("SELECT * FROM hr_leavepolicy WHERE id = ?").get(polId) as Record<string, any> | undefined;
  if (!pol) throw new Error("Leave policy not found.");
  const snap = {
    code: pol.code,
    name: pol.name,
    annual_credit: String(pol.annual_credit),
    monthly_credit: String(pol.monthly_credit),
    allow_carry_forward: Boolean(pol.allow_carry_forward),
    max_carry_forward: String(pol.max_carry_forward),
    expiry_days: pol.expiry_days,
    allow_half_day: Boolean(pol.allow_half_day),
    requires_balance_check: Boolean(pol.requires_balance_check),
    is_active: Boolean(pol.is_active),
    description: pol.description,
  };
  const itemId = createBinItem(
    "leave_policy",
    "LeavePolicy",
    pol.id,
    `Leave Policy: ${pol.code} - ${pol.name}`,
    `Annual: ${pol.annual_credit} | Monthly: ${pol.monthly_credit} | Active: ${pol.is_active ? "Yes" : "No"}`,
    snap,
    actor
  );
  db.prepare("DELETE FROM hr_leavepolicy WHERE id = ?").run(pol.id);
  return itemId;
}

export function checkPermanentDeleteDependencies(item: Record<string, any>): string[] {
  const db = getDb();
  const snap = typeof item.snapshot === "string" ? JSON.parse(item.snapshot || "{}") : item.snapshot || {};
  const reasons: string[] = [];

  if (item.model_name === "Employee") {
    const empId = Number(item.object_pk);
    const tables: Array<[string, string]> = [
      ["Daily Attendance", "hr_dailyattendance"],
      ["Leave Applications", "hr_leaveapplication"],
      ["Leave Credits", "hr_leavecredit"],
      ["Opening Balances", "hr_leaveopeningbalance"],
      ["Comp Off", "hr_compoffrecord"],
      ["LOP Records", "hr_loprecord"],
      ["Resignation History", "hr_resignedemployee"],
      ["Documents", "hr_employeedocument"],
      ["Salary Detail", "hr_salarydetail"],
      ["Salary Revisions", "hr_salaryrevision"],
      ["Monthly Statement Rows", "hr_monthlyhrstatementrow"],
    ];
    const linked: string[] = [];
    for (const [label, tbl] of tables) {
      const cnt = (db.prepare(`SELECT COUNT(*) AS c FROM ${tbl} WHERE employee_id = ?`).get(empId) as { c: number }).c;
      if (cnt > 0) linked.push(`${cnt} ${label}`);
    }
    if (linked.length) {
      reasons.push(`Linked HR/attendance/payroll history exists (${linked.join(", ")}).`);
    }
  } else if (item.model_name === "LeavePolicy" && snap.code) {
    const appsC = (db.prepare("SELECT COUNT(*) AS c FROM hr_leaveapplication WHERE leave_type = ?").get(snap.code) as any).c;
    const credC = (db.prepare("SELECT COUNT(*) AS c FROM hr_leavecredit WHERE leave_type = ?").get(snap.code) as any).c;
    const openC = (db.prepare("SELECT COUNT(*) AS c FROM hr_leaveopeningbalance WHERE leave_type = ?").get(snap.code) as any).c;
    if (appsC || credC || openC) {
      reasons.push(`Leave policy '${snap.code}' is referenced by ${appsC} leave entry(s), ${credC} credit(s), and ${openC} opening balance(s).`);
    }
  } else if (item.model_name === "MonthlyHRStatement" && snap.is_finalized) {
    reasons.push("Statement is marked Finalized for payroll processing and cannot be permanently deleted.");
  } else if (item.model_name === "ResignedEmployee") {
    if (snap.fnf_settlement_status === "Settled" || snap.fnf_settlement_status === "Completed") {
      reasons.push(`Full & Final Settlement is marked ${snap.fnf_settlement_status}.`);
    }
    if (snap.relieving_letter_status === "Issued" || snap.experience_letter_status === "Issued") {
      reasons.push("Relieving/Experience letter has already been Issued.");
    }
  } else if (item.model_name === "EmployeeDocument") {
    if (snap.status === "Verified" || snap.status === "Issued") {
      reasons.push(`Document status is '${snap.status}'; permanent deletion of verified/issued records is restricted.`);
    }
  } else if (item.model_name === "SalaryDetail" && snap.employee_pk) {
    const lopC = (db.prepare("SELECT COUNT(*) AS c FROM hr_loprecord WHERE employee_id = ?").get(snap.employee_pk) as any).c;
    const stmtC = (db.prepare("SELECT COUNT(*) AS c FROM hr_monthlyhrstatementrow WHERE employee_id = ?").get(snap.employee_pk) as any).c;
    const revC = (db.prepare("SELECT COUNT(*) AS c FROM hr_salaryrevision WHERE employee_id = ?").get(snap.employee_pk) as any).c;
    if (lopC || stmtC || revC > 1) {
      reasons.push(`Employee has linked payroll/LOP history (${lopC} LOP record(s), ${stmtC} monthly statement row(s), ${revC} revision(s)).`);
    }
  } else if (item.model_name === "LOPRecord") {
    if (snap.attendance_ref_id && db.prepare("SELECT 1 FROM hr_dailyattendance WHERE id = ?").get(snap.attendance_ref_id)) {
      reasons.push("Linked to an active Daily Attendance entry.");
    }
    if (snap.leave_ref_id && db.prepare("SELECT 1 FROM hr_leaveapplication WHERE id = ?").get(snap.leave_ref_id)) {
      reasons.push("Linked to an active Leave Transaction entry.");
    }
    if (snap.year && snap.month && db.prepare("SELECT 1 FROM hr_monthlyhrstatement WHERE year = ? AND month = ? AND is_finalized = 1").get(snap.year, snap.month)) {
      reasons.push(`Period ${snap.month}/${snap.year} has a Finalized Monthly HR Statement.`);
    }
  } else if (item.model_name === "DailyAttendance" && snap.date) {
    const y = Number(String(snap.date).slice(0, 4));
    const m = Number(String(snap.date).slice(5, 7));
    if (db.prepare("SELECT 1 FROM hr_monthlyhrstatement WHERE year = ? AND month = ? AND is_finalized = 1").get(y, m)) {
      reasons.push(`Attendance date belongs to finalized Monthly HR Statement (${m}/${y}).`);
    }
  } else if (item.model_name === "LeaveApplication" && snap.from_date) {
    const y = Number(String(snap.from_date).slice(0, 4));
    const m = Number(String(snap.from_date).slice(5, 7));
    if (db.prepare("SELECT 1 FROM hr_monthlyhrstatement WHERE year = ? AND month = ? AND is_finalized = 1").get(y, m)) {
      reasons.push(`Leave period belongs to finalized Monthly HR Statement (${m}/${y}).`);
    }
  } else if (item.model_name === "LeaveCredit" && snap.year && snap.month) {
    if (db.prepare("SELECT 1 FROM hr_monthlyhrstatement WHERE year = ? AND month = ? AND is_finalized = 1").get(snap.year, snap.month)) {
      reasons.push(`Credit period ${snap.month}/${snap.year} belongs to a finalized Monthly HR Statement.`);
    }
  }

  return reasons;
}

export function restoreRecycleBinItem(itemId: number, actor?: AuthUserSummary | null): { ok: boolean; message: string } {
  const db = getDb();
  const paths = getPaths();
  const item = db.prepare("SELECT * FROM hr_recyclebinitem WHERE id = ?").get(itemId) as Record<string, any> | undefined;
  if (!item) return { ok: false, message: "Recycle Bin item not found." };
  if (item.is_restored) return { ok: false, message: "This item has already been restored." };
  if (item.is_permanently_deleted) return { ok: false, message: "This item was permanently deleted and cannot be restored." };

  const snap = JSON.parse(item.snapshot || "{}");
  const now = nowIso();

  const getActiveEmp = (): { emp?: Record<string, any>; err?: string } => {
    const emp = db.prepare("SELECT * FROM hr_employee WHERE id = ?").get(snap.employee_pk) as Record<string, any> | undefined;
    if (!emp) return { err: "Associated employee no longer exists." };
    if (emp.is_deleted) return { err: `Employee ${emp.employee_id} - ${emp.full_name} is also in the Recycle Bin. Restore the employee first.` };
    return { emp };
  };

  try {
    db.transaction(() => {
      if (item.model_name === "Employee") {
        const emp = db.prepare("SELECT id FROM hr_employee WHERE id = ?").get(Number(item.object_pk));
        if (!emp) throw new Error("Employee record not found in database.");
        db.prepare("UPDATE hr_employee SET is_deleted = 0, deleted_at = NULL, updated_at = ? WHERE id = ?").run(now, Number(item.object_pk));
      } else if (item.model_name === "DailyAttendance") {
        const { emp, err } = getActiveEmp();
        if (err || !emp) throw new Error(err || "Employee not found.");
        if (db.prepare("SELECT id FROM hr_dailyattendance WHERE employee_id = ? AND date = ?").get(emp.id, snap.date)) {
          throw new Error(`An attendance entry for ${emp.full_name} on ${snap.date} already exists.`);
        }
        const res = db
          .prepare(
            `INSERT INTO hr_dailyattendance (employee_id, date, attendance_status, leave_type, day_mode, day_fraction, remarks, updated_by_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(emp.id, snap.date, snap.attendance_status, snap.leave_type || "", snap.day_mode || "Full Day", Number(snap.day_fraction || 1), snap.remarks || "", actor?.id ?? null, now, now);
        syncAttendanceSideEffects(Number(res.lastInsertRowid), actor?.id ?? null);
      } else if (item.model_name === "LeaveApplication") {
        const { emp, err } = getActiveEmp();
        if (err || !emp) throw new Error(err || "Employee not found.");
        const res = db
          .prepare(
            `INSERT INTO hr_leaveapplication (employee_id, leave_type, from_date, to_date, day_unit, number_of_days, reason, approval_status, lop_converted_days, hr_confirmed_lop, remarks, source, entry_date, created_by_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            emp.id, snap.leave_type, snap.from_date, snap.to_date, snap.day_unit || "Full Day",
            Number(snap.number_of_days || 1), snap.reason || "", snap.approval_status || "Approved",
            Number(snap.lop_converted_days || 0), snap.hr_confirmed_lop ? 1 : 0, snap.remarks || "",
            snap.source || "Manual", snap.entry_date || todayIso(), actor?.id ?? null, now, now
          );
        syncLeaveApplicationLopSideEffects(Number(res.lastInsertRowid), actor?.id ?? null);
      } else if (item.model_name === "LeaveCredit") {
        const { emp, err } = getActiveEmp();
        if (err || !emp) throw new Error(err || "Employee not found.");
        let ukey = snap.unique_key || null;
        if (ukey && db.prepare("SELECT 1 FROM hr_leavecredit WHERE unique_key = ?").get(ukey)) ukey = null;
        db.prepare(
          `INSERT INTO hr_leavecredit (employee_id, leave_type, year, month, credit_date, credits, source, unique_key, remarks, created_by_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(emp.id, snap.leave_type, Number(snap.year), Number(snap.month), snap.credit_date || todayIso(), Number(snap.credits || 0), snap.source || "Manual", ukey, snap.remarks || "", actor?.id ?? null, now);
      } else if (item.model_name === "EmployeeYearLeave") {
        const { emp, err } = getActiveEmp();
        if (err || !emp) throw new Error(err || "Employee not found.");
        for (const ob of snap.opening_balances || []) {
          db.prepare(
            `INSERT INTO hr_leaveopeningbalance (employee_id, leave_type, year, opening_balance, notes, updated_at)
             VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(employee_id, leave_type, year) DO UPDATE SET opening_balance = excluded.opening_balance, notes = excluded.notes, updated_at = excluded.updated_at`
          ).run(emp.id, ob.leave_type, Number(ob.year), Number(ob.opening_balance || 0), ob.notes || "", now);
        }
        for (const cr of snap.credits || []) {
          let ukey = cr.unique_key || null;
          if (ukey && db.prepare("SELECT 1 FROM hr_leavecredit WHERE unique_key = ?").get(ukey)) continue;
          db.prepare(
            `INSERT INTO hr_leavecredit (employee_id, leave_type, year, month, credit_date, credits, source, unique_key, remarks, created_by_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(emp.id, cr.leave_type, Number(cr.year), Number(cr.month), cr.credit_date || todayIso(), Number(cr.credits || 0), cr.source || "Manual", ukey, cr.remarks || "", actor?.id ?? null, now);
        }
        for (const ap of snap.applications || []) {
          const res = db
            .prepare(
              `INSERT INTO hr_leaveapplication (employee_id, leave_type, from_date, to_date, day_unit, number_of_days, reason, approval_status, lop_converted_days, hr_confirmed_lop, remarks, source, entry_date, created_by_id, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              emp.id, ap.leave_type, ap.from_date, ap.to_date, ap.day_unit || "Full Day",
              Number(ap.number_of_days || 1), ap.reason || "", ap.approval_status || "Approved",
              Number(ap.lop_converted_days || 0), ap.hr_confirmed_lop ? 1 : 0, ap.remarks || "",
              ap.source || "Manual", ap.entry_date || todayIso(), actor?.id ?? null, now, now
            );
          syncLeaveApplicationLopSideEffects(Number(res.lastInsertRowid), actor?.id ?? null);
        }
      } else if (item.model_name === "CompOffRecord") {
        const { emp, err } = getActiveEmp();
        if (err || !emp) throw new Error(err || "Employee not found.");
        db.prepare(
          `INSERT INTO hr_compoffrecord (employee_id, worked_date, worked_day, comp_off_earned, availed_date, comp_off_utilised, expiry_date, approval_status, remarks, source, created_by_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(emp.id, snap.worked_date, snap.worked_day || "", Number(snap.comp_off_earned || 1), snap.availed_date || null, Number(snap.comp_off_utilised || 0), snap.expiry_date || null, snap.approval_status || "Approved", snap.remarks || "", snap.source || "Manual", actor?.id ?? null, now, now);
      } else if (item.model_name === "LOPRecord") {
        const { emp, err } = getActiveEmp();
        if (err || !emp) throw new Error(err || "Employee not found.");
        let attId = snap.attendance_ref_id || null;
        if (attId && (!db.prepare("SELECT 1 FROM hr_dailyattendance WHERE id = ?").get(attId) || db.prepare("SELECT 1 FROM hr_loprecord WHERE attendance_ref_id = ?").get(attId))) {
          attId = null;
        }
        let lvId = snap.leave_ref_id || null;
        if (lvId && !db.prepare("SELECT 1 FROM hr_leaveapplication WHERE id = ?").get(lvId)) lvId = null;
        db.prepare(
          `INSERT INTO hr_loprecord (employee_id, date, month, year, days, reason, remarks, source, attendance_ref_id, leave_ref_id, created_by_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(emp.id, snap.date, Number(snap.month), Number(snap.year), Number(snap.days || 1), snap.reason || "", snap.remarks || "", snap.source || "Manual", attId, lvId, actor?.id ?? null, now, now);
      } else if (item.model_name === "MonthlyHRStatement") {
        if (db.prepare("SELECT 1 FROM hr_monthlyhrstatement WHERE year = ? AND month = ?").get(snap.year, snap.month)) {
          throw new Error(`A Monthly HR Statement for ${snap.month}/${snap.year} already exists.`);
        }
        const sRes = db
          .prepare(
            `INSERT INTO hr_monthlyhrstatement (year, month, campus_heading, department_heading, source, is_finalized, updated_by_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(snap.year, snap.month, snap.campus_heading || "", snap.department_heading || "TORII", snap.source || "Generated", snap.is_finalized ? 1 : 0, actor?.id ?? null, now, now);
        const stmtId = Number(sRes.lastInsertRowid);
        const insRow = db.prepare(
          `INSERT INTO hr_monthlyhrstatementrow (statement_id, sl_no, employee_id, emp_id, staff_name, department_group, cl_credit, cl_utilised, cl_balance, lop_days, remarks, discrepancy_note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const r of snap.rows || []) {
          const validEmp = r.employee_pk && db.prepare("SELECT id FROM hr_employee WHERE id = ?").get(r.employee_pk) ? r.employee_pk : null;
          insRow.run(stmtId, Number(r.sl_no || 1), validEmp, r.emp_id || "", r.staff_name || "", r.department_group || "TORII", Number(r.cl_credit || 0), Number(r.cl_utilised || 0), Number(r.cl_balance || 0), Number(r.lop_days || 0), r.remarks || "", r.discrepancy_note || "");
        }
      } else if (item.model_name === "ResignedEmployee") {
        const { emp, err } = getActiveEmp();
        if (err || !emp) throw new Error(err || "Employee not found.");
        if (db.prepare("SELECT 1 FROM hr_resignedemployee WHERE employee_id = ?").get(emp.id)) {
          throw new Error(`${emp.full_name} already has an active Resigned Employee entry.`);
        }
        const resLetterName = snap.resignation_letter_filename || "";
        if (resLetterName) {
          const src = path.resolve(paths.trashFilesDir, resLetterName);
          if (src.startsWith(path.resolve(paths.trashFilesDir)) && fs.existsSync(src)) {
            fs.renameSync(src, path.resolve(paths.documentsDir, resLetterName));
          }
        }
        db.prepare(
          `INSERT INTO hr_resignedemployee (employee_id, resignation_date, last_working_date, notice_period_served, reason_for_resignation, handover_status, assets_returned, experience_letter_status, relieving_letter_status, fnf_settlement_status, resignation_letter_filename, resignation_letter_original_name, remarks, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(emp.id, snap.resignation_date || null, snap.last_working_date || null, snap.notice_period_served || "", snap.reason_for_resignation || "", snap.handover_status || "Pending", snap.assets_returned || "Pending", snap.experience_letter_status || "Pending", snap.relieving_letter_status || "Pending", snap.fnf_settlement_status || "Pending", resLetterName, snap.resignation_letter_original_name || "", snap.remarks || "", now, now);
        db.prepare("UPDATE hr_employee SET employee_status = 'Resigned', updated_at = ? WHERE id = ?").run(now, emp.id);
      } else if (item.model_name === "EmployeeDocument") {
        const { emp, err } = getActiveEmp();
        if (err || !emp) throw new Error(err || "Employee not found.");
        const sName = snap.stored_filename || "";
        if (sName) {
          const src = path.resolve(paths.trashFilesDir, sName);
          if (src.startsWith(path.resolve(paths.trashFilesDir)) && fs.existsSync(src)) {
            const dst = path.resolve(paths.documentsDir, sName);
            fs.renameSync(src, dst);
          }
        }
        db.prepare(
          `INSERT INTO hr_employeedocument (employee_id, category, document_title, status, stored_filename, original_filename, file_size, remarks, uploaded_by_id, uploaded_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(emp.id, snap.category, snap.document_title, snap.status || "Pending", sName, snap.original_filename || "", Number(snap.file_size || 0), snap.remarks || "", actor?.id ?? null, now, now);
      } else if (item.model_name === "SalaryDetail") {
        const { emp, err } = getActiveEmp();
        if (err || !emp) throw new Error(err || "Employee not found.");
        if (db.prepare("SELECT 1 FROM hr_salarydetail WHERE employee_id = ?").get(emp.id)) {
          throw new Error(`Salary details for ${emp.full_name} already exist.`);
        }
        db.prepare(
          `INSERT INTO hr_salarydetail (employee_id, monthly_salary, annual_ctc, effective_date, remarks, updated_by_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(emp.id, Number(snap.monthly_salary || 0), Number(snap.annual_ctc || 0), snap.effective_date || todayIso(), snap.remarks || "", actor?.id ?? null, now);
      } else if (item.model_name === "LeavePolicy") {
        if (db.prepare("SELECT 1 FROM hr_leavepolicy WHERE code = ?").get(snap.code)) {
          throw new Error(`Leave Policy '${snap.code}' already exists.`);
        }
        db.prepare(
          `INSERT INTO hr_leavepolicy (code, name, annual_credit, monthly_credit, allow_carry_forward, max_carry_forward, expiry_days, allow_half_day, requires_balance_check, is_active, description, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          snap.code, snap.name, Number(snap.annual_credit || 0), Number(snap.monthly_credit || 0),
          snap.allow_carry_forward ? 1 : 0, Number(snap.max_carry_forward || 0), snap.expiry_days ?? null,
          snap.allow_half_day ? 1 : 0, snap.requires_balance_check ? 1 : 0, snap.is_active ? 1 : 0, snap.description || "", now
        );
      }

      db.prepare("UPDATE hr_recyclebinitem SET is_restored = 1, restored_at = ?, restored_by_id = ? WHERE id = ?").run(
        now,
        actor?.id ?? null,
        item.id
      );
    })();
  } catch (err: any) {
    return { ok: false, message: err?.message || "Restore failed." };
  }

  logAudit(actor, "RESTORE_RECORD", item.model_name, item.object_pk, `Restored from Recycle Bin: ${item.display_title}`);
  if (["LeaveApplication", "DailyAttendance", "LOPRecord", "LeaveCredit", "EmployeeYearLeave"].includes(item.model_name)) {
    let yr = snap.year;
    let mo = snap.month || 1;
    if (!yr) {
      const dtStr = String(snap.from_date || snap.date || "");
      if (dtStr.length >= 7) {
        yr = Number(dtStr.slice(0, 4));
        mo = Number(dtStr.slice(5, 7));
      }
    }
    if (yr) refreshSavedMonthlyStatementIfAny(Number(yr), Number(mo));
  }
  return { ok: true, message: `Restored '${item.display_title}' successfully. Affected balances and reports have been updated.` };
}

function purgeEmployeeLinkedData(empId: number) {
  const db = getDb();
  const paths = getPaths();
  const docs = db.prepare("SELECT stored_filename FROM hr_employeedocument WHERE employee_id = ?").all(empId) as Array<{
    stored_filename?: string;
  }>;
  for (const d of docs) {
    if (d.stored_filename) {
      const p = path.resolve(paths.documentsDir, d.stored_filename);
      if (p.startsWith(path.resolve(paths.documentsDir)) && fs.existsSync(p)) {
        fs.unlinkSync(p);
      }
    }
  }
  // Delete child rows in FK-safe order before removing hr_employee
  db.prepare("DELETE FROM hr_loprecord WHERE employee_id = ?").run(empId);
  db.prepare("DELETE FROM hr_hourlypermission WHERE employee_id = ?").run(empId);
  db.prepare("DELETE FROM hr_dailyattendance WHERE employee_id = ?").run(empId);
  db.prepare("DELETE FROM hr_leaveapplication WHERE employee_id = ?").run(empId);
  db.prepare("DELETE FROM hr_leavecredit WHERE employee_id = ?").run(empId);
  db.prepare("DELETE FROM hr_leaveopeningbalance WHERE employee_id = ?").run(empId);
  db.prepare("DELETE FROM hr_compoffrecord WHERE employee_id = ?").run(empId);
  db.prepare("DELETE FROM hr_resignedemployee WHERE employee_id = ?").run(empId);
  db.prepare("DELETE FROM hr_employeedocument WHERE employee_id = ?").run(empId);
  db.prepare("DELETE FROM hr_salaryrevision WHERE employee_id = ?").run(empId);
  db.prepare("DELETE FROM hr_salarydetail WHERE employee_id = ?").run(empId);
  db.prepare("DELETE FROM hr_designationhistory WHERE employee_id = ?").run(empId);
  db.prepare("UPDATE hr_monthlyhrstatementrow SET employee_id = NULL WHERE employee_id = ?").run(empId);
  db.prepare("UPDATE hr_recordcorrection SET employee_id = NULL WHERE employee_id = ?").run(empId);
}

export function permanentlyDeleteRecycleBinItem(
  itemId: number,
  actor?: AuthUserSummary | null,
  forceCascade = false
): { ok: boolean; message: string } {
  const db = getDb();
  const paths = getPaths();
  const item = db.prepare("SELECT * FROM hr_recyclebinitem WHERE id = ?").get(itemId) as Record<string, any> | undefined;
  if (!item) return { ok: false, message: "Recycle Bin item not found." };
  if (item.is_permanently_deleted) return { ok: false, message: "This item has already been permanently deleted." };

  const blockers = checkPermanentDeleteDependencies(item);
  if (blockers.length && !forceCascade) {
    return { ok: false, message: `Permanent deletion blocked: ${blockers.join(" ")}` };
  }

  const snap = JSON.parse(item.snapshot || "{}");
  const now = nowIso();
  db.transaction(() => {
    if (item.model_name === "Employee") {
      const emp = db.prepare("SELECT id, photo_filename FROM hr_employee WHERE id = ? AND is_deleted = 1").get(Number(item.object_pk)) as
        | { id: number; photo_filename?: string }
        | undefined;
      if (emp) {
        if (forceCascade) {
          purgeEmployeeLinkedData(emp.id);
        }
        if (emp.photo_filename) {
          const p = path.resolve(paths.photosDir, emp.photo_filename);
          if (p.startsWith(path.resolve(paths.photosDir)) && fs.existsSync(p)) {
            fs.unlinkSync(p);
          }
        }
        db.prepare("DELETE FROM hr_employee WHERE id = ?").run(emp.id);
      }
    } else if (item.model_name === "EmployeeDocument" && snap.stored_filename) {
      const p = path.resolve(paths.trashFilesDir, snap.stored_filename);
      if (p.startsWith(path.resolve(paths.trashFilesDir)) && fs.existsSync(p)) {
        fs.unlinkSync(p);
      }
    }
    db.prepare("UPDATE hr_recyclebinitem SET is_permanently_deleted = 1, permanently_deleted_at = ? WHERE id = ?").run(now, item.id);
  })();

  logAudit(actor, "PERMANENT_DELETE", item.model_name, item.object_pk, `Permanently deleted: ${item.display_title}`);
  return { ok: true, message: `Permanently deleted '${item.display_title}'.` };
}

export function bulkPermanentDeleteRecycleBinItems(
  options: { ids?: number[]; deleteAll?: boolean; moduleKey?: string; forceCascade?: boolean },
  actor?: AuthUserSummary | null
): { ok: boolean; deleted: number; skipped: number; message: string } {
  const db = getDb();
  let targetIds = Array.isArray(options.ids) ? options.ids.map(Number).filter((n) => n > 0) : [];
  if (options.deleteAll) {
    const clause = options.moduleKey ? "AND module_key = ?" : "";
    const args = options.moduleKey ? [options.moduleKey] : [];
    const rows = db
      .prepare(`SELECT id FROM hr_recyclebinitem WHERE is_restored = 0 AND is_permanently_deleted = 0 ${clause}`)
      .all(...args) as Array<{ id: number }>;
    targetIds = rows.map((r) => r.id);
  }
  if (!targetIds.length) {
    return { ok: false, deleted: 0, skipped: 0, message: "No Recycle Bin items selected." };
  }
  let deleted = 0;
  let skipped = 0;
  for (const id of targetIds) {
    const res = permanentlyDeleteRecycleBinItem(id, actor, options.forceCascade !== false);
    if (res.ok) deleted += 1;
    else skipped += 1;
  }
  return {
    ok: deleted > 0,
    deleted,
    skipped,
    message: `Permanently deleted ${deleted} record(s)${skipped ? ` (${skipped} skipped)` : ""}.`,
  };
}

export function bulkRestoreRecycleBinItems(
  ids: number[],
  actor?: AuthUserSummary | null
): { ok: boolean; restored: number; failed: number; errors: string[]; message: string } {
  const cleanIds = Array.isArray(ids) ? ids.map(Number).filter((n) => n > 0) : [];
  if (!cleanIds.length) {
    return { ok: false, restored: 0, failed: 0, errors: [], message: "No Recycle Bin items selected." };
  }
  let restored = 0;
  let failed = 0;
  const errors: string[] = [];
  for (const id of cleanIds) {
    const res = restoreRecycleBinItem(id, actor);
    if (res.ok) restored += 1;
    else {
      failed += 1;
      errors.push(res.message);
    }
  }
  return {
    ok: restored > 0,
    restored,
    failed,
    errors,
    message: `Restored ${restored} record(s)${failed ? ` (${failed} could not be restored)` : ""}.`,
  };
}

export function getModuleRecycleItems(moduleKey: string, limit = 20) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM hr_recyclebinitem WHERE module_key = ? AND is_restored = 0 AND is_permanently_deleted = 0 ORDER BY deleted_at DESC, id DESC LIMIT ?`
    )
    .all(moduleKey, limit) as Array<Record<string, any>>;
  return rows.map((it) => ({
    ...it,
    blockers: checkPermanentDeleteDependencies(it),
  }));
}
