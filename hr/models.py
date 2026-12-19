from decimal import Decimal
from django.contrib.auth.models import User
from django.db import models
from django.utils import timezone


class UserProfile(models.Model):
    ROLE_ADMIN = "ADMIN"
    ROLE_NORMAL = "NORMAL"
    ROLE_CHOICES = [
        (ROLE_ADMIN, "Admin (Full HR Access)"),
        (ROLE_NORMAL, "Normal User (Read-Only Permitted Modules)"),
    ]

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="hr_profile")
    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default=ROLE_NORMAL)

    # Read-only permissions for Normal Users (Admin always has full access)
    can_view_dashboard = models.BooleanField(default=True)
    can_view_employees = models.BooleanField(default=True)
    can_view_attendance = models.BooleanField(default=True)
    can_view_leave = models.BooleanField(default=True)
    can_view_comp_off = models.BooleanField(default=True)
    can_view_lop = models.BooleanField(default=True)
    can_view_reports = models.BooleanField(default=True)
    can_view_resigned = models.BooleanField(default=False)
    can_view_documents = models.BooleanField(default=False)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    @property
    def is_admin(self) -> bool:
        return self.role == self.ROLE_ADMIN or self.user.is_superuser

    def has_module_access(self, module_key: str) -> bool:
        if self.is_admin:
            return True
        perm_map = {
            "dashboard": self.can_view_dashboard,
            "employees": self.can_view_employees,
            "attendance": self.can_view_attendance,
            "leave": self.can_view_leave,
            "comp_off": self.can_view_comp_off,
            "lop": self.can_view_lop,
            "reports": self.can_view_reports,
            "resigned": self.can_view_resigned,
            "documents": self.can_view_documents,
        }
        return perm_map.get(module_key, False)

    def __str__(self) -> str:
        return f"{self.user.username} ({self.get_role_display()})"


class SystemSetting(models.Model):
    CL_FIRST_MONTH_CHOICES = [
        ("joining_month", "Credit in Joining Month"),
        ("after_first_month", "Credit After Completing 1st Month"),
    ]

    company_name = models.CharField(max_length=150, default="Torii Minds LLP")
    session_timeout_minutes = models.PositiveIntegerField(default=30)
    auto_backup_enabled = models.BooleanField(default=True)
    custom_backup_dir = models.CharField(max_length=400, blank=True)
    last_auto_backup_date = models.DateField(null=True, blank=True)
    cl_auto_credit_enabled = models.BooleanField(default=False)
    cl_first_month_rule = models.CharField(
        max_length=30, choices=CL_FIRST_MONTH_CHOICES, default="after_first_month"
    )
    cl_auto_effective_from = models.DateField(null=True, blank=True)
    cl_settings_confirmed_at = models.DateTimeField(null=True, blank=True)
    cl_settings_confirmed_by = models.ForeignKey(
        User, null=True, blank=True, on_delete=models.SET_NULL, related_name="confirmed_cl_settings"
    )
    updated_at = models.DateTimeField(auto_now=True)

    @classmethod
    def get_solo(cls):
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj

    def __str__(self) -> str:
        return f"Settings ({self.company_name})"


class AuditLog(models.Model):
    ACTION_CHOICES = [
        ("CREATE", "Create"),
        ("UPDATE", "Update"),
        ("ARCHIVE", "Archive"),
        ("DELETE", "Delete (Recycle Bin)"),
        ("RESTORE_RECORD", "Restore Record"),
        ("PERMANENT_DELETE", "Permanent Delete"),
        ("IMPORT", "Excel Import"),
        ("EXPORT", "Report Export"),
        ("BACKUP", "Backup"),
        ("RESTORE_BACKUP", "Restore Backup"),
        ("LOGIN", "Login"),
        ("LOGOUT", "Logout"),
        ("PASSWORD_CHANGE", "Password Change"),
        ("PERMISSION_CHANGE", "Permission Change"),
        ("DOCUMENT_UPLOAD", "Document Upload"),
        ("DOCUMENT_DOWNLOAD", "Document Download"),
    ]

    user = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL)
    username_snapshot = models.CharField(max_length=150, blank=True)
    action = models.CharField(max_length=30, choices=ACTION_CHOICES, db_index=True)
    model_name = models.CharField(max_length=80, blank=True)
    object_id = models.CharField(max_length=80, blank=True)
    summary = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"[{self.created_at:%Y-%m-%d %H:%M}] {self.username_snapshot} {self.action}"


class ActiveEmployeeManager(models.Manager):
    def get_queryset(self):
        return super().get_queryset().filter(is_deleted=False)


class Employee(models.Model):
    GENDER_CHOICES = [
        ("", "Select Gender"),
        ("Male", "Male"),
        ("Female", "Female"),
        ("Other", "Other"),
        ("Prefer not to say", "Prefer not to say"),
    ]
    MARITAL_CHOICES = [
        ("", "Select Marital Status"),
        ("Single", "Single"),
        ("Married", "Married"),
        ("Divorced", "Divorced"),
        ("Widowed", "Widowed"),
        ("Other", "Other"),
    ]
    EMPLOYMENT_TYPE_CHOICES = [
        ("", "Select Employment Type"),
        ("Full-Time", "Full-Time"),
        ("Part-Time", "Part-Time"),
        ("Contract", "Contract"),
        ("Intern", "Intern"),
        ("Consultant", "Consultant"),
    ]
    STATUS_CHOICES = [
        ("Active", "Active"),
        ("On Notice", "On Notice"),
        ("Resigned", "Resigned"),
        ("Inactive", "Inactive"),
    ]

    # Personal Information
    employee_id = models.CharField(max_length=50, unique=True, db_index=True)
    faculty_id = models.CharField(max_length=50, blank=True, db_index=True)
    full_name = models.CharField(max_length=200, db_index=True)
    first_name = models.CharField(max_length=100, blank=True)
    last_name = models.CharField(max_length=100, blank=True)
    date_of_birth = models.DateField(null=True, blank=True)
    gender = models.CharField(max_length=30, choices=GENDER_CHOICES, blank=True)
    marital_status = models.CharField(max_length=30, choices=MARITAL_CHOICES, blank=True)
    mobile_number = models.CharField(max_length=30, blank=True)
    emergency_contact_number = models.CharField(max_length=30, blank=True)
    personal_email = models.CharField(max_length=150, blank=True)
    college_email = models.CharField(max_length=150, blank=True)
    torii_email = models.CharField(max_length=150, blank=True)
    address = models.TextField(blank=True)
    photo_filename = models.CharField(max_length=255, blank=True)

    # Employment Information
    department = models.CharField(max_length=120, blank=True, db_index=True)
    designation = models.CharField(max_length=120, blank=True, db_index=True)
    date_of_joining = models.DateField(null=True, blank=True)
    employment_type = models.CharField(max_length=50, choices=EMPLOYMENT_TYPE_CHOICES, blank=True)
    working_location = models.CharField(max_length=120, blank=True)
    previous_experience = models.CharField(max_length=100, blank=True)
    total_experience = models.CharField(max_length=100, blank=True)
    employee_status = models.CharField(max_length=30, choices=STATUS_CHOICES, default="Active", db_index=True)
    reporting_manager = models.CharField(max_length=150, blank=True)

    # Educational Information
    ug_qualification = models.CharField(max_length=150, blank=True)
    ug_university = models.CharField(max_length=200, blank=True)
    ug_passing_year = models.CharField(max_length=20, blank=True)
    pg_qualification = models.CharField(max_length=150, blank=True)
    pg_university = models.CharField(max_length=200, blank=True)
    pg_passing_year = models.CharField(max_length=20, blank=True)
    additional_qualifications = models.TextField(blank=True)

    # Restricted Information (Admin-only, optional, masked in UI)
    pan_number = models.CharField(max_length=30, blank=True)
    aadhaar_number = models.CharField(max_length=30, blank=True)
    pf_nps_number = models.CharField(max_length=50, blank=True)
    bank_account_details = models.CharField(max_length=80, blank=True)
    bank_name = models.CharField(max_length=120, blank=True)
    bank_branch = models.CharField(max_length=120, blank=True)
    ifsc_code = models.CharField(max_length=30, blank=True)
    salary_notes = models.CharField(max_length=150, blank=True)

    is_archived = models.BooleanField(default=False, db_index=True)
    archived_at = models.DateTimeField(null=True, blank=True)
    is_deleted = models.BooleanField(default=False, db_index=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects = ActiveEmployeeManager()
    all_objects = models.Manager()

    class Meta:
        ordering = ["full_name", "employee_id"]
        base_manager_name = "all_objects"

    def __str__(self) -> str:
        return f"{self.employee_id} - {self.full_name}"


class DailyAttendance(models.Model):
    STATUS_PRESENT = "Present"
    STATUS_ABSENT = "Absent"
    STATUS_CL = "Casual Leave (CL)"
    STATUS_EL = "Earned Leave (EL)"
    STATUS_COMP_OFF = "Comp Off"
    STATUS_LOP = "Loss of Pay (LOP)"
    STATUS_HALF_CL = "Half Day CL"
    STATUS_HALF_LOP = "Half Day LOP"
    STATUS_PL = "PL"
    STATUS_RH = "RH"
    STATUS_SCL = "SCL"
    STATUS_OOD = "OOD"
    STATUS_WFH = "Work From Home"
    STATUS_HOLIDAY = "Holiday"
    STATUS_WEEKLY_OFF = "Weekly Off"

    ATTENDANCE_STATUS_CHOICES = [
        (STATUS_PRESENT, "Present"),
        (STATUS_ABSENT, "Absent"),
        (STATUS_CL, "Casual Leave (CL)"),
        (STATUS_EL, "Earned Leave (EL)"),
        (STATUS_COMP_OFF, "Comp Off"),
        (STATUS_LOP, "Loss of Pay (LOP)"),
        (STATUS_HALF_CL, "Half Day CL"),
        (STATUS_HALF_LOP, "Half Day LOP"),
        (STATUS_PL, "PL"),
        (STATUS_RH, "RH"),
        (STATUS_SCL, "SCL"),
        (STATUS_OOD, "OOD"),
        (STATUS_WFH, "Work From Home"),
        (STATUS_HOLIDAY, "Holiday"),
        (STATUS_WEEKLY_OFF, "Weekly Off"),
    ]

    LEAVE_TYPE_CHOICES = [
        ("", "None"),
        ("CL", "CL"),
        ("EL", "EL"),
        ("Comp Off", "Comp Off"),
        ("LOP", "LOP"),
        ("PL", "PL"),
        ("RH", "RH"),
        ("SCL", "SCL"),
        ("OOD", "OOD"),
        ("Other", "Other"),
    ]

    DAY_MODE_CHOICES = [
        ("Full Day", "Full Day"),
        ("Half Day", "Half Day"),
    ]

    employee = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="attendance_records")
    date = models.DateField(db_index=True)
    attendance_status = models.CharField(max_length=40, choices=ATTENDANCE_STATUS_CHOICES)
    leave_type = models.CharField(max_length=30, choices=LEAVE_TYPE_CHOICES, blank=True)
    day_mode = models.CharField(max_length=15, choices=DAY_MODE_CHOICES, default="Full Day")
    day_fraction = models.DecimalField(max_digits=4, decimal_places=2, default=Decimal("1.00"))
    remarks = models.TextField(blank=True)
    updated_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = ("employee", "date")
        ordering = ["-date", "employee__full_name"]

    def __str__(self) -> str:
        return f"{self.employee.employee_id} | {self.date} | {self.attendance_status}"


class LeavePolicy(models.Model):
    code = models.CharField(max_length=20, unique=True)
    name = models.CharField(max_length=80)
    annual_credit = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal("0.00"))
    monthly_credit = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal("0.00"))
    allow_carry_forward = models.BooleanField(default=False)
    max_carry_forward = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal("0.00"))
    expiry_days = models.PositiveIntegerField(null=True, blank=True)
    allow_half_day = models.BooleanField(default=True)
    requires_balance_check = models.BooleanField(default=True)
    is_active = models.BooleanField(default=True)
    description = models.TextField(blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["id"]

    def __str__(self) -> str:
        return f"{self.code} - {self.name}"


class LeaveOpeningBalance(models.Model):
    employee = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="leave_opening_balances")
    leave_type = models.CharField(max_length=20, db_index=True)
    year = models.PositiveSmallIntegerField(db_index=True)
    opening_balance = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal("0.00"))
    notes = models.CharField(max_length=255, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = ("employee", "leave_type", "year")
        ordering = ["-year", "employee__full_name", "leave_type"]

    def __str__(self) -> str:
        return f"{self.employee.employee_id} {self.leave_type} {self.year}: {self.opening_balance}"


class LeaveCredit(models.Model):
    SOURCE_CHOICES = [
        ("Manual", "Manual"),
        ("Monthly Policy", "Monthly Policy"),
        ("Annual Policy", "Annual Policy"),
        ("Carry Forward", "Carry Forward"),
        ("Excel Import", "Excel Import"),
    ]

    employee = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="leave_credits")
    leave_type = models.CharField(max_length=20, db_index=True)
    year = models.PositiveSmallIntegerField(db_index=True)
    month = models.PositiveSmallIntegerField(db_index=True)
    credit_date = models.DateField(default=timezone.localdate)
    credits = models.DecimalField(max_digits=6, decimal_places=2)
    source = models.CharField(max_length=30, choices=SOURCE_CHOICES, default="Manual")
    unique_key = models.CharField(max_length=80, null=True, blank=True, unique=True)
    remarks = models.TextField(blank=True)
    created_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-year", "-month", "-credit_date"]

    def __str__(self) -> str:
        return f"{self.employee.employee_id} +{self.credits} {self.leave_type} ({self.month}/{self.year})"


class LeaveApplication(models.Model):
    APPROVAL_CHOICES = [
        ("Pending", "Pending"),
        ("Approved", "Approved"),
        ("Rejected", "Rejected"),
        ("Cancelled", "Cancelled"),
    ]
    DAY_UNIT_CHOICES = [
        ("Full Day", "Full Day"),
        ("Half Day", "Half Day"),
    ]

    employee = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="leave_applications")
    leave_type = models.CharField(max_length=20, db_index=True)
    from_date = models.DateField(db_index=True)
    to_date = models.DateField(db_index=True)
    day_unit = models.CharField(max_length=15, choices=DAY_UNIT_CHOICES, default="Full Day")
    number_of_days = models.DecimalField(max_digits=5, decimal_places=2)
    reason = models.TextField(blank=True)
    approval_status = models.CharField(max_length=20, choices=APPROVAL_CHOICES, default="Approved", db_index=True)
    lop_converted_days = models.DecimalField(max_digits=5, decimal_places=2, default=Decimal("0.00"))
    hr_confirmed_lop = models.BooleanField(default=False)
    remarks = models.TextField(blank=True)
    source = models.CharField(max_length=30, default="Manual")
    entry_date = models.DateField(default=timezone.localdate)
    created_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="created_leaves")
    approved_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="approved_leaves")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-from_date", "-id"]

    def __str__(self) -> str:
        return f"{self.employee.employee_id} | {self.leave_type} | {self.from_date} ({self.number_of_days}d)"


class CompOffRecord(models.Model):
    APPROVAL_CHOICES = [
        ("Pending", "Pending"),
        ("Approved", "Approved"),
        ("Rejected", "Rejected"),
        ("Cancelled", "Cancelled"),
    ]

    employee = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="comp_off_records")
    worked_date = models.DateField(db_index=True)
    worked_day = models.CharField(max_length=20, blank=True)
    comp_off_earned = models.DecimalField(max_digits=4, decimal_places=2, default=Decimal("1.00"))
    availed_date = models.DateField(null=True, blank=True, db_index=True)
    comp_off_utilised = models.DecimalField(max_digits=4, decimal_places=2, default=Decimal("0.00"))
    expiry_date = models.DateField(null=True, blank=True)
    approval_status = models.CharField(max_length=20, choices=APPROVAL_CHOICES, default="Approved", db_index=True)
    remarks = models.TextField(blank=True)
    source = models.CharField(max_length=30, default="Manual")
    created_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-worked_date", "-id"]

    def save(self, *args, **kwargs):
        if self.worked_date and not self.worked_day:
            self.worked_day = self.worked_date.strftime("%A")
        super().save(*args, **kwargs)

    @property
    def is_expired(self) -> bool:
        if not self.expiry_date or self.approval_status != "Approved":
            return False
        remaining = max(Decimal("0.00"), self.comp_off_earned - self.comp_off_utilised)
        return remaining > Decimal("0.00") and timezone.localdate() > self.expiry_date

    @property
    def expired_days(self) -> Decimal:
        if not self.is_expired:
            return Decimal("0.00")
        return max(Decimal("0.00"), self.comp_off_earned - self.comp_off_utilised)

    @property
    def row_balance(self) -> Decimal:
        if self.approval_status != "Approved":
            return Decimal("0.00")
        return max(Decimal("0.00"), self.comp_off_earned - self.comp_off_utilised - self.expired_days)

    def __str__(self) -> str:
        return f"{self.employee.employee_id} | Worked {self.worked_date} | Bal {self.row_balance}"


class LOPRecord(models.Model):
    SOURCE_CHOICES = [
        ("Manual", "Manual"),
        ("Daily Attendance", "Daily Attendance"),
        ("Leave Conversion", "Leave Conversion"),
        ("Excel Import", "Excel Import"),
    ]

    employee = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="lop_records")
    date = models.DateField(db_index=True)
    month = models.PositiveSmallIntegerField(db_index=True)
    year = models.PositiveSmallIntegerField(db_index=True)
    days = models.DecimalField(max_digits=5, decimal_places=2)
    reason = models.CharField(max_length=255, blank=True)
    remarks = models.TextField(blank=True)
    source = models.CharField(max_length=30, choices=SOURCE_CHOICES, default="Manual")
    attendance_ref = models.OneToOneField(
        DailyAttendance, null=True, blank=True, on_delete=models.CASCADE, related_name="lop_entry"
    )
    leave_ref = models.ForeignKey(
        LeaveApplication, null=True, blank=True, on_delete=models.CASCADE, related_name="lop_entries"
    )
    created_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-date", "-id"]

    def save(self, *args, **kwargs):
        if self.date:
            self.month = self.date.month
            self.year = self.date.year
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.employee.employee_id} | {self.date} | {self.days} LOP"


class ResignedEmployee(models.Model):
    HANDOVER_CHOICES = [
        ("Pending", "Pending"),
        ("In Progress", "In Progress"),
        ("Completed", "Completed"),
        ("Not Applicable", "Not Applicable"),
    ]
    ASSETS_CHOICES = [
        ("Pending", "Pending"),
        ("Yes", "Yes"),
        ("No", "No"),
        ("Partial", "Partial"),
        ("Not Applicable", "Not Applicable"),
    ]
    LETTER_CHOICES = [
        ("Pending", "Pending"),
        ("Issued", "Issued"),
        ("Not Applicable", "Not Applicable"),
    ]
    FNF_CHOICES = [
        ("Pending", "Pending"),
        ("In Progress", "In Progress"),
        ("Completed", "Completed"),
        ("On Hold", "On Hold"),
    ]

    employee = models.OneToOneField(Employee, on_delete=models.PROTECT, related_name="resignation_detail")
    resignation_date = models.DateField(null=True, blank=True)
    last_working_date = models.DateField(null=True, blank=True)
    notice_period_served = models.CharField(max_length=100, blank=True)
    reason_for_resignation = models.TextField(blank=True)
    handover_status = models.CharField(max_length=40, choices=HANDOVER_CHOICES, default="Pending")
    assets_returned = models.CharField(max_length=40, choices=ASSETS_CHOICES, default="Pending")
    experience_letter_status = models.CharField(max_length=40, choices=LETTER_CHOICES, default="Pending")
    relieving_letter_status = models.CharField(max_length=40, choices=LETTER_CHOICES, default="Pending")
    fnf_settlement_status = models.CharField(max_length=40, choices=FNF_CHOICES, default="Pending")
    remarks = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    @property
    def total_employment_duration(self) -> str:
        doj = self.employee.date_of_joining
        lwd = self.last_working_date
        if not doj or not lwd or lwd < doj:
            return "—"
        total_months = (lwd.year - doj.year) * 12 + (lwd.month - doj.month)
        if lwd.day < doj.day:
            total_months = max(0, total_months - 1)
        years, months = divmod(total_months, 12)
        return f"{years} Year{'s' if years != 1 else ''} {months} Month{'s' if months != 1 else ''}"

    def __str__(self) -> str:
        return f"Resigned: {self.employee.employee_id} - {self.employee.full_name}"


class EmployeeDocument(models.Model):
    CATEGORY_CHOICES = [
        ("Offer Letter", "Offer Letter"),
        ("Appointment Letter", "Appointment Letter"),
        ("Joining Documents", "Joining Documents"),
        ("Educational Certificates", "Educational Certificates"),
        ("Experience Certificates", "Experience Certificates"),
        ("Relieving Letter", "Relieving Letter"),
        ("Other Documents", "Other Documents"),
    ]
    STATUS_CHOICES = [
        ("Pending", "Pending"),
        ("Submitted", "Submitted"),
        ("Issued", "Issued"),
        ("Verified", "Verified"),
    ]

    employee = models.ForeignKey(Employee, on_delete=models.CASCADE, related_name="documents")
    category = models.CharField(max_length=60, choices=CATEGORY_CHOICES)
    document_title = models.CharField(max_length=150)
    status = models.CharField(max_length=30, choices=STATUS_CHOICES, default="Pending", db_index=True)
    stored_filename = models.CharField(max_length=255, blank=True)
    original_filename = models.CharField(max_length=255, blank=True)
    file_size = models.PositiveIntegerField(default=0)
    remarks = models.TextField(blank=True)
    uploaded_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL)
    uploaded_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["employee__full_name", "category"]

    def __str__(self) -> str:
        return f"{self.employee.employee_id} | {self.category} ({self.status})"


class SalaryDetail(models.Model):
    employee = models.OneToOneField(Employee, on_delete=models.PROTECT, related_name="salary_detail")
    monthly_salary = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    annual_ctc = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    effective_date = models.DateField(default=timezone.localdate)
    remarks = models.TextField(blank=True)
    updated_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"Salary: {self.employee.employee_id}"


class SalaryRevision(models.Model):
    employee = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="salary_revisions")
    previous_monthly_salary = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    new_monthly_salary = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    previous_annual_ctc = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    new_annual_ctc = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    effective_date = models.DateField()
    remarks = models.TextField(blank=True)
    changed_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-effective_date", "-id"]

    def __str__(self) -> str:
        return f"Revision: {self.employee.employee_id} ({self.effective_date})"


class ImportBatch(models.Model):
    filename = models.CharField(max_length=255)
    imported_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL)
    sheets_summary = models.JSONField(default=dict)
    rows_imported = models.PositiveIntegerField(default=0)
    rows_skipped = models.PositiveIntegerField(default=0)
    warnings_count = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


class BackupHistory(models.Model):
    TYPE_CHOICES = [
        ("Auto Daily", "Auto Daily"),
        ("Manual", "Manual"),
        ("Pre-Restore", "Pre-Restore Safety Snapshot"),
    ]

    backup_type = models.CharField(max_length=30, choices=TYPE_CHOICES, default="Manual")
    filename = models.CharField(max_length=255)
    file_path = models.CharField(max_length=500)
    size_bytes = models.BigIntegerField(default=0)
    is_encrypted = models.BooleanField(default=False)
    includes_documents = models.BooleanField(default=True)
    created_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL)
    notes = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.filename} ({self.backup_type})"


class MonthlyHRStatement(models.Model):
    SOURCE_CHOICES = [
        ("Generated", "Generated from HR Records"),
        ("Uploaded", "Uploaded from Excel"),
        ("Edited", "Edited Manually"),
    ]

    year = models.PositiveSmallIntegerField(db_index=True)
    month = models.PositiveSmallIntegerField(db_index=True)
    campus_heading = models.CharField(
        max_length=200,
        default="NAGARJUNA GROUP OF INSTITUTIONS, CBPUR CAMPUS",
    )
    department_heading = models.CharField(max_length=120, default="TORII")
    source = models.CharField(max_length=20, choices=SOURCE_CHOICES, default="Generated")
    is_finalized = models.BooleanField(default=False)
    updated_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = ("year", "month")
        ordering = ["-year", "-month"]

    def __str__(self) -> str:
        return f"Monthly HR Statement ({self.month:02d}/{self.year})"


class MonthlyHRStatementRow(models.Model):
    statement = models.ForeignKey(MonthlyHRStatement, on_delete=models.CASCADE, related_name="rows")
    sl_no = models.PositiveIntegerField(default=1)
    employee = models.ForeignKey(Employee, null=True, blank=True, on_delete=models.SET_NULL)
    emp_id = models.CharField(max_length=50, blank=True)
    staff_name = models.CharField(max_length=200)
    department_group = models.CharField(max_length=120, default="TORII")
    cl_credit = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal("0.00"))
    cl_utilised = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal("0.00"))
    cl_balance = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal("0.00"))
    lop_days = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal("0.00"))
    remarks = models.TextField(blank=True)
    discrepancy_note = models.TextField(blank=True)

    class Meta:
        ordering = ["sl_no", "id"]

    def __str__(self) -> str:
        return f"{self.sl_no}. {self.staff_name} ({self.statement.month}/{self.statement.year})"


class RecycleBinItem(models.Model):
    MODULE_CHOICES = [
        ("employees", "Employee Management"),
        ("daily_attendance", "Daily Attendance"),
        ("leave", "Leave Management"),
        ("comp_off", "Comp Off"),
        ("lop", "LOP Management"),
        ("monthly_hr_statement", "Monthly HR Statement"),
        ("annual_reports", "Annual Reports"),
        ("resigned", "Resigned Employees"),
        ("documents", "Employee Documents"),
        ("salary", "Salary Details"),
        ("leave_policy", "Leave Policy Settings"),
    ]

    module_key = models.CharField(max_length=40, choices=MODULE_CHOICES, db_index=True)
    module_label = models.CharField(max_length=80)
    model_name = models.CharField(max_length=80, db_index=True)
    object_pk = models.CharField(max_length=60, db_index=True)
    display_title = models.CharField(max_length=255)
    details_summary = models.TextField(blank=True)
    snapshot = models.JSONField(default=dict)
    deleted_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="deleted_recycle_items")
    username_snapshot = models.CharField(max_length=150, blank=True)
    deleted_at = models.DateTimeField(auto_now_add=True, db_index=True)
    is_restored = models.BooleanField(default=False, db_index=True)
    restored_at = models.DateTimeField(null=True, blank=True)
    restored_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="restored_recycle_items")
    is_permanently_deleted = models.BooleanField(default=False, db_index=True)
    permanently_deleted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-deleted_at", "-id"]

    def __str__(self) -> str:
        return f"[{self.module_label}] {self.display_title}"

