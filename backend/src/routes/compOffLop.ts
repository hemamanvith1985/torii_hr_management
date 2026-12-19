import { Router } from "express";
import { getDb } from "../db/connection.js";
import { getCompOffSummary } from "../services/leaveEngine.js";
import { refreshSavedMonthlyStatementIfAny } from "../services/monthlyStatement.js";
import { getModuleRecycleItems, softDeleteCompOff, softDeleteLop } from "../services/recycleBin.js";
import { exportGenericExcelBuffer, exportGenericPdfBuffer, generateReportDataset } from "../services/reports.js";
import { logAudit } from "../utils/audit.js";
import { requireAdmin, requireModuleAccess } from "../utils/auth.js";
import { nowIso, round2, todayIso } from "../utils/format.js";

const router = Router();

// COMP OFF
router.get("/comp-off", requireModuleAccess("comp_off"), (req, res) => {
  const db = getDb();
  const empFilter = String(req.query.employee || "").trim();

  let recSql = `SELECT c.*, e.employee_id AS emp_code, e.full_name AS employee_name
                FROM hr_compoffrecord c JOIN hr_employee e ON e.id = c.employee_id WHERE e.is_deleted = 0`;
  const recArgs: any[] = [];
  if (empFilter) {
    recSql += " AND (e.full_name LIKE ? OR e.employee_id LIKE ?)";
    recArgs.push(`%${empFilter}%`, `%${empFilter}%`);
  }
  recSql += " ORDER BY c.worked_date DESC, c.id DESC LIMIT 200";
  const records = db.prepare(recSql).all(...recArgs) as Array<Record<string, any>>;

  let empSql = "SELECT id, employee_id, full_name FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0";
  const empArgs: any[] = [];
  if (empFilter) {
    empSql += " AND (full_name LIKE ? OR employee_id LIKE ?)";
    empArgs.push(`%${empFilter}%`, `%${empFilter}%`);
  }
  empSql += " ORDER BY full_name";
  const emps = db.prepare(empSql).all(...empArgs) as Array<Record<string, any>>;

  const summaries = emps
    .map((emp) => ({ employee_pk: emp.id, employee_id: emp.employee_id, full_name: emp.full_name, ...getCompOffSummary(emp.id) }))
    .filter((s) => s.earned > 0 || s.utilised > 0 || s.expired > 0 || Boolean(empFilter));

  res.json({
    records,
    summaries,
    employees: db.prepare("SELECT id, employee_id, full_name FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0 ORDER BY full_name").all(),
    deleted_items: getModuleRecycleItems("comp_off"),
  });
});

router.post("/comp-off", requireAdmin, (req, res) => {
  const db = getDb();
  const b = req.body || {};
  const empId = Number(b.employee_pk || b.employee);
  const workedDate = String(b.worked_date || "").slice(0, 10);
  if (!empId || !workedDate) {
    res.status(400).json({ error: "Employee and Worked Date are required." });
    return;
  }
  const weekday = new Date(workedDate).toLocaleDateString("en-US", { weekday: "long" });
  const now = nowIso();
  const ins = db
    .prepare(
      `INSERT INTO hr_compoffrecord (employee_id, worked_date, worked_day, comp_off_earned, availed_date, comp_off_utilised, expiry_date, approval_status, remarks, source, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Manual', ?, ?, ?)`
    )
    .run(
      empId,
      workedDate,
      String(b.worked_day || weekday),
      Number(b.comp_off_earned ?? 1),
      b.availed_date || null,
      Number(b.comp_off_utilised ?? 0),
      b.expiry_date || null,
      String(b.approval_status || "Approved"),
      String(b.remarks || ""),
      req.hrUser!.id,
      now,
      now
    );
  const recId = Number(ins.lastInsertRowid);
  logAudit(req.hrUser, "CREATE", "CompOffRecord", recId, `Recorded Comp Off #${recId}`);
  res.status(201).json({ ok: true, id: recId });
});

router.put("/comp-off/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const recId = Number(req.params.id);
  const ex = db.prepare("SELECT * FROM hr_compoffrecord WHERE id = ?").get(recId) as Record<string, any> | undefined;
  if (!ex) {
    res.status(404).json({ error: "Comp Off entry not found." });
    return;
  }
  const b = req.body || {};
  const workedDate = String(b.worked_date || ex.worked_date).slice(0, 10);
  db.prepare(
    `UPDATE hr_compoffrecord SET worked_date=?, worked_day=?, comp_off_earned=?, availed_date=?, comp_off_utilised=?, expiry_date=?, approval_status=?, remarks=?, updated_at=? WHERE id=?`
  ).run(
    workedDate,
    String(b.worked_day || ex.worked_day),
    Number(b.comp_off_earned ?? ex.comp_off_earned),
    b.availed_date === "" ? null : (b.availed_date ?? ex.availed_date),
    Number(b.comp_off_utilised ?? ex.comp_off_utilised),
    b.expiry_date === "" ? null : (b.expiry_date ?? ex.expiry_date),
    String(b.approval_status || ex.approval_status),
    String(b.remarks ?? ex.remarks),
    nowIso(),
    recId
  );
  logAudit(req.hrUser, "UPDATE", "CompOffRecord", recId, `Updated Comp Off #${recId}`);
  res.json({ ok: true });
});

router.delete("/comp-off/:id", requireAdmin, (req, res) => {
  try {
    const binId = softDeleteCompOff(Number(req.params.id), req.hrUser);
    res.json({ ok: true, recycle_bin_id: binId });
  } catch (err: any) {
    res.status(404).json({ error: err?.message || "Comp Off entry not found." });
  }
});

// LOP MANAGEMENT
router.get("/lop", requireModuleAccess("lop"), async (req, res) => {
  const db = getDb();
  const today = todayIso();
  const year = Number(req.query.year || today.slice(0, 4));
  const monthParam = String(req.query.month || "").trim();
  const monthInt = monthParam && /^\d+$/.test(monthParam) ? Number(monthParam) : null;
  const empFilter = String(req.query.employee || "").trim();

  const fmt = String(req.query.export || "").trim();
  if (fmt === "excel" || fmt === "pdf") {
    const ds = generateReportDataset(
      "lop",
      { year, month: monthInt || "", employee_name: empFilter },
      req.hrUser!.is_admin
    );
    logAudit(req.hrUser, "EXPORT", "LOPRecord", "", `Exported LOP report (${fmt.toUpperCase()})`);
    if (fmt === "excel") {
      const buf = await exportGenericExcelBuffer(ds.title, ds.headers, ds.rows);
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="torii_lop_${year}.xlsx"`);
      res.send(buf);
      return;
    }
    const buf = await exportGenericPdfBuffer(ds.title, ds.headers, ds.rows);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="torii_lop_${year}.pdf"`);
    res.send(buf);
    return;
  }

  const clauses = ["e.is_deleted = 0", "l.year = ?"];
  const args: any[] = [year];
  if (monthInt) {
    clauses.push("l.month = ?");
    args.push(monthInt);
  }
  if (empFilter) {
    clauses.push("(e.full_name LIKE ? OR e.employee_id LIKE ?)");
    args.push(`%${empFilter}%`, `%${empFilter}%`);
  }

  const records = db
    .prepare(
      `SELECT l.*, e.employee_id AS emp_code, e.full_name AS employee_name
       FROM hr_loprecord l JOIN hr_employee e ON e.id = l.employee_id
       WHERE ${clauses.join(" AND ")} ORDER BY l.date DESC, l.id DESC LIMIT 200`
    )
    .all(...args);

  const emps = db
    .prepare("SELECT id, employee_id, full_name FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0 ORDER BY full_name")
    .all() as Array<Record<string, any>>;

  const summaryRows: Array<any> = [];
  for (const emp of emps) {
    const mSql = monthInt
      ? "SELECT COALESCE(SUM(days), 0) AS t FROM hr_loprecord WHERE employee_id = ? AND year = ? AND month = ?"
      : "SELECT COALESCE(SUM(days), 0) AS t FROM hr_loprecord WHERE employee_id = ? AND year = ?";
    const monthlyTot = round2(Number((db.prepare(mSql).get(...(monthInt ? [emp.id, year, monthInt] : [emp.id, year])) as any).t || 0));
    const overallTot = round2(
      Number((db.prepare("SELECT COALESCE(SUM(days), 0) AS t FROM hr_loprecord WHERE employee_id = ?").get(emp.id) as any).t || 0)
    );
    if (monthlyTot > 0 || overallTot > 0) {
      summaryRows.push({
        employee_pk: emp.id,
        employee_id: emp.employee_id,
        full_name: emp.full_name,
        monthly_total: monthlyTot,
        overall_total: overallTot,
      });
    }
  }

  res.json({
    selected_year: year,
    selected_month: monthInt,
    records,
    summary_rows: summaryRows,
    employees: emps,
    deleted_items: getModuleRecycleItems("lop"),
  });
});

router.post("/lop", requireAdmin, (req, res) => {
  const db = getDb();
  const b = req.body || {};
  const empId = Number(b.employee_pk || b.employee);
  const dt = String(b.date || todayIso()).slice(0, 10);
  const days = Number(b.days ?? 1);
  if (!empId || !dt) {
    res.status(400).json({ error: "Employee and Date are required." });
    return;
  }
  const year = Number(dt.slice(0, 4));
  const month = Number(dt.slice(5, 7));
  const now = nowIso();
  const ins = db
    .prepare(
      `INSERT INTO hr_loprecord (employee_id, date, month, year, days, reason, remarks, source, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Manual', ?, ?, ?)`
    )
    .run(empId, dt, month, year, days, String(b.reason || ""), String(b.remarks || ""), req.hrUser!.id, now, now);
  refreshSavedMonthlyStatementIfAny(year, month);
  const id = Number(ins.lastInsertRowid);
  logAudit(req.hrUser, "CREATE", "LOPRecord", id, `Recorded ${days} LOP day(s) on ${dt}`);
  res.status(201).json({ ok: true, id });
});

router.put("/lop/:id", requireAdmin, (req, res) => {
  const db = getDb();
  const lopId = Number(req.params.id);
  const ex = db.prepare("SELECT * FROM hr_loprecord WHERE id = ?").get(lopId) as Record<string, any> | undefined;
  if (!ex) {
    res.status(404).json({ error: "LOP entry not found." });
    return;
  }
  const b = req.body || {};
  const dt = String(b.date || ex.date).slice(0, 10);
  const year = Number(dt.slice(0, 4));
  const month = Number(dt.slice(5, 7));
  const days = Number(b.days ?? ex.days);
  db.prepare(
    `UPDATE hr_loprecord SET date=?, month=?, year=?, days=?, reason=?, remarks=?, updated_at=? WHERE id=?`
  ).run(dt, month, year, days, String(b.reason ?? ex.reason), String(b.remarks ?? ex.remarks), nowIso(), lopId);
  refreshSavedMonthlyStatementIfAny(year, month);
  logAudit(req.hrUser, "UPDATE", "LOPRecord", lopId, `Edited LOP #${lopId}`);
  res.json({ ok: true });
});

router.delete("/lop/:id", requireAdmin, (req, res) => {
  try {
    const binId = softDeleteLop(Number(req.params.id), req.hrUser);
    res.json({ ok: true, recycle_bin_id: binId });
  } catch (err: any) {
    res.status(404).json({ error: err?.message || "LOP entry not found." });
  }
});

export default router;
