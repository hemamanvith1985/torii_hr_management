from hr.models import LeavePolicy


DEFAULT_LEAVE_POLICIES = [
    ("CL", "Casual Leave (CL)", True, True, "Configurable casual leave policy"),
    ("EL", "Earned Leave (EL)", True, True, "Configurable earned leave policy"),
    ("Comp Off", "Compensatory Off (Comp Off)", True, True, "Earned for working on off-days/holidays"),
    ("PL", "Privilege Leave (PL)", True, True, "Configurable privilege leave policy"),
    ("RH", "Restricted Holiday (RH)", True, False, "Optional restricted holiday category"),
    ("SCL", "Special Casual Leave (SCL)", False, True, "Special casual leave category — tracked separately"),
    ("OD", "On Duty (OD)", False, True, "On Duty category tracked separately without deducting CL"),
    ("LOP", "Loss of Pay (LOP)", False, True, "Unpaid leave / salary deduction category"),
    ("Other", "Other Leave", False, True, "Miscellaneous leave category"),
]


def ensure_default_leave_policies():
    """Create default configurable leave policy rows with 0 assumed entitlements if missing."""
    for code, name, requires_bal, allow_half, desc in DEFAULT_LEAVE_POLICIES:
        LeavePolicy.objects.get_or_create(
            code=code,
            defaults={
                "name": name,
                "requires_balance_check": requires_bal,
                "allow_half_day": allow_half,
                "description": desc,
            },
        )
