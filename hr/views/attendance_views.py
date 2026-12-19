from datetime import date, datetime
from decimal import Decimal
from urllib.parse import urlencode
from django.contrib import messages
from django.db import transaction
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from hr.models import DailyAttendance, Employee
from hr.permissions import admin_required, get_user_profile, log_audit, module_access_required
from hr.services.leave_engine import (
    STATUS_TO_LEAVE_INFO,
    clear_attendance_side_effects,
    sync_attendance_side_effects,
)
from hr.services.recycle_bin import get_module_recycle_items, soft_delete_attendance


def _attendance_list_url(selected_date: date, dept: str = "", search: str = "") -> str:
    params = {"date": selected_date.isoformat()}
    if dept:
        params["department"] = dept
    if search:
        params["q"] = search
    return f"{reverse('daily_attendance')}?{urlencode(params)}"


def _derive_leave_fields(status: str, day_mode: str, leave_type: str) -> tuple[str, str, Decimal]:
    if status in STATUS_TO_LEAVE_INFO:
        mapped_type, mapped_frac = STATUS_TO_LEAVE_INFO[status]
        effective_mode = "Half Day" if mapped_frac == Decimal("0.50") else (day_mode or "Full Day")
        frac = Decimal("0.50") if effective_mode == "Half Day" else Decimal("1.00")
        return mapped_type, effective_mode, frac
    if status == DailyAttendance.STATUS_HALF_LOP:
        return "LOP", "Half Day", Decimal("0.50")
    if status == DailyAttendance.STATUS_LOP:
        eff_mode = day_mode or "Full Day"
        return "LOP", eff_mode, Decimal("0.50") if eff_mode == "Half Day" else Decimal("1.00")
    eff_mode = day_mode or "Full Day"
    frac = Decimal("0.50") if eff_mode == "Half Day" else Decimal("1.00")
    return leave_type, eff_mode, frac


@module_access_required("attendance")
def daily_attendance_view(request):
    profile = get_user_profile(request.user)
    is_admin = bool(profile and profile.is_admin)

    date_str = request.GET.get("date") or request.POST.get("attendance_date")
    if date_str:
        try:
            selected_date = datetime.strptime(date_str, "%Y-%m-%d").date()
        except ValueError:
            selected_date = timezone.localdate()
    else:
        selected_date = timezone.localdate()

    dept = (request.GET.get("department") or "").strip()
    search = (request.GET.get("q") or "").strip()

    if request.method == "POST":
        if not is_admin:
            messages.error(request, "Only HR Administrators can save or update attendance.")
            return redirect(f"{request.path}?date={selected_date.isoformat()}")

        emp_ids = request.POST.getlist("emp_pk")
        saved_count = 0
        with transaction.atomic():
            for pk in emp_ids:
                emp = Employee.objects.filter(pk=pk).first()
                if not emp:
                    continue
                status_val = (request.POST.get(f"status_{pk}") or "").strip()
                if not status_val or status_val == "UNRECORDED":
                    # Do not treat unrecorded attendance as present or absent
                    continue
                leave_type_val = (request.POST.get(f"leave_type_{pk}") or "").strip()
                day_mode_val = (request.POST.get(f"day_mode_{pk}") or "Full Day").strip()
                remarks_val = (request.POST.get(f"remarks_{pk}") or "").strip()

                eff_leave, eff_mode, eff_frac = _derive_leave_fields(status_val, day_mode_val, leave_type_val)
                att, _ = DailyAttendance.objects.update_or_create(
                    employee=emp,
                    date=selected_date,
                    defaults={
                        "attendance_status": status_val,
                        "leave_type": eff_leave,
                        "day_mode": eff_mode,
                        "day_fraction": eff_frac,
                        "remarks": remarks_val,
                        "updated_by": request.user,
                    },
                )
                sync_attendance_side_effects(att, actor=request.user)
                saved_count += 1

        log_audit(
            request.user,
            "UPDATE",
            "DailyAttendance",
            selected_date.isoformat(),
            f"Saved daily attendance for {saved_count} employee(s) on {selected_date.isoformat()}",
        )
        messages.success(request, f"Saved attendance for {saved_count} employee(s) on {selected_date.day} {selected_date.strftime('%B %Y')}.")
        return redirect(_attendance_list_url(selected_date, dept, search))

    emps = Employee.objects.filter(is_archived=False, employee_status__in=["Active", "On Notice"])
    if dept:
        emps = emps.filter(department__iexact=dept)
    if search:
        emps = emps.filter(full_name__icontains=search) | emps.filter(employee_id__icontains=search)
    emps = emps.order_by("full_name", "employee_id")

    existing_map = {
        rec.employee_id: rec
        for rec in DailyAttendance.objects.filter(date=selected_date).select_related("employee")
    }

    rows = []
    recorded_count = 0
    for emp in emps:
        rec = existing_map.get(emp.id)
        if rec:
            recorded_count += 1
        rows.append({"employee": emp, "record": rec})

    departments = (
        Employee.objects.exclude(department="")
        .values_list("department", flat=True)
        .distinct()
        .order_by("department")
    )

    return render(
        request,
        "hr/attendance/daily.html",
        {
            "selected_date": selected_date,
            "rows": rows,
            "recorded_count": recorded_count,
            "unrecorded_count": len(rows) - recorded_count,
            "status_choices": DailyAttendance.ATTENDANCE_STATUS_CHOICES,
            "leave_type_choices": DailyAttendance.LEAVE_TYPE_CHOICES,
            "day_mode_choices": DailyAttendance.DAY_MODE_CHOICES,
            "departments": departments,
            "selected_dept": dept,
            "search_query": search,
            "module_deleted": get_module_recycle_items("daily_attendance"),
        },
    )


@admin_required
def daily_attendance_edit_view(request, att_id: int):
    record = get_object_or_404(DailyAttendance.objects.select_related("employee"), pk=att_id)
    dept = (request.GET.get("department") or request.POST.get("department") or "").strip()
    search = (request.GET.get("q") or request.POST.get("q") or "").strip()
    valid_statuses = {val for val, _ in DailyAttendance.ATTENDANCE_STATUS_CHOICES}

    if request.method == "POST":
        date_str = (request.POST.get("date") or "").strip()
        try:
            new_date = datetime.strptime(date_str, "%Y-%m-%d").date()
        except ValueError:
            messages.error(request, "Please select a valid date.")
            return redirect(request.get_full_path())

        status_val = (request.POST.get("attendance_status") or "").strip()
        if status_val not in valid_statuses:
            messages.error(request, "Please select a valid attendance status.")
            return redirect(request.get_full_path())

        if (
            DailyAttendance.objects.filter(employee=record.employee, date=new_date)
            .exclude(pk=record.pk)
            .exists()
        ):
            messages.error(
                request,
                f"Attendance for {record.employee.full_name} on {new_date.day} {new_date.strftime('%B %Y')} already exists.",
            )
            return redirect(request.get_full_path())

        leave_type_val = (request.POST.get("leave_type") or "").strip()
        day_mode_val = (request.POST.get("day_mode") or "Full Day").strip()
        remarks_val = (request.POST.get("remarks") or "").strip()
        eff_leave, eff_mode, eff_frac = _derive_leave_fields(status_val, day_mode_val, leave_type_val)

        old_date = record.date
        with transaction.atomic():
            if new_date != old_date:
                clear_attendance_side_effects(record.employee, old_date, attendance_id=record.pk)
            record.date = new_date
            record.attendance_status = status_val
            record.leave_type = eff_leave
            record.day_mode = eff_mode
            record.day_fraction = eff_frac
            record.remarks = remarks_val
            record.updated_by = request.user
            record.save()
            sync_attendance_side_effects(record, actor=request.user)

        log_audit(
            request.user,
            "UPDATE",
            "DailyAttendance",
            record.id,
            f"Edited daily attendance #{record.id} for {record.employee.employee_id} on {record.date.isoformat()} ({record.attendance_status})",
        )
        messages.success(
            request,
            f"Updated attendance for {record.employee.full_name} on {record.date.day} {record.date.strftime('%B %Y')}.",
        )
        return redirect(_attendance_list_url(record.date, dept, search))

    return render(
        request,
        "hr/attendance/edit.html",
        {
            "record": record,
            "status_choices": DailyAttendance.ATTENDANCE_STATUS_CHOICES,
            "leave_type_choices": DailyAttendance.LEAVE_TYPE_CHOICES,
            "day_mode_choices": DailyAttendance.DAY_MODE_CHOICES,
            "selected_dept": dept,
            "search_query": search,
            "back_url": _attendance_list_url(record.date, dept, search),
        },
    )


@admin_required
def daily_attendance_delete_view(request, att_id: int):
    record = get_object_or_404(DailyAttendance.objects.select_related("employee"), pk=att_id)
    att_date = record.date
    dept = (request.GET.get("department") or "").strip()
    search = (request.GET.get("q") or "").strip()

    if request.method == "POST":
        emp = record.employee
        soft_delete_attendance(record, actor=request.user)
        messages.success(
            request,
            f"Deleted attendance record for {emp.full_name} on {att_date.day} {att_date.strftime('%B %Y')} (recoverable from Recycle Bin).",
        )
    return redirect(_attendance_list_url(att_date, dept, search))
