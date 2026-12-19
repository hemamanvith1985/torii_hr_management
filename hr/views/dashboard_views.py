import json
from datetime import date, timedelta
from decimal import Decimal
from django.db.models import Count, Sum
from django.shortcuts import render
from django.utils import timezone
from hr.models import (
    CompOffRecord,
    DailyAttendance,
    Employee,
    EmployeeDocument,
    LOPRecord,
    LeaveApplication,
)
from hr.permissions import module_access_required
from hr.services.leave_engine import sync_automatic_cl_credits


def _upcoming_events(today: date, field_name: str, days_ahead: int = 30) -> list[dict]:
    events = []
    emps = Employee.objects.filter(is_archived=False, employee_status="Active").exclude(**{f"{field_name}__isnull": True})
    for emp in emps:
        dt = getattr(emp, field_name)
        if not dt:
            continue
        try:
            next_occ = dt.replace(year=today.year)
        except ValueError:
            next_occ = date(today.year, 2, 28)
        if next_occ < today:
            try:
                next_occ = dt.replace(year=today.year + 1)
            except ValueError:
                next_occ = date(today.year + 1, 2, 28)
        delta = (next_occ - today).days
        if 0 <= delta <= days_ahead:
            years_count = next_occ.year - dt.year
            events.append(
                {
                    "employee": emp,
                    "event_date": next_occ,
                    "days_left": delta,
                    "years_count": years_count,
                }
            )
    events.sort(key=lambda x: x["days_left"])
    return events[:10]


@module_access_required("dashboard")
def dashboard_view(request):
    sync_automatic_cl_credits()
    today = timezone.localdate()
    year = int(request.GET.get("year") or today.year)
    thirty_days_ago = today - timedelta(days=30)

    non_archived = Employee.objects.filter(is_archived=False)
    total_employees = non_archived.count()
    active_employees = non_archived.filter(employee_status="Active").count()
    resigned_employees = non_archived.filter(employee_status="Resigned").count()
    new_joiners = non_archived.filter(date_of_joining__gte=thirty_days_ago, date_of_joining__lte=today).count()

    today_att = DailyAttendance.objects.filter(date=today)
    present_statuses = [DailyAttendance.STATUS_PRESENT, DailyAttendance.STATUS_WFH, DailyAttendance.STATUS_OOD]
    leave_statuses = [
        DailyAttendance.STATUS_CL,
        DailyAttendance.STATUS_HALF_CL,
        DailyAttendance.STATUS_EL,
        DailyAttendance.STATUS_COMP_OFF,
        DailyAttendance.STATUS_LOP,
        DailyAttendance.STATUS_HALF_LOP,
        DailyAttendance.STATUS_PL,
        DailyAttendance.STATUS_RH,
        DailyAttendance.STATUS_SCL,
    ]
    present_today = today_att.filter(attendance_status__in=present_statuses).count()
    on_leave_today_att = today_att.filter(attendance_status__in=leave_statuses).values_list("employee_id", flat=True)
    on_leave_today_apps = LeaveApplication.objects.filter(
        approval_status="Approved", from_date__lte=today, to_date__gte=today
    ).values_list("employee_id", flat=True)
    on_leave_today = len(set(on_leave_today_att) | set(on_leave_today_apps))

    cl_taken = (
        LeaveApplication.objects.filter(leave_type="CL", approval_status="Approved", from_date__year=year)
        .aggregate(total=Sum("number_of_days"))["total"]
        or Decimal("0.00")
    )
    el_taken = (
        LeaveApplication.objects.filter(leave_type="EL", approval_status="Approved", from_date__year=year)
        .aggregate(total=Sum("number_of_days"))["total"]
        or Decimal("0.00")
    )
    comp_off_availed = (
        CompOffRecord.objects.filter(approval_status="Approved", availed_date__year=year)
        .aggregate(total=Sum("comp_off_utilised"))["total"]
        or Decimal("0.00")
    ) + (
        LeaveApplication.objects.filter(leave_type="Comp Off", approval_status="Approved", from_date__year=year)
        .aggregate(total=Sum("number_of_days"))["total"]
        or Decimal("0.00")
    )
    lop_days = (
        LOPRecord.objects.filter(year=year).aggregate(total=Sum("days"))["total"]
        or Decimal("0.00")
    )
    pending_docs = EmployeeDocument.objects.filter(status="Pending").count()

    upcoming_birthdays = _upcoming_events(today, "date_of_birth", days_ahead=45)
    upcoming_anniversaries = _upcoming_events(today, "date_of_joining", days_ahead=45)

    # Monthly attendance chart data (Jan..Dec of selected year)
    month_labels = [date(year, m, 1).strftime("%b") for m in range(1, 13)]
    monthly_present = []
    monthly_leave = []
    monthly_lop = []
    for m in range(1, 13):
        m_att = DailyAttendance.objects.filter(date__year=year, date__month=m)
        monthly_present.append(m_att.filter(attendance_status__in=present_statuses).count())
        m_leave = (
            LeaveApplication.objects.filter(approval_status="Approved", from_date__year=year, from_date__month=m)
            .aggregate(total=Sum("number_of_days"))["total"]
            or Decimal("0.00")
        )
        monthly_leave.append(float(m_leave))
        m_lop = LOPRecord.objects.filter(year=year, month=m).aggregate(total=Sum("days"))["total"] or Decimal("0.00")
        monthly_lop.append(float(m_lop))

    # Leave utilisation breakdown chart
    leave_breakdown = []
    for ltype in ["CL", "EL", "Comp Off", "PL", "RH", "SCL"]:
        tot = (
            LeaveApplication.objects.filter(leave_type=ltype, approval_status="Approved", from_date__year=year)
            .aggregate(total=Sum("number_of_days"))["total"]
            or Decimal("0.00")
        )
        if ltype == "Comp Off":
            tot += (
                CompOffRecord.objects.filter(approval_status="Approved", availed_date__year=year)
                .aggregate(total=Sum("comp_off_utilised"))["total"]
                or Decimal("0.00")
            )
        leave_breakdown.append({"label": ltype, "value": float(tot)})
    leave_breakdown.append({"label": "LOP", "value": float(lop_days)})

    # Employee status breakdown
    status_counts = list(non_archived.values("employee_status").annotate(count=Count("id")))
    status_chart = [{"label": item["employee_status"], "value": item["count"]} for item in status_counts]

    chart_payload = {
        "monthLabels": month_labels,
        "monthlyPresent": monthly_present,
        "monthlyLeave": monthly_leave,
        "monthlyLop": monthly_lop,
        "leaveBreakdown": leave_breakdown,
        "statusBreakdown": status_chart,
    }

    return render(
        request,
        "hr/dashboard.html",
        {
            "today": today,
            "selected_year": year,
            "kpis": {
                "total_employees": total_employees,
                "active_employees": active_employees,
                "resigned_employees": resigned_employees,
                "new_joiners": new_joiners,
                "present_today": present_today,
                "on_leave_today": on_leave_today,
                "cl_taken": cl_taken,
                "comp_off_availed": comp_off_availed,
                "el_taken": el_taken,
                "lop_days": lop_days,
                "pending_docs": pending_docs,
            },
            "upcoming_birthdays": upcoming_birthdays,
            "upcoming_anniversaries": upcoming_anniversaries,
            "chart_payload_json": json.dumps(chart_payload),
        },
    )
