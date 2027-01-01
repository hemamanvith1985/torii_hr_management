import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { getDb } from "../db/connection.js";
import { resolveEmployeeOrderClause, resolveResignedOrderClause } from "../utils/employeeSort.js";
import { MONTH_NAMES, fmtDateDisplay, fmtNum, round2, todayIso } from "../utils/format.js";
import {
  buildAnnualLeaveSummary,
  buildMonthlyAttendanceReport,
  getCompletedServiceInfo,
  getEmployeeLeaveBalance,
} from "./leaveEngine.js";

export const REPORT_CATALOG = [
  { key: "daily_attendance", label: "Daily Attendance Report", adminOnly: false },
  { key: "date_wise_leave", label: "Date-wise Leave Report", adminOnly: false },
  { key: "monthly_attendance", label: "Monthly Attendance Report", adminOnly: false },
  { key: "annual_attendance", label: "Annual Attendance Report", adminOnly: false },
  { key: "employee_master", label: "Employee Master Report", adminOnly: false },
  { key: "individual_leave", label: "Individual Employee Leave Report", adminOnly: false },
  { key: "cl_balance", label: "CL Balance Report", adminOnly: false },
  { key: "employee_leave_balance", label: "Employee-wise Leave Balance Report", adminOnly: false },
  { key: "monthly_cl_credit", label: "Monthly CL Credit Report", adminOnly: false },
  { key: "annual_cl_credit", label: "Annual CL Credit Report", adminOnly: false },
  { key: "overall_leave_history", label: "Overall Leave History Report", adminOnly: false },
  { key: "comp_off", label: "Comp Off Report", adminOnly: false },
  { key: "comp_off_expiry", label: "Comp Off Expiry Report", adminOnly: false },
  { key: "lop", label: "LOP Report", adminOnly: false },
  { key: "hourly_permission", label: "Hourly Permission Report", adminOnly: false },
  { key: "monthly_permission_hours", label: "Monthly Permission Hours Report", adminOnly: false },
  { key: "active_employees", label: "Active Employee Report", adminOnly: false },
  { key: "resigned_employees", label: "Resigned Employee Report", adminOnly: false },
  { key: "salary", label: "Salary Report (Admin Only)", adminOnly: true },
  { key: "employee_documents", label: "Employee Documents Report", adminOnly: false },
  { key: "pending_documents", label: "Pending Documents Report", adminOnly: false },
] as const;

export interface ReportFilterParams {
  year?: number | string;
  month?: number | string;
  department?: string;
  employee_name?: string;
  employee_id?: string;
  employee_pk?: number | string;
  from_date?: string;
  to_date?: string;
}

export function filterEmployees(params: ReportFilterParams, statusFilter?: string) {
  const db = getDb();
  let sql = "SELECT * FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0";
  const args: any[] = [];
  if (statusFilter) {
    sql += " AND employee_status = ?";
    args.push(statusFilter);
  }
  if (params.employee_pk && Number(params.employee_pk) > 0) {
    sql += " AND id = ?";
    args.push(Number(params.employee_pk));
  }
  if (params.employee_name?.trim()) {
    sql += " AND (full_name LIKE ? OR employee_id LIKE ? OR faculty_id LIKE ?)";
    const pat = `%${params.employee_name.trim()}%`;
    args.push(pat, pat, pat);
  }
  if (params.employee_id?.trim()) {
    sql += " AND employee_id LIKE ?";
    args.push(`%${params.employee_id.trim()}%`);
  }
  if (params.department?.trim()) {
    sql += " AND lower(department) = lower(?)";
    args.push(params.department.trim());
  }
  sql += ` ${resolveEmployeeOrderClause()}`;
  return db.prepare(sql).all(...args) as Array<Record<string, any>>;
}

function buildRecordFilterWhere(alias: string, dateCol: string, params: ReportFilterParams) {
  const clauses: string[] = [];
  const args: any[] = [];
  if (params.employee_name?.trim()) {
    clauses.push("e.full_name LIKE ?");
    args.push(`%${params.employee_name.trim()}%`);
  }
  if (params.employee_id?.trim()) {
    clauses.push("e.employee_id LIKE ?");
    args.push(`%${params.employee_id.trim()}%`);
  }
  if (params.department?.trim()) {
    clauses.push("lower(e.department) = lower(?)");
    args.push(params.department.trim());
  }
  if (params.year) {
    clauses.push(`CAST(substr(${alias}.${dateCol},1,4) AS INTEGER) = ?`);
    args.push(Number(params.year));
  }
  if (params.month) {
    clauses.push(`CAST(substr(${alias}.${dateCol},6,2) AS INTEGER) = ?`);
    args.push(Number(params.month));
  }
  if (params.from_date) {
    clauses.push(`${alias}.${dateCol} >= ?`);
    args.push(params.from_date);
  }
  if (params.to_date) {
    clauses.push(`${alias}.${dateCol} <= ?`);
    args.push(params.to_date);
  }
  return { where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", args };
}

export function generateReportDataset(reportKey: string, params: ReportFilterParams, isAdmin: boolean) {
  const db = getDb();
  const todayStr = todayIso();
  const todayYear = Number(todayStr.slice(0, 4));
  const todayMonth = Number(todayStr.slice(5, 7));
  const year = Number(params.year || todayYear);
  const month = Number(params.month || todayMonth);
  const dept = (params.department || "").trim();
  const search = (params.employee_name || params.employee_id || "").trim();

  if (reportKey === "salary" && !isAdmin) {
    throw new Error("Salary Report is restricted to HR Administrators.");
  }

  if (reportKey === "daily_attendance") {
    const f = buildRecordFilterWhere("a", "date", params);
    const items = db
      .prepare(
        `SELECT a.*, e.employee_id AS emp_code, e.full_name, e.department
         FROM hr_dailyattendance a JOIN hr_employee e ON e.id = a.employee_id
         ${f.where} ORDER BY a.date DESC, ${resolveEmployeeOrderClause(undefined, "e").replace("ORDER BY ", "")}`
      )
      .all(...f.args) as Array<any>;
    return {
      title: "Daily Attendance Report",
      headers: ["Date", "Employee ID", "Employee Name", "Department", "Status", "Leave Type", "Day Mode", "Remarks"],
      rows: items.map((r) => [
        fmtDateDisplay(r.date),
        r.emp_code,
        r.full_name,
        r.department || "—",
        r.attendance_status,
        r.leave_type || "—",
        r.day_mode,
        r.remarks || "",
      ]),
    };
  }

  if (reportKey === "date_wise_leave" || reportKey === "individual_leave") {
    const f = buildRecordFilterWhere("l", "from_date", params);
    const items = db
      .prepare(
        `SELECT l.*, e.employee_id AS emp_code, e.full_name, e.department
         FROM hr_leaveapplication l JOIN hr_employee e ON e.id = l.employee_id
         ${f.where} ORDER BY l.from_date DESC, ${resolveEmployeeOrderClause(undefined, "e").replace("ORDER BY ", "")}`
      )
      .all(...f.args) as Array<any>;
    return {
      title: reportKey === "individual_leave" ? "Individual Employee Leave Report" : "Date-wise Leave Report",
      headers: [
        "Employee ID", "Employee Name", "Department", "Leave Type",
        "From Date", "To Date", "Days", "Status", "Reason", "Entry Date", "Remarks",
      ],
      rows: items.map((r) => [
        r.emp_code,
        r.full_name,
        r.department || "—",
        r.leave_type,
        fmtDateDisplay(r.from_date),
        fmtDateDisplay(r.to_date),
        fmtNum(r.number_of_days),
        r.approval_status,
        r.reason || "",
        fmtDateDisplay(r.entry_date),
        r.remarks || "",
      ]),
    };
  }

  if (reportKey === "monthly_attendance") {
    const data = buildMonthlyAttendanceReport(year, month, dept, search);
    return {
      title: `Monthly Attendance Report - ${MONTH_NAMES[month - 1]} ${year}`,
      headers: [
        "Sl. No.", "Employee ID", "Employee Name",
        "CL Credited", "CL Utilised", "CL Balance",
        "Comp Off Earned", "Comp Off Utilised", "Comp Off Balance",
        "EL Credited", "EL Utilised", "EL Balance",
        "PL Taken", "RH Taken", "LOP Days", "Total Leave Days", "Remarks",
      ],
      rows: data.map((r) => [
        String(r.sl_no), r.employee_id, r.employee_name,
        fmtNum(r.cl_credited), fmtNum(r.cl_utilised), fmtNum(r.cl_balance),
        fmtNum(r.comp_off_earned), fmtNum(r.comp_off_utilised), fmtNum(r.comp_off_balance),
        fmtNum(r.el_credited), fmtNum(r.el_utilised), fmtNum(r.el_balance),
        fmtNum(r.pl_taken), fmtNum(r.rh_taken), fmtNum(r.lop_days), fmtNum(r.total_leave_days), r.remarks,
      ]),
    };
  }

  if (reportKey === "annual_attendance") {
    const data = buildAnnualLeaveSummary(year, dept, search);
    return {
      title: `Annual Leave & Attendance Summary - ${year}`,
      headers: [
        "Employee ID", "Employee Name", "Department",
        "Total CL Credited", "Total CL Utilised", "CL Balance",
        "Total EL Credited", "Total EL Utilised", "EL Balance",
        "Total Comp Off Earned", "Total Comp Off Utilised", "Comp Off Balance",
        "Total PL", "Total RH", "Total LOP", "Overall Leave Days Taken",
      ],
      rows: data.map((r) => [
        r.employee_id, r.employee_name, r.department || "—",
        fmtNum(r.total_cl_credited), fmtNum(r.total_cl_utilised), fmtNum(r.cl_balance),
        fmtNum(r.total_el_credited), fmtNum(r.total_el_utilised), fmtNum(r.el_balance),
        fmtNum(r.total_comp_off_earned), fmtNum(r.total_comp_off_utilised), fmtNum(r.comp_off_balance),
        fmtNum(r.total_pl), fmtNum(r.total_rh), fmtNum(r.total_lop), fmtNum(r.overall_leave_days),
      ]),
    };
  }

  if (reportKey === "employee_master" || reportKey === "active_employees") {
    const emps = filterEmployees(params, reportKey === "active_employees" ? "Active" : undefined);
    const headers = [
      "Sl. No.", "Faculty ID", "Staff Full Name", "Title", "First Name", "Surname",
      "Designation", "Department Name", "Date of Birth", "Date of Joining", "Father Name", "Gender",
      "Religion", "Caste", "Category", "PG Stream", "PG Course", "PG University", "PG Year of Passing",
      "UG Stream", "UG Course/Branch/Combination", "UG University", "UG Year of Passing", "Others",
      "Teaching Experience as Lecturer/Assistant Professor (Years)", "Industry Experience (Years)", "Research Experience (Years)", "Any Other Experience (Years)",
      "Mobile Number", "E-Mail (NCET Mail ID)", "E-Mail (Gmail ID)", "E-Mail (Torii Mail ID)", "Address",
    ];
    if (isAdmin && reportKey === "employee_master") {
      headers.push(
        "PAN Number", "Latest PF/NPS Number", "Aadhaar Number", "LinkedIn Profile Link",
        "Pay Scale", "Bank A/C Number", "Bank Name", "Bank Branch Name", "IFSC Code"
      );
    }
    const rows = emps.map((e, i) => {
      const base = [
        String(i + 1), e.faculty_id || e.employee_id || "—", e.full_name, e.title || "", e.first_name || "", e.last_name || "",
        e.designation || "—", e.department || "—", fmtDateDisplay(e.date_of_birth), fmtDateDisplay(e.date_of_joining), e.father_name || "", e.gender || "",
        isAdmin ? (e.religion || "") : "Restricted", isAdmin ? (e.caste || "") : "Restricted", isAdmin ? (e.category || "") : "Restricted",
        e.pg_stream || "", e.pg_qualification || "", e.pg_university || "", e.pg_passing_year || "",
        e.ug_stream || "", e.ug_qualification || "", e.ug_university || "", e.ug_passing_year || "", e.additional_qualifications || "",
        e.teaching_experience_years || "", e.industry_experience_years || "", e.research_experience_years || "", e.other_experience_years || "",
        e.mobile_number || "—", e.college_email || "—", e.personal_email || "—", e.torii_email || "—", e.address || "",
      ];
      if (isAdmin && reportKey === "employee_master") {
        base.push(
          e.pan_number || "—", e.pf_nps_number || "—", e.aadhaar_number || "—", e.linkedin_url || "",
          e.salary_notes || "", e.bank_account_details || "—", e.bank_name || "—", e.bank_branch || "—", e.ifsc_code || "—"
        );
      }
      return base;
    });
    return {
      title: reportKey === "active_employees" ? "Active Employee Report" : "Employee Master Report",
      headers,
      rows,
    };
  }

  if (reportKey === "cl_balance") {
    const emps = filterEmployees(params);
    return {
      title: `CL Balance Report - ${year}`,
      headers: ["Employee ID", "Employee Name", "Department", "Status", "CL Opening", "CL Credited", "CL Available", "CL Utilised", "CL Balance"],
      rows: emps.map((e) => {
        const bal = getEmployeeLeaveBalance(e.id, "CL", year);
        return [
          e.employee_id, e.full_name, e.department || "—", e.employee_status,
          fmtNum(bal.opening), fmtNum(bal.credited), fmtNum(bal.available), fmtNum(bal.utilised), fmtNum(bal.balance),
        ];
      }),
    };
  }

  if (reportKey === "employee_leave_balance") {
    const sys = db.prepare("SELECT cl_first_month_rule FROM hr_systemsetting WHERE id = 1").get() as { cl_first_month_rule?: string };
    const emps = filterEmployees(params);
    return {
      title: `Employee-wise Leave Balance Report - ${year}`,
      headers: [
        "Employee ID", "Employee Name", "Department", "Date of Joining",
        "Completed Service", "Leave Eligibility", "Credit Method",
        "CL Opening", "CL Credited", "CL Utilised", "CL Balance",
        "EL Balance", "Comp Off Balance", "LOP Days", "Next CL Credit Date",
      ],
      rows: emps.map((e) => {
        const svc = getCompletedServiceInfo(e.date_of_joining, todayStr, sys?.cl_first_month_rule || "after_first_month");
        const cl = getEmployeeLeaveBalance(e.id, "CL", year);
        const el = getEmployeeLeaveBalance(e.id, "EL", year);
        const co = getEmployeeLeaveBalance(e.id, "Comp Off", year);
        const lop = (db.prepare("SELECT COALESCE(SUM(days), 0) AS t FROM hr_loprecord WHERE employee_id = ? AND year = ?").get(e.id, year) as any).t || 0;
        return [
          e.employee_id, e.full_name, e.department || "—", fmtDateDisplay(e.date_of_joining),
          svc.duration_label, svc.eligibility_label, svc.credit_method,
          fmtNum(cl.opening), fmtNum(cl.credited), fmtNum(cl.utilised), fmtNum(cl.balance),
          fmtNum(el.balance), fmtNum(co.balance), fmtNum(lop), fmtDateDisplay(svc.next_cl_credit_date),
        ];
      }),
    };
  }

  if (reportKey === "monthly_cl_credit") {
    const sys = db.prepare("SELECT cl_first_month_rule FROM hr_systemsetting WHERE id = 1").get() as { cl_first_month_rule?: string };
    const clauses = ["c.leave_type = 'CL'", "c.year = ?"];
    const args: any[] = [year];
    if (params.month) {
      clauses.push("c.month = ?");
      args.push(Number(params.month));
    }
    if (params.employee_name?.trim()) {
      clauses.push("e.full_name LIKE ?");
      args.push(`%${params.employee_name.trim()}%`);
    }
    if (params.employee_id?.trim()) {
      clauses.push("e.employee_id LIKE ?");
      args.push(`%${params.employee_id.trim()}%`);
    }
    if (params.department?.trim()) {
      clauses.push("lower(e.department) = lower(?)");
      args.push(params.department.trim());
    }
    const credits = db
      .prepare(
        `SELECT c.*, e.employee_id AS emp_code, e.full_name, e.department, e.date_of_joining
         FROM hr_leavecredit c JOIN hr_employee e ON e.id = c.employee_id
         WHERE ${clauses.join(" AND ")} ORDER BY c.month, c.credit_date, ${resolveEmployeeOrderClause(undefined, "e").replace("ORDER BY ", "")}`
      )
      .all(...args) as Array<any>;
    return {
      title: `Monthly CL Credit Report - ${year}`,
      headers: ["Credit Date", "Month / Year", "Employee ID", "Employee Name", "Department", "Service Duration", "Credit Method", "CL Credited", "Source", "Remarks"],
      rows: credits.map((c) => {
        const svc = getCompletedServiceInfo(c.date_of_joining, c.credit_date, sys?.cl_first_month_rule || "after_first_month");
        return [
          fmtDateDisplay(c.credit_date),
          `${MONTH_NAMES[c.month - 1]} ${c.year}`,
          c.emp_code,
          c.full_name,
          c.department || "—",
          svc.duration_label,
          svc.credit_method,
          fmtNum(c.credits),
          c.source,
          c.remarks || "",
        ];
      }),
    };
  }

  if (reportKey === "annual_cl_credit") {
    const sys = db.prepare("SELECT cl_first_month_rule FROM hr_systemsetting WHERE id = 1").get() as { cl_first_month_rule?: string };
    const emps = filterEmployees(params);
    return {
      title: `Annual CL Credit Report - ${year}`,
      headers: [
        "Employee ID", "Employee Name", "Department", "Date of Joining",
        "Completed Service", "Credit Method", "1st Anniversary Date",
        "Next CL Credit Date", "CL Opening", "CL Credited", "CL Utilised", "CL Balance",
      ],
      rows: emps.map((e) => {
        const svc = getCompletedServiceInfo(e.date_of_joining, todayStr, sys?.cl_first_month_rule || "after_first_month");
        const cl = getEmployeeLeaveBalance(e.id, "CL", year);
        return [
          e.employee_id, e.full_name, e.department || "—", fmtDateDisplay(e.date_of_joining),
          svc.duration_label, svc.credit_method, fmtDateDisplay(svc.first_anniversary),
          fmtDateDisplay(svc.next_cl_credit_date), fmtNum(cl.opening), fmtNum(cl.credited), fmtNum(cl.utilised), fmtNum(cl.balance),
        ];
      }),
    };
  }

  if (reportKey === "overall_leave_history") {
    const filterClauses = (alias: string, extraWhere: string) => {
      const clauses = [extraWhere];
      const args: any[] = [];
      if (params.employee_name?.trim()) {
        clauses.push("e.full_name LIKE ?");
        args.push(`%${params.employee_name.trim()}%`);
      }
      if (params.employee_id?.trim()) {
        clauses.push("e.employee_id LIKE ?");
        args.push(`%${params.employee_id.trim()}%`);
      }
      if (params.department?.trim()) {
        clauses.push("lower(e.department) = lower(?)");
        args.push(params.department.trim());
      }
      return { where: clauses.join(" AND "), args };
    };
    const crF = filterClauses("c", "c.year = ?");
    const credits = db
      .prepare(`SELECT c.*, e.employee_id AS emp_code, e.full_name, e.department FROM hr_leavecredit c JOIN hr_employee e ON e.id = c.employee_id WHERE ${crF.where}`)
      .all(year, ...crF.args) as Array<any>;
    const apF = filterClauses("a", "CAST(substr(a.from_date,1,4) AS INTEGER) = ?");
    const apps = db
      .prepare(`SELECT a.*, e.employee_id AS emp_code, e.full_name, e.department FROM hr_leaveapplication a JOIN hr_employee e ON e.id = a.employee_id WHERE ${apF.where}`)
      .all(year, ...apF.args) as Array<any>;
    const lpF = filterClauses("l", "l.year = ?");
    const lops = db
      .prepare(`SELECT l.*, e.employee_id AS emp_code, e.full_name, e.department FROM hr_loprecord l JOIN hr_employee e ON e.id = l.employee_id WHERE ${lpF.where}`)
      .all(year, ...lpF.args) as Array<any>;

    const combined: Array<{ sortDate: string; row: string[] }> = [];
    for (const c of credits) {
      combined.push({
        sortDate: c.credit_date,
        row: [fmtDateDisplay(c.credit_date), "Credit", c.emp_code, c.full_name, c.department || "—", c.leave_type, `+${fmtNum(c.credits)}`, c.source, c.remarks || ""],
      });
    }
    for (const a of apps) {
      combined.push({
        sortDate: a.from_date,
        row: [fmtDateDisplay(a.from_date), "Leave Entry", a.emp_code, a.full_name, a.department || "—", a.leave_type, `-${fmtNum(a.number_of_days)}`, a.approval_status, a.reason || a.remarks || ""],
      });
    }
    for (const l of lops) {
      combined.push({
        sortDate: l.date,
        row: [fmtDateDisplay(l.date), "LOP", l.emp_code, l.full_name, l.department || "—", "LOP", `-${fmtNum(l.days)}`, l.source, l.reason || l.remarks || ""],
      });
    }
    combined.sort((a, b) => (a.sortDate < b.sortDate ? 1 : -1));
    return {
      title: `Overall Leave History - ${year}`,
      headers: ["Date", "Record Type", "Employee ID", "Employee Name", "Department", "Leave Type", "Days (+Credit / -Used)", "Status / Source", "Reason / Remarks"],
      rows: combined.map((x) => x.row),
    };
  }

  if (reportKey === "comp_off") {
    const f = buildRecordFilterWhere("c", "worked_date", params);
    const items = db
      .prepare(
        `SELECT c.*, e.employee_id AS emp_code, e.full_name
         FROM hr_compoffrecord c JOIN hr_employee e ON e.id = c.employee_id
         ${f.where} ${resolveEmployeeOrderClause(undefined, "e")}, c.worked_date DESC`
      )
      .all(...f.args) as Array<any>;
    return {
      title: "Comp Off Report",
      headers: ["Employee ID", "Employee Name", "Worked Date", "Worked Day", "Comp Off Earned", "Availed Date", "Utilised", "Expiry Date", "Row Balance", "Approval Status", "Remarks"],
      rows: items.map((r) => {
        const exp = r.expiry_date && todayStr > r.expiry_date && r.approval_status === "Approved"
          ? Math.max(0, Number(r.comp_off_earned) - Number(r.comp_off_utilised))
          : 0;
        const rowBal = r.approval_status === "Approved" ? Math.max(0, round2(Number(r.comp_off_earned) - Number(r.comp_off_utilised) - exp)) : 0;
        return [
          r.emp_code, r.full_name, fmtDateDisplay(r.worked_date), r.worked_day || "—",
          fmtNum(r.comp_off_earned), fmtDateDisplay(r.availed_date), fmtNum(r.comp_off_utilised),
          fmtDateDisplay(r.expiry_date), fmtNum(rowBal), r.approval_status, r.remarks || "",
        ];
      }),
    };
  }

  if (reportKey === "lop") {
    const f = buildRecordFilterWhere("l", "date", params);
    const items = db
      .prepare(
        `SELECT l.*, e.employee_id AS emp_code, e.full_name, e.department
         FROM hr_loprecord l JOIN hr_employee e ON e.id = l.employee_id
         ${f.where} ORDER BY l.date DESC, ${resolveEmployeeOrderClause(undefined, "e").replace("ORDER BY ", "")}`
      )
      .all(...f.args) as Array<any>;
    return {
      title: "Loss of Pay (LOP) Report",
      headers: ["Employee ID", "Employee Name", "Department", "Date", "Month", "Year", "LOP Days", "Source", "Reason", "Remarks"],
      rows: items.map((r) => [
        r.emp_code, r.full_name, r.department || "—", fmtDateDisplay(r.date),
        MONTH_NAMES[r.month - 1], String(r.year), fmtNum(r.days), r.source, r.reason || "", r.remarks || "",
      ]),
    };
  }

  if (reportKey === "resigned_employees") {
    const clauses: string[] = [];
    const args: any[] = [];
    if (params.employee_name?.trim()) {
      clauses.push("e.full_name LIKE ?");
      args.push(`%${params.employee_name.trim()}%`);
    }
    if (params.employee_id?.trim()) {
      clauses.push("e.employee_id LIKE ?");
      args.push(`%${params.employee_id.trim()}%`);
    }
    if (params.department?.trim()) {
      clauses.push("lower(e.department) = lower(?)");
      args.push(params.department.trim());
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const items = db
      .prepare(
        `SELECT r.*, e.employee_id AS emp_code, e.full_name, e.department, e.designation, e.date_of_joining
         FROM hr_resignedemployee r JOIN hr_employee e ON e.id = r.employee_id ${where ? `${where} AND e.is_deleted = 0` : "WHERE e.is_deleted = 0"} ${resolveResignedOrderClause("r", "e")}`
      )
      .all(...args) as Array<any>;
    return {
      title: "Resigned Employee Report",
      headers: [
        "Employee ID", "Employee Name", "Department", "Designation", "Date of Joining",
        "Last Working Date", "Service Duration", "Handover", "F&F Settlement", "Remarks",
      ],
      rows: items.map((r) => [
        r.emp_code,
        r.full_name,
        r.department || "—",
        r.designation || "—",
        fmtDateDisplay(r.date_of_joining),
        fmtDateDisplay(r.last_working_date),
        computeEmploymentDuration(r.date_of_joining, r.last_working_date),
        r.handover_status || "Pending",
        r.fnf_settlement_status || "Pending",
        r.remarks || "—",
      ]),
    };
  }

  if (reportKey === "salary") {
    const emps = filterEmployees(params);
    return {
      title: `Restricted Salary Report (${MONTH_NAMES[month - 1]} ${year})`,
      headers: ["Employee ID", "Employee Name", "Designation", "Department", "Monthly Salary", "Annual CTC", "Effective Date", "Monthly LOP Days", "Remarks"],
      rows: emps.map((e) => {
        const sal = db.prepare("SELECT * FROM hr_salarydetail WHERE employee_id = ?").get(e.id) as Record<string, any> | undefined;
        const lopM = (db.prepare("SELECT COALESCE(SUM(days), 0) AS t FROM hr_loprecord WHERE employee_id = ? AND year = ? AND month = ?").get(e.id, year, month) as any).t || 0;
        return [
          e.employee_id, e.full_name, e.designation || "—", e.department || "—",
          sal ? Number(sal.monthly_salary).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "0.00",
          sal ? Number(sal.annual_ctc).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "0.00",
          sal ? fmtDateDisplay(sal.effective_date) : "—",
          fmtNum(lopM),
          sal?.remarks || "",
        ];
      }),
    };
  }

  if (reportKey === "comp_off_expiry") {
    const clauses = ["e.is_deleted = 0", "c.expiry_date IS NOT NULL", "c.expiry_date != ''"];
    const args: any[] = [];
    if (params.employee_name?.trim()) {
      clauses.push("e.full_name LIKE ?");
      args.push(`%${params.employee_name.trim()}%`);
    }
    const rows = db
      .prepare(
        `SELECT c.*, e.employee_id AS emp_code, e.full_name, e.department
         FROM hr_compoffrecord c JOIN hr_employee e ON e.id = c.employee_id
         WHERE ${clauses.join(" AND ")} ORDER BY c.expiry_date ASC`
      )
      .all(...args) as Array<any>;
    return {
      title: "Comp Off Expiry Report",
      headers: ["Employee ID", "Employee Name", "Worked Date", "Holiday Type", "Purpose of Work", "Earned", "Utilised", "Remaining", "Expiry Date", "Status"],
      rows: rows.map((r) => {
        const rem = Math.max(0, round2(Number(r.comp_off_earned || 0) - Number(r.comp_off_utilised || 0)));
        const st = Number(r.comp_off_utilised || 0) >= Number(r.comp_off_earned || 0) ? "Utilised" : todayStr > r.expiry_date ? "Expired" : "Available";
        return [
          r.emp_code, r.full_name, fmtDateDisplay(r.worked_date), r.holiday_type || "—", r.purpose_of_work || "—",
          fmtNum(r.comp_off_earned), fmtNum(r.comp_off_utilised), fmtNum(rem), fmtDateDisplay(r.expiry_date), st,
        ];
      }),
    };
  }

  if (reportKey === "hourly_permission" || reportKey === "monthly_permission_hours") {
    const f = buildRecordFilterWhere("p", "permission_date", params);
    const items = db
      .prepare(
        `SELECT p.*, e.employee_id AS emp_code, e.full_name, e.department
         FROM hr_hourlypermission p JOIN hr_employee e ON e.id = p.employee_id
         ${f.where ? f.where + " AND p.is_deleted = 0" : "WHERE p.is_deleted = 0"}
         ORDER BY p.permission_date DESC, p.from_time DESC`
      )
      .all(...f.args) as Array<any>;
    if (reportKey === "monthly_permission_hours") {
      const grp = new Map<string, { emp_code: string; full_name: string; department: string; count: number; mins: number }>();
      for (const p of items) {
        const k = p.emp_code;
        const cur = grp.get(k) || { emp_code: p.emp_code, full_name: p.full_name, department: p.department || "—", count: 0, mins: 0 };
        cur.count += 1;
        cur.mins += Number(p.duration_minutes || 0);
        grp.set(k, cur);
      }
      return {
        title: `Monthly Permission Hours Report (${MONTH_NAMES[month - 1]} ${year})`,
        headers: ["Employee ID", "Employee Name", "Department", "Permissions Taken", "Total Minutes", "Total Permission Hours"],
        rows: [...grp.values()].map((g) => [g.emp_code, g.full_name, g.department, String(g.count), String(g.mins), fmtNum(round2(g.mins / 60))]),
      };
    }
    return {
      title: "Hourly Permission Report",
      headers: ["Employee ID", "Employee Name", "Permission Date", "Permission Type", "From Time", "To Time", "Duration (Mins)", "Duration (Hours)", "Reason", "Remarks"],
      rows: items.map((p) => [
        p.emp_code, p.full_name, fmtDateDisplay(p.permission_date), p.permission_type,
        p.from_time, p.to_time, String(p.duration_minutes), fmtNum(round2(p.duration_minutes / 60)), p.reason || "", p.remarks || "",
      ]),
    };
  }

  if (reportKey === "pending_documents" || reportKey === "employee_documents") {
    const clauses = reportKey === "pending_documents" ? ["d.status = 'Pending'"] : ["1=1"];
    const args: any[] = [];
    if (params.employee_name?.trim()) {
      clauses.push("e.full_name LIKE ?");
      args.push(`%${params.employee_name.trim()}%`);
    }
    if (params.employee_id?.trim()) {
      clauses.push("e.employee_id LIKE ?");
      args.push(`%${params.employee_id.trim()}%`);
    }
    if (params.department?.trim()) {
      clauses.push("lower(e.department) = lower(?)");
      args.push(params.department.trim());
    }
    const items = db
      .prepare(
        `SELECT d.*, e.employee_id AS emp_code, e.full_name, e.department
         FROM hr_employeedocument d JOIN hr_employee e ON e.id = d.employee_id
         WHERE ${clauses.join(" AND ")} ORDER BY e.full_name`
      )
      .all(...args) as Array<any>;
    return {
      title: reportKey === "employee_documents" ? "Employee Documents Report" : "Pending Documents Report",
      headers: ["Employee ID", "Employee Name", "Department", "Document Category", "Document Title", "Status", "Remarks"],
      rows: items.map((d) => [d.emp_code, d.full_name, d.department || "—", d.category, d.document_title, d.status, d.remarks || ""]),
    };
  }

  throw new Error(`Unknown report key: ${reportKey}`);
}

export function computeEmploymentDuration(dojStr: string | null | undefined, lwdStr: string | null | undefined): string {
  if (!dojStr || !lwdStr) return "—";
  const doj = new Date(dojStr.slice(0, 10));
  const lwd = new Date(lwdStr.slice(0, 10));
  if (Number.isNaN(doj.getTime()) || Number.isNaN(lwd.getTime()) || lwd < doj) return "—";
  let totalMonths = (lwd.getFullYear() - doj.getFullYear()) * 12 + (lwd.getMonth() - doj.getMonth());
  if (lwd.getDate() < doj.getDate()) totalMonths = Math.max(0, totalMonths - 1);
  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;
  return `${years} Year${years !== 1 ? "s" : ""} ${months} Month${months !== 1 ? "s" : ""}`;
}

export async function exportGenericExcelBuffer(
  title: string,
  headers: string[],
  rows: string[][],
  columnDropdowns?: Record<number, string[]>
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(title.replace(/[\\/?*\[\]:]/g, " ").slice(0, 31) || "Report");

  ws.getCell(1, 1).value = `TORII MINDS LLP - ${title}`;
  ws.getCell(1, 1).font = { bold: true, size: 13, color: { argb: "FF0F1E36" } };
  ws.getCell(2, 1).value = `Generated on: ${fmtDateDisplay(todayIso())}`;
  ws.getCell(2, 1).font = { italic: true, size: 9, color: { argb: "FF4B5563" } };

  const headerRowIdx = 4;
  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: "thin", color: { argb: "FFD1D5DB" } },
    left: { style: "thin", color: { argb: "FFD1D5DB" } },
    bottom: { style: "thin", color: { argb: "FFD1D5DB" } },
    right: { style: "thin", color: { argb: "FFD1D5DB" } },
  };

  headers.forEach((h, i) => {
    const cell = ws.getCell(headerRowIdx, i + 1);
    cell.value = h;
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F1E36" } };
    cell.font = { bold: true, size: 10, color: { argb: "FFFFFFFF" } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = thinBorder;
  });

  rows.forEach((row, rIdx) => {
    row.forEach((val, cIdx) => {
      const cell = ws.getCell(headerRowIdx + 1 + rIdx, cIdx + 1);
      cell.value = String(val ?? "");
      if (cIdx < 2 && headers[cIdx].includes("ID")) {
        cell.numFmt = "@";
      }
      cell.border = thinBorder;
      cell.alignment = { vertical: "middle", wrapText: true };
    });
  });

  if (columnDropdowns) {
    const maxDataRow = Math.max(headerRowIdx + rows.length + 50, 100);
    for (const [colIdxStr, options] of Object.entries(columnDropdowns)) {
      const colNum = Number(colIdxStr) + 1;
      if (!Number.isFinite(colNum) || colNum < 1 || !options.length) continue;
      const formula = `"${options.map((opt) => opt.replace(/"/g, '""')).join(",")}"`;
      for (let r = headerRowIdx + 1; r <= maxDataRow; r += 1) {
        ws.getCell(r, colNum).dataValidation = {
          type: "list",
          allowBlank: true,
          formulae: [formula],
          showErrorMessage: false,
        };
      }
    }
  }

  headers.forEach((h, i) => {
    const maxLen = Math.max(h.length, ...rows.slice(0, 200).map((r) => String(r[i] ?? "").length));
    ws.getColumn(i + 1).width = Math.min(Math.max(maxLen + 4, 12), 40);
  });

  ws.views = [{ state: "frozen", ySplit: 4 }];
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export async function exportGenericPdfBuffer(title: string, headers: string[], rows: string[][]): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ layout: "landscape", size: "A4", margin: 24 });
    const chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));

    doc.fillColor("#0F1E36").font("Helvetica-Bold").fontSize(13).text(`TORII MINDS LLP — ${title}`);
    doc.fillColor("#4B5563").font("Helvetica").fontSize(8.5).text(`Generated on: ${fmtDateDisplay(todayIso())} | Total Records: ${rows.length}`);
    doc.moveDown(0.6);

    const startX = 24;
    const totalW = 841.89 - 48;

    // Wide datasets (e.g. 42-column Employee Master Details) render as structured profile cards so text stays crisp and readable
    if (headers.length > 16) {
      if (rows.length === 0) {
        doc.fillColor("#000000").font("Helvetica").fontSize(9.5).text("No matching employee records found.");
        doc.end();
        return;
      }
      const colsPerRow = 3;
      const cellW = totalW / colsPerRow;
      rows.forEach((row, idx) => {
        if (idx > 0 && doc.y > 460) doc.addPage();
        const headingText = `${row[0] ? `#${row[0]} — ` : ""}${row[2] || "Employee"} (${row[1] || "—"})`;
        if (doc.y > 510) doc.addPage();
        const headerY = doc.y;
        doc.rect(startX, headerY, totalW, 20).fill("#0F1E36");
        doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(8.5).text(headingText, startX + 8, headerY + 5, { width: totalW - 16 });
        let y = headerY + 20;

        for (let i = 0; i < headers.length; i += colsPerRow) {
          const rowH = 26;
          if (y + rowH > 565) {
            doc.addPage();
            y = 24;
          }
          for (let c = 0; c < colsPerRow; c += 1) {
            const idxField = i + c;
            if (idxField >= headers.length) break;
            const x = startX + c * cellW;
            doc.rect(x, y, cellW, rowH).stroke("#CBD5E1");
            doc.fillColor("#4B5563").font("Helvetica-Bold").fontSize(6.5).text(headers[idxField], x + 5, y + 4, { width: cellW - 10, ellipsis: true });
            doc.fillColor("#0F172A").font("Helvetica").fontSize(7.5).text(String(row[idxField] ?? "—") || "—", x + 5, y + 14, { width: cellW - 10, ellipsis: true });
          }
          y += rowH;
        }
        doc.y = y + 10;
      });
      doc.end();
      return;
    }

    const colW = totalW / Math.max(1, headers.length);
    let y = doc.y;

    const drawHdr = () => {
      doc.rect(startX, y, totalW, 24).fill("#0F1E36");
      doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(7.5);
      headers.forEach((h, i) => {
        doc.text(h, startX + i * colW + 3, y + 6, { width: colW - 6, align: "left", ellipsis: true });
      });
      y += 24;
    };
    drawHdr();

    const safeRows = rows.length ? rows : [["No matching records found.", ...Array(Math.max(0, headers.length - 1)).fill("")]];
    safeRows.forEach((row, idx) => {
      const rowH = 20;
      if (y + rowH > 560) {
        doc.addPage();
        y = 24;
        drawHdr();
      }
      if (idx % 2 === 1) doc.rect(startX, y, totalW, rowH).fill("#F8FAFC");
      doc.rect(startX, y, totalW, rowH).stroke("#CBD5E1");
      doc.fillColor("#000000").font("Helvetica").fontSize(7);
      row.forEach((val, i) => {
        doc.text(String(val ?? ""), startX + i * colW + 3, y + 5, { width: colW - 6, align: "left", ellipsis: true });
      });
      y += rowH;
    });
    doc.end();
  });
}

function resolveToriiLogoPath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), "../frontend/public/img/torii_logo.png"),
    path.resolve(process.cwd(), "frontend/public/img/torii_logo.png"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export async function exportEmployeeInformationSheetPdfBuffer(
  employees: Array<Record<string, any>>,
  isAdmin: boolean
): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ layout: "portrait", size: "A4", margin: 32 });
    const chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));

    const logoPath = resolveToriiLogoPath();
    const startX = 32;
    const totalW = 595.28 - 64; // A4 portrait width minus margins
    const pairLabelW = 104;
    const pairValW = totalW / 2 - pairLabelW;
    const maxY = 790;

    if (employees.length === 0) {
      doc.fillColor("#0F1E36").font("Helvetica-Bold").fontSize(13).text("TORII MINDS LLP — EMPLOYEE INFORMATION SHEET");
      doc.moveDown(0.5);
      doc.fillColor("#4B5563").font("Helvetica").fontSize(10).text("No matching employee records found.");
      doc.end();
      return;
    }

    const drawHeaderBanner = (emp: Record<string, any>, slNo: number, continued = false) => {
      const y0 = 28;
      doc.rect(startX, y0, totalW, 54).fill("#0F1E36");
      if (logoPath) {
        try {
          doc.image(logoPath, startX + 12, y0 + 9, { fit: [108, 36] });
        } catch {
          // ignore logo render errors
        }
      }
      doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(13).text("TORII MINDS LLP", startX + 130, y0 + 11, {
        width: totalW - 144,
        align: "right",
      });
      doc.fillColor("#E2E8F0").font("Helvetica-Bold").fontSize(10).text(
        continued ? `EMPLOYEE INFORMATION SHEET (Continued)` : "EMPLOYEE INFORMATION SHEET",
        startX + 130,
        y0 + 30,
        { width: totalW - 144, align: "right" }
      );

      // Metadata summary strip
      const stripY = y0 + 54;
      doc.rect(startX, stripY, totalW, 22).fill("#E9EFF6").stroke("#CBD5E1");
      doc.fillColor("#1E293B").font("Helvetica-Bold").fontSize(8.5).text(
        `Sl. No.: ${slNo}    |    Employee ID: ${emp.employee_id || "—"}    |    Faculty ID: ${emp.faculty_id || "—"}    |    Staff: ${emp.full_name || "—"}`,
        startX + 10,
        stripY + 7,
        { width: totalW - 20, ellipsis: true }
      );
      return stripY + 30;
    };

    employees.forEach((emp, empIdx) => {
      if (empIdx > 0) doc.addPage();
      const slNo = empIdx + 1;
      let y = drawHeaderBanner(emp, slNo, false);

      const v = (val: unknown, fallback = "—") => {
        const s = String(val ?? "").trim();
        return s || fallback;
      };

      const sections: Array<{
        title: string;
        rows: Array<
          | { full: true; label: string; value: string }
          | { full?: false; pairs: [[string, string], [string, string]?] }
        >;
      }> = [
        {
          title: "1. PERSONAL DETAILS",
          rows: [
            { pairs: [["Sl. No.", String(slNo)], ["Faculty ID", v(emp.faculty_id)]] },
            { pairs: [["Staff Full Name", v(emp.full_name)], ["Title", v(emp.title)]] },
            { pairs: [["First Name", v(emp.first_name)], ["Surname", v(emp.last_name)]] },
            { pairs: [["Date of Birth", fmtDateDisplay(emp.date_of_birth)], ["Gender", v(emp.gender)]] },
            {
              pairs: [
                ["Father Name", v(emp.father_name)],
                ["Religion", isAdmin ? v(emp.religion) : "Restricted"],
              ],
            },
            {
              pairs: [
                ["Caste", isAdmin ? v(emp.caste) : "Restricted"],
                ["Category", isAdmin ? v(emp.category) : "Restricted"],
              ],
            },
          ],
        },
        {
          title: "2. EMPLOYMENT DETAILS",
          rows: [
            { pairs: [["Unique Employee ID", v(emp.employee_id)], ["Designation", v(emp.designation)]] },
            { pairs: [["Department Name", v(emp.department)], ["Date of Joining", fmtDateDisplay(emp.date_of_joining)]] },
            { pairs: [["Employee Status", v(emp.employee_status)], ["Employment Type", v(emp.employment_type)]] },
            { pairs: [["Working Location", v(emp.working_location)], ["Reporting Manager", v(emp.reporting_manager)]] },
          ],
        },
        {
          title: "3. EDUCATIONAL QUALIFICATIONS",
          rows: [
            { pairs: [["PG Stream", v(emp.pg_stream)], ["PG Course", v(emp.pg_qualification)]] },
            { pairs: [["PG University", v(emp.pg_university)], ["PG Year of Passing", v(emp.pg_passing_year)]] },
            { pairs: [["UG Stream", v(emp.ug_stream)], ["UG Course / Branch", v(emp.ug_qualification)]] },
            { pairs: [["UG University", v(emp.ug_university)], ["UG Year of Passing", v(emp.ug_passing_year)]] },
            { full: true, label: "Others", value: v(emp.additional_qualifications) },
          ],
        },
        {
          title: "4. EXPERIENCE DETAILS",
          rows: [
            {
              pairs: [
                ["Teaching Exp (Lecturer/Asst. Prof Yrs)", v(emp.teaching_experience_years)],
                ["Industry Experience (Years)", v(emp.industry_experience_years)],
              ],
            },
            {
              pairs: [
                ["Research Experience (Years)", v(emp.research_experience_years)],
                ["Any Other Experience (Years)", v(emp.other_experience_years)],
              ],
            },
          ],
        },
        {
          title: "5. CONTACT DETAILS",
          rows: [
            { pairs: [["Mobile Number", v(emp.mobile_number)], ["E-Mail (NCET Mail ID)", v(emp.college_email)]] },
            { pairs: [["E-Mail (Gmail ID)", v(emp.personal_email)], ["E-Mail (Torii Mail ID)", v(emp.torii_email)]] },
            { full: true, label: "LinkedIn Profile Link", value: v(emp.linkedin_url) },
            { full: true, label: "Address", value: v(emp.address) },
          ],
        },
      ];

      if (isAdmin) {
        sections.push({
          title: "6. CONFIDENTIAL AND BANK DETAILS (HR ADMIN ONLY)",
          rows: [
            { pairs: [["PAN Number", v(emp.pan_number)], ["Latest PF/NPS Number", v(emp.pf_nps_number)]] },
            { pairs: [["Aadhaar Number", v(emp.aadhaar_number)], ["Pay Scale", v(emp.salary_notes)]] },
            { pairs: [["Bank A/C Number", v(emp.bank_account_details)], ["Bank Name", v(emp.bank_name)]] },
            { pairs: [["Bank Branch Name", v(emp.bank_branch)], ["IFSC Code", v(emp.ifsc_code)]] },
          ],
        });
      }

      const ensureRoom = (needH: number) => {
        if (y + needH > maxY) {
          doc.addPage();
          y = drawHeaderBanner(emp, slNo, true);
        }
      };

      sections.forEach((sec) => {
        ensureRoom(44);
        doc.rect(startX, y, totalW, 19).fill("#E2E8F0").stroke("#CBD5E1");
        doc.fillColor("#0F1E36").font("Helvetica-Bold").fontSize(8.5).text(sec.title, startX + 8, y + 5.5, { width: totalW - 16 });
        y += 19;

        sec.rows.forEach((r) => {
          const isFull = "full" in r && r.full;
          const rowH = isFull ? 28 : 22;
          ensureRoom(rowH);

          if (isFull) {
            doc.rect(startX, y, pairLabelW, rowH).fill("#F8FAFC").stroke("#CBD5E1");
            doc.rect(startX + pairLabelW, y, totalW - pairLabelW, rowH).stroke("#CBD5E1");
            doc.fillColor("#475569").font("Helvetica-Bold").fontSize(7.5).text(r.label, startX + 6, y + 7, { width: pairLabelW - 12 });
            doc.fillColor("#0F172A").font("Helvetica").fontSize(8).text(r.value, startX + pairLabelW + 6, y + 6, {
              width: totalW - pairLabelW - 12,
              height: rowH - 8,
              ellipsis: true,
            });
          } else {
            const halfW = totalW / 2;
            const left = r.pairs[0];
            const right = r.pairs[1];
            [
              { pair: left, x0: startX },
              ...(right ? [{ pair: right, x0: startX + halfW }] : []),
            ].forEach(({ pair, x0 }) => {
              doc.rect(x0, y, pairLabelW, rowH).fill("#F8FAFC").stroke("#CBD5E1");
              doc.rect(x0 + pairLabelW, y, pairValW, rowH).stroke("#CBD5E1");
              doc.fillColor("#475569").font("Helvetica-Bold").fontSize(7.3).text(pair[0], x0 + 5, y + 6, {
                width: pairLabelW - 10,
                ellipsis: true,
              });
              doc.fillColor("#0F172A").font("Helvetica").fontSize(8).text(pair[1], x0 + pairLabelW + 6, y + 7, {
                width: pairValW - 12,
                ellipsis: true,
              });
            });
          }
          y += rowH;
        });
        y += 8;
      });

      // Footer timestamp
      doc.fillColor("#64748B").font("Helvetica").fontSize(7.5).text(
        `Generated on: ${fmtDateDisplay(todayIso())}  |  Torii Minds LLP — Confidential HR Record`,
        startX,
        805,
        { width: totalW, align: "right" }
      );
    });

    doc.end();
  });
}
