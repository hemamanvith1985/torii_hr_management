from pathlib import Path
from django.contrib import messages
from django.http import FileResponse, Http404
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from hr.models import AuditLog, BackupHistory, ImportBatch, SystemSetting
from hr.permissions import admin_required, log_audit
from hr.services.backup import create_backup, restore_backup_from_zip
from hr.services.excel_import import (
    SHEET_TYPE_CHOICES,
    TARGET_FIELD_OPTIONS,
    analyze_workbook,
    execute_staged_import,
    load_staged_meta,
)


@admin_required
def excel_import_view(request):
    today = timezone.localdate()
    staged_meta = None
    import_result = None

    if request.method == "POST":
        step = request.POST.get("step", "analyze")
        if step == "analyze":
            uploaded = request.FILES.get("excel_file")
            default_year = int(request.POST.get("default_year") or today.year)
            if not uploaded:
                messages.error(request, "Please select an Excel (.xlsx or .xls) workbook to preview.")
            elif not (uploaded.name.lower().endswith(".xlsx") or uploaded.name.lower().endswith(".xls")):
                messages.error(request, "Please upload a valid .xlsx or .xls Excel file.")
            else:
                try:
                    staged_meta = analyze_workbook(uploaded, default_year=default_year)
                    messages.info(request, "Workbook analyzed! Review sheet types, column mappings, and warnings below before importing.")
                except Exception as exc:
                    messages.error(request, f"Could not inspect workbook: {exc}")

        elif step == "commit":
            token = (request.POST.get("token") or "").strip()
            meta = load_staged_meta(token)
            if not meta:
                messages.error(request, "Import preview expired. Please upload the workbook again.")
            else:
                allow_overwrite = request.POST.get("allow_overwrite") == "1"
                create_unmatched = request.POST.get("create_unmatched") == "1"
                sheet_configs = {}
                for idx, s in enumerate(meta["sheets"]):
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
                        "ImportBatch",
                        meta["original_filename"],
                        f"Imported workbook '{meta['original_filename']}' (employees={import_result['employees_created']}, leaves={import_result['leaves_created']}, comp_off={import_result['comp_off_created']}, lop={import_result['lop_created']})",
                    )
                    messages.success(request, "Excel import completed! Review the summary and reconciliation notes below.")
                except Exception as exc:
                    messages.error(request, f"Import failed safely (no partial changes saved): {exc}")
                    staged_meta = meta

    batches = ImportBatch.objects.all()[:15]

    return render(
        request,
        "hr/import_export/index.html",
        {
            "staged_meta": staged_meta,
            "import_result": import_result,
            "sheet_type_choices": SHEET_TYPE_CHOICES,
            "target_field_options": TARGET_FIELD_OPTIONS,
            "batches": batches,
            "default_year": today.year,
        },
    )


@admin_required
def backup_restore_view(request):
    sys_settings = SystemSetting.get_solo()

    if request.method == "POST":
        action = request.POST.get("action")
        if action == "manual_backup":
            password = request.POST.get("backup_password") or ""
            include_docs = request.POST.get("include_documents") == "1"
            notes = (request.POST.get("notes") or "").strip()
            try:
                hist = create_backup(
                    backup_type="Manual",
                    actor=request.user,
                    password=password,
                    include_documents=include_docs,
                    notes=notes,
                )
                log_audit(
                    request.user,
                    "BACKUP",
                    "BackupHistory",
                    hist.id,
                    f"Created manual backup '{hist.filename}' (encrypted={hist.is_encrypted})",
                )
                messages.success(request, f"Backup created: {hist.filename}")
            except Exception as exc:
                messages.error(request, f"Backup failed: {exc}")
            return redirect("backup_restore")

        elif action == "restore_existing":
            if request.POST.get("confirm_restore") != "YES":
                messages.error(request, "Please check the confirmation box before restoring a backup.")
                return redirect("backup_restore")
            b_id = request.POST.get("backup_id")
            b_obj = get_object_or_404(BackupHistory, pk=b_id)
            pwd = request.POST.get("restore_password") or ""
            try:
                res = restore_backup_from_zip(Path(b_obj.file_path), password=pwd, actor=request.user)
                log_audit(
                    request.user,
                    "RESTORE_BACKUP",
                    "BackupHistory",
                    b_obj.id,
                    f"Restored from backup '{b_obj.filename}' (pre-restore safety: {res['safety_backup']})",
                )
                messages.success(
                    request,
                    f"Database and documents restored from {b_obj.filename}. Safety snapshot created: {res['safety_backup']}.",
                )
            except Exception as exc:
                messages.error(request, f"Restore failed: {exc}")
            return redirect("backup_restore")

        elif action == "restore_upload":
            if request.POST.get("confirm_restore_upload") != "YES":
                messages.error(request, "Please check the confirmation box before restoring an uploaded backup.")
                return redirect("backup_restore")
            uploaded = request.FILES.get("backup_zip")
            pwd = request.POST.get("upload_password") or ""
            if not uploaded:
                messages.error(request, "Please select a .zip backup archive.")
                return redirect("backup_restore")
            tmp_dest = Path(SystemSetting.get_solo().custom_backup_dir or "")
            from django.conf import settings
            tmp_path = settings.BACKUPS_DIR / f"uploaded_{timezone.localtime().strftime('%Y%m%d_%H%M%S')}.zip"
            with open(tmp_path, "wb") as f:
                for chunk in uploaded.chunks():
                    f.write(chunk)
            try:
                res = restore_backup_from_zip(tmp_path, password=pwd, actor=request.user)
                log_audit(request.user, "RESTORE_BACKUP", "BackupHistory", uploaded.name, f"Restored from uploaded backup {uploaded.name}")
                messages.success(request, f"Restored successfully! Pre-restore snapshot: {res['safety_backup']}.")
            except Exception as exc:
                messages.error(request, f"Restore failed: {exc}")
            return redirect("backup_restore")

    backups = BackupHistory.objects.all()[:50]
    audit_logs = AuditLog.objects.filter(action__in=["BACKUP", "RESTORE_BACKUP"])[:20]

    return render(
        request,
        "hr/backup/index.html",
        {
            "backups": backups,
            "sys_settings": sys_settings,
            "audit_logs": audit_logs,
        },
    )


@admin_required
def download_backup_view(request, backup_id: int):
    b_obj = get_object_or_404(BackupHistory, pk=backup_id)
    p = Path(b_obj.file_path)
    if not p.is_file():
        raise Http404("Backup file not found on disk.")
    return FileResponse(open(p, "rb"), as_attachment=True, filename=b_obj.filename)
