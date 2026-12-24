import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface AppPaths {
  dataDir: string;
  dbPath: string;
  documentsDir: string;
  photosDir: string;
  backupsDir: string;
  logsDir: string;
  importStagingDir: string;
  trashFilesDir: string;
}

export function resolveDataDir(): string {
  const custom = (process.env.TORII_HR_DATA_DIR || "").trim();
  if (custom) {
    return path.resolve(custom);
  }
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localAppData, "ToriiHRMS");
}

export function getAppPaths(): AppPaths {
  const dataDir = resolveDataDir();
  const paths: AppPaths = {
    dataDir,
    dbPath: path.join(dataDir, "db", "torii_hrms.sqlite3"),
    documentsDir: path.join(dataDir, "documents"),
    photosDir: path.join(dataDir, "photos"),
    backupsDir: path.join(dataDir, "backups"),
    logsDir: path.join(dataDir, "logs"),
    importStagingDir: path.join(dataDir, "import_staging"),
    trashFilesDir: path.join(dataDir, "recycle_bin_files"),
  };

  for (const dir of [
    path.dirname(paths.dbPath),
    paths.documentsDir,
    paths.photosDir,
    paths.backupsDir,
    paths.logsDir,
    paths.importStagingDir,
    paths.trashFilesDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return paths;
}

export function getSecretKey(dataDir: string): string {
  const envKey = (process.env.TORII_SECRET_KEY || "").trim();
  if (envKey) return envKey;
  const keyFile = path.join(dataDir, "secret.key");
  if (fs.existsSync(keyFile)) {
    const content = fs.readFileSync(keyFile, "utf-8").trim();
    if (content.length >= 32) return content;
  }
  const generated = crypto.randomBytes(48).toString("base64url");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(keyFile, generated, "utf-8");
  return generated;
}

const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function formatRandomCode(groups = 3, groupLen = 4, prefix = "TORII"): string {
  const bytes = crypto.randomBytes(groups * groupLen);
  const parts: string[] = [];
  for (let g = 0; g < groups; g += 1) {
    let chunk = "";
    for (let i = 0; i < groupLen; i += 1) {
      chunk += RECOVERY_ALPHABET[bytes[g * groupLen + i] % RECOVERY_ALPHABET.length];
    }
    parts.push(chunk);
  }
  return prefix ? `${prefix}-${parts.join("-")}` : parts.join("-");
}

function parseRecoveryCodeContent(raw: string): string {
  const match = raw.match(/TORII-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/i);
  if (match) return match[0].toUpperCase();
  return raw.trim().toUpperCase();
}

function writeRecoveryCodeFile(filePath: string, code: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const body = [
    "TORIIMINDS HRM SYSTEM — LOCAL PASSWORD RECOVERY CODE",
    "====================================================",
    "Keep this file private on your computer. Use the code below in",
    "\"Forgot Password?\" on the login screen to reset or regenerate a password.",
    "",
    `RECOVERY CODE: ${code}`,
    "",
  ].join("\r\n");
  fs.writeFileSync(filePath, body, "utf-8");
}

export function getOrCreateRecoveryCode(dataDir = resolveDataDir()): string {
  const filePath = path.join(dataDir, "RECOVERY_CODE.txt");
  if (fs.existsSync(filePath)) {
    const parsed = parseRecoveryCodeContent(fs.readFileSync(filePath, "utf-8"));
    if (/^TORII-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(parsed)) {
      return parsed;
    }
  }
  const code = formatRandomCode(3, 4, "TORII");
  writeRecoveryCodeFile(filePath, code);
  return code;
}

export function rotateRecoveryCode(dataDir = resolveDataDir()): string {
  const filePath = path.join(dataDir, "RECOVERY_CODE.txt");
  const code = formatRandomCode(3, 4, "TORII");
  writeRecoveryCodeFile(filePath, code);
  return code;
}

export function verifyRecoveryCode(candidate: string, dataDir = resolveDataDir()): boolean {
  const expected = getOrCreateRecoveryCode(dataDir).replace(/[^A-Z0-9]/gi, "").toUpperCase();
  const actual = String(candidate || "").replace(/[^A-Z0-9]/gi, "").toUpperCase();
  if (!expected || actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(actual, "utf-8"), Buffer.from(expected, "utf-8"));
}

export const BACKEND_PORT = Number(process.env.TORII_BACKEND_PORT || process.env.BACKEND_PORT || 4000);
export const BACKEND_HOST = process.env.TORII_BACKEND_HOST || "127.0.0.1";
