import { Router } from "express";
import multer from "multer";
import { getDb } from "../db/connection.js";
import { buildAnnualLeaveSummary, buildMonthlyAttendanceReport } from "../services/leaveEngine.js";
import {
  DEFAULT_CAMPUS_HEADING,
  DEFAULT_DEPT_HEADING,
  exportMonthlyStatementExcelBuffer,
  exportMonthlyStatementPdfBuffer,
  generateStatementRowsFromDb,
  parseMonthlyStatementBuffer,
  saveMonthlyStatement,
} from "../services/monthlyStatement.js";
import { getModuleRecycleItems, softDeleteMonthlyStatement } from "../services/recycleBin.js";
import {
  REPORT_CATALOG,
  exportEmployeeInformationSheetPdfBuffer,
  exportGenericExcelBuffer,
  exportGenericPdfBuffer,
  filterEmployees,
  generateReportDataset,
} from "../services/reports.js";
import { logAudit } from "../utils/audit.js";
import { requireAdmin, requireModuleAccess } from "../utils/auth.js";
import { MONTH_NAMES, todayIso } from "../utils/format.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

router.get("/hub", requireModuleAccess("reports"), async (req, res) => {
  const db = getDb();
  const reportKey = String(req.query.report || "").trim();
  const fmt = String(req.query.fmt || "").trim();
  const params = {
    year: String(req.query.year || todayIso().slice(0, 4)),
    month: String(req.query.month || ""),
    department: String(req.query.department || ""),
    employee_name: String(req.query.employee_name || ""),
    employee_id: String(req.query.employee_id || ""),
    from_date: String(req.query.from_date || ""),
    to_date: String(req.query.to_date || ""),
  };

  let preview: { title: string; headers: string[]; rows: string[][] } | null = null;
  if (reportKey) {
    try {
      preview = generateReportDataset(reportKey, params, req.hrUser!.is_admin);
      if (fmt === "excel") {
        logAudit(req.hrUser, "EXPORT", "Report", reportKey, `Downloaded Excel report: ${preview.title}`);
        const buf = await exportGenericExcelBuffer(preview.title, preview.headers, preview.rows);
        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.setHeader("Content-Disposition", `attachment; filename="torii_${reportKey}.xlsx"`);
        res.send(buf);
        return;
      }
      if (fmt === "pdf") {
        logAudit(req.hrUser, "EXPORT", "Report", reportKey, `Downloaded PDF report: ${preview.title}`);
        const buf =
          reportKey === "employee_master"
            ? await exportEmployeeInformationSheetPdfBuffer(filterEmployees(params), req.hrUser!.is_admin)
            : await exportGenericPdfBuffer(preview.title, preview.headers, preview.rows);
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `attachment; filename="torii_${reportKey}.pdf"`);
        res.send(buf);
        return;
      }
    } catch (err: any) {
      res.status(403).json({ error: err?.message || "Report error" });
      return;
    }
  }

  const departments = (
    db.prepare("SELECT DISTINCT department FROM hr_employee WHERE is_deleted = 0 AND department != '' ORDER BY department").all() as Array<{
      department: string;
    }>
  ).map((d) => d.department);

  res.json({
    catalog: REPORT_CATALOG.filter((c) => req.hrUser!.is_admin || !c.adminOnly),
    departments,
    preview,
  });
});

router.get("/monthly", requireModuleAccess("reports"), async (req, res) => {
  const db = getDb();
  const today = todayIso();
  const year = Number(req.query.year || today.slice(0, 4));
  const month = Number(req.query.month || today.slice(5, 7));
  const dept = String(req.query.department || "").trim();
  const q = String(req.query.q || "").trim();
  const fmt = String(req.query.export || "").trim();

  if (fmt === "excel" || fmt === "pdf") {
    const ds = generateReportDataset("monthly_attendance", { year, month, department: dept, employee_name: q }, req.hrUser!.is_admin);
    logAudit(req.hrUser, "EXPORT", "MonthlyReport", `${year}-${month}`, `Exported Monthly Report (${fmt.toUpperCase()})`);
    if (fmt === "excel") {
      const buf = await exportGenericExcelBuffer(ds.title, ds.headers, ds.rows);
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="torii_monthly_${year}_${String(month).padStart(2, "0")}.xlsx"`);
      res.send(buf);
      return;
    }
    const buf = await exportGenericPdfBuffer(ds.title, ds.headers, ds.rows);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="torii_monthly_${year}_${String(month).padStart(2, "0")}.pdf"`);
    res.send(buf);
    return;
  }

  const rows = buildMonthlyAttendanceReport(year, month, dept, q);
  const departments = (
    db.prepare("SELECT DISTINCT department FROM hr_employee WHERE is_deleted = 0 AND department != '' ORDER BY department").all() as Array<{
      department: string;
    }>
  ).map((d) => d.department);

  res.json({
    selected_year: year,
    selected_month: month,
    month_name: MONTH_NAMES[month - 1],
    rows,
    departments,
  });
});

router.get("/annual", requireModuleAccess("reports"), async (req, res) => {
  const db = getDb();
  const today = todayIso();
  const year = Number(req.query.year || today.slice(0, 4));
  const dept = String(req.query.department || "").trim();
  const q = String(req.query.q || "").trim();
  const fmt = String(req.query.export || "").trim();

  if (fmt === "excel" || fmt === "pdf") {
    const ds = generateReportDataset("annual_attendance", { year, department: dept, employee_name: q }, req.hrUser!.is_admin);
    logAudit(req.hrUser, "EXPORT", "AnnualReport", String(year), `Exported Annual Report (${fmt.toUpperCase()})`);
    if (fmt === "excel") {
      const buf = await exportGenericExcelBuffer(ds.title, ds.headers, ds.rows);
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="torii_annual_${year}.xlsx"`);
      res.send(buf);
      return;
    }
    const buf = await exportGenericPdfBuffer(ds.title, ds.headers, ds.rows);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="torii_annual_${year}.pdf"`);
    res.send(buf);
    return;
  }

  const rows = buildAnnualLeaveSummary(year, dept, q);
  const departments = (
    db.prepare("SELECT DISTINCT department FROM hr_employee WHERE is_deleted = 0 AND department != '' ORDER BY department").all() as Array<{
      department: string;
    }>
  ).map((d) => d.department);

  res.json({
    selected_year: year,
    rows,
    departments,
    deleted_items: getModuleRecycleItems("annual_reports"),
  });
});

router.get("/monthly-statement", requireModuleAccess("reports"), async (req, res) => {
  const db = getDb();
  const today = todayIso();
  const year = Number(req.query.year || today.slice(0, 4));
  const month = Number(req.query.month || today.slice(5, 7));

  const savedStmt = db.prepare("SELECT * FROM hr_monthlyhrstatement WHERE year = ? AND month = ?").get(year, month) as
    | Record<string, any>
    | undefined;
  let displayRows = savedStmt
    ? (
        db
          .prepare("SELECT * FROM hr_monthlyhrstatementrow WHERE statement_id = ? ORDER BY sl_no, id")
          .all(savedStmt.id) as Array<any>
      ).map((r) => ({
        sl_no: r.sl_no,
        employee_pk: r.employee_id,
        emp_id: r.emp_id,
        staff_name: r.staff_name,
        department_group: r.department_group,
        cl_credit: r.cl_credit,
        cl_utilised: r.cl_utilised,
        cl_balance: r.cl_balance,
        lop_days: r.lop_days,
        remarks: r.remarks,
        discrepancy_note: r.discrepancy_note,
      }))
    : generateStatementRowsFromDb(year, month);

  const campusHeading = savedStmt?.campus_heading || DEFAULT_CAMPUS_HEADING;
  const deptHeading = savedStmt?.department_heading || DEFAULT_DEPT_HEADING;
  const fmt = String(req.query.export || "").trim();

  if (fmt === "excel") {
    logAudit(req.hrUser, "EXPORT", "MonthlyHRStatement", `${year}-${month}`, `Downloaded Monthly HR Statement Excel (${month}/${year})`);
    const buf = await exportMonthlyStatementExcelBuffer(displayRows, year, month, campusHeading, deptHeading);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="torii_monthly_hr_statement_${year}_${String(month).padStart(2, "0")}.xlsx"`);
    res.send(buf);
    return;
  }
  if (fmt === "pdf") {
    logAudit(req.hrUser, "EXPORT", "MonthlyHRStatement", `${year}-${month}`, `Downloaded Monthly HR Statement PDF (${month}/${year})`);
    const buf = await exportMonthlyStatementPdfBuffer(displayRows, year, month, campusHeading, deptHeading);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="torii_monthly_hr_statement_${year}_${String(month).padStart(2, "0")}.pdf"`);
    res.send(buf);
    return;
  }

  const savedHistory = db
    .prepare("SELECT id, year, month, source, is_finalized, updated_at FROM hr_monthlyhrstatement ORDER BY year DESC, month DESC LIMIT 24")
    .all();

  res.json({
    selected_year: year,
    selected_month: month,
    month_name_upper: MONTH_NAMES[month - 1].toUpperCase(),
    saved_stmt: savedStmt || null,
    campus_heading: campusHeading,
    department_heading: deptHeading,
    source_label: savedStmt ? savedStmt.source : "Live Preview (Generated from HR Records)",
    rows: displayRows,
    saved_history: savedHistory,
    deleted_items: getModuleRecycleItems("monthly_hr_statement"),
  });
});

router.post("/monthly-statement/generate", requireAdmin, (req, res) => {
  const year = Number(req.body?.year || todayIso().slice(0, 4));
  const month = Number(req.body?.month || todayIso().slice(5, 7));
  const rows = generateStatementRowsFromDb(year, month);
  const stmtId = saveMonthlyStatement(year, month, rows, "Generated", DEFAULT_CAMPUS_HEADING, DEFAULT_DEPT_HEADING, false, req.hrUser!.id);
  logAudit(req.hrUser, "CREATE", "MonthlyHRStatement", stmtId, `Generated Monthly HR Statement for ${month}/${year}`);
  res.json({ ok: true, id: stmtId, rows });
});

router.post("/monthly-statement/upload", requireAdmin, upload.single("statement_file"), (req, res) => {
  const year = Number(req.body?.year || todayIso().slice(0, 4));
  const month = Number(req.body?.month || todayIso().slice(5, 7));
  if (!req.file) {
    res.status(400).json({ error: "Please upload an .xlsx or .xls file." });
    return;
  }
  const parsed = parseMonthlyStatementBuffer(req.file.buffer, req.file.originalname, year, month);
  res.json(parsed);
});

router.post("/monthly-statement/save", requireAdmin, (req, res) => {
  const db = getDb();
  const b = req.body || {};
  const year = Number(b.year || todayIso().slice(0, 4));
  const month = Number(b.month || todayIso().slice(5, 7));
  const existing = db.prepare("SELECT id FROM hr_monthlyhrstatement WHERE year = ? AND month = ?").get(year, month);
  if (existing && !b.confirm_overwrite) {
    res.status(409).json({
      needs_overwrite_confirm: true,
      error: `A saved statement for ${MONTH_NAMES[month - 1]} ${year} already exists. Please confirm overwrite before saving.`,
    });
    return;
  }
  const rows = Array.isArray(b.rows) ? b.rows : [];
  const stmtId = saveMonthlyStatement(
    year,
    month,
    rows,
    String(b.source || "Edited"),
    String(b.campus_heading || DEFAULT_CAMPUS_HEADING),
    String(b.department_heading || DEFAULT_DEPT_HEADING),
    Boolean(b.is_finalized),
    req.hrUser!.id
  );
  logAudit(req.hrUser, "UPDATE", "MonthlyHRStatement", stmtId, `Saved Monthly HR Statement (${rows.length} rows)`);
  res.json({ ok: true, id: stmtId });
});

router.delete("/monthly-statement/:id", requireAdmin, (req, res) => {
  try {
    const binId = softDeleteMonthlyStatement(Number(req.params.id), req.hrUser);
    res.json({ ok: true, recycle_bin_id: binId });
  } catch (err: any) {
    res.status(404).json({ error: err?.message || "Statement not found." });
  }
});

export default router;
