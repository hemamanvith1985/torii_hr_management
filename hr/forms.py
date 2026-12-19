from decimal import Decimal
from django import forms
from django.contrib.auth.models import User
from django.contrib.auth.password_validation import validate_password
from hr.models import (
    CompOffRecord,
    Employee,
    EmployeeDocument,
    LOPRecord,
    LeaveApplication,
    LeaveCredit,
    LeaveOpeningBalance,
    LeavePolicy,
    ResignedEmployee,
    SalaryDetail,
    SystemSetting,
    UserProfile,
)


class InitialAdminSetupForm(forms.Form):
    full_name = forms.CharField(max_length=150, label="Administrator Full Name")
    email = forms.EmailField(label="Administrator Email Address")
    password = forms.CharField(widget=forms.PasswordInput, label="Password")
    confirm_password = forms.CharField(widget=forms.PasswordInput, label="Confirm Password")

    def clean_password(self):
        pw = self.cleaned_data.get("password", "")
        validate_password(pw)
        return pw

    def clean(self):
        cleaned = super().clean()
        if cleaned.get("password") != cleaned.get("confirm_password"):
            self.add_error("confirm_password", "Passwords do not match.")
        return cleaned


class EmailLoginForm(forms.Form):
    email = forms.EmailField(label="Email Address")
    password = forms.CharField(widget=forms.PasswordInput, label="Password")


class UserCreateForm(forms.Form):
    full_name = forms.CharField(max_length=150, label="Full Name")
    email = forms.EmailField(label="Email Address")
    role = forms.ChoiceField(choices=UserProfile.ROLE_CHOICES)
    password = forms.CharField(widget=forms.PasswordInput)
    confirm_password = forms.CharField(widget=forms.PasswordInput)

    def clean_email(self):
        email = self.cleaned_data["email"].strip().lower()
        if User.objects.filter(email__iexact=email).exists() or User.objects.filter(username__iexact=email).exists():
            raise forms.ValidationError("A user with this email address already exists.")
        return email

    def clean_password(self):
        pw = self.cleaned_data.get("password", "")
        validate_password(pw)
        return pw

    def clean(self):
        cleaned = super().clean()
        if cleaned.get("password") != cleaned.get("confirm_password"):
            self.add_error("confirm_password", "Passwords do not match.")
        return cleaned


class UserPermissionForm(forms.ModelForm):
    is_active = forms.BooleanField(required=False, label="Account Active")

    class Meta:
        model = UserProfile
        fields = [
            "role",
            "can_view_dashboard",
            "can_view_employees",
            "can_view_attendance",
            "can_view_leave",
            "can_view_comp_off",
            "can_view_lop",
            "can_view_reports",
            "can_view_resigned",
            "can_view_documents",
        ]


class SystemSettingForm(forms.ModelForm):
    class Meta:
        model = SystemSetting
        fields = ["company_name", "session_timeout_minutes", "auto_backup_enabled", "custom_backup_dir"]
        widgets = {
            "custom_backup_dir": forms.TextInput(attrs={"placeholder": "Optional: e.g. D:\\EncryptedBackups\\ToriiHRMS"}),
        }


class EmployeeForm(forms.ModelForm):
    photo_file = forms.ImageField(required=False, label="Employee Photo")

    class Meta:
        model = Employee
        fields = [
            "employee_id", "faculty_id", "full_name", "first_name", "last_name",
            "date_of_birth", "gender", "marital_status", "mobile_number", "emergency_contact_number",
            "personal_email", "college_email", "torii_email", "address",
            "department", "designation", "date_of_joining", "employment_type", "working_location",
            "previous_experience", "total_experience", "employee_status", "reporting_manager",
            "ug_qualification", "ug_university", "ug_passing_year",
            "pg_qualification", "pg_university", "pg_passing_year", "additional_qualifications",
            "pan_number", "aadhaar_number", "pf_nps_number",
            "bank_account_details", "bank_name", "bank_branch", "ifsc_code", "salary_notes",
        ]
        widgets = {
            "date_of_birth": forms.DateInput(attrs={"type": "date"}),
            "date_of_joining": forms.DateInput(attrs={"type": "date"}),
            "address": forms.Textarea(attrs={"rows": 2}),
            "additional_qualifications": forms.Textarea(attrs={"rows": 2}),
        }

    def clean_employee_id(self):
        val = (self.cleaned_data.get("employee_id") or "").strip()
        if (
            val
            and Employee.all_objects.filter(employee_id=val, is_deleted=True)
            .exclude(pk=self.instance.pk)
            .exists()
        ):
            raise forms.ValidationError(
                f"Employee ID '{val}' exists in the Recycle Bin. Restore or permanently delete it from Settings → Recycle Bin."
            )
        return val


class LeavePolicyForm(forms.ModelForm):
    class Meta:
        model = LeavePolicy
        fields = [
            "name", "annual_credit", "monthly_credit", "allow_carry_forward",
            "max_carry_forward", "expiry_days", "allow_half_day", "requires_balance_check",
            "is_active", "description",
        ]
        widgets = {"description": forms.Textarea(attrs={"rows": 2})}


class LeavePolicyCreateForm(forms.ModelForm):
    max_carry_forward = forms.DecimalField(max_digits=6, decimal_places=2, required=False, initial=Decimal("0.00"))

    class Meta:
        model = LeavePolicy
        fields = [
            "code", "name", "annual_credit", "monthly_credit", "allow_carry_forward",
            "max_carry_forward", "expiry_days", "allow_half_day", "requires_balance_check",
            "is_active", "description",
        ]
        widgets = {"description": forms.Textarea(attrs={"rows": 2})}

    def clean_max_carry_forward(self):
        val = self.cleaned_data.get("max_carry_forward")
        return val if val is not None else Decimal("0.00")


class LeaveOpeningBalanceForm(forms.ModelForm):
    class Meta:
        model = LeaveOpeningBalance
        fields = ["employee", "leave_type", "year", "opening_balance", "notes"]

    def validate_unique(self):
        pass


class LeaveCreditForm(forms.ModelForm):
    class Meta:
        model = LeaveCredit
        fields = ["employee", "leave_type", "year", "month", "credit_date", "credits", "source", "remarks"]
        widgets = {
            "credit_date": forms.DateInput(attrs={"type": "date"}),
            "remarks": forms.Textarea(attrs={"rows": 2}),
        }


class LeaveApplicationForm(forms.ModelForm):
    hr_confirmed_lop = forms.BooleanField(
        required=False,
        label="Confirm converting excess leave days (above available balance) into LOP",
    )
    allow_negative_override = forms.BooleanField(
        required=False,
        label="HR Override: Proceed without converting to LOP",
    )

    class Meta:
        model = LeaveApplication
        fields = [
            "employee", "leave_type", "from_date", "to_date", "day_unit",
            "number_of_days", "reason", "approval_status", "remarks", "entry_date",
        ]
        widgets = {
            "from_date": forms.DateInput(attrs={"type": "date"}),
            "to_date": forms.DateInput(attrs={"type": "date"}),
            "entry_date": forms.DateInput(attrs={"type": "date"}),
            "reason": forms.Textarea(attrs={"rows": 2}),
            "remarks": forms.Textarea(attrs={"rows": 2}),
        }

    def clean(self):
        cleaned = super().clean()
        fdate = cleaned.get("from_date")
        tdate = cleaned.get("to_date")
        days = cleaned.get("number_of_days")
        day_unit = cleaned.get("day_unit")
        if fdate and tdate and tdate < fdate:
            self.add_error("to_date", "To Date cannot be earlier than From Date.")
        if day_unit == "Half Day" and days is not None and days != Decimal("0.50"):
            cleaned["number_of_days"] = Decimal("0.50")
        if days is not None and days <= Decimal("0.00"):
            self.add_error("number_of_days", "Number of leave days must be greater than zero.")
        return cleaned


class CompOffRecordForm(forms.ModelForm):
    class Meta:
        model = CompOffRecord
        fields = [
            "employee", "worked_date", "worked_day", "comp_off_earned",
            "availed_date", "comp_off_utilised", "expiry_date", "approval_status", "remarks",
        ]
        widgets = {
            "worked_date": forms.DateInput(attrs={"type": "date"}),
            "availed_date": forms.DateInput(attrs={"type": "date"}),
            "expiry_date": forms.DateInput(attrs={"type": "date"}),
            "remarks": forms.Textarea(attrs={"rows": 2}),
        }

    def clean(self):
        cleaned = super().clean()
        earned = cleaned.get("comp_off_earned") or Decimal("0.00")
        util = cleaned.get("comp_off_utilised") or Decimal("0.00")
        if earned not in (Decimal("0.50"), Decimal("1.00")):
            self.add_error("comp_off_earned", "Comp Off Earned must be 0.5 or 1 day.")
        if util not in (Decimal("0.00"), Decimal("0.50"), Decimal("1.00")):
            self.add_error("comp_off_utilised", "Comp Off Utilised must be 0, 0.5, or 1 day.")
        if util > earned:
            self.add_error("comp_off_utilised", "Utilised days cannot exceed Earned days for this entry.")
        return cleaned


class LOPRecordForm(forms.ModelForm):
    class Meta:
        model = LOPRecord
        fields = ["employee", "date", "days", "reason", "remarks"]
        widgets = {
            "date": forms.DateInput(attrs={"type": "date"}),
            "remarks": forms.Textarea(attrs={"rows": 2}),
        }

    def clean_days(self):
        days = self.cleaned_data.get("days")
        if days is None or days <= Decimal("0.00"):
            raise forms.ValidationError("LOP days must be greater than zero.")
        return days


class ResignedEmployeeForm(forms.ModelForm):
    class Meta:
        model = ResignedEmployee
        fields = [
            "employee", "resignation_date", "last_working_date", "notice_period_served",
            "reason_for_resignation", "handover_status", "assets_returned",
            "experience_letter_status", "relieving_letter_status", "fnf_settlement_status", "remarks",
        ]
        widgets = {
            "resignation_date": forms.DateInput(attrs={"type": "date"}),
            "last_working_date": forms.DateInput(attrs={"type": "date"}),
            "reason_for_resignation": forms.Textarea(attrs={"rows": 2}),
            "remarks": forms.Textarea(attrs={"rows": 2}),
        }

    def validate_unique(self):
        pass


class EmployeeDocumentForm(forms.ModelForm):
    file = forms.FileField(required=False, label="Upload File (PDF, Image, Office Doc)")

    class Meta:
        model = EmployeeDocument
        fields = ["employee", "category", "document_title", "status", "remarks"]
        widgets = {"remarks": forms.Textarea(attrs={"rows": 2})}


class SalaryDetailForm(forms.ModelForm):
    class Meta:
        model = SalaryDetail
        fields = ["employee", "monthly_salary", "annual_ctc", "effective_date", "remarks"]
        widgets = {
            "effective_date": forms.DateInput(attrs={"type": "date"}),
            "remarks": forms.Textarea(attrs={"rows": 2}),
        }

    def validate_unique(self):
        pass
