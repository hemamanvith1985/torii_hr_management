import Database from "better-sqlite3";
import { getAppPaths, getSecretKey, type AppPaths } from "../config/env.js";
import { ensureSchemaAndDefaults } from "./schema.js";

let _db: Database.Database | null = null;
let _paths: AppPaths | null = null;
let _secret: string | null = null;

export function getPaths(): AppPaths {
  if (!_paths) {
    _paths = getAppPaths();
  }
  return _paths;
}

export function getAppSecret(): string {
  if (!_secret) {
    _secret = getSecretKey(getPaths().dataDir);
  }
  return _secret;
}

export function getDb(): Database.Database {
  if (!_db) {
    const paths = getPaths();
    _db = new Database(paths.dbPath);
    _db.pragma("journal_mode = WAL");
    _db.pragma("foreign_keys = ON");
    _db.pragma("busy_timeout = 5000");
    ensureSchemaAndDefaults(_db);
  }
  return _db;
}

export function closeDb(): void {
  if (_db) {
    _db.close();
    _db = null;
  }
}

export function resetDbForTests(): void {
  closeDb();
  _paths = null;
  _secret = null;
}
