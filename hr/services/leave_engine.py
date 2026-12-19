import calendar
from datetime import date, timedelta
from decimal import Decimal
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from hr.models import (
    AuditLog,
    CompOffRecord,
    DailyAttendance,
    Employee,
    LOPRecord,
    LeaveApplication,
    LeaveCredit,
    LeaveOpeningBalance,
    LeavePolicy,
    SystemSetting,
)

STATUS_TO_LEAVE_INFO = {
    DailyAttendance.STATUS_CL: ("CL", Decimal("1.00")),
    DailyAttendance.STATUS_HALF_CL: ("CL", Decimal("0.50")),
    DailyAttendance.STATUS_EL: ("EL", Decimal("1.00")),
    DailyAttendance.STATUS_PL: ("PL", Decimal("1.00")),
    DailyAttendance.STATUS_RH: ("RH", Decimal("1.00")),
    DailyAttendance.STATUS_SCL: ("SCL", Decimal("1.00")),
    DailyAttendance.STATUS_COMP_OFF: ("Comp Off", Decimal("1.00")),
}


def _split_leave_days_by_month(app: LeaveApplication, target_year: int) -> dict[int, Decimal]:
    """
    Allocate approved leave days across months of target_year.
    If the application is within one month, all number_of_days go to that month.
    If it spans multiple months, split proportionally by calendar days in each month.
    """
    if app.to_date.year < target_year or app.from_date.year > target_year:
        return {}
    if app.from_date.year == app.to_date.year == target_year and app.from_date.month == app.to_date.month:
        effective = max(Decimal("0.00"), app.number_of_days - app.lop_converted_days)
        return {app.from_date.month: effective}

    total_span = (app.to_date - app.from_date).days + 1
    if total_span <= 0:
        return {}
    effective_total = max(Decimal("0.00"), app.number_of_days - app.lop_converted_days)
    result = {}
    cur = max(app.from_date, date(target_year, 1, 1))
    end = min(app.to_date, date(target_year, 12, 31))
    while cur <= end:
        result[cur.month] = result.get(cur.month, Decimal("0.00")) + (effective_total / Decimal(total_span))
        cur += timedelta(days=1)
    return {m: d.quantize(Decimal("0.01")) for m, d in result.items()}


def get_comp_off_summary(employee: Employee, as_of_date: date | None = None) -> dict:
    ref_date = as_of_date or timezone.localdate()
    records = CompOffRecord.objects.filter(employee=employee, approval_status="Approved")
    earned = Decimal("0.00")
    utilised = Decimal("0.00")
    expired = Decimal("0.00")
    for rec in records:
        earned += rec.comp_off_earned
        utilised += rec.comp_off_utilised
        if rec.expiry_date and ref_date > rec.expiry_date:
            unspent = max(Decimal("0.00"), rec.comp_off_earned - rec.comp_off_utilised)
            expired += unspent
    balance = max(Decimal("0.00"), earned - utilised - expired)
    return {
        "earned": earned,
        "utilised": utilised,
        "expired": expired,
        "balance": balance,
    }


def get_employee_monthly_ledger(employee: Employee, leave_type: str, year: int) -> list[dict]:
    """
    Compute Jan..Dec Opening, Credited, Available, Utilised, and Closing Balance
    carrying forward balances month-to-month without counting previous balances as new credits.
    """
    if leave_type == "Comp Off":
        return _get_comp_off_monthly_ledger(employee, year)

    opening_obj = LeaveOpeningBalance.objects.filter(
        employee=employee, leave_type=leave_type, year=year
    ).first()
    year_opening = opening_obj.opening_balance if opening_obj else Decimal("0.00")

    credits_by_month = {m: Decimal("0.00") for m in range(1, 13)}
    for row in (
        LeaveCredit.objects.filter(employee=employee, leave_type=leave_type, year=year)
        .values("month")
        .annotate(total=Sum("credits"))
    ):
        m = int(row["month"])
        if 1 <= m <= 12:
            credits_by_month[m] = row["total"] or Decimal("0.00")

    utilised_by_month = {m: Decimal("0.00") for m in range(1, 13)}
    apps = LeaveApplication.objects.filter(
        employee=employee,
        leave_type=leave_type,
        approval_status="Approved",
        from_date__year__lte=year,
        to_date__year__gte=year,
    )
    for app in apps:
        for m, days in _split_leave_days_by_month(app, year).items():
            utilised_by_month[m] += days

    ledger = []
    running_opening = year_opening
    for m in range(1, 13):
        new_cred = credits_by_month[m]
        available = running_opening + new_cred
        util = utilised_by_month[m]
        closing = available - util
        ledger.append(
            {
                "month": m,
                "opening_balance": running_opening,
                "credited": new_cred,
                "available": available,
                "utilised": util,
                "closing_balance": closing,
            }
        )
        running_opening = closing
    return ledger


def _get_comp_off_monthly_ledger(employee: Employee, year: int) -> list[dict]:
    jan_1 = date(year, 1, 1)
    prior_records = CompOffRecord.objects.filter(
        employee=employee, approval_status="Approved", worked_date__lt=jan_1
    )
    prior_bal = Decimal("0.00")
    for rec in prior_records:
        if rec.expiry_date and rec.expiry_date < jan_1:
            continue
        util_before = rec.comp_off_utilised if (rec.availed_date and rec.availed_date < jan_1) else Decimal("0.00")
        prior_bal += max(Decimal("0.00"), rec.comp_off_earned - util_before)

    earned_m = {m: Decimal("0.00") for m in range(1, 13)}
    utilised_m = {m: Decimal("0.00") for m in range(1, 13)}
    expired_m = {m: Decimal("0.00") for m in range(1, 13)}

    for rec in CompOffRecord.objects.filter(
        employee=employee, approval_status="Approved", worked_date__year=year
    ):
        earned_m[rec.worked_date.month] += rec.comp_off_earned

    for rec in CompOffRecord.objects.filter(
        employee=employee, approval_status="Approved", availed_date__year=year
    ):
        utilised_m[rec.availed_date.month] += rec.comp_off_utilised

    # Also include approved LeaveApplication of type 'Comp Off' that weren't directly logged on CompOffRecord
    for app in LeaveApplication.objects.filter(
        employee=employee,
        leave_type="Comp Off",
        approval_status="Approved",
        from_date__year__lte=year,
        to_date__year__gte=year,
    ):
        for m, days in _split_leave_days_by_month(app, year).items():
            utilised_m[m] += days

    today = timezone.localdate()
    for rec in CompOffRecord.objects.filter(
        employee=employee, approval_status="Approved", expiry_date__year=year
    ):
        if today > rec.expiry_date:
            expired_m[rec.expiry_date.month] += max(Decimal("0.00"), rec.comp_off_earned - rec.comp_off_utilised)

    ledger = []
    running_open = prior_bal
    for m in range(1, 13):
        avail = running_open + earned_m[m]
        closing = avail - utilised_m[m] - expired_m[m]
        ledger.append(
            {
                "month": m,
                "opening_balance": running_open,
                "credited": earned_m[m],
                "available": avail,
                "utilised": utilised_m[m],
                "expired": expired_m[m],
                "closing_balance": closing,
            }
        )
        running_open = closing
    return ledger


def get_employee_leave_balance(employee: Employee, leave_type: str, year: int, up_to_month: int = 12) -> dict:
    if leave_type == "Comp Off":
        summary = get_comp_off_summary(employee)
        # Subtract approved LeaveApplications of type Comp Off not mirrored in CompOffRecord
        app_util = (
            LeaveApplication.objects.filter(
                employee=employee, leave_type="Comp Off", approval_status="Approved"
            ).aggregate(total=Sum("number_of_days"))["total"]
            or Decimal("0.00")
        )
        bal = summary["balance"] - app_util
        return {
            "opening": Decimal("0.00"),
            "credited": summary["earned"],
            "available": summary["earned"],
            "utilised": summary["utilised"] + app_util,
            "expired": summary["expired"],
            "balance": bal,
        }

    ledger = get_employee_monthly_ledger(employee, leave_type, year)
    month_row = ledger[max(0, min(11, up_to_month - 1))]
    total_credited = sum(r["credited"] for r in ledger[:up_to_month])
    total_utilised = sum(r["utilised"] for r in ledger[:up_to_month])
    year_opening = ledger[0]["opening_balance"]
    return {
        "opening": year_opening,
        "credited": total_credited,
        "available": year_opening + total_credited,
        "utilised": total_utilised,
        "expired": Decimal("0.00"),
        "balance": month_row["closing_balance"],
    }


def check_leave_shortfall(employee: Employee, leave_type: str, days: Decimal, year: int) -> dict:
    policy = LeavePolicy.objects.filter(code=leave_type).first()
    if not policy or not policy.requires_balance_check or leave_type in ("LOP", "OD"):
        return {"insufficient": False, "balance": None, "shortfall": Decimal("0.00")}

    if leave_type == "SCL":
        has_quota = (
            policy.annual_credit > Decimal("0.00")
            or policy.monthly_credit > Decimal("0.00")
            or LeaveCredit.objects.filter(employee=employee, leave_type="SCL", year=year).exists()
            or LeaveOpeningBalance.objects.filter(employee=employee, leave_type="SCL", year=year).exists()
        )
        if not has_quota:
            return {"insufficient": False, "balance": None, "shortfall": Decimal("0.00")}

    info = get_employee_leave_balance(employee, leave_type, year)
    bal = info["balance"]
    if days > bal:
        shortfall = days - max(Decimal("0.00"), bal)
        return {"insufficient": True, "balance": bal, "shortfall": shortfall}
    return {"insufficient": False, "balance": bal, "shortfall": Decimal("0.00")}


def sync_attendance_side_effects(attendance: DailyAttendance, actor=None):
    """
    Keep LOPRecord and single-day Daily-Attendance-sourced LeaveApplication
    synchronized with DailyAttendance without duplicating manual/imported leaves.
    """
    # 1. Sync LOP
    if attendance.attendance_status in (DailyAttendance.STATUS_LOP, DailyAttendance.STATUS_HALF_LOP):
        days = Decimal("0.50") if attendance.attendance_status == DailyAttendance.STATUS_HALF_LOP else Decimal("1.00")
        LOPRecord.objects.update_or_create(
            attendance_ref=attendance,
            defaults={
                "employee": attendance.employee,
                "date": attendance.date,
                "month": attendance.date.month,
                "year": attendance.date.year,
                "days": days,
                "reason": attendance.attendance_status,
                "remarks": attendance.remarks or "Recorded via Daily Attendance",
                "source": "Daily Attendance",
                "created_by": actor,
            },
        )
    else:
        LOPRecord.objects.filter(attendance_ref=attendance).delete()

    # 2. Sync LeaveApplication for Daily Attendance leaves (non-LOP)
    existing_synced = LeaveApplication.objects.filter(
        employee=attendance.employee,
        from_date=attendance.date,
        to_date=attendance.date,
        source="Daily Attendance",
    )
    if attendance.attendance_status in STATUS_TO_LEAVE_INFO:
        ltype, ldays = STATUS_TO_LEAVE_INFO[attendance.attendance_status]
        # Avoid duplicating if a manual or imported Approved leave already covers this date & type
        already_covered = (
            LeaveApplication.objects.filter(
                employee=attendance.employee,
                leave_type=ltype,
                approval_status="Approved",
                from_date__lte=attendance.date,
                to_date__gte=attendance.date,
            )
            .exclude(source="Daily Attendance")
            .exists()
        )
        if already_covered:
            existing_synced.delete()
            return

        synced = existing_synced.first()
        if synced:
            synced.leave_type = ltype
            synced.number_of_days = ldays
            synced.day_unit = "Half Day" if ldays == Decimal("0.50") else "Full Day"
            synced.remarks = attendance.remarks
            synced.approval_status = "Approved"
            synced.save()
        else:
            LeaveApplication.objects.create(
                employee=attendance.employee,
                leave_type=ltype,
                from_date=attendance.date,
                to_date=attendance.date,
                day_unit="Half Day" if ldays == Decimal("0.50") else "Full Day",
                number_of_days=ldays,
                reason=f"Daily Attendance: {attendance.attendance_status}",
                approval_status="Approved",
                remarks=attendance.remarks,
                source="Daily Attendance",
                entry_date=attendance.date,
                created_by=actor,
                approved_by=actor,
            )
    else:
        existing_synced.delete()


def clear_attendance_side_effects(employee, att_date, attendance_id=None):
    """Remove auto-synced LOPRecord and Daily-Attendance LeaveApplication entries for a deleted or moved date."""
    if attendance_id:
        LOPRecord.objects.filter(attendance_ref_id=attendance_id).delete()
    LeaveApplication.objects.filter(
        employee=employee,
        from_date=att_date,
        to_date=att_date,
        source="Daily Attendance",
    ).delete()


def build_monthly_attendance_report(year: int, month: int, department: str = "", search: str = "") -> list[dict]:
    """
    Build Section 8 Monthly Attendance Report for January..December of `year`
    with exact requested columns and proper carry-forward balances.
    """
    qs = Employee.objects.filter(is_archived=False)
    if department:
        qs = qs.filter(department__iexact=department)
    if search:
        qs = qs.filter(full_name__icontains=search) | qs.filter(employee_id__icontains=search)

    rows = []
    idx = 0
    for emp in qs.order_by("full_name", "employee_id"):
        # Include active employees OR resigned employees who had activity or LWD in/after this year-month
        if emp.employee_status == "Resigned":
            res = getattr(emp, "resignation_detail", None)
            if res and res.last_working_date:
                if (res.last_working_date.year, res.last_working_date.month) < (year, month):
                    has_any = (
                        LeaveApplication.objects.filter(
                            employee=emp, from_date__year=year, from_date__month=month
                        ).exists()
                        or LOPRecord.objects.filter(employee=emp, year=year, month=month).exists()
                    )
                    if not has_any:
                        continue
        idx += 1
        cl = get_employee_monthly_ledger(emp, "CL", year)[month - 1]
        el = get_employee_monthly_ledger(emp, "EL", year)[month - 1]
        co = get_employee_monthly_ledger(emp, "Comp Off", year)[month - 1]
        pl = get_employee_monthly_ledger(emp, "PL", year)[month - 1]["utilised"]
        rh = get_employee_monthly_ledger(emp, "RH", year)[month - 1]["utilised"]
        scl = get_employee_monthly_ledger(emp, "SCL", year)[month - 1]["utilised"]

        lop_days = (
            LOPRecord.objects.filter(employee=emp, year=year, month=month).aggregate(total=Sum("days"))["total"]
            or Decimal("0.00")
        )
        total_leave = cl["utilised"] + co["utilised"] + el["utilised"] + pl + rh + scl + lop_days

        remarks_parts = []
        if emp.employee_status == "Resigned":
            res = getattr(emp, "resignation_detail", None)
            if res and res.last_working_date and res.last_working_date.year == year and res.last_working_date.month == month:
                remarks_parts.append(f"Resigned on {res.last_working_date.day} {res.last_working_date.strftime('%B %Y')}")
        if scl > Decimal("0.00"):
            remarks_parts.append(f"SCL: {scl}")

        rows.append(
            {
                "sl_no": idx,
                "employee": emp,
                "employee_id": emp.employee_id,
                "employee_name": emp.full_name,
                "department": emp.department,
                "cl_opening": cl["opening_balance"],
                "cl_credited": cl["credited"],
                "cl_utilised": cl["utilised"],
                "cl_balance": cl["closing_balance"],
                "comp_off_earned": co["credited"],
                "comp_off_utilised": co["utilised"],
                "comp_off_balance": co["closing_balance"],
                "el_opening": el["opening_balance"],
                "el_credited": el["credited"],
                "el_utilised": el["utilised"],
                "el_balance": el["closing_balance"],
                "pl_taken": pl,
                "rh_taken": rh,
                "lop_days": lop_days,
                "total_leave_days": total_leave,
                "remarks": "; ".join(remarks_parts),
            }
        )
    return rows


def build_annual_leave_summary(year: int, department: str = "", search: str = "") -> list[dict]:
    """
    Build Section 9 Annual Leave Summary across all 12 months for `year`.
    Previous years remain cleanly separated via `year` filter.
    """
    qs = Employee.objects.filter(is_archived=False)
    if department:
        qs = qs.filter(department__iexact=department)
    if search:
        qs = qs.filter(full_name__icontains=search) | qs.filter(employee_id__icontains=search)

    rows = []
    for emp in qs.order_by("full_name", "employee_id"):
        cl_ledger = get_employee_monthly_ledger(emp, "CL", year)
        el_ledger = get_employee_monthly_ledger(emp, "EL", year)
        co_ledger = get_employee_monthly_ledger(emp, "Comp Off", year)
        pl_ledger = get_employee_monthly_ledger(emp, "PL", year)
        rh_ledger = get_employee_monthly_ledger(emp, "RH", year)

        cl_cred = cl_ledger[0]["opening_balance"] + sum(r["credited"] for r in cl_ledger)
        cl_util = sum(r["utilised"] for r in cl_ledger)
        cl_bal = cl_ledger[-1]["closing_balance"]

        el_cred = el_ledger[0]["opening_balance"] + sum(r["credited"] for r in el_ledger)
        el_util = sum(r["utilised"] for r in el_ledger)
        el_bal = el_ledger[-1]["closing_balance"]

        co_cred = co_ledger[0]["opening_balance"] + sum(r["credited"] for r in co_ledger)
        co_util = sum(r["utilised"] for r in co_ledger)
        co_bal = co_ledger[-1]["closing_balance"]

        pl_total = sum(r["utilised"] for r in pl_ledger)
        rh_total = sum(r["utilised"] for r in rh_ledger)
        lop_total = (
            LOPRecord.objects.filter(employee=emp, year=year).aggregate(total=Sum("days"))["total"]
            or Decimal("0.00")
        )
        overall = cl_util + el_util + co_util + pl_total + rh_total + lop_total

        rows.append(
            {
                "employee": emp,
                "employee_id": emp.employee_id,
                "employee_name": emp.full_name,
                "department": emp.department,
                "status": emp.employee_status,
                "total_cl_credited": cl_cred,
                "total_cl_utilised": cl_util,
                "cl_balance": cl_bal,
                "total_el_credited": el_cred,
                "total_el_utilised": el_util,
                "el_balance": el_bal,
                "total_comp_off_earned": co_cred,
                "total_comp_off_utilised": co_util,
                "comp_off_balance": co_bal,
                "total_pl": pl_total,
                "total_rh": rh_total,
                "total_lop": lop_total,
                "overall_leave_days": overall,
            }
        )
    return rows


def apply_year_end_carry_forward(from_year: int, to_year: int) -> dict:
    """Apply configured LeavePolicy carry-forward and expiry rules from `from_year` to `to_year`."""
    policies = LeavePolicy.objects.filter(is_active=True)
    updated_count = 0
    lapsed_count = 0
    for policy in policies:
        if policy.code in ("Comp Off", "LOP"):
            continue
        if not policy.allow_carry_forward and policy.code != "CL":
            continue
        for emp in Employee.objects.filter(is_archived=False, employee_status="Active"):
            closing = get_employee_leave_balance(emp, policy.code, from_year)["balance"]
            if policy.allow_carry_forward:
                carry = max(Decimal("0.00"), closing)
                if policy.max_carry_forward > Decimal("0.00"):
                    carry = min(carry, policy.max_carry_forward)
                note = f"Carried forward from {from_year} (Policy max: {policy.max_carry_forward})"
            else:
                carry = Decimal("0.00")
                lapsed_amt = max(Decimal("0.00"), closing)
                note = f"Unused {policy.code} ({lapsed_amt}) expired/lapsed after {from_year} per policy"
                if lapsed_amt > Decimal("0.00"):
                    lapsed_count += 1
            LeaveOpeningBalance.objects.update_or_create(
                employee=emp,
                leave_type=policy.code,
                year=to_year,
                defaults={
                    "opening_balance": carry,
                    "notes": note,
                },
            )
            updated_count += 1
    return {"updated_records": updated_count, "lapsed_records": lapsed_count}


def add_months(d: date, months: int) -> date:
    """Add calendar months to a date, clamping day to the target month's length."""
    total_m = (d.month - 1) + months
    ty = d.year + (total_m // 12)
    tm = (total_m % 12) + 1
    max_day = calendar.monthrange(ty, tm)[1]
    return date(ty, tm, min(d.day, max_day))


def _compute_monthly_cl_dates(doj: date, first_month_rule: str) -> list[date]:
    """Return eligible 1st-year monthly CL credit dates strictly before the 1st service anniversary."""
    first_anniv = add_months(doj, 12)
    anniv_ym = (first_anniv.year, first_anniv.month)
    dates: list[date] = []

    if first_month_rule == "joining_month":
        if (doj.year, doj.month) < anniv_ym:
            dates.append(doj)
        cur = date(doj.year, doj.month, 1)
        for _ in range(12):
            cur = add_months(cur, 1)
            if (cur.year, cur.month) >= anniv_ym:
                break
            dates.append(cur)
    else:
        for k in range(1, 12):
            cand = add_months(doj, k)
            if (cand.year, cand.month) >= anniv_ym or cand >= first_anniv:
                break
            dates.append(cand)
    return dates


def get_completed_service_info(
    doj: date | None,
    as_of_date: date | None = None,
    first_month_rule: str = "after_first_month",
) -> dict:
    """Compute completed service duration, CL credit method, eligibility, and next CL credit date."""
    ref = as_of_date or timezone.localdate()
    if not doj:
        return {
            "years": 0,
            "months": 0,
            "days": 0,
            "duration_label": "DOJ Not Set",
            "completed_one_year": False,
            "credit_method": "DOJ Required",
            "eligibility_label": "Set Date of Joining",
            "first_anniversary": None,
            "next_cl_credit_date": None,
            "next_cl_credit_amount": Decimal("0.00"),
            "next_cl_credit_method": "—",
            "completing_one_year_soon": False,
        }

    first_anniv = add_months(doj, 12)
    if ref < doj:
        first_dt = doj if first_month_rule == "joining_month" else add_months(doj, 1)
        return {
            "years": 0,
            "months": 0,
            "days": 0,
            "duration_label": "Not Joined Yet",
            "completed_one_year": False,
            "credit_method": "Pending DOJ",
            "eligibility_label": f"Starts on {doj.day} {doj.strftime('%B %Y')}",
            "first_anniversary": first_anniv,
            "next_cl_credit_date": first_dt,
            "next_cl_credit_amount": Decimal("1.00"),
            "next_cl_credit_method": "Monthly",
            "completing_one_year_soon": False,
        }

    y = ref.year - doj.year
    m = ref.month - doj.month
    d = ref.day - doj.day
    if d < 0:
        prev_m_last_day = calendar.monthrange(ref.year if ref.month > 1 else ref.year - 1, ref.month - 1 if ref.month > 1 else 12)[1]
        d += prev_m_last_day
        m -= 1
    if m < 0:
        m += 12
        y -= 1

    parts = []
    if y:
        parts.append(f"{y} Year{'s' if y != 1 else ''}")
    if m:
        parts.append(f"{m} Month{'s' if m != 1 else ''}")
    if not y and (d or not parts):
        parts.append(f"{d} Day{'s' if d != 1 else ''}")
    duration_label = " ".join(parts) or "0 Days"

    completed_one_year = ref >= first_anniv
    completing_soon = (not completed_one_year) and (0 <= (first_anniv - ref).days <= 45)

    if not completed_one_year:
        monthly_dates = _compute_monthly_cl_dates(doj, first_month_rule)
        next_monthly = next((dt for dt in monthly_dates if dt > ref), None)
        if next_monthly:
            next_dt = next_monthly
            next_amt = Decimal("1.00")
            next_method = "Monthly"
        else:
            next_dt = first_anniv
            next_amt = Decimal("12.00")
            next_method = "Annual"
        return {
            "years": y,
            "months": m,
            "days": d,
            "duration_label": duration_label,
            "completed_one_year": False,
            "credit_method": "Monthly",
            "eligibility_label": "Eligible (< 1 Yr: 1 CL/Month)",
            "first_anniversary": first_anniv,
            "next_cl_credit_date": next_dt,
            "next_cl_credit_amount": next_amt,
            "next_cl_credit_method": next_method,
            "completing_one_year_soon": completing_soon,
        }

    # Completed 1+ year -> Annual 12 CL on service anniversaries
    n = 1
    next_anniv = add_months(doj, 12 * n)
    while next_anniv <= ref:
        n += 1
        next_anniv = add_months(doj, 12 * n)

    return {
        "years": y,
        "months": m,
        "days": d,
        "duration_label": duration_label,
        "completed_one_year": True,
        "credit_method": "Annual",
        "eligibility_label": "Eligible (1+ Yr: 12 CL/Year)",
        "first_anniversary": first_anniv,
        "next_cl_credit_date": next_anniv,
        "next_cl_credit_amount": Decimal("12.00"),
        "next_cl_credit_method": "Annual",
        "completing_one_year_soon": False,
    }


def compute_due_cl_credit_events(
    employee: Employee,
    first_month_rule: str = "after_first_month",
    effective_from: date | None = None,
    as_of_date: date | None = None,
) -> list[dict]:
    """
    Build all expected CL credit events for `employee` from `effective_from` through `as_of_date`.
    Guarantees monthly 1-CL credits stop before 1st anniversary and never overlap annual 12-CL credits.
    """
    ref = as_of_date or timezone.localdate()
    doj = employee.date_of_joining
    if not doj or ref < doj:
        return []

    eff_start = max(doj, effective_from) if effective_from else doj
    end_limit = ref
    if employee.employee_status == "Resigned":
        res = getattr(employee, "resignation_detail", None)
        if res and res.last_working_date:
            end_limit = min(end_limit, res.last_working_date)
        else:
            return []

    if eff_start > end_limit:
        return []

    events: list[dict] = []
    # Phase 1: First-year monthly credits (1 CL/month strictly before 1st anniversary)
    for dt in _compute_monthly_cl_dates(doj, first_month_rule):
        if eff_start <= dt <= end_limit:
            events.append(
                {
                    "employee": employee,
                    "leave_type": "CL",
                    "year": dt.year,
                    "month": dt.month,
                    "credit_date": dt,
                    "credits": Decimal("1.00"),
                    "source": "Monthly Policy",
                    "unique_key": f"AUTO_CL_M_{employee.pk}_{dt.year}_{dt.month:02d}",
                    "remarks": f"Auto Monthly CL (1st year, DOJ {doj.day} {doj.strftime('%b %Y')})",
                }
            )

    # Phase 2: Annual 12 CL credits on 1st and subsequent service anniversaries
    anniv_num = 1
    while True:
        anniv_dt = add_months(doj, 12 * anniv_num)
        if anniv_dt > end_limit:
            break
        if anniv_dt >= eff_start:
            ordinal = "1st" if anniv_num == 1 else "2nd" if anniv_num == 2 else "3rd" if anniv_num == 3 else f"{anniv_num}th"
            events.append(
                {
                    "employee": employee,
                    "leave_type": "CL",
                    "year": anniv_dt.year,
                    "month": anniv_dt.month,
                    "credit_date": anniv_dt,
                    "credits": Decimal("12.00"),
                    "source": "Annual Policy",
                    "unique_key": f"AUTO_CL_A_{employee.pk}_{anniv_dt.year}_{anniv_dt.month:02d}_{anniv_num}",
                    "remarks": f"Auto Annual CL ({ordinal} service anniversary, DOJ {doj.day} {doj.strftime('%b %Y')})",
                }
            )
        anniv_num += 1

    return events


def preview_automatic_cl_credits(
    as_of_date: date | None = None,
    first_month_rule: str | None = None,
    effective_from: date | None = None,
) -> dict:
    """
    Validate historical CL credits & employee DOJs before activating or running automatic CL credits.
    Does not write to the database.
    """
    sys_settings = SystemSetting.get_solo()
    ref = as_of_date or timezone.localdate()
    rule = first_month_rule or sys_settings.cl_first_month_rule
    eff_from = effective_from or sys_settings.cl_auto_effective_from or date(ref.year, 1, 1)

    employees = Employee.objects.filter(
        is_archived=False, employee_status__in=["Active", "On Notice"]
    ).order_by("full_name", "employee_id")

    ready_events = []
    skipped_items = []
    missing_doj = []

    for emp in employees:
        if not emp.date_of_joining:
            missing_doj.append(emp)
            continue

        first_anniv = add_months(emp.date_of_joining, 12)
        anniv_ym = (first_anniv.year, first_anniv.month)
        events = compute_due_cl_credit_events(emp, rule, eff_from, ref)

        for ev in events:
            if LeaveCredit.objects.filter(unique_key=ev["unique_key"]).exists():
                skipped_items.append({**ev, "reason": "Already synced (unique key present)"})
                continue
            if LeaveCredit.objects.filter(
                employee=emp, leave_type="CL", year=ev["year"], month=ev["month"]
            ).exists():
                skipped_items.append({**ev, "reason": "Historical/manual CL credit already exists for month"})
                continue
            if ev["source"] == "Monthly Policy" and (
                (ev["year"], ev["month"]) == anniv_ym
                or LeaveCredit.objects.filter(
                    employee=emp, leave_type="CL", year=ev["year"], month=ev["month"], source="Annual Policy"
                ).exists()
            ):
                skipped_items.append({**ev, "reason": "Blocked monthly/annual overlap on anniversary"})
                continue
            ready_events.append(ev)

    return {
        "as_of_date": ref,
        "first_month_rule": rule,
        "effective_from": eff_from,
        "ready_events": ready_events,
        "skipped_items": skipped_items,
        "missing_doj": missing_doj,
        "ready_count": len(ready_events),
        "skipped_count": len(skipped_items),
        "missing_doj_count": len(missing_doj),
    }


def sync_automatic_cl_credits(
    as_of_date: date | None = None,
    actor=None,
    force: bool = False,
) -> dict:
    """
    Idempotently apply due Monthly (1 CL) and Annual (12 CL) credits.
    Safe across website restarts and repeated invocations.
    """
    sys_settings = SystemSetting.get_solo()
    if not force and not sys_settings.cl_auto_credit_enabled:
        return {"enabled": False, "created": 0, "skipped": 0, "missing_doj": 0}

    preview = preview_automatic_cl_credits(
        as_of_date=as_of_date,
        first_month_rule=sys_settings.cl_first_month_rule,
        effective_from=sys_settings.cl_auto_effective_from or date((as_of_date or timezone.localdate()).year, 1, 1),
    )

    created = 0
    with transaction.atomic():
        for ev in preview["ready_events"]:
            emp = ev["employee"]
            # Re-verify inside transaction to prevent concurrent/restart duplicates
            if LeaveCredit.objects.filter(unique_key=ev["unique_key"]).exists():
                continue
            if LeaveCredit.objects.filter(
                employee=emp, leave_type="CL", year=ev["year"], month=ev["month"]
            ).exists():
                continue
            _, was_created = LeaveCredit.objects.get_or_create(
                unique_key=ev["unique_key"],
                defaults={
                    "employee": emp,
                    "leave_type": "CL",
                    "year": ev["year"],
                    "month": ev["month"],
                    "credit_date": ev["credit_date"],
                    "credits": ev["credits"],
                    "source": ev["source"],
                    "remarks": ev["remarks"],
                    "created_by": actor,
                },
            )
            if was_created:
                created += 1

        if created > 0:
            AuditLog.objects.create(
                user=actor,
                username_snapshot=actor.username if actor else "System (Auto CL Policy)",
                action="CREATE",
                model_name="LeaveCredit",
                object_id="AUTO_CL",
                summary=f"Auto-credited {created} CL entry(s) up to {preview['as_of_date'].isoformat()} (skipped {preview['skipped_count']} existing)",
            )

    return {
        "enabled": True,
        "created": created,
        "skipped": preview["skipped_count"],
        "missing_doj": preview["missing_doj_count"],
    }


def sync_leave_application_lop_side_effects(leave_obj: LeaveApplication, actor=None):
    """
    Keep LOPRecord synchronized with approved LeaveApplication entries when
    leave_type == 'LOP' (manual LOP leave) or lop_converted_days > 0 (HR-confirmed excess LOP).
    """
    if leave_obj.approval_status == "Approved":
        if leave_obj.leave_type == "LOP":
            lop_days = leave_obj.number_of_days
            reason = leave_obj.reason or "Recorded as LOP Leave"
            src = "Manual"
        elif leave_obj.lop_converted_days > Decimal("0.00"):
            lop_days = leave_obj.lop_converted_days
            reason = f"HR-confirmed LOP conversion from {leave_obj.leave_type}"
            src = "Leave Conversion"
        else:
            LOPRecord.objects.filter(leave_ref=leave_obj).delete()
            return

        LOPRecord.objects.update_or_create(
            leave_ref=leave_obj,
            defaults={
                "employee": leave_obj.employee,
                "date": leave_obj.from_date,
                "month": leave_obj.from_date.month,
                "year": leave_obj.from_date.year,
                "days": lop_days,
                "reason": reason,
                "remarks": leave_obj.remarks or "",
                "source": src,
                "created_by": actor,
            },
        )
    else:
        LOPRecord.objects.filter(leave_ref=leave_obj).delete()
