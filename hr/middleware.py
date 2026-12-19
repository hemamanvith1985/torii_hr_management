import sys
from django.contrib.auth.models import User
from django.db.utils import OperationalError, ProgrammingError
from django.shortcuts import redirect
from django.utils import timezone
from .models import SystemSetting


class InitialSetupAndSecurityMiddleware:
    """
    1. Redirects to /setup/ when zero user accounts exist yet (no hardcoded credentials).
    2. Applies configurable idle session timeout from SystemSetting.
    3. Triggers automatic daily backup once per day during normal app usage.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        path = request.path or "/"
        if path.startswith("/static/"):
            return self.get_response(request)

        try:
            has_users = User.objects.exists()
        except (OperationalError, ProgrammingError):
            return self.get_response(request)

        if not has_users:
            if not path.startswith("/setup/"):
                return redirect("/setup/")
            return self.get_response(request)

        if path.startswith("/setup/"):
            return redirect("/login/")

        try:
            sys_settings = SystemSetting.get_solo()
            timeout_sec = max(5, int(sys_settings.session_timeout_minutes or 30)) * 60
            if request.user.is_authenticated:
                request.session.set_expiry(timeout_sec)

            # Automatic daily backup (skip during Django unit tests)
            is_testing = "test" in sys.argv
            if (
                not is_testing
                and request.user.is_authenticated
                and sys_settings.auto_backup_enabled
                and sys_settings.last_auto_backup_date != timezone.localdate()
            ):
                from .services.backup import run_automatic_daily_backup
                run_automatic_daily_backup()
        except Exception:
            pass

        return self.get_response(request)
