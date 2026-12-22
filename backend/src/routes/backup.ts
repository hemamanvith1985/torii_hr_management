import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { getDb, getPaths } from "../db/connection.js";
import { createBackup, restoreBackupFromFile } from "../services/backup.js";
import { checkPermanentDeleteDependencies } from "../services/recycleBin.js";
import { logAudit } from "../utils/audit.js";
import { requireAdmin } from "../utils/auth.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

router.get("/", requireAdmin, (_req, res) => {
  const db = getDb();
  const paths = getPaths();
  const sys = db.prepare("SELECT * FROM hr_systemsetting WHERE id = 1").get();
  const history = db.prepare("SELECT * FROM hr_backuphistory ORDER BY created_at DESC LIMIT 40").all();
  const deletedItems = (
    db
      .prepare(
        `SELECT * FROM hr_recyclebinitem
         WHERE is_restored = 0 AND is_permanently_deleted = 0
         ORDER BY deleted_at DESC, id DESC LIMIT 100`
      )
      .all() as Array<Record<string, any>>
  ).map((it) => ({
    ...it,
    blockers: checkPermanentDeleteDependencies(it),
  }));

  res.json({
    history,
    deleted_items: deletedItems,
    sys_settings: sys,
    backups_dir: paths.backupsDir,
    data_dir: paths.dataDir,
  });
});

router.post("/create", requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    const hist = await createBackup({
      backupType: "Manual",
      actorId: req.hrUser!.id,
      password: String(b.password || ""),
      includeDocuments: b.include_documents !== false,
      notes: String(b.notes || ""),
    });
    logAudit(req.hrUser, "BACKUP", "BackupHistory", hist.id, `Created backup ${hist.filename} (encrypted=${Boolean(hist.is_encrypted)})`);
    res.status(201).json({ ok: true, backup: hist });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "Backup creation failed." });
  }
});

router.get("/:id/download", requireAdmin, (req, res) => {
  const db = getDb();
  const item = db.prepare("SELECT * FROM hr_backuphistory WHERE id = ?").get(Number(req.params.id)) as Record<string, any> | undefined;
  if (!item || !fs.existsSync(item.file_path)) {
    res.status(404).json({ error: "Backup file not found on disk." });
    return;
  }
  res.download(item.file_path, item.filename);
});

router.post("/restore", requireAdmin, upload.single("backup_file"), async (req, res) => {
  const db = getDb();
  const b = req.body || {};
  if (!b.confirm_restore || b.confirm_restore === "false") {
    res.status(400).json({ error: "Please confirm backup restore before proceeding." });
    return;
  }
  const password = String(b.restore_password || "");
  try {
    let targetPath = "";
    let tmpFile = "";
    if (req.file) {
      tmpFile = path.join(os.tmpdir(), `torii_upload_${Date.now()}.zip`);
      fs.writeFileSync(tmpFile, req.file.buffer);
      targetPath = tmpFile;
    } else if (b.backup_id) {
      const item = db.prepare("SELECT * FROM hr_backuphistory WHERE id = ?").get(Number(b.backup_id)) as Record<string, any> | undefined;
      if (!item) {
        res.status(404).json({ error: "Backup entry not found." });
        return;
      }
      targetPath = item.file_path;
    } else {
      res.status(400).json({ error: "Select a backup from history or upload a backup ZIP file." });
      return;
    }

    const result = await restoreBackupFromFile(targetPath, password, req.hrUser!.id);
    if (tmpFile && fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    logAudit(req.hrUser, "RESTORE_BACKUP", "BackupHistory", b.backup_id || "upload", `Restored backup (${path.basename(targetPath)})`);
    res.json({ ok: true, ...result });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "Restore failed." });
  }
});

export default router;
