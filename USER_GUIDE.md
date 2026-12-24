# TORII HR MANAGEMENT SYSTEM — Beginner User Guide

Welcome to the **Toriiminds HRM System** (local Windows application running strictly on `http://127.0.0.1:8080`).

---

## 1. Starting & Stopping the Website
- **Start:** Double-click **`Start HRMS.bat`** (or the Desktop shortcut **Toriiminds HRM System**). Wait a few seconds and your browser opens automatically to `http://127.0.0.1:8080`.
- **Stop:** Double-click **`Stop HRMS.bat`** before shutting down or updating software.
- **Forgot Password?:** Click **Forgot Password?** on the Sign In screen, double-click **`Show Recovery Code.bat`** to get your local PC recovery code, and generate or set a new password.

---

## 2. Daily HR Operations
1. **Dashboard:** View Total/Active/Resigned staff, Present/On Leave/Permission Today, LOP Days, Pending Documents, Quick Actions, Upcoming Birthdays & Work Anniversaries (with 1-year Annual CL credit dates), and Comp Off expiry alerts.
2. **Employees:**
   - Search employees with the single search box.
   - Click **Add Employee** or **Import** to upload your Excel workbook (supports all 42 master columns with leading zeros preserved).
   - Click any employee name (or **View**) to inspect tabbed details (`Personal`, `Employment`, `Education`, `Experience`, `Contact`, `Confidential & Bank`, `Attendance`, `Leave History`, `Documents`, `Salary`, `Timeline`).
   - Switch to the **Resigned Employees** tab to manage handover, assets, letters, and Full & Final settlement without deleting history.
3. **Daily Attendance & Monthly Calendar:**
   - On **Daily Attendance**, pick any date, update statuses (or click **Mark All Present (Review)**), and click **Save Attendance**.
   - Click **Edit** on any previous date's attendance entry to make corrections (for example, changing `CL` to `Comp Off`); balances and Monthly HR Statements update automatically and record a correction history log.
   - On the **Monthly Calendar & Holidays** tab, see Total Calendar Days, Sundays, Weekly Offs, Company Holidays, Total Working Days, and employee-specific working days (based on Date of Joining and Last Working Date).
4. **Leave Management (3 Horizontal Tabs):**
   - **Leave Records (CL):** Automatic 1 CL/month (<1 year) and 12 CL/year (1+ year) run in the background once enabled. Click **Add Leave** to record `CL`, `SCL`, `OD`, `EL`, `PL`, `RH`, `Hourly Permission`, or `Other Leave`. Selecting **Hourly Permission** shows From/To time fields, auto-calculates permission minutes without deducting CL, and prevents overlapping entries.
   - **Comp Off:** Record worked holiday date, Holiday Type, Purpose of Work, 0.5/1 day earned, and auto-calculated expiry (90 days by default, configurable in Settings).
   - **LOP:** Record full-day or half-day Loss of Pay entries with monthly/annual totals.
5. **Reports:** Switch between **Monthly HR Statement** (exact NGI CBPUR format with TORII heading and bold red LOP days), **Monthly Attendance**, **Annual Summary**, and **All Reports** (including Comp Off Expiry, Hourly Permission, Employee Master, Documents, and Salary). Every report has **[Download Excel]** and **[Download PDF]** buttons at the bottom-right.
6. **Settings & Backups:**
   - Manage users, **Holiday Calendar & Weekly Offs**, **Leave & Comp Off Policy** (expiry days, first-month CL rule), **Recycle Bin**, **Backup & Restore**, and **Excel Import**.
   - Keep Windows login password, BitLocker disk encryption, and regular backups in a safe encrypted folder. All HR records stay on your computer in `%LOCALAPPDATA%\ToriiHRMS\db\torii_hrms.sqlite3`.
