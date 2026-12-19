import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import Database from "better-sqlite3";
import { closeDb, getDb, getPaths } from "../db/connection.js";
import { nowIso, todayIso } from "../utils/format.js";

function getTargetBackupDir(): string {
  const db = getDb();
  const paths = getPaths();
  const sys = db.prepare("SELECT custom_backup_dir FROM hr_systemsetting WHERE id = 1").get() as
    | { custom_backup_dir?: string }
    | undefined;
  const custom = (sys?.custom_backup_dir || "").trim();
  if (custom) {
    try {
      fs.mkdirSync(custom, { recursive: true });
      return custom;
    } catch {
      // fall back to default backup directory
    }
  }
  fs.mkdirSync(paths.backupsDir, { recursive: true });
  return paths.backupsDir;
}

function addDirToZip(zip: AdmZip, rootDir: string, arcPrefix: string): void {
  if (!fs.existsSync(rootDir)) return;
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(rootDir, full).replace(/\\/g, "/");
        const relDir = path.dirname(rel);
        const zipFolder = relDir === "." ? arcPrefix : `${arcPrefix}/${relDir}`;
        zip.addLocalFile(full, zipFolder, path.basename(full));
      }
    }
  };
  walk(rootDir);
}

function encryptBuffer(plain: Buffer, password: string): Buffer {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(password, salt, 32);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from("TORIIAES1"), salt, iv, tag, encrypted]);
}

function decryptBuffer(data: Buffer, password: string): Buffer {
  const magic = data.subarray(0, 9).toString("utf-8");
  if (magic !== "TORIIAES1") throw new Error("Not an encrypted Torii backup archive.");
  const salt = data.subarray(9, 25);
  const iv = data.subarray(25, 37);
  const tag = data.subarray(37, 53);
  const payload = data.subarray(53);
  const key = crypto.scryptSync(password, salt, 32);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(payload), decipher.final()]);
}

export async function createBackup(opts: {
  backupType?: string;
  actorId?: number | null;
  password?: string;
  includeDocuments?: boolean;
  notes?: string;
}) {
  const db = getDb();
  const paths = getPaths();
  const backupType = opts.backupType || "Manual";
  const includeDocs = opts.includeDocuments !== false;
  const pwd = (opts.password || "").trim();
  const isEncrypted = Boolean(pwd);
  const targetDir = getTargetBackupDir();
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 15);
  const prefix = backupType.toLowerCase().replace(/\s+/g, "_");
  const filename = `torii_hrms_backup_${prefix}_${stamp}${isEncrypted ? ".enc.zip" : ".zip"}`;
  const destPath = path.join(targetDir, filename);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "torii-bak-"));
  try {
    const tmpDb = path.join(tmpDir, "torii_hrms.sqlite3");
    await db.backup(tmpDb);

    const zip = new AdmZip();
    zip.addLocalFile(tmpDb, "db", "torii_hrms.sqlite3");
    if (includeDocs) {
      addDirToZip(zip, paths.documentsDir, "documents");
      addDirToZip(zip, paths.photosDir, "photos");
    }
    const zipBuffer = zip.toBuffer();
    if (isEncrypted) {
      fs.writeFileSync(destPath, encryptBuffer(zipBuffer, pwd));
    } else {
      fs.writeFileSync(destPath, zipBuffer);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const sizeBytes = fs.existsSync(destPath) ? fs.statSync(destPath).size : 0;
  const now = nowIso();
  const res = db
    .prepare(
      `INSERT INTO hr_backuphistory (backup_type, filename, file_path, size_bytes, is_encrypted, includes_documents, notes, created_by_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(backupType, filename, destPath, sizeBytes, isEncrypted ? 1 : 0, includeDocs ? 1 : 0, opts.notes || "", opts.actorId ?? null, now);

  return db.prepare("SELECT * FROM hr_backuphistory WHERE id = ?").get(Number(res.lastInsertRowid)) as Record<string, any>;
}

export async function runAutomaticDailyBackup() {
  const db = getDb();
  const paths = getPaths();
  const today = todayIso();
  const sys = db.prepare("SELECT auto_backup_enabled, last_auto_backup_date FROM hr_systemsetting WHERE id = 1").get() as
    | { auto_backup_enabled?: number; last_auto_backup_date?: string | null }
    | undefined;
  if (!sys?.auto_backup_enabled || sys.last_auto_backup_date === today) return null;
  if (!fs.existsSync(paths.dbPath)) return null;
  const history = await createBackup({
    backupType: "Auto Daily",
    actorId: null,
    password: "",
    includeDocuments: true,
    notes: "Automatic daily local backup",
  });
  db.prepare("UPDATE hr_systemsetting SET last_auto_backup_date = ?, updated_at = ? WHERE id = 1").run(today, nowIso());
  return history;
}

export async function restoreBackupFromFile(archivePath: string, password = "", actorId: number | null = null) {
  if (!fs.existsSync(archivePath)) {
    throw new Error("Backup archive file was not found.");
  }

  const safety = await createBackup({
    backupType: "Pre-Restore",
    actorId,
    password: "",
    includeDocuments: true,
    notes: `Automatic safety backup before restoring ${path.basename(archivePath)}`,
  });

  const raw = fs.readFileSync(archivePath);
  let zipBuf: Buffer;
  const isEncHeader = raw.subarray(0, 9).toString("utf-8") === "TORIIAES1";
  if (isEncHeader) {
    if (!password.trim()) throw new Error("This backup is encrypted. Please enter its backup password.");
    try {
      zipBuf = decryptBuffer(raw, password.trim());
    } catch {
      throw new Error("Incorrect backup password or corrupted archive.");
    }
  } else {
    zipBuf = raw;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "torii-restore-"));
  try {
    const zip = new AdmZip(zipBuf);
    const entries = zip.getEntries();
    const dbEntry = entries.find((e) => e.entryName === "db/torii_hrms.sqlite3");
    if (!dbEntry) {
      throw new Error("Invalid backup archive: database file 'db/torii_hrms.sqlite3' not found.");
    }
    for (const entry of entries) {
      const target = path.resolve(tmpDir, entry.entryName);
      if (!target.startsWith(path.resolve(tmpDir))) {
        throw new Error("Unsafe path detected inside backup archive.");
      }
    }
    zip.extractAllTo(tmpDir, true);

    const extractedDb = path.join(tmpDir, "db", "torii_hrms.sqlite3");
    const check = new Database(extractedDb, { readonly: true });
    try {
      const res = check.pragma("integrity_check") as Array<{ integrity_check?: string }>;
      if (!res?.[0] || String(res[0].integrity_check).toLowerCase() !== "ok") {
        throw new Error("Backup SQLite integrity check failed.");
      }
    } finally {
      check.close();
    }

    const paths = getPaths();
    closeDb();
    fs.copyFileSync(extractedDb, paths.dbPath);

    // Reopen fresh DB and merge safety history record
    const newDb = getDb();
    const docsSrc = path.join(tmpDir, "documents");
    if (fs.existsSync(docsSrc)) {
      fs.cpSync(docsSrc, paths.documentsDir, { recursive: true, force: true });
    }
    const photosSrc = path.join(tmpDir, "photos");
    if (fs.existsSync(photosSrc)) {
      fs.cpSync(photosSrc, paths.photosDir, { recursive: true, force: true });
    }

    const exists = newDb.prepare("SELECT id FROM hr_backuphistory WHERE filename = ?").get(safety.filename);
    if (!exists) {
      newDb
        .prepare(
          `INSERT INTO hr_backuphistory (backup_type, filename, file_path, size_bytes, is_encrypted, includes_documents, notes, created_by_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          safety.backup_type,
          safety.filename,
          safety.file_path,
          safety.size_bytes,
          safety.is_encrypted,
          safety.includes_documents,
          safety.notes,
          actorId,
          safety.created_at
        );
    }

    return { safety_backup: safety.filename };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
