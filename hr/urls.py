from django.urls import path
from hr.views import (
    attendance_views,
    auth_views,
    dashboard_views,
    employee_views,
    import_backup_views,
    leave_views,
    module_excel_views,
    monthly_statement_views,
    recycle_bin_views,
    report_views,
    resigned_docs_salary_views,
)

urlpatterns = [
    # Setup & Auth
    path("setup/", auth_views.initial_setup_view, name="initial_setup"),
    path("login/", auth_views.login_view, name="login"),
    path("logout/", auth_views.logout_view, name="logout"),
    path("change-password/", auth_views.change_password_view, name="change_password"),
    path("settings/", auth_views.settings_and_users_view, name="settings"),
    path("settings/leave-configuration/", leave_views.leave_configuration_view, name="leave_configuration"),
    path("settings/recycle-bin/", recycle_bin_views.recycle_bin_view, name="recycle_bin"),
    path("settings/recycle-bin/<int:item_id>/restore/", recycle_bin_views.recycle_bin_restore_view, name="recycle_bin_restore"),
    path("settings/recycle-bin/<int:item_id>/permanent-delete/", recycle_bin_views.recycle_bin_permanent_delete_view, name="recycle_bin_permanent_delete"),
    path("settings/users/<int:user_id>/", auth_views.edit_user_permissions_view, name="edit_user_permissions"),

    # Dashboard
    path("", dashboard_views.dashboard_view, name="dashboard"),

    # Employees
    path("employees/", employee_views.employee_list_view, name="employee_list"),
    path("employees/add/", employee_views.employee_create_view, name="employee_create"),
    path("employees/<int:emp_id>/", employee_views.employee_detail_view, name="employee_detail"),
    path("employees/<int:emp_id>/edit/", employee_views.employee_edit_view, name="employee_edit"),
    path("employees/<int:emp_id>/photo/", employee_views.employee_photo_view, name="employee_photo"),
    path("employees/<int:emp_id>/archive/", employee_views.employee_archive_toggle_view, name="employee_archive"),
    path("employees/<int:emp_id>/delete/", employee_views.employee_delete_view, name="employee_delete"),

    # Daily Attendance
    path("attendance/", attendance_views.daily_attendance_view, name="daily_attendance"),
    path("attendance/<int:att_id>/edit/", attendance_views.daily_attendance_edit_view, name="daily_attendance_edit"),
    path("attendance/<int:att_id>/delete/", attendance_views.daily_attendance_delete_view, name="daily_attendance_delete"),

    # Leave, Comp Off, LOP
    path("leaves/", leave_views.leave_management_view, name="leave_management"),
    path("leaves/policy/add/", leave_views.leave_policy_create_view, name="leave_policy_create"),
    path("leaves/policy/<int:policy_id>/", leave_views.leave_policy_edit_view, name="leave_policy_edit"),
    path("leaves/policy/<int:policy_id>/delete/", leave_views.leave_policy_delete_view, name="leave_policy_delete"),
    path("leaves/employee/<int:emp_id>/", leave_views.leave_employee_manage_view, name="leave_employee_manage"),
    path("leaves/employee/<int:emp_id>/clear/", leave_views.leave_employee_clear_view, name="leave_employee_clear"),
    path("leaves/credit/<int:credit_id>/edit/", leave_views.leave_credit_edit_view, name="leave_credit_edit"),
    path("leaves/credit/<int:credit_id>/delete/", leave_views.leave_credit_delete_view, name="leave_credit_delete"),
    path("leaves/application/<int:app_id>/edit/", leave_views.leave_application_edit_view, name="leave_application_edit"),
    path("leaves/application/<int:app_id>/delete/", leave_views.leave_application_delete_view, name="leave_application_delete"),
    path("leaves/application/<int:app_id>/status/", leave_views.leave_application_status_view, name="leave_status_update"),
    path("comp-off/", leave_views.comp_off_view, name="comp_off"),
    path("comp-off/<int:rec_id>/edit/", leave_views.comp_off_edit_view, name="comp_off_edit"),
    path("comp-off/<int:rec_id>/delete/", leave_views.comp_off_delete_view, name="comp_off_delete"),
    path("lop/", leave_views.lop_management_view, name="lop_management"),
    path("lop/<int:lop_id>/edit/", leave_views.lop_edit_view, name="lop_edit"),
    path("lop/<int:lop_id>/delete/", leave_views.lop_delete_view, name="lop_delete"),

    # Reports
    path("reports/monthly/", report_views.monthly_report_view, name="monthly_report"),
    path("reports/monthly/statement/", monthly_statement_views.monthly_hr_statement_view, name="monthly_hr_statement"),
    path("reports/monthly/statement/<int:stmt_id>/delete/", monthly_statement_views.monthly_hr_statement_delete_view, name="monthly_hr_statement_delete"),
    path("reports/annual/", report_views.annual_report_view, name="annual_report"),
    path("reports/", report_views.reports_hub_view, name="reports_hub"),

    # Module Excel Upload / Template / Export
    path("module-excel/<str:module_key>/upload/", module_excel_views.module_excel_upload_view, name="module_excel_upload"),
    path("module-excel/<str:module_key>/template/", module_excel_views.module_template_download_view, name="module_excel_template"),
    path("module-excel/<str:module_key>/export/", module_excel_views.module_records_export_view, name="module_excel_export"),

    # Resigned, Documents, Salary
    path("resigned/", resigned_docs_salary_views.resigned_list_view, name="resigned_list"),
    path("resigned/<int:res_id>/edit/", resigned_docs_salary_views.resigned_edit_view, name="resigned_edit"),
    path("resigned/<int:res_id>/delete/", resigned_docs_salary_views.resigned_delete_view, name="resigned_delete"),
    path("documents/", resigned_docs_salary_views.documents_view, name="documents"),
    path("documents/<int:doc_id>/edit/", resigned_docs_salary_views.document_edit_view, name="document_edit"),
    path("documents/<int:doc_id>/delete/", resigned_docs_salary_views.document_delete_view, name="document_delete"),
    path("documents/<int:doc_id>/status/", resigned_docs_salary_views.document_status_update_view, name="document_status"),
    path("documents/<int:doc_id>/download/", resigned_docs_salary_views.document_download_view, name="document_download"),
    path("salary/", resigned_docs_salary_views.salary_details_view, name="salary_details"),
    path("salary/<int:sal_id>/edit/", resigned_docs_salary_views.salary_edit_view, name="salary_edit"),
    path("salary/<int:sal_id>/delete/", resigned_docs_salary_views.salary_delete_view, name="salary_delete"),

    # Import / Export & Backup / Restore
    path("import-export/", import_backup_views.excel_import_view, name="excel_import"),
    path("backup/", import_backup_views.backup_restore_view, name="backup_restore"),
    path("backup/<int:backup_id>/download/", import_backup_views.download_backup_view, name="download_backup"),
]
