from datetime import date
from django.contrib import messages
from django.shortcuts import redirect, render
from django.utils import timezone
from hr.models import Employee
from hr.permissions import get_user_profile, log_audit, module_access_required
from hr.services.leave_engine import build_annual_leave_summary, build_monthly_attendance_report, sync_automatic_cl_credits
from hr.services.recycle_bin import get_module_recycle_items
from hr.services.reports import (
    REPORT_CATALOG,
    export_excel_response,
    export_pdf_response,
    generate_report_dataset,
)


@module_access_required("reports")
def monthly_report_view(request):
    sync_automatic_cl_credits()
    today = timezone.localdate()
    year = int(request.GET.get("year") or today.year)
    month = int(request.GET.get("month") or today.month)
    dept = (request.GET.get("department") or "").strip()
    search = (request.GET.get("q") or "").strip()

    rows = build_monthly_attendance_report(year, month, department=dept, search=search)
    export_fmt = request.GET.get("export")
    if export_fmt in ("excel", "pdf"):
        profile = get_user_profile(request.user)
        title, headers, exp_rows = generate_report_dataset(
            "monthly_attendance",
            {"year": year, "month": month, "department": dept, "employee_name": search},
            is_admin=bool(profile and profile.is_admin),
        )
        log_audit(request.user, "EXPORT", "MonthlyReport", f"{year}-{month:02d}", f"Exported Monthly Report ({export_fmt.upper()})")
        if export_fmt == "excel":
            return export_excel_response(title, headers, exp_rows, f"torii_monthly_{year}_{month:02d}.xlsx")
        return export_pdf_response(title, headers, exp_rows, f"torii_monthly_{year}_{month:02d}.pdf")

    departments = Employee.objects.exclude(department="").values_list("department", flat=True).distinct().order_by("department")
    months = [(m, date(2026, m, 1).strftime("%B")) for m in range(1, 13)]
    years = list(range(today.year - 3, today.year + 2))

    return render(
        request,
        "hr/reports/monthly.html",
        {
            "rows": rows,
            "selected_year": year,
            "selected_month": month,
            "selected_month_name": date(year, month, 1).strftime("%B"),
            "months": months,
            "years": years,
            "departments": departments,
            "selected_dept": dept,
            "search_query": search,
            "module_deleted": get_module_recycle_items("annual_reports"),
        },
    )


@module_access_required("reports")
def annual_report_view(request):
    sync_automatic_cl_credits()
    today = timezone.localdate()
    year = int(request.GET.get("year") or today.year)
    dept = (request.GET.get("department") or "").strip()
    search = (request.GET.get("q") or "").strip()

    rows = build_annual_leave_summary(year, department=dept, search=search)
    export_fmt = request.GET.get("export")
    if export_fmt in ("excel", "pdf"):
        profile = get_user_profile(request.user)
        title, headers, exp_rows = generate_report_dataset(
            "annual_attendance",
            {"year": year, "department": dept, "employee_name": search},
            is_admin=bool(profile and profile.is_admin),
        )
        log_audit(request.user, "EXPORT", "AnnualReport", str(year), f"Exported Annual Summary ({export_fmt.upper()})")
        if export_fmt == "excel":
            return export_excel_response(title, headers, exp_rows, f"torii_annual_{year}.xlsx")
        return export_pdf_response(title, headers, exp_rows, f"torii_annual_{year}.pdf")

    departments = Employee.objects.exclude(department="").values_list("department", flat=True).distinct().order_by("department")
    years = list(range(today.year - 4, today.year + 2))
    return render(
        request,
        "hr/reports/annual.html",
        {
            "rows": rows,
            "selected_year": year,
            "years": years,
            "departments": departments,
            "selected_dept": dept,
            "search_query": search,
            "module_deleted": get_module_recycle_items("annual_reports"),
        },
    )


@module_access_required("reports")
def reports_hub_view(request):
    sync_automatic_cl_credits()
    profile = get_user_profile(request.user)
    is_admin = bool(profile and profile.is_admin)
    today = timezone.localdate()

    report_key = request.GET.get("report") or "daily_attendance"
    params = {
        "employee_name": request.GET.get("employee_name", ""),
        "employee_id": request.GET.get("employee_id", ""),
        "department": request.GET.get("department", ""),
        "month": request.GET.get("month", ""),
        "year": request.GET.get("year") or str(today.year),
        "from_date": request.GET.get("from_date", ""),
        "to_date": request.GET.get("to_date", ""),
    }

    catalog = [item for item in REPORT_CATALOG if (is_admin or not item[2])]

    try:
        title, headers, rows = generate_report_dataset(report_key, params, is_admin=is_admin)
    except PermissionError as exc:
        messages.error(request, str(exc))
        return redirect("reports_hub")
    except ValueError:
        report_key = "daily_attendance"
        title, headers, rows = generate_report_dataset(report_key, params, is_admin=is_admin)

    export_fmt = request.GET.get("export")
    if export_fmt in ("excel", "pdf"):
        log_audit(request.user, "EXPORT", "Report", report_key, f"Downloaded {title} ({export_fmt.upper()})")
        if export_fmt == "excel":
            return export_excel_response(title, headers, rows, f"torii_{report_key}.xlsx")
        return export_pdf_response(title, headers, rows, f"torii_{report_key}.pdf")

    departments = Employee.objects.exclude(department="").values_list("department", flat=True).distinct().order_by("department")
    months = [(m, date(2026, m, 1).strftime("%B")) for m in range(1, 13)]
    years = list(range(today.year - 4, today.year + 2))

    return render(
        request,
        "hr/reports/hub.html",
        {
            "catalog": catalog,
            "selected_report": report_key,
            "report_title": title,
            "headers": headers,
            "rows": rows[:300],
            "total_rows": len(rows),
            "params": params,
            "departments": departments,
            "months": months,
            "years": years,
        },
    )
