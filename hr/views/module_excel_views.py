from django.contrib import messages
from django.http import HttpResponseForbidden
from django.shortcuts import redirect, render
from django.urls import reverse
from django.utils import timezone
from hr.permissions import admin_required, get_user_profile, log_audit, module_access_required
from hr.services.excel_import import (
    SHEET_TYPE_CHOICES,
    TARGET_FIELD_OPTIONS,
    analyze_workbook,
    execute_staged_import,
    generate_module_template_excel,
    load_staged_meta,
)
from hr.services.monthly_statement import export_monthly_statement_excel
from hr.services.reports import export_excel_response, export_pdf_response, generate_report_dataset

MODULE_META = {
    "employees": {
        "title": "Employee Management",
        "perm_key": "employees",
        "forced_type": "employee_master",
        "report_key": "employee_master",
        "back_url": "employee_list",
    },
    "daily_attendance": {
        "title": "Daily Attendance",
        "perm_key": "attendance",
        "forced_type": "daily_attendance",
        "report_key": "daily_attendance",
        "back_url": "daily_attendance",
    },
    "leave": {
        "title": "Leave Management",
        "perm_key": "leave",
        "forced_type": "date_wise_leave",
        "report_key": "date_wise_leave",
        "back_url": "leave_management",
    },
    "comp_off": {
        "title": "Comp Off Management",
        "perm_key": "comp_off",
        "forced_type": "comp_off",
        "report_key": "comp_off",
        "back_url": "comp_off",
    },
    "lop": {
        "title": "LOP Management",
        "perm_key": "lop",
        "forced_type": "lop",
        "report_key": "lop",
        "back_url": "lop_management",
    },
    "resigned": {
        "title": "Resigned Employees",
        "perm_key": "resigned",
        "forced_type": "resigned_employees",
        "report_key": "resigned_employees",
        "back_url": "resigned_list",
    },
    "salary": {
        "title": "Salary Details",
        "perm_key": "salary_admin",
        "forced_type": "salary",
        "report_key": "salary",
        "back_url": "salary_details",
    },
    "annual_reports": {
        "title": "Annual Reports",
        "perm_key": "reports",
        "forced_type": "date_wise_leave",
        "report_key": "annual_attendance",
        "back_url": "annual_report",
    },
    "monthly_reports": {
        "title": "Monthly Reports",
        "perm_key": "reports",
        "forced_type": "monthly_summary",
        "report_key": "monthly_attendance",
        "back_url": "monthly_report",
    },
}


def _check_module_perm(request, perm_key: str) -> bool:
    profile = get_user_profile(request.user)
    if not profile:
        return False
    if perm_key == "salary_admin":
        return profile.is_admin
    return profile.has_module_access(perm_key)


def module_template_download_view(request, module_key: str):
    if not request.user.is_authenticated:
        return redirect("login")
    meta = MODULE_META.get(module_key)
    if not meta or not _check_module_perm(request, meta["perm_key"]):
        return HttpResponseForbidden("Access denied.")

    if module_key in ("monthly_statement", "monthly_reports"):
        today = timezone.localdate()
        sample = [{
            "sl_no": 1, "emp_id": "001", "staff_name": "Aarav Mehta (Sample)",
            "cl_credit": 4, "cl_utilised": 1, "cl_balance": 3, "lop_days": 0, "remarks": "",
        }]
        return export_monthly_statement_excel(sample, today.year, today.month)

    title, headers, rows = generate_module_template_excel(module_key)
    return export_excel_response(title, headers, rows, f"torii_{module_key}_template.xlsx")


def module_records_export_view(request, module_key: str):
    if not request.user.is_authenticated:
        return redirect("login")
    meta = MODULE_META.get(module_key)
    if not meta or not _check_module_perm(request, meta["perm_key"]):
        return HttpResponseForbidden("Access denied.")

    profile = get_user_profile(request.user)
    is_admin = bool(profile and profile.is_admin)
    fmt = request.GET.get("fmt", "excel")
    params = {
        "year": request.GET.get("year") or str(timezone.localdate().year),
        "month": request.GET.get("month") or "",
        "department": request.GET.get("department") or "",
        "employee_name": request.GET.get("q") or request.GET.get("employee") or "",
        "employee_id": request.GET.get("employee_id") or "",
    }
    title, headers, rows = generate_report_dataset(meta["report_key"], params, is_admin=is_admin)
    log_audit(request.user, "EXPORT", meta["title"], module_key, f"Exported {meta['title']} ({fmt.upper()})")
    if fmt == "pdf":
        return export_pdf_response(title, headers, rows, f"torii_{module_key}.pdf")
    return export_excel_response(title, headers, rows, f"torii_{module_key}.xlsx")


@admin_required
def module_excel_upload_view(request, module_key: str):
    meta = MODULE_META.get(module_key)
    if not meta:
        messages.error(request, "Unknown module.")
        return redirect("dashboard")

    today = timezone.localdate()
    staged_meta = None
    import_result = None

    if request.method == "POST":
        step = request.POST.get("step", "analyze")
        if step == "analyze":
            uploaded = request.FILES.get("excel_file")
            default_year = int(request.POST.get("default_year") or today.year)
            if not uploaded:
                messages.error(request, "Please select or drop an Excel file (.xlsx or .xls).")
            elif not (uploaded.name.lower().endswith(".xlsx") or uploaded.name.lower().endswith(".xls")):
                messages.error(request, "Only .xlsx and .xls Excel files are supported.")
            else:
                try:
                    staged_meta = analyze_workbook(
                        uploaded,
                        default_year=default_year,
                        forced_sheet_type=meta["forced_type"],
                    )
                    messages.info(request, "File analyzed! Review column mappings, duplicates, and warnings below before confirming import.")
                except Exception as exc:
                    messages.error(request, f"Could not inspect Excel file: {exc}")

        elif step == "commit":
            token = (request.POST.get("token") or "").strip()
            staged = load_staged_meta(token)
            if not staged:
                messages.error(request, "Import preview expired. Please upload the file again.")
            else:
                allow_overwrite = request.POST.get("allow_overwrite") == "1"
                create_unmatched = request.POST.get("create_unmatched") == "1"
                sheet_configs = {}
                for idx, s in enumerate(staged["sheets"]):
                    sname = s["sheet_name"]
                    stype = request.POST.get(f"sheet_type_{idx}", s["detected_type"])
                    col_map = {}
                    for c_idx in range(len(s["headers"])):
                        col_map[str(c_idx)] = request.POST.get(f"col_map_{idx}_{c_idx}", s["mapping"].get(str(c_idx), ""))
                    sheet_configs[sname] = {"type": stype, "mapping": col_map}

                try:
                    import_result = execute_staged_import(
                        token=token,
                        sheet_configs=sheet_configs,
                        allow_overwrite=allow_overwrite,
                        create_unmatched_employees=create_unmatched,
                        actor=request.user,
                    )
                    log_audit(
                        request.user,
                        "IMPORT",
                        meta["title"],
                        staged["original_filename"],
                        f"Imported '{staged['original_filename']}' into {meta['title']}",
                    )
                    messages.success(
                        request,
                        f"Upload complete for {meta['title']}! Added/updated records are now saved in the local database.",
                    )
                except Exception as exc:
                    messages.error(request, f"Import failed safely: {exc}")
                    staged_meta = staged

    return render(
        request,
        "hr/import_export/module_upload.html",
        {
            "module_key": module_key,
            "module_meta": meta,
            "back_href": reverse(meta["back_url"]),
            "staged_meta": staged_meta,
            "import_result": import_result,
            "sheet_type_choices": SHEET_TYPE_CHOICES,
            "target_field_options": TARGET_FIELD_OPTIONS,
            "default_year": today.year,
        },
    )
