from datetime import date
from decimal import Decimal
from io import BytesIO
from pathlib import Path
from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase
from django.urls import reverse
from openpyxl import Workbook, load_workbook
from openpyxl.comments import Comment
from hr.models import (
    CompOffRecord,
    DailyAttendance,
    Employee,
    EmployeeDocument,
    LOPRecord,
    LeaveApplication,
    LeaveCredit,
    LeaveOpeningBalance,
    LeavePolicy,
    MonthlyHRStatement,
    RecycleBinItem,
    ResignedEmployee,
    SalaryDetail,
    SalaryRevision,
    UserProfile,
)
from hr.services.backup import create_backup, restore_backup_from_zip
from hr.services.excel_import import analyze_workbook, execute_staged_import
from hr.services.leave_engine import (
    apply_year_end_carry_forward,
    build_annual_leave_summary,
    build_monthly_attendance_report,
    get_comp_off_summary,
    get_completed_service_info,
    get_employee_leave_balance,
    preview_automatic_cl_credits,
    sync_automatic_cl_credits,
)
from hr.services.monthly_statement import generate_statement_rows_from_db
from hr.services.policy_defaults import ensure_default_leave_policies
from hr.services.reports import REPORT_CATALOG, export_excel_response, export_pdf_response, generate_report_dataset


class ToriiHRMSSuiteTest(TestCase):
    def setUp(self):
        ensure_default_leave_policies()

    def _create_admin_and_login(self, client: Client, email="admin.test@toriihrms.local", password="StrongPass#2026"):
        user = User.objects.create_user(
            username=email,
            email=email,
            password=password,
            first_name="Fictional",
            last_name="Admin",
            is_staff=True,
            is_superuser=True,
        )
        UserProfile.objects.create(
            user=user,
            role=UserProfile.ROLE_ADMIN,
            can_view_resigned=True,
            can_view_documents=True,
        )
        client.login(username=email, password=password)
        return user

    def _create_normal_user(self, email="viewer.test@toriihrms.local", password="ViewerPass#2026"):
        user = User.objects.create_user(
            username=email,
            email=email,
            password=password,
            first_name="Read",
            last_name="Only",
        )
        UserProfile.objects.create(
            user=user,
            role=UserProfile.ROLE_NORMAL,
            can_view_dashboard=True,
            can_view_employees=True,
            can_view_attendance=True,
            can_view_leave=True,
            can_view_comp_off=True,
            can_view_lop=True,
            can_view_reports=True,
            can_view_resigned=False,
            can_view_documents=False,
        )
        return user

    def _make_fictional_employee(self, emp_id="FICT-001", name="Aarav Mehta", dept="Training", desig="Trainer"):
        return Employee.objects.create(
            employee_id=emp_id,
            faculty_id=f"FAC-{emp_id}",
            full_name=name,
            first_name=name.split()[0],
            last_name=name.split()[-1],
            department=dept,
            designation=desig,
            date_of_birth=date(1995, 12, 17),
            date_of_joining=date(2025, 7, 1),
            pan_number="ABCDE1234F",
            aadhaar_number="123456789012",
            bank_account_details="998877665544",
            employee_status="Active",
        )

    def test_01_initial_setup_login_and_permissions(self):
        c = Client()
        # No users yet -> redirects to /setup/
        resp = c.get("/")
        self.assertRedirects(resp, "/setup/", fetch_redirect_response=False)

        # Create admin via setup wizard
        resp = c.post(
            "/setup/",
            {
                "full_name": "HR Admin",
                "email": "hradmin@toriiminds.local",
                "password": "AdminPassword#99",
                "confirm_password": "AdminPassword#99",
            },
        )
        self.assertRedirects(resp, "/")
        self.assertEqual(User.objects.count(), 1)

        # Logout and login with email
        c.post("/logout/")
        login_resp = c.post(
            "/login/",
            {"email": "hradmin@toriiminds.local", "password": "AdminPassword#99"},
        )
        self.assertRedirects(login_resp, "/")

        # Normal user RBAC enforcement
        viewer = self._create_normal_user()
        vc = Client()
        vc.login(username=viewer.username, password="ViewerPass#2026")
        self.assertEqual(vc.get("/").status_code, 200)
        self.assertEqual(vc.get("/employees/").status_code, 200)
        self.assertEqual(vc.get("/employees/add/").status_code, 403)
        self.assertEqual(vc.get("/salary/").status_code, 403)
        self.assertEqual(vc.get("/backup/").status_code, 403)
        self.assertEqual(vc.get("/import-export/").status_code, 403)
        self.assertEqual(vc.get("/resigned/").status_code, 403)

    def test_02_employee_crud_masking_and_archive(self):
        c = Client()
        self._create_admin_and_login(c)
        emp = self._make_fictional_employee("007", "Diya Nair")

        # Profile shows masked PAN/Aadhaar by default, date in "17 December 2026" format
        resp = c.get(reverse("employee_detail", args=[emp.pk]))
        self.assertEqual(resp.status_code, 200)
        self.assertContains(resp, "••••••234F")
        self.assertContains(resp, "17 December 1995")

        # Search & filter
        resp_list = c.get(reverse("employee_list"), {"q": "Diya", "department": "Training"})
        self.assertContains(resp_list, "007")

        # Record attendance then archive employee -> attendance preserved
        DailyAttendance.objects.create(employee=emp, date=date(2026, 12, 17), attendance_status="Present")
        c.post(reverse("employee_archive", args=[emp.pk]))
        emp.refresh_from_db()
        self.assertTrue(emp.is_archived)
        self.assertEqual(DailyAttendance.objects.filter(employee=emp).count(), 1)

    def test_03_daily_attendance_no_duplicates_and_unrecorded_stays_unrecorded(self):
        c = Client()
        self._create_admin_and_login(c)
        e1 = self._make_fictional_employee("E101", "Rohan Verma")
        e2 = self._make_fictional_employee("E102", "Meera Iyer")

        target_date = "2026-12-10"
        # Save Present for e1, leave e2 UNRECORDED
        c.post(
            reverse("daily_attendance"),
            {
                "attendance_date": target_date,
                "emp_pk": [str(e1.pk), str(e2.pk)],
                f"status_{e1.pk}": "Present",
                f"day_mode_{e1.pk}": "Full Day",
                f"status_{e2.pk}": "UNRECORDED",
            },
        )
        self.assertEqual(DailyAttendance.objects.filter(employee=e1, date=date(2026, 12, 10)).count(), 1)
        self.assertFalse(DailyAttendance.objects.filter(employee=e2, date=date(2026, 12, 10)).exists())

        # Re-saving updates same row (no duplicate) and syncs Half Day LOP
        c.post(
            reverse("daily_attendance"),
            {
                "attendance_date": target_date,
                "emp_pk": [str(e1.pk)],
                f"status_{e1.pk}": "Half Day LOP",
                f"day_mode_{e1.pk}": "Half Day",
            },
        )
        self.assertEqual(DailyAttendance.objects.filter(employee=e1, date=date(2026, 12, 10)).count(), 1)
        self.assertEqual(LOPRecord.objects.filter(employee=e1, date=date(2026, 12, 10)).first().days, Decimal("0.50"))

    def test_04_leave_balances_carry_forward_and_explicit_lop_confirmation(self):
        c = Client()
        self._create_admin_and_login(c)
        emp = self._make_fictional_employee("E201", "Kabir Sen")

        # Opening 2.0 + Jan credit 1.0 = 3.0; Jan utilised 0.5 (half-day CL) -> Jan balance 2.5
        LeaveOpeningBalance.objects.create(employee=emp, leave_type="CL", year=2026, opening_balance=Decimal("2.00"))
        LeaveCredit.objects.create(employee=emp, leave_type="CL", year=2026, month=1, credits=Decimal("1.00"))
        LeaveApplication.objects.create(
            employee=emp,
            leave_type="CL",
            from_date=date(2026, 1, 15),
            to_date=date(2026, 1, 15),
            day_unit="Half Day",
            number_of_days=Decimal("0.50"),
            approval_status="Approved",
        )
        # Feb credit 1.0 -> Feb opening should be 2.5 (NOT counted as new credit!) -> Feb closing = 3.5
        LeaveCredit.objects.create(employee=emp, leave_type="CL", year=2026, month=2, credits=Decimal("1.00"))

        jan_report = build_monthly_attendance_report(2026, 1)
        feb_report = build_monthly_attendance_report(2026, 2)
        self.assertEqual(jan_report[0]["cl_credited"], Decimal("1.00"))
        self.assertEqual(jan_report[0]["cl_utilised"], Decimal("0.50"))
        self.assertEqual(jan_report[0]["cl_balance"], Decimal("2.50"))
        self.assertEqual(feb_report[0]["cl_credited"], Decimal("1.00"))
        self.assertEqual(feb_report[0]["cl_balance"], Decimal("3.50"))

        # Request 5 days CL (exceeds 3.5) WITHOUT HR LOP confirmation -> blocked with warning, not auto-converted
        resp = c.post(
            reverse("leave_management"),
            {
                "action": "apply_leave",
                "employee": emp.pk,
                "leave_type": "CL",
                "from_date": "2026-03-01",
                "to_date": "2026-03-05",
                "day_unit": "Full Day",
                "number_of_days": "5",
                "approval_status": "Approved",
                "entry_date": "2026-03-01",
            },
        )
        self.assertContains(resp, "Insufficient Balance Warning")
        self.assertEqual(LOPRecord.objects.filter(employee=emp).count(), 0)

        # Now confirm LOP conversion -> 3.5 CL used + 1.5 LOP created
        c.post(
            reverse("leave_management"),
            {
                "action": "apply_leave",
                "employee": emp.pk,
                "leave_type": "CL",
                "from_date": "2026-03-01",
                "to_date": "2026-03-05",
                "day_unit": "Full Day",
                "number_of_days": "5",
                "approval_status": "Approved",
                "entry_date": "2026-03-01",
                "hr_confirmed_lop": "on",
            },
        )
        self.assertEqual(LOPRecord.objects.filter(employee=emp).first().days, Decimal("1.50"))
        self.assertEqual(get_employee_leave_balance(emp, "CL", 2026)["balance"], Decimal("0.00"))

    def test_05_comp_off_calculations_and_expiry(self):
        emp = self._make_fictional_employee("E301", "Neha Kulkarni")
        CompOffRecord.objects.create(
            employee=emp,
            worked_date=date(2026, 8, 15),
            comp_off_earned=Decimal("1.00"),
            availed_date=date(2026, 8, 20),
            comp_off_utilised=Decimal("0.50"),
            approval_status="Approved",
        )
        CompOffRecord.objects.create(
            employee=emp,
            worked_date=date(2026, 1, 10),
            comp_off_earned=Decimal("1.00"),
            comp_off_utilised=Decimal("0.00"),
            expiry_date=date(2026, 4, 10),
            approval_status="Approved",
        )
        summary = get_comp_off_summary(emp, as_of_date=date(2026, 12, 17))
        self.assertEqual(summary["earned"], Decimal("2.00"))
        self.assertEqual(summary["utilised"], Decimal("0.50"))
        self.assertEqual(summary["expired"], Decimal("1.00"))
        self.assertEqual(summary["balance"], Decimal("0.50"))

    def test_06_resigned_documents_salary_and_all_13_reports(self):
        c = Client()
        self._create_admin_and_login(c)
        emp = self._make_fictional_employee("015", "Vikram Joshi")
        LeaveApplication.objects.create(
            employee=emp,
            leave_type="EL",
            from_date=date(2026, 5, 10),
            to_date=date(2026, 5, 11),
            number_of_days=Decimal("2.00"),
            approval_status="Approved",
        )
        SalaryDetail.objects.create(employee=emp, monthly_salary=Decimal("50000"), annual_ctc=Decimal("600000"))
        EmployeeDocument.objects.create(employee=emp, category="Offer Letter", document_title="Offer 2025", status="Pending")

        # Move to Resigned while preserving leave history
        c.post(
            reverse("resigned_list"),
            {
                "employee": emp.pk,
                "resignation_date": "2026-11-15",
                "last_working_date": "2026-12-15",
                "notice_period_served": "30 Days",
                "handover_status": "Completed",
                "assets_returned": "Yes",
                "experience_letter_status": "Issued",
                "relieving_letter_status": "Issued",
                "fnf_settlement_status": "Completed",
            },
        )
        emp.refresh_from_db()
        self.assertEqual(emp.employee_status, "Resigned")
        self.assertEqual(LeaveApplication.objects.filter(employee=emp).count(), 1)
        self.assertIn("1 Year 5 Month", ResignedEmployee.objects.get(employee=emp).total_employment_duration)

        # Verify all 13 reports generate both Excel and PDF cleanly
        for key, _lbl, _admin_only in REPORT_CATALOG:
            title, headers, rows = generate_report_dataset(key, {"year": "2026", "month": "12"}, is_admin=True)
            xl = export_excel_response(title, headers, rows, f"{key}.xlsx")
            pdf = export_pdf_response(title, headers, rows, f"{key}.pdf")
            self.assertEqual(xl.status_code, 200)
            self.assertEqual(pdf.status_code, 200)
            self.assertGreater(len(xl.content), 500)
            self.assertTrue(pdf.content.startswith(b"%PDF"))

        # Previous year separation check
        ann_2025 = build_annual_leave_summary(2025)
        ann_2026 = build_annual_leave_summary(2026)
        self.assertEqual(ann_2025[0]["total_el_utilised"], Decimal("0.00"))
        self.assertEqual(ann_2026[0]["total_el_utilised"], Decimal("2.00"))

    def test_07_excel_import_leading_zeros_reconciliation_and_dedup(self):
        wb = Workbook()
        # Sheet 1: Latest- EMP INFO
        ws_emp = wb.active
        ws_emp.title = "Latest- EMP INFO"
        ws_emp.append(["TORII STAFF DETAILS"])
        ws_emp.append(["Sl. No.", "Faculty ID", "Staff Full Name", "Designation", "Department Name", "Date of Joining"])
        ws_emp.append([1, "009", "Sonia Kapoor", "Trainer", "Torii", date(2025, 8, 1)])
        ws_emp.cell(3, 2).number_format = "000"

        # Sheet 2: Date Wise report
        ws_dw = wb.create_sheet("Date Wise report")
        ws_dw.append(["SL No", "Name", "Date & Month", "MONTH", "Leave Type", "Remarks"])
        ws_dw.append(["", "Sonia Kapoor", "10th Jan", "January", "HALF CL", ""])
        ws_dw.append(["", "Sonia Kapoor", "15th Jan", "January", "half day Lop", ""])
        c_cell = ws_dw.cell(2, 5)
        c_cell.comment = Comment("Credited on 01 Jan", "HR")

        # Sheet 3: Jan monthly summary with conflicting title
        ws_jan = wb.create_sheet("Jan")
        ws_jan.append(["CAMPUS"])
        ws_jan.append(["ATTENDANCE FOR THE MONTH OF OCTOBER 2026"])
        ws_jan.append(["SL.NO", "EMP ID", "NAME OF THE STAFF", "CREDIT", "UTILISED", "BALANCE", "LOP DAYS", "REMARKS"])
        ws_jan.append([1, "", "Sonia Kapoor", 2, 1, 1, 0.5, ""])

        buf = BytesIO()
        wb.save(buf)
        buf.seek(0)
        uploaded = SimpleUploadedFile("fictional_hr.xlsx", buf.read(), content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")

        meta = analyze_workbook(uploaded, default_year=2026)
        jan_meta = [s for s in meta["sheets"] if s["sheet_name"] == "Jan"][0]
        self.assertTrue(any("conflicting title" in w.lower() for w in jan_meta["warnings"]))

        configs = {s["sheet_name"]: {"type": s["detected_type"], "mapping": s["mapping"]} for s in meta["sheets"]}
        res = execute_staged_import(meta["token"], configs, allow_overwrite=False, create_unmatched_employees=False)
        self.assertEqual(res["employees_created"], 1)
        self.assertEqual(res["leaves_created"], 1)
        self.assertEqual(res["lop_created"], 1)

        emp = Employee.objects.get(employee_id="009")
        self.assertEqual(emp.employee_id, "009")
        # Reconciliation flagged CL Utilised mismatch (sheet=1 vs date-wise=0.5)
        self.assertTrue(any("differs" in n for n in res["reconciliation_notes"]))
        # Balance (1) was NOT added as new LeaveCredit
        self.assertEqual(LeaveCredit.objects.filter(employee=emp).count(), 0)
        self.assertEqual(LeaveOpeningBalance.objects.get(employee=emp, leave_type="CL", year=2026).opening_balance, Decimal("2.00"))

    def test_08_encrypted_backup_and_restore(self):
        import sqlite3
        import tempfile
        from django.test import override_settings

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            db_file = tmp / "db" / "torii_hrms.sqlite3"
            docs_dir = tmp / "documents"
            photos_dir = tmp / "photos"
            backups_dir = tmp / "backups"
            for d in (db_file.parent, docs_dir, photos_dir, backups_dir):
                d.mkdir(parents=True, exist_ok=True)

            # Seed file-backed SQLite DB and a sample document
            conn = sqlite3.connect(str(db_file))
            conn.execute("CREATE TABLE sample_staff (emp_id TEXT PRIMARY KEY, full_name TEXT)")
            conn.execute("INSERT INTO sample_staff VALUES ('B001', 'Tara Rao')")
            conn.commit()
            conn.close()
            (docs_dir / "offer_b001.txt").write_text("Original Offer Letter", encoding="utf-8")

            with override_settings(
                DB_PATH=db_file,
                DOCUMENTS_DIR=docs_dir,
                PHOTOS_DIR=photos_dir,
                BACKUPS_DIR=backups_dir,
            ):
                b_hist = create_backup(backup_type="Manual", password="BackupSecret#2026", include_documents=True)
                self.assertTrue(b_hist.is_encrypted)
                self.assertTrue(Path(b_hist.file_path).exists())

                # Mutate DB and delete document after backup
                conn = sqlite3.connect(str(db_file))
                conn.execute("INSERT INTO sample_staff VALUES ('B999', 'Temporary Person')")
                conn.commit()
                conn.close()
                (docs_dir / "offer_b001.txt").unlink()

                # Wrong password must fail safely
                with self.assertRaises(ValueError):
                    restore_backup_from_zip(Path(b_hist.file_path), password="WrongPassword")

                # Restore with correct password
                res = restore_backup_from_zip(Path(b_hist.file_path), password="BackupSecret#2026")
                self.assertIn("safety_backup", res)

                conn = sqlite3.connect(str(db_file))
                rows = conn.execute("SELECT emp_id FROM sample_staff ORDER BY emp_id").fetchall()
                conn.close()
                self.assertEqual(rows, [("B001",)])
                self.assertEqual((docs_dir / "offer_b001.txt").read_text(encoding="utf-8"), "Original Offer Letter")

    def test_09_all_pages_and_salary_revision_and_documents(self):
        c = Client()
        self._create_admin_and_login(c)
        emp = self._make_fictional_employee("S001", "Arjun Das")

        # Upload a local document and download it
        doc_file = SimpleUploadedFile("sample_doc.txt", b"Fictional certificate content", content_type="text/plain")
        resp = c.post(
            reverse("documents"),
            {
                "employee": emp.pk,
                "category": "Educational Certificates",
                "document_title": "Degree Copy",
                "status": "Submitted",
                "file": doc_file,
            },
        )
        self.assertRedirects(resp, reverse("documents"))
        doc = EmployeeDocument.objects.get(employee=emp)
        dl = c.get(reverse("document_download", args=[doc.pk]))
        self.assertEqual(dl.status_code, 200)

        # Create & revise salary -> revision history recorded
        c.post(
            reverse("salary_details"),
            {
                "employee": emp.pk,
                "monthly_salary": "40000.00",
                "annual_ctc": "480000.00",
                "effective_date": "2026-01-01",
                "remarks": "Initial",
            },
        )
        c.post(
            reverse("salary_details"),
            {
                "employee": emp.pk,
                "monthly_salary": "45000.00",
                "annual_ctc": "540000.00",
                "effective_date": "2026-07-01",
                "remarks": "Mid-year increment",
            },
        )
        self.assertEqual(SalaryRevision.objects.filter(employee=emp).count(), 2)

        # Visit every module page and verify HTTP 200
        urls = [
            reverse("dashboard"),
            reverse("employee_list"),
            reverse("employee_create"),
            reverse("employee_detail", args=[emp.pk]),
            reverse("daily_attendance"),
            reverse("leave_management"),
            reverse("comp_off"),
            reverse("lop_management"),
            reverse("monthly_report"),
            reverse("annual_report"),
            reverse("reports_hub"),
            reverse("resigned_list"),
            reverse("documents"),
            reverse("salary_details"),
            reverse("excel_import"),
            reverse("backup_restore"),
            reverse("settings"),
            reverse("change_password"),
        ]
        for u in urls:
            r = c.get(u)
            self.assertEqual(r.status_code, 200, f"Expected 200 for {u}, got {r.status_code}")

    def test_10_monthly_hr_statement_exact_format_and_discrepancies(self):
        c = Client()
        self._create_admin_and_login(c)
        emp = self._make_fictional_employee("007", "Aarav Mehta")
        LeaveOpeningBalance.objects.create(employee=emp, leave_type="CL", year=2026, opening_balance=Decimal("4.00"))
        LeaveApplication.objects.create(
            employee=emp,
            leave_type="CL",
            from_date=date(2026, 11, 5),
            to_date=date(2026, 11, 6),
            number_of_days=Decimal("2.00"),
            approval_status="Approved",
        )
        LOPRecord.objects.create(employee=emp, date=date(2026, 11, 10), days=Decimal("1.50"))

        # Check HTML statement format
        resp = c.get(reverse("monthly_hr_statement"), {"year": "2026", "month": "11"})
        self.assertEqual(resp.status_code, 200)
        self.assertContains(resp, "NAGARJUNA GROUP OF INSTITUTIONS, CBPUR CAMPUS")
        self.assertContains(resp, "ATTENDANCE FOR THE MONTH OF NOVEMBER 2026")
        self.assertContains(resp, "CASUAL LEAVES")
        self.assertContains(resp, "TORII")
        self.assertContains(resp, "lop-red")

        # Save statement with edited remarks
        c.post(
            reverse("monthly_hr_statement"),
            {
                "action": "save_statement",
                "year": "2026",
                "month": "11",
                "source_label": "Generated",
                "campus_heading": "NAGARJUNA GROUP OF INSTITUTIONS, CBPUR CAMPUS",
                "department_heading": "TORII",
                "row_count": "1",
                "sl_no_0": "1",
                "employee_pk_0": str(emp.pk),
                "emp_id_0": "007",
                "staff_name_0": "Aarav Mehta",
                "cl_credit_0": "4",
                "cl_utilised_0": "2",
                "cl_balance_0": "2",
                "lop_days_0": "1.5",
                "remarks_0": "Verified Nov",
            },
        )
        stmt = MonthlyHRStatement.objects.get(year=2026, month=11)
        self.assertEqual(stmt.rows.first().remarks, "Verified Nov")
        self.assertEqual(stmt.rows.first().emp_id, "007")

        # Verify Excel export exact merged headings, leading zeros, and red LOP font
        xl_resp = c.get(reverse("monthly_hr_statement"), {"year": "2026", "month": "11", "export": "excel"})
        self.assertEqual(xl_resp.status_code, 200)
        wb_out = load_workbook(BytesIO(xl_resp.content))
        ws_out = wb_out.active
        self.assertEqual(ws_out["A2"].value, "NAGARJUNA GROUP OF INSTITUTIONS, CBPUR CAMPUS")
        self.assertEqual(ws_out["A3"].value, "ATTENDANCE FOR THE MONTH OF NOVEMBER 2026")
        self.assertEqual(ws_out["D5"].value, "CASUAL LEAVES")
        self.assertEqual(ws_out["A7"].value, "TORII")
        self.assertEqual(ws_out["B8"].value, "007")
        self.assertEqual(ws_out["G8"].font.color.rgb[-6:], "CC0000")

        # Verify PDF export
        pdf_resp = c.get(reverse("monthly_hr_statement"), {"year": "2026", "month": "11", "export": "pdf"})
        self.assertEqual(pdf_resp.status_code, 200)
        self.assertTrue(pdf_resp.content.startswith(b"%PDF"))

        # Upload Excel statement with discrepancy (1 utilised instead of 2) -> flags discrepancy & does NOT overwrite without confirmation
        wb_up = Workbook()
        ws_up = wb_up.active
        ws_up.title = "Nov"
        ws_up.append([""])
        ws_up.append(["NAGARJUNA GROUP OF INSTITUTIONS, CBPUR CAMPUS"])
        ws_up.append(["ATTENDANCE FOR THE MONTH OF NOVEMBER 2026"])
        ws_up.append([])
        ws_up.append(["SL.NO", "EMP ID", "NAME OF THE STAFF", "CASUAL LEAVES", "", "", "LOP DAYS", "REMARKS"])
        ws_up.append(["", "", "", "CREDIT", "UTILISED", "BALANCE", "", ""])
        ws_up.append(["TORII"])
        ws_up.append([1, "007", "Aarav Mehta", 4, 1, 3, 1.5, "Uploaded check"])
        buf_up = BytesIO()
        wb_up.save(buf_up)
        buf_up.seek(0)
        up_file = SimpleUploadedFile("nov_statement.xlsx", buf_up.read(), content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        up_resp = c.post(
            reverse("monthly_hr_statement"),
            {"action": "upload_excel", "year": "2026", "month": "11", "statement_file": up_file},
        )
        self.assertContains(up_resp, "DB CL Utilised is 2 vs uploaded 1")
        # Saved statement still intact (not overwritten before confirmation)
        self.assertEqual(MonthlyHRStatement.objects.get(year=2026, month=11).rows.first().remarks, "Verified Nov")
        # Also ensure uploaded summary balance (3) was NOT added as new LeaveCredit
        self.assertEqual(LeaveCredit.objects.filter(employee=emp).count(), 0)

    def test_11_module_excel_upload_template_and_exports(self):
        c = Client()
        self._create_admin_and_login(c)
        emp = self._make_fictional_employee("012", "Kavya Rao")

        for mod_key in ("employees", "daily_attendance", "leave", "comp_off", "lop", "resigned", "salary", "annual_reports", "monthly_reports"):
            t_resp = c.get(reverse("module_excel_template", args=[mod_key]))
            self.assertEqual(t_resp.status_code, 200, f"Template failed for {mod_key}")
            e_resp = c.get(reverse("module_excel_export", args=[mod_key]), {"fmt": "excel", "year": "2026", "month": "12"})
            self.assertEqual(e_resp.status_code, 200, f"Excel export failed for {mod_key}")
            p_resp = c.get(reverse("module_excel_export", args=[mod_key]), {"fmt": "pdf", "year": "2026", "month": "12"})
            self.assertEqual(p_resp.status_code, 200, f"PDF export failed for {mod_key}")

        # Upload Daily Attendance Excel for 012 -> creates attendance & syncs Half Day LOP without duplicates
        wb_att = Workbook()
        ws_att = wb_att.active
        ws_att.title = "Daily Attendance"
        ws_att.append(["Date", "Employee ID", "Employee Name", "Department", "Attendance Status", "Leave Type", "Full Day / Half Day", "Remarks"])
        ws_att.append(["2026-12-16", "012", "Kavya Rao", "Training", "Half Day LOP", "LOP", "Half Day", "Morning half"])
        buf_att = BytesIO()
        wb_att.save(buf_att)
        buf_att.seek(0)
        att_file = SimpleUploadedFile("daily_att.xlsx", buf_att.read(), content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")

        res_preview = c.post(reverse("module_excel_upload", args=["daily_attendance"]), {"step": "analyze", "excel_file": att_file, "default_year": "2026"})
        self.assertEqual(res_preview.status_code, 200)
        # Extract staging token from HTML hidden input
        import re as _re
        m = _re.search(r'name="token"\s+value="([a-f0-9]+)"', res_preview.content.decode("utf-8"))
        self.assertIsNotNone(m)
        token = m.group(1)

        res_commit = c.post(
            reverse("module_excel_upload", args=["daily_attendance"]),
            {"step": "commit", "token": token, "sheet_type_0": "daily_attendance"},
        )
        self.assertEqual(res_commit.status_code, 200)
        self.assertEqual(DailyAttendance.objects.filter(employee=emp, date=date(2026, 12, 16)).count(), 1)
        self.assertEqual(LOPRecord.objects.filter(employee=emp, date=date(2026, 12, 16)).first().days, Decimal("0.50"))

        # Normal user cannot access Salary export or module upload
        viewer = self._create_normal_user()
        vc = Client()
        vc.login(username=viewer.username, password="ViewerPass#2026")
        self.assertEqual(vc.get(reverse("module_excel_export", args=["salary"]), {"fmt": "excel"}).status_code, 403)
        self.assertEqual(vc.get(reverse("module_excel_upload", args=["employees"])).status_code, 403)

    def test_12_leave_management_add_edit_delete_actions(self):
        c = Client()
        self._create_admin_and_login(c)
        emp = self._make_fictional_employee("023", "Fictional Leave Staff")

        # 1. Add Leave Policy
        resp_pol = c.post(
            reverse("leave_policy_create"),
            {
                "code": "ML",
                "name": "Medical Leave (ML)",
                "annual_credit": "5",
                "monthly_credit": "0",
                "max_carry_forward": "0",
                "allow_half_day": "on",
                "requires_balance_check": "on",
                "is_active": "on",
            },
        )
        self.assertRedirects(resp_pol, reverse("leave_management"))
        self.assertTrue(LeavePolicy.objects.filter(code="ML").exists())

        # 2. Manage Employee Opening Balance & Edit Credit
        c.post(
            reverse("leave_employee_manage", args=[emp.pk]),
            {"action": "save_openings", "year": "2026", "opening_CL": "3.0"},
        )
        self.assertEqual(LeaveOpeningBalance.objects.get(employee=emp, leave_type="CL", year=2026).opening_balance, Decimal("3.00"))

        cred = LeaveCredit.objects.create(employee=emp, leave_type="CL", year=2026, month=1, credits=Decimal("2.00"))
        c.post(
            reverse("leave_credit_edit", args=[cred.pk]),
            {
                "employee": emp.pk,
                "leave_type": "CL",
                "year": "2026",
                "month": "1",
                "credit_date": "2026-01-01",
                "credits": "4.00",
                "source": "Manual",
                "remarks": "Corrected",
            },
        )
        cred.refresh_from_db()
        self.assertEqual(cred.credits, Decimal("4.00"))

        # 3. Edit & Delete LeaveApplication
        app = LeaveApplication.objects.create(
            employee=emp,
            leave_type="CL",
            from_date=date(2026, 2, 10),
            to_date=date(2026, 2, 10),
            number_of_days=Decimal("1.00"),
            approval_status="Approved",
        )
        c.post(
            reverse("leave_application_edit", args=[app.pk]),
            {
                "employee": emp.pk,
                "leave_type": "CL",
                "from_date": "2026-02-10",
                "to_date": "2026-02-10",
                "day_unit": "Half Day",
                "number_of_days": "0.50",
                "approval_status": "Approved",
                "entry_date": "2026-02-10",
                "reason": "Updated to half day",
            },
        )
        app.refresh_from_db()
        self.assertEqual(app.number_of_days, Decimal("0.50"))

        # Delete credit & application
        c.post(reverse("leave_credit_delete", args=[cred.pk]))
        self.assertFalse(LeaveCredit.objects.filter(pk=cred.pk).exists())
        c.post(reverse("leave_application_delete", args=[app.pk]))
        self.assertFalse(LeaveApplication.objects.filter(pk=app.pk).exists())

        # 4. Clear employee's year leave records while keeping Employee intact
        c.post(reverse("leave_employee_clear", args=[emp.pk]) + "?year=2026")
        self.assertFalse(LeaveOpeningBalance.objects.filter(employee=emp, year=2026).exists())
        self.assertTrue(Employee.objects.filter(pk=emp.pk).exists())

        # 5. Normal user gets 403 on edit/delete/add leave endpoints
        viewer = self._create_normal_user()
        vc = Client()
        vc.login(username=viewer.username, password="ViewerPass#2026")
        self.assertEqual(vc.get(reverse("leave_employee_manage", args=[emp.pk])).status_code, 403)
        self.assertEqual(vc.post(reverse("leave_employee_clear", args=[emp.pk])).status_code, 403)

    def test_13_daily_attendance_edit_and_delete(self):
        c = Client()
        self._create_admin_and_login(c)
        e1 = self._make_fictional_employee("E901", "Aarav Kulkarni")
        e2 = self._make_fictional_employee("E902", "Nisha Deshmukh")

        # Save Casual Leave (CL) for e1 on 2026-12-11, keep e2 unrecorded
        c.post(
            reverse("daily_attendance"),
            {
                "attendance_date": "2026-12-11",
                "emp_pk": [str(e1.pk), str(e2.pk)],
                f"status_{e1.pk}": "Casual Leave (CL)",
                f"leave_type_{e1.pk}": "CL",
                f"day_mode_{e1.pk}": "Full Day",
                f"remarks_{e1.pk}": "Personal work",
                f"status_{e2.pk}": "UNRECORDED",
            },
        )
        att = DailyAttendance.objects.get(employee=e1, date=date(2026, 12, 11))
        self.assertTrue(
            LeaveApplication.objects.filter(
                employee=e1, from_date=date(2026, 12, 11), source="Daily Attendance"
            ).exists()
        )

        # Daily page displays Edit and Delete actions for recorded row
        resp_list = c.get(reverse("daily_attendance"), {"date": "2026-12-11"})
        self.assertEqual(resp_list.status_code, 200)
        self.assertContains(resp_list, reverse("daily_attendance_edit", args=[att.pk]))
        self.assertContains(resp_list, reverse("daily_attendance_delete", args=[att.pk]))

        # Edit page loads and updates record to Half Day LOP (replaces Daily Attendance CL with 0.5 LOP)
        resp_edit_get = c.get(reverse("daily_attendance_edit", args=[att.pk]))
        self.assertEqual(resp_edit_get.status_code, 200)
        resp_edit_post = c.post(
            reverse("daily_attendance_edit", args=[att.pk]),
            {
                "date": "2026-12-11",
                "attendance_status": "Half Day LOP",
                "leave_type": "LOP",
                "day_mode": "Half Day",
                "remarks": "Edited to half day LOP",
            },
        )
        self.assertRedirects(resp_edit_post, reverse("daily_attendance") + "?date=2026-12-11")
        att.refresh_from_db()
        self.assertEqual(att.attendance_status, "Half Day LOP")
        self.assertEqual(att.day_fraction, Decimal("0.50"))
        self.assertFalse(
            LeaveApplication.objects.filter(
                employee=e1, from_date=date(2026, 12, 11), source="Daily Attendance"
            ).exists()
        )
        self.assertEqual(LOPRecord.objects.get(attendance_ref=att).days, Decimal("0.50"))

        # Prevent duplicate date collision when editing date onto another existing attendance date
        DailyAttendance.objects.create(employee=e1, date=date(2026, 12, 12), attendance_status="Present")
        c.post(
            reverse("daily_attendance_edit", args=[att.pk]),
            {
                "date": "2026-12-12",
                "attendance_status": "Present",
                "leave_type": "",
                "day_mode": "Full Day",
                "remarks": "",
            },
        )
        att.refresh_from_db()
        self.assertEqual(att.date, date(2026, 12, 11))

        # Delete removes DailyAttendance and auto-synced LOPRecord
        resp_del = c.post(reverse("daily_attendance_delete", args=[att.pk]))
        self.assertRedirects(resp_del, reverse("daily_attendance") + "?date=2026-12-11")
        self.assertFalse(DailyAttendance.objects.filter(pk=att.pk).exists())
        self.assertFalse(LOPRecord.objects.filter(employee=e1, date=date(2026, 12, 11)).exists())

        # Normal user cannot edit or delete attendance records
        att2 = DailyAttendance.objects.get(employee=e1, date=date(2026, 12, 12))
        viewer = self._create_normal_user()
        vc = Client()
        vc.login(username=viewer.username, password="ViewerPass#2026")
        self.assertEqual(vc.get(reverse("daily_attendance_edit", args=[att2.pk])).status_code, 403)
        self.assertEqual(vc.post(reverse("daily_attendance_delete", args=[att2.pk])).status_code, 403)

    def test_14_settings_leave_configuration_cards_and_modal_updates(self):
        c = Client()
        self._create_admin_and_login(c)

        # Settings -> Leave Configuration renders card grid and modal payload
        resp = c.get(reverse("leave_configuration"))
        self.assertEqual(resp.status_code, 200)
        self.assertContains(resp, "policy-card-grid")
        self.assertContains(resp, "Configure Policy")
        self.assertContains(resp, "Casual Leave (CL)")
        self.assertContains(resp, "policyConfigsData")

        # Updating a policy from modal POSTs with next=leave_configuration and preserves inactive status display
        cl_pol = LeavePolicy.objects.get(code="CL")
        resp_edit = c.post(
            reverse("leave_policy_edit", args=[cl_pol.pk]),
            {
                "next": "leave_configuration",
                "name": "Casual Leave (CL)",
                "annual_credit": "12.00",
                "monthly_credit": "1.00",
                "max_carry_forward": "2.00",
                "expiry_days": "365",
                "allow_carry_forward": "on",
                "allow_half_day": "on",
                "requires_balance_check": "on",
                # omit is_active to mark Inactive
                "description": "Updated policy rule",
            },
        )
        self.assertRedirects(resp_edit, reverse("leave_configuration"))
        cl_pol.refresh_from_db()
        self.assertEqual(cl_pol.annual_credit, Decimal("12.00"))
        self.assertFalse(cl_pol.is_active)

        resp_after = c.get(reverse("leave_configuration"))
        self.assertContains(resp_after, "Inactive")

        # Creating a policy with next=leave_configuration redirects back cleanly
        resp_add = c.post(
            reverse("leave_policy_create"),
            {
                "next": "leave_configuration",
                "code": "BL",
                "name": "Bereavement Leave (BL)",
                "annual_credit": "3.00",
                "monthly_credit": "0.00",
                "max_carry_forward": "0.00",
                "allow_half_day": "on",
                "requires_balance_check": "on",
                "is_active": "on",
            },
        )
        self.assertRedirects(resp_add, reverse("leave_configuration"))
        self.assertTrue(LeavePolicy.objects.filter(code="BL").exists())

        # Normal user receives 403 on Settings -> Leave Configuration
        viewer = self._create_normal_user()
        vc = Client()
        vc.login(username=viewer.username, password="ViewerPass#2026")
        self.assertEqual(vc.get(reverse("leave_configuration")).status_code, 403)

    def test_15_automatic_cl_policy_monthly_to_annual_and_reports(self):
        from hr.models import SystemSetting

        c = Client()
        self._create_admin_and_login(c)

        # Before HR confirms/activates Auto CL Policy, sync must NOT credit automatically
        e_new = Employee.objects.create(
            employee_id="E950",
            full_name="Fictional Joiner 2026",
            department="Training",
            designation="Trainer",
            date_of_joining=date(2026, 1, 1),
            employee_status="Active",
        )
        res_unconfirmed = sync_automatic_cl_credits(as_of_date=date(2026, 12, 19))
        self.assertFalse(res_unconfirmed["enabled"])
        self.assertEqual(LeaveCredit.objects.filter(employee=e_new, leave_type="CL").count(), 0)

        # Service eligibility checks (< 1 year = Monthly; 1st anniversary = 01 Jan 2027 Annual)
        svc_under_yr = get_completed_service_info(
            e_new.date_of_joining, as_of_date=date(2026, 12, 19), first_month_rule="joining_month"
        )
        self.assertEqual(svc_under_yr["credit_method"], "Monthly")
        self.assertFalse(svc_under_yr["completed_one_year"])
        self.assertEqual(svc_under_yr["next_cl_credit_date"], date(2027, 1, 1))
        self.assertEqual(svc_under_yr["next_cl_credit_amount"], Decimal("12.00"))

        svc_after_1m = get_completed_service_info(
            date(2026, 6, 1), as_of_date=date(2026, 6, 15), first_month_rule="after_first_month"
        )
        self.assertEqual(svc_after_1m["next_cl_credit_date"], date(2026, 7, 1))
        self.assertEqual(svc_after_1m["next_cl_credit_amount"], Decimal("1.00"))

        # Pre-existing manual credit in March 2026 should be preserved (not duplicated)
        LeaveCredit.objects.create(
            employee=e_new,
            leave_type="CL",
            year=2026,
            month=3,
            credit_date=date(2026, 3, 5),
            credits=Decimal("1.00"),
            source="Manual",
            remarks="Pre-existing credit",
        )
        prev = preview_automatic_cl_credits(
            as_of_date=date(2026, 12, 19),
            first_month_rule="joining_month",
            effective_from=date(2026, 1, 1),
        )
        self.assertEqual(prev["ready_count"], 11)
        self.assertEqual(prev["skipped_count"], 1)

        # Confirm & activate company settings via Leave Management
        c.post(
            reverse("leave_management"),
            {
                "action": "confirm_activate_cl_policy",
                "cl_first_month_rule": "joining_month",
                "cl_unused_rule": "lapse",
                "cl_max_carry_forward": "0.00",
                "cl_auto_effective_from": "2026-01-01",
            },
        )
        sys_s = SystemSetting.get_solo()
        self.assertTrue(sys_s.cl_auto_credit_enabled)
        self.assertFalse(LeavePolicy.objects.get(code="CL").allow_carry_forward)

        # Ensure Jan..Dec 2026 total = 12.00 CL (11 auto + 1 manual in March, zero duplicates)
        self.assertEqual(get_employee_leave_balance(e_new, "CL", 2026)["credited"], Decimal("12.00"))
        self.assertEqual(LeaveCredit.objects.filter(employee=e_new, leave_type="CL", year=2026).count(), 12)

        # Simulate restart / repeated sync in 2026 -> 0 duplicates
        res_repeat = sync_automatic_cl_credits(as_of_date=date(2026, 12, 19))
        self.assertEqual(res_repeat["created"], 0)
        self.assertEqual(LeaveCredit.objects.filter(employee=e_new, leave_type="CL", year=2026).count(), 12)

        # On 1st anniversary (01 Jan 2027): 12 Annual CL credited once; monthly crediting stops permanently
        res_2027 = sync_automatic_cl_credits(as_of_date=date(2027, 2, 15))
        self.assertEqual(res_2027["created"], 1)
        self.assertEqual(
            LeaveCredit.objects.filter(employee=e_new, leave_type="CL", year=2027, source="Monthly Policy").count(),
            0,
        )
        anniv_cred = LeaveCredit.objects.get(employee=e_new, leave_type="CL", year=2027, source="Annual Policy")
        self.assertEqual(anniv_cred.credits, Decimal("12.00"))
        self.assertEqual(anniv_cred.credit_date, date(2027, 1, 1))

        # 2nd anniversary (01 Jan 2028) credits another 12 Annual CL
        sync_automatic_cl_credits(as_of_date=date(2028, 1, 1))
        self.assertEqual(
            LeaveCredit.objects.filter(employee=e_new, leave_type="CL", year=2028, source="Annual Policy").first().credits,
            Decimal("12.00"),
        )

        # Unused CL expiry (lapse) sets 2027 opening balance to 0.00
        apply_year_end_carry_forward(2026, 2027)
        self.assertEqual(get_employee_leave_balance(e_new, "CL", 2027)["opening"], Decimal("0.00"))

        # Record Leave (CL + manual LOP) updates balances and Monthly HR Statement automatically
        c.post(
            reverse("leave_management"),
            {
                "action": "apply_leave",
                "employee": e_new.pk,
                "leave_type": "CL",
                "from_date": "2026-12-10",
                "to_date": "2026-12-10",
                "day_unit": "Half Day",
                "number_of_days": "0.50",
                "approval_status": "Approved",
                "entry_date": "2026-12-10",
                "reason": "Personal",
            },
        )
        c.post(
            reverse("leave_management"),
            {
                "action": "apply_leave",
                "employee": e_new.pk,
                "leave_type": "LOP",
                "from_date": "2026-12-14",
                "to_date": "2026-12-14",
                "day_unit": "Full Day",
                "number_of_days": "1.00",
                "approval_status": "Approved",
                "entry_date": "2026-12-14",
                "reason": "Manual LOP",
            },
        )
        self.assertEqual(get_employee_leave_balance(e_new, "CL", 2026)["balance"], Decimal("11.50"))
        self.assertEqual(LOPRecord.objects.filter(employee=e_new, year=2026, month=12).first().days, Decimal("1.00"))

        # Verify Monthly HR Statement & Leave Management dashboard display accurate totals
        stmt_rows = generate_statement_rows_from_db(2026, 12)
        me_row = next(r for r in stmt_rows if r["emp_id"] == "E950")
        self.assertEqual(me_row["cl_credit"], Decimal("12.00"))
        self.assertEqual(me_row["cl_utilised"], Decimal("0.50"))
        self.assertEqual(me_row["cl_balance"], Decimal("11.50"))
        self.assertEqual(me_row["lop_days"], Decimal("1.00"))

        resp_dash = c.get(reverse("leave_management"), {"year": "2026"})
        self.assertEqual(resp_dash.status_code, 200)
        self.assertContains(resp_dash, "E950")
        self.assertContains(resp_dash, "Record Leave")

    def test_16_complete_admin_controls_recycle_bin_restore_and_purge(self):
        c = Client()
        self._create_admin_and_login(c)

        emp_linked = self._make_fictional_employee("E960", "Vikram Joshi")
        emp_clean = self._make_fictional_employee("E961", "Ananya Rao")

        # 1. Employee Delete -> Recycle Bin -> Permanent Delete blocked due to attendance history -> Restore
        DailyAttendance.objects.create(employee=emp_linked, date=date(2026, 12, 5), attendance_status="Present")
        c.post(reverse("employee_delete", args=[emp_linked.pk]))
        self.assertFalse(Employee.objects.filter(pk=emp_linked.pk).exists())
        emp_bin = RecycleBinItem.objects.get(module_key="employees", object_pk=str(emp_linked.pk))

        # Blocked from permanent delete because attendance exists
        c.post(reverse("recycle_bin_permanent_delete", args=[emp_bin.pk]))
        emp_bin.refresh_from_db()
        self.assertFalse(emp_bin.is_permanently_deleted)

        # Restore employee
        c.post(reverse("recycle_bin_restore", args=[emp_bin.pk]))
        self.assertTrue(Employee.objects.filter(pk=emp_linked.pk).exists())

        # Clean employee with no linked history CAN be permanently deleted
        c.post(reverse("employee_delete", args=[emp_clean.pk]))
        clean_bin = RecycleBinItem.objects.get(module_key="employees", object_pk=str(emp_clean.pk))
        c.post(reverse("recycle_bin_permanent_delete", args=[clean_bin.pk]))
        clean_bin.refresh_from_db()
        self.assertTrue(clean_bin.is_permanently_deleted)
        self.assertFalse(Employee.all_objects.filter(pk=emp_clean.pk).exists())

        # 2. Comp Off Delete -> Restore -> Permanent Delete
        co = CompOffRecord.objects.create(
            employee=emp_linked, worked_date=date(2026, 12, 6), comp_off_earned=Decimal("1.00"), approval_status="Approved"
        )
        c.post(reverse("comp_off_delete", args=[co.pk]))
        self.assertEqual(get_comp_off_summary(emp_linked)["earned"], Decimal("0.00"))
        co_bin = RecycleBinItem.objects.get(module_key="comp_off", object_pk=str(co.pk))
        c.post(reverse("recycle_bin_restore", args=[co_bin.pk]))
        self.assertEqual(get_comp_off_summary(emp_linked)["earned"], Decimal("1.00"))

        # 3. LOP Edit, Delete -> Restore -> Permanent Delete
        lop = LOPRecord.objects.create(
            employee=emp_linked, date=date(2026, 12, 8), month=12, year=2026, days=Decimal("1.00"), reason="Test LOP"
        )
        c.post(
            reverse("lop_edit", args=[lop.pk]),
            {"employee": emp_linked.pk, "date": "2026-12-08", "days": "0.50", "reason": "Half LOP", "remarks": "Updated"},
        )
        lop.refresh_from_db()
        self.assertEqual(lop.days, Decimal("0.50"))
        c.post(reverse("lop_delete", args=[lop.pk]))
        self.assertEqual(LOPRecord.objects.filter(employee=emp_linked).count(), 0)
        lop_bin = RecycleBinItem.objects.get(module_key="lop", object_pk=str(lop.pk))
        c.post(reverse("recycle_bin_restore", args=[lop_bin.pk]))
        self.assertEqual(LOPRecord.objects.filter(employee=emp_linked).count(), 1)

        # 4. Resigned Employee Delete & Restore
        c.post(
            reverse("resigned_list"),
            {
                "employee": emp_linked.pk,
                "resignation_date": "2026-12-01",
                "last_working_date": "2026-12-15",
                "handover_status": "Pending",
                "assets_returned": "Pending",
                "experience_letter_status": "Pending",
                "relieving_letter_status": "Pending",
                "fnf_settlement_status": "Pending",
            },
        )
        res_obj = ResignedEmployee.objects.get(employee=emp_linked)
        c.post(reverse("resigned_delete", args=[res_obj.pk]))
        emp_linked.refresh_from_db()
        self.assertEqual(emp_linked.employee_status, "Active")
        res_bin = RecycleBinItem.objects.get(module_key="resigned", object_pk=str(res_obj.pk))
        c.post(reverse("recycle_bin_restore", args=[res_bin.pk]))
        emp_linked.refresh_from_db()
        self.assertEqual(emp_linked.employee_status, "Resigned")

        # 5. Employee Document Edit & Delete -> Restore
        doc_file = SimpleUploadedFile("cert.txt", b"certificate bytes", content_type="text/plain")
        c.post(
            reverse("documents"),
            {"employee": emp_linked.pk, "category": "Joining Documents", "document_title": "ID Proof", "status": "Submitted", "file": doc_file},
        )
        doc = EmployeeDocument.objects.get(employee=emp_linked)
        c.post(
            reverse("document_edit", args=[doc.pk]),
            {"employee": emp_linked.pk, "category": "Joining Documents", "document_title": "ID Proof v2", "status": "Submitted"},
        )
        doc.refresh_from_db()
        self.assertEqual(doc.document_title, "ID Proof v2")
        c.post(reverse("document_delete", args=[doc.pk]))
        doc_bin = RecycleBinItem.objects.get(module_key="documents", object_pk=str(doc.pk))
        c.post(reverse("recycle_bin_restore", args=[doc_bin.pk]))
        self.assertTrue(EmployeeDocument.objects.filter(employee=emp_linked, document_title="ID Proof v2").exists())

        # 6. Salary Detail Edit & Delete -> Restore (and permanent delete blocked by LOP payroll history)
        c.post(
            reverse("salary_details"),
            {"employee": emp_linked.pk, "monthly_salary": "50000.00", "annual_ctc": "600000.00", "effective_date": "2026-01-01"},
        )
        sal = SalaryDetail.objects.get(employee=emp_linked)
        c.post(
            reverse("salary_edit", args=[sal.pk]),
            {"employee": emp_linked.pk, "monthly_salary": "55000.00", "annual_ctc": "660000.00", "effective_date": "2026-06-01"},
        )
        sal.refresh_from_db()
        self.assertEqual(sal.monthly_salary, Decimal("55000.00"))
        c.post(reverse("salary_delete", args=[sal.pk]))
        sal_bin = RecycleBinItem.objects.get(module_key="salary", object_pk=str(sal.pk))
        c.post(reverse("recycle_bin_permanent_delete", args=[sal_bin.pk]))
        sal_bin.refresh_from_db()
        self.assertFalse(sal_bin.is_permanently_deleted)
        c.post(reverse("recycle_bin_restore", args=[sal_bin.pk]))
        self.assertTrue(SalaryDetail.objects.filter(employee=emp_linked).exists())

        # 7. Monthly HR Statement Delete & Restore
        c.post(reverse("monthly_hr_statement"), {"year": "2026", "month": "11", "action": "save_statement", "row_count": "1", "sl_no_0": "1", "employee_pk_0": str(emp_linked.pk), "emp_id_0": emp_linked.employee_id, "staff_name_0": emp_linked.full_name, "cl_credit_0": "2", "cl_utilised_0": "0", "cl_balance_0": "2", "lop_days_0": "0"})
        stmt = MonthlyHRStatement.objects.get(year=2026, month=11)
        c.post(reverse("monthly_hr_statement_delete", args=[stmt.pk]))
        self.assertFalse(MonthlyHRStatement.objects.filter(pk=stmt.pk).exists())
        stmt_bin = RecycleBinItem.objects.get(module_key="monthly_hr_statement", object_pk=str(stmt.pk))
        c.post(reverse("recycle_bin_restore", args=[stmt_bin.pk]))
        self.assertTrue(MonthlyHRStatement.objects.filter(year=2026, month=11).exists())

        # 8. Leave Policy Delete -> Permanent Delete blocked if leave application exists -> Restore
        LeaveApplication.objects.create(
            employee=emp_linked, leave_type="RH", from_date=date(2026, 12, 9), to_date=date(2026, 12, 9), number_of_days=Decimal("1.00")
        )
        rh_pol = LeavePolicy.objects.get(code="RH")
        c.post(reverse("leave_policy_delete", args=[rh_pol.pk]) + "?next=leave_configuration")
        rh_bin = RecycleBinItem.objects.get(module_key="leave_policy", object_pk=str(rh_pol.pk))
        c.post(reverse("recycle_bin_permanent_delete", args=[rh_bin.pk]))
        rh_bin.refresh_from_db()
        self.assertFalse(rh_bin.is_permanently_deleted)
        c.post(reverse("recycle_bin_restore", args=[rh_bin.pk]))
        self.assertTrue(LeavePolicy.objects.filter(code="RH").exists())

        # 9. Settings -> Recycle Bin page loads for admin, 403 for Normal User
        self.assertEqual(c.get(reverse("recycle_bin")).status_code, 200)
        viewer = self._create_normal_user()
        vc = Client()
        vc.login(username=viewer.username, password="ViewerPass#2026")
        self.assertEqual(vc.get(reverse("recycle_bin")).status_code, 403)
        self.assertEqual(vc.post(reverse("employee_delete", args=[emp_linked.pk])).status_code, 403)
        self.assertEqual(vc.post(reverse("recycle_bin_restore", args=[co_bin.pk])).status_code, 403)

    def test_17_simplified_leave_page_scl_od_and_monthly_statement_sync(self):
        c = Client()
        self._create_admin_and_login(c)
        emp = self._make_fictional_employee("E970", "Kavya Menon")
        LeaveCredit.objects.create(
            employee=emp, leave_type="CL", year=2026, month=12, credit_date=date(2026, 12, 1), credits=Decimal("4.00")
        )

        # Save a Generated Monthly HR Statement for Dec 2026 before recording leave
        c.post(reverse("monthly_hr_statement"), {"year": "2026", "month": "12", "action": "generate"})
        c.post(
            reverse("monthly_hr_statement"),
            {
                "year": "2026",
                "month": "12",
                "action": "save_statement",
                "source_label": "Generated",
                "row_count": "1",
                "sl_no_0": "1",
                "employee_pk_0": str(emp.pk),
                "emp_id_0": emp.employee_id,
                "staff_name_0": emp.full_name,
                "cl_credit_0": "4.00",
                "cl_utilised_0": "0.00",
                "cl_balance_0": "4.00",
                "lop_days_0": "0.00",
            },
        )

        # Record Half Day CL via simple Add Leave modal payload (leave_date + day_unit + remarks)
        c.post(
            reverse("leave_management"),
            {
                "action": "apply_leave",
                "employee": emp.pk,
                "leave_date": "2026-12-10",
                "leave_type": "CL",
                "day_unit": "Half Day",
                "remarks": "Morning appointment",
            },
        )
        # Record SCL and OD separately (must NOT deduct from CL)
        c.post(
            reverse("leave_management"),
            {
                "action": "apply_leave",
                "employee": emp.pk,
                "leave_date": "2026-12-12",
                "leave_type": "SCL",
                "day_unit": "Full Day",
                "remarks": "Special event",
            },
        )
        c.post(
            reverse("leave_management"),
            {
                "action": "apply_leave",
                "employee": emp.pk,
                "leave_date": "2026-12-15",
                "leave_type": "OD",
                "day_unit": "Full Day",
                "remarks": "College visit",
            },
        )

        # CL balance should be 3.50 (4.00 - 0.50); SCL & OD did NOT deduct CL
        self.assertEqual(get_employee_leave_balance(emp, "CL", 2026)["balance"], Decimal("3.50"))
        self.assertTrue(LeaveApplication.objects.filter(employee=emp, leave_type="SCL").exists())
        self.assertTrue(LeaveApplication.objects.filter(employee=emp, leave_type="OD").exists())

        # Saved Monthly HR Statement auto-updated cleanly
        stmt = MonthlyHRStatement.objects.get(year=2026, month=12)
        stmt_row = stmt.rows.get(employee=emp)
        self.assertEqual(stmt_row.cl_utilised, Decimal("0.50"))
        self.assertEqual(stmt_row.cl_balance, Decimal("3.50"))

        # Simplified Leave Management page renders cleanly with month & employee filters
        resp = c.get(reverse("leave_management"), {"year": "2026", "month": "12", "employee": "Kavya"})
        self.assertEqual(resp.status_code, 200)
        self.assertContains(resp, "Employee Leave Summary")
        self.assertContains(resp, "Date-wise Leave History")
        self.assertContains(resp, "Casual Leave (CL)")
        self.assertContains(resp, "Special Casual Leave (SCL)")
        self.assertContains(resp, "On Duty (OD)")

        # Deleting the CL entry automatically updates CL balance & Monthly HR Statement back to 4.00
        cl_app = LeaveApplication.objects.get(employee=emp, leave_type="CL")
        c.post(reverse("leave_application_delete", args=[cl_app.pk]))
        self.assertEqual(get_employee_leave_balance(emp, "CL", 2026)["balance"], Decimal("4.00"))
        stmt_row.refresh_from_db()
        self.assertEqual(stmt_row.cl_utilised, Decimal("0.00"))
        self.assertEqual(stmt_row.cl_balance, Decimal("4.00"))



