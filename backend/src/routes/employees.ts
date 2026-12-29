import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { getDb, getPaths } from "../db/connection.js";
import { createBackup } from "../services/backup.js";
import { getCompOffSummary, getEmployeeLeaveBalance } from "../services/leaveEngine.js";
import { getModuleRecycleItems, softDeleteEmployee } from "../services/recycleBin.js";
import { exportGenericExcelBuffer, generateReportDataset } from "../services/reports.js";
import { logAudit } from "../utils/audit.js";
import { requireAdmin, requireModuleAccess, verifyPasswordDjangoCompatible } from "../utils/auth.js";
import { getDefaultEmployeeSort, normalizeEmployeeSort, resolveEmployeeOrderClause } from "../utils/employeeSort.js";
import { maskSensitiveText, nowIso, todayIso } from "../utils/format.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

function maskEmployeeForRole(emp: Record<string, any>, isAdmin: boolean) {
  if (isAdmin) {
    return {
      ...emp,
      masked: {
        pan_number: maskSensitiveText(emp.pan_number),
        aadhaar_number: maskSensitiveText(emp.aadhaar_number),
        pf_nps_number: maskSensitiveText(emp.pf_nps_number),
        bank_account_details: maskSensitiveText(emp.bank_account_details),
      },
    };
  }
  const clone = { ...emp };
  clone.pan_number = maskSensitiveText(emp.pan_number);
  clone.aadhaar_number = maskSensitiveText(emp.aadhaar_number);
  clone.pf_nps_number = maskSensitiveText(emp.pf_nps_number);
  clone.bank_account_details = maskSensitiveText(emp.bank_account_details);
  clone.bank_name = emp.bank_name ? "Restricted" : "";
  clone.bank_branch = emp.bank_branch ? "Restricted" : "";
  clone.ifsc_code = maskSensitiveText(emp.ifsc_code);
  clone.salary_notes = emp.salary_notes ? "Restricted" : "";
  clone.religion = emp.religion ? "Restricted" : "";
  clone.caste = emp.caste ? "Restricted" : "";
  clone.category = emp.category ? "Restricted" : "";
  return clone;
}

function buildEmployeeFilter(query: Record<string, any>) {
  const q = String(query.q || "").trim();
  const dept = String(query.department || "").trim();
  const desig = String(query.designation || "").trim();
  const status = String(query.status || "").trim();
  const showArchived = query.archived === "1" ? 1 : 0;

  let where = " WHERE is_deleted = 0 AND is_archived = ?";
  const args: any[] = [showArchived];
  if (q) {
    where += " AND (employee_id LIKE ? OR faculty_id LIKE ? OR full_name LIKE ? OR department LIKE ? OR designation LIKE ? OR torii_email LIKE ? OR mobile_number LIKE ?)";
    const pat = `%${q}%`;
    args.push(pat, pat, pat, pat, pat, pat, pat);
  }
  if (dept) {
    where += " AND lower(department) = lower(?)";
    args.push(dept);
  }
  if (desig) {
    where += " AND lower(designation) = lower(?)";
    args.push(desig);
  }
  if (status) {
    where += " AND employee_status = ?";
    args.push(status);
  }
  return { where, args };
}

router.get("/", requireModuleAccess("employees"), (req, res) => {
  const db = getDb();
  if (req.query.persist === "1" && req.hrUser?.is_admin) {
    const requestedSort = normalizeEmployeeSort(req.query.sort);
    if (requestedSort) {
      db.prepare("UPDATE hr_systemsetting SET default_employee_sort = ?, updated_at = ? WHERE id = 1").run(
        requestedSort,
        nowIso()
      );
    }
  }
  const activeSort = normalizeEmployeeSort(req.query.sort) || getDefaultEmployeeSort();
  const { where, args } = buildEmployeeFilter(req.query as Record<string, any>);
  const orderBy = resolveEmployeeOrderClause(activeSort);
  const rows = (db.prepare(`SELECT * FROM hr_employee${where} ${orderBy}`).all(...args) as Array<Record<string, any>>).map((e) =>
    maskEmployeeForRole(e, req.hrUser!.is_admin)
  );

  const departments = (
    db.prepare("SELECT DISTINCT department FROM hr_employee WHERE is_deleted = 0 AND department != '' ORDER BY department").all() as Array<{
      department: string;
    }>
  ).map((d) => d.department);
  const designations = (
    db.prepare("SELECT DISTINCT designation FROM hr_employee WHERE is_deleted = 0 AND designation != '' ORDER BY designation").all() as Array<{
      designation: string;
    }>
  ).map((d) => d.designation);

  const totalCount = (db.prepare("SELECT COUNT(*) AS c FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0").get() as any).c;
  const activeCount = (
    db.prepare("SELECT COUNT(*) AS c FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0 AND employee_status = 'Active'").get() as any
  ).c;
  const resignedCount = (
    db.prepare("SELECT COUNT(*) AS c FROM hr_employee WHERE is_deleted = 0 AND is_archived = 0 AND employee_status = 'Resigned'").get() as any
  ).c;

  res.json({
    employees: rows,
    departments,
    designations,
    active_sort: activeSort,
    summary: {
      total: totalCount,
      active: activeCount,
      resigned: resignedCount,
    },
    deleted_items: getModuleRecycleItems("employees"),
  });
});

router.put("/sort-preference", requireAdmin, (req, res) => {
  const db = getDb();
  const sortMode = normalizeEmployeeSort(req.body?.sort);
  if (!sortMode) {
    res.status(400).json({ error: "Invalid sort option." });
    return;
  }
  db.prepare("UPDATE hr_systemsetting SET default_employee_sort = ?, updated_at = ? WHERE id = 1").run(sortMode, nowIso());
  logAudit(req.hrUser, "UPDATE", "SystemSetting", 1, `Updated default employee sort order to ${sortMode}`);
  res.json({ ok: true, sort: sortMode });
});

router.put("/seniority-order", requireAdmin, (req, res) => {
  const db = getDb();
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  const now = nowIso();
  const stmt = db.prepare("UPDATE hr_employee SET seniority_order = ?, updated_at = ? WHERE id = ? AND is_deleted = 0");
  let updated = 0;
  db.transaction(() => {
    for (const item of items) {
      const empPk = Number(item?.id || 0);
      if (!empPk) continue;
      const rawRank = item?.seniority_order;
      const rank = rawRank === "" || rawRank === null || rawRank === undefined ? null : Number(rawRank);
      const safeRank = rank !== null && Number.isFinite(rank) && rank > 0 ? Math.round(rank) : null;
      stmt.run(safeRank, now, empPk);
      updated += 1;
    }
    db.prepare("UPDATE hr_systemsetting SET default_employee_sort = 'senior_to_junior', updated_at = ? WHERE id = 1").run(now);
  })();
  logAudit(req.hrUser, "UPDATE", "Employee", "", `Updated custom Seniority Order for ${updated} employee(s)`);
  res.json({ ok: true, updated });
});

router.get("/export", requireModuleAccess("employees"), async (req, res) => {
  const ds = generateReportDataset(
    "employee_master",
    {
      employee_name: String(req.query.q || ""),
      department: String(req.query.department || ""),
    },
    req.hrUser!.is_admin
  );
  logAudit(req.hrUser, "EXPORT", "Employee", "", `Exported Employee Master (${ds.rows.length} rows)`);
  const buf = await exportGenericExcelBuffer(ds.title, ds.headers, ds.rows);
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", 'attachment; filename="torii_employees.xlsx"');
  res.send(buf);
});

router.get("/:id", requireModuleAccess("employees"), (req, res) => {
  const db = getDb();
  const emp = db.prepare("SELECT * FROM hr_employee WHERE id = ? AND is_deleted = 0").get(Number(req.params.id)) as Record<string, any> | undefined;
  if (!emp) {
    res.status(404).json({ error: "Employee not found." });
    return;
  }
  const year = Number(req.query.year || todayIso().slice(0, 4));
  const clBal = getEmployeeLeaveBalance(emp.id, "CL", year);
  const elBal = getEmployeeLeaveBalance(emp.id, "EL", year);
  const coBal = getCompOffSummary(emp.id);

  const leaveHistory = db
    .prepare("SELECT * FROM hr_leaveapplication WHERE employee_id = ? ORDER BY from_date DESC, id DESC LIMIT 30")
    .all(emp.id);
  const attendanceHistory = db
    .prepare("SELECT * FROM hr_dailyattendance WHERE employee_id = ? ORDER BY date DESC LIMIT 30")
    .all(emp.id);
  const lopHistory = db.prepare("SELECT * FROM hr_loprecord WHERE employee_id = ? ORDER BY date DESC LIMIT 30").all(emp.id);
  const documents = db.prepare("SELECT * FROM hr_employeedocument WHERE employee_id = ? ORDER BY category").all(emp.id);
  const salaryDetail = req.hrUser!.is_admin
    ? db.prepare("SELECT * FROM hr_salarydetail WHERE employee_id = ?").get(emp.id)
    : null;
  const salaryRevisions = req.hrUser!.is_admin
    ? db.prepare("SELECT * FROM hr_salaryrevision WHERE employee_id = ? ORDER BY effective_date DESC, id DESC").all(emp.id)
    : [];
  const resignedDetail = db.prepare("SELECT * FROM hr_resignedemployee WHERE employee_id = ?").get(emp.id) || null;
  const designationHistory = db
    .prepare("SELECT * FROM hr_designationhistory WHERE employee_id = ? ORDER BY effective_date DESC, id DESC")
    .all(emp.id);

  res.json({
    employee: maskEmployeeForRole(emp, req.hrUser!.is_admin),
    year,
    balances: { cl: clBal, el: elBal, comp_off: coBal },
    leave_history: leaveHistory,
    attendance_history: attendanceHistory,
    lop_history: lopHistory,
    documents,
    salary_detail: salaryDetail,
    salary_revisions: salaryRevisions,
    resigned_detail: resignedDetail,
    designation_history: designationHistory,
  });
});

router.get("/:id/photo", requireModuleAccess("employees"), (req, res) => {
  const db = getDb();
  const paths = getPaths();
  const emp = db.prepare("SELECT photo_filename FROM hr_employee WHERE id = ?").get(Number(req.params.id)) as
    | { photo_filename?: string }
    | undefined;
  if (!emp?.photo_filename) {
    res.status(404).end();
    return;
  }
  const target = path.resolve(paths.photosDir, emp.photo_filename);
  if (!target.startsWith(path.resolve(paths.photosDir)) || !fs.existsSync(target)) {
    res.status(404).end();
    return;
  }
  res.sendFile(target);
});

function savePhotoIfPresent(file: Express.Multer.File | undefined): string | null {
  if (!file) return null;
  const paths = getPaths();
  const ext = path.extname(file.originalname).toLowerCase();
  const safeExt = [".jpg", ".jpeg", ".png", ".webp"].includes(ext) ? ext : ".jpg";
  const fname = `${crypto.randomBytes(12).toString("hex")}${safeExt}`;
  fs.writeFileSync(path.join(paths.photosDir, fname), file.buffer);
  return fname;
}

router.post("/", requireAdmin, upload.single("photo_file"), (req, res) => {
  const db = getDb();
  const body = req.body || {};
  const employeeId = String(body.employee_id || "").trim();
  const fullName = String(body.full_name || "").trim();
  if (!employeeId || !fullName) {
    res.status(400).json({ error: "Employee ID and Full Name are required." });
    return;
  }
  if (db.prepare("SELECT id FROM hr_employee WHERE employee_id = ?").get(employeeId)) {
    res.status(400).json({ error: `Employee ID '${employeeId}' already exists.` });
    return;
  }
  const photoName = savePhotoIfPresent(req.file) || "";
  const now = nowIso();
  const info = db
    .prepare(
      `INSERT INTO hr_employee (
        employee_id, faculty_id, full_name, title, first_name, last_name, date_of_birth, gender,
        father_name, religion, caste, category, marital_status,
        mobile_number, emergency_contact_number, personal_email, college_email, torii_email, address, linkedin_url, photo_filename,
        department, designation, date_of_joining, employment_type, working_location,
        previous_experience, total_experience, teaching_experience_years, industry_experience_years, research_experience_years, other_experience_years,
        employee_status, reporting_manager, seniority_order,
        ug_stream, ug_qualification, ug_university, ug_passing_year,
        pg_stream, pg_qualification, pg_university, pg_passing_year, additional_qualifications,
        pan_number, aadhaar_number, pf_nps_number, bank_account_details, bank_name, bank_branch, ifsc_code, salary_notes,
        is_archived, is_deleted, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,0,?,?)`
    )
    .run(
      employeeId, body.faculty_id || "", fullName, body.title || "", body.first_name || "", body.last_name || "",
      body.date_of_birth || null, body.gender || "",
      body.father_name || "", body.religion || "", body.caste || "", body.category || "", body.marital_status || "",
      body.mobile_number || "", body.emergency_contact_number || "",
      body.personal_email || "", body.college_email || "", body.torii_email || "", body.address || "", body.linkedin_url || "", photoName,
      body.department || "", body.designation || "", body.date_of_joining || null, body.employment_type || "",
      body.working_location || "", body.previous_experience || "", body.total_experience || "",
      body.teaching_experience_years || "", body.industry_experience_years || "", body.research_experience_years || "", body.other_experience_years || "",
      body.employee_status || "Active", body.reporting_manager || "",
      body.seniority_order !== undefined && body.seniority_order !== "" && Number(body.seniority_order) > 0 ? Math.round(Number(body.seniority_order)) : null,
      body.ug_stream || "", body.ug_qualification || "", body.ug_university || "", body.ug_passing_year || "",
      body.pg_stream || "", body.pg_qualification || "", body.pg_university || "", body.pg_passing_year || "", body.additional_qualifications || "",
      body.pan_number || "", body.aadhaar_number || "", body.pf_nps_number || "", body.bank_account_details || "",
      body.bank_name || "", body.bank_branch || "", body.ifsc_code || "", body.salary_notes || "", now, now
    );
  const newId = Number(info.lastInsertRowid);
  logAudit(req.hrUser, "CREATE", "Employee", employeeId, `Added employee ${employeeId} - ${fullName}`);
  res.status(201).json({ id: newId, employee_id: employeeId, full_name: fullName });
});

router.put("/:id", requireAdmin, upload.single("photo_file"), (req, res) => {
  const db = getDb();
  const empId = Number(req.params.id);
  const existing = db.prepare("SELECT * FROM hr_employee WHERE id = ? AND is_deleted = 0").get(empId) as Record<string, any> | undefined;
  if (!existing) {
    res.status(404).json({ error: "Employee not found." });
    return;
  }
  const body = req.body || {};
  const employeeId = String(body.employee_id || existing.employee_id).trim();
  const fullName = String(body.full_name || existing.full_name).trim();
  const dup = db.prepare("SELECT id FROM hr_employee WHERE employee_id = ? AND id != ?").get(employeeId, empId);
  if (dup) {
    res.status(400).json({ error: `Employee ID '${employeeId}' belongs to another employee.` });
    return;
  }
  const newPhoto = savePhotoIfPresent(req.file);
  const now = nowIso();
  const oldDesignation = String(existing.designation || "").trim();
  const newDesignation = String(body.designation ?? existing.designation ?? "").trim();
  const rawRank = body.seniority_order !== undefined ? body.seniority_order : existing.seniority_order;
  const seniorityOrder =
    rawRank === "" || rawRank === null || rawRank === undefined
      ? null
      : Number.isFinite(Number(rawRank)) && Number(rawRank) > 0
      ? Math.round(Number(rawRank))
      : null;

  db.transaction(() => {
    db.prepare(
      `UPDATE hr_employee SET
        employee_id=?, faculty_id=?, full_name=?, title=?, first_name=?, last_name=?, date_of_birth=?, gender=?,
        father_name=?, religion=?, caste=?, category=?, marital_status=?,
        mobile_number=?, emergency_contact_number=?, personal_email=?, college_email=?, torii_email=?, address=?, linkedin_url=?, photo_filename=?,
        department=?, designation=?, date_of_joining=?, employment_type=?, working_location=?,
        previous_experience=?, total_experience=?, teaching_experience_years=?, industry_experience_years=?, research_experience_years=?, other_experience_years=?,
        employee_status=?, reporting_manager=?, seniority_order=?,
        ug_stream=?, ug_qualification=?, ug_university=?, ug_passing_year=?,
        pg_stream=?, pg_qualification=?, pg_university=?, pg_passing_year=?, additional_qualifications=?,
        pan_number=?, aadhaar_number=?, pf_nps_number=?, bank_account_details=?, bank_name=?, bank_branch=?, ifsc_code=?, salary_notes=?,
        updated_at=? WHERE id=?`
    ).run(
      employeeId, body.faculty_id ?? existing.faculty_id, fullName, body.title ?? existing.title ?? "", body.first_name ?? existing.first_name, body.last_name ?? existing.last_name,
      body.date_of_birth !== undefined ? (body.date_of_birth || null) : existing.date_of_birth, body.gender ?? existing.gender,
      body.father_name ?? existing.father_name ?? "", body.religion ?? existing.religion ?? "", body.caste ?? existing.caste ?? "", body.category ?? existing.category ?? "", body.marital_status ?? existing.marital_status,
      body.mobile_number ?? existing.mobile_number, body.emergency_contact_number ?? existing.emergency_contact_number,
      body.personal_email ?? existing.personal_email, body.college_email ?? existing.college_email, body.torii_email ?? existing.torii_email,
      body.address ?? existing.address, body.linkedin_url ?? existing.linkedin_url ?? "", newPhoto || existing.photo_filename,
      body.department ?? existing.department, newDesignation,
      body.date_of_joining !== undefined ? (body.date_of_joining || null) : existing.date_of_joining,
      body.employment_type ?? existing.employment_type, body.working_location ?? existing.working_location,
      body.previous_experience ?? existing.previous_experience, body.total_experience ?? existing.total_experience,
      body.teaching_experience_years ?? existing.teaching_experience_years ?? "", body.industry_experience_years ?? existing.industry_experience_years ?? "",
      body.research_experience_years ?? existing.research_experience_years ?? "", body.other_experience_years ?? existing.other_experience_years ?? "",
      body.employee_status ?? existing.employee_status, body.reporting_manager ?? existing.reporting_manager, seniorityOrder,
      body.ug_stream ?? existing.ug_stream ?? "", body.ug_qualification ?? existing.ug_qualification, body.ug_university ?? existing.ug_university, body.ug_passing_year ?? existing.ug_passing_year,
      body.pg_stream ?? existing.pg_stream ?? "", body.pg_qualification ?? existing.pg_qualification, body.pg_university ?? existing.pg_university, body.pg_passing_year ?? existing.pg_passing_year,
      body.additional_qualifications ?? existing.additional_qualifications,
      body.pan_number ?? existing.pan_number, body.aadhaar_number ?? existing.aadhaar_number, body.pf_nps_number ?? existing.pf_nps_number,
      body.bank_account_details ?? existing.bank_account_details, body.bank_name ?? existing.bank_name, body.bank_branch ?? existing.bank_branch,
      body.ifsc_code ?? existing.ifsc_code, body.salary_notes ?? existing.salary_notes, now, empId
    );

    if (newDesignation !== oldDesignation) {
      db.prepare(
        `INSERT INTO hr_designationhistory (employee_id, previous_designation, new_designation, effective_date, reason, changed_by_id, changed_by_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        empId,
        oldDesignation,
        newDesignation,
        String(body.designation_effective_date || todayIso()),
        String(body.designation_change_reason || "Designation updated by HR"),
        req.hrUser?.id ?? null,
        req.hrUser?.username || "",
        now
      );
    }
  })();

  logAudit(
    req.hrUser,
    "UPDATE",
    "Employee",
    employeeId,
    newDesignation !== oldDesignation
      ? `Updated ${employeeId} - ${fullName} (Designation: '${oldDesignation || "—"}' → '${newDesignation || "—"}')`
      : `Updated employee ${employeeId} - ${fullName}`
  );
  res.json({ ok: true, id: empId });
});

router.post("/:id/archive", requireAdmin, (req, res) => {
  const db = getDb();
  const empId = Number(req.params.id);
  const emp = db.prepare("SELECT * FROM hr_employee WHERE id = ? AND is_deleted = 0").get(empId) as Record<string, any> | undefined;
  if (!emp) {
    res.status(404).json({ error: "Employee not found." });
    return;
  }
  const nextArchived = emp.is_archived ? 0 : 1;
  const now = nowIso();
  db.prepare("UPDATE hr_employee SET is_archived = ?, archived_at = ?, updated_at = ? WHERE id = ?").run(
    nextArchived,
    nextArchived ? now : null,
    now,
    empId
  );
  logAudit(req.hrUser, "ARCHIVE", "Employee", emp.employee_id, `${nextArchived ? "Archived" : "Unarchived"} ${emp.employee_id} - ${emp.full_name}`);
  res.json({ ok: true, is_archived: Boolean(nextArchived) });
});

router.post("/bulk-delete", requireAdmin, async (req, res) => {
  const db = getDb();
  const b = req.body || {};
  const adminPassword = String(b.admin_password || "");
  const userRow = db.prepare("SELECT password FROM auth_user WHERE id = ?").get(req.hrUser!.id) as { password?: string } | undefined;
  if (!adminPassword || !userRow?.password || !verifyPasswordDjangoCompatible(adminPassword, userRow.password)) {
    res.status(403).json({ error: "Security check failed: please enter your valid HR Admin password to bulk delete employees." });
    return;
  }

  let targetIds: number[] = [];
  if (b.delete_all) {
    const { where, args } = buildEmployeeFilter(b);
    const rows = db.prepare(`SELECT id FROM hr_employee${where}`).all(...args) as Array<{ id: number }>;
    targetIds = rows.map((r) => r.id);
  } else if (Array.isArray(b.ids)) {
    targetIds = b.ids.map(Number).filter((n: number) => n > 0);
  }

  if (targetIds.length === 0) {
    res.status(400).json({ error: "No matching employees selected to delete." });
    return;
  }

  const safety = await createBackup({
    backupType: "Safety",
    actorId: req.hrUser!.id,
    includeDocuments: true,
    notes: `Pre-bulk-delete automatic safety snapshot (${targetIds.length} employee(s))`,
  });

  let deleted = 0;
  db.transaction(() => {
    for (const empPk of targetIds) {
      try {
        softDeleteEmployee(empPk, req.hrUser);
        deleted += 1;
      } catch {
        // already deleted
      }
    }
  })();

  res.json({ ok: true, deleted, safety_backup: safety.filename });
});

router.delete("/:id", requireAdmin, (req, res) => {
  try {
    const binId = softDeleteEmployee(Number(req.params.id), req.hrUser);
    res.json({ ok: true, recycle_bin_id: binId });
  } catch (err: any) {
    res.status(404).json({ error: err?.message || "Employee not found." });
  }
});

export default router;
