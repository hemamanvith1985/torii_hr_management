from functools import wraps
from django.contrib.auth.decorators import login_required
from django.http import HttpResponseForbidden
from django.shortcuts import render
from .models import AuditLog, UserProfile


def get_user_profile(user) -> UserProfile | None:
    if not user or not user.is_authenticated:
        return None
    profile, _ = UserProfile.objects.get_or_create(
        user=user,
        defaults={
            "role": UserProfile.ROLE_ADMIN if user.is_superuser else UserProfile.ROLE_NORMAL,
        },
    )
    return profile


def log_audit(actor, action: str, model_name: str = "", object_id: str = "", summary: str = ""):
    user = getattr(actor, "user", actor)
    if user is not None and not getattr(user, "is_authenticated", False):
        user = None
    username = user.username if user else "system"
    AuditLog.objects.create(
        user=user,
        username_snapshot=username,
        action=action,
        model_name=model_name,
        object_id=str(object_id or ""),
        summary=summary[:2000],
    )


def mask_sensitive_text(value: str, visible_tail: int = 4) -> str:
    if not value:
        return "—"
    cleaned = str(value).strip()
    if len(cleaned) <= visible_tail:
        return "•" * len(cleaned)
    return ("•" * (len(cleaned) - visible_tail)) + cleaned[-visible_tail:]


def admin_required(view_func):
    @login_required
    @wraps(view_func)
    def _wrapped(request, *args, **kwargs):
        profile = get_user_profile(request.user)
        if not profile or not profile.is_admin:
            return HttpResponseForbidden(
                render(
                    request,
                    "hr/forbidden.html",
                    {"reason": "This action is restricted to HR Administrators only."},
                ).content
            )
        return view_func(request, *args, **kwargs)

    return _wrapped


def module_access_required(module_key: str):
    def decorator(view_func):
        @login_required
        @wraps(view_func)
        def _wrapped(request, *args, **kwargs):
            profile = get_user_profile(request.user)
            if not profile or not profile.has_module_access(module_key):
                return HttpResponseForbidden(
                    render(
                        request,
                        "hr/forbidden.html",
                        {"reason": f"You do not have permission to access the {module_key.replace('_', ' ').title()} module."},
                    ).content
                )
            return view_func(request, *args, **kwargs)

        return _wrapped

    return decorator
