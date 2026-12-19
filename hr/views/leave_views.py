from datetime import date, datetime
from decimal import Decimal
from django.contrib import messages
from django.db import transaction
from django.db.models import Sum
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from hr.forms import (
    CompOffRecordForm,
    LOPRecordForm,
    LeaveApplicationForm,
    LeaveCreditForm,
    LeaveOpeningBalanceForm,
    LeavePolicyCreateForm,
    LeavePolicyForm,
)
from hr.models import (
    AuditLog,
    CompOffRecord,
    Employee,
    LOPRecord,
    LeaveApplication,
    LeaveCredit,
    LeaveOpeningBalance,
    LeavePolicy,
    SystemSetting,
)
from hr.permissions import admin_required, get_user_profile, log_audit, module_access_required
from hr.services.leave_engine import (
    apply_year_end_carry_forward,
    check_leave_shortfall,
    get_comp_off_summary,
    get_completed_service_info,
    get_employee_leave_balance,
    get_employee_monthly_ledger,
    preview_automatic_cl_credits,
    sync_automatic_cl_credits,
    sync_leave_application_lop_side_effects,
)
from hr.services.monthly_statement import refresh_saved_monthly_statement_if_any
from hr.services.policy_defaults import ensure_default_leave_policies
from hr.services.recycle_bin import (
    get_module_recycle_items,
    soft_delete_comp_off,
    soft_delete_employee_year_leave,
    soft_delete_leave_application,
    soft_delete_leave_credit,
    soft_delete_leave_policy,
    soft_delete_lop,
)
from hr.services.reports import export_excel_response, export_pdf_response, generate_report_dataset


def _handle_cl_automation_post(request, sys_settings: SystemSetting, today: date) -> bool:
    """Handle confirm/activate, pause, and manual sync actions for the Automatic CL Policy."""
    action = request.POST.get("action")
    if action == "confirm_activate_cl_policy":
        rule = (request.POST.get("cl_first_month_rule") or "after_first_month").strip()
        if rule not in ("joining_month", "after_first_month"):
            rule = "after_first_month"
        unused_rule = (request.POST.get("cl_unused_rule") or "carry_forward").strip()
        eff_str = (request.POST.get("cl_auto_effective_from") or "").strip()
        try:
            eff_date = datetime.strptime(eff_str, "%Y-%m-%d").date() if eff_str else today
        except ValueError:
            eff_date = today

        try:
            max_cf = Decimal(str(request.POST.get("cl_max_carry_forward") or "0"))
        except Exception:
            max_cf = Decimal("0.00")
        exp_raw = (request.POST.get("cl_expiry_days") or "").strip()
        exp_days = int(exp_raw) if exp_raw.isdigit() else None

        with transaction.atomic():
            sys_settings.cl_first_month_rule = rule
            sys_settings.cl_auto_effective_from = eff_date
            sys_settings.cl_auto_credit_enabled = True
            sys_settings.cl_settings_confirmed_at = timezone.now()
            sys_settings.cl_settings_confirmed_by = request.user
            sys_settings.save()

            cl_pol = LeavePolicy.objects.filter(code="CL").first()
            if cl_pol:
                cl_pol.allow_carry_forward = unused_rule == "carry_forward"
                cl_pol.max_carry_forward = max(Decimal("0.00"), max_cf)
                cl_pol.expiry_days = exp_days
                cl_pol.save()

        log_audit(
            request.user,
            "UPDATE",
            "SystemSetting",
            sys_settings.id,
            f"Confirmed & activated Auto CL Policy (1st month={rule}, unused={unused_rule}, effective={eff_date.isoformat()})",
        )
        res = sync_automatic_cl_credits(as_of_date=today, actor=request.user)
        messages.success(
            request,
            f"Automatic CL Policy confirmed & activated. Credited {res['created']} new entry(s) (skipped {res['skipped']} existing/covered).",
        )
        return True

    if action == "pause_auto_cl_policy":
        sys_settings.cl_auto_credit_enabled = False
        sys_settings.save(update_fields=["cl_auto_credit_enabled", "updated_at"])
        log_audit(
            request.user,
            "UPDATE",
            "SystemSetting",
            sys_settings.id,
            "Paused Automatic CL Policy (existing balances preserved)",
        )
        messages.info(request, "Automatic CL crediting paused. Existing leave credits and balances remain unchanged.")
        return True

    if action == "sync_cl_now":
        if not sys_settings.cl_auto_credit_enabled:
            messages.warning(
                request,
                "Please confirm and activate your first-year monthly & unused CL settings before running automatic credits.",
            )
            return True
        res = sync_automatic_cl_credits(as_of_date=today, actor=request.user)
        messages.success(
            request,
            f"CL credit sync complete: {res['created']} new credit(s) applied, {res['skipped']} existing/duplicate(s) skipped.",
        )
        return True

    return False


@module_access_required("leave")
def leave_management_view(request):
    ensure_default_leave_policies()
    sys_settings = SystemSetting.get_solo()
    profile = get_user_profile(request.user)
    is_admin = bool(profile and profile.is_admin)
    today = timezone.localdate()

    # Run idempotent automatic CL credit sync ONLY if HR confirmed & activated it
    if sys_settings.cl_auto_credit_enabled:
        sync_automatic_cl_credits(as_of_date=today)

    year = int(request.GET.get("year") or today.year)
    month_raw = (request.GET.get("month") or "").strip()
    selected_month = int(month_raw) if month_raw.isdigit() and 1 <= int(month_raw) <= 12 else None
    emp_filter = (request.GET.get("employee") or "").strip()
    type_filter = (request.GET.get("leave_type") or "").strip()
    method_filter = (request.GET.get("credit_method") or "").strip()
    balance_filter = (request.GET.get("balance_status") or "").strip()
    preselect_emp = request.GET.get("emp")

    init_app = {"entry_date": today, "from_date": today, "to_date": today, "number_of_days": Decimal("1.00")}
    init_cred = {"year": year, "month": today.month, "credit_date": today}
    init_open = {"year": year}
    if preselect_emp and preselect_emp.isdigit():
        init_app["employee"] = int(preselect_emp)
        init_cred["employee"] = int(preselect_emp)
        init_open["employee"] = int(preselect_emp)

    app_form = LeaveApplicationForm(initial=init_app)
    credit_form = LeaveCreditForm(initial=init_cred)
    opening_form = LeaveOpeningBalanceForm(initial=init_open)
    shortfall_warning = None

    if request.method == "POST":
        if not is_admin:
            messages.error(request, "Only HR Administrators can add or update leave records.")
            return redirect("leave_management")

        if _handle_cl_automation_post(request, sys_settings, today):
            return redirect(f"{request.path}?year={year}")

        action = request.POST.get("action")
        if action == "apply_leave":
            post_data = request.POST.copy()
            ld = (post_data.get("leave_date") or "").strip()
            if ld:
                if not post_data.get("from_date"):
                    post_data["from_date"] = ld
                if not post_data.get("to_date"):
                    post_data["to_date"] = ld
                if not post_data.get("entry_date"):
                    post_data["entry_date"] = ld
            if not post_data.get("approval_status"):
                post_data["approval_status"] = "Approved"
            if not post_data.get("number_of_days"):
                post_data["number_of_days"] = "0.50" if post_data.get("day_unit") == "Half Day" else "1.00"

            app_form = LeaveApplicationForm(post_data)
            if app_form.is_valid():
                leave_obj = app_form.save(commit=False)
                hr_lop = app_form.cleaned_data.get("hr_confirmed_lop", False)
                override_neg = app_form.cleaned_data.get("allow_negative_override", False)
                check = check_leave_shortfall(
                    leave_obj.employee, leave_obj.leave_type, leave_obj.number_of_days, leave_obj.from_date.year
                )
                if check["insufficient"] and leave_obj.approval_status == "Approved" and not hr_lop and not override_neg:
                    shortfall_warning = {
                        "employee": leave_obj.employee,
                        "leave_type": leave_obj.leave_type,
                        "requested": leave_obj.number_of_days,
                        "balance": check["balance"],
                        "shortfall": check["shortfall"],
                    }
                    messages.warning(
                        request,
                        f"Insufficient {leave_obj.leave_type} balance ({check['balance']} available, {leave_obj.number_of_days} requested). Use LOP Management or confirm below.",
                    )
                else:
                    with transaction.atomic():
                        if check["insufficient"] and hr_lop and leave_obj.approval_status == "Approved":
                            leave_obj.lop_converted_days = check["shortfall"]
                            leave_obj.hr_confirmed_lop = True
                        leave_obj.created_by = request.user
                        if leave_obj.approval_status == "Approved":
                            leave_obj.approved_by = request.user
                        leave_obj.save()
                        sync_leave_application_lop_side_effects(leave_obj, actor=request.user)
                    refresh_saved_monthly_statement_if_any(leave_obj.from_date.year, leave_obj.from_date.month)
                    log_audit(
                        request.user,
                        "CREATE",
                        "LeaveApplication",
                        leave_obj.id,
                        f"Recorded {leave_obj.number_of_days}d {leave_obj.leave_type} ({leave_obj.approval_status}) for {leave_obj.employee.employee_id}",
                    )
                    messages.success(request, "Leave entry saved, balance and Monthly HR Statement updated.")
                    return redirect(f"{request.path}?year={year}")

        elif action == "add_credit":
            credit_form = LeaveCreditForm(request.POST)
            if credit_form.is_valid():
                cred = credit_form.save(commit=False)
                cred.created_by = request.user
                cred.save()
                refresh_saved_monthly_statement_if_any(cred.year, cred.month)
                log_audit(
                    request.user,
                    "CREATE",
                    "LeaveCredit",
                    cred.id,
                    f"Credited {cred.credits} {cred.leave_type} for {cred.employee.employee_id} ({cred.month}/{cred.year})",
                )
                messages.success(request, "Leave credit recorded.")
                return redirect(f"{request.path}?year={year}")

        elif action == "set_opening":
            opening_form = LeaveOpeningBalanceForm(request.POST)
            if opening_form.is_valid():
                cd = opening_form.cleaned_data
                obj, _ = LeaveOpeningBalance.objects.update_or_create(
                    employee=cd["employee"],
                    leave_type=cd["leave_type"],
                    year=cd["year"],
                    defaults={"opening_balance": cd["opening_balance"], "notes": cd["notes"]},
                )
                refresh_saved_monthly_statement_if_any(obj.year, 1)
                log_audit(
                    request.user,
                    "UPDATE",
                    "LeaveOpeningBalance",
                    obj.id,
                    f"Set opening balance {obj.opening_balance} {obj.leave_type} ({obj.year}) for {obj.employee.employee_id}",
                )
                messages.success(request, "Opening balance saved.")
                return redirect(f"{request.path}?year={year}")

        elif action == "run_carry_forward":
            from_yr = int(request.POST.get("from_year") or (year - 1))
            to_yr = int(request.POST.get("to_year") or year)
            res = apply_year_end_carry_forward(from_yr, to_yr)
            log_audit(
                request.user,
                "UPDATE",
                "LeaveOpeningBalance",
                "",
                f"Carry-forward/expiry {from_yr}->{to_yr}: {res['updated_records']} updated, {res.get('lapsed_records', 0)} lapsed",
            )
            messages.success(
                request,
                f"Year-end carry-forward/expiry applied for {res['updated_records']} record(s) from {from_yr} to {to_yr}.",
            )
            return redirect(f"{request.path}?year={to_yr}")

    policies = LeavePolicy.objects.all()
    policy_choices = [(p.code, p.name) for p in policies if p.is_active]
    cl_policy = LeavePolicy.objects.filter(code="CL").first()

    apps_qs = LeaveApplication.objects.select_related("employee").filter(from_date__year=year)
    if selected_month:
        apps_qs = apps_qs.filter(from_date__month=selected_month)
    if emp_filter:
        apps_qs = apps_qs.filter(employee__full_name__icontains=emp_filter) | apps_qs.filter(employee__employee_id__icontains=emp_filter)
    if type_filter:
        apps_qs = apps_qs.filter(leave_type=type_filter)

    employees_all = Employee.objects.filter(is_archived=False, employee_status="Active").order_by("full_name", "employee_id")
    employees = employees_all
    if emp_filter:
        employees = employees.filter(full_name__icontains=emp_filter) | employees.filter(employee_id__icontains=emp_filter)

    credits_qs = LeaveCredit.objects.select_related("employee").filter(year=year)
    if emp_filter:
        credits_qs = credits_qs.filter(employee__full_name__icontains=emp_filter) | credits_qs.filter(employee__employee_id__icontains=emp_filter)
    if type_filter:
        credits_qs = credits_qs.filter(leave_type=type_filter)

    # KPI aggregates across all active staff
    monthly_rule_count = 0
    annual_rule_count = 0
    completing_one_year_soon_count = 0
    total_cl_balance = Decimal("0.00")
    low_or_zero_cl_count = 0
    missing_doj_count = 0
    employee_balances_map = {}

    for emp_all in employees_all:
        svc_all = get_completed_service_info(emp_all.date_of_joining, today, sys_settings.cl_first_month_rule)
        if svc_all["credit_method"] == "Monthly":
            monthly_rule_count += 1
        elif svc_all["credit_method"] == "Annual":
            annual_rule_count += 1
        elif svc_all["credit_method"] == "DOJ Required":
            missing_doj_count += 1
        if svc_all["completing_one_year_soon"]:
            completing_one_year_soon_count += 1

        bal_map = {}
        for code, _nm in policy_choices:
            if code != "LOP":
                bal_map[code] = str(get_employee_leave_balance(emp_all, code, year)["balance"])
        employee_balances_map[str(emp_all.pk)] = bal_map

        cl_all = Decimal(bal_map.get("CL", "0"))
        total_cl_balance += cl_all
        if cl_all <= Decimal("0.00"):
            low_or_zero_cl_count += 1

    balance_rows = []
    for emp in employees:
        svc = get_completed_service_info(emp.date_of_joining, today, sys_settings.cl_first_month_rule)
        if method_filter and svc["credit_method"] != method_filter:
            continue
        cl = get_employee_leave_balance(emp, "CL", year)
        if balance_filter == "available" and cl["balance"] <= Decimal("0.00"):
            continue
        if balance_filter == "insufficient" and cl["balance"] > Decimal("0.00"):
            continue
        el = get_employee_leave_balance(emp, "EL", year)
        co = get_employee_leave_balance(emp, "Comp Off", year)
        pl = get_employee_leave_balance(emp, "PL", year)
        lop_days = (
            LOPRecord.objects.filter(employee=emp, year=year).aggregate(total=Sum("days"))["total"]
            or Decimal("0.00")
        )
        balance_rows.append(
            {
                "employee": emp,
                "service": svc,
                "cl": cl,
                "cl_total_credited": cl["opening"] + cl["credited"],
                "el": el,
                "co": co,
                "pl": pl,
                "lop_days": lop_days,
            }
        )

    cl_preview = preview_automatic_cl_credits(
        as_of_date=today,
        first_month_rule=sys_settings.cl_first_month_rule,
        effective_from=sys_settings.cl_auto_effective_from or today,
    )
    leave_audit_logs = AuditLog.objects.filter(
        model_name__in=["LeaveApplication", "LeaveCredit", "LeaveOpeningBalance", "LeavePolicy", "SystemSetting"]
    )[:40]

    record_leave_choices = [
        ("CL", "Casual Leave (CL)"),
        ("SCL", "Special Casual Leave (SCL)"),
        ("OD", "On Duty (OD)"),
    ]
    months_choices = [(m, date(2026, m, 1).strftime("%B")) for m in range(1, 13)]

    return render(
        request,
        "hr/leave/index.html",
        {
            "selected_year": year,
            "selected_month": selected_month,
            "months_choices": months_choices,
            "today_date": today,
            "sys_settings": sys_settings,
            "cl_policy": cl_policy,
            "cl_preview": cl_preview,
            "policies": policies,
            "policy_choices": policy_choices,
            "record_leave_choices": record_leave_choices,
            "app_form": app_form,
            "credit_form": credit_form,
            "opening_form": opening_form,
            "shortfall_warning": shortfall_warning,
            "applications": apps_qs[:150],
            "credits_list": credits_qs[:150],
            "balance_rows": balance_rows,
            "employee_balances_map": employee_balances_map,
            "leave_audit_logs": leave_audit_logs,
            "emp_filter": emp_filter,
            "type_filter": type_filter,
            "method_filter": method_filter,
            "balance_filter": balance_filter,
            "preselect_emp": preselect_emp,
            "module_deleted": get_module_recycle_items("leave"),
            "kpi": {
                "total_staff": employees_all.count(),
                "monthly_rule_count": monthly_rule_count,
                "annual_rule_count": annual_rule_count,
                "completing_one_year_soon": completing_one_year_soon_count,
                "total_cl_balance": total_cl_balance,
                "low_or_zero_cl_count": low_or_zero_cl_count,
                "missing_doj_count": missing_doj_count,
            },
        },
    )


@admin_required
def leave_configuration_view(request):
    ensure_default_leave_policies()
    sys_settings = SystemSetting.get_solo()
    today = timezone.localdate()

    if request.method == "POST":
        if _handle_cl_automation_post(request, sys_settings, today):
            return redirect("leave_configuration")

    policies = list(LeavePolicy.objects.all().order_by("id"))
    policy_map = {}
    for p in policies:
        policy_map[str(p.pk)] = {
            "id": p.pk,
            "code": p.code,
            "name": p.name,
            "annual_credit": str(p.annual_credit),
            "monthly_credit": str(p.monthly_credit),
            "allow_carry_forward": bool(p.allow_carry_forward),
            "max_carry_forward": str(p.max_carry_forward),
            "expiry_days": "" if p.expiry_days is None else str(p.expiry_days),
            "allow_half_day": bool(p.allow_half_day),
            "requires_balance_check": bool(p.requires_balance_check),
            "is_active": bool(p.is_active),
            "description": p.description or "",
            "edit_url": f"/leaves/policy/{p.pk}/",
        }
    active_count = sum(1 for p in policies if p.is_active)
    cl_policy = LeavePolicy.objects.filter(code="CL").first()
    cl_preview = preview_automatic_cl_credits(
        as_of_date=today,
        first_month_rule=sys_settings.cl_first_month_rule,
        effective_from=sys_settings.cl_auto_effective_from or today,
    )
    return render(
        request,
        "hr/leave/configuration.html",
        {
            "policies": policies,
            "policy_map": policy_map,
            "active_count": active_count,
            "inactive_count": len(policies) - active_count,
            "create_form": LeavePolicyCreateForm(),
            "sys_settings": sys_settings,
            "cl_policy": cl_policy,
            "cl_preview": cl_preview,
            "today_date": today,
            "module_deleted": get_module_recycle_items("leave_policy"),
        },
    )


def _safe_policy_redirect(request) -> str:
    target = (request.POST.get("next") or request.GET.get("next") or "leave_management").strip()
    if target in ("leave_configuration", "leave_management", "settings"):
        return target
    return "leave_management"


@admin_required
def leave_policy_create_view(request):
    next_target = _safe_policy_redirect(request)
    if request.method == "POST":
        form = LeavePolicyCreateForm(request.POST)
        if form.is_valid():
            pol = form.save()
            log_audit(request.user, "CREATE", "LeavePolicy", pol.code, f"Created leave policy {pol.code}")
            messages.success(request, f"Leave policy '{pol.code}' added.")
            return redirect(next_target)
    else:
        form = LeavePolicyCreateForm()
    return render(
        request,
        "hr/leave/policy_form.html",
        {"policy": None, "form": form, "next_target": next_target},
    )


@admin_required
def leave_policy_edit_view(request, policy_id: int):
    policy = get_object_or_404(LeavePolicy, pk=policy_id)
    next_target = _safe_policy_redirect(request)
    if request.method == "POST":
        form = LeavePolicyForm(request.POST, instance=policy)
        if form.is_valid():
            form.save()
            log_audit(request.user, "UPDATE", "LeavePolicy", policy.code, f"Updated leave policy for {policy.code}")
            messages.success(request, f"Policy for {policy.code} updated.")
            return redirect(next_target)
    else:
        form = LeavePolicyForm(instance=policy)
    return render(
        request,
        "hr/leave/policy_form.html",
        {"policy": policy, "form": form, "next_target": next_target},
    )


@admin_required
def leave_policy_delete_view(request, policy_id: int):
    policy = get_object_or_404(LeavePolicy, pk=policy_id)
    next_target = _safe_policy_redirect(request)
    if request.method == "POST":
        soft_delete_leave_policy(policy, actor=request.user)
        messages.success(request, f"Leave policy '{policy.code}' moved to Recycle Bin.")
    return redirect(next_target)


@admin_required
def leave_application_status_view(request, app_id: int):
    app = get_object_or_404(LeaveApplication, pk=app_id)
    if request.method == "POST":
        new_status = request.POST.get("approval_status")
        if new_status in ("Pending", "Approved", "Rejected", "Cancelled"):
            app.approval_status = new_status
            if new_status == "Approved":
                app.approved_by = request.user
            else:
                app.lop_converted_days = Decimal("0.00")
            app.save()
            sync_leave_application_lop_side_effects(app, actor=request.user)
            refresh_saved_monthly_statement_if_any(app.from_date.year, app.from_date.month)
            log_audit(request.user, "UPDATE", "LeaveApplication", app.id, f"Changed leave #{app.id} status to {new_status}")
            messages.success(request, f"Leave entry status updated to {new_status}.")
    return redirect("leave_management")


@admin_required
def leave_application_edit_view(request, app_id: int):
    app = get_object_or_404(LeaveApplication, pk=app_id)
    if request.method == "POST":
        form = LeaveApplicationForm(request.POST, instance=app)
        if form.is_valid():
            updated = form.save(commit=False)
            hr_lop = form.cleaned_data.get("hr_confirmed_lop", False)
            if updated.approval_status != "Approved":
                updated.lop_converted_days = Decimal("0.00")
            elif hr_lop:
                updated.hr_confirmed_lop = True
            updated.save()
            sync_leave_application_lop_side_effects(updated, actor=request.user)
            refresh_saved_monthly_statement_if_any(updated.from_date.year, updated.from_date.month)
            log_audit(
                request.user,
                "UPDATE",
                "LeaveApplication",
                updated.id,
                f"Edited leave #{updated.id} ({updated.leave_type}, {updated.number_of_days}d, {updated.approval_status}) for {updated.employee.employee_id}",
            )
            messages.success(request, "Leave transaction updated and balance recalculated.")
            return redirect(f"/leaves/?year={updated.from_date.year}")
    else:
        form = LeaveApplicationForm(instance=app)
    policies = LeavePolicy.objects.filter(is_active=True)
    return render(
        request,
        "hr/leave/application_edit.html",
        {"form": form, "application": app, "policy_choices": [(p.code, p.name) for p in policies]},
    )


@admin_required
def leave_application_delete_view(request, app_id: int):
    app = get_object_or_404(LeaveApplication, pk=app_id)
    year = app.from_date.year
    if request.method == "POST":
        soft_delete_leave_application(app, actor=request.user)
        messages.success(request, "Leave transaction moved to Recycle Bin (balance updated).")
    return redirect(f"/leaves/?year={year}")


@admin_required
def leave_credit_edit_view(request, credit_id: int):
    cred = get_object_or_404(LeaveCredit, pk=credit_id)
    if request.method == "POST":
        form = LeaveCreditForm(request.POST, instance=cred)
        if form.is_valid():
            updated = form.save()
            refresh_saved_monthly_statement_if_any(updated.year, updated.month)
            log_audit(
                request.user,
                "UPDATE",
                "LeaveCredit",
                updated.id,
                f"Edited credit #{updated.id} ({updated.credits} {updated.leave_type}) for {updated.employee.employee_id}",
            )
            messages.success(request, "Leave credit updated.")
            return redirect(f"/leaves/?year={updated.year}")
    else:
        form = LeaveCreditForm(instance=cred)
    policies = LeavePolicy.objects.filter(is_active=True)
    return render(
        request,
        "hr/leave/credit_edit.html",
        {"form": form, "credit": cred, "policy_choices": [(p.code, p.name) for p in policies if p.code != "LOP"]},
    )


@admin_required
def leave_credit_delete_view(request, credit_id: int):
    cred = get_object_or_404(LeaveCredit, pk=credit_id)
    year = cred.year
    if request.method == "POST":
        soft_delete_leave_credit(cred, actor=request.user)
        messages.success(request, "Leave credit moved to Recycle Bin (balance updated).")
    return redirect(f"/leaves/?year={year}")


@admin_required
def leave_employee_manage_view(request, emp_id: int):
    emp = get_object_or_404(Employee, pk=emp_id)
    sys_settings = SystemSetting.get_solo()
    today = timezone.localdate()
    year = int(request.GET.get("year") or request.POST.get("year") or today.year)
    ensure_default_leave_policies()
    policies = LeavePolicy.objects.filter(is_active=True)

    if request.method == "POST":
        action = request.POST.get("action")
        if action == "save_openings":
            for code in ("CL", "EL", "PL", "RH", "SCL"):
                val = request.POST.get(f"opening_{code}")
                if val is not None and val != "":
                    LeaveOpeningBalance.objects.update_or_create(
                        employee=emp,
                        leave_type=code,
                        year=year,
                        defaults={"opening_balance": Decimal(str(val)), "notes": f"Edited for {year}"},
                    )
            log_audit(request.user, "UPDATE", "LeaveOpeningBalance", emp.employee_id, f"Updated {year} opening balances for {emp.employee_id}")
            messages.success(request, f"Opening balances updated for {emp.full_name} ({year}).")
            return redirect(f"{request.path}?year={year}")

    openings = {
        ob.leave_type: ob.opening_balance
        for ob in LeaveOpeningBalance.objects.filter(employee=emp, year=year)
    }
    credits = LeaveCredit.objects.filter(employee=emp, year=year).order_by("-month", "-credit_date")
    applications = LeaveApplication.objects.filter(employee=emp, from_date__year=year).order_by("-from_date")
    lop_records = LOPRecord.objects.filter(employee=emp, year=year).order_by("-date")
    lop_total = lop_records.aggregate(total=Sum("days"))["total"] or Decimal("0.00")
    balances = {
        code: get_employee_leave_balance(emp, code, year)
        for code in ("CL", "EL", "Comp Off", "PL")
    }
    service = get_completed_service_info(emp.date_of_joining, today, sys_settings.cl_first_month_rule)
    cl_ledger = get_employee_monthly_ledger(emp, "CL", year)
    for row in cl_ledger:
        row["month_name"] = date(year, row["month"], 1).strftime("%B")
    return render(
        request,
        "hr/leave/employee_manage.html",
        {
            "employee": emp,
            "selected_year": year,
            "service": service,
            "cl_ledger": cl_ledger,
            "openings": openings,
            "opening_codes": ["CL", "EL", "PL", "RH", "SCL"],
            "credits": credits,
            "applications": applications,
            "lop_records": lop_records,
            "lop_total": lop_total,
            "balances": balances,
            "policies": policies,
        },
    )


@admin_required
def leave_employee_clear_view(request, emp_id: int):
    emp = get_object_or_404(Employee, pk=emp_id)
    year = int(request.GET.get("year") or request.POST.get("year") or timezone.localdate().year)
    next_mode = (request.GET.get("next") or request.POST.get("next") or "leave").strip()
    mod_key = "annual_reports" if next_mode == "annual" else "leave"
    if request.method == "POST":
        soft_delete_employee_year_leave(emp, year, module_key=mod_key, actor=request.user)
        messages.success(
            request,
            f"Moved {year} leave balances, credits, and transactions for {emp.full_name} to Recycle Bin (employee profile preserved).",
        )
    if next_mode == "annual":
        return redirect(f"/reports/annual/?year={year}")
    return redirect(f"/leaves/?year={year}")


@module_access_required("comp_off")
def comp_off_view(request):
    profile = get_user_profile(request.user)
    is_admin = bool(profile and profile.is_admin)
    emp_filter = (request.GET.get("employee") or "").strip()

    if request.method == "POST":
        if not is_admin:
            messages.error(request, "Only HR Administrators can record or update Comp Off entries.")
            return redirect("comp_off")
        form = CompOffRecordForm(request.POST)
        if form.is_valid():
            rec = form.save(commit=False)
            rec.created_by = request.user
            rec.save()
            log_audit(
                request.user,
                "CREATE",
                "CompOffRecord",
                rec.id,
                f"Recorded Comp Off for {rec.employee.employee_id} (worked {rec.worked_date})",
            )
            messages.success(request, "Comp Off record saved.")
            return redirect("comp_off")
    else:
        form = CompOffRecordForm()

    records = CompOffRecord.objects.select_related("employee").all()
    if emp_filter:
        records = records.filter(employee__full_name__icontains=emp_filter) | records.filter(employee__employee_id__icontains=emp_filter)

    employees = Employee.objects.filter(is_archived=False).order_by("full_name")
    if emp_filter:
        employees = employees.filter(full_name__icontains=emp_filter) | employees.filter(employee_id__icontains=emp_filter)

    summaries = []
    for emp in employees:
        s = get_comp_off_summary(emp)
        if s["earned"] > 0 or s["utilised"] > 0 or s["expired"] > 0 or emp_filter:
            summaries.append({"employee": emp, **s})

    return render(
        request,
        "hr/comp_off/index.html",
        {
            "form": form,
            "records": records[:200],
            "summaries": summaries,
            "emp_filter": emp_filter,
            "module_deleted": get_module_recycle_items("comp_off"),
        },
    )


@admin_required
def comp_off_edit_view(request, rec_id: int):
    rec = get_object_or_404(CompOffRecord, pk=rec_id)
    if request.method == "POST":
        form = CompOffRecordForm(request.POST, instance=rec)
        if form.is_valid():
            form.save()
            log_audit(request.user, "UPDATE", "CompOffRecord", rec.id, f"Updated Comp Off #{rec.id} for {rec.employee.employee_id}")
            messages.success(request, "Comp Off entry updated.")
            return redirect("comp_off")
    else:
        form = CompOffRecordForm(instance=rec)
    return render(request, "hr/comp_off/edit.html", {"form": form, "record": rec})


@admin_required
def comp_off_delete_view(request, rec_id: int):
    rec = get_object_or_404(CompOffRecord, pk=rec_id)
    if request.method == "POST":
        soft_delete_comp_off(rec, actor=request.user)
        messages.success(request, "Comp Off entry moved to Recycle Bin (balance updated).")
    return redirect("comp_off")


@module_access_required("lop")
def lop_management_view(request):
    profile = get_user_profile(request.user)
    is_admin = bool(profile and profile.is_admin)
    today = timezone.localdate()
    year = int(request.GET.get("year") or today.year)
    month = request.GET.get("month")
    month_int = int(month) if month and month.isdigit() else None
    emp_filter = (request.GET.get("employee") or "").strip()

    if request.method == "POST":
        if not is_admin:
            messages.error(request, "Only HR Administrators can record LOP entries.")
            return redirect("lop_management")
        form = LOPRecordForm(request.POST)
        if form.is_valid():
            rec = form.save(commit=False)
            rec.created_by = request.user
            rec.source = "Manual"
            rec.save()
            refresh_saved_monthly_statement_if_any(rec.year, rec.month)
            log_audit(
                request.user,
                "CREATE",
                "LOPRecord",
                rec.id,
                f"Recorded {rec.days} LOP day(s) for {rec.employee.employee_id} on {rec.date}",
            )
            messages.success(request, "LOP entry recorded.")
            return redirect(f"{request.path}?year={rec.year}")
    else:
        form = LOPRecordForm(initial={"date": today, "days": Decimal("1.00")})

    qs = LOPRecord.objects.select_related("employee").filter(year=year)
    if month_int:
        qs = qs.filter(month=month_int)
    if emp_filter:
        qs = qs.filter(employee__full_name__icontains=emp_filter) | qs.filter(employee__employee_id__icontains=emp_filter)

    export_fmt = request.GET.get("export")
    if export_fmt in ("excel", "pdf"):
        title, headers, rows = generate_report_dataset(
            "lop",
            {"year": year, "month": month_int, "employee_name": emp_filter},
            is_admin=is_admin,
        )
        log_audit(request.user, "EXPORT", "LOPRecord", "", f"Exported LOP report ({export_fmt.upper()})")
        if export_fmt == "excel":
            return export_excel_response(title, headers, rows, f"torii_lop_{year}.xlsx")
        return export_pdf_response(title, headers, rows, f"torii_lop_{year}.pdf")

    # Monthly & Overall totals per employee
    summary_rows = []
    emps = Employee.objects.filter(is_archived=False).order_by("full_name")
    for emp in emps:
        m_qs = LOPRecord.objects.filter(employee=emp, year=year)
        if month_int:
            m_qs = m_qs.filter(month=month_int)
        monthly_tot = m_qs.aggregate(total=Sum("days"))["total"] or Decimal("0.00")
        overall_tot = LOPRecord.objects.filter(employee=emp).aggregate(total=Sum("days"))["total"] or Decimal("0.00")
        if monthly_tot > 0 or overall_tot > 0:
            summary_rows.append(
                {
                    "employee": emp,
                    "monthly_total": monthly_tot,
                    "overall_total": overall_tot,
                }
            )

    months_choices = [(m, timezone.datetime(2026, m, 1).strftime("%B")) for m in range(1, 13)]

    return render(
        request,
        "hr/lop/index.html",
        {
            "form": form,
            "records": qs[:200],
            "summary_rows": summary_rows,
            "selected_year": year,
            "selected_month": month_int,
            "months_choices": months_choices,
            "emp_filter": emp_filter,
            "module_deleted": get_module_recycle_items("lop"),
        },
    )


@admin_required
def lop_edit_view(request, lop_id: int):
    rec = get_object_or_404(LOPRecord, pk=lop_id)
    if request.method == "POST":
        form = LOPRecordForm(request.POST, instance=rec)
        if form.is_valid():
            updated = form.save()
            refresh_saved_monthly_statement_if_any(updated.year, updated.month)
            log_audit(
                request.user,
                "UPDATE",
                "LOPRecord",
                updated.id,
                f"Edited LOP #{updated.id} ({updated.days}d on {updated.date}) for {updated.employee.employee_id}",
            )
            messages.success(request, "LOP entry updated and totals recalculated.")
            return redirect(f"/lop/?year={updated.year}")
    else:
        form = LOPRecordForm(instance=rec)
    return render(request, "hr/lop/edit.html", {"form": form, "record": rec})


@admin_required
def lop_delete_view(request, lop_id: int):
    rec = get_object_or_404(LOPRecord, pk=lop_id)
    year = rec.year
    if request.method == "POST":
        soft_delete_lop(rec, actor=request.user)
        messages.success(request, "LOP entry moved to Recycle Bin (totals updated).")
    return redirect(f"/lop/?year={year}")
