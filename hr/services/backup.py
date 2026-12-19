import os
import shutil
import sqlite3
import tempfile
import zipfile
from pathlib import Path
import pyzipper
from django.conf import settings
from django.db import connections
from django.utils import timezone
from hr.models import BackupHistory, SystemSetting


def _get_target_backup_dir() -> Path:
    sys_settings = SystemSetting.get_solo()
    custom = (sys_settings.custom_backup_dir or "").strip()
    if custom:
        p = Path(custom)
        try:
            p.mkdir(parents=True, exist_ok=True)
            return p
        except OSError:
            pass
    settings.BACKUPS_DIR.mkdir(parents=True, exist_ok=True)
    return settings.BACKUPS_DIR


def _add_dir_to_zip(zf, root_dir: Path, arc_prefix: str):
    if not root_dir.exists():
        return
    for item in root_dir.rglob("*"):
        if item.is_file():
            rel = item.relative_to(root_dir)
            zf.write(item, arcname=f"{arc_prefix}/{rel.as_posix()}")


def create_backup(
    backup_type: str = "Manual",
    actor=None,
    password: str = "",
    include_documents: bool = True,
    notes: str = "",
) -> BackupHistory:
    target_dir = _get_target_backup_dir()
    stamp = timezone.localtime().strftime("%Y%m%d_%H%M%S")
    prefix = backup_type.lower().replace(" ", "_")
    filename = f"torii_hrms_backup_{prefix}_{stamp}.zip"
    dest_path = target_dir / filename

    # Safe online SQLite backup to temp file first
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_db = Path(tmpdir) / "torii_hrms.sqlite3"
        src_conn = sqlite3.connect(str(settings.DB_PATH))
        dst_conn = sqlite3.connect(str(tmp_db))
        try:
            src_conn.backup(dst_conn)
        finally:
            dst_conn.close()
            src_conn.close()

        is_encrypted = bool(password and password.strip())
        if is_encrypted:
            with pyzipper.AESZipFile(
                dest_path,
                "w",
                compression=pyzipper.ZIP_DEFLATED,
                encryption=pyzipper.WZ_AES,
            ) as zf:
                zf.setpassword(password.strip().encode("utf-8"))
                zf.write(tmp_db, arcname="db/torii_hrms.sqlite3")
                if include_documents:
                    _add_dir_to_zip(zf, settings.DOCUMENTS_DIR, "documents")
                    _add_dir_to_zip(zf, settings.PHOTOS_DIR, "photos")
        else:
            with zipfile.ZipFile(dest_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.write(tmp_db, arcname="db/torii_hrms.sqlite3")
                if include_documents:
                    _add_dir_to_zip(zf, settings.DOCUMENTS_DIR, "documents")
                    _add_dir_to_zip(zf, settings.PHOTOS_DIR, "photos")

    size_bytes = dest_path.stat().st_size if dest_path.exists() else 0
    history = BackupHistory.objects.create(
        backup_type=backup_type,
        filename=filename,
        file_path=str(dest_path),
        size_bytes=size_bytes,
        is_encrypted=is_encrypted,
        includes_documents=include_documents,
        created_by=actor if getattr(actor, "is_authenticated", False) else None,
        notes=notes,
    )
    return history


def run_automatic_daily_backup():
    sys_settings = SystemSetting.get_solo()
    today = timezone.localdate()
    if not sys_settings.auto_backup_enabled or sys_settings.last_auto_backup_date == today:
        return None
    if not Path(settings.DB_PATH).exists():
        return None
    history = create_backup(
        backup_type="Auto Daily",
        actor=None,
        password="",
        include_documents=True,
        notes="Automatic daily local backup",
    )
    sys_settings.last_auto_backup_date = today
    sys_settings.save(update_fields=["last_auto_backup_date", "updated_at"])
    return history


def restore_backup_from_zip(zip_path: Path, password: str = "", actor=None) -> dict:
    if not zip_path.exists():
        raise FileNotFoundError("Backup archive file was not found.")

    # Create pre-restore safety snapshot first
    safety = create_backup(
        backup_type="Pre-Restore",
        actor=actor,
        password="",
        include_documents=True,
        notes=f"Automatic safety backup before restoring {zip_path.name}",
    )

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_root = Path(tmpdir)
        pwd_bytes = password.strip().encode("utf-8") if password and password.strip() else None

        try:
            with pyzipper.AESZipFile(zip_path, "r") as zf:
                if pwd_bytes:
                    zf.setpassword(pwd_bytes)
                names = zf.namelist()
                if "db/torii_hrms.sqlite3" not in names:
                    raise ValueError("Invalid backup archive: database file 'db/torii_hrms.sqlite3' not found.")
                for member in names:
                    target = (tmp_root / member).resolve()
                    if not target.is_relative_to(tmp_root.resolve()):
                        raise ValueError("Unsafe path detected inside backup archive.")
                zf.extractall(path=tmp_root, pwd=pwd_bytes)
        except RuntimeError as exc:
            raise ValueError("Incorrect backup password or corrupted archive.") from exc

        extracted_db = tmp_root / "db" / "torii_hrms.sqlite3"
        # Verify SQLite integrity before overwriting live DB
        check_conn = sqlite3.connect(str(extracted_db))
        try:
            res = check_conn.execute("PRAGMA integrity_check;").fetchone()
            if not res or res[0].lower() != "ok":
                raise ValueError("Backup SQLite integrity check failed.")
        finally:
            check_conn.close()

        # Close Django connections so Windows unlocks the SQLite file
        connections.close_all()

        shutil.copy2(extracted_db, settings.DB_PATH)

        extracted_docs = tmp_root / "documents"
        if extracted_docs.exists():
            for item in extracted_docs.rglob("*"):
                if item.is_file():
                    rel = item.relative_to(extracted_docs)
                    dest = settings.DOCUMENTS_DIR / rel
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(item, dest)

        extracted_photos = tmp_root / "photos"
        if extracted_photos.exists():
            for item in extracted_photos.rglob("*"):
                if item.is_file():
                    rel = item.relative_to(extracted_photos)
                    dest = settings.PHOTOS_DIR / rel
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(item, dest)

    return {"safety_backup": safety.filename}
