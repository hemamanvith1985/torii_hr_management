import { Router } from "express";
import multer from "multer";
import { getDb } from "../db/connection.js";
import {
  SHEET_TYPE_CHOICES,
  analyzeWorkbookBuffer,
  executeStagedImport,
  generateModuleTemplate,
  reanalyzeStagedSheet,
} from "../services/excelImport.js";
import { exportMonthlyStatementExcelBuffer } from "../services/monthlyStatement.js";
import {
  exportEmployeeInformationSheetPdfBuffer,
  exportGenericExcelBuffer,
  exportGenericPdfBuffer,
  filterEmployees,
  generateReportDataset,
} from "../services/reports.js";
import { logAudit } from "../utils/audit.js";
import { requireAdmin, requireModuleAccess } from "../utils/auth.js";
import { todayIso } from "../utils/format.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

const MODULE_META: Record<string, { title: string; forcedType: string; reportKey: string; perm: any }> = {
  employees: { title: "Employee Management", forcedType: "employee_master", reportKey: "employee_master", perm: "employees" },
  daily_attendance: { title: "Daily Attendance", forcedType: "daily_attendance", reportKey: "daily_attendance", perm: "attendance" },
  leave: { title: "Leave Management", forcedType: "date_wise_leave", reportKey: "date_wise_leave", perm: "leave" },
  comp_off: { title: "Comp Off Management", forcedType: "comp_off", reportKey: "comp_off", perm: "comp_off" },
  lop: { title: "LOP Management", forcedType: "lop", reportKey: "lop", perm: "lop" },
  resigned: { title: "Resigned Employees", forcedType: "resigned_employees", reportKey: "resigned_employees", perm: "resigned" },
  salary: { title: "Salary Details", forcedType: "salary", reportKey: "salary", perm: "admin" },
  annual_reports: { title: "Annual Reports", forcedType: "date_wise_leave", reportKey: "annual_attendance", perm: "reports" },
  monthly_reports: { title: "Monthly Reports", forcedType: "monthly_summary", reportKey: "monthly_attendance", perm: "reports" },
};

router.get("/batches", requireAdmin, (_req, res) => {
  const db = getDb();
  const batches = db.prepare("SELECT * FROM hr_importbatch ORDER BY created_at DESC LIMIT 20").all();
  res.json({ batches, sheet_type_choices: SHEET_TYPE_CHOICES });
});

router.post("/analyze", requireAdmin, upload.single("excel_file"), (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: "Please select or drop an Excel file (.xlsx or .xls)." });
    return;
  }
  const lower = req.file.originalname.toLowerCase();
  if (!lower.endsWith(".xlsx") && !lower.endsWith(".xls")) {
    res.status(400).json({ error: "Only .xlsx and .xls Excel files are supported." });
    return;
  }
  const defaultYear = Number(req.body?.default_year || todayIso().slice(0, 4));
  const forcedType = req.body?.forced_type ? String(req.body.forced_type) : undefined;
  const meta = analyzeWorkbookBuffer(req.file.buffer, req.file.originalname, defaultYear, forcedType);
  res.json({ ...meta, sheet_type_choices: SHEET_TYPE_CHOICES });
});

router.post("/reanalyze-sheet", requireAdmin, (req, res) => {
  const { stage_id, sheet_name, import_type } = req.body || {};
  if (!stage_id || !sheet_name || !import_type) {
    res.status(400).json({ error: "Missing stage_id, sheet_name, or import_type." });
    return;
  }
  try {
    const sheet = reanalyzeStagedSheet(String(stage_id), String(sheet_name), String(import_type));
    res.json({ sheet });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "Failed to re-analyze sheet." });
  }
});

router.post("/execute", requireAdmin, (req, res) => {
  const { stage_id, sheets, overwrite_existing } = req.body || {};
  if (!stage_id) {
    res.status(400).json({ error: "Missing stage_id." });
    return;
  }
  try {
    const result = executeStagedImport(
      String(stage_id),
      Array.isArray(sheets) ? sheets : [],
      Boolean(overwrite_existing),
      req.hrUser
    );
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "Import failed." });
  }
});

router.get("/module/:moduleKey/template", requireModuleAccess("dashboard"), async (req, res) => {
  const moduleKey = String(req.params.moduleKey);
  if (moduleKey === "monthly_statement" || moduleKey === "monthly_reports") {
    const today = todayIso();
    const buf = await exportMonthlyStatementExcelBuffer(
      [
        {
          sl_no: 1,
          employee_pk: null,
          emp_id: "001",
          staff_name: "Aarav Mehta (Sample)",
          department_group: "TORII",
          cl_credit: 4,
          cl_utilised: 1,
          cl_balance: 3,
          lop_days: 0,
          remarks: "",
          discrepancy_note: "",
        },
      ],
      Number(today.slice(0, 4)),
      Number(today.slice(5, 7))
    );
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="torii_${moduleKey}_template.xlsx"`);
    res.send(buf);
    return;
  }
  const tpl = generateModuleTemplate(moduleKey);
  const buf = await exportGenericExcelBuffer(tpl.title, tpl.headers, tpl.rows, tpl.dropdowns);
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="torii_${moduleKey}_template.xlsx"`);
  res.send(buf);
});

router.get("/module/:moduleKey/export", requireModuleAccess("dashboard"), async (req, res) => {
  const moduleKey = String(req.params.moduleKey);
  const meta = MODULE_META[moduleKey];
  if (!meta) {
    res.status(404).json({ error: "Unknown module." });
    return;
  }
  if (meta.perm === "admin" && !req.hrUser!.is_admin) {
    res.status(403).json({ error: "Admin access required." });
    return;
  }
  const hrUser = req.hrUser!;
  if (meta.perm !== "admin" && !hrUser.permissions[meta.perm as keyof typeof hrUser.permissions]) {
    res.status(403).json({ error: "Access denied." });
    return;
  }
  const fmt = String(req.query.fmt || "excel");
  const filterParams = {
    year: String(req.query.year || todayIso().slice(0, 4)),
    month: String(req.query.month || ""),
    department: String(req.query.department || ""),
    employee_name: String(req.query.q || req.query.employee || ""),
    employee_id: String(req.query.employee_id || ""),
    employee_pk: String(req.query.employee_pk || req.query.id || ""),
  };
  const ds = generateReportDataset(meta.reportKey, filterParams, req.hrUser!.is_admin);
  logAudit(req.hrUser, "EXPORT", meta.title, moduleKey, `Exported ${meta.title} (${fmt.toUpperCase()})`);
  const singleSuffix = filterParams.employee_pk ? `_${filterParams.employee_pk}` : "";
  if (fmt === "pdf") {
    const buf =
      meta.reportKey === "employee_master"
        ? await exportEmployeeInformationSheetPdfBuffer(filterEmployees(filterParams), req.hrUser!.is_admin)
        : await exportGenericPdfBuffer(ds.title, ds.headers, ds.rows);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="torii_${moduleKey}${singleSuffix}.pdf"`);
    res.send(buf);
    return;
  }
  const buf = await exportGenericExcelBuffer(ds.title, ds.headers, ds.rows);
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="torii_${moduleKey}${singleSuffix}.xlsx"`);
  res.send(buf);
});

export default router;
