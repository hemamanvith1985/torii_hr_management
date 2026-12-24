# TORII HR MANAGEMENT SYSTEM (Next.js + TypeScript Monorepo)

A complete local-first Human Resource Management System for **Torii Minds LLP**, converted into a clean **Next.js + TypeScript** monorepo (`frontend/` and `backend/`) with built-in HR Administrator controls and full preservation of your existing local SQLite HR database (`%LOCALAPPDATA%\ToriiHRMS`).

---

## Simple Monorepo Structure

```text
HR Website/
├── frontend/                   # Next.js (App Router) + TypeScript — All HR & Admin UI pages
│   └── src/app/
│       ├── page.tsx            # HR Executive Dashboard (KPIs, charts, birthdays/anniversaries)
│       ├── employees/          # Employee Directory, Registration (4 sections), Profile & Edit
│       ├── attendance/         # Daily Staff Attendance (Bulk entry + review + edit/delete)
│       ├── leaves/             # Leave Records (CL summary, Add Leave CL/SCL/OD, Date-wise History)
│       ├── comp-off/           # Comp Off Earned, Utilised & Expiry tracking
│       ├── lop/                # LOP Management (monthly/overall summaries & payroll exports)
│       ├── reports/            # Monthly Attendance, Monthly HR Statement, Annual Summary & 17 Reports
│       ├── resigned/           # Resigned Employees Exit & F&F checklist
│       ├── documents/          # Employee Document upload & tracking
│       ├── salary/             # Restricted Admin-only Salary Details & Revisions
│       ├── import-export/      # Multi-sheet Excel Import (Preview, Mapping & Validation)
│       ├── backup/             # AES-256 Encrypted / Standard ZIP Backup & Restore
│       └── settings/           # Admin Hub, User Permissions, Leave Policy Cards & Recycle Bin
│
├── backend/                    # TypeScript + Express + SQLite Backend API
│   └── src/
│       ├── config/env.ts       # External DATA_DIR (%LOCALAPPDATA%\ToriiHRMS) & secret key
│       ├── db/                 # SQLite connection & Django-compatible schema/migration
│       ├── services/           # Leave Engine, Monthly Statement, Excel Import, Reports, Recycle Bin, Backup
│       └── routes/             # Typed REST API routes (/api/*)
│
├── scripts/start-monorepo.mjs  # Unified local & cloud launcher
├── Start Website.bat           # Double-click to open http://127.0.0.1:8080
├── Stop Website.bat            # Safely stops local servers
├── Install Torii HRMS.bat      # One-time dependency install & build
└── Update Software.bat         # Pulls latest updates without touching local HR data
```

---

## Beginner Instructions

### 1. First-Time Setup (Windows)
1. Ensure **Node.js 20+** is installed on your computer.
2. Double-click **`Install Torii HRMS.bat`**.
3. Double-click **`Start Website.bat`** — your browser opens **`http://127.0.0.1:8080`**.

### 2. Daily Start & Stop
- **Start:** Double-click **`Start Website.bat`**.
- **Stop:** Close the terminal window or double-click **`Stop Website.bat`**.

### 3. Security & Data Location
- Your database, uploaded employee photos, documents, logs, and backups live **outside this workspace** in:
  `%LOCALAPPDATA%\ToriiHRMS`
- Existing user accounts and passwords (including Django `pbkdf2_sha256` password hashes) continue working seamlessly.
- By default, the local app binds strictly to **`127.0.0.1` (localhost only)**.
- Enable Windows BitLocker / Device Encryption and restrict your Windows user profile folder permissions to protect sensitive employee records.

### 4. Backups & Recovery
- Automatic daily backups run once per day when logged in.
- Use **Backup & Restore** in the sidebar to create AES-256 encrypted ZIP backups or restore from any snapshot (a Pre-Restore Safety Snapshot is always saved automatically first).
