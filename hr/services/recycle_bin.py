import shutil
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from django.conf import settings
from django.db import transaction
from django.utils import timezone
from hr.models import (
    CompOffRecord,
    DailyAttendance,
    Employee,
    EmployeeDocument,
    LOPRecord,
    LeaveApplication,
    LeaveCredit,
    LeaveOpeningBalance,
    LeavePolicy,
    MonthlyHRStatement,
    MonthlyHRStatementRow,
    RecycleBinItem,
    ResignedEmployee,
    SalaryDetail,
    SalaryRevision,
)
from hr.permissions import log_audit
from hr.services.leave_engine import (
    clear_attendance_side_effects,
    sync_attendance_side_effects,
    sync_leave_application_lop_side_effects,
)
from hr.services.monthly_statement import refresh_saved_monthly_statement_if_any

MODULE_LABELS = dict(RecycleBinItem.MODULE_CHOICES)


def _trash_files_dir() -> Path:
    d = Path(settings.DATA_DIR) / "recycle_bin_files"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _d_str(val) -> str | None:
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.date().isoformat()
    if isinstance(val, date):
        return val.isoformat()
    return str(val)


def _parse_d(val) -> date | None:
    if not val:
        return None
    if isinstance(val, date):
        return val
    return datetime.strptime(str(val)[:10], "%Y-%m-%d").date()


def _dec_str(val) -> str:
    return str(val if val is not None else Decimal("0.00"))


def _create_bin_item(
    module_key: str,
    model_name: str,
    object_pk: str | int,
    display_title: str,
    details_summary: str,
    snapshot: dict,
    actor=None,
) -> RecycleBinItem:
    item = RecycleBinItem.objects.create(
        module_key=module_key,
        module_label=MODULE_LABELS.get(module_key, module_key),
        model_name=model_name,
        object_pk=str(object_pk),
        display_title=display_title[:255],
        details_summary=details_summary,
        snapshot=snapshot,
        deleted_by=actor if getattr(actor, "is_authenticated", False) else None,
        username_snapshot=actor.username if getattr(actor, "is_authenticated", False) else "",
    )
    log_audit(
        actor,
        "DELETE",
        model_name,
        str(object_pk),
        f"Moved to Recycle Bin: {display_title} ({details_summary})",
    )
    return item


def soft_delete_employee(emp: Employee, actor=None) -> RecycleBinItem:
    snap = {
        "employee_pk": emp.pk,
        "employee_id": emp.employee_id,
        "full_name": emp.full_name,
        "department": emp.department,
        "designation": emp.designation,
        "date_of_joining": _d_str(emp.date_of_joining),
        "employee_status": emp.employee_status,
        "photo_filename": emp.photo_filename,
        "is_archived": emp.is_archived,
    }
    emp.is_deleted = True
    emp.deleted_at = timezone.now()
    emp.save(update_fields=["is_deleted", "deleted_at", "updated_at"])
    return _create_bin_item(
        "employees",
        "Employee",
        emp.pk,
        f"{emp.employee_id} - {emp.full_name}",
        f"Dept: {emp.department or '—'} | Designation: {emp.designation or '—'} | Status: {emp.employee_status}",
        snap,
        actor=actor,
    )


def soft_delete_attendance(att: DailyAttendance, actor=None) -> RecycleBinItem:
    snap = {
        "employee_pk": att.employee_id,
        "emp_id": att.employee.employee_id,
        "emp_name": att.employee.full_name,
        "date": _d_str(att.date),
        "attendance_status": att.attendance_status,
        "leave_type": att.leave_type,
        "day_mode": att.day_mode,
        "day_fraction": _dec_str(att.day_fraction),
        "remarks": att.remarks,
    }
    item = _create_bin_item(
        "daily_attendance",
        "DailyAttendance",
        att.pk,
        f"{att.employee.employee_id} - {att.employee.full_name} ({att.date.strftime('%d %b %Y')})",
        f"Status: {att.attendance_status} | Mode: {att.day_mode} | Leave: {att.leave_type or 'None'}",
        snap,
        actor=actor,
    )
    clear_attendance_side_effects(att.employee, att.date, attendance_id=att.pk)
    att.delete()
    return item


def soft_delete_leave_application(app: LeaveApplication, actor=None) -> RecycleBinItem:
    snap = {
        "employee_pk": app.employee_id,
        "emp_id": app.employee.employee_id,
        "emp_name": app.employee.full_name,
        "leave_type": app.leave_type,
        "from_date": _d_str(app.from_date),
        "to_date": _d_str(app.to_date),
        "day_unit": app.day_unit,
        "number_of_days": _dec_str(app.number_of_days),
        "reason": app.reason,
        "approval_status": app.approval_status,
        "lop_converted_days": _dec_str(app.lop_converted_days),
        "hr_confirmed_lop": bool(app.hr_confirmed_lop),
        "remarks": app.remarks,
        "source": app.source,
        "entry_date": _d_str(app.entry_date),
    }
    item = _create_bin_item(
        "leave",
        "LeaveApplication",
        app.pk,
        f"Leave: {app.employee.employee_id} - {app.leave_type} ({app.number_of_days}d)",
        f"Dates: {app.from_date} to {app.to_date} | Status: {app.approval_status}",
        snap,
        actor=actor,
    )
    app.delete()
    if app.from_date:
        refresh_saved_monthly_statement_if_any(app.from_date.year, app.from_date.month)
    return item


def soft_delete_leave_credit(cred: LeaveCredit, actor=None) -> RecycleBinItem:
    snap = {
        "employee_pk": cred.employee_id,
        "emp_id": cred.employee.employee_id,
        "emp_name": cred.employee.full_name,
        "leave_type": cred.leave_type,
        "year": cred.year,
        "month": cred.month,
        "credit_date": _d_str(cred.credit_date),
        "credits": _dec_str(cred.credits),
        "source": cred.source,
        "unique_key": cred.unique_key,
        "remarks": cred.remarks,
    }
    item = _create_bin_item(
        "leave",
        "LeaveCredit",
        cred.pk,
        f"Credit: {cred.employee.employee_id} +{cred.credits} {cred.leave_type} ({cred.month}/{cred.year})",
        f"Source: {cred.source} | Date: {cred.credit_date}",
        snap,
        actor=actor,
    )
    cred.delete()
    refresh_saved_monthly_statement_if_any(cred.year, cred.month)
    return item


def soft_delete_employee_year_leave(emp: Employee, year: int, module_key: str = "leave", actor=None) -> RecycleBinItem:
    openings = [
        {
            "leave_type": ob.leave_type,
            "year": ob.year,
            "opening_balance": _dec_str(ob.opening_balance),
            "notes": ob.notes,
        }
        for ob in LeaveOpeningBalance.objects.filter(employee=emp, year=year)
    ]
    credits = [
        {
            "leave_type": c.leave_type,
            "year": c.year,
            "month": c.month,
            "credit_date": _d_str(c.credit_date),
            "credits": _dec_str(c.credits),
            "source": c.source,
            "unique_key": c.unique_key,
            "remarks": c.remarks,
        }
        for c in LeaveCredit.objects.filter(employee=emp, year=year)
    ]
    apps = [
        {
            "leave_type": a.leave_type,
            "from_date": _d_str(a.from_date),
            "to_date": _d_str(a.to_date),
            "day_unit": a.day_unit,
            "number_of_days": _dec_str(a.number_of_days),
            "reason": a.reason,
            "approval_status": a.approval_status,
            "lop_converted_days": _dec_str(a.lop_converted_days),
            "hr_confirmed_lop": bool(a.hr_confirmed_lop),
            "remarks": a.remarks,
            "source": a.source,
            "entry_date": _d_str(a.entry_date),
        }
        for a in LeaveApplication.objects.filter(employee=emp, from_date__year=year)
    ]
    snap = {
        "employee_pk": emp.pk,
        "emp_id": emp.employee_id,
        "emp_name": emp.full_name,
        "year": year,
        "opening_balances": openings,
        "credits": credits,
        "applications": apps,
    }
    item = _create_bin_item(
        module_key,
        "EmployeeYearLeave",
        f"{emp.pk}-{year}",
        f"{year} Leave Bundle: {emp.employee_id} - {emp.full_name}",
        f"Opening: {len(openings)} | Credits: {len(credits)} | Transactions: {len(apps)}",
        snap,
        actor=actor,
    )
    with transaction.atomic():
        LeaveOpeningBalance.objects.filter(employee=emp, year=year).delete()
        LeaveCredit.objects.filter(employee=emp, year=year).delete()
        LeaveApplication.objects.filter(employee=emp, from_date__year=year).delete()
    refresh_saved_monthly_statement_if_any(year, 1)
    return item


def soft_delete_comp_off(rec: CompOffRecord, actor=None) -> RecycleBinItem:
    snap = {
        "employee_pk": rec.employee_id,
        "emp_id": rec.employee.employee_id,
        "emp_name": rec.employee.full_name,
        "worked_date": _d_str(rec.worked_date),
        "worked_day": rec.worked_day,
        "comp_off_earned": _dec_str(rec.comp_off_earned),
        "availed_date": _d_str(rec.availed_date),
        "comp_off_utilised": _dec_str(rec.comp_off_utilised),
        "expiry_date": _d_str(rec.expiry_date),
        "approval_status": rec.approval_status,
        "remarks": rec.remarks,
        "source": rec.source,
    }
    item = _create_bin_item(
        "comp_off",
        "CompOffRecord",
        rec.pk,
        f"Comp Off: {rec.employee.employee_id} - {rec.employee.full_name} ({rec.worked_date})",
        f"Earned: {rec.comp_off_earned} | Utilised: {rec.comp_off_utilised} | Status: {rec.approval_status}",
        snap,
        actor=actor,
    )
    rec.delete()
    return item


def soft_delete_lop(rec: LOPRecord, actor=None) -> RecycleBinItem:
    snap = {
        "employee_pk": rec.employee_id,
        "emp_id": rec.employee.employee_id,
        "emp_name": rec.employee.full_name,
        "date": _d_str(rec.date),
        "month": rec.month,
        "year": rec.year,
        "days": _dec_str(rec.days),
        "reason": rec.reason,
        "remarks": rec.remarks,
        "source": rec.source,
        "attendance_ref_id": rec.attendance_ref_id,
        "leave_ref_id": rec.leave_ref_id,
    }
    item = _create_bin_item(
        "lop",
        "LOPRecord",
        rec.pk,
        f"LOP: {rec.employee.employee_id} - {rec.employee.full_name} ({rec.days}d on {rec.date})",
        f"Source: {rec.source} | Reason: {rec.reason or '—'}",
        snap,
        actor=actor,
    )
    rec.delete()
    return item


def soft_delete_monthly_statement(stmt: MonthlyHRStatement, actor=None) -> RecycleBinItem:
    rows_snap = [
        {
            "sl_no": r.sl_no,
            "employee_pk": r.employee_id,
            "emp_id": r.emp_id,
            "staff_name": r.staff_name,
            "department_group": r.department_group,
            "cl_credit": _dec_str(r.cl_credit),
            "cl_utilised": _dec_str(r.cl_utilised),
            "cl_balance": _dec_str(r.cl_balance),
            "lop_days": _dec_str(r.lop_days),
            "remarks": r.remarks,
            "discrepancy_note": r.discrepancy_note,
        }
        for r in stmt.rows.all()
    ]
    snap = {
        "year": stmt.year,
        "month": stmt.month,
        "campus_heading": stmt.campus_heading,
        "department_heading": stmt.department_heading,
        "source": stmt.source,
        "is_finalized": bool(stmt.is_finalized),
        "rows": rows_snap,
    }
    m_name = date(stmt.year, stmt.month, 1).strftime("%B %Y")
    item = _create_bin_item(
        "monthly_hr_statement",
        "MonthlyHRStatement",
        stmt.pk,
        f"Monthly HR Statement: {m_name}",
        f"Rows: {len(rows_snap)} | Source: {stmt.source} | Finalized: {'Yes' if stmt.is_finalized else 'No'}",
        snap,
        actor=actor,
    )
    stmt.delete()
    return item


def soft_delete_resigned(res: ResignedEmployee, actor=None) -> RecycleBinItem:
    emp = res.employee
    snap = {
        "employee_pk": emp.pk,
        "emp_id": emp.employee_id,
        "emp_name": emp.full_name,
        "resignation_date": _d_str(res.resignation_date),
        "last_working_date": _d_str(res.last_working_date),
        "notice_period_served": res.notice_period_served,
        "reason_for_resignation": res.reason_for_resignation,
        "handover_status": res.handover_status,
        "assets_returned": res.assets_returned,
        "experience_letter_status": res.experience_letter_status,
        "relieving_letter_status": res.relieving_letter_status,
        "fnf_settlement_status": res.fnf_settlement_status,
        "remarks": res.remarks,
    }
    item = _create_bin_item(
        "resigned",
        "ResignedEmployee",
        res.pk,
        f"Resigned: {emp.employee_id} - {emp.full_name}",
        f"LWD: {res.last_working_date or '—'} | F&F: {res.fnf_settlement_status}",
        snap,
        actor=actor,
    )
    with transaction.atomic():
        res.delete()
        emp.employee_status = "Active"
        emp.save(update_fields=["employee_status", "updated_at"])
    return item


def soft_delete_document(doc: EmployeeDocument, actor=None) -> RecycleBinItem:
    snap = {
        "employee_pk": doc.employee_id,
        "emp_id": doc.employee.employee_id,
        "emp_name": doc.employee.full_name,
        "category": doc.category,
        "document_title": doc.document_title,
        "status": doc.status,
        "stored_filename": doc.stored_filename,
        "original_filename": doc.original_filename,
        "file_size": doc.file_size,
        "remarks": doc.remarks,
    }
    if doc.stored_filename:
        src = (settings.DOCUMENTS_DIR / doc.stored_filename).resolve()
        if src.is_relative_to(settings.DOCUMENTS_DIR.resolve()) and src.is_file():
            dst = (_trash_files_dir() / doc.stored_filename).resolve()
            shutil.move(str(src), str(dst))
    item = _create_bin_item(
        "documents",
        "EmployeeDocument",
        doc.pk,
        f"Doc: {doc.employee.employee_id} - {doc.category} ({doc.document_title})",
        f"Status: {doc.status} | File: {doc.original_filename or 'Tracker only'}",
        snap,
        actor=actor,
    )
    doc.delete()
    return item


def soft_delete_salary(sal: SalaryDetail, actor=None) -> RecycleBinItem:
    emp = sal.employee
    snap = {
        "employee_pk": emp.pk,
        "emp_id": emp.employee_id,
        "emp_name": emp.full_name,
        "monthly_salary": _dec_str(sal.monthly_salary),
        "annual_ctc": _dec_str(sal.annual_ctc),
        "effective_date": _d_str(sal.effective_date),
        "remarks": sal.remarks,
    }
    item = _create_bin_item(
        "salary",
        "SalaryDetail",
        sal.pk,
        f"Salary: {emp.employee_id} - {emp.full_name}",
        f"Monthly: {sal.monthly_salary} | Annual CTC: {sal.annual_ctc}",
        snap,
        actor=actor,
    )
    sal.delete()
    return item


def soft_delete_leave_policy(pol: LeavePolicy, actor=None) -> RecycleBinItem:
    snap = {
        "code": pol.code,
        "name": pol.name,
        "annual_credit": _dec_str(pol.annual_credit),
        "monthly_credit": _dec_str(pol.monthly_credit),
        "allow_carry_forward": bool(pol.allow_carry_forward),
        "max_carry_forward": _dec_str(pol.max_carry_forward),
        "expiry_days": pol.expiry_days,
        "allow_half_day": bool(pol.allow_half_day),
        "requires_balance_check": bool(pol.requires_balance_check),
        "is_active": bool(pol.is_active),
        "description": pol.description,
    }
    item = _create_bin_item(
        "leave_policy",
        "LeavePolicy",
        pol.pk,
        f"Leave Policy: {pol.code} - {pol.name}",
        f"Annual: {pol.annual_credit} | Monthly: {pol.monthly_credit} | Active: {'Yes' if pol.is_active else 'No'}",
        snap,
        actor=actor,
    )
    pol.delete()
    return item


def check_permanent_delete_dependencies(item: RecycleBinItem) -> list[str]:
    """
    Prevent accidental permanent deletion of records with linked employment,
    attendance, leave, document, or payroll history.
    """
    snap = item.snapshot or {}
    reasons: list[str] = []

    if item.model_name == "Employee":
        emp = Employee.all_objects.filter(pk=item.object_pk).first()
        if emp:
            checks = [
                ("Daily Attendance", DailyAttendance.objects.filter(employee=emp).count()),
                ("Leave Applications", LeaveApplication.objects.filter(employee=emp).count()),
                ("Leave Credits", LeaveCredit.objects.filter(employee=emp).count()),
                ("Opening Balances", LeaveOpeningBalance.objects.filter(employee=emp).count()),
                ("Comp Off", CompOffRecord.objects.filter(employee=emp).count()),
                ("LOP Records", LOPRecord.objects.filter(employee=emp).count()),
                ("Resignation History", ResignedEmployee.objects.filter(employee=emp).count()),
                ("Documents", EmployeeDocument.objects.filter(employee=emp).count()),
                ("Salary Detail", SalaryDetail.objects.filter(employee=emp).count()),
                ("Salary Revisions", SalaryRevision.objects.filter(employee=emp).count()),
                ("Monthly Statement Rows", MonthlyHRStatementRow.objects.filter(employee=emp).count()),
            ]
            linked = [f"{cnt} {lbl}" for lbl, cnt in checks if cnt > 0]
            if linked:
                reasons.append(f"Linked HR/attendance/payroll history exists ({', '.join(linked)}).")

    elif item.model_name == "LeavePolicy":
        code = snap.get("code", "")
        if code:
            apps_c = LeaveApplication.objects.filter(leave_type=code).count()
            cred_c = LeaveCredit.objects.filter(leave_type=code).count()
            open_c = LeaveOpeningBalance.objects.filter(leave_type=code).count()
            if apps_c or cred_c or open_c:
                reasons.append(
                    f"Leave policy '{code}' is referenced by {apps_c} leave entry(s), {cred_c} credit(s), and {open_c} opening balance(s)."
                )

    elif item.model_name == "MonthlyHRStatement":
        if snap.get("is_finalized"):
            reasons.append("Statement is marked Finalized for payroll processing and cannot be permanently deleted.")

    elif item.model_name == "ResignedEmployee":
        if snap.get("fnf_settlement_status") == "Settled":
            reasons.append("Full & Final Settlement is marked Settled.")
        if snap.get("relieving_letter_status") == "Issued" or snap.get("experience_letter_status") == "Issued":
            reasons.append("Relieving/Experience letter has already been Issued.")

    elif item.model_name == "EmployeeDocument":
        if snap.get("status") in ("Verified", "Issued"):
            reasons.append(f"Document status is '{snap.get('status')}'; permanent deletion of verified/issued records is restricted.")

    elif item.model_name == "SalaryDetail":
        emp_pk = snap.get("employee_pk")
        if emp_pk:
            lop_c = LOPRecord.objects.filter(employee_id=emp_pk).count()
            stmt_c = MonthlyHRStatementRow.objects.filter(employee_id=emp_pk).count()
            rev_c = SalaryRevision.objects.filter(employee_id=emp_pk).count()
            if lop_c or stmt_c or rev_c > 1:
                reasons.append(
                    f"Employee has linked payroll/LOP history ({lop_c} LOP record(s), {stmt_c} monthly statement row(s), {rev_c} revision(s))."
                )

    elif item.model_name == "LOPRecord":
        att_id = snap.get("attendance_ref_id")
        lv_id = snap.get("leave_ref_id")
        if att_id and DailyAttendance.objects.filter(pk=att_id).exists():
            reasons.append("Linked to an active Daily Attendance entry.")
        if lv_id and LeaveApplication.objects.filter(pk=lv_id).exists():
            reasons.append("Linked to an active Leave Transaction entry.")
        yr, mo = snap.get("year"), snap.get("month")
        if yr and mo and MonthlyHRStatement.objects.filter(year=yr, month=mo, is_finalized=True).exists():
            reasons.append(f"Period {mo}/{yr} has a Finalized Monthly HR Statement.")

    elif item.model_name in ("DailyAttendance", "LeaveApplication", "LeaveCredit"):
        if item.model_name == "DailyAttendance":
            dt = _parse_d(snap.get("date"))
            if dt and MonthlyHRStatement.objects.filter(year=dt.year, month=dt.month, is_finalized=True).exists():
                reasons.append(f"Attendance date belongs to finalized Monthly HR Statement ({dt.month}/{dt.year}).")
        elif item.model_name == "LeaveApplication":
            dt = _parse_d(snap.get("from_date"))
            if dt and MonthlyHRStatement.objects.filter(year=dt.year, month=dt.month, is_finalized=True).exists():
                reasons.append(f"Leave period belongs to finalized Monthly HR Statement ({dt.month}/{dt.year}).")
        elif item.model_name == "LeaveCredit":
            yr, mo = snap.get("year"), snap.get("month")
            if yr and mo and MonthlyHRStatement.objects.filter(year=yr, month=mo, is_finalized=True).exists():
                reasons.append(f"Credit period {mo}/{yr} belongs to a finalized Monthly HR Statement.")

    return reasons


def restore_recycle_bin_item(item: RecycleBinItem, actor=None) -> tuple[bool, str]:
    if item.is_restored:
        return False, "This item has already been restored."
    if item.is_permanently_deleted:
        return False, "This item was permanently deleted and cannot be restored."

    snap = item.snapshot or {}

    def _get_active_emp():
        emp_pk = snap.get("employee_pk")
        emp = Employee.all_objects.filter(pk=emp_pk).first()
        if not emp:
            return None, "Associated employee no longer exists."
        if emp.is_deleted:
            return None, f"Employee {emp.employee_id} - {emp.full_name} is also in the Recycle Bin. Restore the employee first."
        return emp, ""

    with transaction.atomic():
        if item.model_name == "Employee":
            emp = Employee.all_objects.filter(pk=item.object_pk).first()
            if not emp:
                return False, "Employee record not found in database."
            emp.is_deleted = False
            emp.deleted_at = None
            emp.save(update_fields=["is_deleted", "deleted_at", "updated_at"])

        elif item.model_name == "DailyAttendance":
            emp, err = _get_active_emp()
            if err:
                return False, err
            dt = _parse_d(snap.get("date"))
            if DailyAttendance.objects.filter(employee=emp, date=dt).exists():
                return False, f"An attendance entry for {emp.full_name} on {dt} already exists."
            att = DailyAttendance.objects.create(
                employee=emp,
                date=dt,
                attendance_status=snap["attendance_status"],
                leave_type=snap.get("leave_type", ""),
                day_mode=snap.get("day_mode", "Full Day"),
                day_fraction=Decimal(str(snap.get("day_fraction") or "1.00")),
                remarks=snap.get("remarks", ""),
                updated_by=actor if getattr(actor, "is_authenticated", False) else None,
            )
            sync_attendance_side_effects(att, actor=actor)

        elif item.model_name == "LeaveApplication":
            emp, err = _get_active_emp()
            if err:
                return False, err
            app = LeaveApplication.objects.create(
                employee=emp,
                leave_type=snap["leave_type"],
                from_date=_parse_d(snap.get("from_date")),
                to_date=_parse_d(snap.get("to_date")),
                day_unit=snap.get("day_unit", "Full Day"),
                number_of_days=Decimal(str(snap.get("number_of_days") or "1.00")),
                reason=snap.get("reason", ""),
                approval_status=snap.get("approval_status", "Approved"),
                lop_converted_days=Decimal(str(snap.get("lop_converted_days") or "0.00")),
                hr_confirmed_lop=bool(snap.get("hr_confirmed_lop", False)),
                remarks=snap.get("remarks", ""),
                source=snap.get("source", "Manual"),
                entry_date=_parse_d(snap.get("entry_date")) or timezone.localdate(),
                created_by=actor if getattr(actor, "is_authenticated", False) else None,
            )
            sync_leave_application_lop_side_effects(app, actor=actor)

        elif item.model_name == "LeaveCredit":
            emp, err = _get_active_emp()
            if err:
                return False, err
            ukey = snap.get("unique_key")
            if ukey and LeaveCredit.objects.filter(unique_key=ukey).exists():
                ukey = None
            LeaveCredit.objects.create(
                employee=emp,
                leave_type=snap["leave_type"],
                year=int(snap["year"]),
                month=int(snap["month"]),
                credit_date=_parse_d(snap.get("credit_date")) or timezone.localdate(),
                credits=Decimal(str(snap.get("credits") or "0.00")),
                source=snap.get("source", "Manual"),
                unique_key=ukey,
                remarks=snap.get("remarks", ""),
                created_by=actor if getattr(actor, "is_authenticated", False) else None,
            )

        elif item.model_name == "EmployeeYearLeave":
            emp, err = _get_active_emp()
            if err:
                return False, err
            for ob in snap.get("opening_balances", []):
                LeaveOpeningBalance.objects.update_or_create(
                    employee=emp,
                    leave_type=ob["leave_type"],
                    year=int(ob["year"]),
                    defaults={
                        "opening_balance": Decimal(str(ob.get("opening_balance") or "0.00")),
                        "notes": ob.get("notes", ""),
                    },
                )
            for cr in snap.get("credits", []):
                ukey = cr.get("unique_key")
                if ukey and LeaveCredit.objects.filter(unique_key=ukey).exists():
                    continue
                LeaveCredit.objects.create(
                    employee=emp,
                    leave_type=cr["leave_type"],
                    year=int(cr["year"]),
                    month=int(cr["month"]),
                    credit_date=_parse_d(cr.get("credit_date")) or timezone.localdate(),
                    credits=Decimal(str(cr.get("credits") or "0.00")),
                    source=cr.get("source", "Manual"),
                    unique_key=ukey,
                    remarks=cr.get("remarks", ""),
                    created_by=actor if getattr(actor, "is_authenticated", False) else None,
                )
            for ap in snap.get("applications", []):
                app = LeaveApplication.objects.create(
                    employee=emp,
                    leave_type=ap["leave_type"],
                    from_date=_parse_d(ap.get("from_date")),
                    to_date=_parse_d(ap.get("to_date")),
                    day_unit=ap.get("day_unit", "Full Day"),
                    number_of_days=Decimal(str(ap.get("number_of_days") or "1.00")),
                    reason=ap.get("reason", ""),
                    approval_status=ap.get("approval_status", "Approved"),
                    lop_converted_days=Decimal(str(ap.get("lop_converted_days") or "0.00")),
                    hr_confirmed_lop=bool(ap.get("hr_confirmed_lop", False)),
                    remarks=ap.get("remarks", ""),
                    source=ap.get("source", "Manual"),
                    entry_date=_parse_d(ap.get("entry_date")) or timezone.localdate(),
                    created_by=actor if getattr(actor, "is_authenticated", False) else None,
                )
                sync_leave_application_lop_side_effects(app, actor=actor)

        elif item.model_name == "CompOffRecord":
            emp, err = _get_active_emp()
            if err:
                return False, err
            CompOffRecord.objects.create(
                employee=emp,
                worked_date=_parse_d(snap.get("worked_date")),
                worked_day=snap.get("worked_day", ""),
                comp_off_earned=Decimal(str(snap.get("comp_off_earned") or "1.00")),
                availed_date=_parse_d(snap.get("availed_date")),
                comp_off_utilised=Decimal(str(snap.get("comp_off_utilised") or "0.00")),
                expiry_date=_parse_d(snap.get("expiry_date")),
                approval_status=snap.get("approval_status", "Approved"),
                remarks=snap.get("remarks", ""),
                source=snap.get("source", "Manual"),
                created_by=actor if getattr(actor, "is_authenticated", False) else None,
            )

        elif item.model_name == "LOPRecord":
            emp, err = _get_active_emp()
            if err:
                return False, err
            att_id = snap.get("attendance_ref_id")
            if att_id and not DailyAttendance.objects.filter(pk=att_id).exists():
                att_id = None
            if att_id and LOPRecord.objects.filter(attendance_ref_id=att_id).exists():
                att_id = None
            lv_id = snap.get("leave_ref_id")
            if lv_id and not LeaveApplication.objects.filter(pk=lv_id).exists():
                lv_id = None
            LOPRecord.objects.create(
                employee=emp,
                date=_parse_d(snap.get("date")),
                month=int(snap["month"]),
                year=int(snap["year"]),
                days=Decimal(str(snap.get("days") or "1.00")),
                reason=snap.get("reason", ""),
                remarks=snap.get("remarks", ""),
                source=snap.get("source", "Manual"),
                attendance_ref_id=att_id,
                leave_ref_id=lv_id,
                created_by=actor if getattr(actor, "is_authenticated", False) else None,
            )

        elif item.model_name == "MonthlyHRStatement":
            yr, mo = int(snap["year"]), int(snap["month"])
            if MonthlyHRStatement.objects.filter(year=yr, month=mo).exists():
                return False, f"A Monthly HR Statement for {mo}/{yr} already exists."
            stmt = MonthlyHRStatement.objects.create(
                year=yr,
                month=mo,
                campus_heading=snap.get("campus_heading", ""),
                department_heading=snap.get("department_heading", "TORII"),
                source=snap.get("source", "Generated"),
                is_finalized=bool(snap.get("is_finalized", False)),
                updated_by=actor if getattr(actor, "is_authenticated", False) else None,
            )
            for r in snap.get("rows", []):
                emp_obj = Employee.all_objects.filter(pk=r.get("employee_pk")).first() if r.get("employee_pk") else None
                MonthlyHRStatementRow.objects.create(
                    statement=stmt,
                    sl_no=int(r.get("sl_no") or 1),
                    employee=emp_obj,
                    emp_id=r.get("emp_id", ""),
                    staff_name=r.get("staff_name", ""),
                    department_group=r.get("department_group", "TORII"),
                    cl_credit=Decimal(str(r.get("cl_credit") or "0.00")),
                    cl_utilised=Decimal(str(r.get("cl_utilised") or "0.00")),
                    cl_balance=Decimal(str(r.get("cl_balance") or "0.00")),
                    lop_days=Decimal(str(r.get("lop_days") or "0.00")),
                    remarks=r.get("remarks", ""),
                    discrepancy_note=r.get("discrepancy_note", ""),
                )

        elif item.model_name == "ResignedEmployee":
            emp, err = _get_active_emp()
            if err:
                return False, err
            if ResignedEmployee.objects.filter(employee=emp).exists():
                return False, f"{emp.full_name} already has an active Resigned Employee entry."
            ResignedEmployee.objects.create(
                employee=emp,
                resignation_date=_parse_d(snap.get("resignation_date")),
                last_working_date=_parse_d(snap.get("last_working_date")),
                notice_period_served=snap.get("notice_period_served", ""),
                reason_for_resignation=snap.get("reason_for_resignation", ""),
                handover_status=snap.get("handover_status", "Pending"),
                assets_returned=snap.get("assets_returned", "Pending"),
                experience_letter_status=snap.get("experience_letter_status", "Pending"),
                relieving_letter_status=snap.get("relieving_letter_status", "Pending"),
                fnf_settlement_status=snap.get("fnf_settlement_status", "Pending"),
                remarks=snap.get("remarks", ""),
            )
            emp.employee_status = "Resigned"
            emp.save(update_fields=["employee_status", "updated_at"])

        elif item.model_name == "EmployeeDocument":
            emp, err = _get_active_emp()
            if err:
                return False, err
            s_name = snap.get("stored_filename", "")
            if s_name:
                src = (_trash_files_dir() / s_name).resolve()
                if src.is_relative_to(_trash_files_dir().resolve()) and src.is_file():
                    dst = (settings.DOCUMENTS_DIR / s_name).resolve()
                    shutil.move(str(src), str(dst))
            EmployeeDocument.objects.create(
                employee=emp,
                category=snap["category"],
                document_title=snap["document_title"],
                status=snap.get("status", "Pending"),
                stored_filename=s_name,
                original_filename=snap.get("original_filename", ""),
                file_size=int(snap.get("file_size") or 0),
                remarks=snap.get("remarks", ""),
                uploaded_by=actor if getattr(actor, "is_authenticated", False) else None,
            )

        elif item.model_name == "SalaryDetail":
            emp, err = _get_active_emp()
            if err:
                return False, err
            if SalaryDetail.objects.filter(employee=emp).exists():
                return False, f"Salary details for {emp.full_name} already exist."
            SalaryDetail.objects.create(
                employee=emp,
                monthly_salary=Decimal(str(snap.get("monthly_salary") or "0.00")),
                annual_ctc=Decimal(str(snap.get("annual_ctc") or "0.00")),
                effective_date=_parse_d(snap.get("effective_date")) or timezone.localdate(),
                remarks=snap.get("remarks", ""),
                updated_by=actor if getattr(actor, "is_authenticated", False) else None,
            )

        elif item.model_name == "LeavePolicy":
            code = snap["code"]
            if LeavePolicy.objects.filter(code=code).exists():
                return False, f"Leave Policy '{code}' already exists."
            LeavePolicy.objects.create(
                code=code,
                name=snap["name"],
                annual_credit=Decimal(str(snap.get("annual_credit") or "0.00")),
                monthly_credit=Decimal(str(snap.get("monthly_credit") or "0.00")),
                allow_carry_forward=bool(snap.get("allow_carry_forward", False)),
                max_carry_forward=Decimal(str(snap.get("max_carry_forward") or "0.00")),
                expiry_days=snap.get("expiry_days"),
                allow_half_day=bool(snap.get("allow_half_day", True)),
                requires_balance_check=bool(snap.get("requires_balance_check", True)),
                is_active=bool(snap.get("is_active", True)),
                description=snap.get("description", ""),
            )

        item.is_restored = True
        item.restored_at = timezone.now()
        item.restored_by = actor if getattr(actor, "is_authenticated", False) else None
        item.save(update_fields=["is_restored", "restored_at", "restored_by"])

    log_audit(
        actor,
        "RESTORE_RECORD",
        item.model_name,
        item.object_pk,
        f"Restored from Recycle Bin: {item.display_title}",
    )
    if item.model_name in ("LeaveApplication", "DailyAttendance", "LOPRecord", "LeaveCredit", "EmployeeYearLeave"):
        yr = snap.get("year")
        mo = snap.get("month") or 1
        if not yr:
            dt = _parse_d(snap.get("from_date") or snap.get("date"))
            if dt:
                yr, mo = dt.year, dt.month
        if yr:
            refresh_saved_monthly_statement_if_any(int(yr), int(mo))
    return True, f"Restored '{item.display_title}' successfully. Affected balances and reports have been updated."


def permanently_delete_recycle_bin_item(item: RecycleBinItem, actor=None) -> tuple[bool, str]:
    if item.is_permanently_deleted:
        return False, "This item has already been permanently deleted."

    blockers = check_permanent_delete_dependencies(item)
    if blockers:
        return False, "Permanent deletion blocked: " + " ".join(blockers)

    snap = item.snapshot or {}
    with transaction.atomic():
        if item.model_name == "Employee":
            emp = Employee.all_objects.filter(pk=item.object_pk, is_deleted=True).first()
            if emp:
                if emp.photo_filename:
                    p = (settings.PHOTOS_DIR / emp.photo_filename).resolve()
                    if p.is_relative_to(settings.PHOTOS_DIR.resolve()) and p.is_file():
                        p.unlink(missing_ok=True)
                emp.delete()
        elif item.model_name == "EmployeeDocument":
            s_name = snap.get("stored_filename", "")
            if s_name:
                p = (_trash_files_dir() / s_name).resolve()
                if p.is_relative_to(_trash_files_dir().resolve()) and p.is_file():
                    p.unlink(missing_ok=True)

        item.is_permanently_deleted = True
        item.permanently_deleted_at = timezone.now()
        item.save(update_fields=["is_permanently_deleted", "permanently_deleted_at"])

    log_audit(
        actor,
        "PERMANENT_DELETE",
        item.model_name,
        item.object_pk,
        f"Permanently deleted: {item.display_title}",
    )
    return True, f"Permanently deleted '{item.display_title}'."


def get_module_recycle_items(module_key: str, limit: int = 20) -> list[RecycleBinItem]:
    """Fetch active Recycle Bin items for a given module with dependency blocker flags."""
    items = list(
        RecycleBinItem.objects.filter(
            module_key=module_key, is_restored=False, is_permanently_deleted=False
        )[:limit]
    )
    for it in items:
        it.blockers = check_permanent_delete_dependencies(it)
    return items
