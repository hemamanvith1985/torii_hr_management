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

export const BACKEND_PORT = Number(process.env.TORII_BACKEND_PORT || process.env.BACKEND_PORT || 4000);
export const BACKEND_HOST = process.env.TORII_BACKEND_HOST || "127.0.0.1";
