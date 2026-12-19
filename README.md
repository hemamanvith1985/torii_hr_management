# TORII HR MANAGEMENT SYSTEM

A secure, local-only HR, Attendance, Leave, Comp Off, LOP, Document, Salary, and Reporting web application for **Torii Minds LLP**, running strictly on your Windows computer (`http://127.0.0.1:8000`) with zero cloud or internet dependency during daily operation.

---

## 1. Beginner Quick Start (Windows)

1. **One-Time Setup (Only Once):**
   - Double-click **`Install Torii HRMS.bat`**.
   - Wait until it says `Setup complete!`.
2. **Start the Website Every Day:**
   - Double-click **`Start Website.bat`**.
   - Your browser will automatically open **`http://127.0.0.1:8000`**.
   - Keep the black command window open in the background while using the website.
3. **Create Your Administrator Account (First Launch Only):**
   - On the very first visit, a setup screen asks for your **Administrator Full Name**, **Email Address**, and a **strong Password** (at least 8 characters).
   - No default or hardcoded passwords exist anywhere in the system.
4. **Stop the Website Safely:**
   - Press `Ctrl + C` in the server window and close it, **or** double-click **`Stop Website.bat`**.

---

## 2. Where Your Confidential Data Is Stored

To keep sensitive employee records, uploaded files, and backups separate from the application code:

- **Default Data Folder:** `%LOCALAPPDATA%\ToriiHRMS\`
  - `db\torii_hrms.sqlite3` — Local SQLite database
  - `documents\` — Uploaded employee documents
  - `photos\` — Uploaded employee photos
  - `backups\` — Automatic daily and manual backup `.zip` files
  - `logs\` — Application logs (no passwords or sensitive HR details)
  - `secret.key` — Automatically generated local encryption key

> Tip: Do **not** store `%LOCALAPPDATA%\ToriiHRMS\` inside public shared folders or unencrypted cloud sync folders.

---

## 3. Daily Operations Guide

- **Employees:** Add, edit, search, filter by department/designation/status, view full profiles, reveal masked restricted fields (Admin only), or archive employees without deleting historical records.
- **Daily Attendance:** Pick a date, update all active staff on one screen, optionally click **Mark Unrecorded as Present (Review)** to pre-fill unrecorded rows, review every row, and click **Save Attendance**. Unrecorded employees remain unrecorded.
- **Leave Management & Policies:** Configure rules for `CL`, `EL`, `Comp Off`, `PL`, `RH`, `SCL`, `LOP`, and `Other` (annual/monthly credits, carry-forward rules, expiry). The app warns on insufficient balance and never converts leave to LOP without your explicit confirmation.
- **Comp Off & LOP:** Record 0.5-day or 1-day Comp Off credits/availments and LOP days, and export payroll-ready LOP reports.
- **Monthly & Annual Reports / Downloads:** Generate Jan–Dec monthly reports, 12-month annual summaries, and all 13 HR reports in **Excel (`.xlsx`)** and **PDF (`.pdf`)** formats with `17 December 2026` date formatting.
- **Resigned Employees, Documents & Restricted Salary:** Move exiting staff to Resigned Employees while preserving all past attendance/leave data, track/upload documents locally, and manage Admin-only salary & revision history.

---

## 4. Importing Your Existing Excel Workbook

1. Go to **Import / Export** in the left sidebar.
2. Upload your `.xlsx` workbook and click **Preview & Validate Workbook**.
3. Review detected worksheet types (`Latest- EMP INFO`, `Resigned Emp`, `Jan`–`Dec`, `Comp Off Details`, `Date Wise report`, `Salary Details`), verify column mappings, and inspect any flagged issues (missing IDs, duplicate IDs, conflicting month headings, mixed dates, or reconciliation notes).
4. Choose whether to skip or update existing IDs, then click **Confirm & Import Selected Sheets**.
   - Leading zeros on Employee IDs (e.g., `007`, `015`) are preserved.
   - Monthly closing balances are reconciled and are **not** double-counted as new credits.

---

## 5. Backup, Recovery & Windows Security

- **Automatic Daily Backups:** Created automatically once per day when you use the app.
- **Manual & Encrypted Backups:** Open **Backup & Restore**, enter a strong **AES-256 Encryption Password**, and click **Create Backup Now**. Copy the resulting `.zip` file to an encrypted USB drive.
- **Restoring a Backup:** Select a backup from **Backup History** (or upload a `.zip` file), enter its password if encrypted, tick the confirmation box, and click **Restore**. A **Pre-Restore safety snapshot** is automatically saved first.
- **Windows Security Checklist:**
  1. Enable **BitLocker Device Encryption** in Windows Settings so disk files are encrypted at rest.
  2. Protect your Windows account with a strong password and lock your screen (`Win + L`) when away.
  3. Only `127.0.0.1` is bound—other computers on your Wi-Fi or network cannot open the site.

---

## 6. Updating the Software Without Losing Data

1. Create a manual backup from **Backup & Restore** first as an extra safeguard.
2. Replace the updated application code files (do **not** delete `%LOCALAPPDATA%\ToriiHRMS`).
3. Double-click **`Update Software.bat`** to update dependencies and database schema safely while keeping all existing employee, attendance, leave, document, and salary records intact.
