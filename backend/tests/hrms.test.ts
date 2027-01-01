import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const testDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "torii-ts-test-"));
process.env.TORII_HR_DATA_DIR = testDataDir;
process.env.NODE_ENV = "test";

import { createApp } from "../src/app.js";
import { closeDb, getDb } from "../src/db/connection.js";
import { createBackup, restoreBackupFromFile } from "../src/services/backup.js";
import { getCompletedServiceInfo, getEmployeeLeaveBalance, previewAutomaticClCredits, syncAutomaticClCredits } from "../src/services/leaveEngine.js";
import { exportMonthlyStatementExcelBuffer, exportMonthlyStatementPdfBuffer } from "../src/services/monthlyStatement.js";
import { hashPasswordDjangoCompatible, verifyPasswordDjangoCompatible } from "../src/utils/auth.js";
import * as XLSX from "xlsx";

function startTestServer() {
  const app = createApp();
  const server = http.createServer(app);
  return new Promise<{ server: http.Server; baseUrl: string }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function reqWithCookie(baseUrl: string, pathname: string, init: RequestInit = {}, cookie = "") {
  const res = await fetch(`${baseUrl}${pathname}`, {
    ...init,
    headers: {
      ...(init.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  const setCookie = res.headers.get("set-cookie");
  const nextCookie = setCookie ? setCookie.split(";")[0] : cookie;
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // binary/text
  }
  return { status: res.status, json, text, cookie: nextCookie };
}

test.after(() => {
  closeDb();
  fs.rmSync(testDataDir, { recursive: true, force: true });
});

test("Django pbkdf2_sha256 compatibility & end-to-end HRMS workflows", async () => {
  // 1. Verify Django-compatible pbkdf2 hashing & verification
  const hash = hashPasswordDjangoCompatible("SecretPass123!");
  assert.ok(hash.startsWith("pbkdf2_sha256$"));
  assert.equal(verifyPasswordDjangoCompatible("SecretPass123!", hash), true);
  assert.equal(verifyPasswordDjangoCompatible("WrongPass", hash), false);

  const { server, baseUrl } = await startTestServer();
  try {
    // 2. Setup status & Admin creation
    const s0 = await reqWithCookie(baseUrl, "/api/auth/setup-status");
    assert.equal(s0.status, 200);
    assert.equal(s0.json.needs_setup, true);

    const setupRes = await reqWithCookie(baseUrl, "/api/auth/setup", {
      method: "POST",
      body: JSON.stringify({ full_name: "Torii Admin", email: "admin@toriiminds.local", password: "AdminPass123!" }),
    });
    assert.equal(setupRes.status, 200);
    let cookie = setupRes.cookie;
    assert.ok(cookie.includes("torii_session="));

    // 3. Create Employees (preserving leading zeros)
    const emp1 = await reqWithCookie(
      baseUrl,
      "/api/employees",
      {
        method: "POST",
        body: JSON.stringify({
          employee_id: "0023",
          full_name: "Sample FirstYear",
          department: "TORII",
          designation: "Trainer",
          date_of_joining: "2026-01-01",
          employee_status: "Active",
        }),
      },
      cookie
    );
    assert.equal(emp1.status, 201);
    assert.equal(emp1.json.employee_id, "0023");

    const emp2 = await reqWithCookie(
      baseUrl,
      "/api/employees",
      {
        method: "POST",
        body: JSON.stringify({
          employee_id: "0007",
          full_name: "Sample Veteran",
          department: "TORII",
          designation: "Lead",
          date_of_joining: "2024-01-01",
          employee_status: "Active",
        }),
      },
      cookie
    );
    assert.equal(emp2.status, 201);

    // 4. Verify Auto CL policy (<1 yr = Monthly 1 CL, 1+ yr = Annual 12 CL, no overlap)
    const svc1 = getCompletedServiceInfo("2026-01-01", "2026-06-15", "after_first_month");
    assert.equal(svc1.completed_one_year, false);
    assert.equal(svc1.credit_method, "Monthly");

    const svc2 = getCompletedServiceInfo("2024-01-01", "2026-06-15", "after_first_month");
    assert.equal(svc2.completed_one_year, true);
    assert.equal(svc2.credit_method, "Annual");

    const db = getDb();
    db.prepare("UPDATE hr_systemsetting SET cl_auto_credit_enabled = 1, cl_first_month_rule = 'after_first_month', cl_auto_effective_from = '2026-01-01' WHERE id = 1").run();
    const firstSync = syncAutomaticClCredits("2026-05-15");
    assert.ok(firstSync.created > 0);
    // Restart / repeat idempotency: zero duplicates
    const secondSync = syncAutomaticClCredits("2026-05-15");
    assert.equal(secondSync.created, 0);

    const emp1Bal = getEmployeeLeaveBalance(emp1.json.id, "CL", 2026);
    assert.equal(emp1Bal.credited, 4); // Feb, Mar, Apr, May 2026 = 4 CL
    const emp2Bal = getEmployeeLeaveBalance(emp2.json.id, "CL", 2026);
    assert.equal(emp2Bal.credited, 12); // 2nd anniversary Jan 1, 2026 = 12 CL

    // 5. Generate Monthly HR Statement & test automatic sync on CL/SCL/OD leave actions
    const genRes = await reqWithCookie(
      baseUrl,
      "/api/reports/monthly-statement/generate",
      { method: "POST", body: JSON.stringify({ year: 2026, month: 5 }) },
      cookie
    );
    assert.equal(genRes.status, 200);

    // Apply 1d CL + 1d SCL + 0.5d OD -> Only CL should reduce CL balance
    const clApply = await reqWithCookie(
      baseUrl,
      "/api/leaves/apply",
      {
        method: "POST",
        body: JSON.stringify({
          employee_pk: emp1.json.id,
          leave_date: "2026-05-10",
          leave_type: "CL",
          day_unit: "Full Day",
          remarks: "Family event",
        }),
      },
      cookie
    );
    assert.equal(clApply.status, 201);

    const sclApply = await reqWithCookie(
      baseUrl,
      "/api/leaves/apply",
      {
        method: "POST",
        body: JSON.stringify({
          employee_pk: emp1.json.id,
          leave_date: "2026-05-11",
          leave_type: "SCL",
          day_unit: "Full Day",
          remarks: "Special event",
        }),
      },
      cookie
    );
    assert.equal(sclApply.status, 201);

    const odApply = await reqWithCookie(
      baseUrl,
      "/api/leaves/apply",
      {
        method: "POST",
        body: JSON.stringify({
          employee_pk: emp1.json.id,
          leave_date: "2026-05-12",
          leave_type: "OD",
          day_unit: "Half Day",
          remarks: "Campus duty",
        }),
      },
      cookie
    );
    assert.equal(odApply.status, 201);

    const updatedBal = getEmployeeLeaveBalance(emp1.json.id, "CL", 2026);
    assert.equal(updatedBal.utilised, 1);
    assert.equal(updatedBal.balance, 3);

    // Verify Monthly HR Statement auto-synced
    const stmtGet = await reqWithCookie(baseUrl, "/api/reports/monthly-statement?year=2026&month=5", {}, cookie);
    const stmtRow = stmtGet.json.rows.find((r: any) => r.emp_id === "0023");
    assert.equal(stmtRow.cl_utilised, 1);
    assert.equal(stmtRow.cl_balance, 3);

    // 6. Test Export Buffers (Excel & PDF)
    const xlsxBuf = await exportMonthlyStatementExcelBuffer(stmtGet.json.rows, 2026, 5);
    assert.ok(xlsxBuf.length > 2000);
    const pdfBuf = await exportMonthlyStatementPdfBuffer(stmtGet.json.rows, 2026, 5);
    assert.ok(pdfBuf.subarray(0, 4).toString("utf-8") === "%PDF");

    // 7. Test Soft Delete + Recycle Bin Restore + Permanent Delete dependency guard
    const delLeave = await reqWithCookie(baseUrl, `/api/leaves/application/${clApply.json.id}`, { method: "DELETE" }, cookie);
    assert.equal(delLeave.status, 200);
    assert.equal(getEmployeeLeaveBalance(emp1.json.id, "CL", 2026).balance, 4);

    const restoreRes = await reqWithCookie(
      baseUrl,
      `/api/settings/recycle-bin/${delLeave.json.recycle_bin_id}/restore`,
      { method: "POST" },
      cookie
    );
    assert.equal(restoreRes.status, 200);
    assert.equal(getEmployeeLeaveBalance(emp1.json.id, "CL", 2026).balance, 3);

    // Employee with history cannot be permanently deleted
    const delEmp = await reqWithCookie(baseUrl, `/api/employees/${emp1.json.id}`, { method: "DELETE" }, cookie);
    assert.equal(delEmp.status, 200);
    const purgeBlocked = await reqWithCookie(
      baseUrl,
      `/api/settings/recycle-bin/${delEmp.json.recycle_bin_id}/permanent-delete`,
      { method: "POST" },
      cookie
    );
    assert.equal(purgeBlocked.status, 400);
    assert.ok(purgeBlocked.json.error.includes("blocked"));

    // Restore employee cleanly
    const restEmp = await reqWithCookie(
      baseUrl,
      `/api/settings/recycle-bin/${delEmp.json.recycle_bin_id}/restore`,
      { method: "POST" },
      cookie
    );
    assert.equal(restEmp.status, 200);

    // 8. Test Daily Attendance & LOP side effects
    const attSave = await reqWithCookie(
      baseUrl,
      "/api/attendance",
      {
        method: "POST",
        body: JSON.stringify({
          date: "2026-05-18",
          entries: [{ employee_pk: emp1.json.id, attendance_status: "Half Day LOP", day_mode: "Half Day", remarks: "Half day" }],
        }),
      },
      cookie
    );
    assert.equal(attSave.status, 200);
    assert.equal(attSave.json.saved_count, 1);

    // 9. Test Encrypted Backup & Restore
    const bak = await createBackup({ backupType: "Manual", password: "BackupSecret99", includeDocuments: true, notes: "TS test backup" });
    assert.ok(fs.existsSync(bak.file_path));
    const restBak = await restoreBackupFromFile(bak.file_path, "BackupSecret99");
    assert.ok(restBak.safety_backup.endsWith(".zip"));

    // 10. Dashboard KPIs & preview check
    const dash = await reqWithCookie(baseUrl, "/api/dashboard?year=2026", {}, cookie);
    assert.equal(dash.status, 200);
    assert.equal(dash.json.kpis.total_employees, 2);

    const preview = previewAutomaticClCredits("2026-05-15");
    assert.equal(preview.ready_count, 0);

    // 11. Test Excel Employee Import (custom Sheet1 tab, leading zero IDs, Employee Name column, & template tab)
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ["TORII MINDS LLP - Staff Upload"],
      [],
      ["Emp ID", "Employee Name", "Department", "Designation", "DOJ", "Mobile"],
      ["0091", "Sample Upload One", "Engineering", "Developer", new Date(2025, 0, 1), "9000000091"],
      ["0092", "Sample Upload Two", "Operations", "Coordinator", "15 March 2025", "9000000092"],
    ]);
    ws["A4"].z = "0000";
    ws["A5"].z = "0000";
    XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
    const xlBuf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

    const fd1 = new FormData();
    fd1.append("excel_file", new Blob([xlBuf]), "staff_upload.xlsx");
    fd1.append("default_year", "2025");
    const an1 = await reqWithCookie(baseUrl, "/api/import-export/analyze", { method: "POST", body: fd1 }, cookie);
    assert.equal(an1.status, 200);
    assert.equal(an1.json.sheets[0].detected_type, "employee_master");
    assert.equal(an1.json.sheets[0].row_count, 2);

    const rean = await reqWithCookie(
      baseUrl,
      "/api/import-export/reanalyze-sheet",
      {
        method: "POST",
        body: JSON.stringify({ stage_id: an1.json.stage_id, sheet_name: "Sheet1", import_type: "employee_master" }),
      },
      cookie
    );
    assert.equal(rean.status, 200);
    assert.equal(rean.json.sheet.mapping["0"], "employee_id");
    assert.equal(rean.json.sheet.mapping["1"], "full_name");

    const ex1 = await reqWithCookie(
      baseUrl,
      "/api/import-export/execute",
      {
        method: "POST",
        body: JSON.stringify({
          stage_id: an1.json.stage_id,
          sheets: [{ sheet_name: "Sheet1", import_type: "employee_master", mapping: an1.json.sheets[0].mapping }],
          overwrite_existing: false,
        }),
      },
      cookie
    );
    assert.equal(ex1.status, 200);
    assert.equal(ex1.json.rows_imported, 2);
    assert.equal(ex1.json.rows_added, 2);

    const empList = await reqWithCookie(baseUrl, "/api/employees", {}, cookie);
    assert.equal(empList.status, 200);
    const upOne = empList.json.employees.find((e: any) => e.employee_id === "0091");
    assert.ok(upOne);
    assert.equal(upOne.full_name, "Sample Upload One");
    assert.equal(upOne.date_of_joining, "2025-01-01");
    assert.equal(empList.json.employees.some((e: any) => e.employee_id === "0092"), true);

    // 12. Test Monthly Holidays & Working Days Calendar + Unified Employee Search
    const calSave = await reqWithCookie(
      baseUrl,
      "/api/attendance/calendar",
      { method: "POST", body: JSON.stringify({ date: "2026-12-25", day_type: "Holiday", title: "Christmas" }) },
      cookie
    );
    assert.equal(calSave.status, 200);
    const calGet = await reqWithCookie(baseUrl, "/api/attendance/calendar?year=2026&month=12", {}, cookie);
    assert.equal(calGet.status, 200);
    assert.equal(calGet.json.summary.holidays, 1);
    assert.equal(calGet.json.days.find((d: any) => d.date === "2026-12-25").title, "Christmas");

    const deptSearch = await reqWithCookie(baseUrl, "/api/employees?q=Engineering", {}, cookie);
    assert.equal(deptSearch.status, 200);
    assert.equal(deptSearch.json.employees.some((e: any) => e.employee_id === "0091"), true);

    // 13. Test Hourly Permission Leave (auto duration, overlap prevention, CL untouched)
    const clBeforePerm = getEmployeeLeaveBalance(emp1.json.id, "CL", 2026).balance;
    const permRes = await reqWithCookie(
      baseUrl,
      "/api/leaves/permissions",
      {
        method: "POST",
        body: JSON.stringify({
          employee_pk: emp1.json.id,
          permission_date: "2026-05-19",
          permission_type: "Late Coming",
          from_time: "09:30",
          to_time: "11:00",
          reason: "Bank work",
        }),
      },
      cookie
    );
    assert.equal(permRes.status, 201);
    assert.equal(permRes.json.duration_minutes, 90);
    // CL balance must remain unchanged (permissions do not deduct CL)
    assert.equal(getEmployeeLeaveBalance(emp1.json.id, "CL", 2026).balance, clBeforePerm);

    const overlapPerm = await reqWithCookie(
      baseUrl,
      "/api/leaves/permissions",
      {
        method: "POST",
        body: JSON.stringify({
          employee_pk: emp1.json.id,
          permission_date: "2026-05-19",
          permission_type: "Personal Permission",
          from_time: "10:00",
          to_time: "11:30",
        }),
      },
      cookie
    );
    assert.equal(overlapPerm.status, 400);

    // 14. Test Comp Off Expiry & Previous-Date Correction (CL -> Comp Off restores CL & deducts unexpired Comp Off)
    const expCoRes = await reqWithCookie(
      baseUrl,
      "/api/time-off/comp-off",
      {
        method: "POST",
        body: JSON.stringify({
          employee_pk: emp1.json.id,
          worked_date: "2026-05-03",
          holiday_type: "Sunday / Weekly Off",
          purpose_of_work: "Old Expired Duty",
          comp_off_earned: 1,
        }),
      },
      cookie
    );
    assert.equal(expCoRes.status, 201);

    // Add previous-date attendance as Casual Leave (CL)
    const prevAtt = await reqWithCookie(
      baseUrl,
      "/api/attendance",
      {
        method: "POST",
        body: JSON.stringify({
          date: "2026-12-10",
          entries: [{ employee_pk: emp1.json.id, attendance_status: "Casual Leave (CL)", day_mode: "Full Day", remarks: "Leave" }],
        }),
      },
      cookie
    );
    assert.equal(prevAtt.status, 200);
    assert.equal(getEmployeeLeaveBalance(emp1.json.id, "CL", 2026).balance, clBeforePerm - 1);

    const attList = await reqWithCookie(baseUrl, "/api/attendance?date=2026-12-10", {}, cookie);
    const attRec = attList.json.rows.find((r: any) => r.employee_pk === emp1.json.id).record;
    assert.ok(attRec);

    // Changing CL -> Comp Off when only expired Comp Off exists must be rejected (400)
    const corrExpired = await reqWithCookie(
      baseUrl,
      `/api/attendance/${attRec.id}`,
      { method: "PUT", body: JSON.stringify({ attendance_status: "Comp Off", day_mode: "Full Day" }) },
      cookie
    );
    assert.equal(corrExpired.status, 400);

    // Now credit an UNEXPIRED Comp Off (worked_date 2026-12-06 -> expires +90d in 2027)
    const validCoRes = await reqWithCookie(
      baseUrl,
      "/api/time-off/comp-off",
      {
        method: "POST",
        body: JSON.stringify({
          employee_pk: emp1.json.id,
          worked_date: "2026-12-06",
          holiday_type: "Sunday / Weekly Off",
          purpose_of_work: "Examination Duty",
          comp_off_earned: 1,
        }),
      },
      cookie
    );
    assert.equal(validCoRes.status, 201);

    // Correct CL -> Comp Off: should restore CL back to clBeforePerm and deduct unexpired Comp Off to 0!
    const corrRes = await reqWithCookie(
      baseUrl,
      `/api/attendance/${attRec.id}`,
      {
        method: "PUT",
        body: JSON.stringify({
          attendance_status: "Comp Off",
          day_mode: "Full Day",
          remarks: "Used earned Comp Off",
          correction_reason: "Employee submitted approved Comp Off",
        }),
      },
      cookie
    );
    assert.equal(corrRes.status, 200);
    assert.equal(getEmployeeLeaveBalance(emp1.json.id, "CL", 2026).balance, clBeforePerm);
    assert.equal(getEmployeeLeaveBalance(emp1.json.id, "Comp Off", 2026).balance, 0);

    const corrHist = await reqWithCookie(baseUrl, "/api/leaves/corrections", {}, cookie);
    assert.equal(corrHist.status, 200);
    assert.ok(corrHist.json.corrections.some((c: any) => c.previous_value.includes("Casual Leave (CL)") && c.updated_value.includes("Comp Off")));

    // Holiday falling on Sunday is not double-deducted from Working Days
    const sunHoliday = await reqWithCookie(
      baseUrl,
      "/api/attendance/calendar",
      { method: "POST", body: JSON.stringify({ date: "2026-12-27", day_type: "Holiday", holiday_type: "Company Holiday", title: "Sunday Festival" }) },
      cookie
    );
    assert.equal(sunHoliday.status, 200);
    const calDec = await reqWithCookie(baseUrl, "/api/attendance/calendar?year=2026&month=12", {}, cookie);
    assert.equal(calDec.json.summary.total_days, 31);
    assert.equal(calDec.json.summary.sundays, 4);
    assert.equal(calDec.json.summary.holidays, 2); // Dec 25 (Fri) + Dec 27 (Sun)
    // Working days = 31 - 4 Sundays - 1 non-Sunday Holiday = 26 (Sunday holiday NOT deducted twice!)
    assert.equal(calDec.json.summary.working_days, 26);

    // Password Recovery & Regeneration Flow
    const recRes = await reqWithCookie(baseUrl, "/api/auth/recovery-code", {}, cookie);
    assert.equal(recRes.status, 200);
    assert.match(recRes.json.code, /^TORII-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    const badForgot = await reqWithCookie(baseUrl, "/api/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email: "admin@toriiminds.local", recovery_code: "TORII-0000-0000-0000", generate_password: true }),
    });
    assert.equal(badForgot.status, 403);

    const okForgot = await reqWithCookie(baseUrl, "/api/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email: "admin@toriiminds.local", recovery_code: recRes.json.code, generate_password: true }),
    });
    assert.equal(okForgot.status, 200);
    assert.ok(okForgot.json.generated_password && okForgot.json.generated_password.length >= 12);

    const oldLogin = await reqWithCookie(baseUrl, "/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: "admin@toriiminds.local", password: "AdminPass123!" }),
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await reqWithCookie(baseUrl, "/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: "admin@toriiminds.local", password: okForgot.json.generated_password }),
    });
    assert.equal(newLogin.status, 200);

    // 42-column Employee Master Details report & A4 Employee Information Sheet PDF check
    const {
      exportEmployeeInformationSheetPdfBuffer,
      exportGenericExcelBuffer,
      filterEmployees,
      generateReportDataset,
    } = await import("../src/services/reports.js");
    const masterDs = generateReportDataset("employee_master", {}, true);
    assert.equal(masterDs.headers.length, 42);
    assert.equal(masterDs.headers[0], "Sl. No.");
    assert.equal(masterDs.headers[1], "Faculty ID");
    assert.equal(masterDs.headers[2], "Staff Full Name");
    assert.equal(masterDs.headers[24], "Teaching Experience as Lecturer/Assistant Professor (Years)");
    assert.equal(masterDs.headers[41], "IFSC Code");
    assert.equal(masterDs.rows[0][0], "1");
    const masterXlsx = await exportGenericExcelBuffer(masterDs.title, masterDs.headers, masterDs.rows);
    const singleSheetPdf = await exportEmployeeInformationSheetPdfBuffer(filterEmployees({ employee_pk: emp1.json.id }), true);
    const allSheetsPdf = await exportEmployeeInformationSheetPdfBuffer(filterEmployees({}), false);
    assert.ok(masterXlsx.length > 1000);
    assert.equal(singleSheetPdf.subarray(0, 4).toString("utf-8"), "%PDF");
    assert.equal(allSheetsPdf.subarray(0, 4).toString("utf-8"), "%PDF");

    // Junior -> Senior sorting & Employee Directory Bulk Delete check (2026-01-01 -> 2025-03-15 -> 2025-01-01 -> 2024-01-01)
    const j2s = await reqWithCookie(baseUrl, "/api/employees?sort=junior_to_senior", {}, cookie);
    assert.equal(j2s.status, 200);
    assert.deepEqual(
      j2s.json.employees.map((e: any) => e.employee_id),
      ["0023", "0092", "0091", "0007"]
    );

    const s2j = await reqWithCookie(baseUrl, "/api/employees?sort=senior_to_junior", {}, cookie);
    assert.equal(s2j.status, 200);
    assert.deepEqual(
      s2j.json.employees.map((e: any) => e.employee_id),
      ["0007", "0091", "0092", "0023"]
    );

    // Custom Seniority Rank (1, 2, 3...) + Persistent Sort propagates to Attendance & Reports + Designation Change History
    const rankRes = await reqWithCookie(
      baseUrl,
      "/api/employees/seniority-order",
      {
        method: "PUT",
        body: JSON.stringify({
          items: [
            { id: emp1.json.id, seniority_order: 1 },
            { id: upOne.id, seniority_order: 2 },
          ],
        }),
      },
      cookie
    );
    assert.equal(rankRes.status, 200);

    const attSorted = await reqWithCookie(baseUrl, "/api/attendance?date=2026-05-18", {}, cookie);
    assert.equal(attSorted.status, 200);
    assert.equal(attSorted.json.rows[0].employee_id, "0023");
    assert.equal(attSorted.json.rows[1].employee_id, "0091");

    const monthlySorted = await reqWithCookie(baseUrl, "/api/reports/monthly?year=2026&month=5", {}, cookie);
    assert.equal(monthlySorted.status, 200);
    assert.equal(monthlySorted.json.rows[0].employee_id, "0023");

    // Designation Change Confirmation & Revision History
    const desigUp = await reqWithCookie(
      baseUrl,
      `/api/employees/${emp1.json.id}`,
      {
        method: "PUT",
        body: JSON.stringify({
          designation: "Senior Trainer",
          designation_change_reason: "Promoted to Senior Trainer",
          designation_effective_date: "2026-06-01",
        }),
      },
      cookie
    );
    assert.equal(desigUp.status, 200);
    const profRes = await reqWithCookie(baseUrl, `/api/employees/${emp1.json.id}`, {}, cookie);
    assert.equal(profRes.json.designation_history.length, 1);
    assert.equal(profRes.json.designation_history[0].previous_designation, "Trainer");
    assert.equal(profRes.json.designation_history[0].new_designation, "Senior Trainer");

    // Re-importing Excel matching by Faculty ID (when Employee ID is different/missing) updates Designation + preserves Seniority Rank with zero duplicate rows
    await reqWithCookie(baseUrl, `/api/employees/${emp1.json.id}`, { method: "PUT", body: JSON.stringify({ faculty_id: "FAC-0023" }) }, cookie);
    const wbUp = XLSX.utils.book_new();
    const wsUp = XLSX.utils.aoa_to_sheet([
      ["Faculty ID", "Staff Full Name", "Designation"],
      ["FAC-0023", "Sample FirstYear", "Lead Trainer"],
    ]);
    XLSX.utils.book_append_sheet(wbUp, wsUp, "Latest- EMP INFO");
    const xlUpBuf = XLSX.write(wbUp, { type: "buffer", bookType: "xlsx" });
    const fdUp = new FormData();
    fdUp.append("excel_file", new Blob([xlUpBuf]), "update_desig.xlsx");
    const anUp = await reqWithCookie(baseUrl, "/api/import-export/analyze", { method: "POST", body: fdUp }, cookie);
    assert.equal(anUp.status, 200);
    const exUp = await reqWithCookie(
      baseUrl,
      "/api/import-export/execute",
      {
        method: "POST",
        body: JSON.stringify({
          stage_id: anUp.json.stage_id,
          sheets: [{ sheet_name: "Latest- EMP INFO", import_type: "employee_master", mapping: anUp.json.sheets[0].mapping }],
          overwrite_existing: true,
        }),
      },
      cookie
    );
    assert.equal(exUp.status, 200);
    assert.equal(exUp.json.rows_updated, 1);
    assert.equal(exUp.json.rows_added, 0);
    const profAfter = await reqWithCookie(baseUrl, `/api/employees/${emp1.json.id}`, {}, cookie);
    assert.equal(profAfter.json.employee.designation, "Lead Trainer");
    assert.equal(profAfter.json.employee.seniority_order, 1);
    assert.equal(profAfter.json.designation_history.length, 2);

    // Blank Employee ID / Faculty ID row still imports cleanly with auto-generated internal ID (and deduplicates on re-import)
    const wbBlank = XLSX.utils.book_new();
    const wsBlank = XLSX.utils.aoa_to_sheet([
      ["Faculty ID", "Staff Full Name", "Designation", "Department Name"],
      ["", "Blank ID New Joiner", "Associate Trainer", "TORII"],
    ]);
    XLSX.utils.book_append_sheet(wbBlank, wsBlank, "Latest- EMP INFO");
    const fdBlank = new FormData();
    fdBlank.append("excel_file", new Blob([XLSX.write(wbBlank, { type: "buffer", bookType: "xlsx" })]), "blank_id.xlsx");
    const anBlank = await reqWithCookie(baseUrl, "/api/import-export/analyze", { method: "POST", body: fdBlank }, cookie);
    assert.equal(anBlank.status, 200);
    const exBlank = await reqWithCookie(
      baseUrl,
      "/api/import-export/execute",
      {
        method: "POST",
        body: JSON.stringify({
          stage_id: anBlank.json.stage_id,
          sheets: [{ sheet_name: "Latest- EMP INFO", import_type: "employee_master", mapping: anBlank.json.sheets[0].mapping }],
          overwrite_existing: false,
        }),
      },
      cookie
    );
    assert.equal(exBlank.status, 200);
    assert.equal(exBlank.json.rows_added, 1);
    const listAfterBlank = await reqWithCookie(baseUrl, "/api/employees?q=Blank%20ID%20New%20Joiner", {}, cookie);
    assert.equal(listAfterBlank.json.employees.length, 1);
    assert.match(listAfterBlank.json.employees[0].employee_id, /^EMP-\d{4}$/);
    assert.equal(listAfterBlank.json.employees[0].faculty_id, "");
    assert.equal(listAfterBlank.json.employees[0].designation, "Associate Trainer");

    // Resigned Employees template matches exact website options & reflects live resigned records + Excel dropdowns
    const markRes = await reqWithCookie(
      baseUrl,
      "/api/hr-admin/resigned",
      {
        method: "POST",
        body: JSON.stringify({
          employee_pk: emp2.json.id,
          resignation_date: "2026-11-01",
          last_working_date: "2026-12-01",
          notice_period_served: "30 Days",
          handover_status: "Completed",
          assets_returned: "Yes",
          experience_letter_status: "Issued",
          relieving_letter_status: "Pending",
          fnf_settlement_status: "Pending",
          remarks: "Notice served",
        }),
      },
      cookie
    );
    assert.equal(markRes.status, 200);
    const { generateModuleTemplate } = await import("../src/services/excelImport.js");
    const { exportGenericExcelBuffer: buildResTplExcel } = await import("../src/services/reports.js");
    const ExcelJS = (await import("exceljs")).default;
    const resTpl = generateModuleTemplate("resigned");
    assert.deepEqual(resTpl.headers, [
      "Employee ID", "Employee Name", "Designation", "Date of Joining",
      "Resigned Date", "Last Working Date", "Notice Period Served", "Service Duration",
      "Handover Status", "Assets Returned", "Experience Letter", "Relieving Letter",
    ]);
    assert.equal(resTpl.rows.length, 1);
    assert.equal(resTpl.rows[0][0], "0007");
    assert.equal(resTpl.rows[0][1], "Sample Veteran");
    assert.equal(resTpl.rows[0][2], "Lead");
    assert.equal(resTpl.rows[0][6], "30 Days");
    assert.equal(resTpl.rows[0][8], "Completed");
    assert.equal(resTpl.rows[0][9], "Yes");
    assert.equal(resTpl.rows[0][10], "Issued");
    assert.equal(resTpl.rows[0][11], "Pending");

    const tplBuf = await buildResTplExcel(resTpl.title, resTpl.headers, resTpl.rows, resTpl.dropdowns);
    const resWb = new ExcelJS.Workbook();
    await resWb.xlsx.load(tplBuf as any);
    const resWs = resWb.worksheets[0];
    assert.equal(resWs.getCell(5, 9).dataValidation?.formulae?.[0], '"Pending,In Progress,Completed,Not Applicable"');
    assert.equal(resWs.getCell(5, 10).dataValidation?.formulae?.[0], '"Pending,Yes,No,Partial,Not Applicable"');
    assert.equal(resWs.getCell(5, 11).dataValidation?.formulae?.[0], '"Pending,Issued,Not Applicable"');
    assert.equal(resWs.getCell(5, 12).dataValidation?.formulae?.[0], '"Pending,Issued,Not Applicable"');

    // Re-importing the downloaded resigned template preserves Resigned Date & Relieving Letter mappings
    const fdResTpl = new FormData();
    fdResTpl.append("excel_file", new Blob([new Uint8Array(tplBuf)]), "torii_resigned_template.xlsx");
    fdResTpl.append("forced_type", "resigned_employees");
    const resReimportAnalyze = await reqWithCookie(baseUrl, "/api/import-export/analyze", { method: "POST", body: fdResTpl }, cookie);
    assert.equal(resReimportAnalyze.status, 200);
    const analyzedResSheet = resReimportAnalyze.json.sheets[0];
    assert.equal(analyzedResSheet.mapping["4"], "resignation_date");
    assert.equal(analyzedResSheet.mapping["5"], "last_working_date");
    assert.equal(analyzedResSheet.mapping["8"], "handover_status");
    assert.equal(analyzedResSheet.mapping["11"], "relieving_letter_status");

    // Adding an earlier resigned employee (2025-10-31) orders chronologically before 2026-12-01 in tracker, template & report
    const markEarlierRes = await reqWithCookie(
      baseUrl,
      "/api/hr-admin/resigned",
      {
        method: "POST",
        body: JSON.stringify({
          employee_pk: listAfterBlank.json.employees[0].id,
          resignation_date: "2025-10-01",
          last_working_date: "2025-10-31",
          handover_status: "Completed",
          fnf_settlement_status: "Completed",
          remarks: "Earlier exit",
        }),
      },
      cookie
    );
    assert.equal(markEarlierRes.status, 200);
    const resOrderedList = await reqWithCookie(baseUrl, "/api/hr-admin/resigned", {}, cookie);
    assert.equal(resOrderedList.json.resigned_records[0].last_working_date, "2025-10-31");
    assert.equal(resOrderedList.json.resigned_records[1].last_working_date, "2026-12-01");
    assert.ok(resOrderedList.json.departments.includes("TORII"));
    const resDeptFiltered = await reqWithCookie(baseUrl, "/api/hr-admin/resigned?department=TORII", {}, cookie);
    assert.equal(resDeptFiltered.status, 200);
    assert.ok(resDeptFiltered.json.resigned_records.every((r: any) => String(r.department).toLowerCase() === "torii"));
    const resOrderedTpl = generateModuleTemplate("resigned");
    assert.equal(resOrderedTpl.rows[0][1], "Blank ID New Joiner");
    assert.equal(resOrderedTpl.rows[1][1], "Sample Veteran");
    const resOrderedReport = generateReportDataset("resigned_employees", {}, true);
    assert.equal(resOrderedReport.rows[0][1], "Blank ID New Joiner");
    assert.equal(resOrderedReport.rows[1][1], "Sample Veteran");

    // Resigned employees must NOT reflect in Leave Management, Comp Off, or LOP active lists/summaries (while historical profile & resigned tracker stay intact)
    const leavesAfterRes = await reqWithCookie(baseUrl, `/api/leaves?year=${new Date().getFullYear()}`, {}, cookie);
    assert.equal(leavesAfterRes.status, 200);
    assert.ok(!leavesAfterRes.json.balance_rows.some((r: any) => r.employee_pk === emp2.json.id));
    assert.ok(!leavesAfterRes.json.all_employees.some((e: any) => e.id === emp2.json.id));
    assert.ok(!leavesAfterRes.json.applications.some((a: any) => a.employee_id === emp2.json.id));
    assert.ok(leavesAfterRes.json.balance_rows.some((r: any) => r.employee_pk === emp1.json.id));

    const compOffAfterRes = await reqWithCookie(baseUrl, "/api/time-off/comp-off", {}, cookie);
    assert.equal(compOffAfterRes.status, 200);
    assert.ok(!compOffAfterRes.json.employees.some((e: any) => e.id === emp2.json.id));
    assert.ok(!compOffAfterRes.json.summaries.some((s: any) => s.employee_pk === emp2.json.id));

    const lopAfterRes = await reqWithCookie(baseUrl, `/api/time-off/lop?year=${new Date().getFullYear()}`, {}, cookie);
    assert.equal(lopAfterRes.status, 200);
    assert.ok(!lopAfterRes.json.employees.some((e: any) => e.id === emp2.json.id));
    assert.ok(!lopAfterRes.json.summary_rows.some((s: any) => s.employee_pk === emp2.json.id));

    // Resignation Letter image upload, view/download & Recycle Bin file preservation
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const fdResLetter = new FormData();
    fdResLetter.append("resignation_letter", new Blob([new Uint8Array(fakePng)], { type: "image/png" }), "resignation_scan.png");
    const putLetter = await reqWithCookie(baseUrl, `/api/hr-admin/resigned/${markEarlierRes.json.id}`, { method: "PUT", body: fdResLetter }, cookie);
    assert.equal(putLetter.status, 200);
    const listWithLetter = await reqWithCookie(baseUrl, "/api/hr-admin/resigned", {}, cookie);
    assert.equal(listWithLetter.json.resigned_records[0].resignation_letter_original_name, "resignation_scan.png");
    const getLetterRes = await fetch(`${baseUrl}/api/hr-admin/resigned/${markEarlierRes.json.id}/letter`, { headers: { cookie } });
    assert.equal(getLetterRes.status, 200);
    assert.equal(getLetterRes.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.match(String(getLetterRes.headers.get("content-type") || ""), /image\/png/);
    const letterBytes = Buffer.from(await getLetterRes.arrayBuffer());
    assert.deepEqual(letterBytes, fakePng);

    // Delete and restore resigned record preserves uploaded resignation letter
    const delEarlierRes = await reqWithCookie(baseUrl, `/api/hr-admin/resigned/${markEarlierRes.json.id}`, { method: "DELETE" }, cookie);
    assert.equal(delEarlierRes.status, 200);
    const restoreEarlierRes = await reqWithCookie(
      baseUrl,
      `/api/settings/recycle-bin/${delEarlierRes.json.recycle_bin_id}/restore`,
      { method: "POST" },
      cookie
    );
    assert.equal(restoreEarlierRes.status, 200);
    const listRestoredRes = await reqWithCookie(baseUrl, "/api/hr-admin/resigned", {}, cookie);
    const restoredRec = listRestoredRes.json.resigned_records.find((r: any) => r.employee_id === listAfterBlank.json.employees[0].id);
    assert.equal(restoredRec.resignation_letter_original_name, "resignation_scan.png");
    const getRestoredLetter = await fetch(`${baseUrl}/api/hr-admin/resigned/${restoredRec.id}/letter`, { headers: { cookie } });
    assert.equal(getRestoredLetter.status, 200);

    const salaryListRes = await reqWithCookie(baseUrl, "/api/hr-admin/salary", {}, cookie);
    assert.equal(salaryListRes.status, 200);

    // Bulk delete security check: blocked without Admin password (403), succeeds with valid password + creates Safety backup
    const blockedEmpBulk = await reqWithCookie(
      baseUrl,
      "/api/employees/bulk-delete",
      { method: "POST", body: JSON.stringify({ ids: [emp1.json.id] }) },
      cookie
    );
    assert.equal(blockedEmpBulk.status, 403);

    const delAllEmp = await reqWithCookie(
      baseUrl,
      "/api/employees/bulk-delete",
      { method: "POST", body: JSON.stringify({ ids: [emp1.json.id], admin_password: okForgot.json.generated_password }) },
      cookie
    );
    assert.equal(delAllEmp.status, 200);
    assert.equal(delAllEmp.json.deleted, 1);
    assert.ok(delAllEmp.json.safety_backup);

    const binList = await reqWithCookie(baseUrl, "/api/settings/recycle-bin?module=employees", {}, cookie);
    const binItem = binList.json.items.find((it: any) => String(it.object_pk) === String(emp1.json.id));
    const blockedBinBulk = await reqWithCookie(
      baseUrl,
      "/api/settings/recycle-bin/bulk-delete",
      { method: "POST", body: JSON.stringify({ ids: [binItem.id], force: true }) },
      cookie
    );
    assert.equal(blockedBinBulk.status, 403);

    const bulkDelRes = await reqWithCookie(
      baseUrl,
      "/api/settings/recycle-bin/bulk-delete",
      { method: "POST", body: JSON.stringify({ ids: [binItem.id], force: true, admin_password: okForgot.json.generated_password }) },
      cookie
    );
    assert.equal(bulkDelRes.status, 200);
    assert.equal(bulkDelRes.json.deleted, 1);
    assert.ok(bulkDelRes.json.safety_backup);
  } finally {
    server.close();
  }
});
