import type Database from "better-sqlite3";

export const DEFAULT_LEAVE_POLICIES = [
  ["CL", "Casual Leave (CL)", 1, 1, "Configurable casual leave policy"],
  ["EL", "Earned Leave (EL)", 1, 1, "Configurable earned leave policy"],
  ["Comp Off", "Compensatory Off (Comp Off)", 1, 1, "Earned for working on off-days/holidays"],
  ["PL", "Privilege Leave (PL)", 1, 1, "Configurable privilege leave policy"],
  ["RH", "Restricted Holiday (RH)", 1, 0, "Optional restricted holiday category"],
  ["SCL", "Special Casual Leave (SCL)", 0, 1, "Special casual leave category — tracked separately"],
  ["OD", "On Duty (OD)", 0, 1, "On Duty category tracked separately without deducting CL"],
  ["LOP", "Loss of Pay (LOP)", 0, 1, "Unpaid leave / salary deduction category"],
  ["Other", "Other Leave", 0, 1, "Miscellaneous leave category"],
] as const;

function addColumnIfMissing(db: Database.Database, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function ensureSchemaAndDefaults(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS auth_user (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      password TEXT NOT NULL,
      last_login TEXT NULL,
      is_superuser INTEGER NOT NULL DEFAULT 0,
      username TEXT NOT NULL UNIQUE,
      first_name TEXT NOT NULL DEFAULT '',
      last_name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      is_staff INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      date_joined TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hr_userprofile (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL DEFAULT 'NORMAL',
      can_view_dashboard INTEGER NOT NULL DEFAULT 1,
      can_view_employees INTEGER NOT NULL DEFAULT 1,
      can_view_attendance INTEGER NOT NULL DEFAULT 1,
      can_view_leave INTEGER NOT NULL DEFAULT 1,
      can_view_comp_off INTEGER NOT NULL DEFAULT 1,
      can_view_lop INTEGER NOT NULL DEFAULT 1,
      can_view_reports INTEGER NOT NULL DEFAULT 1,
      can_view_resigned INTEGER NOT NULL DEFAULT 0,
      can_view_documents INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      user_id INTEGER NOT NULL UNIQUE REFERENCES auth_user(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS hr_systemsetting (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_name TEXT NOT NULL DEFAULT 'Torii Minds LLP',
      session_timeout_minutes INTEGER NOT NULL DEFAULT 30,
      auto_backup_enabled INTEGER NOT NULL DEFAULT 1,
      custom_backup_dir TEXT NOT NULL DEFAULT '',
      last_auto_backup_date TEXT NULL,
      updated_at TEXT NOT NULL,
      cl_auto_credit_enabled INTEGER NOT NULL DEFAULT 0,
      cl_first_month_rule TEXT NOT NULL DEFAULT 'after_first_month',
      cl_auto_effective_from TEXT NULL,
      cl_settings_confirmed_at TEXT NULL,
      cl_settings_confirmed_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL,
      weekly_off_days TEXT NOT NULL DEFAULT '0',
      comp_off_expiry_days INTEGER NOT NULL DEFAULT 90
    );

    CREATE TABLE IF NOT EXISTS hr_auditlog (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username_snapshot TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      model_name TEXT NOT NULL DEFAULT '',
      object_id TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL,
      user_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS hr_employee (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id TEXT NOT NULL UNIQUE,
      faculty_id TEXT NOT NULL DEFAULT '',
      full_name TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      first_name TEXT NOT NULL DEFAULT '',
      last_name TEXT NOT NULL DEFAULT '',
      date_of_birth TEXT NULL,
      gender TEXT NOT NULL DEFAULT '',
      father_name TEXT NOT NULL DEFAULT '',
      religion TEXT NOT NULL DEFAULT '',
      caste TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '',
      marital_status TEXT NOT NULL DEFAULT '',
      mobile_number TEXT NOT NULL DEFAULT '',
      emergency_contact_number TEXT NOT NULL DEFAULT '',
      personal_email TEXT NOT NULL DEFAULT '',
      college_email TEXT NOT NULL DEFAULT '',
      torii_email TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      linkedin_url TEXT NOT NULL DEFAULT '',
      photo_filename TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT '',
      designation TEXT NOT NULL DEFAULT '',
      date_of_joining TEXT NULL,
      employment_type TEXT NOT NULL DEFAULT '',
      working_location TEXT NOT NULL DEFAULT '',
      previous_experience TEXT NOT NULL DEFAULT '',
      total_experience TEXT NOT NULL DEFAULT '',
      teaching_experience_years TEXT NOT NULL DEFAULT '',
      industry_experience_years TEXT NOT NULL DEFAULT '',
      research_experience_years TEXT NOT NULL DEFAULT '',
      other_experience_years TEXT NOT NULL DEFAULT '',
      employee_status TEXT NOT NULL DEFAULT 'Active',
      reporting_manager TEXT NOT NULL DEFAULT '',
      ug_stream TEXT NOT NULL DEFAULT '',
      ug_qualification TEXT NOT NULL DEFAULT '',
      ug_university TEXT NOT NULL DEFAULT '',
      ug_passing_year TEXT NOT NULL DEFAULT '',
      pg_stream TEXT NOT NULL DEFAULT '',
      pg_qualification TEXT NOT NULL DEFAULT '',
      pg_university TEXT NOT NULL DEFAULT '',
      pg_passing_year TEXT NOT NULL DEFAULT '',
      additional_qualifications TEXT NOT NULL DEFAULT '',
      pan_number TEXT NOT NULL DEFAULT '',
      aadhaar_number TEXT NOT NULL DEFAULT '',
      pf_nps_number TEXT NOT NULL DEFAULT '',
      bank_account_details TEXT NOT NULL DEFAULT '',
      bank_name TEXT NOT NULL DEFAULT '',
      bank_branch TEXT NOT NULL DEFAULT '',
      ifsc_code TEXT NOT NULL DEFAULT '',
      salary_notes TEXT NOT NULL DEFAULT '',
      is_archived INTEGER NOT NULL DEFAULT 0,
      archived_at TEXT NULL,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hr_dailyattendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      attendance_status TEXT NOT NULL,
      leave_type TEXT NOT NULL DEFAULT '',
      day_mode TEXT NOT NULL DEFAULT 'Full Day',
      day_fraction REAL NOT NULL DEFAULT 1.0,
      remarks TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      employee_id INTEGER NOT NULL REFERENCES hr_employee(id) ON DELETE RESTRICT,
      updated_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL,
      UNIQUE(employee_id, date)
    );

    CREATE TABLE IF NOT EXISTS hr_leavepolicy (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      annual_credit REAL NOT NULL DEFAULT 0.0,
      monthly_credit REAL NOT NULL DEFAULT 0.0,
      allow_carry_forward INTEGER NOT NULL DEFAULT 0,
      max_carry_forward REAL NOT NULL DEFAULT 0.0,
      expiry_days INTEGER NULL,
      allow_half_day INTEGER NOT NULL DEFAULT 1,
      requires_balance_check INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      description TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hr_leaveopeningbalance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      leave_type TEXT NOT NULL,
      year INTEGER NOT NULL,
      opening_balance REAL NOT NULL DEFAULT 0.0,
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      employee_id INTEGER NOT NULL REFERENCES hr_employee(id) ON DELETE RESTRICT,
      UNIQUE(employee_id, leave_type, year)
    );

    CREATE TABLE IF NOT EXISTS hr_leavecredit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      leave_type TEXT NOT NULL,
      year INTEGER NOT NULL,
      month INTEGER NOT NULL,
      credit_date TEXT NOT NULL,
      credits REAL NOT NULL,
      source TEXT NOT NULL DEFAULT 'Manual',
      unique_key TEXT NULL UNIQUE,
      remarks TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      created_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL,
      employee_id INTEGER NOT NULL REFERENCES hr_employee(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS hr_leaveapplication (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      leave_type TEXT NOT NULL,
      from_date TEXT NOT NULL,
      to_date TEXT NOT NULL,
      day_unit TEXT NOT NULL DEFAULT 'Full Day',
      number_of_days REAL NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      approval_status TEXT NOT NULL DEFAULT 'Approved',
      lop_converted_days REAL NOT NULL DEFAULT 0.0,
      hr_confirmed_lop INTEGER NOT NULL DEFAULT 0,
      remarks TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'Manual',
      entry_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      approved_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL,
      created_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL,
      employee_id INTEGER NOT NULL REFERENCES hr_employee(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS hr_compoffrecord (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      worked_date TEXT NOT NULL,
      worked_day TEXT NOT NULL DEFAULT '',
      holiday_type TEXT NOT NULL DEFAULT 'Sunday / Weekly Off',
      purpose_of_work TEXT NOT NULL DEFAULT '',
      comp_off_earned REAL NOT NULL DEFAULT 1.0,
      availed_date TEXT NULL,
      comp_off_utilised REAL NOT NULL DEFAULT 0.0,
      expiry_date TEXT NULL,
      approval_status TEXT NOT NULL DEFAULT 'Approved',
      remarks TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'Manual',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL,
      employee_id INTEGER NOT NULL REFERENCES hr_employee(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS hr_loprecord (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      month INTEGER NOT NULL,
      year INTEGER NOT NULL,
      days REAL NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      remarks TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'Manual',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      attendance_ref_id INTEGER NULL UNIQUE REFERENCES hr_dailyattendance(id) ON DELETE CASCADE,
      created_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL,
      employee_id INTEGER NOT NULL REFERENCES hr_employee(id) ON DELETE RESTRICT,
      leave_ref_id INTEGER NULL REFERENCES hr_leaveapplication(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS hr_resignedemployee (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      resignation_date TEXT NULL,
      last_working_date TEXT NULL,
      notice_period_served TEXT NOT NULL DEFAULT '',
      reason_for_resignation TEXT NOT NULL DEFAULT '',
      handover_status TEXT NOT NULL DEFAULT 'Pending',
      assets_returned TEXT NOT NULL DEFAULT 'Pending',
      experience_letter_status TEXT NOT NULL DEFAULT 'Pending',
      relieving_letter_status TEXT NOT NULL DEFAULT 'Pending',
      fnf_settlement_status TEXT NOT NULL DEFAULT 'Pending',
      resignation_letter_filename TEXT NOT NULL DEFAULT '',
      resignation_letter_original_name TEXT NOT NULL DEFAULT '',
      remarks TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      employee_id INTEGER NOT NULL UNIQUE REFERENCES hr_employee(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS hr_employeedocument (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      document_title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      stored_filename TEXT NOT NULL DEFAULT '',
      original_filename TEXT NOT NULL DEFAULT '',
      file_size INTEGER NOT NULL DEFAULT 0,
      remarks TEXT NOT NULL DEFAULT '',
      uploaded_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      employee_id INTEGER NOT NULL REFERENCES hr_employee(id) ON DELETE CASCADE,
      uploaded_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS hr_salarydetail (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      monthly_salary REAL NOT NULL DEFAULT 0.0,
      annual_ctc REAL NOT NULL DEFAULT 0.0,
      effective_date TEXT NOT NULL,
      remarks TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      employee_id INTEGER NOT NULL UNIQUE REFERENCES hr_employee(id) ON DELETE RESTRICT,
      updated_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS hr_salaryrevision (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      previous_monthly_salary REAL NOT NULL DEFAULT 0.0,
      new_monthly_salary REAL NOT NULL DEFAULT 0.0,
      previous_annual_ctc REAL NOT NULL DEFAULT 0.0,
      new_annual_ctc REAL NOT NULL DEFAULT 0.0,
      effective_date TEXT NOT NULL,
      remarks TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      changed_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL,
      employee_id INTEGER NOT NULL REFERENCES hr_employee(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS hr_importbatch (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      sheets_summary TEXT NOT NULL DEFAULT '{}',
      rows_imported INTEGER NOT NULL DEFAULT 0,
      rows_skipped INTEGER NOT NULL DEFAULT 0,
      warnings_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      imported_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS hr_backuphistory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      backup_type TEXT NOT NULL DEFAULT 'Manual',
      filename TEXT NOT NULL,
      file_path TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      is_encrypted INTEGER NOT NULL DEFAULT 0,
      includes_documents INTEGER NOT NULL DEFAULT 1,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      created_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS hr_monthlyhrstatement (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      year INTEGER NOT NULL,
      month INTEGER NOT NULL,
      campus_heading TEXT NOT NULL DEFAULT 'NAGARJUNA GROUP OF INSTITUTIONS, CBPUR CAMPUS',
      department_heading TEXT NOT NULL DEFAULT 'TORII',
      source TEXT NOT NULL DEFAULT 'Generated',
      is_finalized INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL,
      UNIQUE(year, month)
    );

    CREATE TABLE IF NOT EXISTS hr_monthlyhrstatementrow (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sl_no INTEGER NOT NULL DEFAULT 1,
      emp_id TEXT NOT NULL DEFAULT '',
      staff_name TEXT NOT NULL,
      department_group TEXT NOT NULL DEFAULT 'TORII',
      cl_credit REAL NOT NULL DEFAULT 0.0,
      cl_utilised REAL NOT NULL DEFAULT 0.0,
      cl_balance REAL NOT NULL DEFAULT 0.0,
      lop_days REAL NOT NULL DEFAULT 0.0,
      remarks TEXT NOT NULL DEFAULT '',
      discrepancy_note TEXT NOT NULL DEFAULT '',
      employee_id INTEGER NULL REFERENCES hr_employee(id) ON DELETE SET NULL,
      statement_id INTEGER NOT NULL REFERENCES hr_monthlyhrstatement(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS hr_recyclebinitem (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      module_key TEXT NOT NULL,
      module_label TEXT NOT NULL,
      model_name TEXT NOT NULL,
      object_pk TEXT NOT NULL,
      display_title TEXT NOT NULL,
      details_summary TEXT NOT NULL DEFAULT '',
      snapshot TEXT NOT NULL DEFAULT '{}',
      username_snapshot TEXT NOT NULL DEFAULT '',
      deleted_at TEXT NOT NULL,
      is_restored INTEGER NOT NULL DEFAULT 0,
      restored_at TEXT NULL,
      is_permanently_deleted INTEGER NOT NULL DEFAULT 0,
      permanently_deleted_at TEXT NULL,
      deleted_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL,
      restored_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS hr_calendarday (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL UNIQUE,
      day_type TEXT NOT NULL DEFAULT 'Working Day',
      holiday_type TEXT NOT NULL DEFAULT 'Company Holiday',
      title TEXT NOT NULL DEFAULT '',
      remarks TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hr_hourlypermission (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES hr_employee(id) ON DELETE RESTRICT,
      permission_date TEXT NOT NULL,
      permission_type TEXT NOT NULL DEFAULT 'Personal Permission',
      from_time TEXT NOT NULL,
      to_time TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 60,
      reason TEXT NOT NULL DEFAULT '',
      remarks TEXT NOT NULL DEFAULT '',
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT NULL,
      created_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hr_recordcorrection (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      module_name TEXT NOT NULL,
      record_id TEXT NOT NULL DEFAULT '',
      employee_id INTEGER NULL REFERENCES hr_employee(id) ON DELETE SET NULL,
      target_date TEXT NULL,
      previous_value TEXT NOT NULL DEFAULT '',
      updated_value TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '',
      updated_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL,
      updated_by_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hr_designationhistory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES hr_employee(id) ON DELETE CASCADE,
      previous_designation TEXT NOT NULL DEFAULT '',
      new_designation TEXT NOT NULL DEFAULT '',
      effective_date TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '',
      changed_by_id INTEGER NULL REFERENCES auth_user(id) ON DELETE SET NULL,
      changed_by_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
  `);

  // Safe idempotent migrations for existing SQLite databases
  for (const col of [
    "title", "father_name", "religion", "caste", "category",
    "pg_stream", "ug_stream", "teaching_experience_years",
    "industry_experience_years", "research_experience_years",
    "other_experience_years", "linkedin_url",
  ]) {
    addColumnIfMissing(db, "hr_employee", col, "TEXT NOT NULL DEFAULT ''");
  }
  addColumnIfMissing(db, "hr_employee", "seniority_order", "INTEGER NULL");
  addColumnIfMissing(db, "hr_systemsetting", "default_employee_sort", "TEXT NOT NULL DEFAULT 'senior_to_junior'");
  addColumnIfMissing(db, "hr_systemsetting", "weekly_off_days", "TEXT NOT NULL DEFAULT '0'");
  addColumnIfMissing(db, "hr_systemsetting", "comp_off_expiry_days", "INTEGER NOT NULL DEFAULT 90");
  addColumnIfMissing(db, "hr_compoffrecord", "holiday_type", "TEXT NOT NULL DEFAULT 'Sunday / Weekly Off'");
  addColumnIfMissing(db, "hr_compoffrecord", "purpose_of_work", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "hr_calendarday", "holiday_type", "TEXT NOT NULL DEFAULT 'Company Holiday'");
  addColumnIfMissing(db, "hr_calendarday", "remarks", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "hr_resignedemployee", "resignation_letter_filename", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "hr_resignedemployee", "resignation_letter_original_name", "TEXT NOT NULL DEFAULT ''");

  const now = new Date().toISOString();
  const solo = db.prepare("SELECT id FROM hr_systemsetting WHERE id = 1").get();
  if (!solo) {
    db.prepare(
      `INSERT INTO hr_systemsetting (id, company_name, session_timeout_minutes, auto_backup_enabled, custom_backup_dir, updated_at, cl_auto_credit_enabled, cl_first_month_rule)
       VALUES (1, 'Torii Minds LLP', 30, 1, '', ?, 0, 'after_first_month')`
    ).run(now);
  }

  ensureDefaultLeavePolicies(db);
}

export function ensureDefaultLeavePolicies(db: Database.Database): void {
  const now = new Date().toISOString();
  const existsStmt = db.prepare("SELECT id FROM hr_leavepolicy WHERE code = ?");
  const insertStmt = db.prepare(
    `INSERT INTO hr_leavepolicy (code, name, annual_credit, monthly_credit, allow_carry_forward, max_carry_forward, expiry_days, allow_half_day, requires_balance_check, is_active, description, updated_at)
     VALUES (?, ?, 0, 0, 0, 0, NULL, ?, ?, 1, ?, ?)`
  );
  for (const [code, name, reqBal, allowHalf, desc] of DEFAULT_LEAVE_POLICIES) {
    if (!existsStmt.get(code)) {
      insertStmt.run(code, name, allowHalf, reqBal, desc, now);
    }
  }
}
