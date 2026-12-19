from datetime import date, datetime
from decimal import Decimal
from io import BytesIO
from django.db.models import Q, Sum
from django.http import HttpResponse
from django.utils import timezone
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from hr.models import (
    CompOffRecord,
    DailyAttendance,
    Employee,
    EmployeeDocument,
    LOPRecord,
    LeaveApplication,
    LeaveCredit,
    ResignedEmployee,
    SalaryDetail,
    SystemSetting,
)
from hr.services.leave_engine import (
    build_annual_leave_summary,
    build_monthly_attendance_report,
    get_comp_off_summary,
    get_completed_service_info,
    get_employee_leave_balance,
)


def fmt_date_display(val) -> str:
    if not val:
        return "—"
    if isinstance(val, datetime):
        val = val.date()
    if isinstance(val, date):
        return f"{val.day} {val.strftime('%B %Y')}"
    return str(val)


def _num(val) -> str:
    if val is None or val == "":
        return "0"
    if isinstance(val, Decimal):
        if val == val.to_integral():
            return str(int(val))
        return f"{val:.2f}".rstrip("0").rstrip(".")
    return str(val)


def _filter_employees(params: dict, status_filter: str | None = None):
    qs = Employee.objects.filter(is_archived=False)
    if status_filter:
        qs = qs.filter(employee_status=status_filter)
    name = (params.get("employee_name") or "").strip()
    emp_id = (params.get("employee_id") or "").strip()
    dept = (params.get("department") or "").strip()
    if name:
        qs = qs.filter(full_name__icontains=name)
    if emp_id:
        qs = qs.filter(employee_id__icontains=emp_id)
    if dept:
        qs = qs.filter(department__iexact=dept)
    return qs.order_by("full_name", "employee_id")


def _apply_common_record_filters(qs, params: dict, date_field: str = "date"):
    name = (params.get("employee_name") or "").strip()
    emp_id = (params.get("employee_id") or "").strip()
    dept = (params.get("department") or "").strip()
    month = params.get("month")
    year = params.get("year")
    from_date = params.get("from_date")
    to_date = params.get("to_date")
    if name:
        qs = qs.filter(employee__full_name__icontains=name)
    if emp_id:
        qs = qs.filter(employee__employee_id__icontains=emp_id)
    if dept:
        qs = qs.filter(employee__department__iexact=dept)
    if year:
        qs = qs.filter(**{f"{date_field}__year": int(year)})
    if month:
        qs = qs.filter(**{f"{date_field}__month": int(month)})
    if from_date:
        qs = qs.filter(**{f"{date_field}__gte": from_date})
    if to_date:
        qs = qs.filter(**{f"{date_field}__lte": to_date})
    return qs


REPORT_CATALOG = [
    ("daily_attendance", "Daily Attendance Report", False),
    ("date_wise_leave", "Date-wise Leave Report", False),
    ("monthly_attendance", "Monthly Attendance Report", False),
    ("annual_attendance", "Annual Attendance Report", False),
    ("employee_master", "Employee Master Report", False),
    ("individual_leave", "Individual Employee Leave Report", False),
    ("cl_balance", "CL Balance Report", False),
    ("employee_leave_balance", "Employee-wise Leave Balance Report", False),
    ("monthly_cl_credit", "Monthly CL Credit Report", False),
    ("annual_cl_credit", "Annual CL Credit Report", False),
    ("overall_leave_history", "Overall Leave History Report", False),
    ("comp_off", "Comp Off Report", False),
    ("lop", "LOP Report", False),
    ("active_employees", "Active Employee Report", False),
    ("resigned_employees", "Resigned Employee Report", False),
    ("salary", "Salary Report (Admin Only)", True),
    ("pending_documents", "Pending Documents Report", False),
]


def generate_report_dataset(report_key: str, params: dict, is_admin: bool = False) -> tuple[str, list[str], list[list[str]]]:
    """Return (title, headers, rows) for any of the 13 requested reports."""
    today = timezone.localdate()
    year = int(params.get("year") or today.year)
    month = int(params.get("month") or today.month)
    dept = (params.get("department") or "").strip()
    search = (params.get("employee_name") or params.get("employee_id") or "").strip()

    if report_key == "salary" and not is_admin:
        raise PermissionError("Salary Report is restricted to HR Administrators.")

    if report_key == "daily_attendance":
        qs = _apply_common_record_filters(
            DailyAttendance.objects.select_related("employee").all(), params, "date"
        ).order_by("-date", "employee__full_name")
        headers = ["Date", "Employee ID", "Employee Name", "Department", "Status", "Leave Type", "Day Mode", "Remarks"]
        rows = [
            [
                fmt_date_display(r.date),
                r.employee.employee_id,
                r.employee.full_name,
                r.employee.department or "—",
                r.attendance_status,
                r.leave_type or "—",
                r.day_mode,
                r.remarks or "",
            ]
            for r in qs
        ]
        return "Daily Attendance Report", headers, rows

    if report_key in ("date_wise_leave", "individual_leave"):
        qs = _apply_common_record_filters(
            LeaveApplication.objects.select_related("employee").all(), params, "from_date"
        ).order_by("-from_date", "employee__full_name")
        headers = [
            "Employee ID", "Employee Name", "Department", "Leave Type",
            "From Date", "To Date", "Days", "Status", "Reason", "Entry Date", "Remarks"
        ]
        rows = [
            [
                r.employee.employee_id,
                r.employee.full_name,
                r.employee.department or "—",
                r.leave_type,
                fmt_date_display(r.from_date),
                fmt_date_display(r.to_date),
                _num(r.number_of_days),
                r.approval_status,
                r.reason or "",
                fmt_date_display(r.entry_date),
                r.remarks or "",
            ]
            for r in qs
        ]
        title = "Individual Employee Leave Report" if report_key == "individual_leave" else "Date-wise Leave Report"
        return title, headers, rows

    if report_key == "monthly_attendance":
        data = build_monthly_attendance_report(year, month, department=dept, search=search)
        headers = [
            "Sl. No.", "Employee ID", "Employee Name",
            "CL Credited", "CL Utilised", "CL Balance",
            "Comp Off Earned", "Comp Off Utilised", "Comp Off Balance",
            "EL Credited", "EL Utilised", "EL Balance",
            "PL Taken", "RH Taken", "LOP Days", "Total Leave Days", "Remarks"
        ]
        rows = [
            [
                str(r["sl_no"]),
                r["employee_id"],
                r["employee_name"],
                _num(r["cl_credited"]),
                _num(r["cl_utilised"]),
                _num(r["cl_balance"]),
                _num(r["comp_off_earned"]),
                _num(r["comp_off_utilised"]),
                _num(r["comp_off_balance"]),
                _num(r["el_credited"]),
                _num(r["el_utilised"]),
                _num(r["el_balance"]),
                _num(r["pl_taken"]),
                _num(r["rh_taken"]),
                _num(r["lop_days"]),
                _num(r["total_leave_days"]),
                r["remarks"],
            ]
            for r in data
        ]
        month_name = date(year, month, 1).strftime("%B %Y")
        return f"Monthly Attendance Report - {month_name}", headers, rows

    if report_key == "annual_attendance":
        data = build_annual_leave_summary(year, department=dept, search=search)
        headers = [
            "Employee ID", "Employee Name", "Department",
            "Total CL Credited", "Total CL Utilised", "CL Balance",
            "Total EL Credited", "Total EL Utilised", "EL Balance",
            "Total Comp Off Earned", "Total Comp Off Utilised", "Comp Off Balance",
            "Total PL", "Total RH", "Total LOP", "Overall Leave Days Taken"
        ]
        rows = [
            [
                r["employee_id"],
                r["employee_name"],
                r["department"] or "—",
                _num(r["total_cl_credited"]),
                _num(r["total_cl_utilised"]),
                _num(r["cl_balance"]),
                _num(r["total_el_credited"]),
                _num(r["total_el_utilised"]),
                _num(r["el_balance"]),
                _num(r["total_comp_off_earned"]),
                _num(r["total_comp_off_utilised"]),
                _num(r["comp_off_balance"]),
                _num(r["total_pl"]),
                _num(r["total_rh"]),
                _num(r["total_lop"]),
                _num(r["overall_leave_days"]),
            ]
            for r in data
        ]
        return f"Annual Leave & Attendance Summary - {year}", headers, rows

    if report_key in ("employee_master", "active_employees"):
        status_f = "Active" if report_key == "active_employees" else None
        emps = _filter_employees(params, status_filter=status_f)
        headers = [
            "Employee ID", "Faculty ID", "Full Name", "Department", "Designation",
            "Date of Joining", "Date of Birth", "Gender", "Employment Type",
            "Location", "Status", "Mobile", "Torii Email", "College Email"
        ]
        if is_admin and report_key == "employee_master":
            headers.extend(["PAN", "Aadhaar", "PF/NPS", "Bank Name", "IFSC"])
        rows = []
        for e in emps:
            row = [
                e.employee_id,
                e.faculty_id or "—",
                e.full_name,
                e.department or "—",
                e.designation or "—",
                fmt_date_display(e.date_of_joining),
                fmt_date_display(e.date_of_birth),
                e.gender or "—",
                e.employment_type or "—",
                e.working_location or "—",
                e.employee_status,
                e.mobile_number or "—",
                e.torii_email or "—",
                e.college_email or "—",
            ]
            if is_admin and report_key == "employee_master":
                row.extend([
                    e.pan_number or "—",
                    e.aadhaar_number or "—",
                    e.pf_nps_number or "—",
                    e.bank_name or "—",
                    e.ifsc_code or "—",
                ])
            rows.append(row)
        title = "Active Employee Report" if report_key == "active_employees" else "Employee Master Report"
        return title, headers, rows

    if report_key == "cl_balance":
        emps = _filter_employees(params)
        headers = ["Employee ID", "Employee Name", "Department", "Status", "CL Opening", "CL Credited", "CL Available", "CL Utilised", "CL Balance"]
        rows = []
        for e in emps:
            bal = get_employee_leave_balance(e, "CL", year)
            rows.append([
                e.employee_id,
                e.full_name,
                e.department or "—",
                e.employee_status,
                _num(bal["opening"]),
                _num(bal["credited"]),
                _num(bal["available"]),
                _num(bal["utilised"]),
                _num(bal["balance"]),
            ])
        return f"CL Balance Report - {year}", headers, rows

    if report_key == "employee_leave_balance":
        sys_settings = SystemSetting.get_solo()
        emps = _filter_employees(params)
        headers = [
            "Employee ID", "Employee Name", "Department", "Date of Joining",
            "Completed Service", "Leave Eligibility", "Credit Method",
            "CL Opening", "CL Credited", "CL Utilised", "CL Balance",
            "EL Balance", "Comp Off Balance", "LOP Days", "Next CL Credit Date",
        ]
        rows = []
        for e in emps:
            svc = get_completed_service_info(e.date_of_joining, today, sys_settings.cl_first_month_rule)
            cl = get_employee_leave_balance(e, "CL", year)
            el = get_employee_leave_balance(e, "EL", year)
            co = get_employee_leave_balance(e, "Comp Off", year)
            lop_total = (
                LOPRecord.objects.filter(employee=e, year=year).aggregate(total=Sum("days"))["total"]
                or Decimal("0.00")
            )
            rows.append([
                e.employee_id,
                e.full_name,
                e.department or "—",
                fmt_date_display(e.date_of_joining),
                svc["duration_label"],
                svc["eligibility_label"],
                svc["credit_method"],
                _num(cl["opening"]),
                _num(cl["credited"]),
                _num(cl["utilised"]),
                _num(cl["balance"]),
                _num(el["balance"]),
                _num(co["balance"]),
                _num(lop_total),
                fmt_date_display(svc["next_cl_credit_date"]),
            ])
        return f"Employee-wise Leave Balance Report - {year}", headers, rows

    if report_key == "monthly_cl_credit":
        sys_settings = SystemSetting.get_solo()
        qs = LeaveCredit.objects.select_related("employee").filter(leave_type="CL", year=year)
        if params.get("month"):
            qs = qs.filter(month=int(params.get("month")))
        name = (params.get("employee_name") or "").strip()
        emp_id = (params.get("employee_id") or "").strip()
        dept = (params.get("department") or "").strip()
        if name:
            qs = qs.filter(employee__full_name__icontains=name)
        if emp_id:
            qs = qs.filter(employee__employee_id__icontains=emp_id)
        if dept:
            qs = qs.filter(employee__department__iexact=dept)
        qs = qs.order_by("month", "credit_date", "employee__full_name")
        headers = [
            "Credit Date", "Month / Year", "Employee ID", "Employee Name",
            "Department", "Service Duration", "Credit Method", "CL Credited", "Source", "Remarks",
        ]
        rows = []
        for c_rec in qs:
            svc = get_completed_service_info(c_rec.employee.date_of_joining, c_rec.credit_date, sys_settings.cl_first_month_rule)
            rows.append([
                fmt_date_display(c_rec.credit_date),
                f"{date(c_rec.year, c_rec.month, 1).strftime('%B')} {c_rec.year}",
                c_rec.employee.employee_id,
                c_rec.employee.full_name,
                c_rec.employee.department or "—",
                svc["duration_label"],
                svc["credit_method"],
                _num(c_rec.credits),
                c_rec.source,
                c_rec.remarks or "",
            ])
        return f"Monthly CL Credit Report - {year}", headers, rows

    if report_key == "annual_cl_credit":
        sys_settings = SystemSetting.get_solo()
        emps = _filter_employees(params)
        headers = [
            "Employee ID", "Employee Name", "Department", "Date of Joining",
            "Completed Service", "Credit Method", "1st Anniversary Date",
            "Next CL Credit Date", "CL Opening", "CL Credited", "CL Utilised", "CL Balance",
        ]
        rows = []
        for e in emps:
            svc = get_completed_service_info(e.date_of_joining, today, sys_settings.cl_first_month_rule)
            cl = get_employee_leave_balance(e, "CL", year)
            rows.append([
                e.employee_id,
                e.full_name,
                e.department or "—",
                fmt_date_display(e.date_of_joining),
                svc["duration_label"],
                svc["credit_method"],
                fmt_date_display(svc["first_anniversary"]),
                fmt_date_display(svc["next_cl_credit_date"]),
                _num(cl["opening"]),
                _num(cl["credited"]),
                _num(cl["utilised"]),
                _num(cl["balance"]),
            ])
        return f"Annual CL Credit Report - {year}", headers, rows

    if report_key == "overall_leave_history":
        headers = [
            "Date", "Record Type", "Employee ID", "Employee Name", "Department",
            "Leave Type", "Days (+Credit / -Used)", "Status / Source", "Reason / Remarks",
        ]
        combined = []
        cr_qs = LeaveCredit.objects.select_related("employee").filter(year=year)
        ap_qs = LeaveApplication.objects.select_related("employee").filter(from_date__year=year)
        lp_qs = LOPRecord.objects.select_related("employee").filter(year=year)

        name = (params.get("employee_name") or "").strip()
        emp_id = (params.get("employee_id") or "").strip()
        dept = (params.get("department") or "").strip()
        if name:
            cr_qs = cr_qs.filter(employee__full_name__icontains=name)
            ap_qs = ap_qs.filter(employee__full_name__icontains=name)
            lp_qs = lp_qs.filter(employee__full_name__icontains=name)
        if emp_id:
            cr_qs = cr_qs.filter(employee__employee_id__icontains=emp_id)
            ap_qs = ap_qs.filter(employee__employee_id__icontains=emp_id)
            lp_qs = lp_qs.filter(employee__employee_id__icontains=emp_id)
        if dept:
            cr_qs = cr_qs.filter(employee__department__iexact=dept)
            ap_qs = ap_qs.filter(employee__department__iexact=dept)
            lp_qs = lp_qs.filter(employee__department__iexact=dept)

        for c_rec in cr_qs:
            combined.append((
                c_rec.credit_date,
                [
                    fmt_date_display(c_rec.credit_date), "Credit",
                    c_rec.employee.employee_id, c_rec.employee.full_name,
                    c_rec.employee.department or "—", c_rec.leave_type,
                    f"+{_num(c_rec.credits)}", c_rec.source, c_rec.remarks or "",
                ],
            ))
        for a_rec in ap_qs:
            combined.append((
                a_rec.from_date,
                [
                    fmt_date_display(a_rec.from_date), "Leave Entry",
                    a_rec.employee.employee_id, a_rec.employee.full_name,
                    a_rec.employee.department or "—", a_rec.leave_type,
                    f"-{_num(a_rec.number_of_days)}", a_rec.approval_status,
                    (a_rec.reason or a_rec.remarks or ""),
                ],
            ))
        for l_rec in lp_qs:
            combined.append((
                l_rec.date,
                [
                    fmt_date_display(l_rec.date), "LOP",
                    l_rec.employee.employee_id, l_rec.employee.full_name,
                    l_rec.employee.department or "—", "LOP",
                    f"-{_num(l_rec.days)}", l_rec.source,
                    (l_rec.reason or l_rec.remarks or ""),
                ],
            ))
        combined.sort(key=lambda item: item[0], reverse=True)
        return f"Overall Leave History - {year}", headers, [item[1] for item in combined]

    if report_key == "comp_off":
        qs = _apply_common_record_filters(
            CompOffRecord.objects.select_related("employee").all(), params, "worked_date"
        ).order_by("employee__full_name", "-worked_date")
        headers = [
            "Employee ID", "Employee Name", "Worked Date", "Worked Day",
            "Comp Off Earned", "Availed Date", "Utilised", "Expiry Date", "Row Balance", "Approval Status", "Remarks"
        ]
        rows = [
            [
                r.employee.employee_id,
                r.employee.full_name,
                fmt_date_display(r.worked_date),
                r.worked_day or "—",
                _num(r.comp_off_earned),
                fmt_date_display(r.availed_date),
                _num(r.comp_off_utilised),
                fmt_date_display(r.expiry_date),
                _num(r.row_balance),
                r.approval_status,
                r.remarks or "",
            ]
            for r in qs
        ]
        return "Comp Off Report", headers, rows

    if report_key == "lop":
        qs = _apply_common_record_filters(
            LOPRecord.objects.select_related("employee").all(), params, "date"
        ).order_by("-date", "employee__full_name")
        headers = ["Employee ID", "Employee Name", "Department", "Date", "Month", "Year", "LOP Days", "Source", "Reason", "Remarks"]
        rows = [
            [
                r.employee.employee_id,
                r.employee.full_name,
                r.employee.department or "—",
                fmt_date_display(r.date),
                date(r.year, r.month, 1).strftime("%B"),
                str(r.year),
                _num(r.days),
                r.source,
                r.reason or "",
                r.remarks or "",
            ]
            for r in qs
        ]
        return "Loss of Pay (LOP) Report", headers, rows

    if report_key == "resigned_employees":
        qs = ResignedEmployee.objects.select_related("employee").all().order_by("-last_working_date")
        name = (params.get("employee_name") or "").strip()
        emp_id = (params.get("employee_id") or "").strip()
        dept = (params.get("department") or "").strip()
        if name:
            qs = qs.filter(employee__full_name__icontains=name)
        if emp_id:
            qs = qs.filter(employee__employee_id__icontains=emp_id)
        if dept:
            qs = qs.filter(employee__department__iexact=dept)
        headers = [
            "Employee ID", "Employee Name", "Department", "Designation",
            "Date of Joining", "Resignation Date", "Last Working Date",
            "Duration", "Notice Period", "Handover", "Assets Returned",
            "Experience Letter", "Relieving Letter", "F&F Status", "Remarks"
        ]
        rows = [
            [
                r.employee.employee_id,
                r.employee.full_name,
                r.employee.department or "—",
                r.employee.designation or "—",
                fmt_date_display(r.employee.date_of_joining),
                fmt_date_display(r.resignation_date),
                fmt_date_display(r.last_working_date),
                r.total_employment_duration,
                r.notice_period_served or "—",
                r.handover_status,
                r.assets_returned,
                r.experience_letter_status,
                r.relieving_letter_status,
                r.fnf_settlement_status,
                r.remarks or "",
            ]
            for r in qs
        ]
        return "Resigned Employee Report", headers, rows

    if report_key == "salary":
        emps = _filter_employees(params)
        headers = [
            "Employee ID", "Employee Name", "Designation", "Department",
            "Monthly Salary", "Annual CTC", "Effective Date", "Monthly LOP Days", "Remarks"
        ]
        rows = []
        for e in emps:
            sal = getattr(e, "salary_detail", None)
            lop_m = (
                LOPRecord.objects.filter(employee=e, year=year, month=month).aggregate(total=Sum("days"))["total"]
                or Decimal("0.00")
            )
            rows.append([
                e.employee_id,
                e.full_name,
                e.designation or "—",
                e.department or "—",
                f"{sal.monthly_salary:,.2f}" if sal else "0.00",
                f"{sal.annual_ctc:,.2f}" if sal else "0.00",
                fmt_date_display(sal.effective_date) if sal else "—",
                _num(lop_m),
                sal.remarks if sal else "",
            ])
        return f"Restricted Salary Report ({date(year, month, 1).strftime('%B %Y')})", headers, rows

    if report_key == "pending_documents":
        qs = EmployeeDocument.objects.select_related("employee").filter(status="Pending").order_by("employee__full_name")
        name = (params.get("employee_name") or "").strip()
        emp_id = (params.get("employee_id") or "").strip()
        dept = (params.get("department") or "").strip()
        if name:
            qs = qs.filter(employee__full_name__icontains=name)
        if emp_id:
            qs = qs.filter(employee__employee_id__icontains=emp_id)
        if dept:
            qs = qs.filter(employee__department__iexact=dept)
        headers = ["Employee ID", "Employee Name", "Department", "Document Category", "Document Title", "Status", "Remarks"]
        rows = [
            [
                d.employee.employee_id,
                d.employee.full_name,
                d.employee.department or "—",
                d.category,
                d.document_title,
                d.status,
                d.remarks or "",
            ]
            for d in qs
        ]
        return "Pending Documents Report", headers, rows

    raise ValueError(f"Unknown report key: {report_key}")


def export_excel_response(title: str, headers: list[str], rows: list[list[str]], filename: str) -> HttpResponse:
    wb = Workbook()
    ws = wb.active
    ws.title = title[:31]

    navy_fill = PatternFill(start_color="0F1E36", end_color="0F1E36", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True, size=10)
    title_font = Font(color="0F1E36", bold=True, size=13)
    thin = Side(border_style="thin", color="D1D5DB")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)

    ws.cell(row=1, column=1, value=f"TORII MINDS LLP - {title}").font = title_font
    ws.cell(row=2, column=1, value=f"Generated on: {fmt_date_display(timezone.localdate())}").font = Font(italic=True, size=9, color="4B5563")

    header_row = 4
    for col_idx, h in enumerate(headers, start=1):
        cell = ws.cell(row=header_row, column=col_idx, value=h)
        cell.fill = navy_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = border

    for r_idx, row in enumerate(rows, start=header_row + 1):
        for c_idx, val in enumerate(row, start=1):
            cell = ws.cell(row=r_idx, column=c_idx, value=str(val))
            # Force text format on ID columns so leading zeros are preserved in Excel
            if c_idx <= 2 and "ID" in headers[c_idx - 1]:
                cell.number_format = "@"
            cell.border = border
            cell.alignment = Alignment(vertical="center", wrap_text=True)

    for col_idx, h in enumerate(headers, start=1):
        max_len = max([len(str(h))] + [len(str(r[col_idx - 1])) for r in rows[:200]]) if rows else len(str(h))
        ws.column_dimensions[get_column_letter(col_idx)].width = min(max(max_len + 4, 12), 40)

    ws.freeze_panes = "A5"
    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    resp = HttpResponse(
        buf.getvalue(),
        content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
    resp["Content-Disposition"] = f'attachment; filename="{filename}"'
    return resp


def export_pdf_response(title: str, headers: list[str], rows: list[list[str]], filename: str) -> HttpResponse:
    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=landscape(A4),
        leftMargin=24,
        rightMargin=24,
        topMargin=24,
        bottomMargin=24,
    )
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle("ToriiTitle", parent=styles["Heading2"], textColor=colors.HexColor("#0F1E36"), spaceAfter=4)
    sub_style = ParagraphStyle("ToriiSub", parent=styles["Normal"], fontSize=8.5, textColor=colors.HexColor("#4B5563"), spaceAfter=10)
    cell_style = ParagraphStyle("ToriiCell", parent=styles["Normal"], fontSize=7, leading=9)
    hdr_style = ParagraphStyle("ToriiHdr", parent=styles["Normal"], fontSize=7.5, leading=9, textColor=colors.white, fontName="Helvetica-Bold")

    elements = [
        Paragraph(f"TORII MINDS LLP — {title}", title_style),
        Paragraph(f"Generated on: {fmt_date_display(timezone.localdate())} | Total Records: {len(rows)}", sub_style),
    ]

    table_data = [[Paragraph(str(h), hdr_style) for h in headers]]
    for r in rows:
        table_data.append([Paragraph(str(v).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"), cell_style) for v in r])
    if not rows:
        table_data.append([Paragraph("No matching records found.", cell_style)] + [Paragraph("", cell_style)] * (len(headers) - 1))

    avail_width = landscape(A4)[0] - 48
    col_w = avail_width / max(1, len(headers))
    tbl = Table(table_data, colWidths=[col_w] * len(headers), repeatRows=1)
    tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0F1E36")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    elements.append(tbl)
    doc.build(elements)
    buf.seek(0)
    resp = HttpResponse(buf.getvalue(), content_type="application/pdf")
    resp["Content-Disposition"] = f'attachment; filename="{filename}"'
    return resp
