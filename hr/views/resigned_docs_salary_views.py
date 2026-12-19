import uuid
from decimal import Decimal
from pathlib import Path
from django.conf import settings
from django.contrib import messages
from django.db import transaction
from django.db.models import Sum
from django.http import FileResponse, Http404
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from hr.forms import EmployeeDocumentForm, ResignedEmployeeForm, SalaryDetailForm
from hr.models import (
    Employee,
    EmployeeDocument,
    LOPRecord,
    ResignedEmployee,
    SalaryDetail,
    SalaryRevision,
)
from hr.permissions import admin_required, get_user_profile, log_audit, module_access_required
from hr.services.recycle_bin import (
    get_module_recycle_items,
    soft_delete_document,
    soft_delete_resigned,
    soft_delete_salary,
)

ALLOWED_DOC_EXTS = {".pdf", ".jpg", ".jpeg", ".png", ".doc", ".docx", ".xls", ".xlsx", ".txt"}


@module_access_required("resigned")
def resigned_list_view(request):
    profile = get_user_profile(request.user)
    is_admin = bool(profile and profile.is_admin)
    search = (request.GET.get("q") or "").strip()

    if request.method == "POST":
        if not is_admin:
            messages.error(request, "Only HR Administrators can record or update resignations.")
            return redirect("resigned_list")
        form = ResignedEmployeeForm(request.POST)
        if form.is_valid():
            cd = form.cleaned_data
            emp = cd["employee"]
            with transaction.atomic():
                res, _ = ResignedEmployee.objects.update_or_create(
                    employee=emp,
                    defaults={
                        "resignation_date": cd.get("resignation_date"),
                        "last_working_date": cd.get("last_working_date"),
                        "notice_period_served": cd.get("notice_period_served", ""),
                        "reason_for_resignation": cd.get("reason_for_resignation", ""),
                        "handover_status": cd.get("handover_status", "Pending"),
                        "assets_returned": cd.get("assets_returned", "Pending"),
                        "experience_letter_status": cd.get("experience_letter_status", "Pending"),
                        "relieving_letter_status": cd.get("relieving_letter_status", "Pending"),
                        "fnf_settlement_status": cd.get("fnf_settlement_status", "Pending"),
                        "remarks": cd.get("remarks", ""),
                    },
                )
                emp.employee_status = "Resigned"
                emp.save(update_fields=["employee_status", "updated_at"])
            log_audit(
                request.user,
                "UPDATE",
                "ResignedEmployee",
                emp.employee_id,
                f"Marked {emp.employee_id} - {emp.full_name} as Resigned (historical records preserved)",
            )
            messages.success(request, f"{emp.full_name} moved to Resigned Employees with all historical records preserved.")
            return redirect("resigned_list")
    else:
        form = ResignedEmployeeForm()
        form.fields["employee"].queryset = Employee.objects.filter(is_archived=False).order_by("full_name")

    qs = ResignedEmployee.objects.select_related("employee").all()
    if search:
        qs = qs.filter(employee__full_name__icontains=search) | qs.filter(employee__employee_id__icontains=search)

    return render(
        request,
        "hr/resigned/index.html",
        {
            "resigned_records": qs.order_by("-last_working_date", "employee__full_name"),
            "form": form,
            "search_query": search,
            "module_deleted": get_module_recycle_items("resigned"),
        },
    )


@admin_required
def resigned_edit_view(request, res_id: int):
    res = get_object_or_404(ResignedEmployee, pk=res_id)
    if request.method == "POST":
        form = ResignedEmployeeForm(request.POST, instance=res)
        if form.is_valid():
            form.save()
            log_audit(request.user, "UPDATE", "ResignedEmployee", res.employee.employee_id, f"Updated resignation checklist for {res.employee.employee_id}")
            messages.success(request, "Resigned employee record updated.")
            return redirect("resigned_list")
    else:
        form = ResignedEmployeeForm(instance=res)
    return render(request, "hr/resigned/edit.html", {"form": form, "record": res})


@admin_required
def resigned_delete_view(request, res_id: int):
    res = get_object_or_404(ResignedEmployee, pk=res_id)
    if request.method == "POST":
        soft_delete_resigned(res, actor=request.user)
        messages.success(request, "Resigned employee record moved to Recycle Bin and status reverted to Active.")
    return redirect("resigned_list")


@module_access_required("documents")
def documents_view(request):
    profile = get_user_profile(request.user)
    is_admin = bool(profile and profile.is_admin)
    search = (request.GET.get("q") or "").strip()
    status_filter = (request.GET.get("status") or "").strip()

    if request.method == "POST":
        if not is_admin:
            messages.error(request, "Only HR Administrators can upload or modify employee documents.")
            return redirect("documents")
        form = EmployeeDocumentForm(request.POST, request.FILES)
        if form.is_valid():
            doc = form.save(commit=False)
            uploaded = form.cleaned_data.get("file")
            if uploaded:
                ext = Path(uploaded.name).suffix.lower()
                if ext not in ALLOWED_DOC_EXTS:
                    form.add_error("file", f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_DOC_EXTS))}")
                    return render(request, "hr/documents/index.html", {"form": form, "documents": EmployeeDocument.objects.select_related("employee").all()})
                stored_name = f"{uuid.uuid4().hex}{ext}"
                dest = settings.DOCUMENTS_DIR / stored_name
                with open(dest, "wb") as f:
                    for chunk in uploaded.chunks():
                        f.write(chunk)
                doc.stored_filename = stored_name
                doc.original_filename = uploaded.name[:240]
                doc.file_size = uploaded.size
                if doc.status == "Pending":
                    doc.status = "Submitted"
            doc.uploaded_by = request.user
            doc.save()
            log_audit(
                request.user,
                "DOCUMENT_UPLOAD",
                "EmployeeDocument",
                doc.id,
                f"Saved document '{doc.category}' ({doc.status}) for {doc.employee.employee_id}",
            )
            messages.success(request, "Employee document record saved.")
            return redirect("documents")
    else:
        form = EmployeeDocumentForm()
        form.fields["employee"].queryset = Employee.objects.filter(is_archived=False).order_by("full_name")

    qs = EmployeeDocument.objects.select_related("employee").all()
    if search:
        qs = qs.filter(employee__full_name__icontains=search) | qs.filter(employee__employee_id__icontains=search)
    if status_filter:
        qs = qs.filter(status=status_filter)

    return render(
        request,
        "hr/documents/index.html",
        {
            "form": form,
            "documents": qs.order_by("employee__full_name", "category"),
            "search_query": search,
            "status_filter": status_filter,
            "status_choices": EmployeeDocument.STATUS_CHOICES,
            "module_deleted": get_module_recycle_items("documents"),
        },
    )


@admin_required
def document_edit_view(request, doc_id: int):
    doc = get_object_or_404(EmployeeDocument, pk=doc_id)
    if request.method == "POST":
        form = EmployeeDocumentForm(request.POST, request.FILES, instance=doc)
        if form.is_valid():
            updated = form.save(commit=False)
            uploaded = form.cleaned_data.get("file")
            if uploaded:
                ext = Path(uploaded.name).suffix.lower()
                if ext not in ALLOWED_DOC_EXTS:
                    form.add_error("file", f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_DOC_EXTS))}")
                    return render(request, "hr/documents/edit.html", {"form": form, "doc": doc})
                stored_name = f"{uuid.uuid4().hex}{ext}"
                dest = settings.DOCUMENTS_DIR / stored_name
                with open(dest, "wb") as f:
                    for chunk in uploaded.chunks():
                        f.write(chunk)
                updated.stored_filename = stored_name
                updated.original_filename = uploaded.name[:240]
                updated.file_size = uploaded.size
            updated.save()
            log_audit(
                request.user,
                "UPDATE",
                "EmployeeDocument",
                updated.id,
                f"Edited document #{updated.id} ({updated.category}) for {updated.employee.employee_id}",
            )
            messages.success(request, "Employee document updated.")
            return redirect("documents")
    else:
        form = EmployeeDocumentForm(instance=doc)
    return render(request, "hr/documents/edit.html", {"form": form, "doc": doc})


@admin_required
def document_delete_view(request, doc_id: int):
    doc = get_object_or_404(EmployeeDocument, pk=doc_id)
    if request.method == "POST":
        soft_delete_document(doc, actor=request.user)
        messages.success(request, "Employee document moved to Recycle Bin.")
    return redirect("documents")


@admin_required
def document_status_update_view(request, doc_id: int):
    doc = get_object_or_404(EmployeeDocument, pk=doc_id)
    if request.method == "POST":
        new_status = request.POST.get("status")
        if new_status in dict(EmployeeDocument.STATUS_CHOICES):
            doc.status = new_status
            doc.save(update_fields=["status", "updated_at"])
            log_audit(request.user, "UPDATE", "EmployeeDocument", doc.id, f"Updated document #{doc.id} status to {new_status}")
            messages.success(request, "Document status updated.")
    return redirect("documents")


@admin_required
def document_download_view(request, doc_id: int):
    doc = get_object_or_404(EmployeeDocument, pk=doc_id)
    if not doc.stored_filename:
        raise Http404("No file attached to this document entry.")
    target = (settings.DOCUMENTS_DIR / doc.stored_filename).resolve()
    if not target.is_relative_to(settings.DOCUMENTS_DIR.resolve()) or not target.is_file():
        raise Http404("Document file not found on disk.")
    log_audit(request.user, "DOCUMENT_DOWNLOAD", "EmployeeDocument", doc.id, f"Downloaded document '{doc.category}' for {doc.employee.employee_id}")
    as_att = request.GET.get("inline") != "1"
    return FileResponse(open(target, "rb"), as_attachment=as_att, filename=doc.original_filename or doc.stored_filename)


@admin_required
def salary_details_view(request):
    today = timezone.localdate()
    year = int(request.GET.get("year") or today.year)
    month = int(request.GET.get("month") or today.month)
    search = (request.GET.get("q") or "").strip()

    if request.method == "POST":
        form = SalaryDetailForm(request.POST)
        if form.is_valid():
            cd = form.cleaned_data
            emp = cd["employee"]
            existing = SalaryDetail.objects.filter(employee=emp).first()
            with transaction.atomic():
                if existing and (
                    existing.monthly_salary != cd["monthly_salary"]
                    or existing.annual_ctc != cd["annual_ctc"]
                ):
                    SalaryRevision.objects.create(
                        employee=emp,
                        previous_monthly_salary=existing.monthly_salary,
                        new_monthly_salary=cd["monthly_salary"],
                        previous_annual_ctc=existing.annual_ctc,
                        new_annual_ctc=cd["annual_ctc"],
                        effective_date=cd["effective_date"],
                        remarks=cd["remarks"],
                        changed_by=request.user,
                    )
                elif not existing:
                    SalaryRevision.objects.create(
                        employee=emp,
                        previous_monthly_salary=Decimal("0.00"),
                        new_monthly_salary=cd["monthly_salary"],
                        previous_annual_ctc=Decimal("0.00"),
                        new_annual_ctc=cd["annual_ctc"],
                        effective_date=cd["effective_date"],
                        remarks="Initial salary record",
                        changed_by=request.user,
                    )

                SalaryDetail.objects.update_or_create(
                    employee=emp,
                    defaults={
                        "monthly_salary": cd["monthly_salary"],
                        "annual_ctc": cd["annual_ctc"],
                        "effective_date": cd["effective_date"],
                        "remarks": cd["remarks"],
                        "updated_by": request.user,
                    },
                )
            log_audit(request.user, "UPDATE", "SalaryDetail", emp.employee_id, f"Updated salary configuration for {emp.employee_id}")
            messages.success(request, f"Salary details saved for {emp.full_name}.")
            return redirect("salary_details")
    else:
        form = SalaryDetailForm(initial={"effective_date": today})
        form.fields["employee"].queryset = Employee.objects.filter(is_archived=False).order_by("full_name")

    emps = Employee.objects.filter(is_archived=False).order_by("full_name")
    if search:
        emps = emps.filter(full_name__icontains=search) | emps.filter(employee_id__icontains=search)

    salary_rows = []
    for emp in emps:
        sal = getattr(emp, "salary_detail", None)
        lop_m = LOPRecord.objects.filter(employee=emp, year=year, month=month).aggregate(total=Sum("days"))["total"] or Decimal("0.00")
        salary_rows.append({"employee": emp, "salary": sal, "monthly_lop": lop_m})

    revisions = SalaryRevision.objects.select_related("employee").all()[:50]
    months = [(m, timezone.datetime(2026, m, 1).strftime("%B")) for m in range(1, 13)]

    return render(
        request,
        "hr/salary/index.html",
        {
            "form": form,
            "salary_rows": salary_rows,
            "revisions": revisions,
            "selected_year": year,
            "selected_month": month,
            "months": months,
            "search_query": search,
            "module_deleted": get_module_recycle_items("salary"),
        },
    )


@admin_required
def salary_edit_view(request, sal_id: int):
    sal = get_object_or_404(SalaryDetail.objects.select_related("employee"), pk=sal_id)
    if request.method == "POST":
        form = SalaryDetailForm(request.POST, instance=sal)
        if form.is_valid():
            cd = form.cleaned_data
            prev_m, prev_c = sal.monthly_salary, sal.annual_ctc
            with transaction.atomic():
                if prev_m != cd["monthly_salary"] or prev_c != cd["annual_ctc"]:
                    SalaryRevision.objects.create(
                        employee=sal.employee,
                        previous_monthly_salary=prev_m,
                        new_monthly_salary=cd["monthly_salary"],
                        previous_annual_ctc=prev_c,
                        new_annual_ctc=cd["annual_ctc"],
                        effective_date=cd["effective_date"],
                        remarks=cd["remarks"],
                        changed_by=request.user,
                    )
                updated = form.save(commit=False)
                updated.updated_by = request.user
                updated.save()
            log_audit(request.user, "UPDATE", "SalaryDetail", sal.employee.employee_id, f"Edited salary details for {sal.employee.employee_id}")
            messages.success(request, f"Salary details updated for {sal.employee.full_name}.")
            return redirect("salary_details")
    else:
        form = SalaryDetailForm(instance=sal)
    return render(request, "hr/salary/edit.html", {"form": form, "salary": sal})


@admin_required
def salary_delete_view(request, sal_id: int):
    sal = get_object_or_404(SalaryDetail, pk=sal_id)
    if request.method == "POST":
        soft_delete_salary(sal, actor=request.user)
        messages.success(request, "Salary details moved to Recycle Bin.")
    return redirect("salary_details")
