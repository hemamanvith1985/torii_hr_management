import uuid
from pathlib import Path
from django.conf import settings
from django.contrib import messages
from django.db.models import Q
from django.http import FileResponse, Http404
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from PIL import Image
from hr.forms import EmployeeForm
from hr.models import Employee
from hr.permissions import admin_required, get_user_profile, log_audit, module_access_required
from hr.services.leave_engine import get_comp_off_summary, get_employee_leave_balance
from hr.services.recycle_bin import get_module_recycle_items, soft_delete_employee
from hr.services.reports import export_excel_response, generate_report_dataset


def _save_employee_photo(uploaded_file) -> str:
    img = Image.open(uploaded_file)
    img.verify()
    ext = Path(uploaded_file.name).suffix.lower()
    if ext not in (".jpg", ".jpeg", ".png", ".webp"):
        ext = ".jpg"
    fname = f"{uuid.uuid4().hex}{ext}"
    dest = settings.PHOTOS_DIR / fname
    uploaded_file.seek(0)
    with open(dest, "wb") as f:
        for chunk in uploaded_file.chunks():
            f.write(chunk)
    return fname


@module_access_required("employees")
def employee_list_view(request):
    search = (request.GET.get("q") or "").strip()
    dept = (request.GET.get("department") or "").strip()
    desig = (request.GET.get("designation") or "").strip()
    status = (request.GET.get("status") or "").strip()
    show_archived = request.GET.get("archived") == "1"

    qs = Employee.objects.filter(is_archived=show_archived)
    if search:
        qs = qs.filter(
            Q(employee_id__icontains=search)
            | Q(faculty_id__icontains=search)
            | Q(full_name__icontains=search)
            | Q(torii_email__icontains=search)
            | Q(mobile_number__icontains=search)
        )
    if dept:
        qs = qs.filter(department__iexact=dept)
    if desig:
        qs = qs.filter(designation__iexact=desig)
    if status:
        qs = qs.filter(employee_status=status)

    departments = (
        Employee.objects.exclude(department="")
        .values_list("department", flat=True)
        .distinct()
        .order_by("department")
    )
    designations = (
        Employee.objects.exclude(designation="")
        .values_list("designation", flat=True)
        .distinct()
        .order_by("designation")
    )

    if request.GET.get("export") == "excel":
        profile = get_user_profile(request.user)
        title, headers, rows = generate_report_dataset(
            "employee_master",
            {"employee_name": search, "department": dept},
            is_admin=bool(profile and profile.is_admin),
        )
        log_audit(request.user, "EXPORT", "Employee", "", f"Exported Employee Master ({len(rows)} rows)")
        return export_excel_response(title, headers, rows, "torii_employees.xlsx")

    return render(
        request,
        "hr/employees/list.html",
        {
            "employees": qs.order_by("full_name", "employee_id"),
            "departments": departments,
            "designations": designations,
            "filters": {
                "q": search,
                "department": dept,
                "designation": desig,
                "status": status,
                "archived": show_archived,
            },
            "module_deleted": get_module_recycle_items("employees"),
        },
    )


@admin_required
def employee_create_view(request):
    if request.method == "POST":
        form = EmployeeForm(request.POST, request.FILES)
        if form.is_valid():
            emp = form.save(commit=False)
            photo = form.cleaned_data.get("photo_file")
            if photo:
                try:
                    emp.photo_filename = _save_employee_photo(photo)
                except Exception:
                    form.add_error("photo_file", "Invalid image file.")
                    return render(request, "hr/employees/form.html", {"form": form, "mode": "Add"})
            emp.save()
            log_audit(request.user, "CREATE", "Employee", emp.employee_id, f"Added employee {emp.employee_id} - {emp.full_name}")
            messages.success(request, f"Employee {emp.full_name} ({emp.employee_id}) added.")
            return redirect("employee_detail", emp_id=emp.pk)
    else:
        form = EmployeeForm()
    return render(request, "hr/employees/form.html", {"form": form, "mode": "Add"})


@admin_required
def employee_edit_view(request, emp_id: int):
    emp = get_object_or_404(Employee, pk=emp_id)
    if request.method == "POST":
        form = EmployeeForm(request.POST, request.FILES, instance=emp)
        if form.is_valid():
            updated = form.save(commit=False)
            photo = form.cleaned_data.get("photo_file")
            if photo:
                try:
                    updated.photo_filename = _save_employee_photo(photo)
                except Exception:
                    form.add_error("photo_file", "Invalid image file.")
                    return render(request, "hr/employees/form.html", {"form": form, "mode": "Edit", "employee": emp})
            updated.save()
            log_audit(request.user, "UPDATE", "Employee", updated.employee_id, f"Updated employee {updated.employee_id} - {updated.full_name}")
            messages.success(request, f"Employee {updated.full_name} updated.")
            return redirect("employee_detail", emp_id=updated.pk)
    else:
        form = EmployeeForm(instance=emp)
    return render(request, "hr/employees/form.html", {"form": form, "mode": "Edit", "employee": emp})


@module_access_required("employees")
def employee_detail_view(request, emp_id: int):
    emp = get_object_or_404(Employee, pk=emp_id)
    year = int(request.GET.get("year") or timezone.localdate().year)
    cl_bal = get_employee_leave_balance(emp, "CL", year)
    el_bal = get_employee_leave_balance(emp, "EL", year)
    co_bal = get_comp_off_summary(emp)
    leave_history = emp.leave_applications.all()[:30]
    attendance_history = emp.attendance_records.all()[:30]
    lop_history = emp.lop_records.all()[:30]
    documents = emp.documents.all()

    return render(
        request,
        "hr/employees/detail.html",
        {
            "employee": emp,
            "selected_year": year,
            "cl_bal": cl_bal,
            "el_bal": el_bal,
            "co_bal": co_bal,
            "leave_history": leave_history,
            "attendance_history": attendance_history,
            "lop_history": lop_history,
            "documents": documents,
        },
    )


@module_access_required("employees")
def employee_photo_view(request, emp_id: int):
    emp = get_object_or_404(Employee, pk=emp_id)
    if not emp.photo_filename:
        raise Http404("No photo uploaded.")
    target = (settings.PHOTOS_DIR / emp.photo_filename).resolve()
    if not target.is_relative_to(settings.PHOTOS_DIR.resolve()) or not target.is_file():
        raise Http404("Photo not found.")
    return FileResponse(open(target, "rb"))


@admin_required
def employee_archive_toggle_view(request, emp_id: int):
    emp = get_object_or_404(Employee, pk=emp_id)
    if request.method == "POST":
        emp.is_archived = not emp.is_archived
        emp.archived_at = timezone.now() if emp.is_archived else None
        emp.save(update_fields=["is_archived", "archived_at", "updated_at"])
        action = "ARCHIVE" if emp.is_archived else "RESTORE_RECORD"
        log_audit(
            request.user,
            action,
            "Employee",
            emp.employee_id,
            f"{'Archived' if emp.is_archived else 'Restored'} employee {emp.employee_id} - {emp.full_name}",
        )
        messages.success(
            request,
            f"Employee {emp.full_name} {'archived (historical records preserved)' if emp.is_archived else 'restored'}.",
        )
    return redirect("employee_list")


@admin_required
def employee_delete_view(request, emp_id: int):
    emp = get_object_or_404(Employee, pk=emp_id)
    if request.method == "POST":
        soft_delete_employee(emp, actor=request.user)
        messages.success(
            request,
            f"Employee {emp.full_name} ({emp.employee_id}) moved to Recycle Bin. You can restore or permanently delete from Recycle Bin.",
        )
    return redirect("employee_list")
