import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { getDb, getPaths } from "../db/connection.js";
import { computeEmploymentDuration } from "../services/reports.js";
import { getModuleRecycleItems, softDeleteDocument, softDeleteResigned, softDeleteSalary } from "../services/recycleBin.js";
import { logAudit } from "../utils/audit.js";
import { requireAdmin, requireModuleAccess } from "../utils/auth.js";
import { resolveEmployeeOrderClause, resolveResignedOrderClause } from "../utils/employeeSort.js";
import { nowIso, todayIso } from "../utils/format.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });
const ALLOWED_DOC_EXTS = new Set([".pdf", ".jpg", ".jpeg", ".png", ".doc", ".docx", ".xls", ".xlsx", ".txt"]);
const RESIGNATION_LETTER_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".jfif": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".pdf": "application/pdf",
};
const ALLOWED_RESIGNATION_LETTER_EXTS = new Set(Object.keys(RESIGNATION_LETTER_MIME));

// RESIGNED EMPLOYEES
router.get("/resigned", requireModuleAccess("resigned"), (req, res) => {
  const db = getDb();
  const q = String(req.query.q || "").trim();
  const department = String(req.query.department || "").trim();
  let sql = `SELECT r.*, e.employee_id AS emp_code, e.full_name AS employee_name, e.department, e.designation, e.date_of_joining
             FROM hr_resignedemployee r JOIN hr_employee e ON e.id = r.employee_id WHERE e.is_deleted = 0`;
  const args: any[] = [];
  if (q) {
    sql += " AND (e.full_name LIKE ? OR e.employee_id LIKE ?)";
    args.push(`%${q}%`, `%${q}%`);
  }
  if (department) {
    sql += " AND lower(TRIM(e.department)) = lower(?)";
    args.push(department);
  }
  sql += ` ${resolveResignedOrderClause("r", "e")}`;
  const rows = (db.prepare(sql).all(...args) as Array<Record<string, any>>).map((r) => ({
    ...r,
    total_employment_duration: computeEmploymentDuration(r.date_of_joining, r.last_working_date),
  }));
  const departments = (
    db
      .prepare(
        `SELECT DISTINCT TRIM(e.department) AS dept
         FROM hr_resignedemployee r JOIN hr_employee e ON e.id = r.employee_id
         WHERE e.is_deleted = 0 AND TRIM(COALESCE(e.department, '')) != ''
         ORDER BY dept ASC`
      )
      .all() as Array<{ dept: string }>
  ).map((d) => d.dept);

  res.json({
    resigned_records: rows,
    departments,
    employees: db.prepare(`SELECT id, employee_id, full_name FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0 ${resolveEmployeeOrderClause()}`).all(),
    deleted_items: getModuleRecycleItems("resigned"),
  });
});

router.post("/resigned", requireAdmin, upload.single("resignation_letter"), (req, res) => {
  const db = getDb();
  const paths = getPaths();
  const b = req.body || {};
  const empId = Number(b.employee_pk || b.employee);
  if (!empId) {
    res.status(400).json({ error: "Please select an employee." });
    return;
  }

  let newStoredName = "";
  let newOrigName = "";
  if (req.file) {
    const ext = path.extname(req.file.originalname).toLowerCase();
    if (!ALLOWED_RESIGNATION_LETTER_EXTS.has(ext)) {
      res.status(400).json({ error: `Unsupported file type '${ext}'. Upload PNG, JPG, JPEG, WEBP, GIF, BMP, or PDF.` });
      return;
    }
    newStoredName = `${crypto.randomBytes(12).toString("hex")}${ext}`;
    fs.writeFileSync(path.join(paths.documentsDir, newStoredName), req.file.buffer);
    newOrigName = req.file.originalname.slice(0, 240);
  }

  const now = nowIso();
  const exist = db.prepare("SELECT * FROM hr_resignedemployee WHERE employee_id = ?").get(empId) as Record<string, any> | undefined;
  let resId = 0;
  db.transaction(() => {
    if (exist) {
      const storedFile = newStoredName || exist.resignation_letter_filename || "";
      const origFile = newOrigName || exist.resignation_letter_original_name || "";
      db.prepare(
        `UPDATE hr_resignedemployee SET resignation_date=?, last_working_date=?, notice_period_served=?, reason_for_resignation=?, handover_status=?, assets_returned=?, experience_letter_status=?, relieving_letter_status=?, fnf_settlement_status=?, resignation_letter_filename=?, resignation_letter_original_name=?, remarks=?, updated_at=? WHERE id=?`
      ).run(
        b.resignation_date || null, b.last_working_date || null, b.notice_period_served || "", b.reason_for_resignation || "",
        b.handover_status || "Pending", b.assets_returned || "Pending", b.experience_letter_status || "Pending",
        b.relieving_letter_status || "Pending", b.fnf_settlement_status || "Pending", storedFile, origFile, b.remarks || "", now, exist.id
      );
      resId = exist.id;
    } else {
      const ins = db
        .prepare(
          `INSERT INTO hr_resignedemployee (employee_id, resignation_date, last_working_date, notice_period_served, reason_for_resignation, handover_status, assets_returned, experience_letter_status, relieving_letter_status, fnf_settlement_status, resignation_letter_filename, resignation_letter_original_name, remarks, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          empId, b.resignation_date || null, b.last_working_date || null, b.notice_period_served || "", b.reason_for_resignation || "",
          b.handover_status || "Pending", b.assets_returned || "Pending", b.experience_letter_status || "Pending",
          b.relieving_letter_status || "Pending", b.fnf_settlement_status || "Pending", newStoredName, newOrigName, b.remarks || "", now, now
        );
      resId = Number(ins.lastInsertRowid);
    }
    db.prepare("UPDATE hr_employee SET employee_status = 'Resigned', updated_at = ? WHERE id = ?").run(now, empId);
  })();

  if (newStoredName && exist?.resignation_letter_filename) {
    const oldTarget = path.resolve(paths.documentsDir, exist.resignation_letter_filename);
    if (oldTarget.startsWith(path.resolve(paths.documentsDir)) && fs.existsSync(oldTarget)) {
      fs.unlinkSync(oldTarget);
    }
  }
  logAudit(req.hrUser, "UPDATE", "ResignedEmployee", resId, `Saved resignation details for emp #${empId}`);
  res.json({ ok: true, id: resId });
});

router.put("/resigned/:id", requireAdmin, upload.single("resignation_letter"), (req, res) => {
  const db = getDb();
  const paths = getPaths();
  const resId = Number(req.params.id);
  const ex = db.prepare("SELECT * FROM hr_resignedemployee WHERE id = ?").get(resId) as Record<string, any> | undefined;
  if (!ex) {
    res.status(404).json({ error: "Resigned record not found." });
    return;
  }
  const b = req.body || {};

  let storedFile = ex.resignation_letter_filename || "";
  let origFile = ex.resignation_letter_original_name || "";
  const removeLetter = String(b.remove_resignation_letter || "") === "true" || b.remove_resignation_letter === true;
  if (req.file) {
    const ext = path.extname(req.file.originalname).toLowerCase();
    if (!ALLOWED_RESIGNATION_LETTER_EXTS.has(ext)) {
      res.status(400).json({ error: `Unsupported file type '${ext}'. Upload PNG, JPG, JPEG, WEBP, GIF, BMP, or PDF.` });
      return;
    }
    storedFile = `${crypto.randomBytes(12).toString("hex")}${ext}`;
    fs.writeFileSync(path.join(paths.documentsDir, storedFile), req.file.buffer);
    origFile = req.file.originalname.slice(0, 240);
  } else if (removeLetter) {
    storedFile = "";
    origFile = "";
  }

  db.prepare(
    `UPDATE hr_resignedemployee SET resignation_date=?, last_working_date=?, notice_period_served=?, reason_for_resignation=?, handover_status=?, assets_returned=?, experience_letter_status=?, relieving_letter_status=?, fnf_settlement_status=?, resignation_letter_filename=?, resignation_letter_original_name=?, remarks=?, updated_at=? WHERE id=?`
  ).run(
    b.resignation_date === "" ? null : (b.resignation_date ?? ex.resignation_date),
    b.last_working_date === "" ? null : (b.last_working_date ?? ex.last_working_date),
    b.notice_period_served ?? ex.notice_period_served,
    b.reason_for_resignation ?? ex.reason_for_resignation,
    b.handover_status ?? ex.handover_status,
    b.assets_returned ?? ex.assets_returned,
    b.experience_letter_status ?? ex.experience_letter_status,
    b.relieving_letter_status ?? ex.relieving_letter_status,
    b.fnf_settlement_status ?? ex.fnf_settlement_status,
    storedFile,
    origFile,
    b.remarks ?? ex.remarks,
    nowIso(),
    resId
  );

  if ((req.file || removeLetter) && ex.resignation_letter_filename && ex.resignation_letter_filename !== storedFile) {
    const oldTarget = path.resolve(paths.documentsDir, ex.resignation_letter_filename);
    if (oldTarget.startsWith(path.resolve(paths.documentsDir)) && fs.existsSync(oldTarget)) {
      fs.unlinkSync(oldTarget);
    }
  }
  logAudit(req.hrUser, "UPDATE", "ResignedEmployee", resId, `Updated resignation #${resId}`);
  res.json({ ok: true });
});

router.get("/resigned/:id/letter", requireModuleAccess("resigned"), (req, res) => {
  const db = getDb();
  const paths = getPaths();
  const row = db
    .prepare("SELECT id, resignation_letter_filename, resignation_letter_original_name FROM hr_resignedemployee WHERE id = ?")
    .get(Number(req.params.id)) as { id: number; resignation_letter_filename?: string; resignation_letter_original_name?: string } | undefined;
  if (!row?.resignation_letter_filename) {
    res.status(404).json({ error: "Resignation letter not uploaded." });
    return;
  }
  const target = path.resolve(paths.documentsDir, row.resignation_letter_filename);
  if (!target.startsWith(path.resolve(paths.documentsDir)) || !fs.existsSync(target)) {
    res.status(404).json({ error: "Resignation letter file missing on disk." });
    return;
  }
  const filename = row.resignation_letter_original_name || row.resignation_letter_filename;
  if (String(req.query.download || "") === "1") {
    logAudit(req.hrUser, "DOCUMENT_DOWNLOAD", "ResignedEmployee", row.id, `Downloaded resignation letter '${filename}'`);
    res.download(target, filename);
    return;
  }
  const ext = path.extname(row.resignation_letter_filename).toLowerCase();
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Cache-Control", "no-store");
  if (RESIGNATION_LETTER_MIME[ext]) {
    res.type(RESIGNATION_LETTER_MIME[ext]);
  }
  res.setHeader("Content-Disposition", `inline; filename="${filename.replace(/["\r\n]/g, "_")}"`);
  res.sendFile(target);
});

router.delete("/resigned/:id", requireAdmin, (req, res) => {
  try {
    const binId = softDeleteResigned(Number(req.params.id), req.hrUser);
    res.json({ ok: true, recycle_bin_id: binId });
  } catch (err: any) {
    res.status(404).json({ error: err?.message || "Record not found." });
  }
});

// DOCUMENTS
router.get("/documents", requireModuleAccess("documents"), (req, res) => {
  const db = getDb();
  const q = String(req.query.q || "").trim();
  const statusF = String(req.query.status || "").trim();
  const clauses = ["e.is_deleted = 0"];
  const args: any[] = [];
  if (q) {
    clauses.push("(e.full_name LIKE ? OR e.employee_id LIKE ? OR d.document_title LIKE ?)");
    args.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (statusF) {
    clauses.push("d.status = ?");
    args.push(statusF);
  }
  const docs = db
    .prepare(
      `SELECT d.*, e.employee_id AS emp_code, e.full_name AS employee_name
       FROM hr_employeedocument d JOIN hr_employee e ON e.id = d.employee_id
       WHERE ${clauses.join(" AND ")} ${resolveEmployeeOrderClause(undefined, "e")}, d.category`
    )
    .all(...args);
  res.json({
    documents: docs,
    employees: db.prepare(`SELECT id, employee_id, full_name FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0 ${resolveEmployeeOrderClause()}`).all(),
    deleted_items: getModuleRecycleItems("documents"),
  });
});

router.post("/documents", requireAdmin, upload.single("file"), (req, res) => {
  const db = getDb();
  const paths = getPaths();
  const b = req.body || {};
  const empId = Number(b.employee_pk || b.employee);
  const category = String(b.category || "Other Documents");
  const title = String(b.document_title || category).trim();
  if (!empId || !title) {
    res.status(400).json({ error: "Employee and Document Title are required." });
    return;
  }

  let storedName = "";
  let origName = "";
  let fileSize = 0;
  let status = String(b.status || "Pending");
  if (req.file) {
    const ext = path.extname(req.file.originalname).toLowerCase();
    if (!ALLOWED_DOC_EXTS.has(ext)) {
      res.status(400).json({ error: `Unsupported file type '${ext}'.` });
      return;
    }
    storedName = `${crypto.randomBytes(12).toString("hex")}${ext}`;
    fs.writeFileSync(path.join(paths.documentsDir, storedName), req.file.buffer);
    origName = req.file.originalname.slice(0, 240);
    fileSize = req.file.size;
    if (status === "Pending") status = "Submitted";
  }

  const now = nowIso();
  const ins = db
    .prepare(
      `INSERT INTO hr_employeedocument (employee_id, category, document_title, status, stored_filename, original_filename, file_size, remarks, uploaded_by_id, uploaded_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(empId, category, title, status, storedName, origName, fileSize, String(b.remarks || ""), req.hrUser!.id, now, now);
  const docId = Number(ins.lastInsertRowid);
  logAudit(req.hrUser, "DOCUMENT_UPLOAD", "EmployeeDocument", docId, `Saved document '${category}' (${status})`);
  res.status(201).json({ ok: true, id: docId });
});

router.put("/documents/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const docId = Number(req.params.id);
  const ex = db.prepare("SELECT * FROM hr_employeedocument WHERE id = ?").get(docId) as Record<string, any> | undefined;
  if (!ex) {
    res.status(404).json({ error: "Document not found." });
    return;
  }
  const b = req.body || {};
  db.prepare(
    `UPDATE hr_employeedocument SET category=?, document_title=?, status=?, remarks=?, updated_at=? WHERE id=?`
  ).run(
    String(b.category ?? ex.category),
    String(b.document_title ?? ex.document_title),
    String(b.status ?? ex.status),
    String(b.remarks ?? ex.remarks),
    nowIso(),
    docId
  );
  logAudit(req.hrUser, "UPDATE", "EmployeeDocument", docId, `Updated document #${docId}`);
  res.json({ ok: true });
});

router.get("/documents/:id/download", requireModuleAccess("documents"), (req, res) => {
  const db = getDb();
  const paths = getPaths();
  const doc = db.prepare("SELECT * FROM hr_employeedocument WHERE id = ?").get(Number(req.params.id)) as Record<string, any> | undefined;
  if (!doc?.stored_filename) {
    res.status(404).json({ error: "File not attached." });
    return;
  }
  const target = path.resolve(paths.documentsDir, doc.stored_filename);
  if (!target.startsWith(path.resolve(paths.documentsDir)) || !fs.existsSync(target)) {
    res.status(404).json({ error: "Document file missing on disk." });
    return;
  }
  logAudit(req.hrUser, "DOCUMENT_DOWNLOAD", "EmployeeDocument", doc.id, `Downloaded ${doc.original_filename || doc.stored_filename}`);
  res.download(target, doc.original_filename || doc.stored_filename);
});

router.delete("/documents/:id", requireAdmin, (req, res) => {
  try {
    const binId = softDeleteDocument(Number(req.params.id), req.hrUser);
    res.json({ ok: true, recycle_bin_id: binId });
  } catch (err: any) {
    res.status(404).json({ error: err?.message || "Document not found." });
  }
});

// SALARY DETAILS (Admin Only)
router.get("/salary", requireAdmin, (req, res) => {
  const db = getDb();
  const today = todayIso();
  const year = Number(req.query.year || today.slice(0, 4));
  const month = Number(req.query.month || today.slice(5, 7));
  const q = String(req.query.q || "").trim();

  let sql = `SELECT s.*, e.employee_id AS emp_code, e.full_name AS employee_name, e.designation, e.department
             FROM hr_salarydetail s JOIN hr_employee e ON e.id = s.employee_id WHERE e.is_deleted = 0`;
  const args: any[] = [];
  if (q) {
    sql += " AND (e.full_name LIKE ? OR e.employee_id LIKE ?)";
    args.push(`%${q}%`, `%${q}%`);
  }
  sql += ` ${resolveEmployeeOrderClause(undefined, "e")}`;
  const rows = (db.prepare(sql).all(...args) as Array<Record<string, any>>).map((s) => {
    const lop = (
      db.prepare("SELECT COALESCE(SUM(days), 0) AS t FROM hr_loprecord WHERE employee_id = ? AND year = ? AND month = ?").get(s.employee_id, year, month) as any
    ).t || 0;
    return { ...s, monthly_lop_days: lop };
  });

  const revisions = db
    .prepare(
      `SELECT r.*, e.employee_id AS emp_code, e.full_name AS employee_name
       FROM hr_salaryrevision r JOIN hr_employee e ON e.id = r.employee_id
       ORDER BY r.effective_date DESC, r.id DESC LIMIT 40`
    )
    .all();

  res.json({
    selected_year: year,
    selected_month: month,
    salary_records: rows,
    revisions,
    employees: db.prepare(`SELECT id, employee_id, full_name FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0 ${resolveEmployeeOrderClause()}`).all(),
    deleted_items: getModuleRecycleItems("salary"),
  });
});

router.post("/salary", requireAdmin, (req, res) => {
  const db = getDb();
  const b = req.body || {};
  const empId = Number(b.employee_pk || b.employee);
  if (!empId) {
    res.status(400).json({ error: "Please select an employee." });
    return;
  }
  const monthly = Number(b.monthly_salary || 0);
  const ctc = Number(b.annual_ctc || monthly * 12);
  const eff = String(b.effective_date || todayIso()).slice(0, 10);
  const rem = String(b.remarks || "");
  const now = nowIso();
  const existing = db.prepare("SELECT * FROM hr_salarydetail WHERE employee_id = ?").get(empId) as Record<string, any> | undefined;

  let salId = 0;
  db.transaction(() => {
    if (existing) {
      db.prepare(
        `INSERT INTO hr_salaryrevision (employee_id, previous_monthly_salary, new_monthly_salary, previous_annual_ctc, new_annual_ctc, effective_date, remarks, changed_by_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(empId, existing.monthly_salary, monthly, existing.annual_ctc, ctc, eff, rem || "Salary updated", req.hrUser!.id, now);
      db.prepare(
        `UPDATE hr_salarydetail SET monthly_salary=?, annual_ctc=?, effective_date=?, remarks=?, updated_by_id=?, updated_at=? WHERE id=?`
      ).run(monthly, ctc, eff, rem, req.hrUser!.id, now, existing.id);
      salId = existing.id;
    } else {
      const ins = db
        .prepare(
          `INSERT INTO hr_salarydetail (employee_id, monthly_salary, annual_ctc, effective_date, remarks, updated_by_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(empId, monthly, ctc, eff, rem, req.hrUser!.id, now);
      salId = Number(ins.lastInsertRowid);
      db.prepare(
        `INSERT INTO hr_salaryrevision (employee_id, previous_monthly_salary, new_monthly_salary, previous_annual_ctc, new_annual_ctc, effective_date, remarks, changed_by_id, created_at)
         VALUES (?, 0, ?, 0, ?, ?, ?, ?, ?)`
      ).run(empId, monthly, ctc, eff, rem || "Initial salary entry", req.hrUser!.id, now);
    }
  })();

  logAudit(req.hrUser, "UPDATE", "SalaryDetail", salId, `Saved salary details for emp #${empId}`);
  res.json({ ok: true, id: salId });
});

router.delete("/salary/:id", requireAdmin, (req, res) => {
  try {
    const binId = softDeleteSalary(Number(req.params.id), req.hrUser);
    res.json({ ok: true, recycle_bin_id: binId });
  } catch (err: any) {
    res.status(404).json({ error: err?.message || "Salary record not found." });
  }
});

export default router;
