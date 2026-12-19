from .models import RecycleBinItem, SystemSetting
from .permissions import get_user_profile


def hr_navigation_context(request):
    profile = get_user_profile(request.user) if getattr(request, "user", None) and request.user.is_authenticated else None
    try:
        settings_obj = SystemSetting.get_solo()
    except Exception:
        settings_obj = None
    recycle_count = 0
    if profile and profile.is_admin:
        try:
            recycle_count = RecycleBinItem.objects.filter(
                is_restored=False, is_permanently_deleted=False
            ).count()
        except Exception:
            recycle_count = 0
    return {
        "hr_profile": profile,
        "is_hr_admin": bool(profile and profile.is_admin),
        "system_settings": settings_obj,
        "recycle_bin_count": recycle_count,
    }
