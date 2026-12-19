import json
from datetime import date
from decimal import Decimal
from django.contrib import messages
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from hr.models import MonthlyHRStatement
from hr.permissions import admin_required, get_user_profile, log_audit, module_access_required
from hr.services.leave_engine import sync_automatic_cl_credits
from hr.services.recycle_bin import get_module_recycle_items, soft_delete_monthly_statement
from hr.services.monthly_statement import (
    DEFAULT_CAMPUS_HEADING,
    DEFAULT_DEPT_HEADING,
    export_monthly_statement_excel,
    export_monthly_statement_pdf,
    generate_statement_rows_from_db,
    parse_monthly_statement_excel,
    save_monthly_statement,
)


@module_access_required("reports")
def monthly_hr_statement_view(request):
    sync_automatic_cl_credits()
    profile = get_user_profile(request.user)
    is_admin = bool(profile and profile.is_admin)
    today = timezone.localdate()

    year = int(request.GET.get("year") or request.POST.get("year") or today.year)
    month = int(request.GET.get("month") or request.POST.get("month") or today.month)
    month_name_upper = date(year, month, 1).strftime("%B").upper()

    saved_stmt = MonthlyHRStatement.objects.filter(year=year, month=month).prefetch_related("rows").first()

    preview_rows = None
    campus_heading = saved_stmt.campus_heading if saved_stmt else DEFAULT_CAMPUS_HEADING
    dept_heading = saved_stmt.department_heading if saved_stmt else DEFAULT_DEPT_HEADING
    source_label = saved_stmt.source if saved_stmt else "Live Preview (Not Yet Saved)"
    upload_warnings = []
    needs_overwrite_confirm = False
    edit_mode = request.GET.get("edit") == "1"

    if request.method == "POST":
        if not is_admin:
            messages.error(request, "Only HR Administrators can upload, edit, or save Monthly HR Statements.")
            return redirect(f"{request.path}?year={year}&month={month}")

        action = request.POST.get("action")

        if action == "generate":
            preview_rows = generate_statement_rows_from_db(year, month)
            source_label = "Generated Preview (Unsaved)"
            edit_mode = True
            messages.info(
                request,
                f"Generated statement from existing attendance & leave records for {month_name_upper} {year}. Review and click Save Report.",
            )

        elif action == "upload_excel":
            uploaded = request.FILES.get("statement_file")
            if not uploaded:
                messages.error(request, "Please select an Excel (.xlsx or .xls) file to upload.")
            elif not (uploaded.name.lower().endswith(".xlsx") or uploaded.name.lower().endswith(".xls")):
                messages.error(request, "Unsupported file format. Please upload a .xlsx or .xls Excel file.")
            else:
                try:
                    parsed = parse_monthly_statement_excel(uploaded, year, month)
                    preview_rows = parsed["rows"]
                    campus_heading = parsed["campus_heading"]
                    dept_heading = parsed["department_heading"]
                    upload_warnings = parsed["warnings"]
                    source_label = "Uploaded Preview (Unsaved)"
                    edit_mode = True
                    if saved_stmt:
                        needs_overwrite_confirm = True
                    messages.success(
                        request,
                        f"Read {len(preview_rows)} row(s) from '{uploaded.name}'. Review discrepancies below and click Save Report.",
                    )
                except Exception as exc:
                    messages.error(request, f"Could not read uploaded Excel file: {exc}")

        elif action == "save_statement":
            confirm_overwrite = request.POST.get("confirm_overwrite") == "1"
            if saved_stmt and not confirm_overwrite:
                needs_overwrite_confirm = True
                edit_mode = True
                messages.warning(
                    request,
                    f"A saved statement already exists for {month_name_upper} {year}. Tick 'Confirm overwrite existing saved statement' and click Save Report.",
                )
                # Rebuild preview_rows from posted form so edits aren't lost
                preview_rows = _extract_posted_rows(request)
                campus_heading = request.POST.get("campus_heading", DEFAULT_CAMPUS_HEADING)
                dept_heading = request.POST.get("department_heading", DEFAULT_DEPT_HEADING)
                source_label = request.POST.get("source_label", "Edited")
            else:
                posted_rows = _extract_posted_rows(request)
                campus_heading = (request.POST.get("campus_heading") or DEFAULT_CAMPUS_HEADING).strip()
                dept_heading = (request.POST.get("department_heading") or DEFAULT_DEPT_HEADING).strip()
                src_raw = request.POST.get("source_label") or "Edited"
                src = "Uploaded" if "Uploaded" in src_raw else ("Generated" if "Generated" in src_raw else "Edited")
                is_final = request.POST.get("is_finalized") == "1"
                saved_stmt = save_monthly_statement(
                    year=year,
                    month=month,
                    rows_data=posted_rows,
                    source=src,
                    campus_heading=campus_heading,
                    department_heading=dept_heading,
                    is_finalized=is_final,
                    actor=request.user,
                )
                log_audit(
                    request.user,
                    "UPDATE",
                    "MonthlyHRStatement",
                    f"{year}-{month:02d}",
                    f"Saved Monthly HR Statement for {month_name_upper} {year} ({len(posted_rows)} rows, source={src})",
                )
                messages.success(request, f"Monthly HR Statement for {month_name_upper} {year} saved permanently.")
                return redirect(f"{request.path}?year={year}&month={month}")

    if preview_rows is not None:
        display_rows = preview_rows
    elif saved_stmt:
        display_rows = [
            {
                "sl_no": r.sl_no,
                "employee_pk": r.employee_id,
                "emp_id": r.emp_id,
                "staff_name": r.staff_name,
                "department_group": r.department_group,
                "cl_credit": r.cl_credit,
                "cl_utilised": r.cl_utilised,
                "cl_balance": r.cl_balance,
                "lop_days": r.lop_days,
                "remarks": r.remarks,
                "discrepancy_note": r.discrepancy_note,
            }
            for r in saved_stmt.rows.all()
        ]
    else:
        display_rows = generate_statement_rows_from_db(year, month)

    export_fmt = request.GET.get("export")
    if export_fmt == "excel":
        log_audit(request.user, "EXPORT", "MonthlyHRStatement", f"{year}-{month:02d}", f"Downloaded Monthly HR Statement Excel ({month_name_upper} {year})")
        return export_monthly_statement_excel(display_rows, year, month, campus_heading, dept_heading)
    if export_fmt == "pdf":
        log_audit(request.user, "EXPORT", "MonthlyHRStatement", f"{year}-{month:02d}", f"Downloaded Monthly HR Statement PDF ({month_name_upper} {year})")
        return export_monthly_statement_pdf(display_rows, year, month, campus_heading, dept_heading)

    months = [(m, date(2026, m, 1).strftime("%B")) for m in range(1, 13)]
    years = list(range(today.year - 4, today.year + 2))
    saved_history = MonthlyHRStatement.objects.all()[:24]

    return render(
        request,
        "hr/reports/monthly_statement.html",
        {
            "selected_year": year,
            "selected_month": month,
            "month_name_upper": month_name_upper,
            "months": months,
            "years": years,
            "saved_stmt": saved_stmt,
            "campus_heading": campus_heading,
            "dept_heading": dept_heading,
            "source_label": source_label,
            "display_rows": display_rows,
            "upload_warnings": upload_warnings,
            "edit_mode": edit_mode,
            "needs_overwrite_confirm": needs_overwrite_confirm or bool(saved_stmt),
            "saved_history": saved_history,
            "module_deleted": get_module_recycle_items("monthly_hr_statement"),
        },
    )


@admin_required
def monthly_hr_statement_delete_view(request, stmt_id: int):
    stmt = get_object_or_404(MonthlyHRStatement, pk=stmt_id)
    yr, mo = stmt.year, stmt.month
    if request.method == "POST":
        soft_delete_monthly_statement(stmt, actor=request.user)
        messages.success(request, f"Monthly HR Statement for {mo}/{yr} moved to Recycle Bin.")
    return redirect(f"/reports/monthly/statement/?year={yr}&month={mo}")


def _extract_posted_rows(request) -> list[dict]:
    count = int(request.POST.get("row_count") or 0)
    rows = []
    for i in range(count):
        staff_name = (request.POST.get(f"staff_name_{i}") or "").strip()
        if not staff_name:
            continue
        cred = Decimal(str(request.POST.get(f"cl_credit_{i}") or "0"))
        util = Decimal(str(request.POST.get(f"cl_utilised_{i}") or "0"))
        bal_raw = request.POST.get(f"cl_balance_{i}")
        bal = Decimal(str(bal_raw)) if bal_raw not in (None, "") else (cred - util)
        rows.append(
            {
                "sl_no": int(request.POST.get(f"sl_no_{i}") or (i + 1)),
                "employee_pk": request.POST.get(f"employee_pk_{i}") or None,
                "emp_id": (request.POST.get(f"emp_id_{i}") or "").strip(),
                "staff_name": staff_name,
                "cl_credit": cred,
                "cl_utilised": util,
                "cl_balance": bal,
                "lop_days": Decimal(str(request.POST.get(f"lop_days_{i}") or "0")),
                "remarks": (request.POST.get(f"remarks_{i}") or "").strip(),
                "discrepancy_note": (request.POST.get(f"discrepancy_note_{i}") or "").strip(),
            }
        )
    return rows
