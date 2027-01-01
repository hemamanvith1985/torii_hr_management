import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import { getDb, getPaths } from "../db/connection.js";
import type { AuthUserSummary } from "../utils/audit.js";
import { logAudit } from "../utils/audit.js";
import { resolveEmployeeOrderClause, resolveResignedOrderClause } from "../utils/employeeSort.js";
import { MONTH_NAMES, fmtDateDisplay, nowIso, parseDec, round2, toIsoDate, todayIso } from "../utils/format.js";
import { syncAttendanceSideEffects, syncLeaveApplicationLopSideEffects } from "./leaveEngine.js";
import { computeEmploymentDuration } from "./reports.js";

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

export const SHEET_TYPE_CHOICES = [
  { value: "ignore", label: "Skip / Do Not Import" },
  { value: "employee_master", label: "Employee Master Info" },
  { value: "daily_attendance", label: "Daily Attendance" },
  { value: "resigned_employees", label: "Resigned Employees" },
  { value: "date_wise_leave", label: "Date-Wise Leave Entries" },
  { value: "comp_off", label: "Comp Off Details" },
  { value: "lop", label: "LOP Records" },
  { value: "monthly_summary", label: "Monthly Attendance Summary (Reconcile Only)" },
  { value: "salary", label: "Salary Details" },
] as const;

export const TARGET_FIELD_OPTIONS: Record<string, Array<{ value: string; label: string }>> = {
  employee_master: [
    { value: "", label: "-- Ignore --" },
    { value: "employee_id", label: "Employee ID" },
    { value: "faculty_id", label: "Faculty ID" },
    { value: "full_name", label: "Staff Full Name" },
    { value: "title", label: "Title" },
    { value: "first_name", label: "First Name" },
    { value: "last_name", label: "Surname" },
    { value: "designation", label: "Designation" },
    { value: "department", label: "Department Name" },
    { value: "date_of_birth", label: "Date of Birth" },
    { value: "date_of_joining", label: "Date of Joining" },
    { value: "father_name", label: "Father Name" },
    { value: "gender", label: "Gender" },
    { value: "religion", label: "Religion" },
    { value: "caste", label: "Caste" },
    { value: "category", label: "Category" },
    { value: "pg_stream", label: "PG Stream" },
    { value: "pg_qualification", label: "PG Course" },
    { value: "pg_university", label: "PG University" },
    { value: "pg_passing_year", label: "PG Year of Passing" },
    { value: "ug_stream", label: "UG Stream" },
    { value: "ug_qualification", label: "UG Course/Branch/Combination" },
    { value: "ug_university", label: "UG University" },
    { value: "ug_passing_year", label: "UG Year of Passing" },
    { value: "additional_qualifications", label: "Others" },
    { value: "teaching_experience_years", label: "Teaching Experience as Lecturer/Assistant Professor (Years)" },
    { value: "industry_experience_years", label: "Industry Experience (Years)" },
    { value: "research_experience_years", label: "Research Experience (Years)" },
    { value: "other_experience_years", label: "Any Other Experience (Years)" },
    { value: "previous_experience", label: "Previous Experience" },
    { value: "total_experience", label: "Total Experience" },
    { value: "mobile_number", label: "Mobile Number" },
    { value: "emergency_contact_number", label: "Emergency Contact" },
    { value: "college_email", label: "E-Mail (NCET Mail ID)" },
    { value: "personal_email", label: "E-Mail (Gmail ID)" },
    { value: "torii_email", label: "E-Mail (Torii Mail ID)" },
    { value: "address", label: "Address" },
    { value: "pan_number", label: "PAN Number" },
    { value: "pf_nps_number", label: "Latest PF/NPS Number" },
    { value: "aadhaar_number", label: "Aadhaar Number" },
    { value: "linkedin_url", label: "LinkedIn Profile Link" },
    { value: "salary_notes", label: "Pay Scale" },
    { value: "bank_account_details", label: "Bank A/C Number" },
    { value: "bank_name", label: "Bank Name" },
    { value: "bank_branch", label: "Bank Branch Name" },
    { value: "ifsc_code", label: "IFSC Code" },
    { value: "employment_type", label: "Employment Type" },
    { value: "working_location", label: "Working Location" },
    { value: "employee_status", label: "Employee Status" },
    { value: "reporting_manager", label: "Reporting Manager" },
    { value: "seniority_order", label: "Seniority Rank (1, 2, 3...)" },
  ],
  resigned_employees: [
    { value: "", label: "-- Ignore --" },
    { value: "employee_id", label: "Employee ID" },
    { value: "full_name", label: "Employee Name" },
    { value: "designation", label: "Designation" },
    { value: "department", label: "Department" },
    { value: "date_of_joining", label: "Date of Joining" },
    { value: "resignation_date", label: "Resignation Date" },
    { value: "last_working_date", label: "Last Working Date" },
    { value: "notice_period_served", label: "Notice Period Served" },
    { value: "reason_for_resignation", label: "Reason for Resignation" },
    { value: "handover_status", label: "Handover Status" },
    { value: "assets_returned", label: "Assets Returned" },
    { value: "experience_letter_status", label: "Experience Letter Status" },
    { value: "relieving_letter_status", label: "Relieving Letter Status" },
    { value: "fnf_settlement_status", label: "F&F Settlement Status" },
    { value: "remarks", label: "Remarks" },
  ],
  date_wise_leave: [
    { value: "", label: "-- Ignore --" },
    { value: "employee_id", label: "Employee ID" },
    { value: "full_name", label: "Employee Name" },
    { value: "date_text", label: "Leave Date / Range" },
    { value: "month", label: "Month" },
    { value: "leave_type", label: "Leave Type" },
    { value: "days", label: "Days" },
    { value: "remarks", label: "Remarks" },
  ],
  comp_off: [
    { value: "", label: "-- Ignore --" },
    { value: "employee_id", label: "Employee ID" },
    { value: "full_name", label: "Staff Name" },
    { value: "worked_date", label: "Worked Date" },
    { value: "worked_day", label: "Worked Day" },
    { value: "comp_off_earned", label: "Comp-Off Earned" },
    { value: "availed_date", label: "Availed Date" },
    { value: "comp_off_utilised", label: "Utilised" },
    { value: "remarks", label: "Remarks" },
  ],
  monthly_summary: [
    { value: "", label: "-- Ignore --" },
    { value: "employee_id", label: "Employee ID" },
    { value: "full_name", label: "Staff Name" },
    { value: "cl_credited", label: "CL Credit" },
    { value: "cl_utilised", label: "CL Utilised" },
    { value: "cl_balance", label: "CL Balance (Reconcile Only)" },
    { value: "lop_days", label: "LOP Days" },
    { value: "remarks", label: "Remarks" },
  ],
  salary: [
    { value: "", label: "-- Ignore --" },
    { value: "employee_id", label: "Employee ID" },
    { value: "full_name", label: "Employee Name" },
    { value: "monthly_salary", label: "Monthly Salary" },
    { value: "annual_ctc", label: "Annual CTC" },
    { value: "effective_date", label: "Effective Date" },
    { value: "remarks", label: "Remarks" },
  ],
  daily_attendance: [
    { value: "", label: "-- Ignore --" },
    { value: "date", label: "Date" },
    { value: "employee_id", label: "Employee ID" },
    { value: "full_name", label: "Employee Name" },
    { value: "department", label: "Department" },
    { value: "attendance_status", label: "Attendance Status" },
    { value: "leave_type", label: "Leave Type" },
    { value: "day_mode", label: "Full Day / Half Day" },
    { value: "remarks", label: "Remarks" },
  ],
  lop: [
    { value: "", label: "-- Ignore --" },
    { value: "employee_id", label: "Employee ID" },
    { value: "full_name", label: "Employee Name" },
    { value: "date", label: "Date" },
    { value: "days", label: "Number of LOP Days" },
    { value: "reason", label: "Reason" },
    { value: "remarks", label: "Remarks" },
  ],
};

function excelDateToIso(d: Date): string {
  // SheetJS cellDates can emit dates 1ms-60s before midnight local time due to 1900 epoch rounding
  const snapped = new Date(Math.round(d.getTime() / 60000) * 60000);
  return toIsoDate(snapped);
}

function cleanText(val: unknown): string {
  if (val === null || val === undefined) return "";
  const s = String(val).trim();
  if (!s || s === "—" || s === "–" || s === "-" || s.toLowerCase() === "n/a") return "";
  return s;
}

function readCellFormatted(sheet: XLSX.WorkSheet, r: number, c: number): { raw: unknown; text: string; numFmt: string } {
  const addr = XLSX.utils.encode_cell({ r, c });
  const cell = sheet[addr];
  if (!cell) return { raw: "", text: "", numFmt: "" };
  let text = "";
  if (cell.w !== undefined) {
    text = String(cell.w).trim();
  } else if (cell.v instanceof Date && !Number.isNaN(cell.v.getTime())) {
    text = excelDateToIso(cell.v);
    text = toIsoDate(cell.v);
  } else if (cell.v !== undefined) {
    text = String(cell.v).trim();
  }
  return { raw: cell.v ?? "", text, numFmt: String(cell.z || "") };
}

export function cellToIdStr(cellInfo: { raw: unknown; text: string; numFmt: string }): string {
  if (cellInfo.raw === null || cellInfo.raw === undefined || cellInfo.raw === "") return "";
  if (typeof cellInfo.raw === "string") return cellInfo.raw.trim();
  if (typeof cellInfo.raw === "number") {
    if (cellInfo.text && /^0+\d+$/.test(cellInfo.text)) return cellInfo.text;
    if (Number.isInteger(cellInfo.raw)) {
      const numStr = String(cellInfo.raw);
      const fmt = cellInfo.numFmt.trim();
      if (fmt && /^0+$/.test(fmt)) return numStr.padStart(fmt.length, "0");
      return numStr;
    }
    return String(cellInfo.raw).trim();
  }
  return cellInfo.text;
}

export function parseFlexibleDate(val: unknown, defaultYear = 2026): { start: string | null; end: string | null; warning: string | null } {
  if (val === null || val === undefined || val === "") return { start: null, end: null, warning: null };
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const iso = excelDateToIso(val);
    return { start: iso, end: iso, warning: null };
  }
  const text = String(val).replace(/\s+/g, " ").trim().replace(/\.$/, "");
  if (!text || text === "0" || text === "-" || text === "—") return { start: null, end: null, warning: null };

  const rangeMatch = text.match(/^(.+?)\s+to\s+(.+)$/i);
  if (rangeMatch) {
    const left = parseFlexibleDate(rangeMatch[1], defaultYear);
    const right = parseFlexibleDate(rangeMatch[2], defaultYear);
    if (left.start && right.start && right.start >= left.start) {
      return { start: left.start, end: right.start, warning: `Parsed date range '${text}' as ${left.start} to ${right.start}` };
    }
    return { start: null, end: null, warning: `Could not parse date range '${text}'` };
  }

  const isoMatch = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    const d = new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
    if (!Number.isNaN(d.getTime())) return { start: toIsoDate(d), end: toIsoDate(d), warning: null };
  }

  const dmyMatch = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const d = new Date(Number(dmyMatch[3]), Number(dmyMatch[2]) - 1, Number(dmyMatch[1]));
    if (!Number.isNaN(d.getTime())) return { start: toIsoDate(d), end: toIsoDate(d), warning: null };
  }

  const cleaned = text.replace(/(\d+)(st|nd|rd|th)\b/gi, "$1").replace(/,/g, " ").replace(/\s+/g, " ").trim();
  const dMonY = cleaned.match(/^(\d{1,2})[\s-]+([A-Za-z]+)[\s-]+(\d{4})$/);
  if (dMonY && MONTH_NAME_MAP[dMonY[2].toLowerCase()]) {
    const m = MONTH_NAME_MAP[dMonY[2].toLowerCase()];
    const d = new Date(Number(dMonY[3]), m - 1, Number(dMonY[1]));
    if (!Number.isNaN(d.getTime())) return { start: toIsoDate(d), end: toIsoDate(d), warning: null };
  }

  const dMon = cleaned.match(/^(\d{1,2})[\s-]+([A-Za-z]+)$/);
  if (dMon && MONTH_NAME_MAP[dMon[2].toLowerCase()]) {
    const m = MONTH_NAME_MAP[dMon[2].toLowerCase()];
    const d = new Date(defaultYear, m - 1, Number(dMon[1]));
    if (!Number.isNaN(d.getTime())) {
      return { start: toIsoDate(d), end: toIsoDate(d), warning: `Year missing in '${text}'; assumed ${defaultYear}` };
    }
  }

  const monD = cleaned.match(/^([A-Za-z]+)[\s-]+(\d{1,2})$/);
  if (monD && MONTH_NAME_MAP[monD[1].toLowerCase()]) {
    const m = MONTH_NAME_MAP[monD[1].toLowerCase()];
    const d = new Date(defaultYear, m - 1, Number(monD[2]));
    if (!Number.isNaN(d.getTime())) {
      return { start: toIsoDate(d), end: toIsoDate(d), warning: `Year missing in '${text}'; assumed ${defaultYear}` };
    }
  }

  const fallback = new Date(cleaned);
  if (!Number.isNaN(fallback.getTime())) {
    const iso = toIsoDate(fallback);
    return { start: iso, end: iso, warning: null };
  }

  return { start: null, end: null, warning: `Unrecognized date format: '${text}'` };
}

export function normalizeLeaveType(rawVal: unknown): { leaveType: string; days: number; warning: string | null } {
  const txt = String(rawVal || "").replace(/\s+/g, " ").trim();
  if (!txt) return { leaveType: "", days: 1, warning: "Missing Leave Type" };
  const s = txt.toUpperCase();
  const isHalf = s.includes("1/2") || s.includes("HALF") || s.includes("0.5");
  const days = isHalf ? 0.5 : 1.0;

  if (s.includes("LOP")) return { leaveType: "LOP", days, warning: null };
  if (s.includes("COMP") || s === "CO") return { leaveType: "Comp Off", days, warning: null };
  if (s.includes("SCL")) return { leaveType: "SCL", days, warning: null };
  if (s.includes("CL")) return { leaveType: "CL", days, warning: null };
  if (s.includes("EL")) return { leaveType: "EL", days, warning: null };
  if (s.includes("PL")) return { leaveType: "PL", days, warning: null };
  if (s.includes("RH")) return { leaveType: "RH", days, warning: null };
  if (s.includes("OOD") || s === "OD") return { leaveType: "OD", days, warning: null };
  return { leaveType: txt, days, warning: `Uncommon leave code '${txt}' mapped as Other/custom` };
}

function classifySheet(sheetName: string, sheet?: XLSX.WorkSheet): string {
  const lower = sheetName.trim().toLowerCase();
  if (lower.includes("latest") && lower.includes("emp")) return "employee_master";
  if (
    [
      "emp info",
      "emp_info",
      "employee info",
      "employees",
      "employee master",
      "employee import template",
      "employee master report",
      "active employee report",
      "employee directory",
      "employee list",
      "staff list",
      "emp list",
      "emp details",
      "employee details",
      "emp master",
    ].includes(lower)
  ) {
    return "employee_master";
  }
  if ((lower.includes("employee") || lower.includes("staff")) && (lower.includes("import") || lower.includes("template") || lower.includes("master") || lower.includes("directory") || lower.includes("report"))) {
    return "employee_master";
  }
  if (lower.includes("daily") && lower.includes("attendance")) return "daily_attendance";
  if (lower.includes("resigned") && lower.includes("leave")) return "date_wise_leave";
  if (lower.includes("resigned")) return "resigned_employees";
  if (lower.includes("comp") && lower.includes("off")) return "comp_off";
  if (lower.includes("lop")) return "lop";
  if (lower.includes("date wise") || lower.includes("datewise") || lower.includes("leave")) return "date_wise_leave";
  if (lower.includes("salary")) return "salary";
  if (MONTH_NAME_MAP[lower] || lower.includes("attendance")) return "monthly_summary";

  // Fallback: detect sheet type from header keywords (handles Sheet1 / Data / custom tab names)
  if (sheet) {
    const range = XLSX.utils.decode_range(sheet["!ref"] || "A1");
    const maxR = Math.min(range.e.r, 14);
    const maxC = Math.min(range.e.c, 35);
    for (let r = range.s.r; r <= maxR; r++) {
      const cells: string[] = [];
      for (let c = range.s.c; c <= maxC; c++) {
        const t = readCellFormatted(sheet, r, c).text.toLowerCase();
        if (t) cells.push(t);
      }
      const line = cells.join(" | ");
      if (!line) continue;
      const hasId =
        line.includes("employee id") ||
        line.includes("emp id") ||
        line.includes("emp. id") ||
        line.includes("staff id") ||
        line.includes("faculty id");
      const hasName = line.includes("full name") || line.includes("employee name") || line.includes("staff name") || line.includes("staff full name");
      if (line.includes("attendance status")) return "daily_attendance";
      if (line.includes("resignation date") || line.includes("last working date")) return "resigned_employees";
      if (line.includes("worked date") && line.includes("comp")) return "comp_off";
      if (line.includes("monthly salary") || line.includes("annual ctc")) return "salary";
      if ((hasId && (hasName || line.includes("designation") || line.includes("date of joining"))) || (hasName && (line.includes("designation") || line.includes("date of joining")))) {
        if (line.includes("leave type")) return "date_wise_leave";
        return "employee_master";
      }
    }
  }
  return "ignore";
}

function autoMapColumns(headers: string[], sheetType: string): Record<string, string> {
  const mapping: Record<string, string> = {};
  headers.forEach((h, idx) => {
    const colKey = String(idx);
    const hl = (h || "").replace(/\s+/g, " ").trim().toLowerCase();
    if (!hl) {
      mapping[colKey] = "";
      return;
    }
    if (sheetType === "employee_master") {
      if (hl === "sl.no" || hl === "sl. no." || hl === "sl no" || hl === "s.no" || hl === "sno" || hl === "sr.no" || hl === "sr no") mapping[colKey] = "";
      else if (hl.includes("faculty id")) mapping[colKey] = "faculty_id";
      else if (
        hl.includes("employee id") ||
        hl.includes("emp id") ||
        hl.includes("emp. id") ||
        hl.includes("emp_id") ||
        hl.includes("emp no") ||
        hl.includes("emp. no") ||
        hl.includes("employee no") ||
        hl.includes("staff id") ||
        hl === "id"
      ) {
        mapping[colKey] = "employee_id";
      } else if (
        hl.includes("staff full name") ||
        hl.includes("full name") ||
        hl.includes("employee name") ||
        hl.includes("staff name") ||
        hl.includes("emp name") ||
        hl.includes("name of the staff") ||
        hl === "name"
      ) {
        mapping[colKey] = "full_name";
      } else if (hl === "title") mapping[colKey] = "title";
      else if (hl.includes("first name")) mapping[colKey] = "first_name";
      else if (hl.includes("surname") || hl.includes("last name")) mapping[colKey] = "last_name";
      else if (hl.includes("designation") || hl === "role" || hl === "position") mapping[colKey] = "designation";
      else if (hl.includes("department") || hl === "dept") mapping[colKey] = "department";
      else if (hl.includes("date of birth") || hl.includes("birth date") || hl === "dob") mapping[colKey] = "date_of_birth";
      else if (hl.includes("date of joining") || hl.includes("joining date") || hl === "doj") mapping[colKey] = "date_of_joining";
      else if (hl.includes("father")) mapping[colKey] = "father_name";
      else if (hl.includes("gender") || hl === "sex") mapping[colKey] = "gender";
      else if (hl.includes("religion")) mapping[colKey] = "religion";
      else if (hl === "caste" || hl.includes("caste")) mapping[colKey] = "caste";
      else if (hl === "category" || hl.includes("category")) mapping[colKey] = "category";
      else if (hl.includes("marital")) mapping[colKey] = "marital_status";
      else if (hl.includes("teaching experience")) mapping[colKey] = "teaching_experience_years";
      else if (hl.includes("industry experience")) mapping[colKey] = "industry_experience_years";
      else if (hl.includes("research experience")) mapping[colKey] = "research_experience_years";
      else if (hl.includes("any other experience") || hl.includes("other experience")) mapping[colKey] = "other_experience_years";
      else if (hl.includes("emergency")) mapping[colKey] = "emergency_contact_number";
      else if (hl.includes("mobile") || hl.includes("phone") || hl.includes("contact")) mapping[colKey] = "mobile_number";
      else if (hl.includes("ncet") || hl.includes("college")) mapping[colKey] = "college_email";
      else if (hl.includes("torii")) mapping[colKey] = "torii_email";
      else if (hl.includes("gmail") || (hl.includes("personal") && hl.includes("mail"))) mapping[colKey] = "personal_email";
      else if (hl.includes("email") || hl.includes("e-mail") || hl.includes("mail")) mapping[colKey] = "personal_email";
      else if (hl.includes("linkedin")) mapping[colKey] = "linkedin_url";
      else if (hl.includes("address")) mapping[colKey] = "address";
      else if (hl.includes("previous") && hl.includes("exp")) mapping[colKey] = "previous_experience";
      else if ((hl.includes("total") && hl.includes("exp")) || hl === "experience") mapping[colKey] = "total_experience";
      else if (hl.includes("employee status") || hl === "status") mapping[colKey] = "employee_status";
      else if (hl.includes("pan")) mapping[colKey] = "pan_number";
      else if (hl.includes("pf") || hl.includes("nps")) mapping[colKey] = "pf_nps_number";
      else if (hl.includes("aadhaar") || hl.includes("aadhar")) mapping[colKey] = "aadhaar_number";
      else if (hl.includes("pay scale") || hl.includes("salary")) mapping[colKey] = "salary_notes";
      else if (hl.includes("bank a/c") || hl.includes("account")) mapping[colKey] = "bank_account_details";
      else if (hl.includes("bank name")) mapping[colKey] = "bank_name";
      else if (hl.includes("branch")) mapping[colKey] = "bank_branch";
      else if (hl.includes("ifsc")) mapping[colKey] = "ifsc_code";
      else if (hl.includes("pg stream")) mapping[colKey] = "pg_stream";
      else if (hl.includes("pg course") || hl.includes("pg qualification")) mapping[colKey] = "pg_qualification";
      else if (hl.includes("pg university")) mapping[colKey] = "pg_university";
      else if (hl.includes("pg year") || hl.includes("pg passing")) mapping[colKey] = "pg_passing_year";
      else if (hl.includes("ug stream")) mapping[colKey] = "ug_stream";
      else if (hl.includes("ug course") || hl.includes("ug qualification")) mapping[colKey] = "ug_qualification";
      else if (hl.includes("ug university")) mapping[colKey] = "ug_university";
      else if (hl.includes("ug year") || hl.includes("ug passing")) mapping[colKey] = "ug_passing_year";
      else if (hl === "others" || (hl.includes("additional") && hl.includes("qual"))) mapping[colKey] = "additional_qualifications";
      else if (hl.includes("location")) mapping[colKey] = "working_location";
      else if (hl.includes("seniority") || hl === "rank" || hl === "rank #") mapping[colKey] = "seniority_order";
      else if (hl.includes("employment type")) mapping[colKey] = "employment_type";
      else if (hl.includes("manager")) mapping[colKey] = "reporting_manager";
      else mapping[colKey] = "";
    } else if (sheetType === "resigned_employees") {
      if (hl.includes("service duration") || hl === "duration") mapping[colKey] = "";
      else if (hl.includes("employee id") || hl.includes("emp id") || hl.includes("faculty id")) mapping[colKey] = "employee_id";
      else if (hl.includes("name")) mapping[colKey] = "full_name";
      else if (hl.includes("designation")) mapping[colKey] = "designation";
      else if (hl.includes("department")) mapping[colKey] = "department";
      else if (hl.includes("joining") || hl === "doj") mapping[colKey] = "date_of_joining";
      else if (hl.includes("resignation")) mapping[colKey] = "resignation_date";
      else if (hl.includes("relieving letter")) mapping[colKey] = "relieving_letter_status";
      else if (hl.includes("last working") || hl.includes("reliev")) mapping[colKey] = "last_working_date";
      else if (hl.includes("notice")) mapping[colKey] = "notice_period_served";
      else if (hl.includes("reason")) mapping[colKey] = "reason_for_resignation";
      else if (hl.includes("handover")) mapping[colKey] = "handover_status";
      else if (hl.includes("asset")) mapping[colKey] = "assets_returned";
      else if (hl.includes("experience")) mapping[colKey] = "experience_letter_status";
      else if (hl.includes("f&f") || hl.includes("settlement")) mapping[colKey] = "fnf_settlement_status";
      else if (hl.includes("remark")) mapping[colKey] = "remarks";
      else mapping[colKey] = "";
    } else if (sheetType === "date_wise_leave") {
      if (hl.includes("employee id") || hl.includes("emp id") || hl.includes("faculty id")) mapping[colKey] = "employee_id";
      else if (hl.includes("name")) mapping[colKey] = "full_name";
      else if (hl.includes("date")) mapping[colKey] = "date_text";
      else if (hl === "month") mapping[colKey] = "month";
      else if (hl.includes("leave")) mapping[colKey] = "leave_type";
      else if (hl.includes("day")) mapping[colKey] = "days";
      else if (hl.includes("remark")) mapping[colKey] = "remarks";
      else mapping[colKey] = "";
    } else if (sheetType === "comp_off") {
      if (hl.includes("employee id") || hl.includes("emp id") || hl.includes("faculty id")) mapping[colKey] = "employee_id";
      else if (hl.includes("name")) mapping[colKey] = "full_name";
      else if (hl.includes("worked") && hl.includes("date")) mapping[colKey] = "worked_date";
      else if (hl.includes("worked") && hl.includes("day")) mapping[colKey] = "worked_day";
      else if (hl.includes("comp") || hl.includes("earned")) mapping[colKey] = "comp_off_earned";
      else if (hl.includes("availed")) mapping[colKey] = "availed_date";
      else if (hl.includes("util")) mapping[colKey] = "comp_off_utilised";
      else if (hl.includes("remark")) mapping[colKey] = "remarks";
      else mapping[colKey] = "";
    } else if (sheetType === "monthly_summary") {
      if (hl.includes("emp id") || hl.includes("employee id") || hl.includes("faculty id")) mapping[colKey] = "employee_id";
      else if (hl.includes("name")) mapping[colKey] = "full_name";
      else if (hl.includes("credit")) mapping[colKey] = "cl_credited";
      else if (hl.includes("util") || hl.includes("taken")) mapping[colKey] = "cl_utilised";
      else if (hl.includes("bal")) mapping[colKey] = "cl_balance";
      else if (hl.includes("lop")) mapping[colKey] = "lop_days";
      else if (hl.includes("remark")) mapping[colKey] = "remarks";
      else mapping[colKey] = "";
    } else if (sheetType === "salary") {
      if (hl.includes("employee id") || hl.includes("emp id") || hl.includes("faculty id")) mapping[colKey] = "employee_id";
      else if (hl.includes("name")) mapping[colKey] = "full_name";
      else if (hl.includes("monthly")) mapping[colKey] = "monthly_salary";
      else if (hl.includes("ctc") || hl.includes("annual")) mapping[colKey] = "annual_ctc";
      else if (hl.includes("effective")) mapping[colKey] = "effective_date";
      else if (hl.includes("remark")) mapping[colKey] = "remarks";
      else mapping[colKey] = "";
    } else if (sheetType === "daily_attendance") {
      if (hl === "date") mapping[colKey] = "date";
      else if (hl.includes("employee id") || hl.includes("emp id") || hl.includes("faculty id")) mapping[colKey] = "employee_id";
      else if (hl.includes("name")) mapping[colKey] = "full_name";
      else if (hl.includes("department")) mapping[colKey] = "department";
      else if (hl.includes("status")) mapping[colKey] = "attendance_status";
      else if (hl.includes("leave")) mapping[colKey] = "leave_type";
      else if (hl.includes("mode") || hl.includes("half")) mapping[colKey] = "day_mode";
      else if (hl.includes("remark")) mapping[colKey] = "remarks";
      else mapping[colKey] = "";
    } else if (sheetType === "lop") {
      if (hl.includes("employee id") || hl.includes("emp id") || hl.includes("faculty id")) mapping[colKey] = "employee_id";
      else if (hl.includes("name")) mapping[colKey] = "full_name";
      else if (hl === "date") mapping[colKey] = "date";
      else if (hl.includes("lop") || hl.includes("day")) mapping[colKey] = "days";
      else if (hl.includes("reason")) mapping[colKey] = "reason";
      else if (hl.includes("remark")) mapping[colKey] = "remarks";
      else mapping[colKey] = "";
    }
  });
  return mapping;
}

function findHeaderRow(sheet: XLSX.WorkSheet, sheetType: string) {
  const range = XLSX.utils.decode_range(sheet["!ref"] || "A1");
  const maxR = Math.min(range.e.r, 14);
  const maxC = Math.min(range.e.c, 49);
  const keywordsMap: Record<string, string[]> = {
    employee_master: [
      "faculty id", "employee id", "emp id", "emp. id", "staff id",
      "staff full name", "full name", "employee name", "staff name",
      "designation", "department", "date of joining", "doj", "mobile", "torii email",
    ],
    daily_attendance: ["date", "employee id", "employee name", "attendance status"],
    resigned_employees: ["employee id", "employee name", "last working date"],
    date_wise_leave: ["name", "date", "leave type"],
    comp_off: ["staff name", "employee name", "worked date", "comp"],
    lop: ["employee id", "employee name", "lop", "days", "date"],
    monthly_summary: ["name of the staff", "sl.no", "emp id", "credit", "lop days"],
    salary: ["employee id", "salary", "ctc"],
  };
  const kws = keywordsMap[sheetType] || [];
  let bestRow = range.s.r;
  let bestScore = -1;
  let bestColCount = -1;
  let bestHeaders: string[] = [];

  for (let r = range.s.r; r <= maxR; r++) {
    const vals: string[] = [];
    for (let c = range.s.c; c <= maxC; c++) {
      vals.push(readCellFormatted(sheet, r, c).text);
    }
    const nonEmptyCount = vals.filter(Boolean).length;
    if (!nonEmptyCount) continue;
    const joined = vals.filter(Boolean).join(" | ").toLowerCase();
    const score = kws.reduce((s, kw) => s + (joined.includes(kw) ? 1 : 0), 0);
    if (score > bestScore || (score === bestScore && nonEmptyCount > bestColCount)) {
      bestScore = score;
      bestColCount = nonEmptyCount;
      bestRow = r;
      bestHeaders = vals;
    }
  }
  while (bestHeaders.length && !bestHeaders[bestHeaders.length - 1]) {
    bestHeaders.pop();
  }
  return { headerRow: bestRow, headers: bestHeaders };
}

function buildSheetMeta(
  ws: XLSX.WorkSheet,
  sname: string,
  sheetType: string,
  existingEmpIds: Set<string>,
  deletedEmpIds: Set<string>
) {
  const { headerRow, headers } = findHeaderRow(ws, sheetType);
  const mapping = autoMapColumns(headers, sheetType);
  const range = XLSX.utils.decode_range(ws["!ref"] || "A1");
  const warnings: string[] = [];

  if (sheetType === "monthly_summary") {
    const topBanner = Array.from({ length: Math.min(5, range.e.r + 1) }, (_, r) =>
      Array.from({ length: Math.min(8, range.e.c + 1) }, (_, c) => readCellFormatted(ws, r, c).text).join(" ")
    )
      .join(" ")
      .toLowerCase();
    const sLow = sname.trim().toLowerCase();
    const sheetMonth = MONTH_NAME_MAP[sLow] || Object.entries(MONTH_NAME_MAP).find(([k]) => sLow.startsWith(k))?.[1];
    const headingMonth = Object.entries(MONTH_NAME_MAP).find(([k]) => k.length > 3 && topBanner.includes(`month of ${k}`))?.[1];
    if (sheetMonth && headingMonth && sheetMonth !== headingMonth) {
      warnings.push(
        `Conflicting month heading: Worksheet tab is '${sname}' (month ${sheetMonth}), banner says '${MONTH_NAMES[headingMonth - 1]}'.`
      );
    }
  }

  const previewRows: string[][] = [];
  let rowCount = 0;
  const seenIds = new Set<string>();
  let missingIds = 0;
  let dupIds = 0;

  for (let r = headerRow + 1; r <= range.e.r; r++) {
    const rowTexts: string[] = [];
    let nonEmpty = false;
    for (let c = 0; c < headers.length; c++) {
      const info = readCellFormatted(ws, r, range.s.c + c);
      const mappedField = mapping[String(c)];
      const valStr = mappedField === "employee_id" || mappedField === "faculty_id" ? cellToIdStr(info) : info.text;
      if (valStr) nonEmpty = true;
      rowTexts.push(valStr);
    }
    if (!nonEmpty) continue;
    rowCount += 1;
    if (previewRows.length < 8) previewRows.push(rowTexts);

    const idColIdx =
      Object.entries(mapping).find(([, v]) => v === "employee_id")?.[0] ??
      Object.entries(mapping).find(([, v]) => v === "faculty_id")?.[0];
    if (idColIdx !== undefined) {
      const eid = rowTexts[Number(idColIdx)]?.trim() || "";
      if (!eid) missingIds += 1;
      else {
        if (seenIds.has(eid.toLowerCase())) dupIds += 1;
        seenIds.add(eid.toLowerCase());
      }
    }
  }

  if (sheetType === "employee_master") {
    const mappedVals = new Set(Object.values(mapping).filter(Boolean));
    if (!mappedVals.has("employee_id") && !mappedVals.has("faculty_id")) {
      warnings.push("No column is mapped to 'Employee ID' or 'Faculty ID' — internal Employee IDs (e.g. EMP-0001) will be generated automatically.");
    }
    if (!mappedVals.has("full_name") && !mappedVals.has("first_name")) {
      warnings.push("No column is mapped to 'Staff Full Name'. Please map the Name column before importing.");
    }
  }
  if (missingIds > 0) {
    warnings.push(
      sheetType === "employee_master"
        ? `${missingIds} row(s) have blank Employee/Faculty ID — internal Employee IDs (e.g. EMP-0001) will be assigned automatically.`
        : `${missingIds} row(s) are missing Employee ID.`
    );
  }
  if (dupIds > 0) warnings.push(`${dupIds} duplicate Employee ID row(s) inside this sheet.`);
  if (sheetType === "employee_master") {
    const overlap = [...seenIds].filter((id) => existingEmpIds.has(id)).length;
    if (overlap > 0) warnings.push(`${overlap} Employee ID(s) already exist in Employee Directory (check Overwrite to update them).`);
    const deletedOverlap = [...seenIds].filter((id) => deletedEmpIds.has(id)).length;
    if (deletedOverlap > 0) warnings.push(`${deletedOverlap} Employee ID(s) match records in Recycle Bin (check Overwrite to restore and update them).`);
  }

  return {
    sheet_name: sname,
    detected_type: sheetType,
    header_row: headerRow,
    headers,
    mapping,
    row_count: rowCount,
    preview_rows: previewRows,
    warnings,
    field_options: TARGET_FIELD_OPTIONS[sheetType] || [],
  };
}

export function analyzeWorkbookBuffer(buffer: Buffer, originalName: string, defaultYear: number, forcedType?: string) {
  const paths = getPaths();
  const stageId = crypto.randomBytes(6).toString("hex");
  const safeExt = originalName.toLowerCase().endsWith(".xls") && !originalName.toLowerCase().endsWith(".xlsx") ? ".xls" : ".xlsx";
  const stageFile = path.join(paths.importStagingDir, `${stageId}${safeExt}`);
  fs.writeFileSync(stageFile, buffer);

  const wb = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const db = getDb();
  const collectIds = (deletedFlag: number) => {
    const out = new Set<string>();
    const rows = db.prepare("SELECT employee_id, faculty_id FROM hr_employee WHERE is_deleted = ?").all(deletedFlag) as Array<{
      employee_id: string;
      faculty_id: string;
    }>;
    for (const r of rows) {
      if (r.employee_id?.trim()) out.add(r.employee_id.trim().toLowerCase());
      if (r.faculty_id?.trim()) out.add(r.faculty_id.trim().toLowerCase());
    }
    return out;
  };
  const existingEmpIds = collectIds(0);
  const deletedEmpIds = collectIds(1);

  const sheetsMeta: Array<any> = [];
  for (const sname of wb.SheetNames) {
    const ws = wb.Sheets[sname];
    const sheetType = forcedType || classifySheet(sname, ws);
    sheetsMeta.push(buildSheetMeta(ws, sname, sheetType, existingEmpIds, deletedEmpIds));
  }

  const meta = {
    stage_id: stageId,
    stage_file: stageFile,
    original_name: originalName,
    default_year: defaultYear,
    sheets: sheetsMeta,
  };
  fs.writeFileSync(path.join(paths.importStagingDir, `${stageId}.json`), JSON.stringify(meta), "utf-8");
  return meta;
}

export function reanalyzeStagedSheet(stageId: string, sheetName: string, newType: string) {
  const paths = getPaths();
  const meta = loadStagedMeta(stageId);
  if (!meta || !fs.existsSync(meta.stage_file)) {
    throw new Error("Staged import session expired or missing. Please upload again.");
  }
  const wb = XLSX.read(fs.readFileSync(meta.stage_file), { type: "buffer", cellDates: true });
  const ws = wb.Sheets[sheetName];
  if (!ws) throw new Error(`Sheet '${sheetName}' not found.`);

  const db = getDb();
  const collectIds = (deletedFlag: number) => {
    const out = new Set<string>();
    const rows = db.prepare("SELECT employee_id, faculty_id FROM hr_employee WHERE is_deleted = ?").all(deletedFlag) as Array<{
      employee_id: string;
      faculty_id: string;
    }>;
    for (const r of rows) {
      if (r.employee_id?.trim()) out.add(r.employee_id.trim().toLowerCase());
      if (r.faculty_id?.trim()) out.add(r.faculty_id.trim().toLowerCase());
    }
    return out;
  };
  const existingEmpIds = collectIds(0);
  const deletedEmpIds = collectIds(1);

  const updated = buildSheetMeta(ws, sheetName, newType, existingEmpIds, deletedEmpIds);
  meta.sheets = meta.sheets.map((s: any) => (s.sheet_name === sheetName ? updated : s));
  fs.writeFileSync(path.join(paths.importStagingDir, `${stageId}.json`), JSON.stringify(meta), "utf-8");
  return updated;
}

export function loadStagedMeta(stageId: string) {
  const paths = getPaths();
  const metaPath = path.join(paths.importStagingDir, `${stageId}.json`);
  if (!fs.existsSync(metaPath)) return null;
  return JSON.parse(fs.readFileSync(metaPath, "utf-8"));
}

export function executeStagedImport(
  stageId: string,
  sheetOverrides: Array<{ sheet_name: string; import_type: string; mapping?: Record<string, string> }>,
  overwriteExisting: boolean,
  actor?: AuthUserSummary | null
) {
  const meta = loadStagedMeta(stageId);
  if (!meta || !fs.existsSync(meta.stage_file)) {
    throw new Error("Staged import session expired or missing. Please upload again.");
  }

  const wb = XLSX.read(fs.readFileSync(meta.stage_file), { type: "buffer", cellDates: true });
  const db = getDb();
  const defaultYear = Number(meta.default_year || new Date().getFullYear());
  const now = nowIso();

  let rowsImported = 0;
  let rowsAdded = 0;
  let rowsUpdated = 0;
  let rowsSkipped = 0;
  const messagesLog: string[] = [];
  const warnings: string[] = [];
  const sheetsSummary: Record<string, any> = {};

  const overrideMap = new Map(sheetOverrides.map((s) => [s.sheet_name, s]));

      const findEmployee = (eid: string, fullName: string) => {
    if (eid) {
      const byExact = db.prepare("SELECT * FROM hr_employee WHERE is_deleted = 0 AND (employee_id = ? OR faculty_id = ?)").get(eid, eid) as Record<string, any> | undefined;
      if (byExact) return byExact;
      const trimmed = eid.replace(/^0+/, "");
      if (trimmed) {
        const all = db.prepare("SELECT * FROM hr_employee WHERE is_deleted = 0").all() as Array<Record<string, any>>;
        const hit = all.find((e) => e.employee_id.replace(/^0+/, "") === trimmed || String(e.faculty_id || "").replace(/^0+/, "") === trimmed);
        if (hit) return hit;
      }
    }
    if (fullName) {
      return db.prepare("SELECT * FROM hr_employee WHERE is_deleted = 0 AND lower(full_name) = lower(?)").get(fullName.trim()) as
        | Record<string, any>
        | undefined;
    }
    return undefined;
  };

  const insertEmployeeRecord = (params: {
    eid: string;
    fname: string;
    title?: string;
    first?: string;
    last?: string;
    facultyId?: string;
    dob?: string | null;
    gender?: string;
    fatherName?: string;
    religion?: string;
    caste?: string;
    category?: string;
    maritalStatus?: string;
    mobile?: string;
    emergency?: string;
    personalEmail?: string;
    collegeEmail?: string;
    toriiEmail?: string;
    address?: string;
    linkedinUrl?: string;
    department?: string;
    designation?: string;
    doj?: string | null;
    employmentType?: string;
    workingLocation?: string;
    prevExp?: string;
    totalExp?: string;
    teachingExp?: string;
    industryExp?: string;
    researchExp?: string;
    otherExp?: string;
    reportingManager?: string;
    ugStream?: string;
    ugQual?: string;
    ugUniv?: string;
    ugYear?: string;
    pgStream?: string;
    pgQual?: string;
    pgUniv?: string;
    pgYear?: string;
    addQual?: string;
    pan?: string;
    aadhaar?: string;
    pfNps?: string;
    bankAcc?: string;
    bankName?: string;
    bankBranch?: string;
    ifsc?: string;
    salaryNotes?: string;
    status?: string;
    seniorityOrder?: number | null;
  }): number => {
    const info = db
      .prepare(
        `INSERT INTO hr_employee (
          employee_id, faculty_id, full_name, title, first_name, last_name, date_of_birth, gender,
          father_name, religion, caste, category, marital_status,
          mobile_number, emergency_contact_number, personal_email, college_email, torii_email, address, linkedin_url, photo_filename,
          department, designation, date_of_joining, employment_type, working_location,
          previous_experience, total_experience, teaching_experience_years, industry_experience_years, research_experience_years, other_experience_years,
          reporting_manager, seniority_order, ug_stream, ug_qualification, ug_university, ug_passing_year,
          pg_stream, pg_qualification, pg_university, pg_passing_year, additional_qualifications,
          pan_number, aadhaar_number, pf_nps_number, bank_account_details, bank_name, bank_branch,
          ifsc_code, salary_notes, employee_status, is_archived, is_deleted, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
      )
      .run(
        params.eid, params.facultyId || "", params.fname, params.title || "", params.first || "", params.last || "",
        params.dob ?? null, params.gender || "",
        params.fatherName || "", params.religion || "", params.caste || "", params.category || "", params.maritalStatus || "",
        params.mobile || "", params.emergency || "",
        params.personalEmail || "", params.collegeEmail || "", params.toriiEmail || "", params.address || "", params.linkedinUrl || "",
        params.department || "", params.designation || "", params.doj ?? null,
        params.employmentType || "", params.workingLocation || "",
        params.prevExp || "", params.totalExp || "", params.teachingExp || "", params.industryExp || "", params.researchExp || "", params.otherExp || "",
        params.reportingManager || "", params.seniorityOrder ?? null,
        params.ugStream || "", params.ugQual || "", params.ugUniv || "", params.ugYear || "",
        params.pgStream || "", params.pgQual || "", params.pgUniv || "", params.pgYear || "",
        params.addQual || "", params.pan || "", params.aadhaar || "", params.pfNps || "",
        params.bankAcc || "", params.bankName || "", params.bankBranch || "",
        params.ifsc || "", params.salaryNotes || "", params.status || "Active", now, now
      );
    return Number(info.lastInsertRowid);
  };

  let autoIdSeq = 1;
  const nextAutoEmployeeId = (): string => {
    const existsStmt = db.prepare("SELECT 1 FROM hr_employee WHERE employee_id = ?");
    while (true) {
      const candidate = `EMP-${String(autoIdSeq).padStart(4, "0")}`;
      autoIdSeq += 1;
      if (!existsStmt.get(candidate)) return candidate;
    }
  };

  db.transaction(() => {
    for (const sMeta of meta.sheets) {
      const ov = overrideMap.get(sMeta.sheet_name);
      const importType = ov?.import_type || sMeta.detected_type;
      if (importType === "ignore") {
        sheetsSummary[sMeta.sheet_name] = { type: "ignored", imported: 0, skipped: sMeta.row_count };
        continue;
      }

      const ws = wb.Sheets[sMeta.sheet_name];
      if (!ws) continue;
      const range = XLSX.utils.decode_range(ws["!ref"] || "A1");
      const mapping: Record<string, string> = ov?.mapping || sMeta.mapping || {};
      let importedHere = 0;
      let skippedHere = 0;

      for (let r = sMeta.header_row + 1; r <= range.e.r; r++) {
        const rowData: Record<string, unknown> = {};
        let hasAny = false;
        for (const [colIdxStr, field] of Object.entries(mapping)) {
          if (!field) continue;
          const info = readCellFormatted(ws, r, range.s.c + Number(colIdxStr));
          const val = field === "employee_id" || field === "faculty_id" ? cellToIdStr(info) : info.raw;
          if (val !== "" && val !== null && val !== undefined) hasAny = true;
          rowData[field] = val;
        }
        if (!hasAny) continue;

        const eid = cleanText(rowData.employee_id) || cleanText(rowData.faculty_id);
        const rawFullName = cleanText(rowData.full_name);
        const rawFirst = cleanText(rowData.first_name);
        const rawLast = cleanText(rowData.last_name);
        const fname = rawFullName || `${rawFirst} ${rawLast}`.trim();

        if (importType === "employee_master") {
          if (!fname) {
            skippedHere += 1;
            warnings.push(`Sheet '${sMeta.sheet_name}' row ${r + 1}: Skipped because Staff Full Name is empty.`);
            continue;
          }
          const fid = cleanText(rowData.faculty_id);
          const findByIdOrFaculty = (val: string) => {
            if (!val) return undefined;
            const exact = db
              .prepare("SELECT * FROM hr_employee WHERE employee_id = ? OR faculty_id = ? ORDER BY is_deleted ASC LIMIT 1")
              .get(val, val) as Record<string, any> | undefined;
            if (exact) return exact;
            const trimmed = val.replace(/^0+/, "");
            if (trimmed) {
              const all = db.prepare("SELECT * FROM hr_employee ORDER BY is_deleted ASC").all() as Array<Record<string, any>>;
              return all.find(
                (e) => e.employee_id.replace(/^0+/, "") === trimmed || String(e.faculty_id || "").replace(/^0+/, "") === trimmed
              );
            }
            return undefined;
          };
          const dob = parseFlexibleDate(rowData.date_of_birth, defaultYear).start;
          const doj = parseFlexibleDate(rowData.date_of_joining, defaultYear).start;
          const mobileTxt = cleanText(rowData.mobile_number);
          let existing = findByIdOrFaculty(eid) || findByIdOrFaculty(fid);
          if (!existing && !eid && !fid) {
            const nameMatches = db
              .prepare("SELECT * FROM hr_employee WHERE lower(trim(full_name)) = lower(?) ORDER BY is_deleted ASC, id ASC")
              .all(fname) as Array<Record<string, any>>;
            if (nameMatches.length === 1) {
              existing = nameMatches[0];
            } else if (nameMatches.length > 1) {
              existing =
                nameMatches.find(
                  (e) =>
                    (doj && e.date_of_joining === doj) ||
                    (mobileTxt && e.mobile_number === mobileTxt)
                ) || nameMatches[0];
            }
          }
          const rawStatus = cleanText(rowData.employee_status);
          const empStatus = ["Active", "On Notice", "Resigned", "Inactive"].includes(rawStatus) ? rawStatus : "";
          const rawRank = cleanText(rowData.seniority_order);
          const parsedRank = rawRank && Number(rawRank) > 0 && Number.isFinite(Number(rawRank)) ? Math.round(Number(rawRank)) : null;

          if (existing) {
            if (!overwriteExisting) {
              skippedHere += 1;
              warnings.push(
                `Sheet '${sMeta.sheet_name}' row ${r + 1}: Employee '${eid || existing.employee_id} - ${fname}' already exists${existing.is_deleted ? " (in Recycle Bin)" : ""}. Check 'Confirm Overwrite Existing Matches' to update.`
              );
              continue;
            }
            const nextDesig = cleanText(rowData.designation);
            const oldDesig = String(existing.designation || "").trim();
            db.prepare(
              `UPDATE hr_employee SET
                 full_name = ?,
                 title = COALESCE(NULLIF(?, ''), title),
                 first_name = COALESCE(NULLIF(?, ''), first_name),
                 last_name = COALESCE(NULLIF(?, ''), last_name),
                 faculty_id = COALESCE(NULLIF(?, ''), faculty_id),
                 department = COALESCE(NULLIF(?, ''), department),
                 designation = COALESCE(NULLIF(?, ''), designation),
                 date_of_birth = COALESCE(?, date_of_birth),
                 date_of_joining = COALESCE(?, date_of_joining),
                 gender = COALESCE(NULLIF(?, ''), gender),
                 father_name = COALESCE(NULLIF(?, ''), father_name),
                 religion = COALESCE(NULLIF(?, ''), religion),
                 caste = COALESCE(NULLIF(?, ''), caste),
                 category = COALESCE(NULLIF(?, ''), category),
                 marital_status = COALESCE(NULLIF(?, ''), marital_status),
                 mobile_number = COALESCE(NULLIF(?, ''), mobile_number),
                 emergency_contact_number = COALESCE(NULLIF(?, ''), emergency_contact_number),
                 personal_email = COALESCE(NULLIF(?, ''), personal_email),
                 college_email = COALESCE(NULLIF(?, ''), college_email),
                 torii_email = COALESCE(NULLIF(?, ''), torii_email),
                 address = COALESCE(NULLIF(?, ''), address),
                 linkedin_url = COALESCE(NULLIF(?, ''), linkedin_url),
                 employment_type = COALESCE(NULLIF(?, ''), employment_type),
                 working_location = COALESCE(NULLIF(?, ''), working_location),
                 previous_experience = COALESCE(NULLIF(?, ''), previous_experience),
                 total_experience = COALESCE(NULLIF(?, ''), total_experience),
                 teaching_experience_years = COALESCE(NULLIF(?, ''), teaching_experience_years),
                 industry_experience_years = COALESCE(NULLIF(?, ''), industry_experience_years),
                 research_experience_years = COALESCE(NULLIF(?, ''), research_experience_years),
                 other_experience_years = COALESCE(NULLIF(?, ''), other_experience_years),
                 employee_status = COALESCE(NULLIF(?, ''), employee_status),
                 reporting_manager = COALESCE(NULLIF(?, ''), reporting_manager),
                 seniority_order = COALESCE(?, seniority_order),
                 ug_stream = COALESCE(NULLIF(?, ''), ug_stream),
                 ug_qualification = COALESCE(NULLIF(?, ''), ug_qualification),
                 ug_university = COALESCE(NULLIF(?, ''), ug_university),
                 ug_passing_year = COALESCE(NULLIF(?, ''), ug_passing_year),
                 pg_stream = COALESCE(NULLIF(?, ''), pg_stream),
                 pg_qualification = COALESCE(NULLIF(?, ''), pg_qualification),
                 pg_university = COALESCE(NULLIF(?, ''), pg_university),
                 pg_passing_year = COALESCE(NULLIF(?, ''), pg_passing_year),
                 additional_qualifications = COALESCE(NULLIF(?, ''), additional_qualifications),
                 pan_number = COALESCE(NULLIF(?, ''), pan_number),
                 aadhaar_number = COALESCE(NULLIF(?, ''), aadhaar_number),
                 pf_nps_number = COALESCE(NULLIF(?, ''), pf_nps_number),
                 bank_account_details = COALESCE(NULLIF(?, ''), bank_account_details),
                 bank_name = COALESCE(NULLIF(?, ''), bank_name),
                 bank_branch = COALESCE(NULLIF(?, ''), bank_branch),
                 ifsc_code = COALESCE(NULLIF(?, ''), ifsc_code),
                 salary_notes = COALESCE(NULLIF(?, ''), salary_notes),
                 is_deleted = 0, deleted_at = NULL, is_archived = 0, archived_at = NULL, updated_at = ?
               WHERE id = ?`
            ).run(
              fname, cleanText(rowData.title), rawFirst, rawLast, fid, cleanText(rowData.department), nextDesig,
              dob, doj, cleanText(rowData.gender), cleanText(rowData.father_name), cleanText(rowData.religion), cleanText(rowData.caste), cleanText(rowData.category), cleanText(rowData.marital_status),
              cleanText(rowData.mobile_number), cleanText(rowData.emergency_contact_number),
              cleanText(rowData.personal_email), cleanText(rowData.college_email),
              cleanText(rowData.torii_email), cleanText(rowData.address), cleanText(rowData.linkedin_url),
              cleanText(rowData.employment_type), cleanText(rowData.working_location),
              cleanText(rowData.previous_experience), cleanText(rowData.total_experience),
              cleanText(rowData.teaching_experience_years), cleanText(rowData.industry_experience_years), cleanText(rowData.research_experience_years), cleanText(rowData.other_experience_years),
              empStatus, cleanText(rowData.reporting_manager), parsedRank,
              cleanText(rowData.ug_stream), cleanText(rowData.ug_qualification), cleanText(rowData.ug_university), cleanText(rowData.ug_passing_year),
              cleanText(rowData.pg_stream), cleanText(rowData.pg_qualification), cleanText(rowData.pg_university), cleanText(rowData.pg_passing_year),
              cleanText(rowData.additional_qualifications),
              cleanText(rowData.pan_number), cleanText(rowData.aadhaar_number),
              cleanText(rowData.pf_nps_number), cleanText(rowData.bank_account_details),
              cleanText(rowData.bank_name), cleanText(rowData.bank_branch), cleanText(rowData.ifsc_code),
              cleanText(rowData.salary_notes), now, existing.id
            );
            if (nextDesig && nextDesig !== oldDesig) {
              db.prepare(
                `INSERT INTO hr_designationhistory (employee_id, previous_designation, new_designation, effective_date, reason, changed_by_id, changed_by_name, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
              ).run(existing.id, oldDesig, nextDesig, todayIso(), "Updated via Excel import", actor?.id ?? null, actor?.username || "", now);
            }
            if (existing.is_deleted) {
              db.prepare(
                `UPDATE hr_recyclebinitem SET is_restored = 1, restored_at = ?, restored_by_id = ?
                 WHERE module_key = 'employees' AND object_pk = ? AND is_restored = 0 AND is_permanently_deleted = 0`
              ).run(now, actor?.id ?? null, String(existing.id));
            }
            importedHere += 1;
            rowsUpdated += 1;
          } else {
            const assignedEid = eid || nextAutoEmployeeId();
            if (!eid) {
              messagesLog.push(`Row ${r + 1} (${fname}): No Employee/Faculty ID provided — assigned internal ID '${assignedEid}'.`);
            }
            insertEmployeeRecord({
              eid: assignedEid,
              facultyId: fid,
              fname,
              title: cleanText(rowData.title),
              first: rawFirst,
              last: rawLast,
              dob,
              gender: cleanText(rowData.gender),
              fatherName: cleanText(rowData.father_name),
              religion: cleanText(rowData.religion),
              caste: cleanText(rowData.caste),
              category: cleanText(rowData.category),
              maritalStatus: cleanText(rowData.marital_status),
              mobile: cleanText(rowData.mobile_number),
              emergency: cleanText(rowData.emergency_contact_number),
              personalEmail: cleanText(rowData.personal_email),
              collegeEmail: cleanText(rowData.college_email),
              toriiEmail: cleanText(rowData.torii_email),
              address: cleanText(rowData.address),
              linkedinUrl: cleanText(rowData.linkedin_url),
              department: cleanText(rowData.department),
              designation: cleanText(rowData.designation),
              doj,
              employmentType: cleanText(rowData.employment_type),
              workingLocation: cleanText(rowData.working_location),
              prevExp: cleanText(rowData.previous_experience),
              totalExp: cleanText(rowData.total_experience),
              teachingExp: cleanText(rowData.teaching_experience_years),
              industryExp: cleanText(rowData.industry_experience_years),
              researchExp: cleanText(rowData.research_experience_years),
              otherExp: cleanText(rowData.other_experience_years),
              reportingManager: cleanText(rowData.reporting_manager),
              seniorityOrder: parsedRank,
              ugStream: cleanText(rowData.ug_stream),
              ugQual: cleanText(rowData.ug_qualification),
              ugUniv: cleanText(rowData.ug_university),
              ugYear: cleanText(rowData.ug_passing_year),
              pgStream: cleanText(rowData.pg_stream),
              pgQual: cleanText(rowData.pg_qualification),
              pgUniv: cleanText(rowData.pg_university),
              pgYear: cleanText(rowData.pg_passing_year),
              addQual: cleanText(rowData.additional_qualifications),
              pan: cleanText(rowData.pan_number),
              aadhaar: cleanText(rowData.aadhaar_number),
              pfNps: cleanText(rowData.pf_nps_number),
              bankAcc: cleanText(rowData.bank_account_details),
              bankName: cleanText(rowData.bank_name),
              bankBranch: cleanText(rowData.bank_branch),
              ifsc: cleanText(rowData.ifsc_code),
              salaryNotes: cleanText(rowData.salary_notes),
              status: empStatus || "Active",
            });
            importedHere += 1;
            rowsAdded += 1;
          }
        } else if (importType === "resigned_employees") {
          let emp = findEmployee(eid, fname);
          if (!emp && eid && fname) {
            const doj = parseFlexibleDate(rowData.date_of_joining, defaultYear).start;
            const newId = insertEmployeeRecord({
              eid,
              fname,
              department: cleanText(rowData.department),
              designation: cleanText(rowData.designation),
              doj,
              status: "Resigned",
            });
            emp = db.prepare("SELECT * FROM hr_employee WHERE id = ?").get(newId) as Record<string, any>;
          }
          if (!emp) {
            skippedHere += 1;
            continue;
          }
          const resDt = parseFlexibleDate(rowData.resignation_date, defaultYear).start;
          const lwd = parseFlexibleDate(rowData.last_working_date, defaultYear).start;
          const existRes = db.prepare("SELECT id FROM hr_resignedemployee WHERE employee_id = ?").get(emp.id) as { id: number } | undefined;
          if (existRes && !overwriteExisting) {
            skippedHere += 1;
            continue;
          }
          if (existRes) {
            db.prepare(
              `UPDATE hr_resignedemployee SET resignation_date = COALESCE(?, resignation_date), last_working_date = COALESCE(?, last_working_date),
               notice_period_served = COALESCE(NULLIF(?, ''), notice_period_served), reason_for_resignation = COALESCE(NULLIF(?, ''), reason_for_resignation),
               handover_status = COALESCE(NULLIF(?, ''), handover_status), assets_returned = COALESCE(NULLIF(?, ''), assets_returned),
               experience_letter_status = COALESCE(NULLIF(?, ''), experience_letter_status), relieving_letter_status = COALESCE(NULLIF(?, ''), relieving_letter_status),
               fnf_settlement_status = COALESCE(NULLIF(?, ''), fnf_settlement_status),
               remarks = COALESCE(NULLIF(?, ''), remarks), updated_at = ? WHERE id = ?`
            ).run(
              resDt, lwd, String(rowData.notice_period_served || ""), String(rowData.reason_for_resignation || ""),
              cleanText(rowData.handover_status), cleanText(rowData.assets_returned),
              cleanText(rowData.experience_letter_status), cleanText(rowData.relieving_letter_status),
              cleanText(rowData.fnf_settlement_status),
              cleanText(rowData.remarks), now, existRes.id
            );
          } else {
            db.prepare(
              `INSERT INTO hr_resignedemployee (employee_id, resignation_date, last_working_date, notice_period_served, reason_for_resignation, handover_status, assets_returned, experience_letter_status, relieving_letter_status, fnf_settlement_status, remarks, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              emp.id, resDt, lwd, String(rowData.notice_period_served || ""), String(rowData.reason_for_resignation || ""),
              cleanText(rowData.handover_status) || "Pending", cleanText(rowData.assets_returned) || "Pending",
              cleanText(rowData.experience_letter_status) || "Pending", cleanText(rowData.relieving_letter_status) || "Pending",
              cleanText(rowData.fnf_settlement_status) || "Pending", cleanText(rowData.remarks), now, now
            );
          }
          db.prepare("UPDATE hr_employee SET employee_status = 'Resigned', updated_at = ? WHERE id = ?").run(now, emp.id);
          importedHere += 1;
        } else if (importType === "date_wise_leave") {
          const emp = findEmployee(eid, fname);
          if (!emp) {
            skippedHere += 1;
            warnings.push(`Sheet '${sMeta.sheet_name}' row ${r + 1}: Employee '${fname || eid}' not found.`);
            continue;
          }
          const dParsed = parseFlexibleDate(rowData.date_text, defaultYear);
          const norm = normalizeLeaveType(rowData.leave_type);
          if (!dParsed.start || !norm.leaveType) {
            skippedHere += 1;
            continue;
          }
          const daysVal = rowData.days !== undefined && rowData.days !== "" ? parseDec(rowData.days) || norm.days : norm.days;
          const dup = db
            .prepare("SELECT id FROM hr_leaveapplication WHERE employee_id = ? AND leave_type = ? AND from_date = ? AND to_date = ? AND number_of_days = ? LIMIT 1")
            .get(emp.id, norm.leaveType, dParsed.start, dParsed.end || dParsed.start, daysVal);
          if (dup && !overwriteExisting) {
            skippedHere += 1;
            continue;
          }
          const appRes = db
            .prepare(
              `INSERT INTO hr_leaveapplication (employee_id, leave_type, from_date, to_date, day_unit, number_of_days, reason, approval_status, lop_converted_days, hr_confirmed_lop, remarks, source, entry_date, created_by_id, approved_by_id, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'Approved', 0, 0, ?, 'Excel Import', ?, ?, ?, ?, ?)`
            )
            .run(
              emp.id, norm.leaveType, dParsed.start, dParsed.end || dParsed.start,
              daysVal === 0.5 ? "Half Day" : "Full Day", daysVal,
              String(rowData.remarks || "Imported from Excel"), String(rowData.remarks || ""),
              todayIso(), actor?.id ?? null, actor?.id ?? null, now, now
            );
          syncLeaveApplicationLopSideEffects(Number(appRes.lastInsertRowid), actor?.id ?? null);
          importedHere += 1;
        } else if (importType === "daily_attendance") {
          const emp = findEmployee(eid, fname);
          const dParsed = parseFlexibleDate(rowData.date, defaultYear).start;
          const statusVal = String(rowData.attendance_status || "").trim();
          if (!emp || !dParsed || !statusVal) {
            skippedHere += 1;
            continue;
          }
          const existing = db.prepare("SELECT id FROM hr_dailyattendance WHERE employee_id = ? AND date = ?").get(emp.id, dParsed) as { id: number } | undefined;
          if (existing && !overwriteExisting) {
            skippedHere += 1;
            continue;
          }
          const dayMode = String(rowData.day_mode || (statusVal.includes("Half") ? "Half Day" : "Full Day"));
          const dayFrac = dayMode === "Half Day" ? 0.5 : 1.0;
          const lType = String(rowData.leave_type || "");
          const rem = String(rowData.remarks || "");
          let attId: number;
          if (existing) {
            db.prepare(
              `UPDATE hr_dailyattendance SET attendance_status = ?, leave_type = ?, day_mode = ?, day_fraction = ?, remarks = ?, updated_by_id = ?, updated_at = ? WHERE id = ?`
            ).run(statusVal, lType, dayMode, dayFrac, rem, actor?.id ?? null, now, existing.id);
            attId = existing.id;
          } else {
            const ins = db
              .prepare(
                `INSERT INTO hr_dailyattendance (employee_id, date, attendance_status, leave_type, day_mode, day_fraction, remarks, updated_by_id, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .run(emp.id, dParsed, statusVal, lType, dayMode, dayFrac, rem, actor?.id ?? null, now, now);
            attId = Number(ins.lastInsertRowid);
          }
          syncAttendanceSideEffects(attId, actor?.id ?? null);
          importedHere += 1;
        } else if (importType === "comp_off") {
          const emp = findEmployee(eid, fname);
          const workedDt = parseFlexibleDate(rowData.worked_date, defaultYear).start;
          if (!emp || !workedDt) {
            skippedHere += 1;
            continue;
          }
          const availedDt = parseFlexibleDate(rowData.availed_date, defaultYear).start;
          const earned = parseDec(rowData.comp_off_earned) || 1.0;
          const utilised = parseDec(rowData.comp_off_utilised);
          const dup = db
            .prepare("SELECT id FROM hr_compoffrecord WHERE employee_id = ? AND worked_date = ? AND comp_off_earned = ? LIMIT 1")
            .get(emp.id, workedDt, earned);
          if (dup && !overwriteExisting) {
            skippedHere += 1;
            continue;
          }
          const weekday = new Date(workedDt).toLocaleDateString("en-US", { weekday: "long" });
          db.prepare(
            `INSERT INTO hr_compoffrecord (employee_id, worked_date, worked_day, comp_off_earned, availed_date, comp_off_utilised, approval_status, remarks, source, created_by_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 'Approved', ?, 'Excel Import', ?, ?, ?)`
          ).run(emp.id, workedDt, String(rowData.worked_day || weekday), earned, availedDt, utilised, String(rowData.remarks || ""), actor?.id ?? null, now, now);
          importedHere += 1;
        } else if (importType === "lop") {
          const emp = findEmployee(eid, fname);
          const dt = parseFlexibleDate(rowData.date, defaultYear).start;
          if (!emp || !dt) {
            skippedHere += 1;
            continue;
          }
          const days = parseDec(rowData.days) || 1.0;
          const yr = Number(dt.slice(0, 4));
          const mo = Number(dt.slice(5, 7));
          db.prepare(
            `INSERT INTO hr_loprecord (employee_id, date, month, year, days, reason, remarks, source, created_by_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'Excel Import', ?, ?, ?)`
          ).run(emp.id, dt, mo, yr, days, String(rowData.reason || "Imported LOP"), String(rowData.remarks || ""), actor?.id ?? null, now, now);
          importedHere += 1;
        } else if (importType === "salary") {
          const emp = findEmployee(eid, fname);
          if (!emp) {
            skippedHere += 1;
            continue;
          }
          const monthly = parseDec(rowData.monthly_salary);
          const ctc = parseDec(rowData.annual_ctc) || round2(monthly * 12);
          const eff = parseFlexibleDate(rowData.effective_date, defaultYear).start || todayIso();
          const exist = db.prepare("SELECT * FROM hr_salarydetail WHERE employee_id = ?").get(emp.id) as Record<string, any> | undefined;
          if (exist && !overwriteExisting) {
            skippedHere += 1;
            continue;
          }
          if (exist) {
            db.prepare("UPDATE hr_salarydetail SET monthly_salary = ?, annual_ctc = ?, effective_date = ?, remarks = ?, updated_by_id = ?, updated_at = ? WHERE id = ?").run(
              monthly, ctc, eff, String(rowData.remarks || ""), actor?.id ?? null, now, exist.id
            );
          } else {
            db.prepare(
              `INSERT INTO hr_salarydetail (employee_id, monthly_salary, annual_ctc, effective_date, remarks, updated_by_id, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`
            ).run(emp.id, monthly, ctc, eff, String(rowData.remarks || ""), actor?.id ?? null, now);
          }
          importedHere += 1;
        } else if (importType === "monthly_summary") {
          // Reconcile only: never add summary balances as new credits
          messagesLog.push(`Reconciled sheet '${sMeta.sheet_name}' (summary balances preserved without double-crediting).`);
          skippedHere += 1;
        }
      }

      rowsImported += importedHere;
      rowsSkipped += skippedHere;
      sheetsSummary[sMeta.sheet_name] = { type: importType, imported: importedHere, skipped: skippedHere };
    }

    db.prepare(
      `INSERT INTO hr_importbatch (filename, sheets_summary, rows_imported, rows_skipped, warnings_count, created_at, imported_by_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(meta.original_name, JSON.stringify(sheetsSummary), rowsImported, rowsSkipped, warnings.length, now, actor?.id ?? null);
  })();

  logAudit(actor, "IMPORT", "ImportBatch", stageId, `Imported ${meta.original_name}: ${rowsImported} imported, ${rowsSkipped} skipped`);
  return {
    rows_imported: rowsImported,
    rows_added: rowsAdded,
    rows_updated: rowsUpdated,
    rows_skipped: rowsSkipped,
    warnings,
    messages: messagesLog,
    sheets_summary: sheetsSummary,
  };
}

export function generateModuleTemplate(moduleKey: string): {
  title: string;
  headers: string[];
  rows: string[][];
  dropdowns?: Record<number, string[]>;
} {
  switch (moduleKey) {
    case "employees":
      return {
        title: "Employee Import Template",
        headers: [
          "Sl. No.", "Faculty ID", "Staff Full Name", "Title", "First Name", "Surname",
          "Designation", "Department Name", "Date of Birth", "Date of Joining", "Father Name", "Gender",
          "Religion", "Caste", "Category", "PG Stream", "PG Course", "PG University", "PG Year of Passing",
          "UG Stream", "UG Course/Branch/Combination", "UG University", "UG Year of Passing", "Others",
          "Teaching Experience as Lecturer/Assistant Professor (Years)", "Industry Experience (Years)",
          "Research Experience (Years)", "Any Other Experience (Years)", "Mobile Number",
          "E-Mail (NCET Mail ID)", "E-Mail (Gmail ID)", "E-Mail (Torii Mail ID)", "Address",
          "PAN Number", "Latest PF/NPS Number", "Aadhaar Number", "LinkedIn Profile Link",
          "Pay Scale", "Bank A/C Number", "Bank Name", "Bank Branch Name", "IFSC Code",
        ],
        rows: [[
          "1", "FAC001", "Aarav Mehta", "Mr.", "Aarav", "Mehta",
          "Senior Faculty", "TORII", "15 May 1994", "01 January 2025", "Suresh Mehta", "Male",
          "", "", "", "Engineering", "M.Tech", "VTU", "2018",
          "Engineering", "B.E. CSE", "VTU", "2016", "",
          "5", "2", "1", "0", "9876543210",
          "aarav@ncetmail.com", "aarav.mehta@gmail.com", "aarav@toriiminds.com", "Chikkaballapur",
          "", "", "", "", "50000", "", "", "", "",
        ]],
      };
    case "daily_attendance":
      return {
        title: "Daily Attendance Template",
        headers: ["Date", "Employee ID", "Employee Name", "Department", "Attendance Status", "Leave Type", "Full Day / Half Day", "Remarks"],
        rows: [["2026-12-17", "001", "Aarav Mehta", "Engineering", "Present", "", "Full Day", ""]],
      };
    case "leave":
      return {
        title: "Date-Wise Leave Import Template",
        headers: ["Employee ID", "Employee Name", "Date", "Leave Type", "Days", "Remarks"],
        rows: [["001", "Aarav Mehta", "2026-12-17", "CL", "1", "Personal work"]],
      };
    case "comp_off":
      return {
        title: "Comp Off Import Template",
        headers: ["Employee ID", "Staff Name", "Worked Date", "Worked Day", "Comp-Off Earned", "Availed Date", "Utilised", "Remarks"],
        rows: [["001", "Aarav Mehta", "2026-12-06", "Sunday", "1", "", "0", "Weekend exam duty"]],
      };
    case "lop":
      return {
        title: "LOP Import Template",
        headers: ["Employee ID", "Employee Name", "Date", "Number of LOP Days", "Reason", "Remarks"],
        rows: [["001", "Aarav Mehta", "2026-12-15", "1", "Unpaid Leave", ""]],
      };
    case "resigned": {
      const db = getDb();
      const resignedRows = db
        .prepare(
          `SELECT r.*, e.employee_id AS emp_code, e.full_name, e.department, e.designation, e.date_of_joining
           FROM hr_resignedemployee r JOIN hr_employee e ON e.id = r.employee_id
           WHERE e.is_deleted = 0 ${resolveResignedOrderClause("r", "e")}`
        )
        .all() as Array<Record<string, any>>;
      const headers = [
        "Employee ID", "Employee Name", "Department", "Designation", "Date of Joining",
        "Resignation Date", "Last Working Date", "Notice Period Served", "Service Duration",
        "Handover", "Assets Returned", "Experience Letter", "Relieving Letter", "F&F Settlement", "Remarks",
      ];
      const rows = resignedRows.length
        ? resignedRows.map((r) => [
            r.emp_code,
            r.full_name,
            r.department || "",
            r.designation || "",
            r.date_of_joining ? fmtDateDisplay(r.date_of_joining) : "",
            r.resignation_date ? fmtDateDisplay(r.resignation_date) : "",
            r.last_working_date ? fmtDateDisplay(r.last_working_date) : "",
            r.notice_period_served || "",
            computeEmploymentDuration(r.date_of_joining, r.last_working_date),
            r.handover_status || "Pending",
            r.assets_returned || "Pending",
            r.experience_letter_status || "Pending",
            r.relieving_letter_status || "Pending",
            r.fnf_settlement_status || "Pending",
            r.remarks || "",
          ])
        : [[
            "1001", "Sample Resigned Staff", "Torii Minds", "Executive", "15 December 2025",
            "05 November 2026", "05 December 2026", "30 Days", "0 Years 11 Months",
            "Pending", "Pending", "Pending", "Pending", "Pending", "",
          ]];
      return {
        title: "Resigned Employees Template",
        headers,
        rows,
        dropdowns: {
          9: ["Pending", "In Progress", "Completed", "Not Applicable"],
          10: ["Pending", "Yes", "No", "Partial", "Not Applicable"],
          11: ["Pending", "Issued", "Not Applicable"],
          12: ["Pending", "Issued", "Not Applicable"],
          13: ["Pending", "In Progress", "Completed", "On Hold"],
        },
      };
    }
    case "salary":
      return {
        title: "Salary Details Template",
        headers: ["Employee ID", "Employee Name", "Monthly Salary", "Annual CTC", "Effective Date", "Remarks"],
        rows: [["001", "Aarav Mehta", "45000", "540000", "2026-04-01", "Annual increment"]],
      };
    default:
      return {
        title: "HR Records Template",
        headers: ["Employee ID", "Employee Name", "Date", "Remarks"],
        rows: [["001", "Aarav Mehta", "2026-12-17", "Sample"]],
      };
  }
}
