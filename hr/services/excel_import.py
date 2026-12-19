import json
import re
import uuid
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from django.conf import settings
from django.db import transaction
from django.utils import timezone
from openpyxl import Workbook, load_workbook
from hr.models import (
    CompOffRecord,
    DailyAttendance,
    Employee,
    ImportBatch,
    LOPRecord,
    LeaveApplication,
    LeaveCredit,
    LeaveOpeningBalance,
    ResignedEmployee,
    SalaryDetail,
)
from hr.services.leave_engine import sync_attendance_side_effects
from hr.services.monthly_statement import load_any_workbook_to_openpyxl

STAGING_DIR = settings.DATA_DIR / "import_staging"
STAGING_DIR.mkdir(parents=True, exist_ok=True)

MONTH_NAME_MAP = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}

SHEET_TYPE_CHOICES = [
    ("ignore", "Skip / Do Not Import"),
    ("employee_master", "Employee Master Info"),
    ("daily_attendance", "Daily Attendance"),
    ("resigned_employees", "Resigned Employees"),
    ("date_wise_leave", "Date-Wise Leave Entries"),
    ("comp_off", "Comp Off Details"),
    ("lop", "LOP Records"),
    ("monthly_summary", "Monthly Attendance Summary (Reconcile Only)"),
    ("salary", "Salary Details"),
]

TARGET_FIELD_OPTIONS = {
    "employee_master": [
        ("", "-- Ignore --"),
        ("employee_id", "Employee ID"),
        ("faculty_id", "Faculty ID"),
        ("full_name", "Employee Full Name"),
        ("first_name", "First Name"),
        ("last_name", "Last Name"),
        ("designation", "Designation"),
        ("department", "Department"),
        ("date_of_birth", "Date of Birth"),
        ("date_of_joining", "Date of Joining"),
        ("gender", "Gender"),
        ("marital_status", "Marital Status"),
        ("mobile_number", "Mobile Number"),
        ("emergency_contact_number", "Emergency Contact"),
        ("personal_email", "Personal Email"),
        ("college_email", "College Email"),
        ("torii_email", "Torii Email"),
        ("address", "Address"),
        ("employment_type", "Employment Type"),
        ("working_location", "Working Location"),
        ("previous_experience", "Previous Experience"),
        ("total_experience", "Total Experience"),
        ("reporting_manager", "Reporting Manager"),
        ("ug_qualification", "UG Qualification"),
        ("ug_university", "UG University"),
        ("ug_passing_year", "UG Passing Year"),
        ("pg_qualification", "PG Qualification"),
        ("pg_university", "PG University"),
        ("pg_passing_year", "PG Passing Year"),
        ("additional_qualifications", "Additional Qualifications"),
        ("pan_number", "PAN Number"),
        ("pf_nps_number", "PF/NPS Number"),
        ("aadhaar_number", "Aadhaar Number"),
        ("salary_notes", "Pay Scale / Salary Note"),
        ("bank_account_details", "Bank Account Number"),
        ("bank_name", "Bank Name"),
        ("bank_branch", "Bank Branch"),
        ("ifsc_code", "IFSC Code"),
    ],
    "resigned_employees": [
        ("", "-- Ignore --"),
        ("employee_id", "Employee ID"),
        ("full_name", "Employee Name"),
        ("designation", "Designation"),
        ("department", "Department"),
        ("date_of_joining", "Date of Joining"),
        ("resignation_date", "Resignation Date"),
        ("last_working_date", "Last Working Date"),
        ("notice_period_served", "Notice Period Served"),
        ("reason_for_resignation", "Reason for Resignation"),
        ("handover_status", "Handover Status"),
        ("assets_returned", "Assets Returned"),
        ("experience_letter_status", "Experience Letter Status"),
        ("relieving_letter_status", "Relieving Letter Status"),
        ("fnf_settlement_status", "F&F Settlement Status"),
        ("remarks", "Remarks"),
    ],
    "date_wise_leave": [
        ("", "-- Ignore --"),
        ("employee_id", "Employee ID"),
        ("full_name", "Employee Name"),
        ("date_text", "Leave Date / Range"),
        ("month", "Month"),
        ("leave_type", "Leave Type"),
        ("days", "Days"),
        ("remarks", "Remarks"),
    ],
    "comp_off": [
        ("", "-- Ignore --"),
        ("employee_id", "Employee ID"),
        ("full_name", "Staff Name"),
        ("worked_date", "Worked Date"),
        ("worked_day", "Worked Day"),
        ("comp_off_earned", "Comp-Off Earned"),
        ("availed_date", "Availed Date"),
        ("comp_off_utilised", "Utilised"),
        ("remarks", "Remarks"),
    ],
    "monthly_summary": [
        ("", "-- Ignore --"),
        ("employee_id", "Employee ID"),
        ("full_name", "Staff Name"),
        ("cl_credited", "CL Credit"),
        ("cl_utilised", "CL Utilised"),
        ("cl_balance", "CL Balance (Reconcile Only)"),
        ("lop_days", "LOP Days"),
        ("remarks", "Remarks"),
    ],
    "salary": [
        ("", "-- Ignore --"),
        ("employee_id", "Employee ID"),
        ("full_name", "Employee Name"),
        ("monthly_salary", "Monthly Salary"),
        ("annual_ctc", "Annual CTC"),
        ("effective_date", "Effective Date"),
        ("remarks", "Remarks"),
    ],
    "daily_attendance": [
        ("", "-- Ignore --"),
        ("date", "Date"),
        ("employee_id", "Employee ID"),
        ("full_name", "Employee Name"),
        ("department", "Department"),
        ("attendance_status", "Attendance Status"),
        ("leave_type", "Leave Type"),
        ("day_mode", "Full Day / Half Day"),
        ("remarks", "Remarks"),
    ],
    "lop": [
        ("", "-- Ignore --"),
        ("employee_id", "Employee ID"),
        ("full_name", "Employee Name"),
        ("date", "Date"),
        ("days", "Number of LOP Days"),
        ("reason", "Reason"),
        ("remarks", "Remarks"),
    ],
}


def cell_to_id_str(cell) -> str:
    """Preserve leading zeros on Employee/Faculty IDs from text or zero-padded Excel formats."""
    val = cell.value
    if val is None:
        return ""
    if isinstance(val, str):
        return val.strip()
    if isinstance(val, (int, float)):
        if float(val).is_integer():
            num_str = str(int(val))
            fmt = (cell.number_format or "").strip()
            if fmt and re.fullmatch(r"0+", fmt):
                return num_str.zfill(len(fmt))
            return num_str
        return str(val).strip()
    return str(val).strip()


def parse_flexible_date(val, default_year: int = 2026) -> tuple[date | None, date | None, str | None]:
    """
    Parse dates including Excel date/datetime, ISO, d-mmm-yyyy, '10th Jan', '28th May 1994',
    and ranges like '01st Sep To 21St Sep'.
    Returns (start_date, end_date, warning_or_none).
    """
    if val is None or val == "" or str(val).strip() in ("0", "-", "—"):
        return None, None, None
    if isinstance(val, datetime):
        d = val.date()
        return d, d, None
    if isinstance(val, date):
        return val, val, None

    text = re.sub(r"\s+", " ", str(val).strip()).rstrip(".")
    if not text or text == "0":
        return None, None, None

    # Check date range like "01st Sep To 21St Sep"
    range_match = re.match(r"^(.+?)\s+to\s+(.+)$", text, flags=re.IGNORECASE)
    if range_match:
        s1, _, w1 = parse_flexible_date(range_match.group(1), default_year=default_year)
        s2, _, w2 = parse_flexible_date(range_match.group(2), default_year=default_year)
        if s1 and s2 and s2 >= s1:
            return s1, s2, f"Parsed date range '{text}' as {s1} to {s2}"
        return None, None, f"Could not parse date range '{text}'"

    # Strip ordinal suffixes (1st, 2nd, 3rd, 10th)
    cleaned = re.sub(r"(\d+)(st|nd|rd|th)\b", r"\1", text, flags=re.IGNORECASE)
    cleaned = cleaned.replace(",", " ").strip()
    cleaned = re.sub(r"\s+", " ", cleaned)

    formats_with_year = [
        "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%m/%d/%Y",
        "%d %B %Y", "%d %b %Y", "%d-%b-%Y", "%d-%B-%Y",
        "%B %d %Y", "%b %d %Y",
    ]
    for fmt in formats_with_year:
        try:
            d = datetime.strptime(cleaned, fmt).date()
            return d, d, None
        except ValueError:
            pass

    formats_no_year = ["%d %B", "%d %b", "%d-%b", "%d-%B", "%B %d", "%b %d"]
    for fmt in formats_no_year:
        try:
            dt = datetime.strptime(cleaned, fmt)
            d = date(default_year, dt.month, dt.day)
            return d, d, f"Year missing in '{text}'; assumed {default_year}"
        except ValueError:
            pass

    return None, None, f"Unrecognized date format: '{text}'"


def normalize_leave_type(raw_val: str) -> tuple[str, Decimal, str | None]:
    """
    Normalize inconsistent Excel leave codes into standard (leave_type, days_per_entry, warning).
    """
    if not raw_val or not str(raw_val).strip():
        return "", Decimal("1.00"), "Missing Leave Type"
    s = re.sub(r"\s+", " ", str(raw_val).strip()).upper()

    is_half = any(tok in s for tok in ("1/2", "HALF", "0.5"))
    days = Decimal("0.50") if is_half else Decimal("1.00")

    if "LOP" in s:
        return "LOP", days, None
    if "COMP" in s or s == "CO":
        return "Comp Off", days, None
    if "SCL" in s:
        return "SCL", days, None
    if "CL" in s:
        return "CL", days, None
    if "EL" in s:
        return "EL", days, None
    if "PL" in s:
        return "PL", days, None
    if "RH" in s:
        return "RH", days, None
    if "OOD" in s or "OD" == s:
        return "OOD", days, None
    return raw_val.strip(), days, f"Uncommon leave code '{raw_val.strip()}' mapped as Other/custom"


def _parse_numeric_days(val) -> tuple[Decimal | None, str | None]:
    if val is None or val == "":
        return Decimal("0.00"), None
    if isinstance(val, (int, float)):
        return Decimal(str(val)).quantize(Decimal("0.01")), None
    s = str(val).strip()
    m = re.search(r"-?\d+(?:\.\d+)?", s)
    if m:
        num = Decimal(m.group(0)).quantize(Decimal("0.01"))
        warn = f"Extracted numeric value {num} from text '{s}'" if s != m.group(0) else None
        return num, warn
    return None, f"Non-numeric day value '{s}'"


def classify_sheet(sheet_name: str, ws) -> str:
    lower = sheet_name.strip().lower()
    if "latest" in lower and "emp" in lower:
        return "employee_master"
    if lower in ("emp info", "emp_info", "employee info", "employees", "employee master"):
        return "employee_master"
    if "daily" in lower and "attendance" in lower:
        return "daily_attendance"
    if "resigned" in lower and "leave" in lower:
        return "date_wise_leave"
    if "resigned" in lower:
        return "resigned_employees"
    if "comp" in lower and "off" in lower:
        return "comp_off"
    if "lop" in lower:
        return "lop"
    if "date wise" in lower or "datewise" in lower or "leave" in lower:
        return "date_wise_leave"
    if "salary" in lower:
        return "salary"
    if lower in MONTH_NAME_MAP or "attendance" in lower:
        return "monthly_summary"
    return "ignore"


def _find_header_row(ws, sheet_type: str) -> tuple[int, list[str]]:
    max_scan = min(12, ws.max_row or 1)
    best_row = 1
    best_headers = []

    keywords = {
        "employee_master": ("faculty id", "employee id", "staff full name", "full name", "designation"),
        "daily_attendance": ("date", "employee id", "employee name", "attendance status"),
        "resigned_employees": ("employee id", "employee name", "last working date"),
        "date_wise_leave": ("name", "date", "leave type"),
        "comp_off": ("staff name", "employee name", "worked date", "comp"),
        "lop": ("employee id", "employee name", "lop", "days", "date"),
        "monthly_summary": ("name of the staff", "sl.no", "emp id", "credit", "lop days"),
        "salary": ("employee id", "salary", "ctc"),
    }.get(sheet_type, ())

    best_score = -1
    for r in range(1, max_scan + 1):
        row_vals = [str(ws.cell(r, c).value or "").strip() for c in range(1, min(ws.max_column or 1, 50) + 1)]
        joined = " | ".join(v.lower() for v in row_vals if v)
        score = sum(1 for kw in keywords if kw in joined)
        if score > best_score and any(row_vals):
            best_score = score
            best_row = r
            best_headers = row_vals

    # Trim trailing empty headers
    while best_headers and not best_headers[-1]:
        best_headers.pop()
    return best_row, best_headers


def _auto_map_columns(headers: list[str], sheet_type: str) -> dict[str, str]:
    mapping = {}
    for idx, h in enumerate(headers):
        col_key = str(idx)
        hl = re.sub(r"\s+", " ", (h or "").strip().lower())
        if not hl:
            mapping[col_key] = ""
            continue
        if sheet_type == "employee_master":
            if "faculty id" in hl:
                mapping[col_key] = "faculty_id"
            elif "employee id" in hl or "emp id" in hl:
                mapping[col_key] = "employee_id"
            elif "staff full name" in hl or "full name" in hl:
                mapping[col_key] = "full_name"
            elif "first name" in hl:
                mapping[col_key] = "first_name"
            elif "surname" in hl or "last name" in hl:
                mapping[col_key] = "last_name"
            elif "designation" in hl:
                mapping[col_key] = "designation"
            elif "department" in hl:
                mapping[col_key] = "department"
            elif "date of birth" in hl or hl == "dob":
                mapping[col_key] = "date_of_birth"
            elif "date of joining" in hl or hl == "doj":
                mapping[col_key] = "date_of_joining"
            elif "gender" in hl:
                mapping[col_key] = "gender"
            elif "marital" in hl:
                mapping[col_key] = "marital_status"
            elif "emergency" in hl:
                mapping[col_key] = "emergency_contact_number"
            elif "mobile" in hl or "phone" in hl:
                mapping[col_key] = "mobile_number"
            elif "ncet" in hl or "college" in hl:
                mapping[col_key] = "college_email"
            elif "torii" in hl:
                mapping[col_key] = "torii_email"
            elif "mail" in hl:
                mapping[col_key] = "personal_email"
            elif "address" in hl:
                mapping[col_key] = "address"
            elif "pan" in hl:
                mapping[col_key] = "pan_number"
            elif "pf" in hl or "nps" in hl:
                mapping[col_key] = "pf_nps_number"
            elif "aadhaar" in hl or "aadhar" in hl:
                mapping[col_key] = "aadhaar_number"
            elif "pay scale" in hl or "salary" in hl:
                mapping[col_key] = "salary_notes"
            elif "bank a/c" in hl or "account" in hl:
                mapping[col_key] = "bank_account_details"
            elif "bank name" in hl:
                mapping[col_key] = "bank_name"
            elif "branch" in hl:
                mapping[col_key] = "bank_branch"
            elif "ifsc" in hl:
                mapping[col_key] = "ifsc_code"
            elif "pg course" in hl or "pg qualification" in hl:
                mapping[col_key] = "pg_qualification"
            elif "pg university" in hl:
                mapping[col_key] = "pg_university"
            elif "pg year" in hl:
                mapping[col_key] = "pg_passing_year"
            elif "ug course" in hl or "ug qualification" in hl:
                mapping[col_key] = "ug_qualification"
            elif "ug university" in hl:
                mapping[col_key] = "ug_university"
            elif "ug year" in hl:
                mapping[col_key] = "ug_passing_year"
            else:
                mapping[col_key] = ""
        elif sheet_type == "resigned_employees":
            if "employee id" in hl or "emp id" in hl:
                mapping[col_key] = "employee_id"
            elif "name" in hl:
                mapping[col_key] = "full_name"
            elif "designation" in hl:
                mapping[col_key] = "designation"
            elif "department" in hl:
                mapping[col_key] = "department"
            elif "joining" in hl:
                mapping[col_key] = "date_of_joining"
            elif "resignation date" in hl:
                mapping[col_key] = "resignation_date"
            elif "last working" in hl:
                mapping[col_key] = "last_working_date"
            elif "notice" in hl:
                mapping[col_key] = "notice_period_served"
            elif "reason" in hl:
                mapping[col_key] = "reason_for_resignation"
            elif "handover" in hl:
                mapping[col_key] = "handover_status"
            elif "asset" in hl:
                mapping[col_key] = "assets_returned"
            elif "experience letter" in hl:
                mapping[col_key] = "experience_letter_status"
            elif "relieving" in hl:
                mapping[col_key] = "relieving_letter_status"
            elif "full and final" in hl or "fnf" in hl:
                mapping[col_key] = "fnf_settlement_status"
            elif "remark" in hl:
                mapping[col_key] = "remarks"
            else:
                mapping[col_key] = ""
        elif sheet_type == "date_wise_leave":
            if "emp id" in hl or "employee id" in hl:
                mapping[col_key] = "employee_id"
            elif "name" in hl:
                mapping[col_key] = "full_name"
            elif "date" in hl:
                mapping[col_key] = "date_text"
            elif "month" in hl:
                mapping[col_key] = "month"
            elif "leave type" in hl or "type" in hl:
                mapping[col_key] = "leave_type"
            elif "day" in hl:
                mapping[col_key] = "days"
            elif "remark" in hl:
                mapping[col_key] = "remarks"
            else:
                mapping[col_key] = ""
        elif sheet_type == "comp_off":
            if "emp id" in hl or "employee id" in hl:
                mapping[col_key] = "employee_id"
            elif "name" in hl:
                mapping[col_key] = "full_name"
            elif "worked date" in hl:
                mapping[col_key] = "worked_date"
            elif hl == "day" or "worked day" in hl:
                mapping[col_key] = "worked_day"
            elif "earned" in hl:
                mapping[col_key] = "comp_off_earned"
            elif "availed" in hl:
                mapping[col_key] = "availed_date"
            elif "utilised" in hl or "utilized" in hl:
                mapping[col_key] = "comp_off_utilised"
            elif "remark" in hl:
                mapping[col_key] = "remarks"
            else:
                mapping[col_key] = ""
        elif sheet_type == "monthly_summary":
            if "emp id" in hl or "employee id" in hl:
                mapping[col_key] = "employee_id"
            elif "name" in hl:
                mapping[col_key] = "full_name"
            elif "credit" in hl:
                mapping[col_key] = "cl_credited"
            elif "utilised" in hl or "utilized" in hl:
                mapping[col_key] = "cl_utilised"
            elif "balance" in hl:
                mapping[col_key] = "cl_balance"
            elif "lop" in hl:
                mapping[col_key] = "lop_days"
            elif "remark" in hl:
                mapping[col_key] = "remarks"
            else:
                mapping[col_key] = ""
        elif sheet_type == "salary":
            if "emp id" in hl or "employee id" in hl:
                mapping[col_key] = "employee_id"
            elif "name" in hl:
                mapping[col_key] = "full_name"
            elif "monthly" in hl:
                mapping[col_key] = "monthly_salary"
            elif "ctc" in hl or "annual" in hl:
                mapping[col_key] = "annual_ctc"
            elif "effective" in hl:
                mapping[col_key] = "effective_date"
            elif "remark" in hl:
                mapping[col_key] = "remarks"
            else:
                mapping[col_key] = ""
        elif sheet_type == "daily_attendance":
            if "date" in hl:
                mapping[col_key] = "date"
            elif "emp id" in hl or "employee id" in hl:
                mapping[col_key] = "employee_id"
            elif "name" in hl:
                mapping[col_key] = "full_name"
            elif "department" in hl:
                mapping[col_key] = "department"
            elif "attendance" in hl or "status" in hl:
                mapping[col_key] = "attendance_status"
            elif "leave" in hl:
                mapping[col_key] = "leave_type"
            elif "half" in hl or "mode" in hl:
                mapping[col_key] = "day_mode"
            elif "remark" in hl:
                mapping[col_key] = "remarks"
            else:
                mapping[col_key] = ""
        elif sheet_type == "lop":
            if "emp id" in hl or "employee id" in hl:
                mapping[col_key] = "employee_id"
            elif "name" in hl:
                mapping[col_key] = "full_name"
            elif "date" in hl:
                mapping[col_key] = "date"
            elif "day" in hl or "lop" in hl:
                mapping[col_key] = "days"
            elif "reason" in hl:
                mapping[col_key] = "reason"
            elif "remark" in hl:
                mapping[col_key] = "remarks"
            else:
                mapping[col_key] = ""
        else:
            mapping[col_key] = ""
    return mapping


def _find_employee_match(emp_id: str, full_name: str, existing_by_id: dict, existing_by_name: dict) -> Employee | None:
    if emp_id and emp_id in existing_by_id:
        return existing_by_id[emp_id]
    if full_name:
        key = re.sub(r"\s+", " ", full_name.strip().upper())
        if key in existing_by_name:
            return existing_by_name[key]
        # Try token-set match (e.g., "Harika Sai Lakshmi Uppuluri" vs "Uppuluri Harika Sai Lakshmi")
        tokens = set(t for t in key.split(" ") if len(t) > 1)
        if len(tokens) >= 2:
            for name_key, emp_obj in existing_by_name.items():
                cand_tokens = set(t for t in name_key.split(" ") if len(t) > 1)
                if tokens == cand_tokens:
                    return emp_obj
    return None


def analyze_workbook(uploaded_file, default_year: int = 2026, forced_sheet_type: str | None = None) -> dict:
    """
    Save uploaded .xlsx or .xls workbook to staging, inspect all sheets, validate issues,
    and return preview + warnings payload without modifying the database.
    """
    token = uuid.uuid4().hex
    xlsx_path = STAGING_DIR / f"{token}.xlsx"
    wb = load_any_workbook_to_openpyxl(uploaded_file, uploaded_file.name)
    wb.save(xlsx_path)
    wb.close()

    wb = load_workbook(xlsx_path, data_only=True)
    sheets_info = []
    global_warnings = []

    existing_ids = set(Employee.objects.values_list("employee_id", flat=True))
    existing_faculty_ids = set(Employee.objects.exclude(faculty_id="").values_list("faculty_id", flat=True))

    for sheet_name in wb.sheetnames:
        ws = wb[sheet_name]
        stype = classify_sheet(sheet_name, ws)
        if forced_sheet_type and (stype == "ignore" or len(wb.sheetnames) == 1):
            stype = forced_sheet_type
        header_row, headers = _find_header_row(ws, stype)
        mapping = _auto_map_columns(headers, stype)

        # Check conflicting monthly heading
        sheet_warnings = []
        if stype == "monthly_summary":
            expected_month = MONTH_NAME_MAP.get(sheet_name.strip().lower())
            title_blob = " ".join(
                str(ws.cell(r, c).value or "")
                for r in range(1, min(5, ws.max_row or 1) + 1)
                for c in range(1, 6)
            ).lower()
            if expected_month:
                found_months = [m_num for m_name, m_num in MONTH_NAME_MAP.items() if len(m_name) > 3 and m_name in title_blob]
                if found_months and expected_month not in found_months:
                    sheet_warnings.append(
                        f"Worksheet '{sheet_name}' has a conflicting title heading referencing another month."
                    )

        # Extract non-empty rows after header_row
        raw_rows = []
        max_col = max(len(headers), 1)
        for r in range(header_row + 1, (ws.max_row or header_row) + 1):
            row_cells = [ws.cell(r, c) for c in range(1, max_col + 1)]
            if not any(c.value is not None and str(c.value).strip() != "" for c in row_cells):
                continue
            row_vals = []
            comments = []
            for idx, c in enumerate(row_cells):
                if c.comment and c.comment.text:
                    comments.append(f"Col {idx+1}: {c.comment.text.strip()}")
                target_field = mapping.get(str(idx), "")
                if target_field in ("employee_id", "faculty_id"):
                    row_vals.append(cell_to_id_str(c))
                elif isinstance(c.value, (datetime, date)):
                    d = c.value.date() if isinstance(c.value, datetime) else c.value
                    row_vals.append(d.isoformat())
                else:
                    row_vals.append("" if c.value is None else str(c.value).strip())
            # Skip subheader/signature rows in monthly sheets
            joined_first = (row_vals[0] if row_vals else "").lower()
            if stype == "monthly_summary" and (joined_first in ("torii", "credit") or "signature" in " ".join(row_vals).lower()):
                continue
            if stype == "monthly_summary" and len(row_vals) >= 4 and row_vals[3].lower() == "credit":
                continue
            raw_rows.append({"row_num": r, "values": row_vals, "comments": comments})

        # Validate per sheet type
        seen_ids = set()
        missing_id_rows = 0
        dup_id_rows = 0
        date_issues = 0
        for item in raw_rows:
            vals = item["values"]
            row_dict = {mapping.get(str(i), ""): vals[i] for i in range(len(vals)) if mapping.get(str(i), "")}
            eid = row_dict.get("employee_id", "") or row_dict.get("faculty_id", "")
            if stype in ("employee_master", "resigned_employees"):
                if not eid:
                    missing_id_rows += 1
                else:
                    if eid in seen_ids:
                        dup_id_rows += 1
                    seen_ids.add(eid)
                    if eid in existing_ids or eid in existing_faculty_ids:
                        sheet_warnings.append(f"Row {item['row_num']}: ID '{eid}' already exists in database (requires overwrite confirmation).")
            if stype == "comp_off":
                earned_raw = row_dict.get("comp_off_earned", "")
                if re.match(r"^\d{4}-\d{2}-\d{2}$", earned_raw):
                    sheet_warnings.append(f"Row {item['row_num']}: Comp-Off Earned contains a date ('{earned_raw}') instead of numeric days (possible column shift).")
            if stype == "date_wise_leave":
                d_raw = row_dict.get("date_text", "")
                s_d, _, w_d = parse_flexible_date(d_raw, default_year=default_year)
                if not s_d:
                    date_issues += 1
                elif w_d and "range" in w_d.lower():
                    sheet_warnings.append(f"Row {item['row_num']}: {w_d}")
                if not row_dict.get("leave_type", "").strip():
                    sheet_warnings.append(f"Row {item['row_num']}: Missing Leave Type.")

        if missing_id_rows:
            sheet_warnings.append(f"{missing_id_rows} row(s) are missing an Employee/Faculty ID.")
        if dup_id_rows:
            sheet_warnings.append(f"{dup_id_rows} duplicate ID row(s) detected inside this sheet.")
        if date_issues:
            sheet_warnings.append(f"{date_issues} row(s) have unrecognized date formats.")

        sheets_info.append(
            {
                "sheet_name": sheet_name,
                "detected_type": stype,
                "header_row": header_row,
                "headers": headers,
                "mapping": mapping,
                "row_count": len(raw_rows),
                "preview_rows": raw_rows[:8],
                "warnings": sheet_warnings[:25],
                "warnings_total": len(sheet_warnings),
            }
        )
        for w in sheet_warnings[:5]:
            global_warnings.append(f"[{sheet_name}] {w}")

    wb.close()

    meta = {
        "token": token,
        "original_filename": uploaded_file.name,
        "default_year": default_year,
        "sheets": sheets_info,
    }
    (STAGING_DIR / f"{token}.json").write_text(json.dumps(meta), encoding="utf-8")
    return meta


def load_staged_meta(token: str) -> dict | None:
    p = STAGING_DIR / f"{token}.json"
    if not p.exists():
        return None
    return json.loads(p.read_text(encoding="utf-8"))


@transaction.atomic
def execute_staged_import(
    token: str,
    sheet_configs: dict[str, dict],
    allow_overwrite: bool = False,
    create_unmatched_employees: bool = False,
    actor=None,
) -> dict:
    """
    Execute import using user-confirmed sheet types & column mappings.
    - Never invents missing details.
    - Never overwrites existing records unless `allow_overwrite=True`.
    - Prevents duplicate leave transactions.
    - Reconciles monthly summaries with date-wise records without treating balances as new credits.
    """
    meta = load_staged_meta(token)
    if not meta:
        raise FileNotFoundError("Import session expired or not found. Please upload the workbook again.")

    xlsx_path = STAGING_DIR / f"{token}.xlsx"
    default_year = int(meta.get("default_year") or 2026)
    wb = load_workbook(xlsx_path, data_only=True)

    existing_by_id = {e.employee_id: e for e in Employee.objects.all()}
    existing_by_fac = {e.faculty_id: e for e in Employee.objects.exclude(faculty_id="")}
    existing_by_name = {re.sub(r"\s+", " ", e.full_name.strip().upper()): e for e in Employee.objects.all()}

    stats = {
        "employees_created": 0,
        "employees_updated": 0,
        "attendance_created": 0,
        "resigned_processed": 0,
        "leaves_created": 0,
        "comp_off_created": 0,
        "lop_created": 0,
        "salaries_updated": 0,
        "skipped": 0,
        "warnings": [],
        "reconciliation_notes": [],
    }

    # Process in logical order: employee_master -> resigned -> daily_attendance -> date_wise_leave -> comp_off -> lop -> salary -> monthly_summary
    order_rank = {
        "employee_master": 1,
        "resigned_employees": 2,
        "daily_attendance": 3,
        "date_wise_leave": 4,
        "comp_off": 5,
        "lop": 6,
        "salary": 7,
        "monthly_summary": 8,
        "ignore": 99,
    }
    ordered_sheets = sorted(
        meta["sheets"],
        key=lambda s: order_rank.get(sheet_configs.get(s["sheet_name"], {}).get("type", s["detected_type"]), 99),
    )

    for s_info in ordered_sheets:
        sname = s_info["sheet_name"]
        cfg = sheet_configs.get(sname, {})
        stype = cfg.get("type", s_info["detected_type"])
        if stype == "ignore":
            continue
        col_map = cfg.get("mapping", s_info["mapping"])
        header_row = s_info["header_row"]
        ws = wb[sname]
        max_col = max(len(s_info["headers"]), 1)

        for r in range(header_row + 1, (ws.max_row or header_row) + 1):
            row_cells = [ws.cell(r, c) for c in range(1, max_col + 1)]
            if not any(c.value is not None and str(c.value).strip() != "" for c in row_cells):
                continue

            row_data = {}
            comments_list = []
            for idx, c in enumerate(row_cells):
                if c.comment and c.comment.text:
                    comments_list.append(c.comment.text.strip())
                field = col_map.get(str(idx), "")
                if not field:
                    continue
                if field in ("employee_id", "faculty_id"):
                    row_data[field] = cell_to_id_str(c)
                else:
                    row_data[field] = c.value

            if stype == "employee_master":
                eid = (row_data.get("employee_id") or row_data.get("faculty_id") or "").strip()
                fac_id = (row_data.get("faculty_id") or "").strip()
                full_name = str(row_data.get("full_name") or "").strip()
                first = str(row_data.get("first_name") or "").strip()
                last = str(row_data.get("last_name") or "").strip()
                if not full_name and (first or last):
                    full_name = f"{first} {last}".strip()
                if not eid or not full_name:
                    stats["skipped"] += 1
                    stats["warnings"].append(f"[{sname} R{r}] Skipped employee row missing ID or Name.")
                    continue

                emp = existing_by_id.get(eid) or existing_by_fac.get(fac_id)
                if emp and not allow_overwrite:
                    stats["skipped"] += 1
                    stats["warnings"].append(f"[{sname} R{r}] Skipped existing ID '{eid}' (overwrite disabled).")
                    continue

                dob, _, dob_w = parse_flexible_date(row_data.get("date_of_birth"), default_year=default_year)
                doj, _, doj_w = parse_flexible_date(row_data.get("date_of_joining"), default_year=default_year)
                if dob_w:
                    stats["warnings"].append(f"[{sname} R{r}] DOB: {dob_w}")
                if doj_w:
                    stats["warnings"].append(f"[{sname} R{r}] DOJ: {doj_w}")

                defaults = {
                    "faculty_id": fac_id or eid,
                    "full_name": full_name,
                    "first_name": first,
                    "last_name": last,
                    "designation": str(row_data.get("designation") or "").strip(),
                    "department": str(row_data.get("department") or "").strip(),
                    "date_of_birth": dob,
                    "date_of_joining": doj,
                    "gender": str(row_data.get("gender") or "").strip().title() if row_data.get("gender") else "",
                    "marital_status": str(row_data.get("marital_status") or "").strip(),
                    "mobile_number": str(row_data.get("mobile_number") or "").strip(),
                    "emergency_contact_number": str(row_data.get("emergency_contact_number") or "").strip(),
                    "personal_email": str(row_data.get("personal_email") or "").strip(),
                    "college_email": str(row_data.get("college_email") or "").strip(),
                    "torii_email": str(row_data.get("torii_email") or "").strip(),
                    "address": str(row_data.get("address") or "").strip(),
                    "total_experience": str(row_data.get("total_experience") or "").strip(),
                    "previous_experience": str(row_data.get("previous_experience") or "").strip(),
                    "ug_qualification": str(row_data.get("ug_qualification") or "").strip(),
                    "ug_university": str(row_data.get("ug_university") or "").strip(),
                    "ug_passing_year": str(row_data.get("ug_passing_year") or "").strip(),
                    "pg_qualification": str(row_data.get("pg_qualification") or "").strip(),
                    "pg_university": str(row_data.get("pg_university") or "").strip(),
                    "pg_passing_year": str(row_data.get("pg_passing_year") or "").strip(),
                    "pan_number": str(row_data.get("pan_number") or "").strip(),
                    "pf_nps_number": str(row_data.get("pf_nps_number") or "").strip(),
                    "aadhaar_number": str(row_data.get("aadhaar_number") or "").strip(),
                    "salary_notes": str(row_data.get("salary_notes") or "").strip(),
                    "bank_account_details": str(row_data.get("bank_account_details") or "").strip(),
                    "bank_name": str(row_data.get("bank_name") or "").strip(),
                    "bank_branch": str(row_data.get("bank_branch") or "").strip(),
                    "ifsc_code": str(row_data.get("ifsc_code") or "").strip(),
                }
                if emp:
                    for k, v in defaults.items():
                        if v:
                            setattr(emp, k, v)
                    emp.save()
                    stats["employees_updated"] += 1
                else:
                    emp = Employee.objects.create(employee_id=eid, **defaults)
                    existing_by_id[emp.employee_id] = emp
                    if emp.faculty_id:
                        existing_by_fac[emp.faculty_id] = emp
                    existing_by_name[re.sub(r"\s+", " ", emp.full_name.upper())] = emp
                    stats["employees_created"] += 1

            elif stype == "resigned_employees":
                eid = (row_data.get("employee_id") or "").strip()
                full_name = str(row_data.get("full_name") or "").strip()
                if not full_name:
                    stats["skipped"] += 1
                    continue
                emp = _find_employee_match(eid, full_name, existing_by_id, existing_by_name)
                if not emp:
                    if not eid:
                        stats["skipped"] += 1
                        stats["warnings"].append(f"[{sname} R{r}] Skipped resigned row without Employee ID.")
                        continue
                    doj, _, _ = parse_flexible_date(row_data.get("date_of_joining"), default_year=default_year)
                    emp = Employee.objects.create(
                        employee_id=eid,
                        full_name=full_name,
                        designation=str(row_data.get("designation") or "").strip(),
                        department=str(row_data.get("department") or "").strip(),
                        date_of_joining=doj,
                        employee_status="Resigned",
                    )
                    existing_by_id[emp.employee_id] = emp
                    existing_by_name[re.sub(r"\s+", " ", emp.full_name.upper())] = emp
                else:
                    if emp.employee_status != "Resigned":
                        emp.employee_status = "Resigned"
                        emp.save(update_fields=["employee_status", "updated_at"])

                res_date, _, _ = parse_flexible_date(row_data.get("resignation_date"), default_year=default_year)
                lwd, _, _ = parse_flexible_date(row_data.get("last_working_date"), default_year=default_year)
                existing_res = ResignedEmployee.objects.filter(employee=emp).first()
                if existing_res and not allow_overwrite:
                    stats["skipped"] += 1
                    continue
                ResignedEmployee.objects.update_or_create(
                    employee=emp,
                    defaults={
                        "resignation_date": res_date,
                        "last_working_date": lwd,
                        "notice_period_served": str(row_data.get("notice_period_served") or "").strip(),
                        "reason_for_resignation": str(row_data.get("reason_for_resignation") or "").strip(),
                        "handover_status": str(row_data.get("handover_status") or "Pending").strip() or "Pending",
                        "assets_returned": str(row_data.get("assets_returned") or "Pending").strip() or "Pending",
                        "experience_letter_status": str(row_data.get("experience_letter_status") or "Pending").strip() or "Pending",
                        "relieving_letter_status": str(row_data.get("relieving_letter_status") or "Pending").strip() or "Pending",
                        "fnf_settlement_status": str(row_data.get("fnf_settlement_status") or "Pending").strip() or "Pending",
                        "remarks": str(row_data.get("remarks") or "").strip(),
                    },
                )
                stats["resigned_processed"] += 1

            elif stype == "date_wise_leave":
                eid = (row_data.get("employee_id") or "").strip()
                full_name = str(row_data.get("full_name") or "").strip()
                emp = _find_employee_match(eid, full_name, existing_by_id, existing_by_name)
                if not emp:
                    if create_unmatched_employees and full_name:
                        gen_id = eid or f"IMP-{Employee.objects.count() + 1:04d}"
                        emp = Employee.objects.create(employee_id=gen_id, full_name=full_name, employee_status="Active")
                        existing_by_id[emp.employee_id] = emp
                        existing_by_name[re.sub(r"\s+", " ", emp.full_name.upper())] = emp
                        stats["employees_created"] += 1
                    else:
                        stats["skipped"] += 1
                        stats["warnings"].append(f"[{sname} R{r}] Unmatched employee '{full_name or eid}' skipped.")
                        continue

                start_d, end_d, d_warn = parse_flexible_date(row_data.get("date_text"), default_year=default_year)
                if not start_d:
                    stats["skipped"] += 1
                    stats["warnings"].append(f"[{sname} R{r}] Invalid date '{row_data.get('date_text')}' skipped.")
                    continue
                if d_warn and "range" in d_warn.lower():
                    stats["warnings"].append(f"[{sname} R{r}] {d_warn}")

                ltype, default_days, l_warn = normalize_leave_type(str(row_data.get("leave_type") or ""))
                if not ltype:
                    stats["skipped"] += 1
                    stats["warnings"].append(f"[{sname} R{r}] Missing Leave Type skipped.")
                    continue

                if row_data.get("days") not in (None, ""):
                    parsed_d, _ = _parse_numeric_days(row_data.get("days"))
                    num_days = parsed_d if parsed_d else default_days
                elif end_d and end_d > start_d:
                    num_days = Decimal((end_d - start_d).days + 1)
                else:
                    num_days = default_days

                remarks = str(row_data.get("remarks") or "").strip()
                if comments_list:
                    c_note = "; ".join(comments_list)
                    remarks = f"{remarks} [{c_note}]".strip() if remarks else c_note

                # Prevent duplicate leave/LOP transactions
                if ltype == "LOP":
                    exists = LOPRecord.objects.filter(employee=emp, date=start_d, days=num_days).exists()
                    if exists:
                        stats["skipped"] += 1
                        continue
                    LOPRecord.objects.create(
                        employee=emp,
                        date=start_d,
                        month=start_d.month,
                        year=start_d.year,
                        days=num_days,
                        reason="Imported from Excel",
                        remarks=remarks,
                        source="Excel Import",
                        created_by=actor,
                    )
                    stats["lop_created"] += 1
                else:
                    exists = LeaveApplication.objects.filter(
                        employee=emp,
                        leave_type=ltype,
                        from_date=start_d,
                        to_date=end_d or start_d,
                        number_of_days=num_days,
                    ).exists()
                    if exists:
                        stats["skipped"] += 1
                        continue
                    LeaveApplication.objects.create(
                        employee=emp,
                        leave_type=ltype,
                        from_date=start_d,
                        to_date=end_d or start_d,
                        day_unit="Half Day" if num_days == Decimal("0.50") else "Full Day",
                        number_of_days=num_days,
                        reason="Imported from Excel",
                        approval_status="Approved",
                        remarks=remarks,
                        source="Excel Import",
                        entry_date=timezone.localdate(),
                        created_by=actor,
                        approved_by=actor,
                    )
                    stats["leaves_created"] += 1

            elif stype == "comp_off":
                eid = (row_data.get("employee_id") or "").strip()
                full_name = str(row_data.get("full_name") or "").strip()
                emp = _find_employee_match(eid, full_name, existing_by_id, existing_by_name)
                if not emp:
                    if create_unmatched_employees and full_name:
                        gen_id = eid or f"IMP-{Employee.objects.count() + 1:04d}"
                        emp = Employee.objects.create(employee_id=gen_id, full_name=full_name, employee_status="Active")
                        existing_by_id[emp.employee_id] = emp
                        existing_by_name[re.sub(r"\s+", " ", emp.full_name.upper())] = emp
                        stats["employees_created"] += 1
                    else:
                        stats["skipped"] += 1
                        stats["warnings"].append(f"[{sname} R{r}] Unmatched staff '{full_name or eid}' in Comp Off skipped.")
                        continue

                worked_d, _, _ = parse_flexible_date(row_data.get("worked_date"), default_year=default_year)
                if not worked_d:
                    stats["skipped"] += 1
                    continue

                earned_raw = row_data.get("comp_off_earned")
                availed_raw = row_data.get("availed_date")
                # Handle shifted column case where Comp-Off Earned accidentally holds a date and Availed Date holds 1
                if isinstance(earned_raw, (date, datetime)) and str(availed_raw).strip() in ("1", "0.5"):
                    stats["warnings"].append(f"[{sname} R{r}] Detected swapped Earned/Availed columns; auto-corrected.")
                    availed_raw, earned_raw = earned_raw, availed_raw

                earned_days, _ = _parse_numeric_days(earned_raw)
                earned_days = earned_days if earned_days and earned_days > 0 else Decimal("1.00")
                availed_d, _, _ = parse_flexible_date(availed_raw, default_year=default_year)
                util_days, _ = _parse_numeric_days(row_data.get("comp_off_utilised"))
                util_days = util_days or Decimal("0.00")

                if CompOffRecord.objects.filter(employee=emp, worked_date=worked_d, comp_off_earned=earned_days).exists():
                    stats["skipped"] += 1
                    continue

                CompOffRecord.objects.create(
                    employee=emp,
                    worked_date=worked_d,
                    worked_day=str(row_data.get("worked_day") or worked_d.strftime("%A")).strip(),
                    comp_off_earned=earned_days,
                    availed_date=availed_d,
                    comp_off_utilised=util_days,
                    approval_status="Approved",
                    remarks=str(row_data.get("remarks") or "").strip(),
                    source="Excel Import",
                    created_by=actor,
                )
                stats["comp_off_created"] += 1

            elif stype == "salary":
                eid = (row_data.get("employee_id") or "").strip()
                full_name = str(row_data.get("full_name") or "").strip()
                emp = _find_employee_match(eid, full_name, existing_by_id, existing_by_name)
                if not emp:
                    stats["skipped"] += 1
                    continue
                if SalaryDetail.objects.filter(employee=emp).exists() and not allow_overwrite:
                    stats["skipped"] += 1
                    continue
                monthly, _ = _parse_numeric_days(row_data.get("monthly_salary"))
                ctc, _ = _parse_numeric_days(row_data.get("annual_ctc"))
                eff, _, _ = parse_flexible_date(row_data.get("effective_date"), default_year=default_year)
                SalaryDetail.objects.update_or_create(
                    employee=emp,
                    defaults={
                        "monthly_salary": monthly or Decimal("0.00"),
                        "annual_ctc": ctc or Decimal("0.00"),
                        "effective_date": eff or timezone.localdate(),
                        "remarks": str(row_data.get("remarks") or "").strip(),
                        "updated_by": actor,
                    },
                )
                stats["salaries_updated"] += 1

            elif stype == "daily_attendance":
                eid = (row_data.get("employee_id") or "").strip()
                full_name = str(row_data.get("full_name") or "").strip()
                emp = _find_employee_match(eid, full_name, existing_by_id, existing_by_name)
                if not emp:
                    if create_unmatched_employees and full_name:
                        gen_id = eid or f"IMP-{Employee.objects.count() + 1:04d}"
                        emp = Employee.objects.create(
                            employee_id=gen_id,
                            full_name=full_name,
                            department=str(row_data.get("department") or "").strip(),
                            employee_status="Active",
                        )
                        existing_by_id[emp.employee_id] = emp
                        existing_by_name[re.sub(r"\s+", " ", emp.full_name.upper())] = emp
                        stats["employees_created"] += 1
                    else:
                        stats["skipped"] += 1
                        stats["warnings"].append(f"[{sname} R{r}] Unmatched employee '{full_name or eid}' in Daily Attendance skipped.")
                        continue

                att_d, _, _ = parse_flexible_date(row_data.get("date"), default_year=default_year)
                status_str = str(row_data.get("attendance_status") or "").strip()
                if not att_d or not status_str:
                    stats["skipped"] += 1
                    stats["warnings"].append(f"[{sname} R{r}] Missing Date or Attendance Status skipped.")
                    continue

                if DailyAttendance.objects.filter(employee=emp, date=att_d).exists() and not allow_overwrite:
                    stats["skipped"] += 1
                    stats["warnings"].append(f"[{sname} R{r}] Skipped existing attendance for {emp.employee_id} on {att_d}.")
                    continue

                day_mode = str(row_data.get("day_mode") or "Full Day").strip()
                if "half" in status_str.lower() or "half" in day_mode.lower():
                    day_mode = "Half Day"
                    frac = Decimal("0.50")
                else:
                    day_mode = "Full Day"
                    frac = Decimal("1.00")

                att, _ = DailyAttendance.objects.update_or_create(
                    employee=emp,
                    date=att_d,
                    defaults={
                        "attendance_status": status_str,
                        "leave_type": str(row_data.get("leave_type") or "").strip(),
                        "day_mode": day_mode,
                        "day_fraction": frac,
                        "remarks": str(row_data.get("remarks") or "").strip(),
                        "updated_by": actor,
                    },
                )
                sync_attendance_side_effects(att, actor=actor)
                stats["attendance_created"] += 1

            elif stype == "lop":
                eid = (row_data.get("employee_id") or "").strip()
                full_name = str(row_data.get("full_name") or "").strip()
                emp = _find_employee_match(eid, full_name, existing_by_id, existing_by_name)
                if not emp:
                    stats["skipped"] += 1
                    stats["warnings"].append(f"[{sname} R{r}] Unmatched employee '{full_name or eid}' in LOP skipped.")
                    continue

                lop_d, _, _ = parse_flexible_date(row_data.get("date"), default_year=default_year)
                days_val, _ = _parse_numeric_days(row_data.get("days"))
                if not lop_d or not days_val or days_val <= Decimal("0.00"):
                    stats["skipped"] += 1
                    continue

                if LOPRecord.objects.filter(employee=emp, date=lop_d, days=days_val).exists():
                    stats["skipped"] += 1
                    continue

                LOPRecord.objects.create(
                    employee=emp,
                    date=lop_d,
                    month=lop_d.month,
                    year=lop_d.year,
                    days=days_val,
                    reason=str(row_data.get("reason") or "Imported from Excel").strip(),
                    remarks=str(row_data.get("remarks") or "").strip(),
                    source="Excel Import",
                    created_by=actor,
                )
                stats["lop_created"] += 1

            elif stype == "monthly_summary":
                # Reconcile only! Do NOT treat monthly closing balances as new credits.
                month_num = MONTH_NAME_MAP.get(sname.strip().lower())
                eid = (row_data.get("employee_id") or "").strip()
                full_name = str(row_data.get("full_name") or "").strip()
                if not full_name or full_name.lower() in ("torii", "name of the staff", "signature"):
                    continue
                emp = _find_employee_match(eid, full_name, existing_by_id, existing_by_name)
                if not emp or not month_num:
                    continue

                sheet_util, _ = _parse_numeric_days(row_data.get("cl_utilised"))
                sheet_lop, w_lop = _parse_numeric_days(row_data.get("lop_days"))
                if w_lop:
                    stats["warnings"].append(f"[{sname} R{r}] {w_lop}")

                db_cl_util = Decimal("0.00")
                for app in LeaveApplication.objects.filter(
                    employee=emp, leave_type="CL", approval_status="Approved",
                    from_date__year=default_year, from_date__month=month_num
                ):
                    db_cl_util += app.number_of_days
                db_lop = Decimal("0.00")
                for lr in LOPRecord.objects.filter(employee=emp, year=default_year, month=month_num):
                    db_lop += lr.days

                if sheet_util is not None and abs(sheet_util - db_cl_util) > Decimal("0.01"):
                    stats["reconciliation_notes"].append(
                        f"[{sname}] {emp.full_name}: Sheet CL Utilised ({sheet_util}) differs from Date-wise CL records ({db_cl_util})."
                    )
                if sheet_lop is not None and abs(sheet_lop - db_lop) > Decimal("0.01"):
                    stats["reconciliation_notes"].append(
                        f"[{sname}] {emp.full_name}: Sheet LOP ({sheet_lop}) differs from Date-wise LOP records ({db_lop})."
                    )

                # If January and no opening balance exists yet, record CL Credit as Year Opening Balance
                if month_num == 1 and not LeaveOpeningBalance.objects.filter(employee=emp, leave_type="CL", year=default_year).exists():
                    jan_cred, _ = _parse_numeric_days(row_data.get("cl_credited"))
                    if jan_cred and jan_cred > Decimal("0.00"):
                        LeaveOpeningBalance.objects.create(
                            employee=emp,
                            leave_type="CL",
                            year=default_year,
                            opening_balance=jan_cred,
                            notes=f"Initial CL balance imported from {sname} summary",
                        )

    wb.close()

    ImportBatch.objects.create(
        filename=meta["original_filename"],
        imported_by=actor,
        sheets_summary={
            "employees_created": stats["employees_created"],
            "employees_updated": stats["employees_updated"],
            "attendance_created": stats["attendance_created"],
            "resigned_processed": stats["resigned_processed"],
            "leaves_created": stats["leaves_created"],
            "comp_off_created": stats["comp_off_created"],
            "lop_created": stats["lop_created"],
            "salaries_updated": stats["salaries_updated"],
        },
        rows_imported=(
            stats["employees_created"]
            + stats["employees_updated"]
            + stats["attendance_created"]
            + stats["resigned_processed"]
            + stats["leaves_created"]
            + stats["comp_off_created"]
            + stats["lop_created"]
            + stats["salaries_updated"]
        ),
        rows_skipped=stats["skipped"],
        warnings_count=len(stats["warnings"]) + len(stats["reconciliation_notes"]),
    )

    # Clean up staged files
    xlsx_path.unlink(missing_ok=True)
    (STAGING_DIR / f"{token}.json").unlink(missing_ok=True)
    return stats


def generate_module_template_excel(module_key: str) -> tuple[str, list[str], list[list[str]]]:
    """Return (title, headers, fictional_sample_rows) for any module's Download Excel Template."""
    templates = {
        "employees": (
            "Employee Import Template",
            [
                "Employee ID", "Faculty ID", "Staff Full Name", "First Name", "Last Name",
                "Department", "Designation", "Date of Joining", "Date of Birth", "Gender",
                "Mobile Number", "Torii Email", "College Email", "Address",
            ],
            [["001", "FAC001", "Aarav Mehta", "Aarav", "Mehta", "Torii", "Trainer", "2026-07-01", "1995-05-15", "Male", "9000000001", "aarav.m@toriiminds.local", "aarav.m@college.local", "Sample City"]],
        ),
        "daily_attendance": (
            "Daily Attendance Template",
            ["Date", "Employee ID", "Employee Name", "Department", "Attendance Status", "Leave Type", "Full Day / Half Day", "Remarks"],
            [["2026-12-17", "001", "Aarav Mehta", "Torii", "Present", "", "Full Day", "On time"]],
        ),
        "leave": (
            "Leave Entries Template",
            ["Employee ID", "Name", "Date & Month", "MONTH", "Leave Type", "Days", "Remarks"],
            [["001", "Aarav Mehta", "10th Jan", "January", "CL", "1", "Personal work"]],
        ),
        "comp_off": (
            "Comp Off Details Template",
            ["Employee ID", "Staff Name", "Worked Date", "Day", "Comp-Off Earned", "Availed Date", "Utilised", "Remarks"],
            [["001", "Aarav Mehta", "2026-08-15", "Saturday", "1", "2026-08-24", "1", "Worked on weekend event"]],
        ),
        "lop": (
            "LOP Records Template",
            ["Employee ID", "Employee Name", "Date", "Number of LOP Days", "Reason", "Remarks"],
            [["001", "Aarav Mehta", "2026-12-10", "0.5", "Half Day LOP", "Half day absence"]],
        ),
        "resigned": (
            "Resigned Employees Template",
            [
                "Employee ID", "Employee Name", "Department", "Designation", "Date of Joining",
                "Resignation Date", "Last Working Date", "Notice Period Served",
                "Handover Status", "Assets Returned", "Experience Letter", "Relieving Letter", "F&F Settlement", "Remarks",
            ],
            [["002", "Diya Nair", "Torii", "Trainer", "2025-07-01", "2026-11-15", "2026-12-15", "30 Days", "Completed", "Yes", "Issued", "Issued", "Completed", "Smooth exit"]],
        ),
        "salary": (
            "Salary Details Template",
            ["Employee ID", "Employee Name", "Monthly Salary", "Annual CTC", "Effective Date", "Remarks"],
            [["001", "Aarav Mehta", "45000", "540000", "2026-07-01", "Annual revision"]],
        ),
        "annual_reports": (
            "Annual Leave Entries Template",
            ["Employee ID", "Name", "Date & Month", "MONTH", "Leave Type", "Days", "Remarks"],
            [["001", "Aarav Mehta", "12th Feb", "February", "EL", "1", "Family event"]],
        ),
    }
    return templates.get(module_key, templates["employees"])

